-- Clip → backing Post link.
--
-- Clips lived outside the social graph: a Clip row is not a Post, so quoting,
-- reposting, replying and liking a clip had nothing to write against. The reel
-- faked those actions locally and lost them on reload.
--
-- Rather than build a parallel ClipComment / ClipRepost world, every clip now
-- owns a real timeline Post (type VIDEO, one PostMedia row for the video) and
-- that post IS the engagement target — clips reuse the entire existing social
-- stack (/api/posts/[id]/repost, /comments, /like, quotedPostId).
--
-- Nullable + ON DELETE SET NULL:
--   • clips created before this rollout have no backing post until
--     `npx tsx scripts/backfill-clip-posts.ts` runs (the reel degrades to a
--     read-only card meanwhile — the client already gates on clip.postId);
--   • deleting the post must not delete the clip (the video keeps playing in
--     the reel), it just detaches engagement.

-- AlterTable
ALTER TABLE "Clip" ADD COLUMN     "postId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Clip_postId_key" ON "Clip"("postId");

-- AddForeignKey
ALTER TABLE "Clip" ADD CONSTRAINT "Clip_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE SET NULL ON UPDATE CASCADE;
