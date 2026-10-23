-- 2026-10-23-post-quoted-market.sql — the thesis market a post shares
-- (founder correction 2026-10-23: "New thesis markets auto-share to the
-- timeline, can be shared into rooms").
-- NOT YET APPLIED — flagged to the founder with the beta-pass report.
--
-- WHAT IT IS FOR: a Post could quote another post (quotedPostId) or a token
-- (quotedLaunchMint) but not a market. quotedMarketId is the loose string
-- id of a PredictionMarket row (a thesis market: tokenMint set), resolved
-- by the post shaper the way quotedLaunchMint is — no FK, so a deleted
-- market leaves the post standing with its card gone, like a launch would.
--
-- schema.prisma declares the column (the beta pass commit "Thesis markets
-- are their own surface"). Until this file is applied, EVERY Post read that
-- selects default scalars fails with P2022 — the For You feed, profile
-- posts, replies, post detail, search, the posts-by-token tab, clips'
-- posts — i.e. the whole timeline. Apply this BEFORE deploying that commit.
--
--   npx prisma db execute --file ./prisma/sql/2026-10-23-post-quoted-market.sql --schema ./prisma/schema.prisma
--
-- ADDITIVE ONLY: one NULLABLE column on an existing table (metadata-only,
-- no rewrite) and one index. No ALTER of an existing column, no
-- DROP/TRUNCATE/DELETE/UPDATE. Idempotent: IF NOT EXISTS.
-- Names follow Prisma's generator exactly, so `prisma migrate diff` stays
-- clean after application.

ALTER TABLE "Post" ADD COLUMN IF NOT EXISTS "quotedMarketId" TEXT;

CREATE INDEX IF NOT EXISTS "Post_quotedMarketId_idx" ON "Post"("quotedMarketId");
