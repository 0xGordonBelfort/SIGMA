"use client";

// Client-side signing for cross-chain intents.
//
// ══════════════════════════════════════════════════════════════════════════
//  THE SECURITY MODEL, IN ONE LINE:
//  THE USER SIGNS. THE BACKEND ONLY BROADCASTS. THE BACKEND HAS NO KEY THAT
//  CAN MOVE FUNDS, SO THERE IS NOTHING FOR A MALICIOUS BLOB TO STEAL.
// ══════════════════════════════════════════════════════════════════════════
//
// WHY THIS SHAPE AND NOT A BACKEND FEE PAYER
// ------------------------------------------
// An earlier design had the backend act as Solana fee payer and co-sign each
// transaction after validating it. That validator is genuinely hard to get
// right — it has to resolve address lookup tables before inspecting accounts,
// allowlist program ids AND instruction discriminators, and reject anything
// that moves lamports or tokens out of the payer. Every one of those is a
// place to be subtly wrong ONCE and lose the whole hot wallet, and the blob
// being validated arrives over HTTP from a third party.
//
// Signing exclusively on the client removes the target. The backend holds no
// signing key for user funds, so a hostile or buggy route payload can only
// ever cost the user who signed it — and they see it in their wallet UI first.
//
// WHAT IT COSTS, STATED PLAINLY
// -----------------------------
// deBridge builds the Solana transaction with the USER as sole signer and fee
// payer (verified: numRequiredSignatures = 1, key[0] = the sender address).
// So on Solana the user pays their own network fee — roughly 0.000005 SOL —
// and an account with zero SOL cannot trade. That is a real gap against the
// "never hold a gas token" goal, and it applies to SOLANA ONLY: the EVM path
// below routes through a Privy smart wallet whose paymaster sponsors gas, so
// Base / BNB / Robinhood remain genuinely gasless.
//
// Closing the Solana gap later WITHOUT reintroducing blind signing means
// either a validated allowlist co-signer (the design deliberately dropped
// here) or Privy session signers, where the delegated key can only ever act on
// the user's OWN wallet under a Privy policy — never on a platform hot wallet.

import { useCallback, useState } from "react";
// Requires `@solana-program/memo` to be installed: this subpath statically
// imports it, and without it the module resolves in tsc and throws at runtime.
import {
  useSignAndSendTransaction,
  useSignTransaction,
  useWallets as useSolanaWallets,
} from "@privy-io/react-auth/solana";
import bs58 from "bs58";
import { CHAINS } from "@/lib/wallets/chains";
import { solanaSponsorshipEnabled } from "@/lib/gas/policy";
import { useSmartWallets } from "@privy-io/react-auth/smart-wallets";
import type { SigmaChain } from "@/lib/wallets/chains";

/** What the server hands the client after building a route. */
export type BuildResponse = {
  intentId: string;
  chain: SigmaChain;
  kind: "solana-tx" | "evm-tx";
  /** 0x-prefixed hex. Solana: serialized unsigned VersionedTransaction. */
  payload: string;
  /** EVM only. */
  to?: `0x${string}`;
  value?: string;
  expiresAt: string;
};

export type SubmitState =
  | { phase: "idle" }
  | { phase: "signing" }
  | { phase: "submitting" }
  | { phase: "submitted"; txId: string }
  | { phase: "error"; message: string };

function hexToBytes(hex: string): Uint8Array {
  const h = hex.startsWith("0x") ? hex.slice(2) : hex;
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(b: Uint8Array): string {
  return `0x${Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")}`;
}

export function useSignAndSubmit() {
  const [state, setState] = useState<SubmitState>({ phase: "idle" });
  const { signTransaction } = useSignTransaction();
  const { signAndSendTransaction } = useSignAndSendTransaction();
  const { wallets: solanaWallets } = useSolanaWallets();
  const { client: smartWalletClient, getClientForChain } = useSmartWallets();

  const run = useCallback(
    async (build: BuildResponse): Promise<string | null> => {
      try {
        if (new Date(build.expiresAt).getTime() < Date.now()) {
          setState({ phase: "error", message: "QUOTE_EXPIRED" });
          return null;
        }

        setState({ phase: "signing" });

        if (build.kind === "solana-tx") {
          // ── SOLANA: the user's Privy embedded wallet signs, here, locally ──
          //
          // The blob arrived from deBridge via our server, which did NOT sign
          // it and could not have: deBridge builds these with
          // numRequiredSignatures = 1 where the sole required signer AND the
          // fee payer are the user's own address (verified against a real
          // create-tx response). Privy shows the user what they are approving.
          //
          // Privy takes RAW BYTES here, not a VersionedTransaction, and returns
          // `{ signedTransaction }` — also raw bytes.
          const wallet = solanaWallets[0];
          if (!wallet) {
            setState({
              phase: "error",
              message: "NO_SOLANA_WALLET — Privy has not provisioned one yet",
            });
            return null;
          }
          const raw = hexToBytes(build.payload);

          // ── PATH A: SPONSORED. Privy pays the fee AND sends. ──
          // This is the feeless path and the one we want: the user needs no
          // SOL at all. Privy broadcasts, so our server never sees the signed
          // bytes — the message-hash binding therefore moves to AFTER the
          // fact, in the watcher, which re-fetches the landed transaction and
          // refuses to settle anything whose message is not the one we built.
          if (solanaSponsorshipEnabled()) {
            try {
              const { signature } = await signAndSendTransaction({
                transaction: raw,
                wallet,
                options: {
                  // `sponsor` sits inside `options` on the React hook. It is a
                  // TOP-LEVEL field on the lower-level js-sdk-core call, and
                  // putting it there silently does nothing.
                  sponsor: true,
                  commitment: "confirmed",
                  skipPreflight: false,
                },
              });
              const txId = bs58.encode(signature);
              setState({ phase: "submitting" });
              await recordSolanaSignature(build.intentId, txId);
              setState({ phase: "submitted", txId });
              return txId;
            } catch (e) {
              // A disabled or unfunded sponsor is indistinguishable from any
              // other failure here, so DO NOT treat this as fatal — fall
              // through to the user-pays path, which still works. Logged
              // because a silently-degraded sponsor costs every user a fee.
              console.warn(
                "[gas] Solana sponsorship failed; falling back to user-pays. " +
                  "Check the sponsor is enabled AND funded in the Privy dashboard.",
                e
              );
            }
          }

          // ── PATH B: USER PAYS. Sign locally, server broadcasts. ──
          // Strictly the more verifiable path: the server re-derives the
          // message hash from these exact bytes BEFORE broadcasting and
          // refuses anything that is not the transaction it built. It still
          // never signs.
          const { signedTransaction } = await signTransaction({
            transaction: raw,
            wallet,
          });
          const signedHex = bytesToHex(signedTransaction);

          setState({ phase: "submitting" });
          const txId = await postSigned(build.intentId, signedHex);
          setState({ phase: "submitted", txId });
          return txId;
        }

        // ── EVM: Privy smart wallet, sponsored by its paymaster ──
        //
        // sendTransaction on the smart-wallet client wraps the call in a
        // UserOperation, has the embedded EOA sign it as the account owner, and
        // the bundler submits it. The paymaster pays gas, so the user needs no
        // ETH/BNB. Our backend is not in the signing path at all here — it is
        // told the resulting hash so it can track the intent.
        if (!smartWalletClient) {
          setState({
            phase: "error",
            message:
              "SMART_WALLET_UNAVAILABLE — SmartWalletsProvider is not mounted, " +
              "or this user has no smart wallet provisioned yet",
          });
          return null;
        }
        if (!build.to) {
          setState({ phase: "error", message: "EVM build is missing `to`" });
          return null;
        }

        // ── THE CLIENT IS CHAIN-SCOPED. SELECT THE CHAIN EXPLICITLY. ──
        // `useSmartWallets().client` is bound to whatever chain it defaulted
        // to. Calling sendTransaction on it for a BNB or Robinhood intent
        // would submit the UserOperation on the WRONG CHAIN — to an address
        // that means something different there, if it means anything at all.
        // getClientForChain is the correct API and it also ensures the right
        // per-chain paymaster is used, since the paymaster URL is configured
        // per chain in the Privy dashboard.
        const evmChainId = CHAINS[build.chain].evmChainId;
        if (evmChainId === null) {
          setState({ phase: "error", message: `NOT_AN_EVM_CHAIN:${build.chain}` });
          return null;
        }
        const chainClient = await getClientForChain({ id: evmChainId });
        if (!chainClient) {
          setState({
            phase: "error",
            message:
              `NO_SMART_WALLET_FOR_CHAIN:${evmChainId} — the Privy dashboard ` +
              `has no bundler/paymaster configured for this chain, so gas ` +
              `cannot be sponsored on it`,
          });
          return null;
        }

        const hash = await chainClient.sendTransaction({
          to: build.to,
          data: build.payload as `0x${string}`,
          value: BigInt(build.value ?? "0"),
        });

        setState({ phase: "submitting" });
        await notifySubmitted(build.intentId, hash);
        setState({ phase: "submitted", txId: hash });
        return hash;
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        setState({ phase: "error", message });
        return null;
      }
    },
    [signTransaction, signAndSendTransaction, solanaWallets, smartWalletClient, getClientForChain]
  );

  return { state, signAndSubmit: run };
}

/** Hand the SIGNED Solana transaction to the server for broadcast only. */
async function postSigned(intentId: string, signedHex: string): Promise<string> {
  const res = await fetch(`/api/intents/${intentId}/submit`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ signedTx: signedHex }),
  });
  const body = (await res.json().catch(() => null)) as
    | { txId?: string; error?: string }
    | null;
  if (!res.ok || !body?.txId) {
    throw new Error(body?.error ?? `submit failed (${res.status})`);
  }
  return body.txId;
}

/** Sponsored Solana: Privy already broadcast; record the signature. */
async function recordSolanaSignature(intentId: string, txId: string): Promise<void> {
  const res = await fetch(`/api/intents/${intentId}/submit`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ solanaSignature: txId }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `submit failed (${res.status})`);
  }
}

/** EVM: the bundler already broadcast; just record the hash against the intent. */
async function notifySubmitted(intentId: string, txHash: string): Promise<void> {
  const res = await fetch(`/api/intents/${intentId}/submit`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ evmTxHash: txHash }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `submit failed (${res.status})`);
  }
}
