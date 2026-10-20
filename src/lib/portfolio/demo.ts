// Demo fallback for the Portfolio page. The wallet balances and Green Diamond
// balance are wired to real data in the server shell; the holdings / LP / activity
// sections are read client-side from /api/portfolio/*. Until those land the page
// starts from this module's view model: the sample (flagged `demo: true`) under
// the viewer's demo switch, an EMPTY one otherwise.
//
// Mirrors lib/diamonds/demo.ts: a single deterministic builder, no randomness, so
// SSR and hydration agree. Swap getPortfolioDemo() for a real assembler later and
// the view doesn't change.
//
// ── ONE SAMPLE, ONE ENTRY POINT ───────────────────────────────────────────
// getPortfolioDemo(demo) returns:
//
//   • demo ON   — the CANONICAL sample: positions in the cue-card tokens
//     (FAKE_SIGMA_LAUNCHES: GOAT / WIF / BONK / FWOG / MICHI / MOODENG plus two
//     presales), priced off those exact rows so a holding can never disagree
//     with the market cap the same ticker's cue card prints, and money that
//     matches the Creator Dashboard figure-for-figure via lib/portfolio/demoStory.
//   • demo OFF  — an EMPTY view model: no holdings, no LP, no collectibles, no
//     activity, no P&L or rewards, and no sample liquid balance.
import { FAKE_SIGMA_LAUNCHES } from "@/components/launchpad/fakeLaunches";
import {
  DEMO_SOL_USD as STORY_SOL_USD,
  LIQUID_SOL,
  LIQUID_USDC_USD,
  LP_FEES_EARNED_USD,
  REALIZED_PNL_USD,
  CREATOR_EARNINGS_30D_USD,
  SUB_NET_MONTHLY_USD,
  SUB_COUNT,
  REF_MONTHLY_USD,
  REF_MATRIX_ACTIVE,
  REF_FOUNDER_ACTIVE,
} from "./demoStory";
import type {
  PortfolioData,
  TokenHoldingVM,
  PortfolioPnlVM,
  PortfolioRewardsVM,
} from "./types";

/** Reference SOL price for valuing the SOL leg of demo figures. */
export const DEMO_SOL_USD = STORY_SOL_USD;

/* ══ Canonical sample (DEMO_MODE) ═════════════════════════════════════════ */

/** Compact human token count — the SAME rule /api/portfolio/holdings uses, so a
 *  demo row and a real row are indistinguishable in shape. */
function compact(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * One canonical position, keyed by the cue-card ticker.
 *
 *   balance     — token units held (fair launches), or SOL contributed (presales)
 *   costBasisUsd— what it cost; drives the P&L column
 *   colorRgb    — avatar tint. Hand-picked per token rather than hashed so the
 *                 dog is orange and the frog is green; logoUrl stays null on
 *                 purpose (FAKE_SIGMA_LAUNCHES.imageUrl is the CREATOR's face,
 *                 not the token's artwork, and must never stand in for a logo).
 */
const POSITIONS: {
  ticker: string;
  balance: number;
  costBasisUsd: number;
  colorRgb: string;
}[] = [
  { ticker: "GOAT", balance: 84_000, costBasisUsd: 18_900, colorRgb: "166,124,82" },
  { ticker: "WIF", balance: 12_400, costBasisUsd: 26_350, colorRgb: "236,153,187" },
  { ticker: "BONK", balance: 620_000_000, costBasisUsd: 8_240, colorRgb: "247,147,26" },
  { ticker: "FWOG", balance: 148_000, costBasisUsd: 9_180, colorRgb: "104,190,116" },
  { ticker: "MICHI", balance: 26_500, costBasisUsd: 11_600, colorRgb: "224,168,90" },
  { ticker: "MOODENG", balance: 18_200, costBasisUsd: 2_410, colorRgb: "196,140,168" },
];

/** Presale contributions — no price yet, so they are valued at what went in. */
const PRESALE_POSITIONS: {
  ticker: string;
  contributedSol: number;
  colorRgb: string;
}[] = [
  { ticker: "NEBL", contributedSol: 6, colorRgb: "129,140,248" },
  { ticker: "RAKEN", contributedSol: 4, colorRgb: "94,180,197" },
];

/**
 * Build the holdings list off FAKE_SIGMA_LAUNCHES.
 *
 * priceUsd and change24hPct are READ from the cue-card row, never typed here —
 * that is the whole point. Open $GOAT on the Terminal and the Portfolio row
 * quotes the same $0.74 and the same +28.4%. A ticker that disappears from the
 * fixture drops out of the list instead of crashing or going stale.
 */
function canonicalTokens(): TokenHoldingVM[] {
  const live: TokenHoldingVM[] = POSITIONS.flatMap((p) => {
    const row = FAKE_SIGMA_LAUNCHES.find((l) => l.ticker === p.ticker);
    if (!row) return [];
    const valueUsd = round2(p.balance * row.priceUsd);
    const pnlUsd = round2(valueUsd - p.costBasisUsd);
    return [
      {
        mint: row.mint,
        ticker: row.ticker,
        name: row.name,
        logoUrl: null,
        colorRgb: p.colorRgb,
        balanceLabel: `${compact(p.balance)} tokens`,
        phase: "live" as const,
        priceUsd: row.priceUsd,
        valueUsd,
        change24hPct: row.change24h,
        costBasisUsd: p.costBasisUsd,
        pnlUsd,
        pnlPct: round2((pnlUsd / p.costBasisUsd) * 100),
        // Derived HERE because `p.balance` is a number and `balanceLabel`
        // above has already thrown that away. Guarded: a zero balance would
        // divide to Infinity and render as a currency figure.
        avgEntryUsd: p.balance > 0 ? p.costBasisUsd / p.balance : undefined,
      },
    ];
  });

  const presales: TokenHoldingVM[] = PRESALE_POSITIONS.flatMap((p) => {
    const row = FAKE_SIGMA_LAUNCHES.find((l) => l.ticker === p.ticker);
    if (!row) return [];
    const valueUsd = round2(p.contributedSol * DEMO_SOL_USD);
    return [
      {
        mint: row.mint,
        ticker: row.ticker,
        name: row.name,
        logoUrl: null,
        colorRgb: p.colorRgb,
        balanceLabel: `contributed ${p.contributedSol.toFixed(1)} ◎`,
        phase: "presale" as const,
        // A presale has no market yet: the cue card prints no price and no 24h
        // move, so neither does this row (0 / 0, not a fabricated entry).
        priceUsd: 0,
        valueUsd,
        change24hPct: 0,
        costBasisUsd: valueUsd,
        pnlUsd: 0,
        pnlPct: 0,
      },
    ];
  });

  return [...live, ...presales].sort((a, b) => b.valueUsd - a.valueUsd);
}

/** Aggregate P&L, summed from the rows above — never independently typed. */
function canonicalPnl(tokens: TokenHoldingVM[]): PortfolioPnlVM {
  const costBasisUsd = round2(
    tokens.reduce((s, t) => s + (t.costBasisUsd ?? 0), 0)
  );
  const unrealizedUsd = round2(tokens.reduce((s, t) => s + (t.pnlUsd ?? 0), 0));
  const ranked = tokens
    .filter((t) => t.pnlPct != null && t.phase !== "presale")
    .sort((a, b) => (b.pnlPct ?? 0) - (a.pnlPct ?? 0));
  return {
    costBasisUsd,
    unrealizedUsd,
    unrealizedPct:
      costBasisUsd > 0 ? round2((unrealizedUsd / costBasisUsd) * 100) : 0,
    realizedUsd: REALIZED_PNL_USD,
    bestTicker: ranked[0]?.ticker ?? "—",
    worstTicker: ranked[ranked.length - 1]?.ticker ?? "—",
  };
}

/**
 * The income strip. Every USD figure here is imported from demoStory, which is
 * the SAME module the Creator Dashboard reads — so "creator earnings $17,560"
 * on this page and on /dashboard are one constant, not two guesses.
 */
function canonicalRewards(): PortfolioRewardsVM {
  const streams = [
    {
      key: "creator",
      label: "Creator earnings",
      amountUsd: CREATOR_EARNINGS_30D_USD,
      period: "last 30 days",
      note: "Super Chats, prediction fees + DEX creator fees",
      rgb: "74,222,128",
    },
    {
      key: "subs",
      label: "Subscriptions",
      amountUsd: SUB_NET_MONTHLY_USD,
      period: "per month, net",
      note: `${SUB_COUNT} subscribers · you keep 93%`,
      rgb: "96,165,250",
    },
    {
      key: "lp",
      label: "LP fees",
      amountUsd: LP_FEES_EARNED_USD,
      period: "earned to date",
      note: "Across your four SOL-paired pools",
      rgb: "167,139,250",
    },
    {
      key: "referrals",
      label: "Referrals",
      amountUsd: REF_MONTHLY_USD,
      period: "per month",
      note: `${REF_MATRIX_ACTIVE} Matrix + ${REF_FOUNDER_ACTIVE} Founder plans`,
      rgb: "251,191,36",
    },
  ];
  return {
    totalUsd: round2(streams.reduce((s, r) => s + r.amountUsd, 0)),
    streams,
  };
}

function canonicalDemo(): PortfolioData {
  const tokens = canonicalTokens();
  return {
    // Overwritten by the server shell with the viewer's REAL persisted balance.
    greenDiamonds: 12_480,
    solUsd: DEMO_SOL_USD,
    liquid: { solAmount: LIQUID_SOL, usdcUsd: LIQUID_USDC_USD },
    tokens,
    // LP in the graduated SOL pools of the canonical tokens. feesEarnedUsd sums
    // to LP_FEES_EARNED_USD (2,530), the figure the Rewards strip prints.
    lpPositions: [
      {
        poolId: "wif-sol",
        ticker: "WIF",
        colorRgb: "236,153,187",
        valueUsd: 18_420,
        sharePct: 0.06,
        feesEarnedUsd: 1_284,
        aprPct: 22.4,
      },
      {
        poolId: "bonk-sol",
        ticker: "BONK",
        colorRgb: "247,147,26",
        valueUsd: 9_650,
        sharePct: 0.03,
        feesEarnedUsd: 712,
        aprPct: 17.8,
      },
      {
        poolId: "goat-sol",
        ticker: "GOAT",
        colorRgb: "166,124,82",
        valueUsd: 5_120,
        sharePct: 0.11,
        feesEarnedUsd: 386,
        aprPct: 26.1,
      },
      {
        poolId: "fwog-sol",
        ticker: "FWOG",
        colorRgb: "104,190,116",
        valueUsd: 2_340,
        sharePct: 0.42,
        feesEarnedUsd: 148,
        aprPct: 14.2,
      },
    ],
    collectibles: [
      { id: "c-gold-142", tier: "gold", serial: 142 },
      { id: "c-blue-317", tier: "blue", serial: 317 },
      { id: "c-blue-233", tier: "blue", serial: 233 },
      { id: "c-blue-604", tier: "blue", serial: 604 },
      { id: "c-green-488", tier: "green", serial: 488 },
      { id: "c-green-501", tier: "green", serial: 501 },
      { id: "c-green-722", tier: "green", serial: 722 },
      { id: "c-green-819", tier: "green", serial: 819 },
      { id: "c-green-1044", tier: "green", serial: 1044 },
    ],
    collectiblesFloorSol: 38.5,
    // 1 gold @ 38.5◎ + 3 blue @ 7.6◎ + 5 green @ 2.1◎ = 71.8◎ × $152.
    collectiblesValueUsd: round2(71.8 * DEMO_SOL_USD),
    activity: [
      {
        id: "a1",
        kind: "buy",
        title: "Bought $GOAT",
        subtitle: "Swap · 12.0 ◎ → 2.5K",
        amountLabel: "+2.5K GOAT",
        valueUsd: 1_824,
        at: "8m",
      },
      {
        id: "a2",
        kind: "super_chat",
        title: "Super Chat from @kirawave",
        subtitle: "Live room · $GOAT holders AMA",
        amountLabel: "+$180",
        valueUsd: 180,
        at: "41m",
      },
      {
        id: "a3",
        kind: "vault_scan",
        title: "Vault scan · Gold",
        subtitle: "Won a Gold Diamond #0142",
        amountLabel: "-500 ◈",
        valueUsd: null,
        at: "2h",
      },
      {
        id: "a4",
        kind: "add_liquidity",
        title: "Added liquidity",
        subtitle: "WIF / SOL pool",
        amountLabel: "+$1,200",
        valueUsd: 1_200,
        at: "5h",
      },
      {
        id: "a5",
        kind: "creator_fee",
        title: "Creator fees settled",
        subtitle: "$MICHI · 0.35% of pool volume",
        amountLabel: "+$284",
        valueUsd: 284,
        at: "9h",
      },
      {
        id: "a6",
        kind: "sell",
        title: "Sold $MICHI",
        subtitle: "Swap · 4.0K → 1.24 ◎",
        amountLabel: "-4.0K MICHI",
        valueUsd: 189,
        at: "14h",
      },
      {
        id: "a7",
        kind: "subscription",
        title: "New subscriber",
        subtitle: "@tobimakes · $5/mo creator sub",
        amountLabel: "+$4.65",
        valueUsd: 4.65,
        at: "1d",
      },
      {
        id: "a8",
        kind: "diamond_buy",
        title: "Bought a Blue Diamond",
        subtitle: "Market · #0604 from @junodelta",
        amountLabel: "-7.6 ◎",
        valueUsd: 1_155,
        at: "1d",
      },
      {
        id: "a9",
        kind: "buy",
        title: "Bought $FWOG",
        subtitle: "Swap · 8.0 ◎ → 14.6K",
        amountLabel: "+14.6K FWOG",
        valueUsd: 1_216,
        at: "2d",
      },
      {
        id: "a10",
        kind: "referral_claim",
        title: "Referral payout claimed",
        subtitle: "11 active plans · settled in USDC",
        amountLabel: `+$${REF_MONTHLY_USD.toFixed(2)}`,
        valueUsd: REF_MONTHLY_USD,
        at: "3d",
      },
      {
        id: "a11",
        kind: "remove_liquidity",
        title: "Removed liquidity",
        subtitle: "MOODENG / SOL pool",
        amountLabel: "-$420",
        valueUsd: 420,
        at: "4d",
      },
      {
        id: "a12",
        kind: "diamond_sell",
        title: "Sold a Green Diamond",
        subtitle: "Market · #0488 to @ronanmint",
        amountLabel: "+2.1 ◎",
        valueUsd: 319,
        at: "6d",
      },
    ],
    pnl: canonicalPnl(tokens),
    rewards: canonicalRewards(),
    // Weighted 24h move of the whole book: the token leg carries it (the liquid,
    // LP and diamond legs are flat over a day), so ≈ Σ(value × pct) ÷ net worth.
    change24hPct: 9.7,
    demo: true,
  };
}

/** The EMPTY view model — what /portfolio starts from with the viewer's demo
 *  switch off, until the real read layers replace it. */
function emptyPortfolio(): PortfolioData {
  return {
    // The server shell overrides this with the viewer's real balance.
    greenDiamonds: 0,
    // Nothing is sample-valued with the switch off, so there is no reference
    // price to carry; live figures use the oracle.
    solUsd: 0,
    liquid: { solAmount: 0, usdcUsd: 0 },
    tokens: [],
    lpPositions: [],
    collectibles: [],
    collectiblesFloorSol: 0,
    collectiblesValueUsd: 0,
    activity: [],
    change24hPct: 0,
    demo: false,
  };
}

export function getPortfolioDemo(demo: boolean): PortfolioData {
  return demo ? canonicalDemo() : emptyPortfolio();
}
