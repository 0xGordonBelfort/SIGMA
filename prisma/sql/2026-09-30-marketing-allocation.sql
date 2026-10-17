-- Marketing allocation + X engagement leaderboard tables — 2026-09-30 (v2).
-- Contract: docs/MARKETING_ALLOCATION_SPEC.md §4.
--
-- Lifted VERBATIM from `prisma migrate diff --from-schema-datamodel <HEAD copy>
-- --to-schema-datamodel prisma/schema.prisma --script` (datamodel → datamodel,
-- no database was opened). The diff wanted nothing destructive: it drops
-- nothing and alters no existing table, column or enum, so nothing had to be
-- removed. The only ALTERs below add foreign keys ON the new tables; "User"
-- and "TokenLaunch" are referenced as FK targets and are otherwise untouched
-- (the schema's new back-relation fields are Prisma-side only and emit no SQL).
-- Contents: 2 enums, 7 tables, 16 indexes (8 unique + 8 plain), 9 foreign
-- keys. Nothing else. CREATE-only — safe to re-review line by line.
--
-- v2 (same day, before this file was ever applied): "MarketingCampaign" carries `claimWindowSecs`
-- (was vestingSecs), `claimEnd` (was vestEnd) and the new `taxEnd`, per §4 —
-- the vesting model was replaced by the paper-hands tax before this file was
-- ever applied, so the columns are in the CREATE, not a trailing ALTER.
-- "XAccount"."pollGapSinceId" / "pollGapUntilId" are likewise in the CREATE.
--
-- Apply:  npx prisma db execute --file prisma/sql/2026-09-30-marketing-allocation.sql --schema prisma/schema.prisma
--
-- APPLIED 2026-10-02 to the sigma-beta database on the founder's instruction,
-- with exactly that command. Read-only introspection afterwards (prisma db
-- pull --print) showed the 7 tables, 2 enums and 9 foreign keys. Re-running
-- this file fails on the first CREATE TYPE and rolls back — by design.

BEGIN;

-- CreateEnum
CREATE TYPE "MarketingCampaignStatus" AS ENUM ('REGISTERED', 'FUNDED', 'CLOSED');

-- CreateEnum
CREATE TYPE "XPostKind" AS ENUM ('POST', 'QUOTE');

-- CreateTable
CREATE TABLE "XAccount" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "xUserId" TEXT NOT NULL,
    "handle" TEXT NOT NULL,
    "handleLower" TEXT NOT NULL,
    "accessToken" TEXT NOT NULL,
    "refreshToken" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "scopes" TEXT NOT NULL,
    "linkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastPolledAt" TIMESTAMP(3),
    "lastPollError" TEXT,
    "pollSinceId" TEXT,
    "pollGapSinceId" TEXT,
    "pollGapUntilId" TEXT,
    "revokedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "XAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingCampaign" (
    "id" TEXT NOT NULL,
    "ticker" TEXT NOT NULL,
    "launchId" TEXT,
    "chain" TEXT NOT NULL DEFAULT 'solana',
    "mint" TEXT,
    "allocationBps" INTEGER NOT NULL,
    "claimWindowSecs" INTEGER NOT NULL DEFAULT 604800,
    "walletCapBps" INTEGER NOT NULL DEFAULT 500,
    "thresholdWallets" INTEGER NOT NULL DEFAULT 100,
    "createdById" TEXT,
    "registeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "onchainAddress" TEXT,
    "onchainDiscoveredAt" TIMESTAMP(3),
    "launchAt" TIMESTAMP(3),
    "claimEnd" TIMESTAMP(3),
    "taxEnd" TIMESTAMP(3),
    "status" "MarketingCampaignStatus" NOT NULL DEFAULT 'REGISTERED',
    "lastSnapshotVersion" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingCampaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "XPost" (
    "id" TEXT NOT NULL,
    "xAccountId" TEXT NOT NULL,
    "authorXUserId" TEXT NOT NULL,
    "kind" "XPostKind" NOT NULL,
    "text" TEXT NOT NULL,
    "postedAt" TIMESTAMP(3) NOT NULL,
    "likeCount" INTEGER NOT NULL DEFAULT 0,
    "replyCount" INTEGER NOT NULL DEFAULT 0,
    "repostCount" INTEGER NOT NULL DEFAULT 0,
    "quoteCount" INTEGER NOT NULL DEFAULT 0,
    "tickers" TEXT[],
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "XPost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "XPostScore" (
    "id" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "points" DECIMAL(20,6) NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "XPostScore_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "XEngagementScore" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "points" DECIMAL(20,6) NOT NULL,
    "postCount" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "XEngagementScore_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingSnapshot" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "root" TEXT NOT NULL,
    "totalPoints" BIGINT NOT NULL,
    "participantCount" INTEGER NOT NULL,
    "publishedTx" TEXT,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketingSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingSnapshotLeaf" (
    "id" TEXT NOT NULL,
    "snapshotId" TEXT NOT NULL,
    "wallet" TEXT NOT NULL,
    "userId" TEXT,
    "points" BIGINT NOT NULL,
    "index" INTEGER NOT NULL,

    CONSTRAINT "MarketingSnapshotLeaf_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "XAccount_userId_key" ON "XAccount"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "XAccount_xUserId_key" ON "XAccount"("xUserId");

-- CreateIndex
CREATE INDEX "XAccount_handleLower_idx" ON "XAccount"("handleLower");

-- CreateIndex
CREATE INDEX "XAccount_lastPolledAt_idx" ON "XAccount"("lastPolledAt");

-- CreateIndex
CREATE UNIQUE INDEX "MarketingCampaign_ticker_key" ON "MarketingCampaign"("ticker");

-- CreateIndex
CREATE UNIQUE INDEX "MarketingCampaign_launchId_key" ON "MarketingCampaign"("launchId");

-- CreateIndex
CREATE INDEX "MarketingCampaign_status_idx" ON "MarketingCampaign"("status");

-- CreateIndex
CREATE INDEX "XPost_xAccountId_postedAt_idx" ON "XPost"("xAccountId", "postedAt");

-- CreateIndex
CREATE INDEX "XPostScore_campaignId_idx" ON "XPostScore"("campaignId");

-- CreateIndex
CREATE UNIQUE INDEX "XPostScore_postId_campaignId_key" ON "XPostScore"("postId", "campaignId");

-- CreateIndex
CREATE INDEX "XEngagementScore_campaignId_points_idx" ON "XEngagementScore"("campaignId", "points");

-- CreateIndex
CREATE INDEX "XEngagementScore_userId_idx" ON "XEngagementScore"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "XEngagementScore_campaignId_userId_key" ON "XEngagementScore"("campaignId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "MarketingSnapshot_campaignId_version_key" ON "MarketingSnapshot"("campaignId", "version");

-- CreateIndex
CREATE INDEX "MarketingSnapshotLeaf_wallet_idx" ON "MarketingSnapshotLeaf"("wallet");

-- CreateIndex
CREATE UNIQUE INDEX "MarketingSnapshotLeaf_snapshotId_wallet_key" ON "MarketingSnapshotLeaf"("snapshotId", "wallet");

-- AddForeignKey
ALTER TABLE "XAccount" ADD CONSTRAINT "XAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingCampaign" ADD CONSTRAINT "MarketingCampaign_launchId_fkey" FOREIGN KEY ("launchId") REFERENCES "TokenLaunch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "XPost" ADD CONSTRAINT "XPost_xAccountId_fkey" FOREIGN KEY ("xAccountId") REFERENCES "XAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "XPostScore" ADD CONSTRAINT "XPostScore_postId_fkey" FOREIGN KEY ("postId") REFERENCES "XPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "XPostScore" ADD CONSTRAINT "XPostScore_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "MarketingCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "XEngagementScore" ADD CONSTRAINT "XEngagementScore_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "MarketingCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "XEngagementScore" ADD CONSTRAINT "XEngagementScore_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingSnapshot" ADD CONSTRAINT "MarketingSnapshot_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "MarketingCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingSnapshotLeaf" ADD CONSTRAINT "MarketingSnapshotLeaf_snapshotId_fkey" FOREIGN KEY ("snapshotId") REFERENCES "MarketingSnapshot"("id") ON DELETE CASCADE ON UPDATE CASCADE;


COMMIT;
