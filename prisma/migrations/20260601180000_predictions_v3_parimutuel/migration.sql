-- Predictions V3 (real-money parimutuel) — ADDITIVE ONLY.
-- Existing AMM markets keep working; new markets use engine=PARIMUTUEL.
-- See PREDICTIONS_V3_SPEC.md.

-- New enums
CREATE TYPE "PredictionEngine" AS ENUM ('AMM', 'PARIMUTUEL');
CREATE TYPE "PredictionCurrency" AS ENUM ('SOL', 'USDC');
CREATE TYPE "PredictionResolutionKind" AS ENUM ('PRICE_PYTH', 'LIVE_SOCIAL', 'HOST', 'COMMUNITY');
CREATE TYPE "PredictionSide" AS ENUM ('YES', 'NO');
CREATE TYPE "PredictionComparator" AS ENUM ('GTE', 'LTE');

-- PredictionMarket: additive parimutuel + escrow columns
ALTER TABLE "PredictionMarket"
  ADD COLUMN "engine" "PredictionEngine" NOT NULL DEFAULT 'AMM',
  ADD COLUMN "currency" "PredictionCurrency",
  ADD COLUMN "resolutionKind" "PredictionResolutionKind",
  ADD COLUMN "pythFeedId" TEXT,
  ADD COLUMN "comparator" "PredictionComparator",
  ADD COLUMN "thresholdUsd" DECIMAL(20,6),
  ADD COLUMN "durationSeconds" INTEGER,
  ADD COLUMN "poolYesRaw" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN "poolNoRaw" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN "winningSide" "PredictionSide",
  ADD COLUMN "voided" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "totalPotRaw" BIGINT,
  ADD COLUMN "feePlatformRaw" BIGINT,
  ADD COLUMN "feeCreatorRaw" BIGINT,
  ADD COLUMN "platformFeeBps" INTEGER NOT NULL DEFAULT 400,
  ADD COLUMN "creatorFeeBps" INTEGER NOT NULL DEFAULT 100,
  ADD COLUMN "escrowAddress" TEXT,
  ADD COLUMN "escrowBump" INTEGER,
  ADD COLUMN "resolveTxHash" TEXT;

-- PredictionBet: additive parimutuel columns
ALTER TABLE "PredictionBet"
  ADD COLUMN "side" "PredictionSide",
  ADD COLUMN "currency" "PredictionCurrency",
  ADD COLUMN "stakeRaw" BIGINT,
  ADD COLUMN "depositTxHash" TEXT,
  ADD COLUMN "betPda" TEXT,
  ADD COLUMN "payoutRaw" BIGINT,
  ADD COLUMN "claimTxHash" TEXT;

-- Unique indexes (escrow + on-chain signatures, for idempotency + Solscan)
CREATE UNIQUE INDEX "PredictionMarket_escrowAddress_key" ON "PredictionMarket"("escrowAddress");
CREATE UNIQUE INDEX "PredictionMarket_resolveTxHash_key" ON "PredictionMarket"("resolveTxHash");
CREATE UNIQUE INDEX "PredictionBet_depositTxHash_key" ON "PredictionBet"("depositTxHash");
CREATE UNIQUE INDEX "PredictionBet_betPda_key" ON "PredictionBet"("betPda");
CREATE UNIQUE INDEX "PredictionBet_claimTxHash_key" ON "PredictionBet"("claimTxHash");

-- Secondary indexes (resolver cron scan + per-side aggregation)
CREATE INDEX "PredictionMarket_engine_status_resolvesAt_idx" ON "PredictionMarket"("engine", "status", "resolvesAt");
CREATE INDEX "PredictionBet_marketId_side_idx" ON "PredictionBet"("marketId", "side");
