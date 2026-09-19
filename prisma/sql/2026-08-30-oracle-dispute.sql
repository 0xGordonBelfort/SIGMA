-- Oracle + dispute layer for prediction markets (Item 1).
--
-- ADDITIVE ONLY. Every statement is CREATE ... IF NOT EXISTS or ADD COLUMN
-- IF NOT EXISTS, every enum creation is guarded, and nothing drops, truncates
-- or deletes. Re-running is a no-op.
--
-- Applied with `prisma db execute`, never `prisma db push` — push would drop
-- the hand-written partial indexes and CHECK constraints this database
-- carries that the Prisma schema cannot express.

-- ── Enums ───────────────────────────────────────────────────────────────
DO $$ BEGIN
  CREATE TYPE "MarketOracleSource" AS ENUM ('AUTOMATED', 'DISPUTE_ONLY', 'BONDED_CREATOR');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "MarketResolutionState" AS ENUM ('UNRESOLVED', 'PROPOSED', 'DISPUTED', 'ARBITRATION', 'FINAL');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "MarketDisputeStatus" AS ENUM ('OPEN', 'UPHELD', 'REJECTED', 'WITHDRAWN');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── PredictionMarket: oracle + proposal + window + arbitration ──────────
ALTER TABLE "PredictionMarket"
  ADD COLUMN IF NOT EXISTS "oracleSource"        "MarketOracleSource",
  ADD COLUMN IF NOT EXISTS "resolutionState"     "MarketResolutionState" NOT NULL DEFAULT 'UNRESOLVED',
  ADD COLUMN IF NOT EXISTS "proposedSide"        "PredictionSide",
  ADD COLUMN IF NOT EXISTS "proposedVoid"        BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "proposedAt"          TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "proposedById"        TEXT,
  ADD COLUMN IF NOT EXISTS "proposedSource"      TEXT,
  ADD COLUMN IF NOT EXISTS "proposedEvidence"    TEXT,
  ADD COLUMN IF NOT EXISTS "disputeWindowSec"    INTEGER,
  ADD COLUMN IF NOT EXISTS "disputeWindowEndsAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "disputeBondBps"      INTEGER NOT NULL DEFAULT 1000,
  ADD COLUMN IF NOT EXISTS "creatorBondRaw"      BIGINT,
  ADD COLUMN IF NOT EXISTS "arbitratedById"      TEXT,
  ADD COLUMN IF NOT EXISTS "arbitratedAt"        TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "arbitrationNote"     TEXT;

-- ── MarketDispute ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "MarketDispute" (
  "id"             TEXT NOT NULL,
  "marketId"       TEXT NOT NULL,
  "challengerId"   TEXT NOT NULL,
  "bondRaw"        BIGINT NOT NULL,
  "bondMicroUsd"   BIGINT,
  "claimsSide"     "PredictionSide",
  "claimsVoid"     BOOLEAN NOT NULL DEFAULT false,
  "reason"         TEXT NOT NULL,
  "status"         "MarketDisputeStatus" NOT NULL DEFAULT 'OPEN',
  "arbitratedById" TEXT,
  "arbitratedAt"   TIMESTAMP(3),
  "rulingNote"     TEXT,
  "payoutRaw"      BIGINT,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MarketDispute_pkey" PRIMARY KEY ("id")
);

-- A bond of zero is not a bond. The whole economic argument for the dispute
-- window is that being wrong costs the challenger something, so the floor is
-- enforced by the database and not only by the route that writes it.
DO $$ BEGIN
  ALTER TABLE "MarketDispute"
    ADD CONSTRAINT "MarketDispute_bond_positive_ck" CHECK ("bondRaw" > 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- A challenge argues the CALL, never a third outcome: it either names the
-- other side or argues the market should void. Both-or-neither is incoherent
-- and would leave arbitration with nothing to rule on.
DO $$ BEGIN
  ALTER TABLE "MarketDispute"
    ADD CONSTRAINT "MarketDispute_claim_is_binary_ck" CHECK (
      ("claimsSide" IS NOT NULL AND "claimsVoid" = false)
      OR ("claimsSide" IS NULL AND "claimsVoid" = true)
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS "MarketDispute_marketId_status_idx"
  ON "MarketDispute" ("marketId", "status");
CREATE INDEX IF NOT EXISTS "MarketDispute_challengerId_idx"
  ON "MarketDispute" ("challengerId");

-- ONE OPEN DISPUTE PER MARKET, and it must be a PARTIAL index.
--
-- ⚠️ Learned the hard way on Alert: a plain unique on (marketId, status) would
-- make a market that has ever had a REJECTED dispute unable to take a second
-- one, and re-challenging after a ruling would 500. Only the OPEN row is
-- constrained; settled rows accumulate freely as the audit trail.
CREATE UNIQUE INDEX IF NOT EXISTS "MarketDispute_one_open_per_market_uq"
  ON "MarketDispute" ("marketId") WHERE "status" = 'OPEN';

DO $$ BEGIN
  ALTER TABLE "MarketDispute"
    ADD CONSTRAINT "MarketDispute_marketId_fkey" FOREIGN KEY ("marketId")
    REFERENCES "PredictionMarket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "MarketDispute"
    ADD CONSTRAINT "MarketDispute_challengerId_fkey" FOREIGN KEY ("challengerId")
    REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "MarketDispute"
    ADD CONSTRAINT "MarketDispute_arbitratedById_fkey" FOREIGN KEY ("arbitratedById")
    REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "PredictionMarket"
    ADD CONSTRAINT "PredictionMarket_proposedById_fkey" FOREIGN KEY ("proposedById")
    REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "PredictionMarket"
    ADD CONSTRAINT "PredictionMarket_arbitratedById_fkey" FOREIGN KEY ("arbitratedById")
    REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- The finalize cron scans PROPOSED markets whose window has elapsed.
CREATE INDEX IF NOT EXISTS "PredictionMarket_resolutionState_disputeWindowEndsAt_idx"
  ON "PredictionMarket" ("resolutionState", "disputeWindowEndsAt");
