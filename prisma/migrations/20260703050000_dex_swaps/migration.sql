-- Sigma DEX swap ledger: one row per on-chain SwapEvent, written by the DEX
-- leg of scripts/sigma-indexer.ts. Feeds REAL referral volume/earnings and
-- per-token DEX volume. (Applied to the shared dev DB via `prisma db push`;
-- this file is for fresh environments provisioned with `prisma migrate deploy`.)

-- CreateTable
CREATE TABLE "DexSwap" (
    "id" TEXT NOT NULL,
    "txSig" TEXT NOT NULL,
    "eventIndex" INTEGER NOT NULL,
    "mint" TEXT NOT NULL,
    "pool" TEXT NOT NULL,
    "traderAddress" TEXT NOT NULL,
    "solToToken" BOOLEAN NOT NULL,
    "solLamports" BIGINT NOT NULL,
    "tokensRaw" BIGINT NOT NULL,
    "referralLamports" BIGINT NOT NULL,
    "creatorLamports" BIGINT NOT NULL,
    "houseLamports" BIGINT NOT NULL,
    "lpLamports" BIGINT NOT NULL,
    "referrerAddress" TEXT,
    "slot" BIGINT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DexSwap_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DexSwap_traderAddress_idx" ON "DexSwap"("traderAddress");

-- CreateIndex
CREATE INDEX "DexSwap_referrerAddress_idx" ON "DexSwap"("referrerAddress");

-- CreateIndex
CREATE INDEX "DexSwap_mint_createdAt_idx" ON "DexSwap"("mint", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "DexSwap_txSig_eventIndex_key" ON "DexSwap"("txSig", "eventIndex");
