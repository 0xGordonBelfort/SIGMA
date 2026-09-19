-- 2026-08-30-mint-price-usd.sql — chain-agnostic mint price.
--
--   npx prisma db execute --file ./prisma/sql/2026-08-30-mint-price-usd.sql --schema ./prisma/schema.prisma
--   npx prisma generate
--
-- Additive, idempotent, nothing rewritten. Existing rows keep NULL and stay on
-- the legacy lamports path.
--
-- WHY: Collection.mintPrice is denominated by `currency` (SOL -> lamports,
-- DIAMONDS -> whole diamonds). That stopped being coherent when a collection
-- gained a `chain`: lamports are meaningless on Ethereum or Robinhood, and a
-- USD-denominated product should not force every reader to know the chain
-- before it can say what a drop costs. micro-USD (1e6) matches the ledger.
ALTER TABLE "Collection" ADD COLUMN IF NOT EXISTS "mintPriceMicroUsd" BIGINT;

-- A price is never negative. Null stays legal: it means "use the legacy path".
ALTER TABLE "Collection" DROP CONSTRAINT IF EXISTS "Collection_mint_price_usd_unsigned_ck";
ALTER TABLE "Collection" ADD CONSTRAINT "Collection_mint_price_usd_unsigned_ck"
  CHECK ("mintPriceMicroUsd" IS NULL OR "mintPriceMicroUsd" >= 0);
