-- 2026-11-13-platform-audit-additive.sql — the schema items from the
-- 2026-11-12 platform audit (FIXES.md), ADDITIVE ONLY.
--
-- ✅ APPLIED 2026-11-13 on the founder's go: 22 statements, one at a time,
-- row counts and the @max row hash identical after every statement.
-- Founder rule (2026-11-13): new tables, new columns, new enum values and new
-- indexes only. Nothing dropped, truncated, deleted or rewritten; no existing
-- column changed. Every statement is IF NOT EXISTS, so a re-run is a no-op.
--
-- Run one statement at a time (the indexes in §8 use CONCURRENTLY, which
-- cannot run inside a transaction), with row counts taken before and after.
--
-- EXCLUDED: F085-schema-followup. It makes three existing columns nullable
-- and drops and re-creates their foreign keys, so it is not additive.
--
-- Checked against the live DB 2026-11-13 (Postgres 17.6): every referenced
-- table exists with text ids; none of the new tables, enum values, indexes or
-- User."usernameChangedAt" exists yet.

-- §1 F142 — org lapse notification type
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'ORG_SUBSCRIPTION_LAPSED';

-- §2 F131 — follow requests for private accounts
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'FOLLOW_REQUEST';
CREATE TABLE IF NOT EXISTS "FollowRequest" (
  "id" TEXT PRIMARY KEY,
  "requesterId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "targetId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "FollowRequest_requesterId_targetId_key" ON "FollowRequest"("requesterId", "targetId");
CREATE INDEX IF NOT EXISTS "FollowRequest_targetId_createdAt_idx" ON "FollowRequest"("targetId", "createdAt");

-- §3 F061 — leaving a frat sticks
CREATE TABLE IF NOT EXISTS "FratOptOut" (
  "id" TEXT PRIMARY KEY,
  "fratId" TEXT NOT NULL REFERENCES "Frat"("id") ON DELETE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "FratOptOut_fratId_userId_key" ON "FratOptOut"("fratId", "userId");
CREATE INDEX IF NOT EXISTS "FratOptOut_userId_idx" ON "FratOptOut"("userId");

-- §4 F132 — released @handles are reserved; rename cooldown
CREATE TABLE IF NOT EXISTS "HandleReservation" (
  "handle" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "releasedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reservedUntil" TIMESTAMP(3) NOT NULL
);
CREATE INDEX IF NOT EXISTS "HandleReservation_userId_idx" ON "HandleReservation"("userId");
-- Nullable, no default: Postgres adds it as metadata only, no row is rewritten.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "usernameChangedAt" TIMESTAMP(3);

-- §5 F075 — durable NFT offer book
CREATE TABLE IF NOT EXISTS "MarketOffer" (
  "id" TEXT PRIMARY KEY,
  "collectionId" TEXT NOT NULL REFERENCES "Collection"("id") ON DELETE CASCADE,
  "bidderUserId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "scope" TEXT NOT NULL CHECK ("scope" IN ('collection', 'trait', 'item')),
  "traitKey" TEXT,
  "itemIndex" INTEGER,
  "priceMicroUsd" BIGINT NOT NULL CHECK ("priceMicroUsd" > 0),
  "quantity" INTEGER NOT NULL DEFAULT 1 CHECK ("quantity" >= 1),
  "remaining" INTEGER NOT NULL CHECK ("remaining" >= 0),
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "cancelledAt" TIMESTAMP(3)
);
CREATE INDEX IF NOT EXISTS "MarketOffer_collection_open_idx" ON "MarketOffer"("collectionId", "status", "expiresAt");
CREATE INDEX IF NOT EXISTS "MarketOffer_bidder_idx" ON "MarketOffer"("bidderUserId");

-- §6 F076 — merch orders. ON DELETE RESTRICT on purpose: a paid order is a
-- payment record and must not vanish with the buyer or the item.
CREATE TABLE IF NOT EXISTS "MerchOrder" (
  "id" TEXT PRIMARY KEY,
  "itemId" TEXT NOT NULL REFERENCES "MerchItem"("id") ON DELETE RESTRICT,
  "buyerUserId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT,
  "method" TEXT NOT NULL CHECK ("method" IN ('CARD', 'USDC')),
  "amountUsdCents" INTEGER NOT NULL CHECK ("amountUsdCents" > 0),
  "stripeSessionId" TEXT UNIQUE,
  "txSig" TEXT UNIQUE,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "paidAt" TIMESTAMP(3)
);
CREATE INDEX IF NOT EXISTS "MerchOrder_buyer_idx" ON "MerchOrder"("buyerUserId");

-- §7 F230 — saved pre-sale / NFT whitelists
CREATE TABLE IF NOT EXISTS "ManagedWhitelistEntry" (
  "id" TEXT PRIMARY KEY,
  "ownerUserId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "scope" TEXT NOT NULL CHECK ("scope" IN ('presale', 'collection')),
  "subjectKey" TEXT NOT NULL,
  "username" TEXT NOT NULL,
  "position" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "ManagedWhitelistEntry_scope_subjectKey_username_key" ON "ManagedWhitelistEntry"("scope", "subjectKey", "username");
CREATE INDEX IF NOT EXISTS "ManagedWhitelistEntry_ownerUserId_scope_idx" ON "ManagedWhitelistEntry"("ownerUserId", "scope");

-- §8 F141 — indexes for the hot cron scans (outside any transaction)
CREATE INDEX CONCURRENTLY IF NOT EXISTS "CreatorSubscription_status_currentPeriodEnd_idx" ON "CreatorSubscription"("status", "currentPeriodEnd");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Subscription_kind_status_currentPeriodEnd_idx" ON "Subscription"("kind", "status", "currentPeriodEnd");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "XPostObservation_tags_gin_idx" ON "XPostObservation" USING GIN ("tags");
