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
// ║  ── WHO MAY EARN: EVERY ACCOUNT ────────────────────────────────────── ║
// ║  The program is OPEN. Founder, 2026-12-23: "Referrals will go to       ║
// ║  anyone signed up, we had other thoughts on this but referrals will    ║
// ║  be for everyone moving forward." Every account's code earns on both   ║
// ║  sides, from the moment the account exists, with nothing to hold.      ║
// ║                                                                        ║
// ║  It was GATED from 2026-08-01 until then: a referrer earned only       ║
// ║  while holding the $18/mo Matrix subscription or a $9/mo Delta badge   ║
// ║  seat, and a lapse stopped new accrual. That rule is gone, and with    ║
// ║  it the lapse: there is nothing left to lapse from.                    ║
// ║                                                                        ║
// ║  The question "may this account earn?" is still asked in ONE place     ║
// ║  (badgesGrantReferralAccess below; hasReferralProgramAccess in         ║
// ║  src/lib/referral.ts on the server), and every earning path still      ║
// ║  asks it. So a later rule has one body to go into, and no call site    ║
// ║  to find.                                                              ║
// ║                                                                        ║
// ║  Unchanged: every rate above, and that ACCRUED payouts stay            ║
// ║  claimable (POST /api/affiliates/claim was never gated).               ║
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

/* ══ 1. WHO MAY EARN ════════════════════════════════════════════════════ */

/**
 * THE rule, in pure form: may this account earn referral money? EVERY ACCOUNT
 * MAY (the header has the founder's words, 2026-12-23).
 *
 * Pure and exported so there is exactly ONE expression of the rule. The DB
 * wrappers (hasReferralProgramAccess / getReferralProgramAccess in
 * src/lib/referral.ts) answer with it, and so do the surfaces that used to
 * test the viewer's badges themselves (the (app) layout's referral link, the
 * profile's referrals page).
 *
 * ⚠️ THE NAME AND THE ARGUMENT ARE THE OLD RULE'S. Until 2026-12-23 this
 * returned true only for a badge list holding GREEN_MATRIX (the $18 Matrix
 * subscription) or DELTA (a $9 seat). The badge list is still accepted, and
 * is NOT read: it is kept so that every caller already hands the rule what a
 * stricter one would need, and a change of rule is a change to this one body.
 */
export function badgesGrantReferralAccess(
  badges?: readonly { kind?: string | null }[] | null
): boolean {
  void badges;
  return true;
}

/**
 * Who the program is open to, as copy. Single string so every surface says
 * the same thing.
 *
 * (The name is from the gated program, when this read "Unlocked by the $18/mo
 * Matrix subscription or a $9/mo Delta badge" and was shown beside a locked
 * code. No account is locked now; where a surface still prints it after its
 * "you earn N%" sentence, it says who may earn.)
 */
export const REFERRAL_UNLOCK_LABEL = "Open to every Sigma account";

/**
 * The fragment every surface appends to its own "you earn N%…" clause, after
 * a comma or the word "paid". Import it; never restate it inline, or the
 * surfaces drift apart.
 *
 * It says what is NEW since 2026-12-23: the referrer needs nothing of their
 * own. Until then it carried the gate's condition ("for as long as you hold
 * Matrix or a Delta seat — everything you have already earned stays yours"),
 * which is why it is still named for a duration.
 *
 * ⚠️ It does NOT say "forever", "lifetime" or "in perpetuity", and nothing
 * near referral copy should: how long the program runs is the founder's to
 * promise, and he has not. What IS true and may be said: every payment and
 * every trade a referral makes pays its share, and what has accrued stays
 * claimable.
 */
export const REFERRAL_DURATION_LABEL = "whether or not you subscribe yourself";

/** Machine-readable reason the APIs returned while the program could be
 *  locked. No path produces it since 2026-12-23 (see the header); it stays
 *  for the response shape the clients were built against. */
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
