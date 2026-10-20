-- 2026-10-19-room-message-moderation.sql — FLAGGED SEPARATELY, NOT APPROVED.
--
-- ⚠️ NOT APPLIED, and NOT part of the approved room-ban change. The founder
-- asked (2026-10-19) for the "RoomMessage" moderation field to be flagged on
-- its own rather than bundled with "RoomBan". This file exists so the exact
-- statements can be reviewed; it runs only on a separate, explicit go.
--
-- WHAT IT IS FOR: a moderation NOTICE in the room ("@x was warned by an
-- admin", "@x was removed from the chat") that every viewer and the target
-- actually see. Today a room message cannot be marked as a system line, so
-- Warn has nowhere honest to land (a plain message authored by the admin
-- would read as the admin speaking, and the target could reply-quote it).
-- Without these columns, Ban and Kick can still be real (RoomBan); only the
-- public notice is missing.
--
-- schema.prisma does NOT declare these columns yet, on purpose: declaring a
-- column the database lacks would break every RoomMessage read (P2022).
-- They are added to the model in the same change that applies this file.
--
--   npx prisma db execute --file ./prisma/sql/2026-10-19-room-message-moderation.sql --schema ./prisma/schema.prisma
--
-- ADDITIVE ONLY: two NULLABLE columns on an existing table, no default
-- rewrite, no ALTER of an existing column, no DROP/TRUNCATE/DELETE/UPDATE.
-- NULL "kind" = an ordinary chat message (every existing row).
-- Idempotent: IF NOT EXISTS.

BEGIN;

-- NULL = a normal message; 'warn' | 'kick' | 'ban' = a moderation notice.
-- Only the moderation PATCH writes it; the message POST never accepts it.
ALTER TABLE "RoomMessage" ADD COLUMN IF NOT EXISTS "kind" TEXT;

-- The user the notice is about. A plain column, not a relation, like
-- "replyToId".
ALTER TABLE "RoomMessage" ADD COLUMN IF NOT EXISTS "targetUserId" TEXT;

COMMIT;
