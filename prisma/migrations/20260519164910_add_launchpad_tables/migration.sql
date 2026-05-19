-- CreateEnum
CREATE TYPE "TokenLaunchStatus" AS ENUM ('PENDING', 'LIVE', 'GRADUATED', 'FAILED');

-- CreateEnum
CREATE TYPE "TokenLaunchKind" AS ENUM ('PUMP_MAX', 'FAIR_LAUNCH');

-- CreateEnum
CREATE TYPE "TradeSide" AS ENUM ('BUY', 'SELL');

-- CreateTable
CREATE TABLE "GrindedMint" (
    "id" TEXT NOT NULL,
    "publicKey" TEXT NOT NULL,
    "secretKey" TEXT,
    "suffix" TEXT NOT NULL DEFAULT 'sigma',
    "claimedBy" TEXT,
    "claimedAt" TIMESTAMP(3),
    "consumedTxHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GrindedMint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TokenLaunch" (
    "id" TEXT NOT NULL,
    "mint" TEXT NOT NULL,
    "creatorAddress" TEXT,
    "createdById" TEXT,
    "name" TEXT NOT NULL,
    "ticker" TEXT NOT NULL,
    "tagline" TEXT NOT NULL,
    "description" TEXT,
    "imageUrl" TEXT,
    "twitterUrl" TEXT,
    "telegramUrl" TEXT,
    "websiteUrl" TEXT,
    "kind" "TokenLaunchKind" NOT NULL,
    "status" "TokenLaunchStatus" NOT NULL DEFAULT 'PENDING',
    "liveAt" TIMESTAMP(3),
    "graduatedAt" TIMESTAMP(3),
    "createTxHash" TEXT,
    "graduateTxHash" TEXT,
    "virtualSolLamports" BIGINT NOT NULL DEFAULT 0,
    "virtualTokenRaw" BIGINT NOT NULL DEFAULT 0,
    "raisedLamports" BIGINT NOT NULL DEFAULT 0,
    "circulatingRaw" BIGINT NOT NULL DEFAULT 0,
    "holderCount" INTEGER NOT NULL DEFAULT 0,
    "lastPriceUsd" DECIMAL(20,12),
    "volume24hUsd" DECIMAL(20,6),
    "marketCapUsd" DECIMAL(20,6),
    "change24hPct" DECIMAL(8,4),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TokenLaunch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TokenTrade" (
    "id" TEXT NOT NULL,
    "mint" TEXT NOT NULL,
    "traderAddress" TEXT NOT NULL,
    "side" "TradeSide" NOT NULL,
    "solLamports" BIGINT NOT NULL,
    "tokensRaw" BIGINT NOT NULL,
    "pricePerToken" DECIMAL(40,0) NOT NULL,
    "txHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TokenTrade_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GrindedMint_publicKey_key" ON "GrindedMint"("publicKey");

-- CreateIndex
CREATE UNIQUE INDEX "GrindedMint_consumedTxHash_key" ON "GrindedMint"("consumedTxHash");

-- CreateIndex
CREATE INDEX "GrindedMint_suffix_claimedBy_createdAt_idx" ON "GrindedMint"("suffix", "claimedBy", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TokenLaunch_mint_key" ON "TokenLaunch"("mint");

-- CreateIndex
CREATE UNIQUE INDEX "TokenLaunch_createTxHash_key" ON "TokenLaunch"("createTxHash");

-- CreateIndex
CREATE UNIQUE INDEX "TokenLaunch_graduateTxHash_key" ON "TokenLaunch"("graduateTxHash");

-- CreateIndex
CREATE INDEX "TokenLaunch_status_kind_volume24hUsd_idx" ON "TokenLaunch"("status", "kind", "volume24hUsd");

-- CreateIndex
CREATE INDEX "TokenLaunch_status_kind_createdAt_idx" ON "TokenLaunch"("status", "kind", "createdAt");

-- CreateIndex
CREATE INDEX "TokenLaunch_createdById_idx" ON "TokenLaunch"("createdById");

-- CreateIndex
CREATE UNIQUE INDEX "TokenTrade_txHash_key" ON "TokenTrade"("txHash");

-- CreateIndex
CREATE INDEX "TokenTrade_mint_createdAt_idx" ON "TokenTrade"("mint", "createdAt");

-- AddForeignKey
ALTER TABLE "GrindedMint" ADD CONSTRAINT "GrindedMint_claimedBy_fkey" FOREIGN KEY ("claimedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TokenLaunch" ADD CONSTRAINT "TokenLaunch_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TokenTrade" ADD CONSTRAINT "TokenTrade_mint_fkey" FOREIGN KEY ("mint") REFERENCES "TokenLaunch"("mint") ON DELETE CASCADE ON UPDATE CASCADE;

