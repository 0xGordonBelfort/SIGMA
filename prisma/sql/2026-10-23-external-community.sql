-- 2026-10-23-external-community.sql — a community for a token Sigma did not
-- launch (founder 2026-10-23, beta item 21: "Fully expanded trading modal
-- on non-Sigma-launched tokens still shows join community. Swap to create
-- community, ungated — anyone can create. Community is a marketing surface,
-- not a security boundary.").
-- NOT YET APPLIED — flagged to the founder with the beta-pass report.
--
-- WHAT IT IS FOR: Community proper is keyed to a TokenLaunch (launchId NOT
-- NULL) and carries the holder gate, so an external pair cannot have one
-- without corrupting the launch pipeline. ExternalCommunity is the open-room
-- counterpart: one row per mint, created by anyone signed in, its c-<mint>
-- room readable and writable by any signed-in user, moderated by its creator
-- (bans scoped community:<mint> like every room). Nothing is gated.
--
-- schema.prisma declares this table (the beta pass commit "Trading modal:
-- create community on non-Sigma tokens"). Until this file is applied, the
-- table does not exist (P2021), and that reaches further than the external
-- rows themselves: /c/[mint] queries it for EVERY mint that is not a
-- TokenLaunch — the 46 demo community cards and the pre-launch rooms fall
-- through that lookup first — so each of those pages 500s; the rooms API's
-- community branch and the bans route turn every "no Community row" 404
-- into a 500 (ChatRoom reads a 404 as "no backend" and a 500 as an error).
-- A Sigma launch's own community page and room are untouched: their branch
-- runs first and never selects this table. Apply this BEFORE deploying.
--
--   npx prisma db execute --file ./prisma/sql/2026-10-23-external-community.sql --schema ./prisma/schema.prisma
--
-- ADDITIVE ONLY: one new table, its unique key, one index and one FK. No
-- ALTER of an existing table or column, no DROP/TRUNCATE/DELETE/UPDATE.
-- Idempotent: IF NOT EXISTS, and the FK is guarded. Names follow Prisma's
-- generator exactly, so `prisma migrate diff` stays clean after application.

CREATE TABLE IF NOT EXISTS "ExternalCommunity" (
  "id"          TEXT NOT NULL,
  "mint"        TEXT NOT NULL,
  "chain"       TEXT NOT NULL,
  "name"        TEXT NOT NULL,
  "ticker"      TEXT NOT NULL,
  "imageUrl"    TEXT,
  "createdById" TEXT NOT NULL,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ExternalCommunity_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ExternalCommunity_mint_key"
  ON "ExternalCommunity"("mint");

CREATE INDEX IF NOT EXISTS "ExternalCommunity_createdById_idx"
  ON "ExternalCommunity"("createdById");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ExternalCommunity_createdById_fkey'
  ) THEN
    ALTER TABLE "ExternalCommunity"
      ADD CONSTRAINT "ExternalCommunity_createdById_fkey"
      FOREIGN KEY ("createdById") REFERENCES "User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
