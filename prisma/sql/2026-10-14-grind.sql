-- 2026-10-14-grind.sql — the X grind pipeline tables.
-- Spec: X_AUTHORIZATION_SPEC.md §4.
--
-- ✅ APPLIED to the project database — verified 2026-10-17 by a read-only
--    catalog query: GrindHashtag, GrindScore, XPostObservation and
--    XAccountLink all exist. (This banner said "NOT YET APPLIED" until then;
--    it was stale.) On a database where it has NOT run (a fresh environment),
--    /api/grind/cron/pull probes with pgTableExistsStrict and answers
--    200 {skipped:"NOT_MIGRATED"}; the commands below are for that case.
--
--   npx prisma db execute --file ./prisma/sql/2026-10-14-grind.sql --schema ./prisma/schema.prisma
--   npx prisma generate
--
-- WHY HAND-WRITTEN: `prisma db push` is permanently retired on this database
-- (it reads the hand-written partial indexes and CHECK constraints this schema
-- does not carry as drift, and proposes to DROP them). Purely additive DDL,
-- nothing dropped.
--
-- Idempotent: safe to re-run. Every statement is IF NOT EXISTS or guarded.
--
-- NAMES ARE LOAD-BEARING — they match what schema.prisma implies, or the next
-- push sees the object as missing and creates a duplicate.

-- ── Enums ────────────────────────────────────────────────────────────────
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'GrindKind') THEN
    CREATE TYPE "GrindKind" AS ENUM ('PRESALE', 'COLLECTION', 'MARKETING');
  END IF;
END $$;

-- ── XAccountLink — the 1:1 binding (spec §3.4) ───────────────────────────
CREATE TABLE IF NOT EXISTS "XAccountLink" (
  "id"         TEXT NOT NULL,
  "userId"     TEXT NOT NULL,
  "xUserId"    TEXT NOT NULL,
  "handle"     TEXT NOT NULL,
  "linkedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "unlinkedAt" TIMESTAMP(3),
  CONSTRAINT "XAccountLink_pkey" PRIMARY KEY ("id")
);

-- BOTH directions unique, and only one of them is the anti-sybil direction.
--   userId  unique → one X account per Sigma account (the stated answer)
--   xUserId unique → one Sigma account per X account. THIS is the one that
--     stops a single X account grinding for twenty Sigma accounts.
-- Enforced here and not in application code because the check-then-insert
-- race is live under concurrent OAuth callbacks.
CREATE UNIQUE INDEX IF NOT EXISTS "XAccountLink_userId_key"  ON "XAccountLink"("userId");
-- Deliberately NOT partial on unlinkedAt: the uniqueness must survive an
-- unlink, or the laundering vector in §3.5 reopens.
CREATE UNIQUE INDEX IF NOT EXISTS "XAccountLink_xUserId_key" ON "XAccountLink"("xUserId");
CREATE INDEX IF NOT EXISTS "XAccountLink_xUserId_unlinkedAt_idx"
  ON "XAccountLink"("xUserId", "unlinkedAt");

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'XAccountLink_userId_fkey'
  ) THEN
    ALTER TABLE "XAccountLink"
      ADD CONSTRAINT "XAccountLink_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- ── GrindHashtag — the registry the pull iterates (spec §5.1) ────────────
CREATE TABLE IF NOT EXISTS "GrindHashtag" (
  "id"           TEXT NOT NULL,
  "tag"          TEXT NOT NULL,
  "mint"         TEXT,
  "collectionId" TEXT,
  "kind"         "GrindKind" NOT NULL,
  "firstSeenAt"  TIMESTAMP(3),
  "registeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "activeFrom"   TIMESTAMP(3) NOT NULL,
  "activeUntil"  TIMESTAMP(3) NOT NULL,
  "lastPulledAt" TIMESTAMP(3),
  "lastCursor"   TEXT,
  CONSTRAINT "GrindHashtag_pkey" PRIMARY KEY ("id")
);

-- Load-bearing: two launches sharing a hashtag makes the even split incoherent.
CREATE UNIQUE INDEX IF NOT EXISTS "GrindHashtag_tag_key" ON "GrindHashtag"("tag");
-- Covers the due-tags scan: WHERE activeUntil > now() ORDER BY lastPulledAt.
CREATE INDEX IF NOT EXISTS "GrindHashtag_activeUntil_lastPulledAt_idx"
  ON "GrindHashtag"("activeUntil", "lastPulledAt");

-- ── XPostObservation — the local archive (spec §5.1) ─────────────────────
-- Rows exist for X users with no Sigma account. METRICS ONLY, NEVER CONTENT.
CREATE TABLE IF NOT EXISTS "XPostObservation" (
  "id"              TEXT NOT NULL,
  "xPostId"         TEXT NOT NULL,
  "xAuthorId"       TEXT NOT NULL,
  "postedAt"        TIMESTAMP(3) NOT NULL,
  "tags"            TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "sigmaTagCount"   INTEGER NOT NULL,
  "replyCount"      INTEGER NOT NULL,
  "impressionCount" INTEGER NOT NULL,
  "likeCount"       INTEGER NOT NULL,
  "metricsAt"       TIMESTAMP(3) NOT NULL,
  "frozenAt"        TIMESTAMP(3),
  CONSTRAINT "XPostObservation_pkey" PRIMARY KEY ("id")
);

-- The idempotency key for the deliberate 1h window overlap between pulls.
CREATE UNIQUE INDEX IF NOT EXISTS "XPostObservation_xPostId_key"
  ON "XPostObservation"("xPostId");
CREATE INDEX IF NOT EXISTS "XPostObservation_xAuthorId_postedAt_idx"
  ON "XPostObservation"("xAuthorId", "postedAt");
-- Covers the refresh scan: posts younger than the freeze horizon (§6.4).
CREATE INDEX IF NOT EXISTS "XPostObservation_postedAt_frozenAt_idx"
  ON "XPostObservation"("postedAt", "frozenAt");

-- ── GrindScore — the materialized leaderboard (spec §6.5) ────────────────
CREATE TABLE IF NOT EXISTS "GrindScore" (
  "id"         TEXT NOT NULL,
  "tag"        TEXT NOT NULL,
  "xAuthorId"  TEXT NOT NULL,
  "userId"     TEXT,
  "score"      DECIMAL(65,30) NOT NULL,
  "postCount"  INTEGER NOT NULL,
  "computedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GrindScore_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "GrindScore_tag_xAuthorId_key"
  ON "GrindScore"("tag", "xAuthorId");
-- Covers the leaderboard read: WHERE tag = $1 ORDER BY score DESC.
CREATE INDEX IF NOT EXISTS "GrindScore_tag_score_idx"
  ON "GrindScore"("tag", "score" DESC);
-- Covers the retroactive attribution UPDATE and "my rank" reads.
CREATE INDEX IF NOT EXISTS "GrindScore_userId_idx" ON "GrindScore"("userId");

-- NOTE: GrindScore.userId carries NO foreign key, deliberately. Rows are
-- written for X authors who have no Sigma account at all, and the column is
-- filled in later by the backfill in §6.6. A FK would be satisfied by every
-- row that has a userId and irrelevant to every row that does not, while
-- making the nullable-by-design state look like a missing constraint.
