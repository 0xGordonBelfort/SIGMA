-- Backfill: schema objects that live in schema.prisma but were never
-- recorded as migrations (the repo was built with `prisma db push`).
--
-- Generated verbatim by:
--   prisma migrate diff --from-migrations prisma/migrations \
--     --to-schema-datamodel prisma/schema.prisma --script
--
-- Before this file, replaying every migration produced 53 tables against a
-- schema declaring 63 models: a FRESH database deployed "green" and then
-- 500'd on the first request (Post.audience missing, no Block table, no
-- Bag Work / Auctions / creator-subs tables at all).
--
-- Contains no destructive statements (no DROP TABLE / DROP COLUMN).
--
-- NOTE FOR THE EXISTING DATABASE: production/dev already have these objects
-- from `db push`, so this migration must be marked applied there rather than
-- run:  npx prisma migrate resolve --applied 20260727000000_backfill_missing_schema_objects
-- (scripts/baseline-migrations.ts already performs this class of resolve.)

-- CreateEnum
CREATE TYPE "PostAudience" AS ENUM ('PUBLIC', 'SUBSCRIBERS');

-- CreateEnum
CREATE TYPE "BountyCurrency" AS ENUM ('SOL', 'USDC', 'TOKEN');

-- CreateEnum
CREATE TYPE "BountyStatus" AS ENUM ('OPEN', 'CLAIMED', 'SUBMITTED', 'APPROVED', 'COMPLETED', 'EXPIRED', 'CANCELED');

-- CreateEnum
CREATE TYPE "BountyEscrowStatus" AS ENUM ('UNFUNDED', 'FUNDED', 'RELEASED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "BountyClaimStatus" AS ENUM ('ACTIVE', 'SUBMITTED', 'APPROVED', 'REDEEMED', 'ABANDONED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "AuctionKind" AS ENUM ('NFT', 'LOOT_BOX');

-- CreateEnum
CREATE TYPE "AuctionCurrency" AS ENUM ('SOL', 'DIAMONDS');

-- CreateEnum
CREATE TYPE "AuctionStatus" AS ENUM ('DRAFT', 'LIVE', 'ENDED', 'SETTLED', 'CANCELED');

-- AlterEnum
ALTER TYPE "SubscriptionKind" ADD VALUE 'ORG';

-- AlterTable
ALTER TABLE "Clip" ADD COLUMN     "editPayload" JSONB,
ADD COLUMN     "renderError" TEXT,
ADD COLUMN     "renderStatus" TEXT,
ADD COLUMN     "renderedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "referrerId" TEXT;

-- AlterTable
ALTER TABLE "Post" ADD COLUMN     "audience" "PostAudience" NOT NULL DEFAULT 'PUBLIC';

-- AlterTable
ALTER TABLE "PredictionMarket" ALTER COLUMN "marketNumber" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Stream" ADD COLUMN     "subscriberGateEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "thumbnailUrl" TEXT;

-- AlterTable
ALTER TABLE "Subscription" ADD COLUMN     "referrerId" TEXT;

-- AlterTable
ALTER TABLE "User" ALTER COLUMN "greenDiamonds" SET DATA TYPE BIGINT;

-- CreateTable
CREATE TABLE "Block" (
    "id" TEXT NOT NULL,
    "blockerId" TEXT NOT NULL,
    "blockedId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Block_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserDockConfig" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "modules" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserDockConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreatorSubSettings" (
    "userId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "priceUsdCents" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CreatorSubSettings_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "CreatorSubscription" (
    "id" TEXT NOT NULL,
    "subscriberId" TEXT NOT NULL,
    "creatorId" TEXT NOT NULL,
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'ACTIVE',
    "method" "PaymentMethod" NOT NULL,
    "priceUsdCents" INTEGER NOT NULL,
    "currentPeriodEnd" TIMESTAMP(3) NOT NULL,
    "referrerId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CreatorSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreatorSubPayment" (
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "amountUsdCents" INTEGER NOT NULL,
    "platformFeeCents" INTEGER NOT NULL,
    "creatorNetCents" INTEGER NOT NULL,
    "txSignature" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreatorSubPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Auction" (
    "id" TEXT NOT NULL,
    "kind" "AuctionKind" NOT NULL,
    "title" TEXT NOT NULL,
    "imageUrl" TEXT,
    "glyph" TEXT NOT NULL DEFAULT '◆',
    "tier" TEXT,
    "currency" "AuctionCurrency" NOT NULL,
    "startPrice" BIGINT NOT NULL,
    "minIncrement" BIGINT NOT NULL,
    "reservePrice" BIGINT,
    "currentBid" BIGINT,
    "bidCount" INTEGER NOT NULL DEFAULT 0,
    "description" TEXT,
    "durationSecs" INTEGER NOT NULL DEFAULT 86400,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "status" "AuctionStatus" NOT NULL DEFAULT 'DRAFT',
    "listTxSig" TEXT,
    "sellerUserId" TEXT NOT NULL,
    "topBidId" TEXT,
    "odds" JSONB,
    "assetId" TEXT,
    "winnerUserId" TEXT,
    "winningBid" BIGINT,
    "settledAt" TIMESTAMP(3),
    "claimExpiresAt" TIMESTAMP(3),
    "claimedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Auction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuctionBid" (
    "id" TEXT NOT NULL,
    "auctionId" TEXT NOT NULL,
    "bidderUserId" TEXT NOT NULL,
    "bidderWallet" TEXT,
    "amount" BIGINT NOT NULL,
    "txSig" TEXT,
    "outbid" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuctionBid_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Bounty" (
    "id" TEXT NOT NULL,
    "posterUserId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "graphicUrl" TEXT,
    "deliverables" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "winners" INTEGER NOT NULL DEFAULT 1,
    "featuredMint" TEXT,
    "currency" "BountyCurrency" NOT NULL,
    "rewardRaw" BIGINT NOT NULL,
    "rewardDecimals" INTEGER NOT NULL DEFAULT 9,
    "rewardMint" TEXT,
    "rewardSymbol" TEXT NOT NULL DEFAULT 'SOL',
    "rewardTokenName" TEXT,
    "rewardTokenImage" TEXT,
    "rewardUsd" DECIMAL(20,6),
    "status" "BountyStatus" NOT NULL DEFAULT 'OPEN',
    "escrowStatus" "BountyEscrowStatus" NOT NULL DEFAULT 'UNFUNDED',
    "claimWindowSecs" INTEGER NOT NULL DEFAULT 86400,
    "refundDays" INTEGER NOT NULL DEFAULT 90,
    "listingExpiresAt" TIMESTAMP(3),
    "reopenCount" INTEGER NOT NULL DEFAULT 0,
    "heartCount" INTEGER NOT NULL DEFAULT 0,
    "winnersApproved" INTEGER NOT NULL DEFAULT 0,
    "winnersPaid" INTEGER NOT NULL DEFAULT 0,
    "escrowVault" TEXT,
    "depositTxSig" TEXT,
    "releaseTxSig" TEXT,
    "refundTxSig" TEXT,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Bounty_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BountyClaim" (
    "id" TEXT NOT NULL,
    "bountyId" TEXT NOT NULL,
    "claimerUserId" TEXT NOT NULL,
    "status" "BountyClaimStatus" NOT NULL DEFAULT 'ACTIVE',
    "currency" "BountyCurrency" NOT NULL,
    "rewardRaw" BIGINT NOT NULL,
    "rewardDecimals" INTEGER NOT NULL DEFAULT 9,
    "rewardMint" TEXT,
    "rewardSymbol" TEXT NOT NULL DEFAULT 'SOL',
    "rewardUsd" DECIMAL(20,6),
    "claimedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "submissionUrl" TEXT,
    "submissionNote" TEXT,
    "approvedAt" TIMESTAMP(3),
    "redeemedAt" TIMESTAMP(3),
    "payoutTxSig" TEXT,
    "abandonReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BountyClaim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BountyHeart" (
    "id" TEXT NOT NULL,
    "bountyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "hourBucket" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BountyHeart_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Block_blockedId_idx" ON "Block"("blockedId");

-- CreateIndex
CREATE UNIQUE INDEX "Block_blockerId_blockedId_key" ON "Block"("blockerId", "blockedId");

-- CreateIndex
CREATE UNIQUE INDEX "UserDockConfig_userId_key" ON "UserDockConfig"("userId");

-- CreateIndex
CREATE INDEX "CreatorSubscription_creatorId_status_idx" ON "CreatorSubscription"("creatorId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "CreatorSubscription_subscriberId_creatorId_key" ON "CreatorSubscription"("subscriberId", "creatorId");

-- CreateIndex
CREATE UNIQUE INDEX "CreatorSubPayment_txSignature_key" ON "CreatorSubPayment"("txSignature");

-- CreateIndex
CREATE INDEX "CreatorSubPayment_subscriptionId_createdAt_idx" ON "CreatorSubPayment"("subscriptionId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Auction_listTxSig_key" ON "Auction"("listTxSig");

-- CreateIndex
CREATE UNIQUE INDEX "Auction_topBidId_key" ON "Auction"("topBidId");

-- CreateIndex
CREATE INDEX "Auction_status_endsAt_idx" ON "Auction"("status", "endsAt");

-- CreateIndex
CREATE INDEX "Auction_sellerUserId_status_idx" ON "Auction"("sellerUserId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "AuctionBid_txSig_key" ON "AuctionBid"("txSig");

-- CreateIndex
CREATE INDEX "AuctionBid_auctionId_createdAt_idx" ON "AuctionBid"("auctionId", "createdAt");

-- CreateIndex
CREATE INDEX "AuctionBid_bidderUserId_createdAt_idx" ON "AuctionBid"("bidderUserId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Bounty_depositTxSig_key" ON "Bounty"("depositTxSig");

-- CreateIndex
CREATE UNIQUE INDEX "Bounty_releaseTxSig_key" ON "Bounty"("releaseTxSig");

-- CreateIndex
CREATE UNIQUE INDEX "Bounty_refundTxSig_key" ON "Bounty"("refundTxSig");

-- CreateIndex
CREATE INDEX "Bounty_status_escrowStatus_createdAt_idx" ON "Bounty"("status", "escrowStatus", "createdAt");

-- CreateIndex
CREATE INDEX "Bounty_posterUserId_status_idx" ON "Bounty"("posterUserId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "BountyClaim_payoutTxSig_key" ON "BountyClaim"("payoutTxSig");

-- CreateIndex
CREATE INDEX "BountyClaim_claimerUserId_status_idx" ON "BountyClaim"("claimerUserId", "status");

-- CreateIndex
CREATE INDEX "BountyClaim_bountyId_status_idx" ON "BountyClaim"("bountyId", "status");

-- CreateIndex
CREATE INDEX "BountyClaim_bountyId_claimerUserId_status_idx" ON "BountyClaim"("bountyId", "claimerUserId", "status");

-- CreateIndex
CREATE INDEX "BountyClaim_status_expiresAt_idx" ON "BountyClaim"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "BountyHeart_bountyId_userId_createdAt_idx" ON "BountyHeart"("bountyId", "userId", "createdAt");

-- CreateIndex
CREATE INDEX "BountyHeart_userId_createdAt_idx" ON "BountyHeart"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "BountyHeart_bountyId_userId_hourBucket_key" ON "BountyHeart"("bountyId", "userId", "hourBucket");

-- CreateIndex
CREATE INDEX "Clip_renderStatus_idx" ON "Clip"("renderStatus");

-- CreateIndex
CREATE INDEX "Organization_referrerId_idx" ON "Organization"("referrerId");

-- CreateIndex
CREATE INDEX "Post_authorId_audience_idx" ON "Post"("authorId", "audience");

-- CreateIndex
CREATE INDEX "Subscription_referrerId_idx" ON "Subscription"("referrerId");

-- AddForeignKey
ALTER TABLE "Block" ADD CONSTRAINT "Block_blockerId_fkey" FOREIGN KEY ("blockerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Block" ADD CONSTRAINT "Block_blockedId_fkey" FOREIGN KEY ("blockedId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserDockConfig" ADD CONSTRAINT "UserDockConfig_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Auction" ADD CONSTRAINT "Auction_sellerUserId_fkey" FOREIGN KEY ("sellerUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Auction" ADD CONSTRAINT "Auction_winnerUserId_fkey" FOREIGN KEY ("winnerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuctionBid" ADD CONSTRAINT "AuctionBid_auctionId_fkey" FOREIGN KEY ("auctionId") REFERENCES "Auction"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuctionBid" ADD CONSTRAINT "AuctionBid_bidderUserId_fkey" FOREIGN KEY ("bidderUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bounty" ADD CONSTRAINT "Bounty_posterUserId_fkey" FOREIGN KEY ("posterUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BountyClaim" ADD CONSTRAINT "BountyClaim_bountyId_fkey" FOREIGN KEY ("bountyId") REFERENCES "Bounty"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BountyClaim" ADD CONSTRAINT "BountyClaim_claimerUserId_fkey" FOREIGN KEY ("claimerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BountyHeart" ADD CONSTRAINT "BountyHeart_bountyId_fkey" FOREIGN KEY ("bountyId") REFERENCES "Bounty"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BountyHeart" ADD CONSTRAINT "BountyHeart_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

