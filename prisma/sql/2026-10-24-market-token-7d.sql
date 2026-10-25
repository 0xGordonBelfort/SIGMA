-- 2026-10-24-market-token-7d.sql — the 7-day price change on the DEX board
-- (founder 2026-10-24: "Replace the 5m, 1h, 6h, 24h metric columns with 1h,
-- 24h, 7d … get the 7d data from CoinGecko or Birdeye if DexScreener won't
-- give it").
-- NOT YET APPLIED — flagged to the founder with the report.
--
-- WHAT IT IS FOR: DexScreener's priceChange stops at h24, so the 7d figure
-- comes from CoinGecko (src/lib/marketTokens/coingecko7d.ts), mapped by
-- exact contract address and refreshed by the market-token sync every 20
-- minutes. Four nullable columns on MarketToken:
--   change7dPct         the 7d % (NULL = no reading)
--   change7dAt          when WE fetched it (the read route expires >24h)
--   coingeckoId         the cached contract → CoinGecko id mapping
--   coingeckoCheckedAt  when that mapping was last checked
--
-- schema.prisma declares these columns (the commit "DEX: 7d from
-- CoinGecko"). Until this file is applied:
--   • GET /api/market-tokens falls back to an explicit select without them
--     (src/lib/marketTokens/legacyColumns.ts) — the board keeps loading,
--     the 7d column reads "—", and the response carries
--     degraded: "SEVEN_DAY_COLUMNS_MISSING";
--   • the sync's 7d step finds the columns missing and skips (logged); the
--     rest of the sync is untouched (its upserts never return these
--     columns);
--   • every other MarketToken read selects explicit columns and is
--     unaffected.
-- No other model or route reads these columns.
--
--   npx prisma db execute --file ./prisma/sql/2026-10-24-market-token-7d.sql --schema ./prisma/schema.prisma
--
-- ADDITIVE ONLY: four NULLABLE columns on an existing table, no default (a
-- metadata-only change in Postgres — no table rewrite), no index, no ALTER
-- of an existing column, no DROP/TRUNCATE/DELETE/UPDATE. Every existing row
-- reads NULL until the next 7d refresh. Idempotent: IF NOT EXISTS. Types
-- follow Prisma's generator (Decimal(10,4) like change24hPct; TIMESTAMP(3)).

ALTER TABLE "MarketToken" ADD COLUMN IF NOT EXISTS "change7dPct"        DECIMAL(10,4);
ALTER TABLE "MarketToken" ADD COLUMN IF NOT EXISTS "change7dAt"         TIMESTAMP(3);
ALTER TABLE "MarketToken" ADD COLUMN IF NOT EXISTS "coingeckoId"        TEXT;
ALTER TABLE "MarketToken" ADD COLUMN IF NOT EXISTS "coingeckoCheckedAt" TIMESTAMP(3);
