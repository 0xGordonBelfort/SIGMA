-- 2026-10-19-room-ban.sql — the room ban list behind real Ban (and Kick's
-- "can't just rejoin" rule) in community, frat and collection chat rooms.
--
-- ⚠️ NOT APPLIED. Hand-written, shown to the founder statement by statement
-- (2026-10-19: "Start that schema on this branch too, but don't run it —
-- show me the exact statements first"), and run only on the founder's go.
-- Nothing in this build ran it, and no code reads the table yet: Warn / Kick
-- / Ban stay hidden on real rooms until this is applied AND the moderation
-- server path ships. Apply it BEFORE that code deploys:
--
--   npx prisma db execute --file ./prisma/sql/2026-10-19-room-ban.sql --schema ./prisma/schema.prisma
--   npx prisma generate
--
-- Read-only check afterwards:
--   SELECT to_regclass('"RoomBan"');
--
-- WHY HAND-WRITTEN: `prisma db push` is permanently retired on this database.
--
-- ADDITIVE ONLY: one new table, two indexes, one guarded foreign key. NO
-- DROP, TRUNCATE, DELETE, UPDATE or RENAME, and no ALTER of an existing
-- table. Unbanning sets "liftedAt"; a ban row is never deleted.
--
-- Idempotent: safe to re-run. Every statement is IF NOT EXISTS or guarded.
--
-- "scope" is the CANONICAL room, not the raw room key, so an alias key
-- (sq-<id> and s-<id> both name frat <id>) cannot dodge a ban:
--   community:<mint> | frat:<fratId> | collection:<collectionId>
--
-- NAMES ARE LOAD-BEARING — they match what schema.prisma implies
-- (RoomBan_pkey, RoomBan_scope_userId_key, RoomBan_userId_idx,
-- RoomBan_userId_fkey), so Prisma's view and this file never disagree.
--
-- NOT IN THIS FILE, on purpose (founder: flag it separately): the room's
-- moderation NOTICE ("@x was warned by an admin", seen by everyone) needs
-- two columns on "RoomMessage". They are proposed on their own in
-- 2026-10-19-room-message-moderation.sql.

BEGIN;

CREATE TABLE IF NOT EXISTS "RoomBan" (
  "id"         TEXT NOT NULL,
  "scope"      TEXT NOT NULL,
  "userId"     TEXT NOT NULL,
  "bannedById" TEXT NOT NULL,
  "reason"     TEXT,
  "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "liftedAt"   TIMESTAMP(3),
  CONSTRAINT "RoomBan_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "RoomBan_scope_userId_key" ON "RoomBan" ("scope", "userId");

CREATE INDEX IF NOT EXISTS "RoomBan_userId_idx" ON "RoomBan" ("userId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RoomBan_userId_fkey') THEN
    ALTER TABLE "RoomBan"
      ADD CONSTRAINT "RoomBan_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

COMMIT;
