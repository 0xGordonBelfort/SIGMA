-- 2026-10-23-market-token-windows.sql — per-window tape and the pool's
-- quote asset on MarketToken (founder 2026-10-23, beta items 16 and 18).
-- NOT YET APPLIED — flagged to the founder with the beta-pass report.
--
-- WHAT IT IS FOR: the DEX screener's timeframe selector becomes 5m · 1h ·
-- 6h · 24h with REAL figures (DexScreener reports volume.{m5,h1,h6,h24}
-- and txns.{m5,h1,h6,h24}; the board stored only the 24h pair and scaled
-- the rest by a made-up ratio behind the demo switch). And the row's
-- corner overlay becomes the liquidity-pool pair, which needs the pair's
-- quote token (quoteToken.symbol / address), dropped by the normalizer
-- until now.
--
-- schema.prisma declares these columns (the beta pass commit "DEX data:
-- per-window volume and txns, the pool's quote asset"). Until this file is
-- applied, every MarketToken read that selects them fails with P2022 —
-- GET /api/market-tokens answers { tokens: [], error: "READ_FAILED" } (an
-- empty DEX screener), every upsert of the sync sweep errors (upserted 0,
-- prune skipped), and the external-community create route's token lookup
-- fails. Apply this BEFORE deploying that commit.
--
--   npx prisma db execute --file ./prisma/sql/2026-10-23-market-token-windows.sql --schema ./prisma/schema.prisma
--
-- ADDITIVE ONLY: eight NULLABLE columns on an existing table, no default (a
-- metadata-only change in Postgres — no table rewrite), no ALTER of an
-- existing column, no DROP/TRUNCATE/DELETE/UPDATE, no index. Every existing
-- row reads NULL for every new column until the next sync fills it (the
-- screener prints an em dash for an unreported window, never a 0).
-- Idempotent: IF NOT EXISTS.

ALTER TABLE "MarketToken"
  ADD COLUMN IF NOT EXISTS "volume5mUsd"  DECIMAL(20,6),
  ADD COLUMN IF NOT EXISTS "volume1hUsd"  DECIMAL(20,6),
  ADD COLUMN IF NOT EXISTS "volume6hUsd"  DECIMAL(20,6),
  ADD COLUMN IF NOT EXISTS "txns5m"       INTEGER,
  ADD COLUMN IF NOT EXISTS "txns1h"       INTEGER,
  ADD COLUMN IF NOT EXISTS "txns6h"       INTEGER,
  ADD COLUMN IF NOT EXISTS "quoteSymbol"  TEXT,
  ADD COLUMN IF NOT EXISTS "quoteAddress" TEXT;
