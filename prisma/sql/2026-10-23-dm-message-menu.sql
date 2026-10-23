-- 2026-10-23-dm-message-menu.sql — the Telegram-style message menu on DMs
-- (founder 2026-10-23, beta item 2: reply, pin, delete, emoji reactions,
-- "matching backend chats in communities, frats, and pre-launches").
-- NOT YET APPLIED — flagged to the founder with the beta-pass report.
--
-- WHAT IT IS FOR: DirectMessage gets the same three nullable columns
-- RoomMessage carries (replyToId / pinnedAt / deletedAt; see
-- 2026-10-19-room-message-moderation.sql for the shape), plus a reaction
-- table. Room-chat reactions live in localStorage today — only the reactor
-- sees them — which is not acceptable for a DM between two real people, so
-- DM reactions are rows: one per (message, user, emoji), a second tap
-- deletes it.
--
-- schema.prisma declares these objects (the beta pass commit "DMs: the
-- Telegram-style message menu"). Until this file is applied, every
-- DirectMessage read that selects the new columns fails with P2022. That
-- is NOT only the thread: GET /api/conversations (the inbox list — its
-- `messages: { take: 1 }` preview is a default select) 500s on every DM
-- page load, as does the thread route and the single-message GET. The
-- admin page and admin user search select explicit columns and survive.
-- Apply this BEFORE deploying that commit — a build of HEAD against a
-- database without it has no working inbox.
--
--   npx prisma db execute --file ./prisma/sql/2026-10-23-dm-message-menu.sql --schema ./prisma/schema.prisma
--
-- ADDITIVE ONLY: three NULLABLE columns on an existing table (a
-- metadata-only change in Postgres — no table rewrite), one index on that
-- table, one new table with its unique key, index and two FKs. No ALTER of
-- an existing column, no DROP/TRUNCATE/DELETE/UPDATE. Every existing
-- DirectMessage row reads as an ordinary, unpinned, undeleted message.
-- Idempotent: IF NOT EXISTS throughout, and the FKs are guarded.
-- Names follow Prisma's generator exactly, so `prisma migrate diff` stays
-- clean after application.

ALTER TABLE "DirectMessage"
  ADD COLUMN IF NOT EXISTS "replyToId" TEXT,
  ADD COLUMN IF NOT EXISTS "pinnedAt"  TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "DirectMessage_conversationId_pinnedAt_idx"
  ON "DirectMessage"("conversationId", "pinnedAt");

CREATE TABLE IF NOT EXISTS "DirectMessageReaction" (
  "id"        TEXT NOT NULL,
  "messageId" TEXT NOT NULL,
  "userId"    TEXT NOT NULL,
  "emoji"     TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DirectMessageReaction_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "DirectMessageReaction_messageId_userId_emoji_key"
  ON "DirectMessageReaction"("messageId", "userId", "emoji");

CREATE INDEX IF NOT EXISTS "DirectMessageReaction_messageId_idx"
  ON "DirectMessageReaction"("messageId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'DirectMessageReaction_messageId_fkey'
  ) THEN
    ALTER TABLE "DirectMessageReaction"
      ADD CONSTRAINT "DirectMessageReaction_messageId_fkey"
      FOREIGN KEY ("messageId") REFERENCES "DirectMessage"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'DirectMessageReaction_userId_fkey'
  ) THEN
    ALTER TABLE "DirectMessageReaction"
      ADD CONSTRAINT "DirectMessageReaction_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
