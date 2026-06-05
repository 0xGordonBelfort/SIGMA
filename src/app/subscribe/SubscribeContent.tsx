"use client";

// SubscribeContent — the client-side picker rendered by /subscribe.
//
// Two large cards stacked side-by-side on desktop / one-per-row on
// mobile, with a referral code input below. Visual style mirrors the
// Fund Wallet modal: rounded-3xl, soft brand-tinted glow, generous
// padding, premium "this is a real product" feel.
//
// New flow (USDC-first):
//   • Each card has ONE primary CTA — "Subscribe with USDC" (or
//     "Subscribe as Organization with USDC" on the org card). Tapping
//     it opens the shared Fund Wallet modal so the user can seed
//     their Sigma Wallet via Apple Pay / Card or by sending crypto
//     directly. We do NOT auto-subscribe after funding — the modal
//     is purely about getting USDC into the wallet.
//   • Below the primary button, a small text link reads "or pay with
//     credit card" — that path goes straight to Stripe Checkout
//     (membership card) or to /orgs/new (org card, where Stripe
//     billing is the default rail).
//
// The Fund Wallet modal is the same component the Settings → Sigma
// Wallet section opens — they import from the same shared file at
// `src/components/wallet/FundWalletModal.tsx`. When the user closes
// it, they stay on the subscribe page and can re-tap the button or
// fall back to the credit-card link.
//
// The optional referral code input is captured in state and
// forwarded:
//   - Stripe path: included as a hidden form input
//   - Organization path: forwarded as `?ref=` query param to /orgs/new

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Crown, Loader2, Sparkles } from "lucide-react";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { priceLabelMonthly } from "@/lib/pricing";
import { usePlatform } from "@/lib/usePlatform";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { FundWalletModal } from "@/components/wallet/FundWalletModal";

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
  const wallet = useSigmaWallet();
  const membershipPrice = priceLabelMonthly("membershipMonthly", platform);
  const orgPrice = priceLabelMonthly("orgBaseMonthly", platform);

  const [referralCode, setReferralCode] = useState(initialReferralCode);
  // Tracks which "or pay with credit card" link is currently in
  // flight so only that single button shows the spinner. The Fund
  // Wallet modal owns its own state separately — it doesn't gate on
  // this.
  const [busy, setBusy] = useState<"none" | "membership-card" | "org-card">(
    "none"
  );
  // Single piece of state controls whether the Fund Wallet modal is
  // open — both cards use the same modal so we don't need to
  // discriminate by tier.
  const [fundOpen, setFundOpen] = useState(false);

  function openFundWallet() {
    setFundOpen(true);
  }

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
              <FeatureRow tone="blue" text="39% lifetime revenue on Sigma Membership + 20% on Organization subscriptions" />
              <FeatureRow tone="blue" text="Built-in Sigma Wallet (USDC + SOL)" />
            </ul>

            {/* Primary CTA → opens Fund Wallet so the user can seed
                their Sigma Wallet first. The actual subscribe call
                happens later (USDC transfer to treasury, but for now
                we just help them fund). The card-fallback link below
                routes straight to Stripe Checkout. */}
            <div className="mt-auto space-y-2">
              <button
                type="button"
                onClick={openFundWallet}
                disabled={busy !== "none"}
                className="w-full h-12 rounded-2xl bg-white text-black text-[14px] font-extrabold hover:bg-ink-200 transition shadow-[0_8px_24px_-8px_rgba(255,255,255,0.3)] disabled:opacity-60"
              >
                Subscribe as Member
              </button>
              <SecondaryCardLink
                tier="membership"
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

            {/* Primary CTA — same Fund Wallet treatment as the
                membership card. The card link below routes to
                /orgs/new (the org setup flow handles Stripe billing
                internally). */}
            <div className="mt-auto space-y-2">
              <button
                type="button"
                onClick={openFundWallet}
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
          <p className="text-[11px] text-amber-100/70 leading-relaxed">
            Referrers earn{" "}
            <span className="font-bold text-white">$7 per month</span> from
            Sigma Membership and{" "}
            <span className="font-bold text-white">$20 per month</span> from
            Sigma Organization subscriptions in perpetuity.
          </p>
        </div>
      </div>

      {/* Shared Fund Wallet modal — opened from EITHER tier card's
          primary CTA. Closes back to /subscribe; the user can then
          continue on-chain or fall back to the credit-card link. */}
      {fundOpen && (
        <FundWalletModal
          address={wallet.address ?? null}
          canApplePay={wallet.ready && !!wallet.address}
          onApplePay={async () => {
            try {
              await wallet.fundWallet();
            } catch (err) {
              console.warn("[/subscribe] fundWallet failed", err);
            }
          }}
          onClose={() => setFundOpen(false)}
        />
      )}
    </main>
  );
}

/* ─── Secondary "or pay with credit card" link ──────────────────────
 *
 * Renders a tiny text-style link beneath the primary USDC button.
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
  referralCode,
  busy,
  disabled,
  onSubmit,
}: {
  tier: "membership";
  referralCode: string;
  busy: boolean;
  disabled: boolean;
  onSubmit: () => void;
}) {
  if (tier === "membership") {
    return (
      <form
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
