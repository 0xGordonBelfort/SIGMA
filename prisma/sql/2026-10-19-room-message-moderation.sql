-- 2026-10-19-room-message-moderation.sql — the room's moderation notice and
-- the chat send's client id. Flagged separately from the room-ban file on
-- the founder's ask (2026-10-19), then approved on its own (2026-10-20:
-- "The RoomMessage moderation columns are fine as well; the clientId
-- addition is smart, include it in that same file"). Applied 2026-10-20.
--
-- WHAT IT IS FOR: a moderation NOTICE in the room ("@x was warned by an
-- admin", "@x was removed from the chat") that every viewer and the target
-- actually see. Today a room message cannot be marked as a system line, so
-- Warn has nowhere honest to land (a plain message authored by the admin
-- would read as the admin speaking, and the target could reply-quote it).
-- Without these columns, Ban and Kick can still be real (RoomBan); only the
-- public notice is missing.
--
-- WHAT "clientId" IS FOR: the id the sender's device gives a chat send, so
-- the server's row can be matched to the send that made it exactly, instead
-- of by text and time (src/lib/chat/sendModel.ts). Nullable: every existing
-- row, and every send from a client that does not set it, stays NULL.
--
-- schema.prisma declares these columns only once this file has been applied:
-- declaring a column the database lacks would break every RoomMessage read
-- (P2022).
--
--   npx prisma db execute --file ./prisma/sql/2026-10-19-room-message-moderation.sql --schema ./prisma/schema.prisma
--
-- ADDITIVE ONLY: three NULLABLE columns on an existing table, no default (a
-- metadata-only change in Postgres — no table rewrite), no ALTER of an
-- existing column, no DROP/TRUNCATE/DELETE/UPDATE, no index.
-- NULL "kind" = an ordinary chat message (every existing row).
-- Idempotent: IF NOT EXISTS.

BEGIN;

-- NULL = a normal message; 'warn' | 'kick' | 'ban' = a moderation notice.
-- Only the moderation PATCH writes it; the message POST never accepts it.
ALTER TABLE "RoomMessage" ADD COLUMN IF NOT EXISTS "kind" TEXT;

-- The user the notice is about. A plain column, not a relation, like
-- "replyToId".
ALTER TABLE "RoomMessage" ADD COLUMN IF NOT EXISTS "targetUserId" TEXT;

-- The sending device's id for this message (see above).
ALTER TABLE "RoomMessage" ADD COLUMN IF NOT EXISTS "clientId" TEXT;

COMMIT;
