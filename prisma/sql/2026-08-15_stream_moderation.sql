-- Live room moderation: server-side force-mute + persistent per-space bans.
--
-- ⚠️ APPLY WITH `prisma db execute`, NEVER `migrate deploy` / `migrate dev`.
-- This database has no `_prisma_migrations` table, so the migrate commands
-- would try to baseline it and are unsafe here permanently.
--
-- Additive only: one nullable column and one new table. Nothing is dropped,
-- rewritten or backfilled, and every statement is idempotent, so re-running
-- this file is a no-op rather than an error.

-- 1. Durable force-mute flag on a speaker's host row. NULL = not muted, which
--    is what every existing row gets, so behaviour is unchanged until a
--    moderator actually mutes someone.
ALTER TABLE "StreamHost" ADD COLUMN IF NOT EXISTS "mutedAt" TIMESTAMP(3);

-- 2. Per-space ban list. Consulted by the join-time token gate.
CREATE TABLE IF NOT EXISTS "StreamBan" (
    "id"         TEXT NOT NULL,
    "streamId"   TEXT NOT NULL,
    "userId"     TEXT NOT NULL,
    "bannedById" TEXT NOT NULL,
    "reason"     TEXT,
    "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StreamBan_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "StreamBan_streamId_userId_key"
    ON "StreamBan" ("streamId", "userId");
CREATE INDEX IF NOT EXISTS "StreamBan_streamId_idx" ON "StreamBan" ("streamId");
CREATE INDEX IF NOT EXISTS "StreamBan_userId_idx"   ON "StreamBan" ("userId");

-- 3. Foreign keys. ADD CONSTRAINT has no IF NOT EXISTS before PG 16, so each
--    one is guarded by a catalog lookup instead.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'StreamBan_streamId_fkey'
    ) THEN
        ALTER TABLE "StreamBan"
            ADD CONSTRAINT "StreamBan_streamId_fkey"
            FOREIGN KEY ("streamId") REFERENCES "Stream"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'StreamBan_userId_fkey'
    ) THEN
        ALTER TABLE "StreamBan"
            ADD CONSTRAINT "StreamBan_userId_fkey"
            FOREIGN KEY ("userId") REFERENCES "User"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END
$$;
