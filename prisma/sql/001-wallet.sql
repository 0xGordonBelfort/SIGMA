-- 001-wallet.sql — constraints the Prisma schema cannot express.
--
-- RUN ORDER
--   1. npx prisma db push          (creates the Wallet table + enums)
--   2. this file, via db execute   (adds the partial index + CHECK)
--   3. 002-wallet-backfill.sql     (populates from the legacy columns)
--
-- This repo has NO _prisma_migrations table, so `prisma migrate dev` and
-- `migrate deploy` are unsafe here — permanently. Everything ships as
-- `prisma db push` plus hand-written `db execute` SQL.
--
--   npx prisma db execute --file ./prisma/sql/001-wallet.sql --schema ./prisma/schema.prisma
--
-- Idempotent: safe to re-run.

-- ── One primary wallet per user per chain ────────────────────────────────
-- Prisma cannot express a PARTIAL unique index. The naive
-- @@unique([userId, caip2, isPrimary]) would express the exact INVERSE of the
-- requirement: it permits many rows with isPrimary = true only if they differ
-- elsewhere, while capping the user at ONE row with isPrimary = false per
-- chain. This is the correct form — the constraint applies only to true rows.
--
-- The NAME is load-bearing: src/app/api/wallets/link/route.ts matches on it to
-- distinguish a benign primary-slot race from a real conflict. Renaming this
-- without updating that route turns a handled race into a user-visible 500.
CREATE UNIQUE INDEX IF NOT EXISTS "Wallet_one_primary_per_user_chain"
  ON "Wallet" ("userId", "caip2")
  WHERE "isPrimary";

-- ── EVM addresses must be stored lowercase ───────────────────────────────
-- The unique index on (caip2, address) is case-SENSITIVE. Without this check a
-- checksummed 0xAbC… and a lowercase 0xabc… are two different rows for the
-- same wallet, and the uniqueness guarantee silently evaporates. Enforced in
-- the database so a script or a psql session cannot bypass the API's
-- canonicalAddress() call.
--
-- Solana addresses are base58 and case-SIGNIFICANT — they are deliberately
-- exempt.
ALTER TABLE "Wallet" DROP CONSTRAINT IF EXISTS "Wallet_evm_lowercase_ck";
ALTER TABLE "Wallet" ADD CONSTRAINT "Wallet_evm_lowercase_ck"
  CHECK ("chainType" <> 'EVM' OR "address" = lower("address"));

-- ── A smart account must point at an owner, and nothing else may ─────────
ALTER TABLE "Wallet" DROP CONSTRAINT IF EXISTS "Wallet_smart_account_owner_ck";
ALTER TABLE "Wallet" ADD CONSTRAINT "Wallet_smart_account_owner_ck"
  CHECK (
    ("provider" = 'SMART_ACCOUNT' AND "ownerWalletId" IS NOT NULL)
    OR ("provider" <> 'SMART_ACCOUNT' AND "ownerWalletId" IS NULL)
  );
