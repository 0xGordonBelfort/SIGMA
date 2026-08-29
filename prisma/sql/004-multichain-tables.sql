-- 004-multichain-tables.sql
-- Additive schema for the multi-chain work. HAND-EXTRACTED, NOT db push.
--
-- ══════════════════════════════════════════════════════════════════════════
--  WHY THIS FILE EXISTS INSTEAD OF `prisma db push`
-- ══════════════════════════════════════════════════════════════════════════
-- `prisma migrate diff` against production produced 305 lines, and only some
-- of it was this feature. It also contained:
--
--   1. DESTRUCTIVE drift on PredictionMarket — production HAS five columns
--      that this branch's schema.prisma does not:
--        challengeEndsAt, disputerAddress, proposedAt, proposedSide,
--        proposerAddress
--      plus an index and a PredictionStatus enum rewrite. Those are the
--      optimistic-oracle resolution fields. Prisma reads their absence from
--      this branch as "delete them", so `db push` would DROP live prediction
--      market state. Production's schema is AHEAD of this branch; that drift
--      must be reconciled separately and is NOT this feature's to fix.
--
--   2. Another branch's unapplied work — TesterWhitelist, TesterFunding,
--      TesterReport and their enums. Real, but not ours to ship.
--
-- This file is ONLY the multi-chain objects. It contains no DROP, no
-- TRUNCATE, no DELETE, and no ALTER to any pre-existing table. `User` appears
-- solely as a foreign-key TARGET — its own definition is untouched.
--
-- ── RUN ORDER ──
--   1. THIS FILE                     creates enums, tables, indexes, FKs
--   2. 001-wallet.sql                partial unique index + CHECKs
--   3. 002-wallet-backfill.sql       backfill from the legacy User columns
--   4. 003-ledger.sql                triggers, CHECKs, operator views
--
--   npx prisma db execute --file ./prisma/sql/004-multichain-tables.sql \
--     --schema ./prisma/schema.prisma
--
-- Idempotent: every statement is guarded, so a re-run is a no-op. Wrapped in a
-- single transaction — a failure anywhere leaves the database untouched.
--
-- ⚠︎ Run against a BRANCH/STAGING database first. Nothing about this feature
-- needs production to prove it out.
--
-- ── EXTRACTION NOTE ──
-- An earlier cut of this file was INCOMPLETE. The extractor matched index
-- names with [A-Za-z_]* — no digits — so every index whose name contains
-- "caip2" was silently dropped: Wallet_caip2_address_key,
-- LedgerAccount_ownerType_ownerId_kind_currency_caip2_key and
-- Wallet_userId_caip2_idx. The two unique ones are the uniqueness guarantees
-- the whole wallet and ledger design rests on, and their absence would NOT
-- have errored — 001 and 003 would still have applied cleanly while the
-- constraint quietly did not exist. Verified present below.

BEGIN;


DO $$ BEGIN
  CREATE TYPE "WalletChainType" AS ENUM ('SOLANA', 'EVM');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "WalletProvider" AS ENUM ('PRIVY_EMBEDDED', 'EXTERNAL', 'SMART_ACCOUNT');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "LedgerOwnerType" AS ENUM ('USER', 'PLATFORM', 'EXTERNAL');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "LedgerAccountKind" AS ENUM ('USER_AVAILABLE', 'USER_PENDING', 'USER_LOCKED', 'PLATFORM_FEE', 'PLATFORM_GAS', 'EXTERNAL_WORLD');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "LedgerDirection" AS ENUM ('DEBIT', 'CREDIT');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "LedgerTransferStatus" AS ENUM ('POSTED', 'REVERSED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "IntentState" AS ENUM ('QUOTED', 'SIGNING', 'SOURCE_SUBMITTED', 'SOURCE_CONFIRMED', 'BRIDGE_PENDING', 'DEST_PENDING', 'FILLED', 'PARTIAL', 'REFUNDED', 'EXPIRED', 'FAILED', 'NEEDS_REVIEW');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "IntentProvider" AS ENUM ('DEBRIDGE_DLN', 'LIFI', 'SIGMA_SOLANA');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "Wallet" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "caip2" TEXT NOT NULL,
    "chainType" "WalletChainType" NOT NULL,
    "address" TEXT NOT NULL,
    "provider" "WalletProvider" NOT NULL DEFAULT 'PRIVY_EMBEDDED',
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "privyWalletId" TEXT,
    "ownerWalletId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "Wallet_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "LedgerAccount" (
    "id" TEXT NOT NULL,
    "ownerType" "LedgerOwnerType" NOT NULL,
    "ownerId" TEXT NOT NULL,
    "kind" "LedgerAccountKind" NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "caip2" TEXT NOT NULL DEFAULT '',
    "balanceMicroUsd" BIGINT NOT NULL DEFAULT 0,
    "hasFloor" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "LedgerAccount_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "LedgerTransfer" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "naturalKey" TEXT,
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "idempotencyKey" TEXT NOT NULL,
    "status" "LedgerTransferStatus" NOT NULL DEFAULT 'POSTED',
    "reversalOfId" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "LedgerTransfer_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "LedgerEntry" (
    "id" TEXT NOT NULL,
    "transferId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "direction" "LedgerDirection" NOT NULL,
    "amountMicroUsd" BIGINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "LedgerEntry_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ChainCursor" (
    "caip2" TEXT NOT NULL,
    "lastBlock" BIGINT NOT NULL DEFAULT 0,
    "lastBlockHash" TEXT,
    "recentHashes" JSONB,
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "ChainCursor_pkey" PRIMARY KEY ("caip2")
);

CREATE TABLE IF NOT EXISTS "CrossChainIntent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "state" "IntentState" NOT NULL DEFAULT 'QUOTED',
    "provider" "IntentProvider" NOT NULL,
    "sellCaip2" TEXT NOT NULL,
    "sellToken" TEXT NOT NULL,
    "sellDecimals" INTEGER NOT NULL,
    "sellRaw" BIGINT NOT NULL,
    "notionalMicroUsd" BIGINT NOT NULL,
    "buyCaip2" TEXT NOT NULL,
    "buyToken" TEXT NOT NULL,
    "buyDecimals" INTEGER NOT NULL,
    "buyMinRaw" BIGINT NOT NULL,
    "buyFilledRaw" BIGINT,
    "providerOrderId" TEXT,
    "quote" JSONB NOT NULL,
    "quoteExpiresAt" TIMESTAMP(3) NOT NULL,
    "lastValidBlockHeight" BIGINT,
    "builtMessageHash" TEXT,
    "sourceTxId" TEXT,
    "destTxId" TEXT,
    "lockTransferId" TEXT,
    "settleTransferId" TEXT,
    -- Sigma's cross-chain platform fee for THIS order, micro-USD. Added to
    -- schema.prisma after this file was hand-extracted; the ALTER below
    -- repairs a database created from the earlier version.
    "feeMicroUsd" BIGINT NOT NULL DEFAULT 0,
    "strandedCaip2" TEXT,
    "strandedToken" TEXT,
    "strandedRaw" BIGINT,
    "idempotencyKey" TEXT NOT NULL,
    "failureCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "terminalAt" TIMESTAMP(3),

CONSTRAINT "CrossChainIntent_pkey" PRIMARY KEY ("id")
);

-- Repair path for a database created from an earlier version of this file:
-- the CREATE TABLE above is IF NOT EXISTS, so on an existing table it is a
-- no-op and the column has to be added on its own. Idempotent and additive;
-- DEFAULT 0 matches the model default, so existing rows stay valid with no
-- backfill.
ALTER TABLE "CrossChainIntent" ADD COLUMN IF NOT EXISTS "feeMicroUsd" BIGINT NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS "Wallet_userId_idx" ON "Wallet"("userId");

CREATE INDEX IF NOT EXISTS "Wallet_userId_caip2_idx" ON "Wallet"("userId", "caip2");

CREATE INDEX IF NOT EXISTS "Wallet_address_idx" ON "Wallet"("address");

CREATE UNIQUE INDEX IF NOT EXISTS "Wallet_caip2_address_key" ON "Wallet"("caip2", "address");

CREATE INDEX IF NOT EXISTS "LedgerAccount_kind_idx" ON "LedgerAccount"("kind");

CREATE INDEX IF NOT EXISTS "LedgerAccount_ownerType_ownerId_idx" ON "LedgerAccount"("ownerType", "ownerId");

CREATE UNIQUE INDEX IF NOT EXISTS "LedgerAccount_ownerType_ownerId_kind_currency_caip2_key" ON "LedgerAccount"("ownerType", "ownerId", "kind", "currency", "caip2");

CREATE UNIQUE INDEX IF NOT EXISTS "LedgerTransfer_idempotencyKey_key" ON "LedgerTransfer"("idempotencyKey");

CREATE INDEX IF NOT EXISTS "LedgerTransfer_naturalKey_idx" ON "LedgerTransfer"("naturalKey");

CREATE INDEX IF NOT EXISTS "LedgerTransfer_kind_createdAt_idx" ON "LedgerTransfer"("kind", "createdAt");

CREATE INDEX IF NOT EXISTS "LedgerTransfer_status_idx" ON "LedgerTransfer"("status");

CREATE INDEX IF NOT EXISTS "LedgerEntry_transferId_idx" ON "LedgerEntry"("transferId");

CREATE INDEX IF NOT EXISTS "LedgerEntry_accountId_createdAt_idx" ON "LedgerEntry"("accountId", "createdAt");

CREATE UNIQUE INDEX IF NOT EXISTS "CrossChainIntent_idempotencyKey_key" ON "CrossChainIntent"("idempotencyKey");

CREATE INDEX IF NOT EXISTS "CrossChainIntent_userId_createdAt_idx" ON "CrossChainIntent"("userId", "createdAt");

CREATE INDEX IF NOT EXISTS "CrossChainIntent_state_idx" ON "CrossChainIntent"("state");

CREATE INDEX IF NOT EXISTS "CrossChainIntent_providerOrderId_idx" ON "CrossChainIntent"("providerOrderId");

DO $$ BEGIN
  ALTER TABLE "Wallet" ADD CONSTRAINT "Wallet_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "Wallet" ADD CONSTRAINT "Wallet_ownerWalletId_fkey" FOREIGN KEY ("ownerWalletId") REFERENCES "Wallet"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "LedgerTransfer" ADD CONSTRAINT "LedgerTransfer_reversalOfId_fkey" FOREIGN KEY ("reversalOfId") REFERENCES "LedgerTransfer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "LedgerTransfer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "LedgerAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;


COMMIT;
