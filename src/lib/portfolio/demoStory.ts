// THE ONE DEMO MONEY STORY — shared by /portfolio and /dashboard.
//
// WHY THIS FILE EXISTS. The Portfolio and the Creator Dashboard are two views of
// the SAME person. Before this module each had its own hand-written sample, and
// they disagreed: the dashboard's creator held WOJAK / SIGMA / PUMP, the
// portfolio held WOJAK / SIGMA / PUMP / CHAD / DEGEN, and neither ticker existed
// anywhere else in the app (the feed, the Terminal and the callout board all run
// on FAKE_SIGMA_LAUNCHES). A walkthrough that opens both pages in a row saw a
// parallel cast and two unrelated sets of dollars.
//
// Every figure below is a CONSTANT with its arithmetic spelled out, so the two
// surfaces read the same numbers instead of restating them. If a figure appears
// on both pages, it is defined HERE exactly once.
//
// ⚠️ DEMO_MODE ONLY. Nothing in this file is exported to a real code path: the
// two builders that consume it (lib/portfolio/demo, lib/dashboard/demo) return
// their pre-existing legacy sample when the flag is off, so with
// NEXT_PUBLIC_DEMO_MODE unset neither page renders a single number from here.
//
// PURE DATA — no React, no Prisma, no clock, no randomness, so SSR and hydration
// agree and a screenshot taken twice is identical.
import {
  referralSubCutAtListUsd,
  REFERRAL_VOLUME_BPS,
  REFERRAL_MATRIX_PLAN_USD,
  REFERRAL_FOUNDER_PLAN_USD,
} from "@/lib/referralProgram";

/** Reference SOL price for valuing the SOL leg of demo figures. The live
 *  oracle overrides this wherever a real balance is priced (PortfolioView). */
export const DEMO_SOL_USD = 152;

/* ══ 1. CREATOR EARNINGS — the last 30 days ═══════════════════════════════
 *
 * The three tracked sources the Dashboard's Earnings tab breaks out. The DEX
 * figure is deliberately NOT `combined 24h volume × 0.35%`: the creator's
 * launches are all still on their bonding curve, and curve trades pay the full
 * fee to the platform treasury (the note the Earnings panel already prints).
 * Only the creator's graduated-pool slice accrues, which is why $6,960 sits far
 * below what $98M/day of curve volume would imply.
 */
export const CREATOR_SUPER_CHATS_USD = 8_420;
export const CREATOR_PREDICTION_FEES_USD = 2_180;
export const CREATOR_DEX_FEES_USD = 6_960;

/** Sum of the three above — the Dashboard's "Creator earnings" KPI, and the
 *  same number the Portfolio's Rewards strip prints. */
export const CREATOR_EARNINGS_30D_USD =
  CREATOR_SUPER_CHATS_USD + CREATOR_PREDICTION_FEES_USD + CREATOR_DEX_FEES_USD;

/**
 * Creator earnings per month, oldest → newest, ending on the last 30 days.
 * The final bucket IS `CREATOR_EARNINGS_30D_USD`, so the chart's last bar and
 * the KPI tile can never drift.
 */
export const CREATOR_EARNINGS_SERIES: { label: string; usd: number }[] = [
  { label: "Feb", usd: 5_240 },
  { label: "Mar", usd: 6_910 },
  { label: "Apr", usd: 8_480 },
  { label: "May", usd: 11_240 },
  { label: "Jun", usd: 13_905 },
  { label: "Jul", usd: CREATOR_EARNINGS_30D_USD },
];

/** Lifetime creator earnings = the series summed. */
export const CREATOR_EARNINGS_LIFETIME_USD = CREATOR_EARNINGS_SERIES.reduce(
  (s, m) => s + m.usd,
  0
);

/* ══ 2. CREATOR SUBSCRIPTIONS ═════════════════════════════════════════════
 *
 * Matches the canned CreatorSubsCard state the dev dashboard preview already
 * ships (price $5, 128 subscribers, $595.20 net) so the subscriber list below
 * and the real settings card above it agree on screen.
 */
export const SUB_PRICE_USD = 5;
export const SUB_COUNT = 128;
/** Creator keeps 93%; the platform takes 7% (the split the Earnings tab prints). */
export const SUB_NET_SHARE = 0.93;
export const SUB_GROSS_MONTHLY_USD = SUB_PRICE_USD * SUB_COUNT;
export const SUB_NET_MONTHLY_USD = SUB_GROSS_MONTHLY_USD * SUB_NET_SHARE;
/** Months the subscription has been live — drives lifetime subscription revenue. */
export const SUB_MONTHS_LIVE = 11;
export const SUB_LIFETIME_NET_USD = SUB_NET_MONTHLY_USD * SUB_MONTHS_LIVE;

/* ══ 3. REFERRAL / AFFILIATE PROGRAM ══════════════════════════════════════
 *
 * DERIVED from the real rule sheet (lib/referralProgram) rather than typed:
 * 39% of the $18 Matrix plan = $7.02/mo, 20% of the $99 Founder plan =
 * $19.80/mo, and 0.10% on referred trade volume.
 */
export const REF_SIGNUPS = 24;
export const REF_MATRIX_ACTIVE = 9;
export const REF_FOUNDER_ACTIVE = 2;

export const REF_MATRIX_CUT_USD = referralSubCutAtListUsd("MATRIX"); // 7.02
export const REF_FOUNDER_CUT_USD = referralSubCutAtListUsd("FOUNDER"); // 19.80
export const REF_MATRIX_PLAN_USD = REFERRAL_MATRIX_PLAN_USD; // 18
export const REF_FOUNDER_PLAN_USD = REFERRAL_FOUNDER_PLAN_USD; // 99

/** Recurring referral income per month = active subs × their plan's cut. */
export const REF_MONTHLY_USD =
  REF_MATRIX_ACTIVE * REF_MATRIX_CUT_USD +
  REF_FOUNDER_ACTIVE * REF_FOUNDER_CUT_USD;

/**
 * VOLUME SIDE. The 0.10% referral slice is charged PER TRADE and only below the
 * $15M market-cap ceiling, so the vast majority of referred volume — trades on
 * the big canonical caps — earns nothing. Both figures are stated so the demo
 * can show the split honestly instead of implying 0.10% of everything.
 *
 * ⚠️ THE RATE IS READ, NOT TYPED. REF_VOLUME_EARNED_SOL multiplies by
 * REFERRAL_VOLUME_BPS, which is derived from fees.ts — so when the DEX referral
 * leg moved 15 -> 10 bps this figure re-rated silently while this paragraph
 * still said 0.15%. The computation was right and the prose beside it was
 * wrong, which is the harder direction to notice. Keep them edited together.
 */
export const REF_VOLUME_TOTAL_SOL = 1_284.6;
export const REF_VOLUME_UNDER_CAP_SOL = 412.8;
export const REF_VOLUME_EARNED_SOL =
  (REF_VOLUME_UNDER_CAP_SOL * REFERRAL_VOLUME_BPS) / 10_000;
export const REF_VOLUME_EARNED_USD = REF_VOLUME_EARNED_SOL * DEMO_SOL_USD;

/** Referral income that has ever landed = 11 months of the recurring cut plus
 *  the volume side already claimed. */
export const REF_LIFETIME_USD =
  REF_MONTHLY_USD * SUB_MONTHS_LIVE + REF_VOLUME_EARNED_USD;

/* ══ 4. PAYOUTS ═══════════════════════════════════════════════════════════ */

/** Everything that has ever settled to the creator's wallet: creator earnings
 *  + subscription net + referral income. */
export const PAID_OUT_LIFETIME_USD =
  CREATOR_EARNINGS_LIFETIME_USD + SUB_LIFETIME_NET_USD + REF_LIFETIME_USD;

/* ══ 5. THE PORTFOLIO SIDE ════════════════════════════════════════════════
 *
 * Balances the creator carries as a TRADER. Position values are computed in
 * lib/portfolio/demo from the canonical cue-card prices; the aggregates the
 * Rewards strip needs live here so the Dashboard can quote them too.
 */

/** Liquid balances. Overridden by the live wallet snapshot when it reports a
 *  non-zero balance (see PortfolioView). */
export const LIQUID_SOL = 128.4;
export const LIQUID_USDC_USD = 12_840;

/** LP fees the trader has earned across their pools — the sum of the
 *  feesEarnedUsd column in lib/portfolio/demo's lpPositions. */
export const LP_FEES_EARNED_USD = 2_530;

/** Realized (already-sold) trading P&L, lifetime. */
export const REALIZED_PNL_USD = 12_480;
