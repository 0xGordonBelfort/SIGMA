-- CreateEnum
CREATE TYPE "TesterReportKind" AS ENUM ('BUG', 'BLOCKER', 'FEEDBACK');

-- CreateEnum
CREATE TYPE "TesterReportStatus" AS ENUM ('OPEN', 'TRIAGED', 'RESOLVED', 'WONT_FIX');

-- CreateTable
CREATE TABLE "TesterWhitelist" (
    "id" TEXT NOT NULL,
    "walletAddress" TEXT NOT NULL,
    "userId" TEXT,
    "label" TEXT,
    "note" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "addedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TesterWhitelist_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TesterFunding" (
    "id" TEXT NOT NULL,
    "whitelistId" TEXT NOT NULL,
    "lamports" BIGINT NOT NULL,
    "signature" TEXT NOT NULL,
    "sentById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TesterFunding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TesterReport" (
    "id" TEXT NOT NULL,
    "reporterId" TEXT NOT NULL,
    "kind" "TesterReportKind" NOT NULL DEFAULT 'BUG',
    "status" "TesterReportStatus" NOT NULL DEFAULT 'OPEN',
    "area" TEXT,
    "description" TEXT NOT NULL,
    "screenshotUrls" TEXT[],
    "pageUrl" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TesterReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TesterWhitelist_walletAddress_key" ON "TesterWhitelist"("walletAddress");

-- CreateIndex
CREATE INDEX "TesterWhitelist_active_idx" ON "TesterWhitelist"("active");

-- CreateIndex
CREATE INDEX "TesterWhitelist_userId_idx" ON "TesterWhitelist"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "TesterFunding_signature_key" ON "TesterFunding"("signature");

-- CreateIndex
CREATE INDEX "TesterFunding_whitelistId_idx" ON "TesterFunding"("whitelistId");

-- CreateIndex
CREATE INDEX "TesterReport_status_createdAt_idx" ON "TesterReport"("status", "createdAt");

-- CreateIndex
CREATE INDEX "TesterReport_reporterId_idx" ON "TesterReport"("reporterId");

-- AddForeignKey
ALTER TABLE "TesterWhitelist" ADD CONSTRAINT "TesterWhitelist_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TesterWhitelist" ADD CONSTRAINT "TesterWhitelist_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TesterFunding" ADD CONSTRAINT "TesterFunding_whitelistId_fkey" FOREIGN KEY ("whitelistId") REFERENCES "TesterWhitelist"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TesterFunding" ADD CONSTRAINT "TesterFunding_sentById_fkey" FOREIGN KEY ("sentById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TesterReport" ADD CONSTRAINT "TesterReport_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

