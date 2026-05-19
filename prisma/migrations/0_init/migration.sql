-- CreateEnum
CREATE TYPE "CoHostInviteStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'CANCELED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "ContentDisclosure" AS ENUM ('NONE', 'SENSITIVE', 'AI_GENERATED', 'GRAPHIC');

-- CreateEnum
CREATE TYPE "FollowNotify" AS ENUM ('NONE', 'POSTS', 'POSTS_AND_REPLIES');

-- CreateEnum
CREATE TYPE "MarketEngagementKind" AS ENUM ('HEART', 'REPLY', 'REPOST', 'QUOTE', 'BOOKMARK', 'SHARE');

-- CreateEnum
CREATE TYPE "MaxLoreCategory" AS ENUM ('PUMP_MAX_PRESALE', 'PREDICTION_MARKET', 'MEME_COIN', 'PERSONALITY', 'WHATS_WORKING', 'WHATS_NOT_WORKING', 'PLATFORM_FEATURE', 'GENERAL');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('LIKE', 'REPLY', 'REPOST', 'QUOTE', 'MENTION', 'FOLLOW_LIVE', 'REMINDER_POST', 'NEW_FOLLOWER', 'SUBSCRIPTION_PAYMENT_FAILED', 'SUBSCRIPTION_RENEWAL_DUE');

-- CreateEnum
CREATE TYPE "OrgMemberStatus" AS ENUM ('ACTIVE', 'REMOVED');

-- CreateEnum
CREATE TYPE "OrgStatus" AS ENUM ('PENDING_PAYMENT', 'ACTIVE', 'PAST_DUE', 'CANCELED');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('STRIPE', 'SOLANA');

-- CreateEnum
CREATE TYPE "PostType" AS ENUM ('TEXT', 'PHOTO', 'VIDEO', 'MIXED');

-- CreateEnum
CREATE TYPE "PredictionBetStatus" AS ENUM ('OPEN', 'WON', 'LOST', 'REFUNDED');

-- CreateEnum
CREATE TYPE "PredictionCategory" AS ENUM ('POLITICS', 'CRYPTO', 'SPORTS', 'ENTERTAINMENT', 'TECH', 'CULTURE', 'GENERAL', 'FINANCE', 'GEOPOLITICS');

-- CreateEnum
CREATE TYPE "PredictionMarketType" AS ENUM ('BINARY', 'MULTI_OUTCOME', 'CRYPTO_MICRO', 'SPORTS');

-- CreateEnum
CREATE TYPE "PredictionStatus" AS ENUM ('SUGGESTED', 'REJECTED', 'OPEN', 'CLOSED', 'RESOLVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ReplyAudience" AS ENUM ('PUBLIC', 'FOLLOWERS', 'MENTIONED');

-- CreateEnum
CREATE TYPE "SpeakRequestKind" AS ENUM ('HAND', 'SPEAK');

-- CreateEnum
CREATE TYPE "SpeakRequestStatus" AS ENUM ('PENDING', 'PROMOTED', 'DISMISSED', 'CANCELED');

-- CreateEnum
CREATE TYPE "StreamMode" AS ENUM ('AUDIO', 'VIDEO');

-- CreateEnum
CREATE TYPE "StreamStatus" AS ENUM ('SCHEDULED', 'LIVE', 'ENDED');

-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('ACTIVE', 'PAST_DUE', 'CANCELED', 'EXPIRED', 'GRACE_PERIOD');

-- CreateEnum
CREATE TYPE "SuperChatMethod" AS ENUM ('USDC', 'CARD');

-- CreateEnum
CREATE TYPE "SuperChatStatus" AS ENUM ('PENDING', 'PAID', 'FAILED', 'REFUNDED');

-- CreateTable
CREATE TABLE "Affiliate" (
    "id" TEXT NOT NULL,
    "referrerId" TEXT NOT NULL,
    "referredId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Affiliate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AffiliatePayout" (
    "id" TEXT NOT NULL,
    "affiliateId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "payeeId" TEXT NOT NULL,
    "amountUsdCents" INTEGER NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "status" TEXT NOT NULL,
    "externalId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paidAt" TIMESTAMP(3),

    CONSTRAINT "AffiliatePayout_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BlacklistedHandle" (
    "id" TEXT NOT NULL,
    "handle" TEXT NOT NULL,
    "reason" TEXT,
    "addedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BlacklistedHandle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Bookmark" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Bookmark_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatMessage" (
    "id" TEXT NOT NULL,
    "streamId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CoHostInvite" (
    "id" TEXT NOT NULL,
    "streamId" TEXT NOT NULL,
    "invitedById" TEXT NOT NULL,
    "invitedUserId" TEXT NOT NULL,
    "status" "CoHostInviteStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "respondedAt" TIMESTAMP(3),

    CONSTRAINT "CoHostInvite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Conversation" (
    "id" TEXT NOT NULL,
    "pairKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConversationParticipant" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastReadAt" TIMESTAMP(3),

    CONSTRAINT "ConversationParticipant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DirectMessage" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DirectMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Follow" (
    "id" TEXT NOT NULL,
    "followerId" TEXT NOT NULL,
    "followingId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notifyOn" "FollowNotify" NOT NULL DEFAULT 'NONE',

    CONSTRAINT "Follow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Like" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "emoji" TEXT NOT NULL DEFAULT '❤️',

    CONSTRAINT "Like_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LinkedAccount" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "linkedUserId" TEXT NOT NULL,
    "refreshToken" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LinkedAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketEngagement" (
    "id" TEXT NOT NULL,
    "marketId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "MarketEngagementKind" NOT NULL,
    "caption" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketEngagement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaxLoreEntry" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "category" "MaxLoreCategory" NOT NULL DEFAULT 'GENERAL',
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "priority" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "sourceUrl" TEXT,
    "expiresAt" TIMESTAMP(3),
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MaxLoreEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MerchItem" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "imageUrl" TEXT,
    "priceUsdCents" INTEGER NOT NULL,
    "stripeProductId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MerchItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "type" "NotificationType" NOT NULL,
    "postId" TEXT,
    "streamId" TEXT,
    "read" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrgDiscountCode" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "percentOff" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "maxRedemptions" INTEGER,
    "redemptionCount" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3),
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrgDiscountCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrgWhitelistEntry" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "addedById" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrgWhitelistEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Organization" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "websiteUrl" TEXT,
    "badgeUrl" TEXT,
    "ownerId" TEXT NOT NULL,
    "status" "OrgStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
    "stripeCustomerId" TEXT,
    "stripeSubscriptionId" TEXT,
    "baseSubscriptionItem" TEXT,
    "seatSubscriptionItem" TEXT,
    "currentPeriodEnd" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Organization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrganizationMember" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" "OrgMemberStatus" NOT NULL DEFAULT 'ACTIVE',
    "addedById" TEXT,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "OrganizationMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "subscriptionId" TEXT,
    "amountUsdCents" INTEGER NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "externalId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PointGift" (
    "id" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "context" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PointGift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Post" (
    "id" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT,
    "type" "PostType" NOT NULL DEFAULT 'TEXT',
    "streamId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "parentPostId" TEXT,
    "quotedPostId" TEXT,
    "contentDisclosure" "ContentDisclosure" NOT NULL DEFAULT 'NONE',
    "editedAt" TIMESTAMP(3),
    "highlightedAt" TIMESTAMP(3),
    "pinnedAt" TIMESTAMP(3),
    "promotionalLabel" BOOLEAN NOT NULL DEFAULT false,
    "replyAudience" "ReplyAudience" NOT NULL DEFAULT 'PUBLIC',

    CONSTRAINT "Post_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PostMedia" (
    "id" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "thumbnailUrl" TEXT,
    "kind" TEXT NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "durationSec" INTEGER,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PostMedia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PredictionBet" (
    "id" TEXT NOT NULL,
    "marketId" TEXT NOT NULL,
    "outcomeId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "stakeUsdc" DECIMAL(20,6) NOT NULL,
    "priceAtBet" DECIMAL(8,6) NOT NULL,
    "shares" DECIMAL(20,6) NOT NULL,
    "status" "PredictionBetStatus" NOT NULL DEFAULT 'OPEN',
    "payoutUsdc" DECIMAL(20,6),
    "settledAt" TIMESTAMP(3),
    "txHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PredictionBet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PredictionMarket" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "conditionId" TEXT,
    "question" TEXT NOT NULL,
    "description" TEXT,
    "imageUrl" TEXT,
    "category" "PredictionCategory" NOT NULL DEFAULT 'GENERAL',
    "status" "PredictionStatus" NOT NULL DEFAULT 'SUGGESTED',
    "closesAt" TIMESTAMP(3) NOT NULL,
    "resolvesAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "volumeUsdc" DECIMAL(20,6) NOT NULL DEFAULT 0,
    "betCount" INTEGER NOT NULL DEFAULT 0,
    "liquidityUsdc" DECIMAL(20,6),
    "winningOutcomeId" TEXT,
    "streamId" TEXT,
    "createdById" TEXT NOT NULL,
    "resolverId" TEXT,
    "rejectedReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "marketType" "PredictionMarketType" NOT NULL DEFAULT 'BINARY',
    "heartCount" INTEGER NOT NULL DEFAULT 0,
    "bookmarkCount" INTEGER NOT NULL DEFAULT 0,
    "replyCount" INTEGER NOT NULL DEFAULT 0,
    "repostCount" INTEGER NOT NULL DEFAULT 0,
    "shareCount" INTEGER NOT NULL DEFAULT 0,
    "diamondRewardBase" INTEGER NOT NULL DEFAULT 0,
    "diamondRewardPerDollar" DECIMAL(8,2) NOT NULL DEFAULT 0,
    "marketNumber" SERIAL,

    CONSTRAINT "PredictionMarket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PredictionOutcome" (
    "id" TEXT NOT NULL,
    "marketId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "currentPrice" DECIMAL(8,6) NOT NULL DEFAULT 0.5,
    "volumeUsdc" DECIMAL(20,6) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sportsTeamColorHex" TEXT,
    "sportsTeamLogoUrl" TEXT,
    "sportsTeamName" TEXT,

    CONSTRAINT "PredictionOutcome_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PredictionPriceSnapshot" (
    "id" TEXT NOT NULL,
    "marketId" TEXT NOT NULL,
    "outcomeId" TEXT NOT NULL,
    "price" DECIMAL(8,6) NOT NULL,
    "volumeUsdc" DECIMAL(20,6) NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PredictionPriceSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Repost" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Repost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SpeakRequest" (
    "id" TEXT NOT NULL,
    "streamId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "SpeakRequestKind" NOT NULL,
    "status" "SpeakRequestStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "SpeakRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Stream" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "mode" "StreamMode" NOT NULL DEFAULT 'VIDEO',
    "status" "StreamStatus" NOT NULL DEFAULT 'SCHEDULED',
    "roomName" TEXT NOT NULL,
    "creatorId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "scheduledFor" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "backgroundUrl" TEXT,
    "recordingEnabled" BOOLEAN NOT NULL DEFAULT false,
    "recordingUrl" TEXT,
    "requestAccessRequired" BOOLEAN NOT NULL DEFAULT false,
    "superChatReceiverWallet" TEXT,
    "superChatsEnabled" BOOLEAN NOT NULL DEFAULT true,
    "tokenGateChain" TEXT,
    "tokenGateEnabled" BOOLEAN NOT NULL DEFAULT false,
    "tokenGateMinAmount" DOUBLE PRECISION,
    "tokenGateMint" TEXT,
    "charityWalletAddress" TEXT,
    "coPilotContext" TEXT,
    "coPilotEnabled" BOOLEAN NOT NULL DEFAULT false,
    "pinnedState" JSONB,

    CONSTRAINT "Stream_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StreamHeart" (
    "id" TEXT NOT NULL,
    "streamId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StreamHeart_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StreamHost" (
    "id" TEXT NOT NULL,
    "streamId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "slot" INTEGER NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leftAt" TIMESTAMP(3),

    CONSTRAINT "StreamHost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StreamReminder" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "streamId" TEXT NOT NULL,
    "postId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StreamReminder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Subscription" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'ACTIVE',
    "method" "PaymentMethod" NOT NULL,
    "externalId" TEXT,
    "currentPeriodStart" TIMESTAMP(3) NOT NULL,
    "currentPeriodEnd" TIMESTAMP(3) NOT NULL,
    "canceledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "gracePeriodEndsAt" TIMESTAMP(3),
    "renewalPromptedAt" TIMESTAMP(3),

    CONSTRAINT "Subscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SuperChat" (
    "id" TEXT NOT NULL,
    "streamId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "amountUsd" INTEGER NOT NULL,
    "message" TEXT NOT NULL,
    "method" "SuperChatMethod" NOT NULL,
    "status" "SuperChatStatus" NOT NULL DEFAULT 'PENDING',
    "txHash" TEXT,
    "stripePaymentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paidAt" TIMESTAMP(3),
    "creatorAmountCents" INTEGER NOT NULL DEFAULT 0,
    "platformAmountCents" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "SuperChat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "supabaseId" TEXT,
    "email" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "displayName" TEXT,
    "bio" TEXT,
    "avatarUrl" TEXT,
    "walletAddress" TEXT,
    "referralCode" TEXT NOT NULL,
    "referredByCode" TEXT,
    "isCreator" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "bannerUrl" TEXT,
    "bitcoinAddress" TEXT,
    "ethereumAddress" TEXT,
    "isAdmin" BOOLEAN NOT NULL DEFAULT false,
    "founderBadgeUrl" TEXT,
    "notifComments" BOOLEAN NOT NULL DEFAULT true,
    "notifFollowsLive" BOOLEAN NOT NULL DEFAULT true,
    "notifLikes" BOOLEAN NOT NULL DEFAULT true,
    "notifMentions" BOOLEAN NOT NULL DEFAULT true,
    "notifNewFollower" BOOLEAN NOT NULL DEFAULT true,
    "notifQuotes" BOOLEAN NOT NULL DEFAULT true,
    "notifReposts" BOOLEAN NOT NULL DEFAULT true,
    "websiteUrl" TEXT,
    "frozenAt" TIMESTAMP(3),
    "frozenById" TEXT,
    "isPrivate" BOOLEAN NOT NULL DEFAULT false,
    "dogecoinAddress" TEXT,
    "embeddedWalletAddress" TEXT,
    "canGiftPoints" BOOLEAN NOT NULL DEFAULT false,
    "isSystemAI" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Affiliate_code_idx" ON "Affiliate"("code" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "Affiliate_referredId_key" ON "Affiliate"("referredId" ASC);

-- CreateIndex
CREATE INDEX "Affiliate_referrerId_idx" ON "Affiliate"("referrerId" ASC);

-- CreateIndex
CREATE INDEX "AffiliatePayout_payeeId_status_idx" ON "AffiliatePayout"("payeeId" ASC, "status" ASC);

-- CreateIndex
CREATE INDEX "BlacklistedHandle_createdAt_idx" ON "BlacklistedHandle"("createdAt" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "BlacklistedHandle_handle_key" ON "BlacklistedHandle"("handle" ASC);

-- CreateIndex
CREATE INDEX "Bookmark_userId_createdAt_idx" ON "Bookmark"("userId" ASC, "createdAt" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "Bookmark_userId_postId_key" ON "Bookmark"("userId" ASC, "postId" ASC);

-- CreateIndex
CREATE INDEX "ChatMessage_streamId_createdAt_idx" ON "ChatMessage"("streamId" ASC, "createdAt" ASC);

-- CreateIndex
CREATE INDEX "CoHostInvite_invitedUserId_status_idx" ON "CoHostInvite"("invitedUserId" ASC, "status" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "CoHostInvite_streamId_invitedUserId_status_key" ON "CoHostInvite"("streamId" ASC, "invitedUserId" ASC, "status" ASC);

-- CreateIndex
CREATE INDEX "CoHostInvite_streamId_status_idx" ON "CoHostInvite"("streamId" ASC, "status" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_pairKey_key" ON "Conversation"("pairKey" ASC);

-- CreateIndex
CREATE INDEX "Conversation_updatedAt_idx" ON "Conversation"("updatedAt" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "ConversationParticipant_conversationId_userId_key" ON "ConversationParticipant"("conversationId" ASC, "userId" ASC);

-- CreateIndex
CREATE INDEX "ConversationParticipant_userId_idx" ON "ConversationParticipant"("userId" ASC);

-- CreateIndex
CREATE INDEX "DirectMessage_conversationId_createdAt_idx" ON "DirectMessage"("conversationId" ASC, "createdAt" ASC);

-- CreateIndex
CREATE INDEX "Follow_followerId_createdAt_idx" ON "Follow"("followerId" ASC, "createdAt" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "Follow_followerId_followingId_key" ON "Follow"("followerId" ASC, "followingId" ASC);

-- CreateIndex
CREATE INDEX "Follow_followingId_createdAt_idx" ON "Follow"("followingId" ASC, "createdAt" ASC);

-- CreateIndex
CREATE INDEX "Like_postId_emoji_idx" ON "Like"("postId" ASC, "emoji" ASC);

-- CreateIndex
CREATE INDEX "Like_postId_idx" ON "Like"("postId" ASC);

-- CreateIndex
CREATE INDEX "Like_userId_createdAt_idx" ON "Like"("userId" ASC, "createdAt" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "Like_userId_postId_key" ON "Like"("userId" ASC, "postId" ASC);

-- CreateIndex
CREATE INDEX "LinkedAccount_linkedUserId_idx" ON "LinkedAccount"("linkedUserId" ASC);

-- CreateIndex
CREATE INDEX "LinkedAccount_ownerId_idx" ON "LinkedAccount"("ownerId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "LinkedAccount_ownerId_linkedUserId_key" ON "LinkedAccount"("ownerId" ASC, "linkedUserId" ASC);

-- CreateIndex
CREATE INDEX "MarketEngagement_marketId_kind_idx" ON "MarketEngagement"("marketId" ASC, "kind" ASC);

-- CreateIndex
CREATE INDEX "MarketEngagement_userId_kind_idx" ON "MarketEngagement"("userId" ASC, "kind" ASC);

-- CreateIndex
CREATE INDEX "MarketEngagement_userId_marketId_idx" ON "MarketEngagement"("userId" ASC, "marketId" ASC);

-- CreateIndex
CREATE INDEX "MaxLoreEntry_category_updatedAt_idx" ON "MaxLoreEntry"("category" ASC, "updatedAt" ASC);

-- CreateIndex
CREATE INDEX "MaxLoreEntry_isActive_priority_idx" ON "MaxLoreEntry"("isActive" ASC, "priority" ASC);

-- CreateIndex
CREATE INDEX "MerchItem_active_createdAt_idx" ON "MerchItem"("active" ASC, "createdAt" ASC);

-- CreateIndex
CREATE INDEX "Notification_recipientId_createdAt_idx" ON "Notification"("recipientId" ASC, "createdAt" ASC);

-- CreateIndex
CREATE INDEX "Notification_recipientId_read_idx" ON "Notification"("recipientId" ASC, "read" ASC);

-- CreateIndex
CREATE INDEX "OrgDiscountCode_active_idx" ON "OrgDiscountCode"("active" ASC);

-- CreateIndex
CREATE INDEX "OrgDiscountCode_code_idx" ON "OrgDiscountCode"("code" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "OrgDiscountCode_code_key" ON "OrgDiscountCode"("code" ASC);

-- CreateIndex
CREATE INDEX "OrgWhitelistEntry_userId_idx" ON "OrgWhitelistEntry"("userId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "OrgWhitelistEntry_userId_key" ON "OrgWhitelistEntry"("userId" ASC);

-- CreateIndex
CREATE INDEX "Organization_ownerId_idx" ON "Organization"("ownerId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "Organization_slug_key" ON "Organization"("slug" ASC);

-- CreateIndex
CREATE INDEX "Organization_status_idx" ON "Organization"("status" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "Organization_stripeSubscriptionId_key" ON "Organization"("stripeSubscriptionId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "OrganizationMember_organizationId_userId_key" ON "OrganizationMember"("organizationId" ASC, "userId" ASC);

-- CreateIndex
CREATE INDEX "OrganizationMember_userId_status_idx" ON "OrganizationMember"("userId" ASC, "status" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "Payment_externalId_key" ON "Payment"("externalId" ASC);

-- CreateIndex
CREATE INDEX "Payment_userId_createdAt_idx" ON "Payment"("userId" ASC, "createdAt" ASC);

-- CreateIndex
CREATE INDEX "PointGift_recipientId_idx" ON "PointGift"("recipientId" ASC);

-- CreateIndex
CREATE INDEX "PointGift_senderId_createdAt_idx" ON "PointGift"("senderId" ASC, "createdAt" ASC);

-- CreateIndex
CREATE INDEX "Post_authorId_createdAt_idx" ON "Post"("authorId" ASC, "createdAt" ASC);

-- CreateIndex
CREATE INDEX "Post_createdAt_idx" ON "Post"("createdAt" ASC);

-- CreateIndex
CREATE INDEX "Post_parentPostId_createdAt_idx" ON "Post"("parentPostId" ASC, "createdAt" ASC);

-- CreateIndex
CREATE INDEX "Post_quotedPostId_idx" ON "Post"("quotedPostId" ASC);

-- CreateIndex
CREATE INDEX "Post_type_createdAt_idx" ON "Post"("type" ASC, "createdAt" ASC);

-- CreateIndex
CREATE INDEX "PostMedia_postId_position_idx" ON "PostMedia"("postId" ASC, "position" ASC);

-- CreateIndex
CREATE INDEX "PredictionBet_marketId_outcomeId_idx" ON "PredictionBet"("marketId" ASC, "outcomeId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "PredictionBet_txHash_key" ON "PredictionBet"("txHash" ASC);

-- CreateIndex
CREATE INDEX "PredictionBet_userId_status_idx" ON "PredictionBet"("userId" ASC, "status" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "PredictionMarket_conditionId_key" ON "PredictionMarket"("conditionId" ASC);

-- CreateIndex
CREATE INDEX "PredictionMarket_createdById_idx" ON "PredictionMarket"("createdById" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "PredictionMarket_marketNumber_key" ON "PredictionMarket"("marketNumber" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "PredictionMarket_slug_key" ON "PredictionMarket"("slug" ASC);

-- CreateIndex
CREATE INDEX "PredictionMarket_status_category_closesAt_idx" ON "PredictionMarket"("status" ASC, "category" ASC, "closesAt" ASC);

-- CreateIndex
CREATE INDEX "PredictionMarket_streamId_idx" ON "PredictionMarket"("streamId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "PredictionMarket_winningOutcomeId_key" ON "PredictionMarket"("winningOutcomeId" ASC);

-- CreateIndex
CREATE INDEX "PredictionOutcome_marketId_idx" ON "PredictionOutcome"("marketId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "PredictionOutcome_marketId_order_key" ON "PredictionOutcome"("marketId" ASC, "order" ASC);

-- CreateIndex
CREATE INDEX "PredictionPriceSnapshot_marketId_capturedAt_idx" ON "PredictionPriceSnapshot"("marketId" ASC, "capturedAt" ASC);

-- CreateIndex
CREATE INDEX "PredictionPriceSnapshot_marketId_outcomeId_capturedAt_idx" ON "PredictionPriceSnapshot"("marketId" ASC, "outcomeId" ASC, "capturedAt" ASC);

-- CreateIndex
CREATE INDEX "Repost_postId_createdAt_idx" ON "Repost"("postId" ASC, "createdAt" ASC);

-- CreateIndex
CREATE INDEX "Repost_userId_createdAt_idx" ON "Repost"("userId" ASC, "createdAt" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "Repost_userId_postId_key" ON "Repost"("userId" ASC, "postId" ASC);

-- CreateIndex
CREATE INDEX "SpeakRequest_streamId_status_idx" ON "SpeakRequest"("streamId" ASC, "status" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "SpeakRequest_streamId_userId_kind_status_key" ON "SpeakRequest"("streamId" ASC, "userId" ASC, "kind" ASC, "status" ASC);

-- CreateIndex
CREATE INDEX "Stream_creatorId_idx" ON "Stream"("creatorId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "Stream_roomName_key" ON "Stream"("roomName" ASC);

-- CreateIndex
CREATE INDEX "Stream_status_startedAt_idx" ON "Stream"("status" ASC, "startedAt" ASC);

-- CreateIndex
CREATE INDEX "StreamHeart_senderId_idx" ON "StreamHeart"("senderId" ASC);

-- CreateIndex
CREATE INDEX "StreamHeart_streamId_idx" ON "StreamHeart"("streamId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "StreamHeart_streamId_senderId_key" ON "StreamHeart"("streamId" ASC, "senderId" ASC);

-- CreateIndex
CREATE INDEX "StreamHost_streamId_idx" ON "StreamHost"("streamId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "StreamHost_streamId_slot_key" ON "StreamHost"("streamId" ASC, "slot" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "StreamHost_streamId_userId_key" ON "StreamHost"("streamId" ASC, "userId" ASC);

-- CreateIndex
CREATE INDEX "StreamReminder_streamId_idx" ON "StreamReminder"("streamId" ASC);

-- CreateIndex
CREATE INDEX "StreamReminder_userId_idx" ON "StreamReminder"("userId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "StreamReminder_userId_streamId_key" ON "StreamReminder"("userId" ASC, "streamId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_externalId_key" ON "Subscription"("externalId" ASC);

-- CreateIndex
CREATE INDEX "Subscription_status_gracePeriodEndsAt_idx" ON "Subscription"("status" ASC, "gracePeriodEndsAt" ASC);

-- CreateIndex
CREATE INDEX "Subscription_userId_status_idx" ON "Subscription"("userId" ASC, "status" ASC);

-- CreateIndex
CREATE INDEX "SuperChat_senderId_idx" ON "SuperChat"("senderId" ASC);

-- CreateIndex
CREATE INDEX "SuperChat_streamId_status_createdAt_idx" ON "SuperChat"("streamId" ASC, "status" ASC, "createdAt" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "User_bitcoinAddress_key" ON "User"("bitcoinAddress" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "User_dogecoinAddress_key" ON "User"("dogecoinAddress" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "User_embeddedWalletAddress_key" ON "User"("embeddedWalletAddress" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "User_ethereumAddress_key" ON "User"("ethereumAddress" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "User_referralCode_key" ON "User"("referralCode" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "User_supabaseId_key" ON "User"("supabaseId" ASC);

-- CreateIndex
CREATE INDEX "User_username_idx" ON "User"("username" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "User_username_key" ON "User"("username" ASC);

-- CreateIndex
CREATE INDEX "User_walletAddress_idx" ON "User"("walletAddress" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "User_walletAddress_key" ON "User"("walletAddress" ASC);

-- AddForeignKey
ALTER TABLE "Affiliate" ADD CONSTRAINT "Affiliate_referredId_fkey" FOREIGN KEY ("referredId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Affiliate" ADD CONSTRAINT "Affiliate_referrerId_fkey" FOREIGN KEY ("referrerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AffiliatePayout" ADD CONSTRAINT "AffiliatePayout_affiliateId_fkey" FOREIGN KEY ("affiliateId") REFERENCES "Affiliate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AffiliatePayout" ADD CONSTRAINT "AffiliatePayout_payeeId_fkey" FOREIGN KEY ("payeeId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AffiliatePayout" ADD CONSTRAINT "AffiliatePayout_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BlacklistedHandle" ADD CONSTRAINT "BlacklistedHandle_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bookmark" ADD CONSTRAINT "Bookmark_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bookmark" ADD CONSTRAINT "Bookmark_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_streamId_fkey" FOREIGN KEY ("streamId") REFERENCES "Stream"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoHostInvite" ADD CONSTRAINT "CoHostInvite_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoHostInvite" ADD CONSTRAINT "CoHostInvite_invitedUserId_fkey" FOREIGN KEY ("invitedUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoHostInvite" ADD CONSTRAINT "CoHostInvite_streamId_fkey" FOREIGN KEY ("streamId") REFERENCES "Stream"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationParticipant" ADD CONSTRAINT "ConversationParticipant_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationParticipant" ADD CONSTRAINT "ConversationParticipant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DirectMessage" ADD CONSTRAINT "DirectMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DirectMessage" ADD CONSTRAINT "DirectMessage_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Follow" ADD CONSTRAINT "Follow_followerId_fkey" FOREIGN KEY ("followerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Follow" ADD CONSTRAINT "Follow_followingId_fkey" FOREIGN KEY ("followingId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Like" ADD CONSTRAINT "Like_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Like" ADD CONSTRAINT "Like_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LinkedAccount" ADD CONSTRAINT "LinkedAccount_linkedUserId_fkey" FOREIGN KEY ("linkedUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LinkedAccount" ADD CONSTRAINT "LinkedAccount_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketEngagement" ADD CONSTRAINT "MarketEngagement_marketId_fkey" FOREIGN KEY ("marketId") REFERENCES "PredictionMarket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketEngagement" ADD CONSTRAINT "MarketEngagement_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaxLoreEntry" ADD CONSTRAINT "MaxLoreEntry_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaxLoreEntry" ADD CONSTRAINT "MaxLoreEntry_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_streamId_fkey" FOREIGN KEY ("streamId") REFERENCES "Stream"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrgDiscountCode" ADD CONSTRAINT "OrgDiscountCode_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrgWhitelistEntry" ADD CONSTRAINT "OrgWhitelistEntry_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrgWhitelistEntry" ADD CONSTRAINT "OrgWhitelistEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Organization" ADD CONSTRAINT "Organization_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationMember" ADD CONSTRAINT "OrganizationMember_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationMember" ADD CONSTRAINT "OrganizationMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PointGift" ADD CONSTRAINT "PointGift_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PointGift" ADD CONSTRAINT "PointGift_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Post" ADD CONSTRAINT "Post_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Post" ADD CONSTRAINT "Post_parentPostId_fkey" FOREIGN KEY ("parentPostId") REFERENCES "Post"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Post" ADD CONSTRAINT "Post_quotedPostId_fkey" FOREIGN KEY ("quotedPostId") REFERENCES "Post"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PostMedia" ADD CONSTRAINT "PostMedia_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PredictionBet" ADD CONSTRAINT "PredictionBet_marketId_fkey" FOREIGN KEY ("marketId") REFERENCES "PredictionMarket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PredictionBet" ADD CONSTRAINT "PredictionBet_outcomeId_fkey" FOREIGN KEY ("outcomeId") REFERENCES "PredictionOutcome"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PredictionBet" ADD CONSTRAINT "PredictionBet_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PredictionMarket" ADD CONSTRAINT "PredictionMarket_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PredictionMarket" ADD CONSTRAINT "PredictionMarket_resolverId_fkey" FOREIGN KEY ("resolverId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PredictionMarket" ADD CONSTRAINT "PredictionMarket_streamId_fkey" FOREIGN KEY ("streamId") REFERENCES "Stream"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PredictionMarket" ADD CONSTRAINT "PredictionMarket_winningOutcomeId_fkey" FOREIGN KEY ("winningOutcomeId") REFERENCES "PredictionOutcome"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PredictionOutcome" ADD CONSTRAINT "PredictionOutcome_marketId_fkey" FOREIGN KEY ("marketId") REFERENCES "PredictionMarket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PredictionPriceSnapshot" ADD CONSTRAINT "PredictionPriceSnapshot_marketId_fkey" FOREIGN KEY ("marketId") REFERENCES "PredictionMarket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PredictionPriceSnapshot" ADD CONSTRAINT "PredictionPriceSnapshot_outcomeId_fkey" FOREIGN KEY ("outcomeId") REFERENCES "PredictionOutcome"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Repost" ADD CONSTRAINT "Repost_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Repost" ADD CONSTRAINT "Repost_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpeakRequest" ADD CONSTRAINT "SpeakRequest_streamId_fkey" FOREIGN KEY ("streamId") REFERENCES "Stream"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpeakRequest" ADD CONSTRAINT "SpeakRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Stream" ADD CONSTRAINT "Stream_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StreamHeart" ADD CONSTRAINT "StreamHeart_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StreamHeart" ADD CONSTRAINT "StreamHeart_streamId_fkey" FOREIGN KEY ("streamId") REFERENCES "Stream"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StreamHost" ADD CONSTRAINT "StreamHost_streamId_fkey" FOREIGN KEY ("streamId") REFERENCES "Stream"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StreamHost" ADD CONSTRAINT "StreamHost_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StreamReminder" ADD CONSTRAINT "StreamReminder_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StreamReminder" ADD CONSTRAINT "StreamReminder_streamId_fkey" FOREIGN KEY ("streamId") REFERENCES "Stream"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StreamReminder" ADD CONSTRAINT "StreamReminder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SuperChat" ADD CONSTRAINT "SuperChat_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SuperChat" ADD CONSTRAINT "SuperChat_streamId_fkey" FOREIGN KEY ("streamId") REFERENCES "Stream"("id") ON DELETE CASCADE ON UPDATE CASCADE;

