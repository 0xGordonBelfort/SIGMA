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
// payer (verified: numRequiredSignatures = 1, key[0] = the sender address), and
// so do our own orders there. The user pays the network, a small part of a cent.
//
// Somebody without any SOL can trade on Solana all the same, against their own
// dollars: Jupiter pays the network for them and signs behind them
// (jupiterPaid.ts). What still takes a little SOL is an order that leaves for
// another network. The EVM path below routes through a Privy smart wallet whose
// paymaster sponsors gas.
//
// Closing that last gap WITHOUT reintroducing blind signing means either a
// validated allowlist co-signer (the design deliberately dropped here) or Privy
// session signers, where the delegated key can only ever act on the user's OWN
// wallet under a Privy policy — never on a platform hot wallet.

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
import { NotBroadcast, postSigned, recordSolanaSignature } from "@/lib/execution/postSignedOrder";
import { signatureOf } from "@/lib/solana/landSigned";
import { CHAINS } from "@/lib/wallets/chains";
import { solanaSponsorshipEnabled } from "@/lib/gas/policy";
import { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import type { SigmaChain } from "@/lib/wallets/chains";

/**
 * What the server hands the client after building a route.
 *
 * `to` and `value` used to be declared here as "EVM only". The server has no
 * way to send them: BuiltRoute (types.ts) carries neither field, and the quote
 * route returns only intentId/chain/kind/payload/expiresAt/quote. So the EVM
 * branch that consumed them could only ever reach its own "EVM build is
 * missing `to`" error. Declaring optional fields nothing can populate is a
 * contract that reads as supported and is not.
 *
 * NOT deleted because "evm-tx never happens" — it is produced, by relay.ts:329
 * and debridge.ts:415, whenever the sell chain is not Solana. It is
 * unreachable only because quote/route.ts:324 hardcodes
 * `const sellChain: SigmaChain = "solana"`, which that file says out loud at
 * :419. The moment that stops being hardcoded, this path comes alive.
 *
 * RESTORING IT IS NOT RE-ADDING A CLIENT BRANCH. The break is upstream:
 * relay.ts:325 VALIDATES that Relay returned a `to`, throws without one, and
 * then returns a BuiltRoute with nowhere to put it. Reviving EVM sells means
 * adding to/value to BuiltRoute, carrying them through the quote response, and
 * only then handling them here. The Privy bridge half already exists and is
 * kept: sendEvmSmartWalletTransaction, with its chain-scoped client and
 * per-chain paymaster selection, is provided by PrivySdkHost and is now
 * without a caller in this file — deliberately left in place, since deleting
 * working Privy plumbing is a separate decision from removing a phantom
 * contract.
 *
 * (The WITHDRAWAL path is unrelated and untouched: useWithdraw.ts has its own
 * "solana-tx" | "evm-tx" contract and withdrawals/route.ts:597 really does
 * send EVM calls. That one works.)
 */
export type BuildResponse = {
  intentId: string;
  chain: SigmaChain;
  kind: "solana-tx" | "evm-tx";
  /** 0x-prefixed hex. Solana: serialized unsigned VersionedTransaction. */
  payload: string;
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
 * Mostly there is one, who pays the network too. Where Jupiter pays, its wallet
 * is the first signer and the user the last. Reading it from the transaction
 * makes the client's choice provably the server's choice — the same field
 * /api/intents/:id/submit re-derives before it will broadcast — with no extra
 * API surface to drift.
 */
export function requiredSignerOf(raw: Uint8Array): string {
  const { staticAccountKeys, header } = VersionedTransaction.deserialize(raw).message;
  const key = staticAccountKeys[header.numRequiredSignatures - 1];
  if (!key) throw new Error("BUILT_TX_HAS_NO_SIGNER");
  return key.toBase58();
}

/** Somebody else pays the network for these bytes, and still has to sign them. */
const isPaidFor = (raw: Uint8Array): boolean =>
  VersionedTransaction.deserialize(raw).message.header.numRequiredSignatures > 1;

export function useSignAndSubmit() {
  const [state, setState] = useState<SubmitState>({ phase: "idle" });
  const {
    signSolanaTransaction,
    signAndSendSolanaTransaction,
    // ── CAPTURED, NEVER CALLED — and that is deliberate ──
    // Neither of the next two is referenced anywhere in run(). The non-solana
    // branch is refused outright (UNSUPPORTED_BUILD_KIND, below), so this hook
    // contains NO EVM submit path; they are kept destructured, and kept in the
    // useCallback deps, as the seam the EVM-sell revival described in the
    // BuildResponse docblock plugs into. Do not read their presence as evidence
    // that an EVM path is wired here — grep run() first.
    sendEvmSmartWalletTransaction,
    smartWalletReady,
  } = usePrivySnapshot();

  const run = useCallback(
    async (
      build: BuildResponse,
      // ── OPTIONAL: "DID A SIGNATURE EVER EXIST?" ──
      // null answers both "the wallet didn't sign it" (so nothing can be on
      // chain) and "signed bytes existed, then an answer was lost" (it may be
      // on chain). Only this hook knows which.
      // A caller that must never tell a user "nothing was sent" about an
      // order that may be landing passes an object; `signed` is set the
      // moment a signature exists, or may, and `signature` is the order's own
      // transaction id once it is known, which is enough to ask the chain what
      // became of it. Omitted, nothing changes for any caller.
      report?: { signed?: boolean; signature?: string }
    ): Promise<string | null> => {
      try {
        if (new Date(build.expiresAt).getTime() < Date.now()) {
          setState({ phase: "error", message: "QUOTE_EXPIRED" });
          return null;
        }

        setState({ phase: "signing" });

        if (build.kind === "solana-tx") {
          // ── SOLANA: the user's Privy embedded wallet signs, here, locally ──
          //
          // The blob arrived from a rail via our server, which did NOT sign it
          // and could not have: it has no key. Nobody is shown it (founder,
          // 2026-12-29: no wallet approval, ever), so what it may do was read and
          // checked there before it came: the slide the person made is the only ask.
          //
          // Privy takes RAW BYTES here, not a VersionedTransaction, and returns
          // `{ signedTransaction }` — also raw bytes.
          const raw = hexToBytes(build.payload);
          // The transaction names its own signer; the bridge refuses if that
          // wallet is not one Privy has linked for this user.
          const signerAddress = requiredSignerOf(raw);
          let sponsoredMayBeOut = false;

          // ── PATH A: SPONSORED. Privy pays the fee AND sends. ──
          // This is the feeless path and the one we want: the user needs no
          // SOL at all. Privy broadcasts, so our server never sees the signed
          // bytes — the message-hash binding therefore moves to AFTER the
          // fact, in the watcher, which re-fetches the landed transaction and
          // refuses to settle anything whose message is not the one we built.
          if (solanaSponsorshipEnabled() && !isPaidFor(raw)) {
            // ── A BROADCAST AND A RECORD ARE NOT THE SAME FAILURE ──
            // Both used to sit inside one try whose catch falls through to PATH
            // B — which re-signs the SAME `raw` and hands it to /submit to be
            // broadcast again. So "Privy sent it, then the record call failed"
            // was handled identically to "there is no sponsor": if the record
            // POST died before its DB write committed, the row stayed SIGNING
            // (submit's WRONG_STATE guard therefore does not refuse Path B) and
            // the user's transaction was sent a second time.
            //
            // ⚠️ This used to end: "Privy sends these with sponsor: true, so
            // the bytes on chain need not equal `raw`." Do NOT restore that
            // sentence. It contradicts every other place that touches the
            // sponsored path — /submit's sponsored branch, both binding
            // branches in the watcher's advance(), and sweepAbandoned's landed
            // scan all compare the LANDED message hash against
            // `builtMessageHash`, which intents/quote/route.ts derives from
            // these exact `raw` bytes. If sponsorship rewrote the message none
            // of them could ever match, so every sponsored intent would land in
            // NEEDS_REVIEW with its lock held and none would settle. The
            // sponsored path is BUILT ON the message being unchanged; that is
            // the thing to verify before NEXT_PUBLIC_SOLANA_SPONSOR is turned
            // on anywhere (it is set in no environment today).
            //
            // The rule below does not depend on the answer, which is why it is
            // written this way: once a signature exists, do not sign again.
            // Identical bytes make the second broadcast a duplicate the chain
            // rejects; different bytes make it a second real transfer.
            //
            // Only the broadcast may fall through. Once a signature exists this
            // path owns the outcome.
            let sponsoredTxId: string | null = null;
            try {
              // The `sponsor`/commitment options live in the bridge, inside
              // the provider — see stableSignAndSendSolanaTransaction.
              const signature = await signAndSendSolanaTransaction({
                transaction: raw,
                address: signerAddress,
              });
              sponsoredTxId = bs58.encode(signature);
              if (report) report.signed = true;
              if (report) report.signature = sponsoredTxId;
            } catch (e) {
              // Privy signs and sends in one step, so a failure here can be a
              // send whose answer was lost. Only its "rejected" says that nothing
              // was signed; after anything else the order may be out, whatever
              // becomes of the signature below.
              const said = e instanceof Error ? e.message : String(e);
              sponsoredMayBeOut = !/exited the modal before submitting|rejected the request/i.test(said);
              if (report && sponsoredMayBeOut) report.signed = true;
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
            if (sponsoredTxId !== null) {
              setState({ phase: "submitting" });
              try {
                await recordSolanaSignature(build.intentId, sponsoredTxId);
              } catch (e) {
                // The transaction IS on chain. Re-signing is the one thing that
                // must not happen now, so stop here and surface the signature.
                // The row stays SIGNING, which is the state the watcher's sweep
                // scans: it re-derives the message hash of recent transactions
                // in the user's own wallet and recovers a match to
                // SOURCE_SUBMITTED rather than releasing the lock.
                console.error(
                  `[gas] sponsored Solana tx ${sponsoredTxId} was broadcast but ` +
                    `NOT recorded against intent ${build.intentId}.`,
                  e
                );
                setState({
                  phase: "error",
                  message:
                    `RECORD_FAILED_AFTER_BROADCAST:${sponsoredTxId} — the ` +
                    `transaction was sent and is deliberately not being sent ` +
                    `again. Nothing was signed twice.`,
                });
                return null;
              }
              setState({ phase: "submitted", txId: sponsoredTxId });
              return sponsoredTxId;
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
          const signature = signatureOf(signedTransaction);
          if (report) report.signed = true;
          if (report) report.signature = signature;

          setState({ phase: "submitting" });
          try {
            const txId = await postSigned(build.intentId, bytesToHex(signedTransaction), signature);
            setState({ phase: "submitted", txId });
            return txId;
          } catch (e) {
            // Turned away before it was broadcast, so what was signed here is
            // nowhere. Said back to the caller, who can then say so at once.
            if (report && e instanceof NotBroadcast) report.signed = sponsoredMayBeOut;
            throw e;
          }
        }

        // ── ANY NON-SOLANA KIND IS REFUSED, LOUDLY ──
        // The EVM branch that stood here could only ever fail: it needed
        // `build.to`, and nothing upstream can send one (see BuildResponse).
        // Refusing explicitly is the honest version of what it already did,
        // and it fails in the same direction — the intent stays in SIGNING,
        // nothing is broadcast, and the sweeper reclaims the lock.
        setState({
          phase: "error",
          message:
            `UNSUPPORTED_BUILD_KIND:${build.kind} — cross-chain sells are ` +
            `Solana-source only today. Nothing was broadcast.`,
        });
        return null;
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

/**
 * EVM: the bundler already broadcast; just record the hash against the intent.
 *
 * ⚠️ NO CALLER TODAY — this function is dead in this module. run()'s only EVM
 * branch is refused with UNSUPPORTED_BUILD_KIND, so nothing reaches it. Kept
 * rather than deleted because the route it posts to still accepts an
 * `evmTxHash` body and advances the row on it (api/intents/[id]/submit), which
 * makes this the client half the EVM-sell revival in the BuildResponse docblock
 * needs. If that revival is abandoned, delete this WITH the rest of the seam,
 * not on its own.
 */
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
