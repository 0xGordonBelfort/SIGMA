-- Callout hearts — the engagement loop on the DEX drawer's Callouts panel.
--
-- ⚠️ APPLY WITH `prisma db execute`, NEVER `migrate deploy` / `migrate dev`.
-- This database has no `_prisma_migrations` table, so the migrate commands
-- would try to baseline it and are unsafe here permanently.
--
-- Additive only: one nullable-safe column with a default, and one new table.
-- Every statement is idempotent.

-- Denormalized counter, written in the same transaction as the heart row.
ALTER TABLE "Callout" ADD COLUMN IF NOT EXISTS "heartCount" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS "CalloutHeart" (
    "id"         TEXT NOT NULL,
    "calloutId"  TEXT NOT NULL,
    "userId"     TEXT NOT NULL,
    "hourBucket" INTEGER NOT NULL,
    "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CalloutHeart_pkey" PRIMARY KEY ("id")
);

-- The in-DB backstop for one-heart-per-hour. NOT the authority — a rolling
-- window under an advisory lock is (see the route); this catches same-bucket
-- races that slip past it.
CREATE UNIQUE INDEX IF NOT EXISTS "CalloutHeart_calloutId_userId_hourBucket_key"
    ON "CalloutHeart" ("calloutId", "userId", "hourBucket");

CREATE INDEX IF NOT EXISTS "CalloutHeart_calloutId_userId_createdAt_idx"
    ON "CalloutHeart" ("calloutId", "userId", "createdAt");
CREATE INDEX IF NOT EXISTS "CalloutHeart_userId_createdAt_idx"
    ON "CalloutHeart" ("userId", "createdAt");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'CalloutHeart_calloutId_fkey'
    ) THEN
        ALTER TABLE "CalloutHeart"
            ADD CONSTRAINT "CalloutHeart_calloutId_fkey"
            FOREIGN KEY ("calloutId") REFERENCES "Callout"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'CalloutHeart_userId_fkey'
    ) THEN
        ALTER TABLE "CalloutHeart"
            ADD CONSTRAINT "CalloutHeart_userId_fkey"
            FOREIGN KEY ("userId") REFERENCES "User"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END
$$;
