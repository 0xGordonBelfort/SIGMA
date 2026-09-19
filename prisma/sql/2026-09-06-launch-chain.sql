-- 2026-09-06-launch-chain.sql — which chain a launch's contract lives on.
--
--   npx prisma db execute --file ./prisma/sql/2026-09-06-launch-chain.sql --schema ./prisma/schema.prisma
--
-- ADDITIVE AND IDEMPOTENT. Nothing is dropped, nothing is rewritten, no row is
-- deleted. Every existing row keeps its meaning: TokenLaunch has only ever held
-- Solana mints, so the DEFAULT backfills them correctly and the NOT NULL is safe
-- to add in the same statement.
--
-- WHY A COLUMN AND NOT AN INFERENCE
--   serialize.ts:139 hardcodes chain:"solana" on every row with the comment
--   "Every TokenLaunch is a Solana mint (Sigma's programs live there) — a fact,
--   not a default." That stops being a fact the moment a Robinhood launch is
--   created, and there is nothing else on the row to infer it from: an EVM
--   launch has a contract address, not a base58 mint ending in "sigma". Fees,
--   indexing and graduation all branch on this, so it has to be stored.
--
-- WHY TEXT AND NOT AN ENUM
--   A Postgres enum needs ALTER TYPE ... ADD VALUE to grow, which is a
--   migration every time a chain is added and cannot run inside a transaction
--   on older servers. The CHECK below gives the same safety and is editable in
--   place. Values match SigmaChain slugs (src/lib/wallets/chains.ts) exactly.
ALTER TABLE "TokenLaunch"
  ADD COLUMN IF NOT EXISTS "chain" TEXT NOT NULL DEFAULT 'solana';

ALTER TABLE "TokenLaunch" DROP CONSTRAINT IF EXISTS "TokenLaunch_chain_ck";
ALTER TABLE "TokenLaunch" ADD CONSTRAINT "TokenLaunch_chain_ck"
  CHECK ("chain" IN ('solana', 'robinhood'));

-- The EVM contract address for a Robinhood launch. NULL on Solana, where the
-- mint pubkey already identifies the market.
ALTER TABLE "TokenLaunch"
  ADD COLUMN IF NOT EXISTS "contractAddress" TEXT;

-- A Solana launch must NOT carry an EVM contract address, and a Robinhood one
-- must. Enforced here rather than only in the route, because a half-written row
-- is what makes an indexer read the wrong chain.
ALTER TABLE "TokenLaunch" DROP CONSTRAINT IF EXISTS "TokenLaunch_contract_chain_ck";
ALTER TABLE "TokenLaunch" ADD CONSTRAINT "TokenLaunch_contract_chain_ck"
  CHECK (
    ("chain" = 'solana'    AND "contractAddress" IS NULL)
    OR ("chain" = 'robinhood' AND "contractAddress" IS NOT NULL)
  );

CREATE INDEX IF NOT EXISTS "TokenLaunch_chain_status_idx"
  ON "TokenLaunch" ("chain", "status");
