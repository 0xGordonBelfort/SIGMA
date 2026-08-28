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

// ── WHY THIS FILE IMPORTS NO PRIVY HOOKS ──
// It used to call useSignTransaction / useSignAndSendTransaction / useWallets
// / useSmartWallets directly. Every one of those reads the PrivyProvider
// context — and PrivyAppProvider mounts PrivySdkHost (which owns the real
// provider) as a SIBLING of the app tree, deliberately, so pages never block
// on the SDK chunk. No page is therefore inside the provider, and the first
// real execution of this path died on render with
// `Cannot read properties of null (reading 'connectors')` before a single
// byte was signed.
//
// Signing now crosses the boundary as a CAPABILITY published on the snapshot.
// See PrivySnapshot's signing-bridge block. Nothing here may import a Privy
// hook again; PrivySdkHost is the only module allowed to.
import { useCallback, useState } from "react";
import { VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import { CHAINS } from "@/lib/wallets/chains";
import { solanaSponsorshipEnabled } from "@/lib/gas/policy";
import { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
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

export function hexToBytes(hex: string): Uint8Array {
  const h = hex.startsWith("0x") ? hex.slice(2) : hex;
  // THROW ON MALFORMED INPUT. parseInt("Qw", 16) is NaN, and assigning NaN
  // into a Uint8Array stores 0 — so a payload in the wrong encoding used to
  // become a buffer of zeros with no error raised anywhere, and the failure
  // surfaced as an unrelated deserialize crash (or, worse, as a transaction
  // nobody could explain). This function handles bytes that get SIGNED; it
  // must never invent them.
  if (h.length === 0 || h.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(h)) {
    throw new Error(
      `hexToBytes: expected 0x-prefixed hex, got ${h.length} char(s) that are ` +
        `not valid hex. Refusing to zero-fill bytes that will be signed.`
    );
  }
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToHex(b: Uint8Array): string {
  return `0x${Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Who must sign these bytes, according to the bytes themselves.
 *
 * The previous code signed with `useWallets()[0]`. An account can hold more
 * than one linked Solana wallet, and the server builds each transaction for
 * ONE sender (resolveWallet sorts isPrimary first), so [0] was a guess that
 * fails silently-but-expensively: the ledger locks, the wrong key signs, and
 * mainnet rejects the broadcast at preflight.
 *
 * deBridge builds these with numRequiredSignatures = 1, where the sole signer
 * IS the fee payer at staticAccountKeys[0]. Reading it from the transaction
 * makes the client's choice provably the server's choice — the same field
 * /api/intents/:id/submit re-derives before it will broadcast — with no extra
 * API surface to drift.
 */
export function requiredSignerOf(raw: Uint8Array): string {
  const tx = VersionedTransaction.deserialize(raw);
  const key = tx.message.staticAccountKeys[0];
  if (!key) throw new Error("BUILT_TX_HAS_NO_SIGNER");
  return key.toBase58();
}

export function useSignAndSubmit() {
  const [state, setState] = useState<SubmitState>({ phase: "idle" });
  const {
    signSolanaTransaction,
    signAndSendSolanaTransaction,
    sendEvmSmartWalletTransaction,
    smartWalletReady,
  } = usePrivySnapshot();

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
          const raw = hexToBytes(build.payload);
          // The transaction names its own signer; the bridge refuses if that
          // wallet is not one Privy has linked for this user.
          const signerAddress = requiredSignerOf(raw);

          // ── PATH A: SPONSORED. Privy pays the fee AND sends. ──
          // This is the feeless path and the one we want: the user needs no
          // SOL at all. Privy broadcasts, so our server never sees the signed
          // bytes — the message-hash binding therefore moves to AFTER the
          // fact, in the watcher, which re-fetches the landed transaction and
          // refuses to settle anything whose message is not the one we built.
          if (solanaSponsorshipEnabled()) {
            try {
              // The `sponsor`/commitment options live in the bridge, inside
              // the provider — see stableSignAndSendSolanaTransaction.
              const signature = await signAndSendSolanaTransaction({
                transaction: raw,
                address: signerAddress,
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
          const signedTransaction = await signSolanaTransaction({
            transaction: raw,
            address: signerAddress,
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
        if (!smartWalletReady) {
          setState({
            phase: "error",
            message:
              "SMART_WALLET_UNAVAILABLE — the SDK chunk has not published a " +
              "smart-wallet client yet, or this user has none provisioned",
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
        // Chain selection and the missing-paymaster refusal both live in the
        // bridge now, because getClientForChain is a Privy hook value.
        const hash = await sendEvmSmartWalletTransaction({
          evmChainId,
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
    [
      signSolanaTransaction,
      signAndSendSolanaTransaction,
      sendEvmSmartWalletTransaction,
      smartWalletReady,
    ]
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
