-- Composer "Save to drafts" persistence.
--
-- A DEDICATED table, not a Post.isDraft flag: every timeline/feed query
-- would otherwise need a `where: { isDraft: false }` filter on each read.
-- Media is not round-tripped yet (CreatePostModal uploads on publish), so a
-- draft stores its text + quote references only.

-- CreateTable
CREATE TABLE "PostDraft" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "body" TEXT,
    "quotedPostId" TEXT,
    "quotedLaunchMint" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PostDraft_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
-- Backs GET /api/drafts: the caller's drafts, newest-updated first.
CREATE INDEX "PostDraft_userId_updatedAt_idx" ON "PostDraft"("userId", "updatedAt");

-- AddForeignKey
ALTER TABLE "PostDraft" ADD CONSTRAINT "PostDraft_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
