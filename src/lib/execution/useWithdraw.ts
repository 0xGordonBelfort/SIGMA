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
import { findEmbeddedWallet } from "@/lib/privy/selectWallet";
import { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import { evmSponsorshipEnabled } from "@/lib/gas/policy";
import {
  bytesToHex,
  hexToBytes,
  requiredSignerOf,
} from "@/lib/execution/useSignAndSubmit";
import type { SigmaChain } from "@/lib/wallets/chains";

export type WithdrawState =
  | { phase: "idle" }
  | { phase: "building" }
  | { phase: "signing" }
  | { phase: "submitting" }
  | { phase: "submitted"; txId: string }
  | { phase: "error"; message: string; detail?: string };

export type WithdrawResult =
  | { ok: true; txId: string; withdrawalId: string }
  /** `balanceReleased: false` means the server HELD the lock — the amount is
   *  still reserved and an immediate retry will be refused. Surfaced so the UI
   *  can say so instead of assuming a rejection always frees the balance. */
  | { ok: false; error: string; detail?: string; balanceReleased?: boolean };

type BuildResponse = {
  withdrawalId: string;
  chain: SigmaChain;
  /** "solana-tx" is hex bytes to SIGN; "evm-tx" is a call to SEND. */
  kind: "solana-tx" | "evm-tx";
  /** Solana: hex transaction. EVM: JSON {to,data,value,chainId}. */
  payload: string;
  expiresAt: string;
  detail?: Record<string, unknown>;
  error?: string;
};

export function useWithdraw() {
  const [state, setState] = useState<WithdrawState>({ phase: "idle" });
  const { signSolanaTransaction, sendEvmEoaTransaction, linkedWallets } =
    usePrivySnapshot();

  const withdraw = useCallback(
    async (args: {
      /** Which chain the value leaves on. Defaults to Solana server-side. */
      chain?: SigmaChain;
      /** Micro-USD, as an integer string. Never a float. */
      amountMicroUsd: string;
      /** Destination OWNER address on that chain. */
      destination: string;
    }): Promise<WithdrawResult> => {
      try {
        setState({ phase: "building" });

        // One key per user-visible attempt. A double-tap must not open two
        // withdrawals, so the key is derived from the parameters and a coarse
        // time bucket rather than a random value — same shape as Quick Buy.
        const bucket = Math.floor(Date.now() / 10_000);
        const idempotencyKey = `wd:${args.chain ?? "solana"}:${args.destination}:${args.amountMicroUsd}:${bucket}`;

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

        let submitBody: Record<string, string>;
        if (body.kind === "solana-tx") {
          // The transaction names its own signer; the bridge refuses an address
          // Privy has not linked for this user.
          const raw = hexToBytes(body.payload);
          const signed = await signSolanaTransaction({
            transaction: raw,
            address: requiredSignerOf(raw),
          });
          submitBody = { signedTx: bytesToHex(signed) };
        } else {
          // ── EVM: Privy BROADCASTS. We get a hash, never signed bytes. ──
          // So the hash must reach /submit or the row is stranded in SIGNING
          // while the transfer is already live. The sweeper scans for exactly
          // this case and recovers it rather than releasing the lock, but the
          // POST below is still the fast path and should not be skipped.
          const call = JSON.parse(body.payload) as {
            to: `0x${string}`;
            data: `0x${string}`;
            value: string;
            chainId: number;
          };
          // ⚠️ THE EMBEDDED WALLET, EXPLICITLY — NEVER `find(chainType ===
          // "ethereum")`. Privy builds linkedWallets as
          // `[...embedded, ...external].sort((a, b) => b.connectedAt - a.connectedAt)`,
          // MOST-RECENTLY-CONNECTED FIRST. So this picked whichever wallet the
          // user connected last: connect MetaMask once from Settings → Wallet —
          // which the app invites — and every EVM withdrawal is sent from it
          // instead of the Sigma-custodied wallet the balance actually lives in.
          //
          // The Solana branch above never had this problem because it reads the
          // signer out of the transaction (`requiredSignerOf`) and the bridge
          // refuses an address Privy has not linked. The EVM branch chose.
          //
          // findEmbeddedWallet has NO fallback, deliberately: signing from the
          // wrong address is worse than not signing.
          const from = findEmbeddedWallet(linkedWallets, "ethereum")?.address;
          if (!from) {
            setState({ phase: "error", message: "NO_EVM_WALLET" });
            return { ok: false, error: "NO_EVM_WALLET" };
          }
          const hash = await sendEvmEoaTransaction({
            evmChainId: call.chainId,
            address: from,
            to: call.to,
            data: call.data,
            value: BigInt(call.value),
            // ONLY ask when it is configured. Privy REJECTS sponsor:true when
            // smart wallets are disabled rather than falling back to the user
            // paying — the assumption that it degraded gracefully cost a live
            // withdrawal attempt. Base gas is ~$0.001, so user-pays is fine.
            sponsor: evmSponsorshipEnabled(),
          });
          submitBody = { evmTxHash: hash };
        }

        setState({ phase: "submitting" });
        const sub = await fetch(
          `/api/withdrawals/${body.withdrawalId}/submit`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            credentials: "same-origin",
            body: JSON.stringify(submitBody),
          }
        );
        const subBody = (await sub.json().catch(() => null)) as
          | {
              txId?: string;
              error?: string;
              detail?: string;
              balanceReleased?: boolean;
            }
          | null;

        if (!sub.ok || !subBody?.txId) {
          const error = subBody?.error ?? `SUBMIT_FAILED_${sub.status}`;
          setState({ phase: "error", message: error, detail: subBody?.detail });
          return {
            ok: false,
            error,
            detail: subBody?.detail,
            balanceReleased: subBody?.balanceReleased,
          };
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
    [signSolanaTransaction, sendEvmEoaTransaction, linkedWallets]
  );

  return { state, withdraw };
}
