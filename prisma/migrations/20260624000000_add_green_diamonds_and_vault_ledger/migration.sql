-- AlterTable
ALTER TABLE "User" ADD COLUMN     "greenDiamonds" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "DiamondReward" (
    "id" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "context" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DiamondReward_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DiamondVaultScan" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "nonce" TEXT NOT NULL,
    "cost" INTEGER NOT NULL DEFAULT 500,
    "outcome" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "assetId" TEXT,
    "txSig" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settledAt" TIMESTAMP(3),

    CONSTRAINT "DiamondVaultScan_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DiamondReward_recipientId_idx" ON "DiamondReward"("recipientId");

-- CreateIndex
CREATE INDEX "DiamondReward_senderId_createdAt_idx" ON "DiamondReward"("senderId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "DiamondVaultScan_nonce_key" ON "DiamondVaultScan"("nonce");

-- CreateIndex
CREATE INDEX "DiamondVaultScan_userId_createdAt_idx" ON "DiamondVaultScan"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "DiamondVaultScan_status_idx" ON "DiamondVaultScan"("status");

-- AddForeignKey
ALTER TABLE "DiamondReward" ADD CONSTRAINT "DiamondReward_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiamondReward" ADD CONSTRAINT "DiamondReward_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiamondVaultScan" ADD CONSTRAINT "DiamondVaultScan_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
