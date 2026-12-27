"use client";

// /subscribe's client components.
//
// MaxxPlan (at the bottom of this file) is what /subscribe?plan=maxx renders:
// MAXX AI at $49 a month, the one subscription, with its waitlist until the
// Stripe checkout is live (founder, 2026-12-20).
//
// SubscribeContent, the $18 / $99 picker described below, is not rendered
// anywhere: /subscribe without ?plan=maxx redirects (page.tsx). It sells the
// tiers MAXX AI replaces, so it belongs to the one-subscription migration pass
// (docs/maxx-ai-one-subscription.md).
//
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

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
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
import { inter } from "@/lib/fonts/inter";
import {
  BASE_CLASS,
  CIRCLE_CLASS,
  PRIMARY_CLASS,
} from "@/components/signin/tokens";
import { BlackCheck } from "@/components/verification/BlackCheck";
import { MAXX_BENEFITS as MAXX_COPY } from "@/lib/maxx-plan";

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
              the plan that fits how you&apos;ll use Sigma.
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
              {/* Rates from the rule sheet, not retyped, and no "lifetime".
                  The clause after the rates is the rule sheet's too: since
                  2026-12-23 the referrer needs nothing of their own. */}
              <FeatureRow
                tone="blue"
                text={`${REFERRAL_SUB_PCT_MATRIX}% recurring revenue on Sigma Membership + ${REFERRAL_SUB_PCT_FOUNDER}% on Organization subscriptions, ${REFERRAL_DURATION_LABEL}`}
              />
              <FeatureRow tone="blue" text="Built-in Sigma Wallet" />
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
              "in perpetuity" is gone: how long the program runs is not
              promised. The two clauses after the rates come from the rule
              sheet (REFERRAL_DURATION_LABEL, REFERRAL_UNLOCK_LABEL), which
              since 2026-12-23 say that every account may earn and needs no
              subscription of its own. */}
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

/* ═══ MaxxPlan: /subscribe?plan=maxx ═══════════════════════════════════
 *
 * MAXX AI at $49 a month, the one subscription (founder, 2026-12-20), in the
 * sign-in design's style: Inter, the canvas tokens, a black base, the back
 * circle, the 56px green primary pinned to the bottom on phones and following
 * the content on the web. The five benefits are the tour slide's, with its
 * icons on its Punch tiles.
 *
 * The Stripe checkout is not live until the backend migration lands, so the
 * plan reads "Checkout opens soon" and the action is the waitlist: POST
 * /api/subscribe/waitlist, then "You're on the list". The server reads the
 * record for the first paint; a GET on mount catches a page restored from the
 * router cache after a join (Back, then Forward). Signed-out visitors get a
 * sign-in link that returns here. When checkout goes live, the waitlist
 * button becomes the $49 checkout.
 */

const WAITLIST_URL = "/api/subscribe/waitlist";

/** The canvas's PUNCH_TILE (the tour's MAXX icon tiles): a near-black well
 *  inside the blue Punch rim. */
/** The tour's perk tile (tour.module.css .tile): a clear rounded border on
 *  every side, the logo's cyan into its blue. */
const PUNCH_TILE: CSSProperties = {
  border: "1.5px solid transparent",
  background:
    "radial-gradient(120% 120% at 50% 40%, #040404, #0a0e13) padding-box, " +
    "linear-gradient(180deg, rgba(140,228,248,0.95), rgba(20,150,230,0.95)) border-box",
  boxShadow: "inset 0 -9px 12px -9px rgba(0,125,205,0.6)",
};

/** The Sigma mark in a perk tile, 18px tall like the line icons (SigmaMark
 *  draws its image at 0.84 × 296/290 of its box). */
const DELTA_MARK_SIZE = 18 / ((0.84 * 296) / 290);

/** The tour's 18px line icons: white, 1.6 stroke, round. */
function TileIcon({ children }: { children: ReactNode }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="#ffffff"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

/** The tour slide's five benefits, in the founder's list: the harness, the
 *  signals, the live-room copilot, the plan's black checkmark, and
 *  three free Delta badges with more at $20 a month each from the dashboard.
 *  Never name a data source here. */
const MAXX_BENEFITS: { icon: ReactNode; title: string; body: string }[] = [
  {
    icon: (
      <TileIcon>
        <path d="M9 7V3M15 7V3" />
        <path d="M6 7h12v4a6 6 0 0 1-12 0z" />
        <path d="M12 17v4" />
      </TileIcon>
    ),
    ...MAXX_COPY.harness,
  },
  {
    icon: (
      <TileIcon>
        <path d="M4 16a8 8 0 0 1 16 0" />
        <path d="M12 16l4-5" />
        <circle cx="12" cy="16" r="1.2" />
      </TileIcon>
    ),
    ...MAXX_COPY.signals,
  },
  {
    icon: (
      <TileIcon>
        <rect x="9" y="3" width="6" height="11" rx="3" />
        <path d="M5.5 11a6.5 6.5 0 0 0 13 0" />
        <path d="M12 17.5V21" />
      </TileIcon>
    ),
    ...MAXX_COPY.copilot,
  },
  {
    icon: <BlackCheck size={20} title="Black checkmark" />,
    ...MAXX_COPY.blackCheck,
  },
  {
    // The Sigma mark for the Delta badges (founder, 2026-12-20).
    icon: <SigmaMark size={DELTA_MARK_SIZE} title="" />,
    ...MAXX_COPY.delta,
  },
];

export function MaxxPlan({
  signedIn,
  initialJoined,
  from,
  backHref,
  signInHref,
}: {
  /** A Supabase account with a live (not frozen) app row. */
  signedIn: boolean;
  /** The account is already on the waitlist (read on the server). */
  initialJoined: boolean;
  /** Where the visitor came from ("tour", "direct", ...), already cleaned. */
  from: string;
  /** The back circle's destination, a same-origin path. */
  backHref: string;
  /** Sign-in, returning to this page. */
  signInHref: string;
}) {
  const [joined, setJoined] = useState(initialJoined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  // Set when the button made the join, so focus follows the button's
  // replacement; a page that loads already joined leaves focus alone.
  const joinedHere = useRef(false);

  useEffect(() => {
    if (!signedIn || joined) return;
    const ctrl = new AbortController();
    fetch(`${WAITLIST_URL}?plan=maxx`, { cache: "no-store", signal: ctrl.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: unknown) => {
        if (
          data &&
          typeof data === "object" &&
          (data as { joined?: unknown }).joined === true
        ) {
          setJoined(true);
        }
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [signedIn, joined]);

  useEffect(() => {
    if (joined && joinedHere.current) statusRef.current?.focus();
  }, [joined]);

  async function join() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(WAITLIST_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ plan: "maxx", from }),
      });
      if (res.ok) {
        joinedHere.current = true;
        setJoined(true);
        return;
      }
      if (res.status === 401) {
        // The session ended: sign in again, then back here.
        window.location.assign(signInHref);
        return;
      }
      setError(
        res.status === 429
          ? "Too many tries. Wait a minute, then try again."
          : "That didn’t go through. Try again."
      );
    } catch {
      setError("That didn’t go through. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={`${inter.className} ${BASE_CLASS} flex flex-col`}>
      {/* The web screens carry the mark at the top right; the phone steps
          carry none. */}
      <header className="hidden justify-end px-[26px] py-[18px] md:flex">
        <Link
          href="/"
          aria-label="Sigma home"
          className="flex rounded-[10px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <SigmaMark size={46} />
        </Link>
      </header>

      <div className="mx-auto flex w-full max-w-[480px] flex-1 flex-col px-6 pb-[34px] pt-4 md:flex-none md:pb-16 md:pt-2">
        <div className="-mx-1 flex h-12 items-center">
          <Link href={backHref} aria-label="Back" className={CIRCLE_CLASS}>
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#ffffff"
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </Link>
        </div>

        <h1 className="mt-6 text-[clamp(28px,calc(22px+1.2vw),32px)] font-extrabold leading-[1.15] tracking-[0.01em] md:mt-[30px]">
          MAXX <span className="text-[#4ade80]">AI</span>
        </h1>

        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="whitespace-nowrap text-[17px] font-normal leading-none text-[#a1a1aa]">
            <span className="text-[clamp(34px,calc(28px+1.2vw),40px)] font-extrabold tabular-nums tracking-[-0.02em] text-white">
              $49
            </span>{" "}
            a month
          </p>
          {/* A phone goes without it: its button says what can be done here. */}
          <span className="inline-flex max-lg:hidden h-8 items-center gap-1.5 rounded-full border border-[#2c2c31] bg-[#1c1c1f] px-3 text-[13px] font-semibold text-[#d4d4d8]">
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#a1a1aa"
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="8.5" />
              <path d="M12 7.5V12l3 2" />
            </svg>
            Checkout opens soon
          </span>
        </div>

        <ul
          role="list"
          aria-label="What MAXX AI includes"
          className="mt-[26px] flex flex-col gap-4"
        >
          {MAXX_BENEFITS.map((b) => (
            <li key={b.title} className="flex items-start gap-3">
              <span
                aria-hidden="true"
                style={PUNCH_TILE}
                className="flex h-[34px] w-[34px] flex-none items-center justify-center rounded-[10px]"
              >
                {b.icon}
              </span>
              <div className="flex min-w-0 flex-col gap-0.5">
                <p className="text-[15px] font-semibold leading-5">{b.title}</p>
                <p className="text-[13.5px] font-normal leading-[19px] text-[#c4c4cc]">
                  {b.body}
                </p>
              </div>
            </li>
          ))}
        </ul>

        {/* Phones pin the action to the bottom, as the sign-in steps do; on
            the web it follows the content. */}
        <div
          aria-hidden="true"
          className="min-h-[26px] flex-1 md:h-9 md:min-h-0 md:flex-none"
        />

        <div className="flex flex-col gap-3">
          {joined ? (
            <p
              ref={statusRef}
              tabIndex={-1}
              role="status"
              className="flex h-14 w-full items-center justify-center gap-2.5 rounded-[18px] border border-[#2c2c31] bg-[#141416] text-[17px] font-bold text-white focus:outline-none"
            >
              <span
                aria-hidden="true"
                className="flex h-6 w-6 flex-none items-center justify-center rounded-full bg-[#4ade80]"
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#052e16"
                  strokeWidth={3.2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              </span>
              You’re on the list
            </p>
          ) : signedIn ? (
            <button
              type="button"
              onClick={join}
              disabled={busy}
              aria-busy={busy}
              className={`${PRIMARY_CLASS} disabled:cursor-wait disabled:opacity-80`}
            >
              {busy && (
                <Loader2
                  size={18}
                  strokeWidth={2.5}
                  aria-hidden="true"
                  className="motion-safe:animate-spin"
                />
              )}
              {busy ? "Joining…" : "Join the waitlist"}
            </button>
          ) : (
            <Link href={signInHref} className={PRIMARY_CLASS}>
              Sign in to join the waitlist
            </Link>
          )}
          {error && (
            <p
              role="alert"
              className="text-center text-[15px] font-normal leading-[21px] text-[#fca5a5]"
            >
              {error}
            </p>
          )}
        </div>
      </div>
    </main>
  );
}
