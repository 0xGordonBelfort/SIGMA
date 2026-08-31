-- Batched image rendering for generative collections (Item 2).
--
-- ADDITIVE ONLY. CREATE ... IF NOT EXISTS / ADD COLUMN IF NOT EXISTS, guarded
-- enum + FK creation, no DROP, no TRUNCATE, no DELETE. Re-running is a no-op.
-- Applied with `prisma db execute`, never `prisma db push`.

DO $$ BEGIN
  CREATE TYPE "RenderJobStatus" AS ENUM ('QUEUED', 'RUNNING', 'FAILED', 'COMPLETE', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "Collection"
  ADD COLUMN IF NOT EXISTS "imagesRendered" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "renderSize"     INTEGER NOT NULL DEFAULT 512;

CREATE TABLE IF NOT EXISTS "RenderJob" (
  "id"             TEXT NOT NULL,
  "collectionId"   TEXT NOT NULL,
  "status"         "RenderJobStatus" NOT NULL DEFAULT 'QUEUED',
  "totalPieces"    INTEGER NOT NULL,
  "renderedPieces" INTEGER NOT NULL DEFAULT 0,
  "pageSize"       INTEGER NOT NULL DEFAULT 100,
  "nextIndex"      INTEGER NOT NULL DEFAULT 0,
  "lastError"      TEXT,
  "attempts"       INTEGER NOT NULL DEFAULT 0,
  "startedAt"      TIMESTAMP(3),
  "finishedAt"     TIMESTAMP(3),
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RenderJob_pkey" PRIMARY KEY ("id")
);

-- A page size of zero would make the worker take an empty slice forever and
-- report progress that never moves; an unbounded one would put an arbitrary
-- number of composites in a single serverless invocation.
DO $$ BEGIN
  ALTER TABLE "RenderJob"
    ADD CONSTRAINT "RenderJob_pageSize_sane_ck" CHECK ("pageSize" BETWEEN 1 AND 1000);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Progress cannot exceed the total it is measured against, and neither may go
-- negative. A progress bar past 100% is a symptom of double-counting a page.
DO $$ BEGIN
  ALTER TABLE "RenderJob"
    ADD CONSTRAINT "RenderJob_progress_bounded_ck" CHECK (
      "renderedPieces" >= 0 AND "totalPieces" >= 0 AND "renderedPieces" <= "totalPieces"
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS "RenderJob_status_createdAt_idx"
  ON "RenderJob" ("status", "createdAt");
CREATE INDEX IF NOT EXISTS "RenderJob_collectionId_idx"
  ON "RenderJob" ("collectionId");

-- ONE ACTIVE JOB PER COLLECTION, and PARTIAL for the same reason
-- MarketDispute's is: a plain unique on (collectionId, status) would stop a
-- collection that had ever FAILED a render from ever being retried. Only
-- QUEUED/RUNNING are constrained; finished jobs accumulate as history.
CREATE UNIQUE INDEX IF NOT EXISTS "RenderJob_one_active_per_collection_uq"
  ON "RenderJob" ("collectionId") WHERE "status" IN ('QUEUED', 'RUNNING');

DO $$ BEGIN
  ALTER TABLE "RenderJob"
    ADD CONSTRAINT "RenderJob_collectionId_fkey" FOREIGN KEY ("collectionId")
    REFERENCES "Collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- The worker pages through pieces still missing art, ordered by index. Without
-- this it is a full scan of up to 10,000 rows on every page.
CREATE INDEX IF NOT EXISTS "GeneratedItem_collectionId_index_idx"
  ON "GeneratedItem" ("collectionId", "index");
