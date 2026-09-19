-- 2026-09-07-launch-pool-address.sql — where a graduated market's AMM lives.
--
--   npx prisma db execute --file ./prisma/sql/2026-09-07-launch-pool-address.sql --schema ./prisma/schema.prisma
--
-- ADDITIVE AND IDEMPOTENT. Nothing dropped, nothing rewritten, no row deleted.
-- NULL means "not migrated yet", which is every existing row and is correct.
--
-- WHY IT IS NEEDED
--   After graduation the bonding curve's virtual reserves are FROZEN — buy/sell
--   revert NotActive and graduate() never touches them again. An indexer that
--   keeps pricing off those reserves reports the graduation-day price forever
--   while the pool trades away from it. Pricing a graduated market requires
--   reading its pool, and reading its pool requires knowing where it is.
ALTER TABLE "TokenLaunch"
  ADD COLUMN IF NOT EXISTS "poolAddress" TEXT;

-- A pool address only makes sense on an EVM row; the Solana side derives its
-- pool as a PDA and needs no column.
ALTER TABLE "TokenLaunch" DROP CONSTRAINT IF EXISTS "TokenLaunch_pool_chain_ck";
ALTER TABLE "TokenLaunch" ADD CONSTRAINT "TokenLaunch_pool_chain_ck"
  CHECK ("poolAddress" IS NULL OR "chain" = 'robinhood');
