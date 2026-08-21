"use client";

// Client-side withdrawal: build → sign → submit.
//
// ══════════════════════════════════════════════════════════════════════════
//  THE USER SIGNS. THE BACKEND ONLY BROADCASTS.
// ══════════════════════════════════════════════════════════════════════════
// Identical posture to useSignAndSubmit, and it deliberately reuses that
// module's helpers rather than re-deriving them: the signer is read from the
// transaction itself, and signing goes through the snapshot bridge because no
// page is inside PrivyProvider. See PrivySnapshot's signing-bridge block.
//
// Settlement is NOT client-side and NOT in /submit. A broadcast is not a
// confirmation; the intent-watcher confirms on chain and only then moves
// USER_LOCKED → EXTERNAL_WORLD. So a successful return here means "submitted",
// not "settled", and the UI must say so.

import { useCallback, useState } from "react";
import { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import {
  bytesToHex,
  hexToBytes,
  requiredSignerOf,
} from "@/lib/execution/useSignAndSubmit";

export type WithdrawState =
  | { phase: "idle" }
  | { phase: "building" }
  | { phase: "signing" }
  | { phase: "submitting" }
  | { phase: "submitted"; txId: string }
  | { phase: "error"; message: string; detail?: string };

export type WithdrawResult =
  | { ok: true; txId: string; withdrawalId: string }
  | { ok: false; error: string; detail?: string };

type BuildResponse = {
  withdrawalId: string;
  kind: "solana-tx";
  payload: string;
  expiresAt: string;
  detail?: Record<string, unknown>;
  error?: string;
};

export function useWithdraw() {
  const [state, setState] = useState<WithdrawState>({ phase: "idle" });
  const { signSolanaTransaction } = usePrivySnapshot();

  const withdraw = useCallback(
    async (args: {
      /** Micro-USD, as an integer string. Never a float. */
      amountMicroUsd: string;
      /** Solana OWNER address. The server derives the token account. */
      destination: string;
    }): Promise<WithdrawResult> => {
      try {
        setState({ phase: "building" });

        // One key per user-visible attempt. A double-tap must not open two
        // withdrawals, so the key is derived from the parameters and a coarse
        // time bucket rather than a random value — same shape as Quick Buy.
        const bucket = Math.floor(Date.now() / 10_000);
        const idempotencyKey = `wd:${args.destination}:${args.amountMicroUsd}:${bucket}`;

        const res = await fetch("/api/withdrawals", {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ ...args, idempotencyKey }),
        });
        const body = (await res.json().catch(() => null)) as
          | (BuildResponse & { detail?: unknown })
          | null;

        if (!res.ok || !body?.payload) {
          const error = body?.error ?? `BUILD_FAILED_${res.status}`;
          const detail =
            typeof body?.detail === "string" ? body.detail : undefined;
          setState({ phase: "error", message: error, detail });
          return { ok: false, error, detail };
        }

        if (new Date(body.expiresAt).getTime() < Date.now()) {
          setState({ phase: "error", message: "WITHDRAWAL_EXPIRED" });
          return { ok: false, error: "WITHDRAWAL_EXPIRED" };
        }

        setState({ phase: "signing" });
        const raw = hexToBytes(body.payload);
        // The transaction names its own signer; the bridge refuses an address
        // Privy has not linked for this user.
        const signed = await signSolanaTransaction({
          transaction: raw,
          address: requiredSignerOf(raw),
        });

        setState({ phase: "submitting" });
        const sub = await fetch(
          `/api/withdrawals/${body.withdrawalId}/submit`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            credentials: "same-origin",
            body: JSON.stringify({ signedTx: bytesToHex(signed) }),
          }
        );
        const subBody = (await sub.json().catch(() => null)) as
          | { txId?: string; error?: string; detail?: string }
          | null;

        if (!sub.ok || !subBody?.txId) {
          const error = subBody?.error ?? `SUBMIT_FAILED_${sub.status}`;
          setState({ phase: "error", message: error, detail: subBody?.detail });
          return { ok: false, error, detail: subBody?.detail };
        }

        setState({ phase: "submitted", txId: subBody.txId });
        return {
          ok: true,
          txId: subBody.txId,
          withdrawalId: body.withdrawalId,
        };
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        setState({ phase: "error", message });
        return { ok: false, error: message };
      }
    },
    [signSolanaTransaction]
  );

  return { state, withdraw };
}
