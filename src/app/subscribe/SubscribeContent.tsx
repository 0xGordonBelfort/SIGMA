"use client";

// SubscribeContent — the client-side picker rendered by /subscribe.
//
// Two large cards stacked side-by-side on desktop / one-per-row on
// mobile, with a referral code input below. Visual style mirrors the
// Fund Wallet modal: rounded-3xl, soft brand-tinted glow, generous
// padding, premium "this is a real product" feel.
//
// Flow:
//   • Each card has ONE primary CTA that leads straight to a working
//     payment path. "Subscribe as Member" submits the Stripe Checkout
//     form rendered below it (carrying the referral code as a hidden
//     input). "Subscribe as Organization" routes to /orgs/new, where
//     both Stripe and USDC checkout live.
//   • Below each primary button, a small text link reads "or pay with
//     credit card" — the same Stripe rail, kept as an explicit
//     card-payment affordance.
//
// The optional referral code input is captured in state and
// forwarded:
//   - Stripe path: included as a hidden form input
//   - Organization path: forwarded as `?ref=` query param to /orgs/new

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Crown, Loader2, Sparkles } from "lucide-react";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { priceLabelMonthly } from "@/lib/pricing";
import {
  REFERRAL_SUB_PCT_MATRIX,
  REFERRAL_SUB_PCT_FOUNDER,
  REFERRAL_DURATION_LABEL,
  REFERRAL_UNLOCK_LABEL,
  referralSubCutAtListLabel,
} from "@/lib/referralProgram";
import { usePlatform } from "@/lib/usePlatform";

export function SubscribeContent({
  handle,
  initialReferralCode,
}: {
  /** The user's @handle, surfaced in the subhead. Falls back to the
   *  username if signup didn't pass one. */
  handle: string;
  /** Pre-filled referral code from `?ref=` (carried through from
   *  signup if the user came in via an affiliate link). */
  initialReferralCode: string;
}) {
  const router = useRouter();
  const platform = usePlatform();
  const membershipPrice = priceLabelMonthly("membershipMonthly", platform);
  const orgPrice = priceLabelMonthly("orgBaseMonthly", platform);

  const [referralCode, setReferralCode] = useState(initialReferralCode);
  // Tracks which checkout path is currently in flight so the buttons
  // disable + show a spinner while we redirect.
  const [busy, setBusy] = useState<"none" | "membership-card" | "org-card">(
    "none"
  );
  // The membership Stripe Checkout form (rendered by SecondaryCardLink
  // below the primary CTA). The primary "Subscribe as Member" button
  // submits this same form so both affordances hit the same working
  // payment rail.
  const membershipFormRef = useRef<HTMLFormElement>(null);

  function chooseOrganizationCard() {
    setBusy("org-card");
    const params = new URLSearchParams();
    if (referralCode.trim()) params.set("ref", referralCode.trim());
    const q = params.toString() ? `?${params.toString()}` : "";
    router.push(`/orgs/new${q}`);
  }

  return (
    <main className="min-h-screen flex items-start md:items-center justify-center px-4 py-10 bg-ink-900">
      <div className="w-full max-w-3xl space-y-8">
        {/* ── Header ──────────────────────────────────────────────
            Same SigmaMark + "Sigma" lockup as the signup screens
            so this lands as the natural third beat after Account
            Created → @handle Chosen. */}
        <div className="text-center space-y-3">
          <Link href="/" className="inline-block" aria-label="Sigma">
            <SigmaMark size={72} />
          </Link>
          <div>
            <h1 className="text-3xl font-extrabold tracking-tight text-white">
              Choose your plan
            </h1>
            <p className="mt-2 text-[14px] text-ink-300 max-w-md mx-auto leading-relaxed">
              Welcome,{" "}
              <span className="font-bold text-white">@{handle}</span>. Pick
              the plan that fits how you'll use Sigma.
            </p>
          </div>
        </div>

        {/* ── Two tier cards ────────────────────────────────────── */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* ── Sigma Membership — blue glow ────────────────────── */}
          <article className="group rounded-3xl border border-blue-500/40 bg-gradient-to-br from-blue-500/10 via-blue-500/5 to-transparent ring-1 ring-blue-500/15 shadow-[0_24px_70px_-20px_rgba(59,130,246,0.35),0_0_0_1px_rgba(59,130,246,0.08)] overflow-hidden p-6 flex flex-col gap-5">
            <header className="space-y-2">
              <div className="inline-flex items-center gap-2 text-blue-300">
                <Sparkles size={16} strokeWidth={2.5} />
                <span className="text-[11px] font-extrabold uppercase tracking-[0.16em]">
                  Sigma Membership
                </span>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-3xl font-extrabold text-white tracking-tight">
                  {membershipPrice.split(" / ")[0]}
                </span>
                <span className="text-[13px] text-ink-300">/ month</span>
              </div>
              <p className="text-[13px] text-ink-300 leading-relaxed">
                Unlock live audio &amp; video spaces, Super Chats, creator
                earnings, and the full town square.
              </p>
            </header>

            <ul className="space-y-2.5 text-[13px] text-ink-100 flex-1">
              <FeatureRow tone="blue" text="Unlimited live audio & video spaces" />
              <FeatureRow tone="blue" text="Send and earn from Super Chats" />
              <FeatureRow tone="blue" text="Access to all Sigma SaaS products" />
              {/* Rates from the rule sheet, not retyped; "lifetime" removed —
                  accrual is conditional on holding Matrix or a Delta seat. */}
              <FeatureRow
                tone="blue"
                text={`${REFERRAL_SUB_PCT_MATRIX}% recurring revenue on Sigma Membership + ${REFERRAL_SUB_PCT_FOUNDER}% on Organization subscriptions, ${REFERRAL_DURATION_LABEL}`}
              />
              <FeatureRow tone="blue" text="Built-in Sigma Wallet (USDC + SOL)" />
            </ul>

            {/* Primary CTA → submits the Stripe Checkout form below
                (SecondaryCardLink renders it with the referral code as
                a hidden input), so the button leads straight to a
                working payment path. */}
            <div className="mt-auto space-y-2">
              <button
                type="button"
                onClick={() => membershipFormRef.current?.requestSubmit()}
                disabled={busy !== "none"}
                className="w-full h-12 rounded-2xl bg-white text-black text-[14px] font-extrabold hover:bg-ink-200 transition shadow-[0_8px_24px_-8px_rgba(255,255,255,0.3)] disabled:opacity-60"
              >
                Subscribe as Member
              </button>
              <SecondaryCardLink
                tier="membership"
                formRef={membershipFormRef}
                referralCode={referralCode.trim()}
                busy={busy === "membership-card"}
                disabled={busy !== "none"}
                onSubmit={() => setBusy("membership-card")}
              />
            </div>
          </article>

          {/* ── Organization / Founder — yellow glow ────────────── */}
          <article className="group rounded-3xl border border-amber-400/40 bg-gradient-to-br from-amber-400/10 via-amber-400/5 to-transparent ring-1 ring-amber-400/15 shadow-[0_24px_70px_-20px_rgba(251,191,36,0.35),0_0_0_1px_rgba(251,191,36,0.08)] overflow-hidden p-6 flex flex-col gap-5">
            <header className="space-y-2">
              <div className="inline-flex items-center gap-2 text-amber-300">
                <Crown size={16} strokeWidth={2.5} />
                <span className="text-[11px] font-extrabold uppercase tracking-[0.16em]">
                  Organization / Founder
                </span>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-3xl font-extrabold text-white tracking-tight">
                  {orgPrice.split(" / ")[0]}
                </span>
                <span className="text-[13px] text-ink-300">/ month</span>
              </div>
              <p className="text-[13px] text-ink-300 leading-relaxed">
                Create your organization, get a custom founder badge, and
                unlock creator tools.
              </p>
            </header>

            <ul className="space-y-2.5 text-[13px] text-ink-100 flex-1">
              <FeatureRow tone="amber" text="Everything in Sigma Membership" />
              <FeatureRow tone="amber" text="Custom organization badge" />
              <FeatureRow tone="amber" text="Affiliate program for your team" />
              <FeatureRow tone="amber" text="Creator analytics + dashboards" />
              <FeatureRow tone="amber" text="Sigma Studios Founder access" />
            </ul>

            {/* Primary CTA — routes to /orgs/new (the org setup flow
                handles Stripe + USDC billing internally), same as the
                card link below. */}
            <div className="mt-auto space-y-2">
              <button
                type="button"
                onClick={chooseOrganizationCard}
                disabled={busy !== "none"}
                className="w-full h-12 rounded-2xl bg-amber-400 text-black text-[14px] font-extrabold hover:bg-amber-300 transition shadow-[0_8px_24px_-8px_rgba(251,191,36,0.4)] disabled:opacity-60"
              >
                Subscribe as Organization
              </button>
              <button
                type="button"
                onClick={chooseOrganizationCard}
                disabled={busy !== "none"}
                className="w-full text-center text-[12px] font-medium text-ink-400 hover:text-white transition disabled:opacity-60 inline-flex items-center justify-center gap-1.5 py-1"
              >
                {busy === "org-card" && (
                  <Loader2 size={12} className="animate-spin" />
                )}
                {busy === "org-card" ? "Loading…" : "or pay with credit card"}
              </button>
            </div>
          </article>
        </div>

        {/* ── Optional referral code ──────────────────────────────
            Quiet supporting card — subtle amber border to keep the
            visual link to affiliate flows, but no gradient / ring /
            heavy shadow so it doesn't compete with the two pricing
            tiers above. */}
        <div className="max-w-md mx-auto rounded-2xl border border-amber-400/40 bg-gradient-to-br from-amber-500/10 via-amber-500/5 to-transparent ring-1 ring-amber-400/15 shadow-[0_24px_70px_-20px_rgba(251,191,36,0.35),0_0_0_1px_rgba(251,191,36,0.08)] px-5 py-5 space-y-2.5">
          <label
            htmlFor="referral-code"
            className="text-[13px] font-extrabold text-amber-300 inline-flex items-center gap-2"
          >
            Have a referral code?
            <span className="text-[11px] font-medium text-amber-300/60 uppercase tracking-wider">
              Optional
            </span>
          </label>
          <input
            id="referral-code"
            type="text"
            value={referralCode}
            onChange={(e) =>
              setReferralCode(e.target.value.toUpperCase().slice(0, 32))
            }
            placeholder="ENTER CODE"
            autoComplete="off"
            spellCheck={false}
            className="w-full h-11 rounded-xl bg-black/60 border border-amber-400/30 px-4 text-center font-mono text-[14px] tracking-[0.2em] text-white placeholder:text-amber-200/30 focus:outline-none focus:border-amber-300 transition"
          />
          {/* Derived from the canonical rates in src/lib/referralProgram.ts —
              the old "$7 / $20 per month" wording was the superseded flat-fee
              model and did not match what the payout writers actually pay.
              "in perpetuity" is gone for the same reason: the program is gated
              and a lapse stops NEW accrual, so the duration clause comes from
              REFERRAL_DURATION_LABEL and the gate from REFERRAL_UNLOCK_LABEL. */}
          <p className="text-[11px] text-amber-100/70 leading-relaxed">
            Referrers earn{" "}
            <span className="font-bold text-white">
              {referralSubCutAtListLabel("MATRIX")} per month
            </span>{" "}
            ({REFERRAL_SUB_PCT_MATRIX}%) from Sigma Membership and{" "}
            <span className="font-bold text-white">
              {referralSubCutAtListLabel("FOUNDER")} per month
            </span>{" "}
            ({REFERRAL_SUB_PCT_FOUNDER}%) from Sigma Organization
            subscriptions, {REFERRAL_DURATION_LABEL}.{" "}
            {REFERRAL_UNLOCK_LABEL}.
          </p>
        </div>
      </div>

    </main>
  );
}

/* ─── Secondary "or pay with credit card" link ──────────────────────
 *
 * Renders a tiny text-style link beneath the primary button.
 * For the Membership tier it's actually a one-button form that POSTs
 * to /api/subscriptions/stripe/checkout (carrying the referral code
 * as a hidden input). Wrapping a form lets the click trigger a
 * real HTML form submission → 303 redirect to Stripe, no JS.
 *
 * The org variant is rendered inline above with router.push() since
 * org creation routes through /orgs/new (no form post needed).
 */
function SecondaryCardLink({
  tier,
  formRef,
  referralCode,
  busy,
  disabled,
  onSubmit,
}: {
  tier: "membership";
  /** Exposes the checkout <form> so the card's primary CTA can submit
   *  the same form (one shared Stripe rail, two affordances). */
  formRef: React.RefObject<HTMLFormElement | null>;
  referralCode: string;
  busy: boolean;
  disabled: boolean;
  onSubmit: () => void;
}) {
  if (tier === "membership") {
    return (
      <form
        ref={formRef}
        action="/api/subscriptions/stripe/checkout"
        method="POST"
        onSubmit={onSubmit}
        className="block"
      >
        <input
          type="hidden"
          name="referralCode"
          value={referralCode}
        />
        <button
          type="submit"
          disabled={disabled}
          className="w-full text-center text-[12px] font-medium text-ink-400 hover:text-white transition disabled:opacity-60 inline-flex items-center justify-center gap-1.5 py-1"
        >
          {busy && <Loader2 size={12} className="animate-spin" />}
          {busy ? "Redirecting…" : "or pay with credit card"}
        </button>
      </form>
    );
  }
  return null;
}

/* ─── Feature row helper ─────────────────────────────────────────── */

function FeatureRow({
  text,
  tone,
}: {
  text: string;
  tone: "blue" | "amber";
}) {
  return (
    <li className="flex items-start gap-2.5">
      <span
        className={
          "shrink-0 mt-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full " +
          (tone === "amber"
            ? "bg-amber-400/20 text-amber-300 ring-1 ring-amber-400/40"
            : "bg-blue-500/20 text-blue-300 ring-1 ring-blue-500/40")
        }
      >
        <Check size={10} strokeWidth={3} />
      </span>
      <span className="leading-snug">{text}</span>
    </li>
  );
}
