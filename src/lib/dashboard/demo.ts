// Demo fallback for the Creator Dashboard. The launches list CAN be real (the
// server shell queries TokenLaunch where createdById = user.id), but a creator
// with no indexed launches — or a dev DB without rows — falls back to this sample
// so the hub is always demonstrable. Earnings + Big Red pot have no consolidated
// read layer yet, so they are demo here regardless (flagged demo:true).
//
// Deterministic, no randomness — SSR and hydration agree. Mirrors lib/portfolio/demo.
import type { DashboardData } from "./types";

export const DEMO_SOL_USD = 152;

export function getDashboardDemo(): DashboardData {
  return {
    demo: true,
    launches: [
      {
        mint: "Wojak1111111111111111111111111111111111111",
        ticker: "WOJAK",
        name: "Wojak",
        colorRgb: "59,109,17",
        phase: "graduated",
        kind: "FAIR_LAUNCH",
        priceUsd: 0.00792,
        marketCapUsd: 1_240_000,
        volume24hUsd: 84_200,
        change24hPct: 12.4,
        holderCount: 1240,
        graduationPct: null,
        raisedSol: 85,
        graduationSol: 85,
        features: {
          degenMode: false,
          whitelist: false,
          goldenHour: true,
          cashback: false,
          tokenizedAgent: true,
          bigRed: true,
        },
        bigRed: {
          enabled: true,
          buybackPct: 60,
          mode: "TARGET_MCAP",
          targetMcapUsd: 1_000_000,
          potSol: 1.24,
        },
        pool: { tvlUsd: 312_000, feeTier: "STANDARD", myLpUsd: 6240 },
      },
      {
        mint: "Sigma22222222222222222222222222222222222222",
        ticker: "SIGMA",
        name: "Sigma",
        colorRgb: "24,95,165",
        phase: "live",
        kind: "PUMP_MAX",
        priceUsd: 0.01523,
        marketCapUsd: 610_000,
        volume24hUsd: 42_300,
        change24hPct: 5.2,
        holderCount: 820,
        graduationPct: 64,
        raisedSol: 54.4,
        graduationSol: 85,
        features: {
          degenMode: true,
          whitelist: false,
          goldenHour: false,
          cashback: true,
          tokenizedAgent: false,
          bigRed: false,
        },
        bigRed: {
          enabled: false,
          buybackPct: 50,
          mode: "MANUAL",
          targetMcapUsd: null,
          potSol: 0,
        },
        pool: null,
      },
      {
        mint: "Pump3333333333333333333333333333333333333",
        ticker: "PUMP",
        name: "Pump",
        colorRgb: "153,53,86",
        phase: "presale",
        kind: "PUMP_MAX",
        priceUsd: null,
        marketCapUsd: 0,
        volume24hUsd: 0,
        change24hPct: 0,
        holderCount: 310,
        graduationPct: 14,
        raisedSol: 11.9,
        graduationSol: 85,
        features: {
          degenMode: false,
          whitelist: true,
          goldenHour: false,
          cashback: false,
          tokenizedAgent: false,
          bigRed: false,
        },
        bigRed: {
          enabled: false,
          buybackPct: 50,
          mode: "MANUAL",
          targetMcapUsd: null,
          potSol: 0,
        },
        pool: null,
      },
    ],
    earnings: {
      superChatsUsd: 1280,
      predictionFeesUsd: 410,
      dexFeesUsdEst: 152,
      total: 1842,
    },
  };
}
