-- MarketToken — real multi-chain market data from DexScreener.
-- Founder 2026-08-27. Apply with `prisma db execute` (NEVER migrate
-- deploy/dev against this project).
--
-- 100% ADDITIVE. One new table and its indexes. No existing table,
-- column, constraint, enum or row is dropped, renamed, retyped or
-- touched — TokenLaunch in particular is not referenced at all.

CREATE TABLE IF NOT EXISTS "MarketToken" (
  "id"           TEXT NOT NULL,
  "chain"        TEXT NOT NULL,
  "tokenAddress" TEXT NOT NULL,
  "symbol"       TEXT NOT NULL,
  "name"         TEXT NOT NULL,
  "imageUrl"     TEXT,
  "pairAddress"  TEXT NOT NULL,
  "dexId"        TEXT,
  "dexUrl"       TEXT,
  "priceUsd"     DECIMAL(20,12),
  "marketCapUsd" DECIMAL(20,6),
  "fdvUsd"       DECIMAL(20,6),
  "volume24hUsd" DECIMAL(20,6),
  "liquidityUsd" DECIMAL(20,6),
  "change24hPct" DECIMAL(10,4),
  "lastSyncedAt" TIMESTAMP(3) NOT NULL,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"    TIMESTAMP(3) NOT NULL,
  CONSTRAINT "MarketToken_pkey" PRIMARY KEY ("id")
);

-- A token is one asset per chain, however many pools it trades in.
CREATE UNIQUE INDEX IF NOT EXISTS "MarketToken_chain_tokenAddress_key"
  ON "MarketToken" ("chain", "tokenAddress");

-- The two orderings the board reads.
CREATE INDEX IF NOT EXISTS "MarketToken_volume24hUsd_idx"
  ON "MarketToken" ("volume24hUsd" DESC);
CREATE INDEX IF NOT EXISTS "MarketToken_marketCapUsd_idx"
  ON "MarketToken" ("marketCapUsd" DESC);
-- Staleness reads + the sweep's prune scan.
CREATE INDEX IF NOT EXISTS "MarketToken_lastSyncedAt_idx"
  ON "MarketToken" ("lastSyncedAt");
