-- Catch-up migration: captures schema changes that were previously applied to
-- the shared dev database with `prisma db push` but never written as a
-- migration, so a FRESH environment provisioned via `prisma migrate deploy`
-- ends up matching the dev DB. Covers: Community + CommunityMembership models,
-- Post.feedScore/feedScoredAt (+ index), Stream.showTradingViewDefault.
--
-- IMPORTANT — the dev DB already has all of this (db push), so mark this
-- migration applied there WITHOUT re-running it (re-running would error on the
-- existing objects):
--     npx prisma migrate resolve --applied 20260703000000_add_communities_and_feed_score
--
-- Before trusting it on a fresh env, verify it fully closes the drift — with a
-- shadow DB available this should print NOTHING:
--     npx prisma migrate diff \
--       --from-migrations ./prisma/migrations \
--       --to-schema-datamodel ./prisma/schema.prisma \
--       --shadow-database-url "$SHADOW_DATABASE_URL" --script
-- If it prints SQL, replace the body below with that output (it is the
-- authoritative diff) and re-verify.

-- AlterTable — feed scoring columns on Post
ALTER TABLE "Post" ADD COLUMN     "feedScore" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN     "feedScoredAt" TIMESTAMP(3);

-- AlterTable — default live-room view on Stream
ALTER TABLE "Stream" ADD COLUMN     "showTradingViewDefault" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable — Community (1:1 with TokenLaunch)
CREATE TABLE "Community" (
    "id" TEXT NOT NULL,
    "launchId" TEXT NOT NULL,
    "gateMint" TEXT NOT NULL,
    "minHoldRaw" BIGINT NOT NULL DEFAULT 0,
    "memberCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Community_pkey" PRIMARY KEY ("id")
);

-- CreateTable — CommunityMembership
CREATE TABLE "CommunityMembership" (
    "id" TEXT NOT NULL,
    "communityId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommunityMembership_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Post_feedScore_idx" ON "Post"("feedScore");

-- CreateIndex
CREATE UNIQUE INDEX "Community_launchId_key" ON "Community"("launchId");

-- CreateIndex
CREATE UNIQUE INDEX "CommunityMembership_communityId_userId_key" ON "CommunityMembership"("communityId", "userId");

-- CreateIndex
CREATE INDEX "CommunityMembership_userId_idx" ON "CommunityMembership"("userId");

-- AddForeignKey
ALTER TABLE "Community" ADD CONSTRAINT "Community_launchId_fkey" FOREIGN KEY ("launchId") REFERENCES "TokenLaunch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommunityMembership" ADD CONSTRAINT "CommunityMembership_communityId_fkey" FOREIGN KEY ("communityId") REFERENCES "Community"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommunityMembership" ADD CONSTRAINT "CommunityMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
