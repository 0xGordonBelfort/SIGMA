// ╔═══════════════════════════════════════════════════════════════════════╗
// ║  SIGMA REFERRAL / AFFILIATE PROGRAM — RULE SHEET                       ║
// ╠═══════════════════════════════════════════════════════════════════════╣
// ║  Every number the founder specified for the referral program lives     ║
// ║  here ONCE, as a named constant. Nothing downstream may hard-code a    ║
// ║  0.39, a 0.20, a 15 bps or a 15_000_000 — import from here.            ║
// ║                                                                        ║
// ║  SOURCE OF TRUTH: founder directive, 2026-08-01 ("money & entitlements ║
// ║  round"). It SUPERSEDES the previously-"locked" flat $7 / $19          ║
// ║  manual-claim referral model. Do not resurrect the flat model.         ║
// ║                                                                        ║
// ║  ── ONE code, BOTH sides ───────────────────────────────────────────── ║
// ║  A holder gets exactly ONE referral code (User.referralCode, already   ║
// ║  minted per-user by the schema default). It earns on both sides:       ║
// ║                                                                        ║
// ║  1) SUBSCRIPTION side (recurring, USD, accrues to AffiliatePayout)     ║
// ║       • 39% of every $18/mo Matrix plan payment                        ║
// ║       • 20% of every $99/mo Founder/Org plan payment                   ║
// ║                                                                        ║
// ║  2) VOLUME side (on-chain, SOL, paid by the swap program itself)       ║
// ║       • 0.10% of transaction volume, UP TO $15M market cap             ║
// ║       • at/above $15M market cap the referral slice is 0               ║
// ║                                                                        ║
// ║  ── ENTITLEMENT (who may earn at all) ──────────────────────────────── ║
// ║  The program is GATED. A referrer earns only while they hold EITHER    ║
// ║  the $18/mo Matrix subscription OR a $9/mo Delta badge seat. The gate  ║
// ║  is evaluated server-side against the SAME entitlement source the      ║
// ║  badges use (src/lib/badges.ts → getBadgesForUsers), never a second    ║
// ║  hand-rolled subscription query. See hasReferralProgramAccess() in     ║
// ║  src/lib/referral.ts.                                                  ║
// ║                                                                        ║
// ║  ── LAPSE (perk-only, per the badge-billing phase-2 decision) ───────── ║
// ║  A lapse pauses the PERK, never the money already earned:              ║
// ║    • ACCRUED payouts (AffiliatePayout rows, pending or paid) survive   ║
// ║      and stay claimable — POST /api/affiliates/claim is NOT gated.     ║
// ║    • NEW accrual STOPS at the moment of lapse: the gate is evaluated   ║
// ║      at payout-write time (subscription side) and at swap-build time   ║
// ║      (volume side).                                                    ║
// ║    • GRACE_PERIOD still counts as held — that is the badge rule        ║
// ║      (src/lib/badges.ts treats ACTIVE + GRACE_PERIOD as live), and     ║
// ║      this module does not invent a stricter one.                       ║
// ╚═══════════════════════════════════════════════════════════════════════╝
//
// PURE MODULE — no Prisma, no `server-only`, no React. That is deliberate:
//   • the node harness (scripts/referral-program-check.ts) imports the real
//     exported functions rather than re-deriving the maths, and
//   • client copy can import the display strings so marketing text can never
//     drift from the arithmetic.
// The DB-touching entitlement gate lives in src/lib/referral.ts.

import {
  REFERRAL_FEE_BPS,
  DEX_REFERRAL_FEE_BPS,
  DEX_LARGE_REFERRAL_FEE_BPS,
  DEX_LARGE_TIER_MARKET_CAP_USD,
  BPS_DENOMINATOR,
} from "@/lib/launchpad/fees";

/* ══ 1. ENTITLEMENT ═════════════════════════════════════════════════════ */

/**
 * The badge kinds that unlock the referral program. These are `UserBadge.kind`
 * values as produced by getBadgesForUsers — NOT a parallel enum:
 *
 *   GREEN_MATRIX → the $18/mo personal Matrix subscription
 *                  (Subscription kind GREEN_MATRIX, status ACTIVE|GRACE_PERIOD)
 *   DELTA        → the $9/seat/mo Δ team seat
 *                  (OrganizationMember ACTIVE **and** Organization ACTIVE)
 *
 * DELIBERATELY EXCLUDED, because the founder named exactly two paid tiers:
 *   ORG (the $99 gold-check owner badge), FOUNDER, PLATFORM_DELTA
 *     (founder-GRANTED, never billed — not a "$9 Delta badge").
 * An org OWNER who does not also hold a paid seat therefore has no referral
 * access. Flagged to the founder as an open decision rather than assumed.
 */
export const REFERRAL_ENTITLEMENT_BADGE_KINDS = [
  "GREEN_MATRIX",
  "DELTA",
] as const;

export type ReferralEntitlementBadgeKind =
  (typeof REFERRAL_ENTITLEMENT_BADGE_KINDS)[number];

/**
 * THE entitlement predicate, in pure form: given the badges getBadgesForUsers
 * produced for a user, may they earn referral money?
 *
 * Pure and exported so there is exactly ONE expression of the rule. The DB
 * wrappers (hasReferralProgramAccess / getReferralProgramAccess in
 * src/lib/referral.ts) call this after fetching badges; surfaces that ALREADY
 * hold a user's badges — the (app) layout has `viewerBadges` cached — call it
 * directly instead of re-querying. Both paths therefore answer identically.
 */
export function badgesGrantReferralAccess(
  badges: readonly { kind?: string | null }[] | null | undefined
): boolean {
  if (!badges) return false;
  const entitling = new Set<string>(REFERRAL_ENTITLEMENT_BADGE_KINDS);
  return badges.some((b) => b.kind != null && entitling.has(b.kind));
}

/** Monthly USD price of each entitling tier. Display/copy only — billing
 *  amounts come from Stripe / the USDC rails, never from these. */
export const REFERRAL_UNLOCK_MATRIX_USD = 18;
export const REFERRAL_UNLOCK_DELTA_USD = 9;

/** One-line, user-facing statement of what unlocks the program. Single
 *  string so every surface says the same thing. */
export const REFERRAL_UNLOCK_LABEL = `Unlocked by the $${REFERRAL_UNLOCK_MATRIX_USD}/mo Matrix subscription or a $${REFERRAL_UNLOCK_DELTA_USD}/mo Delta badge`;

/**
 * THE duration statement — the ONE place the program's permanence is
 * described, and the companion to REFERRAL_UNLOCK_LABEL above.
 *
 * ⚠️ This REPLACES the old "forever" / "39% lifetime" / "in perpetuity"
 * marketing copy (settings subtitle, AffiliateShareCard, /subscribe), which
 * flatly contradicted the gate: a referrer who drops Matrix AND their Delta
 * seat earns $0 on the very next renewal, so "forever" was false. Do not
 * reintroduce those words anywhere near referral copy.
 *
 * Its two halves map 1:1 onto the LAPSE rule in the header comment:
 *   • NEW accrual is conditional → "for as long as you hold Matrix or a
 *     Delta seat"
 *   • ACCRUED money is not       → "everything you have already earned
 *     stays yours"
 *
 * A sentence FRAGMENT on purpose, so call sites can append it to their own
 * "you earn N%…" clause with a comma or dash. Import it — never restate the
 * duration inline, or the four surfaces drift apart again.
 */
export const REFERRAL_DURATION_LABEL =
  "for as long as you hold Matrix or a Delta seat — everything you have already earned stays yours";

/** Machine-readable reason returned by the APIs when the program is locked,
 *  so a client can route to the right upsell without string-matching copy. */
export const REFERRAL_LOCKED_REASON = "NO_REFERRAL_ENTITLEMENT" as const;

/* ══ 2. SUBSCRIPTION SIDE ═══════════════════════════════════════════════ */

/** The two recurring plans a referral can earn against. */
export type ReferralSubPlan = "MATRIX" | "FOUNDER";

/** List price of the Matrix plan (USD/month). The plan the 39% applies to. */
export const REFERRAL_MATRIX_PLAN_USD = 18;
/** List price of the Founder/Org plan (USD/month). The plan the 20% applies to. */
export const REFERRAL_FOUNDER_PLAN_USD = 99;

/**
 * 39% RECURRING on the $18 plan. Founder-specified, exact — not derived from
 * a target dollar figure, and NOT to be "rounded to a clean $7". At list
 * price this is $18.00 × 0.39 = $7.02/mo.
 */
export const REFERRAL_SUB_PCT_MATRIX = 39;

/**
 * 20% on the $99 plan. Founder-specified, exact. At list price this is
 * $99.00 × 0.20 = $19.80/mo.
 *
 * ⚠️ SCOPE NOTE (pre-existing behaviour, deliberately unchanged): the org
 * rails apply this rate to the whole org INVOICE — Stripe bills base + seats
 * as one subscription and the webhook cuts `invoice.amount_paid`, so an org
 * with seats pays 20% of ($99 + $9 × seats), not 20% of $99 alone. The
 * founder specified a rate, not a base, so the existing base is preserved.
 * Reported for an explicit ruling.
 */
export const REFERRAL_SUB_PCT_FOUNDER = 20;

/** The rate (whole percent) that applies to a plan. */
export function referralSubPct(plan: ReferralSubPlan): number {
  return plan === "FOUNDER"
    ? REFERRAL_SUB_PCT_FOUNDER
    : REFERRAL_SUB_PCT_MATRIX;
}

/**
 * The referrer's cut of one subscription payment, in USD cents.
 *
 * Math.floor matches the incumbent `affiliateCutCents` in src/lib/stripe.ts
 * EXACTLY (this is a re-home of that arithmetic, not a new rule) so no
 * existing payout amount moves by a cent. Flooring in cents is a sub-cent
 * truncation only: the two list prices divide exactly (1800 × 39 / 100 = 702;
 * 9900 × 20 / 100 = 1980), so neither headline number is affected.
 */
export function referralSubCutCents(
  amountUsdCents: number,
  plan: ReferralSubPlan
): number {
  return Math.floor((amountUsdCents * referralSubPct(plan)) / 100);
}

/** Monthly cut at LIST price, in USD — the number the marketing copy quotes.
 *  MATRIX → 7.02, FOUNDER → 19.8. */
export function referralSubCutAtListUsd(plan: ReferralSubPlan): number {
  const list =
    plan === "FOUNDER" ? REFERRAL_FOUNDER_PLAN_USD : REFERRAL_MATRIX_PLAN_USD;
  return referralSubCutCents(list * 100, plan) / 100;
}

/** "$7.02" / "$19.80" — pre-formatted so copy never re-derives it. */
export function referralSubCutAtListLabel(plan: ReferralSubPlan): string {
  return `$${referralSubCutAtListUsd(plan).toFixed(2)}`;
}

/* ══ 3. VOLUME SIDE ═════════════════════════════════════════════════════ */

/**
 * 0.10% of transaction volume — 10 basis points, since the 2026-09-18 fee
 * migration moved the DEX referral leg. It was 0.15% / 15 bps before that.
 *
 * ⚠️ THIS FOLLOWS THE DEX LEG, NOT THE BONDING LEG. It used to alias
 * `REFERRAL_FEE_BPS` (bonding) on the reasoning that both tiers happened to be
 * 15 bps. They diverged — the 2026-09-06 split moved bonding referral to 10 bps
 * while the DEX tier stayed at 15 — and the alias silently re-rated this whole
 * programme to 0.10%, advertising a number the chain did not pay. The two have
 * now CONVERGED again at 10, so the alias would be correct by value either way.
 * Keep it bound to the DEX leg regardless: matching numbers are a coincidence
 * of this migration, and the reason below is what actually makes it right.
 *
 * The DEX leg is the correct source because this programme IS the AMM volume
 * programme: it is capped at a $15M MARKET CAP, which only a graduated token
 * has, and it is paid on chain by programs/sigma-dex
 * (STD_REFERRAL_FEE_BPS = 10, constants.rs:65). A bonding-curve trade has no
 * market cap to compare against the ceiling.
 *
 * ⚠️ THIS BLOCK DESCRIBED AN OPEN DIVERGENCE THAT IS CLOSED, AND EVERY ONE OF
 * ITS THREE CLAIMS IS NOW FALSE. It read: "verifyReferralRuleSheet() still
 * asserts 15 and will now report 'Volume rate is 10 bps, founder specified 15
 * bps (0.15%)' … Nothing in verify:all reports the divergence either: this
 * function is reached only by scripts/referral-program-check.ts, which is
 * wired to no npm script."
 *   · verifyReferralRuleSheet() asserts 10, not 15 (see its body below:
 *     `if (REFERRAL_VOLUME_BPS !== 10)`), so it reports no divergence;
 *   · the founder-specified rate was settled AT 10 — a 15 bps payout would
 *     have exceeded the leg it is paid out of, which is why it moved;
 *   · the checker IS wired: `verify:referral` runs
 *     scripts/referral-program-check.ts and is one of the 40 gates in
 *     `verify:all`.
 * Left as a note rather than deleted because "this rate is unpinned" is the
 * kind of claim that stops the next reader looking for the gate that pins it.
 */
export const REFERRAL_VOLUME_BPS = DEX_REFERRAL_FEE_BPS;

/**
 * The $15M market-cap CEILING on the volume side.
 *
 * ── HOW IT IS EVALUATED (stated precisely, because this is the part most
 *    likely to be got wrong) ──
 * PER-TRADE, against the token's market cap AT TRADE TIME. It is NOT a
 * lifetime cap per token and NOT a cumulative-volume cap: nothing is
 * accumulated, nothing is remembered. Each individual swap looks at where the
 * token sits right now and charges the tier that applies to that swap. A token
 * that crosses $15M stops paying referral on subsequent trades; a token that
 * falls back under $15M resumes. Every trade before the crossing keeps what it
 * already paid.
 *
 * The boundary is INCLUSIVE-ABOVE: `>= 15_000_000` is above the ceiling
 * (referral = 0), `< 15_000_000` is below it (referral = 10 bps). Exactly
 * $15,000,000.00 is therefore ABOVE. That is the incumbent `resolveDexTier`
 * comparison in fees.ts and is preserved rather than re-derived.
 *
 * ── WHAT HAPPENS TO THE SLICE ABOVE THE CEILING ──
 * It is NOT folded to House. Above $15M the whole fee schedule changes: the
 * total drops 130 bps → 30 bps (creator 5 / house 5 / LP 20 / referral 0), so
 * the 10 bps is simply never charged — the TRADER keeps it.
 *
 * ⚠️ AND IT IS NOT FOLDED TO HOUSE BELOW THE CEILING EITHER. This paragraph
 * used to close by contrasting the cap with "the *unreferred* case BELOW the
 * ceiling, where the 10 bps does fold to House (computeTradeFeesForTier in
 * fees.ts)". That contrast is gone, and it cited the very function that now
 * does the opposite: `dex_standard` carries `referralInsideCreator`, so an
 * unreferred swap leaves the slice in the CREATOR's leg — Sigma's 60 is
 * identical referred and unreferred, which `verify:referral` §4 asserts as an
 * equality across both breakdowns. sigma-dex agrees on chain (`compute_fees`
 * adds the slice to `creator` on every non-`Payable` referrer state).
 *
 * So the two cases differ in WHO keeps the 10 bps, and House is neither
 * answer: above the cap the TRADER never pays it, below the cap an
 * undelegated CREATOR keeps it. The one surviving fold to house is a venue
 * with NO creator (`nonplatform_*`, and sigma-dex's permissionless Tier 2
 * where `creator == Pubkey::default()`), because there is no creator leg to
 * return it to.
 *
 * ── ON-CHAIN AUTHORITY ──
 * The swap decides the tier itself, on every trade, from the pool's own
 * pre-trade reserves and the mint's supply against a fixed line in LAMPORTS
 * (poolIsLargeCap in src/lib/solana/dexPoolDecode.ts) — not from a USD number
 * the server sends and not from a stored flag. This constant governs what
 * Sigma DISPLAYS and what the server attributes; the pool's reserves are what
 * actually move lamports. ⚠️ They are NOT the same test: this ceiling is in
 * dollars and the chain's line is in SOL, so the two part by however far SOL
 * has moved from the rate the line was set at (about $88). Near the line the
 * server's attribution can disagree with the tier a trade was charged.
 */
export const REFERRAL_VOLUME_MAX_MARKET_CAP_USD =
  DEX_LARGE_TIER_MARKET_CAP_USD;

/** "0.10%" — the volume rate as copy. Derived, never typed, so it follows
 *  REFERRAL_VOLUME_BPS rather than restating it. */
export const REFERRAL_VOLUME_LABEL = `${(REFERRAL_VOLUME_BPS / 100).toFixed(2)}%`;

/** "$15M" — the ceiling as copy. Derived, never typed. */
export const REFERRAL_VOLUME_CEILING_LABEL = `$${
  REFERRAL_VOLUME_MAX_MARKET_CAP_USD / 1_000_000
}M`;

/** True when a token at this market cap is at/above the ceiling. A missing
 *  market cap is treated as BELOW (a freshly graduated token starts ~$69K) —
 *  same defaulting as resolveDexTier. */
export function isAboveReferralVolumeCeiling(
  marketCapUsd: number | null | undefined
): boolean {
  return (
    marketCapUsd != null &&
    marketCapUsd >= REFERRAL_VOLUME_MAX_MARKET_CAP_USD
  );
}

/** Referral bps that applies to a trade at this market cap: 10 below the
 *  ceiling, 0 at/above it. */
export function referralVolumeBpsAtMarketCap(
  marketCapUsd: number | null | undefined
): number {
  return isAboveReferralVolumeCeiling(marketCapUsd)
    ? DEX_LARGE_REFERRAL_FEE_BPS
    : REFERRAL_VOLUME_BPS;
}

/** The referrer's cut of one trade. `notional` is the trade size in whatever
 *  unit you pass (USD, SOL, lamports); the result is in the same unit. */
export function referralVolumeCut(
  notional: number,
  marketCapUsd: number | null | undefined
): number {
  return (notional * referralVolumeBpsAtMarketCap(marketCapUsd)) / BPS_DENOMINATOR;
}

/* ══ 4. SELF-CHECK ══════════════════════════════════════════════════════ */

/**
 * Reconcile this rule sheet against the master revenue model. Called by the
 * node harness (scripts/referral-program-check.ts) — NOT at module load, so a
 * config drift can never take down a request path. Returns the list of
 * violations; empty means the founder's numbers still hold.
 */
export function verifyReferralRuleSheet(): string[] {
  const bad: string[] = [];
  if (REFERRAL_SUB_PCT_MATRIX !== 39)
    bad.push(`Matrix rate is ${REFERRAL_SUB_PCT_MATRIX}%, founder specified 39%`);
  if (REFERRAL_SUB_PCT_FOUNDER !== 20)
    bad.push(`Founder rate is ${REFERRAL_SUB_PCT_FOUNDER}%, founder specified 20%`);
  if (REFERRAL_MATRIX_PLAN_USD !== 18)
    bad.push(`Matrix plan is $${REFERRAL_MATRIX_PLAN_USD}, founder specified $18`);
  if (REFERRAL_FOUNDER_PLAN_USD !== 99)
    bad.push(`Founder plan is $${REFERRAL_FOUNDER_PLAN_USD}, founder specified $99`);
  if (REFERRAL_VOLUME_BPS !== 10)
    bad.push(`Volume rate is ${REFERRAL_VOLUME_BPS} bps, founder specified 10 bps (0.10%)`);
  if (DEX_REFERRAL_FEE_BPS !== REFERRAL_VOLUME_BPS)
    bad.push(
      `fees.ts DEX referral (${DEX_REFERRAL_FEE_BPS} bps) has drifted from the bonding referral (${REFERRAL_VOLUME_BPS} bps) — the volume side must be one rate`
    );
  if (DEX_LARGE_REFERRAL_FEE_BPS !== 0)
    bad.push(
      `above the ceiling the referral slice is ${DEX_LARGE_REFERRAL_FEE_BPS} bps, must be 0`
    );
  if (REFERRAL_VOLUME_MAX_MARKET_CAP_USD !== 15_000_000)
    bad.push(
      `ceiling is $${REFERRAL_VOLUME_MAX_MARKET_CAP_USD}, founder specified $15,000,000`
    );
  return bad;
}
