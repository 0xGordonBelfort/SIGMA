"use client";

// CreatorSubscribeModal — the fan-side USDC checkout for a creator
// subscription. Two-phase against /api/creator-subs/[username]/checkout:
//
//   1. GET → server-quoted legs: creator net (93%) + platform fee (7%,
//      CREATOR_SUB_PLATFORM_FEE_BPS server-side — this component never
//      does fee math, it renders the quoted legs).
//   2. Build ONE transaction with TWO SPL transfer instructions from
//      those legs, sign via the Sigma Wallet bridge — the exact
//      WithdrawModal/BadgesModal recipe: idempotent recipient-ATA
//      create for EVERY leg destination (a fresh creator wallet Just
//      Works), SOL fee-floor gate, fresh blockhash, confirm raced
//      against a hard timeout, double-send guard.
//   3. POST the signature → server verifies BOTH legs atomically
//      (payer-bound) and mints/extends the subscription.
//
// States: no-wallet / signer / insufficient-USDC hints; sending;
// success (period end shown); post-broadcast uncertainty is terminal
// with a POST-only "Retry verification" (never re-signs). Optional
// referral field (validated live; RECORDED only — no payout accrual is
// specced for creator subs). `demo` freezes any state for previews.

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  Connection,
  PublicKey,
  Transaction,
  TransactionExpiredBlockheightExceededError,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { Check, Loader2, Lock, Wallet, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { phoneLayoutNow } from "@/components/feed/home/usePhoneLayout";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { readWindowSigner } from "@/lib/solana/useSigma";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";

const USDC_FEE_FLOOR_SOL = 0.00001;
const ATA_RENT_SOL = 0.00204;
const CONFIRM_TIMEOUT_MS = 90_000;

interface CheckoutInit {
  creator: { username: string; displayName: string | null };
  mint: string;
  amountUsd: number;
  amountAtomic: number;
  legs: { destination: string; amountAtomic: number; purpose: string }[];
  renewal: { currentPeriodEnd: string } | null;
  priceUsd: number;
  /** Signed terms the confirm is checked against (null if the server
   *  couldn't sign one — confirm then re-derives live terms). */
  quote?: string | null;
}

export type CreatorSubscribeDemo =
  | { state: "idle"; priceUsd: number; renewal?: boolean }
  | { state: "sending"; priceUsd: number }
  | { state: "success"; priceUsd: number }
  | { state: "not_enabled" };

export function CreatorSubscribeModal({
  creator,
  open,
  onClose,
  onSubscribed,
  demo,
}: {
  creator: { username: string; displayName?: string | null };
  open: boolean;
  onClose: () => void;
  /** Fired after a verified subscribe so hosts can refetch gates. */
  onSubscribed?: () => void;
  demo?: CreatorSubscribeDemo;
}) {
  type Phase = "idle" | "sending" | "success" | "unknown" | "error";
  const [phase, setPhase] = useState<Phase>(
    demo?.state === "sending"
      ? "sending"
      : demo?.state === "success"
        ? "success"
        : "idle"
  );
  const [error, setError] = useState<string | null>(
    demo?.state === "not_enabled"
      ? "This creator isn't offering subscriptions right now."
      : null
  );
  const [sig, setSig] = useState<string | null>(null);
  // The quote the in-flight payment was built from — sent with every
  // confirm (including "Retry verification") so a price/wallet change after
  // the money moved can't strand it.
  const [paidQuote, setPaidQuote] = useState<string | null>(null);
  const [periodEnd, setPeriodEnd] = useState<string | null>(null);
  const [priceUsd, setPriceUsd] = useState<number | null>(
    demo && "priceUsd" in demo ? demo.priceUsd : null
  );
  const [isRenewal, setIsRenewal] = useState(
    demo?.state === "idle" ? !!demo.renewal : false
  );
  const [referral, setReferral] = useState("");

  const wallet = useSigmaWallet();
  const connection = useMemo(
    () => new Connection(SOLANA_RPC_URL, "confirmed"),
    []
  );

  // Price preview on open (the init GET also runs at pay time — this
  // fetch is display-only and skipped in demo mode).
  useEffect(() => {
    if (!open || demo) return;
    let cancelled = false;
    fetch(`/api/creator-subs/${creator.username}/checkout`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: CheckoutInit | null) => {
        if (cancelled || !data) return;
        setPriceUsd(data.priceUsd);
        setIsRenewal(!!data.renewal);
      })
      .catch(() => {
        // Display only: the same read runs again at pay time and reports
        // there.
      });
    return () => {
      cancelled = true;
    };
  }, [open, demo, creator.username]);

  const signerReady = readWindowSigner() !== null;
  const walletConnected = wallet.ready && !!wallet.address;
  /** A null balance means UNKNOWN — still in flight, or the RPC refused
   *  (lib/privy/balances returns null on failure rather than throwing).
   *  It does NOT mean zero. Treating it as zero is how a funded buyer got
   *  told "Not enough USDC": the gate below read null as "not short" and
   *  left the button live, while pay() coerced the same null to 0 and
   *  refused. Both now read it as "don't know yet" — the CTA waits. */
  const balancesUnknown =
    walletConnected && (wallet.usdcBalance === null || wallet.solBalance === null);
  const usdcShort =
    walletConnected &&
    priceUsd != null &&
    wallet.usdcBalance !== null &&
    wallet.usdcBalance < priceUsd;
  const canPay =
    walletConnected && signerReady && !balancesUnknown && !usdcShort;
  const hint = !walletConnected
    ? "Connect your Sigma Wallet to subscribe."
    : !signerReady
      ? "Wallet signer not ready — sign in again."
      : balancesUnknown
        ? "Checking your wallet balance…"
        : usdcShort
          ? `Not enough USDC — $${priceUsd} needed.`
          : null;

  // The balance hook fetches once per address with no retry, so a single
  // RPC hiccup would otherwise park the CTA on "Checking…" for the life of
  // the page. Re-ask on every open — closing and reopening the sheet is the
  // recovery, and it costs one RPC call rather than a poll.
  useEffect(() => {
    if (!open || demo || !balancesUnknown) return;
    void wallet.refresh();
    // Deliberately keyed on `open` alone: this is a one-shot nudge per
    // opening, not a poll that would hammer a rate-limited RPC.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, demo]);

  async function claim(signature: string, walletAddress: string, quote: string | null) {
    const res = await fetch(`/api/creator-subs/${creator.username}/checkout`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        signature,
        walletAddress,
        referral: referral.trim() || null,
        ...(quote ? { quote } : {}),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        res.status === 402
          ? "The payment couldn't be verified on-chain yet."
          : "The server couldn't record the subscription."
      );
    }
    setPeriodEnd(data.subscription?.currentPeriodEnd ?? null);
    setSig(null);
    setError(null);
    setPhase("success");
    onSubscribed?.();
    void wallet.refresh();
  }

  async function retryClaim() {
    if (phase !== "unknown" || !sig || !wallet.address) return;
    setError(null);
    setPhase("sending");
    try {
      await claim(sig, wallet.address, paidQuote);
    } catch (e) {
      setError(
        `${e instanceof Error ? e.message : "Verification failed."} Retry in a minute — the subscription is claimed by its signature and can never be charged twice.`
      );
      setPhase("unknown");
    }
  }

  async function pay() {
    if (demo) return;
    if (phase !== "idle" && phase !== "error") return;
    setError(null);
    setPhase("sending");
    let sentSig: string | null = null;
    let quote: string | null = null;
    try {
      // 1) Server-quoted legs.
      const initRes = await fetch(
        `/api/creator-subs/${creator.username}/checkout`
      );
      const init = (await initRes.json().catch(() => null)) as
        | (CheckoutInit & { error?: string })
        | null;
      if (!initRes.ok || !init || !Array.isArray(init.legs)) {
        throw new Error(
          init?.error === "NOT_ENABLED" || init?.error === "NOT_ENTITLED"
            ? "This creator isn't offering subscriptions right now."
            : init?.error === "CREATOR_WALLET_MISSING"
              ? "This creator hasn't set up their wallet yet."
              : init?.error === "NOT_MIGRATED"
                ? phoneLayoutNow()
                  ? "Creator subscriptions aren't available right now."
                  : "Creator subscriptions are coming online soon."
                : "Couldn't start the checkout — try again."
        );
      }
      setPriceUsd(init.priceUsd);
      quote = init.quote ?? null;
      setPaidQuote(quote);

      const sender = wallet.address;
      const signer = readWindowSigner();
      if (!sender || !signer) {
        throw new Error("Sigma Wallet isn't ready to sign — sign in again.");
      }
      // Only refuse on a balance we actually KNOW. An unknown balance (RPC
      // down) must not masquerade as an empty wallet — let the transfer go
      // to the chain, which refuses an underfunded transfer authoritatively.
      if (wallet.usdcBalance !== null && wallet.usdcBalance < init.amountUsd) {
        throw new Error(`Not enough USDC — $${init.amountUsd} needed.`);
      }

      // 2) ONE tx, TWO legs — WithdrawModal's recipe per destination.
      const senderPk = new PublicKey(sender);
      const mintPk = new PublicKey(init.mint);
      const senderAta = getAssociatedTokenAddressSync(mintPk, senderPk);
      const tx = new Transaction();
      let missingAtas = 0;
      for (const leg of init.legs) {
        const destPk = new PublicKey(leg.destination);
        const destAta = getAssociatedTokenAddressSync(mintPk, destPk, true);
        let exists = false;
        try {
          exists =
            (await connection.getAccountInfo(destAta, "confirmed")) !== null;
        } catch {
          exists = false; // idempotent create is a no-op if wrong
        }
        if (!exists) {
          missingAtas++;
          tx.add(
            createAssociatedTokenAccountIdempotentInstruction(
              senderPk,
              destAta,
              destPk,
              mintPk
            )
          );
        }
        tx.add(
          createTransferInstruction(
            senderAta,
            destAta,
            senderPk,
            BigInt(Math.round(leg.amountAtomic))
          )
        );
      }
      const solNeeded = USDC_FEE_FLOOR_SOL + missingAtas * ATA_RENT_SOL;
      // Same rule as the USDC leg — an unknown SOL balance is not zero, and
      // "You need ~0.0000 SOL" was the tell that it was being read as one.
      if (wallet.solBalance !== null && wallet.solBalance < solNeeded) {
        throw new Error(
          "This payment can't go through from this wallet right now. Nothing was charged — try again shortly, or contact support."
        );
      }

      const blockhash = await connection.getLatestBlockhash("confirmed");
      tx.feePayer = senderPk;
      tx.recentBlockhash = blockhash.blockhash;

      const signed = await signer.signTransaction(tx);
      const s = await connection.sendRawTransaction(signed.serialize(), {
        preflightCommitment: "confirmed",
      });
      sentSig = s;

      const conf = await Promise.race([
        connection.confirmTransaction(
          {
            signature: s,
            blockhash: blockhash.blockhash,
            lastValidBlockHeight: blockhash.lastValidBlockHeight,
          },
          "confirmed"
        ),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error("Confirmation timed out.")),
            CONFIRM_TIMEOUT_MS
          )
        ),
      ]);
      if (conf.value.err) {
        throw new Error(
          `Transfer failed on-chain: ${JSON.stringify(conf.value.err)}`
        );
      }

      // 3) Claim.
      await claim(s, sender, quote);
    } catch (e) {
      const message =
        e instanceof Error && e.message ? e.message : "Payment failed.";
      if (!sentSig) {
        setError(message);
        setPhase("error");
        return;
      }
      if (e instanceof TransactionExpiredBlockheightExceededError) {
        setError(
          "The transaction expired before confirming — nothing was sent. You can safely try again."
        );
        setPhase("error");
        return;
      }
      // Probe once; landed-clean → idempotent claim, else terminal.
      try {
        const st = await connection.getSignatureStatuses([sentSig]);
        const status = st.value[0];
        if (
          status?.confirmationStatus === "confirmed" ||
          status?.confirmationStatus === "finalized"
        ) {
          if (status.err) {
            setError(
              `Transfer failed on-chain: ${JSON.stringify(status.err)}`
            );
            setPhase("error");
            return;
          }
          await claim(sentSig, wallet.address!, quote);
          return;
        }
      } catch {
        /* fall through */
      }
      setSig(sentSig);
      setError(
        `${message} The payment may still be settling (${sentSig.slice(0, 8)}…). Use "Retry verification" — it can never charge twice.`
      );
      setPhase("unknown");
    }
  }

  if (!open) return null;
  if (typeof document === "undefined") return null;

  const name = creator.displayName ?? `@${creator.username}`;

  const modal = (
    <div
      className="fixed inset-0 z-[210] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Subscribe to ${name}`}
    >
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 bg-black/60 backdrop-blur-sm cursor-default"
      />
      <div
        className="relative w-full max-w-[400px] rounded-3xl border border-ink-600 bg-ink-800 overflow-hidden"
        style={{
          boxShadow:
            "0 24px 60px rgba(0,0,0,0.7), 0 0 0 1px rgba(74,222,128,0.22), 0 0 60px rgba(74,222,128,0.08)",
        }}
      >
        <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-4 border-b border-ink-700/60">
          <div className="min-w-0">
            <h2 className="text-[16px] font-extrabold text-white tracking-tight inline-flex items-center gap-2">
              <Lock size={15} className="text-green-400" />
              {isRenewal ? "Renew subscription" : `Subscribe to ${name}`}
            </h2>
            <p className="mt-0.5 text-[12px] text-ink-300">
              {priceUsd != null ? `$${priceUsd}/mo` : "…"} · USDC · unlocks
              subscriber-only posts &amp; live rooms.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="h-8 w-8 shrink-0 rounded-full inline-flex items-center justify-center bg-ink-800 border border-ink-700 hover:border-green-500/55 text-ink-300 hover:text-white transition"
          >
            <X size={14} />
          </button>
        </div>

        <div className="px-5 py-4 space-y-3">
          {phase === "success" ? (
            <div className="space-y-3">
              <div className="flex items-start gap-3 rounded-2xl border border-green-500/30 bg-green-500/10 px-4 py-3">
                <Check
                  size={16}
                  strokeWidth={3}
                  className="shrink-0 mt-0.5 text-green-300"
                />
                <div className="text-[13px] text-green-200 leading-snug">
                  <span className="font-extrabold">Subscribed!</span>{" "}
                  {name}&apos;s subscriber-only content is unlocked
                  {periodEnd
                    ? ` through ${new Date(periodEnd).toLocaleDateString(
                        undefined,
                        { month: "short", day: "numeric" }
                      )}`
                    : ""}
                  . 93% went straight to their wallet.
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-full h-10 rounded-xl bg-green-500 hover:bg-green-400 text-black font-extrabold text-[14px] transition"
              >
                Done
              </button>
            </div>
          ) : (
            <>
              {/* Referral — optional, recorded on the sub row. */}
              <input
                type="text"
                value={referral}
                onChange={(e) => setReferral(e.target.value)}
                placeholder="Referral code or @handle (optional)"
                spellCheck={false}
                autoComplete="off"
                className="w-full h-8 rounded-lg border border-ink-700 bg-ink-900/60 px-2.5 text-[11px] text-white placeholder:text-ink-600 outline-none focus:border-green-400/50 transition"
              />
              <button
                type="button"
                onClick={() => void (phase === "unknown" ? retryClaim() : pay())}
                disabled={
                  phase === "sending" ||
                  ((phase === "idle" || phase === "error") && !canPay)
                }
                className={cn(
                  "w-full h-10 inline-flex items-center justify-center gap-2 rounded-xl bg-green-500 text-black text-[13px] font-extrabold transition-all duration-150 ease-out",
                  phase === "sending"
                    ? "opacity-70 cursor-wait"
                    : !canPay && phase !== "unknown"
                      ? "opacity-40 cursor-not-allowed"
                      : "hover:bg-green-400 active:scale-[0.97]"
                )}
              >
                {phase === "sending" ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    Confirming…
                  </>
                ) : phase === "unknown" ? (
                  "Retry verification"
                ) : (
                  <>
                    <Wallet size={14} strokeWidth={2.5} />
                    {isRenewal ? "Renew" : "Subscribe"} — $
                    {priceUsd ?? "…"}/mo USDC
                  </>
                )}
              </button>
              {hint && (phase === "idle" || phase === "error") && (
                <p className="text-[11px] leading-snug text-ink-500">{hint}</p>
              )}
              {error && (
                <p
                  className="text-[11px] leading-snug text-red-400"
                  role="alert"
                >
                  {error}
                </p>
              )}
              <p className="text-[10px] leading-snug text-ink-500">
                One on-chain payment, split at the source: 93% to the
                creator&apos;s wallet, 7% platform fee. Renews manually —
                no auto-charge.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );

  return createPortal(modal, document.body);
}
