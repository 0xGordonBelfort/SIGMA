"use client";

// Settings → Membership card.
//
// Two faces, one card:
//
//   ACTIVE / GRACE / PAST_DUE  → MembershipActiveCard
//     • Title: "Sigma Membership"
//     • Price: e.g. "$18/month" (platform-aware, mobile sees the
//       Apple/Google-marked-up price)
//     • Status pill: green check + "Active" (or amber Grace, red
//       Past due — health-at-a-glance)
//     • Two detail rows: next billing date + payment method
//     • Manage button below
//     • GraceBanner / PastDueBanner stack ABOVE the card if the
//       sub is unhealthy
//
//   NULL / CANCELED / EXPIRED  → MembershipUpgradeCard
//     • Subtle emerald glow signaling "premium upgrade" affordance
//     • Same title + price line so the framing is consistent
//     • One-line pitch + a prominent "Upgrade to Sigma" CTA that
//       POSTs to the Stripe checkout
//     • Smaller secondary "Pay with USDC instead →" affordance
//
// We deliberately replaced the old "Membership needs attention"
// amber warning here — it read as scary placeholder and didn't give
// the user a clear next step. The new upgrade card is the obvious,
// premium-feeling fix.

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Loader2,
  Settings as SettingsIcon,
  Sparkles,
  Wallet,
  X,
} from "lucide-react";
import { priceLabelMonthly } from "@/lib/pricing";
import { usePlatform } from "@/lib/usePlatform";
import { SigmaMark } from "@/components/ui/SigmaMark";

export type SubscriptionStatus =
  | "ACTIVE"
  | "GRACE_PERIOD"
  | "PAST_DUE"
  | "CANCELED"
  | "EXPIRED";

export type SubscriptionMethod = "STRIPE" | "SOLANA";

export interface SubscriptionCardProps {
  subscription: {
    id: string;
    status: SubscriptionStatus;
    method: SubscriptionMethod;
    currentPeriodEndIso: string;
    gracePeriodEndsAtIso: string | null;
  } | null;
}

const PLAN_NAME = "Sigma Membership";

export function SubscriptionCard({ subscription }: SubscriptionCardProps) {
  const [manageOpen, setManageOpen] = useState(false);
  const platform = usePlatform();
  const planPrice = priceLabelMonthly("membershipMonthly", platform);

  // Inactive states get the upgrade card — no scary warning.
  if (
    !subscription ||
    subscription.status === "CANCELED" ||
    subscription.status === "EXPIRED"
  ) {
    return (
      <MembershipUpgradeCard
        planPrice={planPrice}
        status={subscription?.status ?? null}
      />
    );
  }

  const inGrace = subscription.status === "GRACE_PERIOD";
  const pastDue = subscription.status === "PAST_DUE";

  return (
    <div className="space-y-3">
      {/* Real billing issues stay surfaced as banners ABOVE the card —
          these are not placeholders, they're things the user must act on. */}
      {inGrace && subscription.gracePeriodEndsAtIso && (
        <GraceBanner deadlineIso={subscription.gracePeriodEndsAtIso} />
      )}
      {pastDue && <PastDueBanner />}

      <MembershipActiveCard
        subscription={subscription}
        planPrice={planPrice}
        onManage={() => setManageOpen(true)}
      />

      {manageOpen && (
        <ManageModal
          subscriptionId={subscription.id}
          method={subscription.method}
          onClose={() => setManageOpen(false)}
        />
      )}
    </div>
  );
}

/* ─── Active card ────────────────────────────────────────────────── */

function MembershipActiveCard({
  subscription,
  planPrice,
  onManage,
}: {
  subscription: NonNullable<SubscriptionCardProps["subscription"]>;
  planPrice: string;
  onManage: () => void;
}) {
  // USDC-paid memberships don't go through Stripe's billing portal,
  // so the manage flow lives in the user's wallet instead. The
  // button label + destination flip accordingly. STRIPE-paid subs
  // open the existing Manage modal (cancel + change payment method).
  const isUsdc = subscription.method === "SOLANA";

  return (
    <div className="rounded-2xl border border-ink-600 bg-ink-900/40 px-5 py-5 space-y-4">
      {/* Header — SigmaMark + title + price on the left, status pill
          on the right. The mark visually anchors the card as belonging
          to Sigma proper (vs the org card's badge image). */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <span className="shrink-0 mt-0.5">
            <SigmaMark size={36} />
          </span>
          <div className="min-w-0">
            <div className="text-[16px] font-extrabold text-white tracking-tight">
              {PLAN_NAME}
            </div>
            <div className="text-[14px] text-ink-300 mt-0.5">{planPrice}</div>
          </div>
        </div>
        <StatusPill status={subscription.status} />
      </div>

      {/* Detail rows — Renews on + Payment method. Sit inside their
          own subtle divider so they read as "facts about this card"
          rather than free-floating settings. */}
      <div className="border-t border-ink-700/70 pt-3 space-y-2">
        <DetailRow
          label="Renews on"
          value={formatDate(subscription.currentPeriodEndIso)}
        />
        <DetailRow
          label="Payment method"
          value={
            <span className="inline-flex items-center gap-1.5">
              {isUsdc ? (
                <Wallet size={13} className="text-ink-400" />
              ) : (
                <CreditCard size={13} className="text-ink-400" />
              )}
              {isUsdc ? "USDC on Solana" : "Credit card (Stripe)"}
            </span>
          }
        />
      </div>

      {/* Manage button — flips between "Manage Subscription" (Stripe)
          and "Manage Wallet" (USDC). USDC-paid users land on the
          wallet settings page where they can update their payout
          address + fund the wallet for the next billing cycle. */}
      {isUsdc ? (
        <Link
          href="/settings/wallet"
          className="w-full inline-flex items-center justify-center gap-2 h-11 rounded-xl border border-ink-600 hover:border-white text-white text-[13px] font-bold transition"
        >
          <Wallet size={14} />
          Manage Wallet
        </Link>
      ) : (
        <button
          type="button"
          onClick={onManage}
          className="w-full inline-flex items-center justify-center gap-2 h-11 rounded-xl border border-ink-600 hover:border-white text-white text-[13px] font-bold transition"
        >
          <SettingsIcon size={14} />
          Manage Subscription
        </button>
      )}
    </div>
  );
}

/* ─── Upgrade card ───────────────────────────────────────────────── */

function MembershipUpgradeCard({
  planPrice,
  status,
}: {
  planPrice: string;
  status: SubscriptionStatus | null;
}) {
  // Per-state pitch copy. We don't blame the user — this is the same
  // upgrade card whether they never subscribed or whether their old
  // sub lapsed.
  const pitch =
    status === "CANCELED"
      ? "Your membership ended. Resubscribe to restore full access to Sigma."
      : status === "EXPIRED"
        ? "Your membership lapsed. Resubscribe to restore full access to Sigma."
        : "Unlock live audio + video spaces, Super Chats, creator earnings, and the rest of Sigma's town square.";

  return (
    <div className="rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-emerald-500/10 via-emerald-500/5 to-transparent ring-1 ring-emerald-500/10 px-5 py-5 space-y-4">
      {/* Header — SigmaMark + title + price. Mirrors the active card
          lockup so the upgrade state reads as "the same card, just
          not yet active". The Sparkles glyph beside the title still
          signals "premium upgrade" without leaning into ad chrome. */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <span className="shrink-0 mt-0.5">
            <SigmaMark size={36} />
          </span>
          <div className="min-w-0">
            <div className="text-[16px] font-extrabold text-white tracking-tight inline-flex items-center gap-2">
              {PLAN_NAME}
              <Sparkles size={14} className="text-emerald-300" />
            </div>
            <div className="text-[14px] text-ink-300 mt-0.5">{planPrice}</div>
          </div>
        </div>
      </div>

      <p className="text-[13px] text-ink-200 leading-relaxed">{pitch}</p>

      {/* Primary upgrade CTA — POSTs to the existing Stripe checkout
          route. Full-width white button so it lands as the obvious
          next action on the card. */}
      <form action="/api/subscriptions/stripe/checkout" method="POST">
        <button
          type="submit"
          className="w-full h-12 rounded-xl bg-white text-black text-[14px] font-extrabold hover:bg-ink-200 transition shadow-[0_8px_24px_-8px_rgba(255,255,255,0.25)]"
        >
          Upgrade to Sigma
        </button>
      </form>

      {/* Secondary affordance for users who'd rather pay in USDC. /renew
          hosts the REAL USDC pay surface (the BadgesModal's on-chain USDC
          rail — the same destination the wallet panel's renew CTAs use).
          The old "/settings#solana-pay" anchor pointed at an id that
          doesn't exist anywhere, so the link silently did nothing. */}
      <Link
        href="/renew"
        // before: = invisible hit area, 18px line → ~42px tap target.
        className="relative block text-center text-[12px] text-ink-300 hover:text-white transition before:absolute before:inset-x-0 before:-inset-y-3 before:content-['']"
      >
        Pay with USDC on Solana instead →
      </Link>
    </div>
  );
}

/* ─── Status pill ────────────────────────────────────────────────── */

function StatusPill({ status }: { status: SubscriptionStatus }) {
  if (status === "ACTIVE") {
    return (
      <span className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 text-[11px] font-extrabold uppercase tracking-wider">
        <CheckCircle2 size={13} className="text-emerald-400" />
        Active
      </span>
    );
  }
  if (status === "GRACE_PERIOD") {
    return (
      <span className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-amber-400/60 bg-amber-400/10 text-amber-300 text-[11px] font-extrabold uppercase tracking-wider">
        Grace
      </span>
    );
  }
  if (status === "PAST_DUE") {
    return (
      <span className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-red-400/60 bg-red-400/10 text-red-300 text-[11px] font-extrabold uppercase tracking-wider">
        Past due
      </span>
    );
  }
  // Canceled / Expired don't get a pill here — those states route to
  // the upgrade card above and never reach this component.
  return null;
}

/* ─── Banners (still surfaced for real billing issues) ──────────── */

function GraceBanner({ deadlineIso }: { deadlineIso: string }) {
  const remaining = useCountdown(deadlineIso);
  return (
    <div className="rounded-2xl border border-amber-500/60 bg-amber-500/10 px-4 py-3 flex items-start gap-3">
      <AlertTriangle size={16} className="text-amber-300 mt-0.5 shrink-0" />
      <div className="text-sm text-amber-100">
        <div className="font-bold mb-0.5">USDC payment failed</div>
        <div className="text-[12px] leading-relaxed">
          You have <span className="font-bold">{remaining}</span> to pay
          manually or update your payment method. After that, your account
          will be frozen until the subscription is paid.
        </div>
      </div>
    </div>
  );
}

function PastDueBanner() {
  return (
    <div className="rounded-2xl border border-red-500/60 bg-red-500/10 px-4 py-3 flex items-start gap-3">
      <AlertTriangle size={16} className="text-red-300 mt-0.5 shrink-0" />
      <div className="text-sm text-red-100">
        <div className="font-bold mb-0.5">Subscription past due</div>
        <div className="text-[12px] leading-relaxed">
          Your account is restricted until the subscription is paid. Use the
          Manage button below to settle the balance.
        </div>
      </div>
    </div>
  );
}

function DetailRow({
  label,
  value,
}: {
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between text-sm gap-3">
      <span className="text-ink-400">{label}</span>
      <span className="text-white font-semibold text-right">{value}</span>
    </div>
  );
}

/* ─── Manage modal ───────────────────────────────────────────────── */

function ManageModal({
  subscriptionId,
  method,
  onClose,
}: {
  subscriptionId: string;
  method: SubscriptionMethod;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function cancel() {
    if (busy) return;
    if (
      !confirm(
        "Cancel your Sigma subscription? You'll keep access until the end of the current billing period."
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/subscriptions/${subscriptionId}/cancel`,
        { method: "POST" }
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `Cancel failed (${res.status})`);
      }
      onClose();
      // Reload so the page rerenders with the new status.
      if (typeof window !== "undefined") window.location.reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    // z-[200]: below the z-[100] mobile BottomMobileNav this dialog was
    // painted over — and the nav stayed tappable — at 375px.
    <div className="fixed inset-0 z-[200] flex items-center justify-center px-4">
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative w-full max-w-sm rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-ink-700">
          <h3 className="text-base font-bold">Manage Subscription</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="h-8 w-8 inline-flex items-center justify-center rounded-full hover:bg-ink-700 transition"
          >
            <X size={16} />
          </button>
        </div>

        <div className="px-5 py-4 space-y-2">
          <div className="text-xs uppercase font-bold tracking-wider text-ink-400 mb-1">
            Change payment method
          </div>
          <form action="/api/subscriptions/stripe/checkout" method="POST">
            <button
              type="submit"
              disabled={method === "STRIPE"}
              className="w-full text-left px-3 py-2.5 rounded-xl border border-ink-600 hover:border-white text-sm font-semibold transition disabled:opacity-50"
            >
              Switch to credit card (Stripe){" "}
              {method === "STRIPE" && (
                <span className="text-[10px] text-ink-400 ml-1">
                  · current
                </span>
              )}
            </button>
          </form>
          {/* /renew hosts the real USDC pay surface (BadgesModal's USDC
              rail); the old "/settings#solana-pay" target didn't exist. */}
          <Link
            href="/renew"
            onClick={onClose}
            className="block w-full text-left px-3 py-2.5 rounded-xl border border-ink-600 hover:border-white text-sm font-semibold transition"
          >
            Switch to USDC on Solana{" "}
            {method === "SOLANA" && (
              <span className="text-[10px] text-ink-400 ml-1">· current</span>
            )}
          </Link>

          <div className="border-t border-ink-700 my-3" />

          <div className="text-xs uppercase font-bold tracking-wider text-ink-400 mb-1">
            Cancel
          </div>
          <button
            type="button"
            onClick={cancel}
            disabled={busy}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border border-red-500/60 text-red-300 text-sm font-bold hover:bg-red-500/10 transition disabled:opacity-50"
          >
            {busy && <Loader2 size={14} className="animate-spin" />}
            Cancel subscription
          </button>
          <p className="text-[11px] text-ink-400 leading-relaxed pt-1">
            Access continues until the end of the current billing period.
            You won't be charged again.
          </p>
          {error && <div className="text-xs text-red-400 pt-1">{error}</div>}
        </div>
      </div>
    </div>
  );
}

/** "23h 45m" / "12m 03s" countdown to a deadline. */
function useCountdown(deadlineIso: string) {
  const deadline = useMemo(() => new Date(deadlineIso).getTime(), [deadlineIso]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const ms = Math.max(0, deadline - now);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1_000);
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m left`;
  if (m > 0) return `${m}m ${String(s).padStart(2, "0")}s left`;
  return `${s}s left`;
}

/** "Aug 14, 2026". Falls back to ISO if unparseable. */
function formatDate(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}
