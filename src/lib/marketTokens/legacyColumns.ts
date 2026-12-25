// MarketToken's columns from BEFORE prisma/sql/2026-10-23-market-token-windows.sql
// (founder 2026-10-24: "Real market data from Solana and the other chains
// should always load regardless of the demo switch").
//
// schema.prisma declares the eight window / quote columns, so a default
// select against a database that has not run that file fails with P2022 and
// the whole DEX board went blank. The read and the sync fall back to these
// columns instead — the board keeps its real prices, the windows print an em
// dash — and log loudly so the missing file stays visible. Once the SQL is
// applied the fallback never triggers again.
import { Prisma } from "@prisma/client";

export const MARKET_TOKEN_LEGACY_SELECT = {
  chain: true,
  tokenAddress: true,
  symbol: true,
  name: true,
  imageUrl: true,
  pairAddress: true,
  dexId: true,
  dexUrl: true,
  priceUsd: true,
  marketCapUsd: true,
  fdvUsd: true,
  volume24hUsd: true,
  liquidityUsd: true,
  change24hPct: true,
  change5mPct: true,
  change1hPct: true,
  change6hPct: true,
  txns24h: true,
  pairCreatedAt: true,
  lastSyncedAt: true,
} satisfies Prisma.MarketTokenSelect;

/** Tier 2 of the read: the legacy columns plus the 2026-10-23 windows — for
 *  a database that has the windows but not the 2026-10-24 7d columns. */
export const MARKET_TOKEN_WINDOWS_SELECT = {
  ...MARKET_TOKEN_LEGACY_SELECT,
  volume5mUsd: true,
  volume1hUsd: true,
  volume6hUsd: true,
  txns5m: true,
  txns1h: true,
  txns6h: true,
  quoteSymbol: true,
  quoteAddress: true,
} satisfies Prisma.MarketTokenSelect;

/** Tier 3: the legacy columns plus the 7d columns — 7d applied, the
 *  2026-10-23 windows not. */
export const MARKET_TOKEN_LEGACY_7D_SELECT = {
  ...MARKET_TOKEN_LEGACY_SELECT,
  change7dPct: true,
  change7dAt: true,
  coingeckoId: true,
} satisfies Prisma.MarketTokenSelect;

export const MISSING_7D_HINT =
  "MarketToken 7d columns missing — apply prisma/sql/2026-10-24-market-token-7d.sql";

/** The columns the 2026-10-23 SQL adds — stripped from a write when the
 *  database does not have them yet. */
export const MARKET_TOKEN_WINDOW_FIELDS = [
  "volume5mUsd",
  "volume1hUsd",
  "volume6hUsd",
  "txns5m",
  "txns1h",
  "txns6h",
  "quoteSymbol",
  "quoteAddress",
] as const;

/** A column the client declares is missing from the database. */
export function isMissingColumn(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2022";
}

export const MISSING_WINDOWS_HINT =
  "MarketToken window/quote columns missing — apply prisma/sql/2026-10-23-market-token-windows.sql";
