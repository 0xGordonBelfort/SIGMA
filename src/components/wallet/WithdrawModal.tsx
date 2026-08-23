"use client";

// WithdrawModal — real on-chain withdrawal from the Sigma (Privy
// embedded) wallet, opened from the PortfolioPanel "Withdraw" quick
// action (both mounts: nav footer + Sigma Terminal top-right).
//
// Send mechanics — REUSES the exact trade-path plumbing, no new key
// handling or RPC config:
//   • Connection    — same `SOLANA_RPC_URL` + "confirmed" commitment
//                     the useSigma trade hook constructs.
//   • Signer        — `readWindowSigner()`, the window-scoped bridge
//                     published by <SigmaWalletBridge /> (identical to
//                     how buys/sells sign). Key material never touches
//                     this component — we hand Privy an unsigned tx
//                     and get a signed one back.
//   • Confirm       — blockhash + lastValidBlockHeight strategy at
//                     "confirmed", mirroring useSigma's sendInstructions,
//                     so a dropped tx aborts cleanly instead of hanging.
//
// Flow: form (token / recipient / amount) → review (irreversible-action
// confirm step) → sending → success (signature + explorer link) or a
// readable error banner back on the review step. The send button is
// disabled while in flight so a double-click can never double-send, and
// a post-broadcast failure whose outcome we can't prove (confirm
// timeout / dropped websocket) lands in a TERMINAL "unknown" state —
// never a retryable review — so a re-send can't double-spend either.
//
// SOL withdrawals keep a 0.002 SOL buffer out of "Max" so the transfer
// can still pay its own fee (and the account isn't left un-rentable).
// USDC withdrawals move the same devnet/mainnet mint balances.ts reads,
// and idempotently create the recipient's ATA (payer = sender) when it
// doesn't exist yet — sending USDC to a fresh wallet Just Works.
//
// USD-FIRST ENTRY (founder 2026-08-23): the amount field is DOLLARS for
// both assets. USDC is 1:1; SOL converts through the live useSolUsd
// oracle. The SOL amount is FROZEN when the user clicks "Review" —
// what the review screen approves is byte-for-byte what send()
// transfers, so an oracle tick between review and confirm can never
// change the on-chain amount. Oracle down → SOL entry is disabled with
// a plain notice (never a stale or guessed rate on a money path).

import { useCallback, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  Connection,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionExpiredBlockheightExceededError,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  ArrowUpRight,
  Check,
  ExternalLink,
  Loader2,
  TriangleAlert,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { usdPrecise } from "@/lib/launchpad/usdDisplay";
import { readWindowSigner } from "@/lib/solana/useSigma";
import {
  EXPLORER_CLUSTER_PARAM,
  SOLANA_RPC_URL,
  USDC_MINT,
} from "@/lib/solanaConfig";

type WithdrawToken = "SOL" | "USDC";
// "unknown" is the terminal state for a tx whose fate we couldn't
// establish (confirm timed out but the signature may still land) —
// it deliberately has NO retry button, because signing again could
// double-send while the first transfer is still live.
type Step = "form" | "review" | "sending" | "success" | "unknown";

/** SOL kept back from "Max" so the withdrawal can pay its own network
 *  fee (and the sender account isn't drained below rent). */
const SOL_FEE_BUFFER = 0.002;

/** USDC has 6 decimals on every cluster we run on. */
const USDC_DECIMALS = 6;

/** Hard ceiling on how long we'll wait for confirmation before
 *  surfacing a timeout error — belt-and-suspenders on top of the
 *  lastValidBlockHeight bound so the spinner can never spin forever.
 *  NOTE: unlike blockhash expiry, hitting this timeout does NOT mean
 *  the tx is dead — see the catch block in send() for how we avoid
 *  re-arming a retry while the first transfer may still land. */
const CONFIRM_TIMEOUT_MS = 90_000;

/** Conservative floor of SOL a USDC withdrawal needs to pay its own
 *  network fee (~5000 lamports, doubled for headroom). Without it the
 *  send is guaranteed to die at preflight with an unreadable RPC
 *  error, so we gate the review CTA instead. */
const USDC_FEE_FLOOR_SOL = 0.00001;

/** Rent-exempt minimum for an SPL token account — paid by the SENDER
 *  when the recipient's USDC ATA doesn't exist yet and we have to
 *  create it (payer = sender in the instruction below). */
const ATA_RENT_SOL = 0.00204;

function shortSig(sig: string): string {
  return `${sig.slice(0, 8)}…${sig.slice(-8)}`;
}

/** Floor-truncate to `dp` decimals. Used for "Max" and the Available
 *  figure: toFixed/toLocaleString round to NEAREST, which can round a
 *  9-decimal balance UP past the spendable ceiling — the displayed
 *  (or filled) value would then fail its own <= max validation. Any
 *  floored value always satisfies it. */
function floorTo(n: number, dp: number): number {
  const f = 10 ** dp;
  return Math.floor(n * f) / f;
}

export function WithdrawModal({ onClose }: { onClose: () => void }) {
  const wallet = useSigmaWallet();
  const { price: solUsd } = useSolUsd();

  // Same connection recipe as useSigma's trade path — one per mount,
  // memoized, "confirmed" commitment, centralized RPC URL.
  const connection = useMemo(
    () => new Connection(SOLANA_RPC_URL, "confirmed"),
    []
  );

  const [token, setToken] = useState<WithdrawToken>("SOL");
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [step, setStep] = useState<Step>("form");
  // Frozen at form→review: the USD figure shown AND the exact asset
  // amount send() will move (SOL resolved at freeze time).
  const [reviewUsd, setReviewUsd] = useState(0);
  const [reviewAssetAmount, setReviewAssetAmount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);

  const usdcAvailable = (wallet.usdcBalance ?? 0) > 0;

  // Spendable ceiling per token. SOL reserves the fee buffer (floored
  // at 0 for dust balances); USDC can go to zero — the SOL balance
  // pays the fee for an SPL transfer.
  const maxAmount = useMemo(() => {
    if (token === "SOL")
      return Math.max(0, (wallet.solBalance ?? 0) - SOL_FEE_BUFFER);
    return wallet.usdcBalance ?? 0;
  }, [token, wallet.solBalance, wallet.usdcBalance]);

  // The same ceiling in dollars — what the user actually types against.
  // Null while the oracle hasn't answered (SOL only): entry is gated,
  // never converted at a guessed rate.
  const maxUsd = useMemo(() => {
    if (token === "USDC") return maxAmount;
    return solUsd != null ? maxAmount * solUsd : null;
  }, [token, maxAmount, solUsd]);

  /** SOL entry needs the live price; USDC is 1:1 dollars. */
  const usdEntryReady = token === "USDC" || solUsd != null;

  // Live recipient validation — base58 decode via new PublicKey, a
  // self-send guard (sending to yourself only burns the fee), and an
  // on-curve check: PDAs and token accounts are valid 32-byte base58
  // but no key can ever sign for them, so SOL sent there is gone for
  // good (a classic mistake is pasting your own USDC ATA — explorers
  // label it "token account" — as the recipient). Standard wallets
  // block this; so do we, for both tokens.
  const recipientError = useMemo((): string | null => {
    const trimmed = recipient.trim();
    if (!trimmed) return null; // untouched — no error yet
    let pk: PublicKey;
    try {
      pk = new PublicKey(trimmed);
    } catch {
      return "Not a valid Solana address.";
    }
    if (wallet.address && pk.toBase58() === wallet.address) {
      return "That's this wallet's own address — pick a different recipient.";
    }
    if (!PublicKey.isOnCurve(pk.toBytes())) {
      return "That's a program or token account, not a wallet — funds sent there can't be recovered. Paste the recipient's main wallet address instead.";
    }
    return null;
  }, [recipient, wallet.address]);

  const recipientValid = recipient.trim().length > 0 && !recipientError;

  const parsedUsd = useMemo(() => {
    const n = Number(amount);
    return Number.isFinite(n) ? n : NaN;
  }, [amount]);

  // The on-chain asset amount the typed dollars resolve to right now.
  const assetAmount = useMemo(() => {
    if (!Number.isFinite(parsedUsd)) return NaN;
    if (token === "USDC") return parsedUsd;
    return solUsd != null ? parsedUsd / solUsd : NaN;
  }, [parsedUsd, token, solUsd]);

  const amountError = useMemo((): string | null => {
    if (!amount.trim()) return null; // untouched
    if (!Number.isFinite(parsedUsd) || parsedUsd <= 0)
      return "Enter an amount greater than zero.";
    if (!usdEntryReady) return null; // oracle notice + CTA gate handle it
    // Validate the CONVERTED base-unit amount with the exact rounding
    // the send path uses — a dust dollar figure can round to 0 lamports,
    // which would "succeed" on-chain moving nothing while still charging
    // the network fee.
    const baseUnits = Math.round(
      assetAmount * (token === "SOL" ? LAMPORTS_PER_SOL : 10 ** USDC_DECIMALS)
    );
    if (baseUnits < 1)
      return "Amount is below the smallest transferable unit.";
    // Tiny epsilon so "Max" (a float round-trip through the input)
    // never fails its own validation. Displayed ceiling is floored so
    // typing the shown figure always passes too.
    if (assetAmount > maxAmount + 1e-9)
      return `Exceeds the available ${usdPrecise(
        floorTo(maxUsd ?? 0, 2)
      )}.`;
    return null;
  }, [amount, parsedUsd, assetAmount, usdEntryReady, maxAmount, maxUsd, token]);

  const amountValid = amount.trim().length > 0 && !amountError;

  // The signer can be null while signed out / Privy still booting —
  // read it per render (cheap global read) so the CTA gates honestly.
  const signerReady = readWindowSigner() !== null;

  // USDC still needs SOL for the network fee (an SPL transfer's fee is
  // paid in lamports) — with zero SOL the send is guaranteed to die at
  // preflight with a raw RPC error, so gate the CTA with a readable
  // reason instead. The larger create-the-recipient's-ATA rent case is
  // checked in send() where we actually probe whether the ATA exists.
  const usdcFeeShort =
    token === "USDC" && (wallet.solBalance ?? 0) < USDC_FEE_FLOOR_SOL;

  const canReview =
    wallet.ready &&
    !!wallet.address &&
    signerReady &&
    recipientValid &&
    amountValid &&
    usdEntryReady &&
    !usdcFeeShort;

  const fillMax = () => {
    // FLOOR-truncate in DOLLARS (never toFixed — rounding to nearest
    // could push the figure past the spendable ceiling and fail the
    // validation the click was meant to satisfy). Flooring USD then
    // dividing by the same live price always lands ≤ maxAmount.
    if (maxUsd == null) return;
    setAmount(String(floorTo(maxUsd, 2)));
  };

  /** Freeze the dollars AND the exact asset amount, then review. */
  const goReview = () => {
    if (!Number.isFinite(assetAmount)) return;
    setReviewUsd(parsedUsd);
    // Belt-and-suspenders clamp: dust float noise can never overdraw.
    setReviewAssetAmount(Math.min(assetAmount, maxAmount));
    setError(null);
    setStep("review");
  };

  /** Build + sign + send + confirm the withdrawal. Runs only from the
   *  review step; every exit path clears the in-flight state. */
  const send = useCallback(async () => {
    if (step === "sending") return; // double-click guard
    const sender = wallet.address;
    if (!sender) {
      setError("Sigma wallet not connected.");
      return;
    }
    const signer = readWindowSigner();
    if (!signer) {
      setError("Sigma wallet isn't ready to sign — close and reopen the panel, or sign in again.");
      return;
    }
    setError(null);
    setStep("sending");
    // Hoisted so the catch block can tell "failed before broadcast"
    // (retry is trivially safe — nothing was sent) apart from "failed
    // after broadcast" (the tx may still land; a blind retry could
    // sign a SECOND transfer and move the funds twice).
    let sig: string | null = null;
    try {
      const senderPk = new PublicKey(sender);
      const recipientPk = new PublicKey(recipient.trim());

      // Assemble instructions per token.
      const tx = new Transaction();
      if (token === "SOL") {
        tx.add(
          SystemProgram.transfer({
            fromPubkey: senderPk,
            toPubkey: recipientPk,
            lamports: Math.round(reviewAssetAmount * LAMPORTS_PER_SOL),
          })
        );
      } else {
        // USDC — the SAME mint balances.ts reads (devnet-aware).
        const senderAta = getAssociatedTokenAddressSync(USDC_MINT, senderPk);
        const recipientAta = getAssociatedTokenAddressSync(
          USDC_MINT,
          recipientPk
        );
        // Create the recipient's ATA when missing (payer = sender).
        // On an RPC hiccup we include the idempotent create anyway —
        // it's a no-op on-chain when the account already exists.
        let recipientAtaExists = false;
        let ataProbeSucceeded = true;
        try {
          recipientAtaExists =
            (await connection.getAccountInfo(recipientAta, "confirmed")) !==
            null;
        } catch {
          recipientAtaExists = false;
          ataProbeSucceeded = false;
        }
        if (!recipientAtaExists) {
          // Creating the ATA costs ~0.00204 SOL rent on top of the tx
          // fee, paid by the sender. Fail HERE with a readable message
          // instead of letting preflight reject with a raw "Attempt to
          // debit an account…" RPC error. Only enforced when the probe
          // actually confirmed the ATA is missing — on an RPC hiccup we
          // fall through to the idempotent create as before.
          if (
            ataProbeSucceeded &&
            (wallet.solBalance ?? 0) < ATA_RENT_SOL + USDC_FEE_FLOOR_SOL
          ) {
            throw new Error(
              "The recipient doesn't hold USDC yet, so this withdrawal must also create their USDC account (a small network rent deposit, paid by you). Add a little more SOL to this wallet to cover it."
            );
          }
          tx.add(
            createAssociatedTokenAccountIdempotentInstruction(
              senderPk,
              recipientAta,
              recipientPk,
              USDC_MINT
            )
          );
        }
        tx.add(
          createTransferInstruction(
            senderAta,
            recipientAta,
            senderPk,
            BigInt(Math.round(reviewAssetAmount * 10 ** USDC_DECIMALS))
          )
        );
      }

      // Fresh blockhash inside the send (never cached across retries)
      // + explicit feePayer — same recipe as useSigma.
      const blockhash = await connection.getLatestBlockhash("confirmed");
      tx.feePayer = senderPk;
      tx.recentBlockhash = blockhash.blockhash;

      // Sign via the bridge — Privy holds the key; we never see it.
      // (`sentSig` is a const narrowing of the hoisted `sig` so the
      // closures below type-check — same value.)
      const signed = await signer.signTransaction(tx);
      const sentSig = await connection.sendRawTransaction(signed.serialize(), {
        preflightCommitment: "confirmed",
      });
      sig = sentSig;

      // Confirm — blockhash strategy (bounded by lastValidBlockHeight)
      // raced against a hard timeout so the spinner can't hang forever.
      const conf = await Promise.race([
        connection.confirmTransaction(
          {
            signature: sentSig,
            blockhash: blockhash.blockhash,
            lastValidBlockHeight: blockhash.lastValidBlockHeight,
          },
          "confirmed"
        ),
        new Promise<never>((_, reject) =>
          setTimeout(
            () =>
              reject(
                new Error(
                  `Confirmation timed out — check the transaction on the explorer (${shortSig(sentSig)}).`
                )
              ),
            CONFIRM_TIMEOUT_MS
          )
        ),
      ]);
      if (conf.value.err) {
        throw new Error(
          `Transaction failed on-chain: ${JSON.stringify(conf.value.err)}`
        );
      }

      setSignature(sig);
      setStep("success");
      // Refresh the panel's balances; a failure here shouldn't mask
      // the successful send.
      void wallet.refresh();
    } catch (e) {
      const message =
        e instanceof Error && e.message
          ? e.message
          : "Withdrawal failed — please try again.";

      // Nothing was broadcast — retrying is trivially safe.
      if (!sig) {
        setError(message);
        setStep("review");
        return;
      }

      // Blockhash expiry is the ONE post-broadcast failure that proves
      // the tx is dead (lastValidBlockHeight passed without inclusion),
      // so it's the only one that safely re-arms Confirm.
      if (e instanceof TransactionExpiredBlockheightExceededError) {
        setError(
          "The transaction expired before it was confirmed — nothing was sent. You can safely try again."
        );
        setStep("review");
        return;
      }

      // Any other post-broadcast failure (the 90s wall-clock timeout,
      // a websocket drop mid-confirm, …) means the signed tx MAY still
      // land — the timeout carries no tx-death guarantee the way
      // blockhash expiry does. Ask the RPC for the signature's fate
      // before deciding: blindly returning to a retryable review step
      // would invite the user to sign a SECOND transfer with a fresh
      // blockhash, and both could confirm (double-send).
      setSignature(sig);
      try {
        const st = await connection.getSignatureStatuses([sig]);
        const status = st.value[0];
        if (
          status?.confirmationStatus === "confirmed" ||
          status?.confirmationStatus === "finalized"
        ) {
          if (status.err) {
            // Landed AND failed — funds didn't move, retry is safe.
            setError(
              `Transaction failed on-chain: ${JSON.stringify(status.err)}`
            );
            setStep("review");
            return;
          }
          // Landed fine — the "timeout" was just a slow confirm.
          setStep("success");
          void wallet.refresh();
          return;
        }
      } catch {
        // Status probe failed too — fall through to the unknown state.
      }

      // Fate unknown: land in a TERMINAL state (explorer link, no
      // Confirm button) so the user verifies before ever re-sending.
      setError(message);
      setStep("unknown");
    }
  }, [step, wallet, recipient, token, reviewAssetAmount, connection]);

  // Client-only modal — nothing to portal during SSR.
  if (typeof document === "undefined") return null;

  const busy = step === "sending";

  return createPortal(
    // items-start + overflow-y-auto below sm: at 375×812 this card is taller
    // than the viewport (and the software keyboard halves it again), so
    // centering clipped both ends and stranded the "Review withdrawal" CTA
    // with no scroll path to it.
    <div
      className="fixed inset-0 z-[130] bg-black/85 backdrop-blur-md flex items-start justify-center overflow-y-auto sm:items-center px-4 py-6"
      onClick={(e) => e.target === e.currentTarget && !busy && onClose()}
    >
      <div
        role="dialog"
        aria-label="Withdraw"
        className="w-full max-w-[440px] rounded-3xl border border-ink-700 bg-ink-800 shadow-[0_24px_70px_-20px_rgba(16,185,129,0.35),0_0_0_1px_rgba(16,185,129,0.08)] overflow-hidden"
      >
        {/* ── Quiet brand band (matches FundWalletModal) ────────── */}
        <div className="relative bg-gradient-to-b from-emerald-500/10 via-emerald-500/5 to-transparent px-7 pt-7 pb-5">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            className="absolute top-4 right-4 h-9 w-9 rounded-full hover:bg-ink-800 inline-flex items-center justify-center text-ink-300 disabled:opacity-40"
          >
            <X size={18} />
          </button>
          <div className="flex items-center gap-3">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/30">
              <ArrowUpRight size={18} strokeWidth={2.5} />
            </span>
            <h3 className="text-[18px] font-extrabold tracking-tight text-white">
              Withdraw
            </h3>
          </div>
          <p className="text-[13px] text-ink-300 leading-relaxed mt-2.5 max-w-[36ch]">
            Send funds from your Sigma Wallet to any Solana address —
            amounts are in dollars. Withdrawals are on-chain and
            can&apos;t be reversed.
          </p>
        </div>

        {/* ── Body ─────────────────────────────────────────────── */}
        <div className="px-7 pb-7 pt-2 space-y-5">
          {step === "success" && signature ? (
            /* SUCCESS — signature + explorer link */
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-2xl bg-gradient-to-br from-emerald-500/15 via-emerald-500/8 to-transparent border border-emerald-500/30 px-4 py-3.5">
                <span className="shrink-0 inline-flex items-center justify-center h-8 w-8 rounded-xl bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/30">
                  <Check size={15} strokeWidth={2.75} />
                </span>
                <div className="min-w-0 pt-0.5">
                  <div className="text-[13px] font-bold text-emerald-200">
                    Withdrawal sent
                  </div>
                  <p className="text-[12px] text-emerald-100/80 leading-relaxed mt-0.5 tabular-nums">
                    {usdPrecise(reviewUsd)} in {token} →{" "}
                    {recipient.trim().slice(0, 4)}…{recipient.trim().slice(-4)}
                  </p>
                </div>
              </div>
              <a
                href={`https://explorer.solana.com/tx/${signature}${EXPLORER_CLUSTER_PARAM}`}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full flex items-center justify-center gap-2 h-11 rounded-xl border border-ink-700 bg-ink-900/60 hover:bg-ink-800 transition text-[13px] font-bold text-white"
              >
                <ExternalLink size={14} />
                <span className="font-mono text-[12px]">{shortSig(signature)}</span>
              </a>
              <button
                type="button"
                onClick={onClose}
                className="w-full h-11 rounded-xl bg-green-500 hover:bg-green-400 text-black font-extrabold text-[15px] tracking-tight transition-all duration-150 ease-out active:scale-[0.98]"
              >
                Done
              </button>
            </div>
          ) : step === "unknown" && signature ? (
            /* UNKNOWN — tx broadcast but fate unestablished. Terminal
               on purpose: no Confirm button, because the signed tx may
               still land and a re-send would move the funds twice. */
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-2xl border border-yellow-500/30 bg-yellow-500/10 px-4 py-3.5">
                <TriangleAlert
                  size={15}
                  className="shrink-0 mt-0.5 text-yellow-400"
                />
                <div className="min-w-0">
                  <div className="text-[13px] font-bold text-yellow-200">
                    Transaction status unknown
                  </div>
                  <p className="text-[12px] text-yellow-100/80 leading-relaxed mt-0.5">
                    The withdrawal was broadcast but confirmation didn&apos;t
                    come back in time — it may still complete. Check the
                    transaction on the explorer before sending again, or
                    your funds could move twice.
                  </p>
                </div>
              </div>
              <a
                href={`https://explorer.solana.com/tx/${signature}${EXPLORER_CLUSTER_PARAM}`}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full flex items-center justify-center gap-2 h-11 rounded-xl border border-ink-700 bg-ink-900/60 hover:bg-ink-800 transition text-[13px] font-bold text-white"
              >
                <ExternalLink size={14} />
                <span className="font-mono text-[12px]">
                  {shortSig(signature)}
                </span>
              </a>
              <button
                type="button"
                onClick={onClose}
                className="w-full h-11 rounded-xl border border-ink-700 bg-white/[0.04] hover:bg-white/[0.08] text-white font-bold text-[15px] transition"
              >
                Close
              </button>
            </div>
          ) : step === "review" || step === "sending" ? (
            /* REVIEW / SENDING — irreversible-action confirm step */
            <div className="space-y-4">
              {error && (
                <div className="flex items-start gap-2.5 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3">
                  <TriangleAlert
                    size={15}
                    className="shrink-0 mt-0.5 text-red-400"
                  />
                  <p className="text-[12px] text-red-200 leading-relaxed break-words min-w-0">
                    {error}
                  </p>
                </div>
              )}
              <div className="rounded-2xl border border-ink-700 bg-ink-900/40 overflow-hidden divide-y divide-ink-700/70">
                <div className="px-4 py-3">
                  <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-ink-500 mb-1">
                    Amount
                  </div>
                  <div className="text-[16px] font-extrabold text-white tabular-nums">
                    {usdPrecise(reviewUsd)}{" "}
                    <span className="text-[12px] font-bold text-ink-400">
                      in {token}
                    </span>
                  </div>
                </div>
                <div className="px-4 py-3">
                  <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-ink-500 mb-1">
                    To
                  </div>
                  <div className="font-mono text-[12px] text-white break-all leading-relaxed">
                    {recipient.trim()}
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-ink-500 leading-relaxed">
                Double-check the address — on-chain transfers can&apos;t be
                undone or recalled.
              </p>
              <div className="flex gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setStep("form");
                  }}
                  disabled={busy}
                  className="flex-1 h-11 rounded-xl border border-ink-700 bg-white/[0.04] hover:bg-white/[0.08] text-white font-bold text-[14px] transition disabled:opacity-40"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={() => void send()}
                  disabled={busy}
                  className={cn(
                    "flex-1 h-11 inline-flex items-center justify-center gap-2 rounded-xl bg-green-500 text-black font-extrabold text-[14px] tracking-tight transition-all duration-150 ease-out",
                    busy
                      ? "opacity-70 cursor-wait"
                      : "hover:bg-green-400 active:scale-[0.98]"
                  )}
                >
                  {busy ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      <span>Sending…</span>
                    </>
                  ) : (
                    <span>Confirm withdrawal</span>
                  )}
                </button>
              </div>
            </div>
          ) : (
            /* FORM — token / recipient / amount */
            <div className="space-y-4">
              {/* Token toggle */}
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-400 mb-2">
                  Asset
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {(["SOL", "USDC"] as const).map((t) => {
                    const disabled = t === "USDC" && !usdcAvailable;
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() => {
                          setToken(t);
                          setAmount("");
                        }}
                        disabled={disabled}
                        title={
                          disabled ? "No USDC in this wallet yet" : undefined
                        }
                        className={cn(
                          "h-10 rounded-xl border text-[13px] font-bold transition",
                          token === t
                            ? "border-green-400/50 bg-green-400/10 text-green-300"
                            : "border-ink-700 bg-ink-900/40 text-ink-300 hover:bg-ink-800",
                          disabled && "opacity-40 cursor-not-allowed"
                        )}
                      >
                        {t}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Recipient */}
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-400 mb-2">
                  Recipient address
                </div>
                <input
                  type="text"
                  value={recipient}
                  onChange={(e) => setRecipient(e.target.value)}
                  placeholder="Solana address"
                  spellCheck={false}
                  autoComplete="off"
                  className={cn(
                    "w-full h-11 rounded-xl border bg-ink-900/60 px-3.5 font-mono text-[12px] text-white placeholder:text-ink-600 outline-none transition",
                    recipientError
                      ? "border-red-500/50 focus:border-red-400"
                      : "border-ink-700 focus:border-green-400/50"
                  )}
                />
                {recipientError && (
                  <p className="text-[11px] text-red-400 mt-1.5">
                    {recipientError}
                  </p>
                )}
              </div>

              {/* Amount */}
              <div>
                <div className="flex items-baseline justify-between mb-2">
                  <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-400">
                    Amount
                  </div>
                  <div className="text-[11px] text-ink-500 tabular-nums">
                    {/* Floor-truncated so typing the displayed figure
                        always passes the <= max validation. */}
                    Available:{" "}
                    {maxUsd == null ? "—" : usdPrecise(floorTo(maxUsd, 2))}
                  </div>
                </div>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[14px] font-bold text-ink-400">
                    $
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                    autoComplete="off"
                    className={cn(
                      "w-full h-11 rounded-xl border bg-ink-900/60 pl-7 pr-16 text-[14px] font-bold text-white tabular-nums placeholder:text-ink-600 outline-none transition",
                      amountError
                        ? "border-red-500/50 focus:border-red-400"
                        : "border-ink-700 focus:border-green-400/50"
                    )}
                  />
                  <button
                    type="button"
                    onClick={fillMax}
                    disabled={maxUsd == null || maxUsd <= 0}
                    className="absolute right-2 top-1/2 -translate-y-1/2 h-7 px-2.5 rounded-lg bg-green-400/10 border border-green-400/30 text-[11px] font-bold text-green-300 hover:bg-green-400/20 transition disabled:opacity-40"
                  >
                    Max
                  </button>
                </div>
                {amountError ? (
                  <p className="text-[11px] text-red-400 mt-1.5">{amountError}</p>
                ) : token === "SOL" && !usdEntryReady ? (
                  <p className="text-[11px] text-yellow-400 mt-1.5">
                    Live price unavailable right now — dollar entry needs
                    it. Try again in a moment.
                  </p>
                ) : token === "SOL" ? (
                  <p className="text-[11px] text-ink-500 mt-1.5">
                    A small amount is reserved for network fees.
                  </p>
                ) : usdcFeeShort ? (
                  <p className="text-[11px] text-red-400 mt-1.5">
                    You need a small network-fee balance in this wallet
                    before USDC can be sent.
                  </p>
                ) : null}
              </div>

              <button
                type="button"
                onClick={goReview}
                disabled={!canReview}
                className={cn(
                  "w-full h-11 rounded-xl bg-green-500 text-black font-extrabold text-[15px] tracking-tight transition-all duration-150 ease-out",
                  canReview
                    ? "hover:bg-green-400 active:scale-[0.98] shadow-[0_10px_28px_-12px_rgba(74,222,128,0.7)]"
                    : "opacity-40 cursor-not-allowed"
                )}
              >
                {!wallet.ready || !wallet.address
                  ? "Wallet not connected"
                  : !signerReady
                    ? "Wallet signer not ready"
                    : usdcFeeShort
                      ? "Need funds for network fees"
                      : !usdEntryReady
                        ? "Waiting for live price"
                        : "Review withdrawal"}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
