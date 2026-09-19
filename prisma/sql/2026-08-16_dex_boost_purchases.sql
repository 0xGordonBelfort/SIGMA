-- DEX Boosts: persist paid boost purchases instead of a localStorage counter.
--
-- ⚠️ APPLY WITH `prisma db execute`, NEVER `migrate deploy` / `migrate dev`.
-- This database has no `_prisma_migrations` table, so the migrate commands
-- would try to baseline it and are unsafe here permanently.
--
-- Additive only: one new table. Nothing is dropped, rewritten or backfilled,
-- and every statement is idempotent, so re-running this file is a no-op.

CREATE TABLE IF NOT EXISTS "DexBoostPurchase" (
    "id"          TEXT NOT NULL,
    "ticker"      TEXT NOT NULL,
    "userId"      TEXT NOT NULL,
    "quantity"    INTEGER NOT NULL,
    -- lamports: BIGINT, not INTEGER. A purchase over ~2.1 SOL overflows int4.
    "lamports"    BIGINT NOT NULL,
    "payerWallet" TEXT NOT NULL,
    "txSignature" TEXT NOT NULL,
    "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DexBoostPurchase_pkey" PRIMARY KEY ("id")
);

-- THE REPLAY GUARD. One on-chain payment redeems for boosts exactly once;
-- concurrent POSTs carrying the same signature are resolved by the database,
-- not by an application-level check that could interleave.
CREATE UNIQUE INDEX IF NOT EXISTS "DexBoostPurchase_txSignature_key"
    ON "DexBoostPurchase" ("txSignature");

CREATE INDEX IF NOT EXISTS "DexBoostPurchase_ticker_idx"
    ON "DexBoostPurchase" ("ticker");
CREATE INDEX IF NOT EXISTS "DexBoostPurchase_userId_idx"
    ON "DexBoostPurchase" ("userId");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'DexBoostPurchase_userId_fkey'
    ) THEN
        ALTER TABLE "DexBoostPurchase"
            ADD CONSTRAINT "DexBoostPurchase_userId_fkey"
            FOREIGN KEY ("userId") REFERENCES "User"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END
$$;
