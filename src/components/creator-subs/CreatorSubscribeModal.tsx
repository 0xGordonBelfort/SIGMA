"use client";

// CreatorSubscribeModal — the fan-side USDC checkout for a creator
// subscription. Two-phase against /api/creator-subs/[username]/checkout:
//
//   1. GET → server-quoted legs: creator net (93%) + platform fee (7%,
//      CREATOR_SUB_PLATFORM_FEE_BPS server-side — this component never
//      does fee math, it renders the quoted legs).
//   2. ONE transaction with TWO SPL transfer instructions from those
//      legs, signed via the Sigma Wallet bridge
//      (lib/payments/signPayment.ts: a fresh creator wallet Just Works),
//      never for more than the price on screen; followed to its end on
//      the chain (lib/payments/walletPayment.ts).
//   3. POST the signature → server verifies BOTH legs atomically
//      (payer-bound) and mints/extends the subscription.
//
// States: no-wallet / signer / insufficient-USDC hints; sending;
// success (period end shown); not paid (a fresh try is safe); paid and not
// on the account yet, where "Finish" only POSTs again, with what it was
// paid with, and after a reload or another visit too. Optional
// referral field (validated live; RECORDED only — no payout accrual is
// specced for creator subs). `demo` freezes any state for previews.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Loader2, Lock, Wallet, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { phoneLayoutNow } from "@/components/feed/home/usePhoneLayout";
import { SlideOnPhone } from "@/components/ui/SlideOnPhone";
import type { KeptPayment } from "@/lib/payments/keptPayment";
import { signUsdc } from "@/lib/payments/signPayment";
import { useWalletPayment } from "@/lib/payments/useWalletPayment";
import { NotPaid, WALLET_LOADING } from "@/lib/payments/walletPayment";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { readWindowSigner } from "@/lib/solana/useSigma";
import { getConnection } from "@/lib/solanaConfig";

/** What a payment to this creator is kept under (lib/payments/keptPayment.ts). */
export const creatorSale = (username: string) => `creator:${username.toLowerCase()}`;

/** What a payment is claimed with: as it stood when it was made. */
interface Bought {
  referral: string | null;
  quote: string | null;
}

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
  /** The wallets the server takes a payment from. */
  payFrom?: string[];
}

const NOT_OFFERED = "This creator isn't offering subscriptions right now.";
const TRY_AGAIN = "Couldn't start the checkout — try again.";

/** The terms of a month, or why there are none. */
async function askTerms(username: string): Promise<CheckoutInit> {
  const res = await fetch(`/api/creator-subs/${username}/checkout`);
  const terms = (await res.json().catch(() => null)) as (CheckoutInit & { error?: string }) | null;
  if (res.ok && Array.isArray(terms?.legs)) return terms;
  throw new NotPaid(
    terms?.error === "NOT_ENABLED" || terms?.error === "NOT_ENTITLED"
      ? NOT_OFFERED
      : terms?.error === "CREATOR_WALLET_MISSING"
        ? "This creator hasn't set up their wallet yet."
        : terms?.error === "NOT_MIGRATED"
          ? phoneLayoutNow()
            ? "Creator subscriptions aren't available right now."
            : "Creator subscriptions are coming online soon."
          : TRY_AGAIN
  );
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
  const [priceUsd, setPriceUsd] = useState<number | null>(
    demo && "priceUsd" in demo ? demo.priceUsd : null
  );
  const [isRenewal, setIsRenewal] = useState(
    demo?.state === "idle" ? !!demo.renewal : false
  );
  /** Why this can't be bought, where the server says so. */
  const [refused, setRefused] = useState<string | null>(null);
  const [referral, setReferral] = useState("");

  const wallet = useSigmaWallet();
  const payment = useWalletPayment<Bought, string | null>({
    what: creatorSale(creator.username),
    wallet: demo ? null : wallet.address,
    open: open && !demo,
    record: claim,
    onPaid: () => {
      onSubscribed?.();
      void wallet.refresh();
    },
  });
  const sending = demo?.state === "sending" || payment.busy;
  const done = demo?.state === "success" || payment.paid !== null;
  /** Paid, and not on the account yet: the button only finishes that. */
  const waits = payment.kept !== null && !payment.busy;
  const error =
    demo?.state === "not_enabled" ? NOT_OFFERED : (payment.said ?? refused);

  // Price preview on open. Nothing can be paid before it is known, so a read that
  // fails is made again; the terms are asked for once more at pay time.
  useEffect(() => {
    if (!open || demo) return;
    let over = false;
    let again: ReturnType<typeof setTimeout>;
    const read = (pause: number) =>
      askTerms(creator.username).then(
        (terms) => {
          if (over) return;
          setPriceUsd(terms.priceUsd);
          setIsRenewal(!!terms.renewal);
          setRefused(null);
        },
        (e: Error) => {
          if (over) return;
          if (e instanceof NotPaid && e.message !== TRY_AGAIN) setRefused(e.message);
          else again = setTimeout(() => void read(Math.min(pause * 2, 30_000)), pause);
        }
      );
    void read(2_000);
    return () => {
      over = true;
      clearTimeout(again);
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
    walletConnected && signerReady && !balancesUnknown && !usdcShort && priceUsd !== null;
  const hint = !walletConnected
    ? "Connect your Sigma Wallet to subscribe."
    : !signerReady
      ? WALLET_LOADING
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

  /** Told what the payment was made for, never what the fields say by now. */
  async function claim(kept: KeptPayment<Bought>) {
    const res = await fetch(`/api/creator-subs/${creator.username}/checkout`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ signature: kept.signature, walletAddress: kept.wallet, ...kept.bought }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
    return (data.subscription?.currentPeriodEnd as string | undefined) ?? null;
  }

  function pay() {
    if (demo) return;
    void payment.pay(async () => {
      // 1) Server-quoted legs.
      const terms = await askTerms(creator.username);
      // 2) ONE tx, one leg for each. Only a balance we actually KNOW refuses: an
      //    unknown one (RPC down) must not masquerade as an empty wallet.
      const bought = { referral: referral.trim() || null, quote: terms.quote ?? null };
      return signUsdc(
        { connection: getConnection(), wallet, signer: readWindowSigner(), payFrom: terms.payFrom, shown: priceUsd, show: setPriceUsd, bought },
        terms.mint,
        terms.legs
      );
    });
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
          {done ? (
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
                  {payment.paid?.answer
                    ? ` through ${new Date(payment.paid.answer).toLocaleDateString(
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
                value={payment.kept ? (payment.kept.bought.referral ?? "") : referral}
                onChange={(e) => setReferral(e.target.value)}
                disabled={sending || waits}
                placeholder="Referral code or @handle (optional)"
                spellCheck={false}
                autoComplete="off"
                className="w-full h-8 rounded-lg border border-ink-700 bg-ink-900/60 px-2.5 text-[11px] text-white placeholder:text-ink-600 outline-none focus:border-green-400/50 transition"
              />
              <SlideOnPhone
                // "Finish" pays nothing: it stays a button.
                when={!waits}
                label={sending ? "Subscribing…" : isRenewal ? "Slide to renew" : "Slide to subscribe"}
                ready={canPay}
                busy={sending}
                onConfirm={pay}
              >
              <button
                type="button"
                onClick={() => (waits ? void payment.finish() : pay())}
                disabled={sending || (!waits && !canPay)}
                className={cn(
                  "w-full h-10 inline-flex items-center justify-center gap-2 rounded-xl bg-green-500 text-black text-[13px] font-extrabold transition-all duration-150 ease-out",
                  sending
                    ? "opacity-70 cursor-wait"
                    : !canPay && !waits
                      ? "opacity-40 cursor-not-allowed"
                      : "hover:bg-green-400 active:scale-[0.97]"
                )}
              >
                {sending ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    Confirming…
                  </>
                ) : waits ? (
                  "Finish"
                ) : (
                  <>
                    <Wallet size={14} strokeWidth={2.5} />
                    {isRenewal ? "Renew" : "Subscribe"} — $
                    {priceUsd ?? "…"}/mo USDC
                  </>
                )}
              </button>
              </SlideOnPhone>
              {hint && !sending && !waits && (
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
