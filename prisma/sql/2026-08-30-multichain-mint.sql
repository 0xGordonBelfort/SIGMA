-- 2026-08-30-multichain-mint.sql — the unified mint catalog + gas accounting.
--
--   npx prisma db execute --file ./prisma/sql/2026-08-30-multichain-mint.sql --schema ./prisma/schema.prisma
--   npx prisma generate
--
-- Hand-written for the same reason as 2026-08-30-collections.sql: this database
-- carries partial indexes and CHECK constraints that do not exist in
-- schema.prisma, so `prisma db push` reads them as drift and proposes to DROP
-- them. Purely additive — CREATE TYPE / CREATE TABLE / ADD COLUMN / CREATE
-- INDEX only. Nothing is dropped, nothing is backfilled, and every existing
-- Collection row keeps NULL in the three new nullable columns plus the
-- NOT_DEPLOYED default, which is the correct value for them: no collection
-- created before this had a contract.
--
-- Idempotent: safe to re-run.
--
-- NAMES ARE LOAD-BEARING — Prisma addresses these by its own convention
-- (Mint_pkey, Mint_txHash_key, Mint_collectionId_status_idx, …). A name that
-- drifts from what schema.prisma implies makes the next `db push` see the
-- object as missing and try to create a duplicate.

-- ── Enums ────────────────────────────────────────────────────────────────
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'MintChain') THEN
    CREATE TYPE "MintChain" AS ENUM ('ETHEREUM', 'ROBINHOOD', 'SOLANA');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CollectionDeployStatus') THEN
    CREATE TYPE "CollectionDeployStatus" AS ENUM ('NOT_DEPLOYED', 'DEPLOYING', 'DEPLOYED', 'FAILED');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'MintStatus') THEN
    CREATE TYPE "MintStatus" AS ENUM ('PENDING', 'CONFIRMED', 'FAILED');
  END IF;
END $$;

-- ── Collection: chain deployment columns ─────────────────────────────────
ALTER TABLE "Collection" ADD COLUMN IF NOT EXISTS "chain"           "MintChain";
ALTER TABLE "Collection" ADD COLUMN IF NOT EXISTS "contractAddress" TEXT;
ALTER TABLE "Collection" ADD COLUMN IF NOT EXISTS "deployTx"        TEXT;
ALTER TABLE "Collection" ADD COLUMN IF NOT EXISTS "deployStatus"
  "CollectionDeployStatus" NOT NULL DEFAULT 'NOT_DEPLOYED';

CREATE UNIQUE INDEX IF NOT EXISTS "Collection_deployTx_key"
  ON "Collection" ("deployTx");
CREATE INDEX IF NOT EXISTS "Collection_chain_contractAddress_idx"
  ON "Collection" ("chain", "contractAddress");
CREATE INDEX IF NOT EXISTS "Collection_id_status_idx"
  ON "Collection" ("id", "status");

-- ── Mint — the unified catalog ───────────────────────────────────────────
-- priceMicroUsdAtMint / gasMicroUsdAtMint are BIGINT MICRO-USD (1e6), the same
-- unit the ledger uses everywhere else. tokenId is TEXT, not numeric: an ERC-721
-- id is a uint256 and does not fit in int8.
CREATE TABLE IF NOT EXISTS "Mint" (
  "id"                  TEXT NOT NULL,
  "collectionId"        TEXT NOT NULL,
  "chain"               "MintChain" NOT NULL,
  "tokenId"             TEXT,
  "mintAddress"         TEXT,
  "ownerWallet"         TEXT NOT NULL,
  "mintedAt"            TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "priceMicroUsdAtMint" BIGINT NOT NULL,
  "gasMicroUsdAtMint"   BIGINT,
  "status"              "MintStatus" NOT NULL DEFAULT 'PENDING',
  "txHash"              TEXT,
  "createdAt"           TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"           TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Mint_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "Mint_txHash_key"              ON "Mint" ("txHash");
CREATE INDEX IF NOT EXISTS "Mint_collectionId_status_idx"        ON "Mint" ("collectionId", "status");
CREATE INDEX IF NOT EXISTS "Mint_chain_mintAddress_idx"          ON "Mint" ("chain", "mintAddress");
CREATE INDEX IF NOT EXISTS "Mint_ownerWallet_mintedAt_idx"       ON "Mint" ("ownerWallet", "mintedAt");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Mint_collectionId_fkey') THEN
    ALTER TABLE "Mint" ADD CONSTRAINT "Mint_collectionId_fkey"
      FOREIGN KEY ("collectionId") REFERENCES "Collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- Exactly ONE asset reference, and the right one for the chain. Prisma cannot
-- express this. Without it a Solana row can carry an EVM tokenId, and the
-- catalog silently stops being answerable by chain — which is the one thing
-- this table exists to guarantee.
ALTER TABLE "Mint" DROP CONSTRAINT IF EXISTS "Mint_asset_ref_matches_chain_ck";
ALTER TABLE "Mint" ADD CONSTRAINT "Mint_asset_ref_matches_chain_ck"
  CHECK (
    ("chain" = 'SOLANA' AND "mintAddress" IS NOT NULL AND "tokenId" IS NULL)
    OR
    ("chain" IN ('ETHEREUM', 'ROBINHOOD') AND "tokenId" IS NOT NULL AND "mintAddress" IS NULL)
  );

-- A price is never negative; a gas slice is never negative and never exceeds
-- the price it was folded into.
ALTER TABLE "Mint" DROP CONSTRAINT IF EXISTS "Mint_price_sane_ck";
ALTER TABLE "Mint" ADD CONSTRAINT "Mint_price_sane_ck"
  CHECK (
    "priceMicroUsdAtMint" >= 0
    AND ("gasMicroUsdAtMint" IS NULL
         OR ("gasMicroUsdAtMint" >= 0 AND "gasMicroUsdAtMint" <= "priceMicroUsdAtMint"))
  );

-- ── GasLedger — internal only ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "GasLedger" (
  "id"             TEXT NOT NULL,
  "txId"           TEXT NOT NULL,
  "chain"          "MintChain" NOT NULL,
  "nativeGasUsed"  BIGINT NOT NULL,
  "nativeGasPrice" BIGINT NOT NULL,
  "usdValueAtTx"   BIGINT NOT NULL,
  "quotedMicroUsd" BIGINT,
  "marginImpact"   BIGINT NOT NULL,
  "surface"        TEXT,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GasLedger_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "GasLedger_txId_key"            ON "GasLedger" ("txId");
CREATE INDEX IF NOT EXISTS "GasLedger_chain_createdAt_idx"        ON "GasLedger" ("chain", "createdAt");
CREATE INDEX IF NOT EXISTS "GasLedger_surface_createdAt_idx"      ON "GasLedger" ("surface", "createdAt");

-- Raw chain units are unsigned. marginImpact is deliberately EXEMPT — it is
-- signed on purpose, and a negative value (the quote under-covered) is the
-- number this table exists to surface, not an error to reject.
ALTER TABLE "GasLedger" DROP CONSTRAINT IF EXISTS "GasLedger_native_units_unsigned_ck";
ALTER TABLE "GasLedger" ADD CONSTRAINT "GasLedger_native_units_unsigned_ck"
  CHECK ("nativeGasUsed" >= 0 AND "nativeGasPrice" >= 0 AND "usdValueAtTx" >= 0);
