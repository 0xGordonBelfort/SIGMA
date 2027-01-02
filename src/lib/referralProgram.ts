// ╔═══════════════════════════════════════════════════════════════════════╗
// ║  SIGMA REFERRAL / AFFILIATE PROGRAM — RULE SHEET                       ║
// ╠═══════════════════════════════════════════════════════════════════════╣
// ║  Every number the founder specified for the referral program lives     ║
// ║  here ONCE, as a named constant. Nothing downstream may hard-code a    ║
// ║  0.39, a 0.20 or a 0.25 — import from here.                            ║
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
// ║  2) TRADING side (USD, kept on each order, src/lib/referralTrades.ts)  ║
// ║       • 25% of Sigma's fee on every coin and stock that did NOT        ║
// ║         launch on Sigma                                                ║
// ║       • nothing on coins launched on Sigma                             ║
// ║                                                                        ║
// ║  Both are shown with the Rewards and paid by ONE claim                 ║
// ║  (POST /api/affiliates/claim).                                         ║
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

import { REFERRER_SHARE_PCT, referralShare } from "@/lib/launchpad/fees";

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

/* ══ 3. TRADING SIDE ════════════════════════════════════════════════════ */

/**
 * A QUARTER OF SIGMA'S FEE on every trade a referred person makes in a coin or a
 * stock that did not launch on Sigma. Founder, 2027-01-01: "25% of all volumne for
 * tokens not launched with us"; the flat quarter of the fee is theirs of 2026-12-25.
 * On $1,000 that is $1.75 on Solana, where the fee is 0.70%, and $1.25 on the other
 * networks, where it is 0.50%.
 *
 * It comes out of Sigma's fee, so nobody pays more for having been brought in. What
 * it is counted from and how it is kept: src/lib/referralTrades.ts.
 *
 * ── NOTHING ON COINS LAUNCHED ON SIGMA ──
 * Their 1.30% is split by the contracts between the creator, Sigma and the pool.
 * Until 2027-01-01 this sheet promised a referrer 0.10% of that volume, up to a $15M
 * market cap. The swap has one place to name a payee, and since the fee split
 * (2026-10-11) it is the creator's own team wallet, so no referrer was paid by it.
 * An outside coin in a pool on Sigma's own exchange is the exception, in the
 * contract itself: it pays 0.20 of its 0.70 to the wallet resolveReferrerWallet
 * names (src/lib/referral.ts), at once, on chain.
 */
export const REFERRAL_TRADE_PCT = REFERRER_SHARE_PCT;

/** "25% of our fee", as copy. Say with it which coins it is for. */
export const REFERRAL_TRADE_LABEL = `${REFERRAL_TRADE_PCT}% of our fee`;
export const REFERRAL_TRADE_COINS = "coins that didn't launch on Sigma";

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
  if (REFERRAL_TRADE_PCT !== 25)
    bad.push(`Trading share is ${REFERRAL_TRADE_PCT}% of the fee, founder specified 25%`);
  if (referralShare(7_000_000n) !== 1_750_000n)
    bad.push(`A $7.00 fee pays the referrer ${referralShare(7_000_000n)} micro-dollars, must be 1750000`);
  return bad;
}
