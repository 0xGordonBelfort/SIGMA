-- MarketToken: the shorter performance windows, tx count and pair age.
-- Founder 2026-08-28. Apply with `prisma db execute` (NEVER migrate
-- deploy/dev against this project).
--
-- 100% ADDITIVE, and every column is NULLABLE so every existing row stays
-- valid with no backfill. Nothing is dropped, renamed or retyped, and no
-- table other than MarketToken is referenced.

ALTER TABLE "MarketToken" ADD COLUMN IF NOT EXISTS "change5mPct"  DECIMAL(10,4);
ALTER TABLE "MarketToken" ADD COLUMN IF NOT EXISTS "change1hPct"  DECIMAL(10,4);
ALTER TABLE "MarketToken" ADD COLUMN IF NOT EXISTS "change6hPct"  DECIMAL(10,4);
ALTER TABLE "MarketToken" ADD COLUMN IF NOT EXISTS "txns24h"      INTEGER;
ALTER TABLE "MarketToken" ADD COLUMN IF NOT EXISTS "pairCreatedAt" TIMESTAMP(3);
