"use client";

// CreatorSubscribeModal (profile) — the subscribe sheet a profile
// header opens. It is the STATE + COPY layer; the money is handled by
// the live checkout modal it mounts (@/components/creator-subs/
// CreatorSubscribeModal), so there is exactly one implementation of the
// two-leg USDC transfer in the app and this file never touches Solana,
// never does fee math, and never invents a price.
//
// Everything rendered here comes from the server:
//   GET /api/creator-subs/[username]           → enabled, priceUsd,
//                                                subscribed, subStatus,
//                                                currentPeriodEnd
//   GET /api/creator-subs/[username]/checkout  → the live quote, and —
//        just as importantly — the reason a purchase would FAIL
//        (401 unauthenticated, 409 NOT_ENABLED, 409
//        CREATOR_WALLET_MISSING, 503 NOT_MIGRATED). When the sale
//        can't complete we say so instead of rendering a Subscribe
//        button that dead-ends. No dead controls.
//
// Honest recurring-billing copy (matches what the server actually
// does — see /api/creator-subs/cron/renewals): USDC has no auto-debit,
// so the sub bills monthly via a T-24h notification + a 24h catch-up
// grace window, and lapsing never deletes the subscription. Cancelling
// stops all future charges; per the existing cancel route access ends
// immediately and the remaining paid days are not refunded.

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Loader2, Lock, Radio, RefreshCw, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { PhoneWords } from "@/components/ui/PhoneWords";
import { HandleBadges } from "@/components/org/HandleBadges";
import { CreatorSubscribeModal as CreatorSubCheckoutModal, creatorSale } from "@/components/creator-subs/CreatorSubscribeModal";
import { useStanding } from "@/lib/payments/useWalletPayment";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";

interface SubStatus {
  enabled: boolean;
  priceUsd: number | null;
  subscribed: boolean;
  subStatus: string | null;
  currentPeriodEnd: string | null;
}

interface CheckoutQuote {
  amountUsd: number;
  priceUsd: number;
  legs: { destination: string; amountAtomic: number; purpose: string }[];
  renewal: { currentPeriodEnd: string } | null;
}

/** Why the checkout can't be started right now, straight from the
 *  server's error code. null = the sale can proceed. */
type Blocker =
  | "UNAUTHORIZED"
  | "NOT_ENABLED"
  | "CREATOR_WALLET_MISSING"
  | "NOT_MIGRATED"
  | "SELF_SUB"
  | "UNAVAILABLE"
  | null;

export interface CreatorSubscribeModalProps {
  /** Creator's handle, without the @. */
  username: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  open: boolean;
  onClose: () => void;
  /** Fires after a verified subscribe or a cancel, so the host can
   *  refetch gated content / its own Subscribe chip. */
  onChanged?: () => void;
}

function formatDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function CreatorSubscribeModal({
  username,
  displayName,
  avatarUrl,
  open,
  onClose,
  onChanged,
}: CreatorSubscribeModalProps) {
  const [status, setStatus] = useState<SubStatus | null>(null);
  const [quote, setQuote] = useState<CheckoutQuote | null>(null);
  const [blocker, setBlocker] = useState<Blocker>(null);
  const [loading, setLoading] = useState(true);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  // Paid, and not on the account yet: the checkout finishes it as it opens, whatever
  // is or isn't for sale here by now.
  const { kept, busy } = useStanding(creatorSale(username), useSigmaWallet().address);
  const waits = kept !== null && !busy;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/creator-subs/${username}`);
      const data = res.ok ? ((await res.json()) as SubStatus) : null;
      setStatus(data);

      // The quote doubles as the "can this actually be bought?" probe.
      // Skip it for the creator viewing their own profile — that path
      // is 400 SELF_SUB by design and there is nothing to sell.
      if (data && data.subStatus !== "SELF") {
        const qRes = await fetch(`/api/creator-subs/${username}/checkout`);
        if (qRes.ok) {
          setQuote((await qRes.json()) as CheckoutQuote);
          setBlocker(null);
        } else {
          setQuote(null);
          const body = (await qRes.json().catch(() => null)) as {
            error?: string;
          } | null;
          const code = body?.error;
          setBlocker(
            qRes.status === 401
              ? "UNAUTHORIZED"
              : code === "NOT_ENTITLED"
                ? "NOT_ENABLED"
                : code === "NOT_ENABLED" ||
                  code === "CREATOR_WALLET_MISSING" ||
                  code === "NOT_MIGRATED" ||
                  code === "SELF_SUB"
                ? (code as Blocker)
                : "UNAVAILABLE"
          );
        }
      } else {
        setQuote(null);
        setBlocker(data?.subStatus === "SELF" ? "SELF_SUB" : "UNAVAILABLE");
      }
    } catch {
      setBlocker("UNAVAILABLE");
    } finally {
      setLoading(false);
    }
  }, [username]);

  useEffect(() => {
    if (!open) return;
    setConfirmCancel(false);
    setCancelError(null);
    void load();
  }, [open, load]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !checkoutOpen) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, checkoutOpen, onClose]);

  async function cancel() {
    setCancelling(true);
    setCancelError(null);
    try {
      const res = await fetch(`/api/creator-subs/${username}/cancel`, {
        method: "POST",
      });
      if (!res.ok) {
        setCancelError(
          res.status === 401
            ? "Sign in to manage this subscription."
            : "Couldn't cancel right now — try again."
        );
        return;
      }
      setConfirmCancel(false);
      await load();
      onChanged?.();
    } catch {
      setCancelError("Couldn't cancel right now — try again.");
    } finally {
      setCancelling(false);
    }
  }

  if (!open) return null;
  if (typeof document === "undefined") return null;

  const name = displayName || `@${username}`;
  // Price authority: the live quote first (it carries the grandfathered
  // price for an existing sub), then the public status. Never a
  // constant — if the server didn't give us one, we don't show one.
  const priceUsd = quote?.priceUsd ?? status?.priceUsd ?? null;
  const subState = status?.subStatus ?? null;
  const isSelf = subState === "SELF";
  const isActive = subState === "ACTIVE";
  const isGrace = subState === "GRACE_PERIOD";
  const isLapsed =
    subState === "PAST_DUE" ||
    subState === "CANCELED" ||
    subState === "EXPIRED";
  const renewsOn = formatDate(
    quote?.renewal?.currentPeriodEnd ?? status?.currentPeriodEnd ?? null
  );
  const canBuy = !loading && blocker === null && priceUsd != null;

  // Creator's share, derived from the SERVER-QUOTED legs (no fee math
  // in this component — if there's no quote, we simply don't claim a
  // split).
  const creatorPct = (() => {
    if (!quote?.legs?.length) return null;
    const total = quote.legs.reduce((s, l) => s + l.amountAtomic, 0);
    const creatorLeg = quote.legs.find((l) => l.purpose === "creator");
    if (!total || !creatorLeg) return null;
    return Math.round((creatorLeg.amountAtomic / total) * 100);
  })();

  const blockerCopy: Record<Exclude<Blocker, null>, React.ReactNode> = {
    UNAUTHORIZED: "Sign in to subscribe to this creator.",
    NOT_ENABLED: `${name} hasn't turned on subscriptions — there's nothing to buy here yet.`,
    CREATOR_WALLET_MISSING: `${name} hasn't finished setting up their payout wallet, so subscriptions can't be purchased yet.`,
    NOT_MIGRATED: (
      <PhoneWords
        desk="Creator subscriptions aren't live in this environment yet."
        phone="Creator subscriptions aren't available right now."
      />
    ),
    SELF_SUB: "This is your own profile — your subscribers see this sheet.",
    UNAVAILABLE: "Subscriptions are unavailable right now — try again shortly.",
  };

  const body = (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center p-4"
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
        className="relative w-full max-w-[420px] rounded-3xl border border-ink-600 bg-ink-800 overflow-hidden"
        style={{
          boxShadow:
            "0 24px 60px rgba(0,0,0,0.7), 0 0 0 1px rgba(74,222,128,0.22), 0 0 60px rgba(74,222,128,0.08)",
        }}
      >
        {/* ── Creator ─────────────────────────────────────────────── */}
        <div className="flex items-start gap-3 px-5 pt-5 pb-4 border-b border-ink-700/60">
          <div className="h-11 w-11 shrink-0 rounded-full overflow-hidden bg-ink-700 border border-ink-600 inline-flex items-center justify-center">
            {avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={avatarUrl}
                alt=""
                className="h-full w-full object-cover"
              />
            ) : (
              <span className="text-[15px] font-extrabold text-ink-300">
                {(displayName || username).charAt(0).toUpperCase()}
              </span>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1">
              <h2 className="text-[16px] font-extrabold text-white tracking-tight truncate">
                {name}
              </h2>
              {/* Affiliate/Δ marks right of the name (founder 2026-08-23) —
                  the shared cached probe (org/HandleBadges). */}
              <HandleBadges handle={username} size={13} />
            </div>
            <p className="text-[12px] text-ink-400 truncate">@{username}</p>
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
          {loading ? (
            <div className="flex items-center gap-2 py-6 text-[12px] text-ink-400">
              <Loader2 size={14} className="animate-spin" />
              Loading subscription…
            </div>
          ) : (
            <>
              {/* ── Current state, stated honestly ─────────────────── */}
              {(isActive || isGrace) && (
                <div
                  className={cn(
                    "rounded-2xl border px-4 py-3 text-[12px] leading-snug",
                    isGrace
                      ? "border-amber-400/35 bg-amber-400/10 text-amber-200"
                      : "border-green-500/30 bg-green-500/10 text-green-200"
                  )}
                >
                  <span className="font-extrabold">
                    {isGrace ? "Payment due" : "Subscribed"}
                  </span>{" "}
                  {isGrace ? (
                    <>
                      your month with {name} ended
                      {renewsOn ? ` on ${renewsOn}` : ""}. You still have
                      access during a 24-hour catch-up window — pay now to
                      keep it.
                    </>
                  ) : (
                    <>
                      subscriber-only content is unlocked
                      {renewsOn ? ` through ${renewsOn}` : ""}.
                    </>
                  )}
                </div>
              )}
              {isLapsed && (
                <div className="rounded-2xl border border-ink-600 bg-ink-900/50 px-4 py-3 text-[12px] leading-snug text-ink-300">
                  <span className="font-extrabold text-white">
                    Not active.
                  </span>{" "}
                  Your previous subscription to {name} ended
                  {renewsOn ? ` on ${renewsOn}` : ""}. Subscribing again
                  starts a fresh month at the current price.
                </div>
              )}

              {/* ── Price ──────────────────────────────────────────── */}
              {priceUsd != null && !isSelf && (
                <div className="flex items-baseline gap-1.5">
                  <span className="text-[26px] font-extrabold text-white leading-none">
                    ${priceUsd}
                  </span>
                  <span className="text-[12px] font-bold text-ink-400">
                    / month · USDC
                  </span>
                </div>
              )}

              {/* ── What it unlocks ────────────────────────────────── */}
              {!isSelf && (
                <ul className="space-y-1.5">
                  <li className="flex items-start gap-2 text-[12px] text-ink-200">
                    <Lock
                      size={13}
                      className="mt-0.5 shrink-0 text-green-400"
                    />
                    Subscriber-only posts from {name}
                  </li>
                  <li className="flex items-start gap-2 text-[12px] text-ink-200">
                    <Radio
                      size={13}
                      className="mt-0.5 shrink-0 text-green-400"
                    />
                    Subscriber-gated live rooms
                  </li>
                  {creatorPct != null && (
                    <li className="flex items-start gap-2 text-[12px] text-ink-200">
                      <Check
                        size={13}
                        strokeWidth={3}
                        className="mt-0.5 shrink-0 text-green-400"
                      />
                      {creatorPct}% of every payment goes straight to{" "}
                      {name}&apos;s wallet
                    </li>
                  )}
                </ul>
              )}

              {/* ── Blocked: say so, don't offer a broken purchase ─── */}
              {blocker && (
                <p className="text-[12px] leading-snug text-ink-300 rounded-xl border border-ink-700 bg-ink-900/50 px-3 py-2.5">
                  {blockerCopy[blocker]}
                </p>
              )}

              {/* ── Primary action ─────────────────────────────────── */}
              {(canBuy || waits) && (
                <button
                  type="button"
                  onClick={() => setCheckoutOpen(true)}
                  className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-xl bg-green-500 hover:bg-green-400 text-black text-[13px] font-extrabold transition active:scale-[0.97]"
                >
                  {waits ? (
                    "Finish"
                  ) : isActive || isGrace ? (
                    <>
                      <RefreshCw size={14} strokeWidth={2.5} />
                      {isGrace ? "Pay now" : "Renew early"} — ${priceUsd}
                    </>
                  ) : (
                    <>
                      <Lock size={14} strokeWidth={2.5} />
                      Subscribe — ${priceUsd}/mo
                    </>
                  )}
                </button>
              )}

              {/* ── How the recurring charge REALLY works ──────────── */}
              {!isSelf && (
                <p className="text-[10px] leading-snug text-ink-500">
                  Billed monthly in USDC. Sigma can&apos;t auto-debit your
                  wallet, so each month we notify you 24 hours before your
                  period ends and you renew it yourself — paying early
                  stacks onto the days you already have. Miss it and access
                  continues for a 24-hour catch-up window, then
                  subscriber-only content locks; your subscription is never
                  deleted and paying any time resumes it.
                </p>
              )}

              {/* ── Cancel (only when there is something to cancel) ── */}
              {(isActive || isGrace) &&
                (confirmCancel ? (
                  <div className="rounded-2xl border border-ink-600 bg-ink-900/60 px-3 py-3 space-y-2">
                    <p className="text-[11px] leading-snug text-ink-300">
                      Cancel your subscription to @{username}? This stops all
                      future charges. Access ends immediately — the remaining
                      paid days are not refunded.
                    </p>
                    {cancelError && (
                      <p className="text-[11px] text-red-400" role="alert">
                        {cancelError}
                      </p>
                    )}
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmCancel(false)}
                        className="flex-1 h-8 rounded-lg border border-ink-600 text-ink-200 text-[11px] font-bold hover:border-ink-500 transition"
                      >
                        Keep it
                      </button>
                      <button
                        type="button"
                        onClick={() => void cancel()}
                        disabled={cancelling}
                        className="flex-1 h-8 rounded-lg bg-red-500/90 hover:bg-red-400 text-black text-[11px] font-extrabold transition inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                      >
                        {cancelling && (
                          <Loader2 size={11} className="animate-spin" />
                        )}
                        Cancel subscription
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmCancel(true)}
                    className="w-full h-8 rounded-lg border border-ink-700 text-ink-400 text-[11px] font-bold hover:border-red-500/50 hover:text-red-300 transition"
                  >
                    Cancel subscription
                  </button>
                ))}
            </>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <>
      {createPortal(body, document.body)}
      {/* The real money flow — one shared implementation, mounted on
          top (z-[210] vs this sheet's z-[200]). */}
      <CreatorSubCheckoutModal
        creator={{ username, displayName }}
        open={checkoutOpen}
        onClose={() => {
          setCheckoutOpen(false);
          void load();
        }}
        onSubscribed={() => {
          void load();
          onChanged?.();
        }}
      />
    </>
  );
}

export default CreatorSubscribeModal;
