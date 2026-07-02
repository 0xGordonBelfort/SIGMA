// Demo fallback for the Portfolio page. The wallet balances and Green Diamond
// balance are wired to real data in the server shell; the holdings / LP / activity
// sections don't have a consolidated read layer yet (no "all my SPL holdings"
// enumerator, no LP-position scanner, no unified activity API — see the audit),
// so until those land the page renders this sample, flagged `demo: true`.
//
// Mirrors lib/diamonds/demo.ts: a single deterministic builder, no randomness, so
// SSR and hydration agree. Swap getPortfolioDemo() for a real assembler later and
// the view doesn't change.
import type { PortfolioData } from "./types";

/** Reference SOL price for valuing the SOL leg of demo figures. */
export const DEMO_SOL_USD = 152;

export function getPortfolioDemo(): PortfolioData {
  return {
    greenDiamonds: 12480,
    solUsd: DEMO_SOL_USD,
    liquid: { solAmount: 42.18, usdcUsd: 5129 },
    tokens: [
      {
        mint: "Wojak1111111111111111111111111111111111111",
        ticker: "WOJAK",
        name: "Wojak",
        logoUrl: null,
        colorRgb: "59,109,17",
        balanceLabel: "1.24M tokens",
        phase: "graduated",
        priceUsd: 0.00792,
        valueUsd: 9820,
        change24hPct: 12.4,
      },
      {
        mint: "Sigma22222222222222222222222222222222222222",
        ticker: "SIGMA",
        name: "Sigma",
        logoUrl: null,
        colorRgb: "24,95,165",
        balanceLabel: "480K tokens",
        phase: "live",
        priceUsd: 0.01523,
        valueUsd: 7310,
        change24hPct: 5.2,
      },
      {
        mint: "Pump3333333333333333333333333333333333333",
        ticker: "PUMP",
        name: "Pump",
        logoUrl: null,
        colorRgb: "153,53,86",
        balanceLabel: "contributed 2.0 ◎",
        phase: "presale",
        priceUsd: 0.00254,
        valueUsd: 5050,
        change24hPct: -2.1,
      },
      {
        mint: "Chad4444444444444444444444444444444444444",
        ticker: "CHAD",
        name: "Chad",
        logoUrl: null,
        colorRgb: "186,117,23",
        balanceLabel: "92K tokens",
        phase: "graduated",
        priceUsd: 0.0186,
        valueUsd: 1710,
        change24hPct: 28.9,
      },
      {
        mint: "Degen555555555555555555555555555555555555",
        ticker: "DEGEN",
        name: "Degen",
        logoUrl: null,
        colorRgb: "83,74,183",
        balanceLabel: "210K tokens",
        phase: "live",
        priceUsd: 0.00405,
        valueUsd: 850,
        change24hPct: -8.3,
      },
    ],
    lpPositions: [
      {
        poolId: "wojak-sol",
        ticker: "WOJAK",
        colorRgb: "59,109,17",
        valueUsd: 6240,
        sharePct: 0.42,
        feesEarnedUsd: 182,
        aprPct: 18.6,
      },
      {
        poolId: "sigma-sol",
        ticker: "SIGMA",
        colorRgb: "24,95,165",
        valueUsd: 1820,
        sharePct: 0.12,
        feesEarnedUsd: 54,
        aprPct: 11.2,
      },
      {
        poolId: "chad-sol",
        ticker: "CHAD",
        colorRgb: "186,117,23",
        valueUsd: 630,
        sharePct: 0.05,
        feesEarnedUsd: 12,
        aprPct: 9.4,
      },
    ],
    collectibles: [
      { id: "c-gold-142", tier: "gold", serial: 142 },
      { id: "c-blue-317", tier: "blue", serial: 317 },
      { id: "c-green-488", tier: "green", serial: 488 },
      { id: "c-green-501", tier: "green", serial: 501 },
      { id: "c-blue-233", tier: "blue", serial: 233 },
    ],
    collectiblesFloorSol: 38.5,
    collectiblesValueUsd: 5799,
    activity: [
      {
        id: "a1",
        kind: "buy",
        title: "Bought $WOJAK",
        subtitle: "Swap · 1.5 ◎ → 190K",
        amountLabel: "+190K WOJAK",
        valueUsd: 228,
        at: "2m",
      },
      {
        id: "a2",
        kind: "vault_scan",
        title: "Vault scan · Gold",
        subtitle: "Won a Gold Diamond #0142",
        amountLabel: "-500 ◈",
        valueUsd: null,
        at: "1h",
      },
      {
        id: "a3",
        kind: "add_liquidity",
        title: "Added liquidity",
        subtitle: "WOJAK / SOL pool",
        amountLabel: "+$1,200",
        valueUsd: 1200,
        at: "3h",
      },
      {
        id: "a4",
        kind: "sell",
        title: "Sold $PUMP",
        subtitle: "Swap · 80K → 0.9 ◎",
        amountLabel: "-80K PUMP",
        valueUsd: 137,
        at: "5h",
      },
      {
        id: "a5",
        kind: "diamond_buy",
        title: "Bought a Blue Diamond",
        subtitle: "Market · #0317 from @nova",
        amountLabel: "-7.6 ◎",
        valueUsd: 1155,
        at: "1d",
      },
      {
        id: "a6",
        kind: "remove_liquidity",
        title: "Removed liquidity",
        subtitle: "SIGMA / SOL pool",
        amountLabel: "-$420",
        valueUsd: 420,
        at: "2d",
      },
    ],
    change24hPct: 6.4,
    demo: true,
  };
}
