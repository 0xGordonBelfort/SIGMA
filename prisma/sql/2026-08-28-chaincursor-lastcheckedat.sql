-- ChainCursor.lastCheckedAt — watcher liveness, separate from progress.
-- Founder 2026-08-28. Apply with `prisma db execute` (NEVER migrate
-- deploy/dev against this project).
--
-- 100% ADDITIVE. One nullable column on one table, so every existing row
-- stays valid with no backfill. NULL is meaningful here and must not be
-- defaulted: it means "never stamped", which is exactly what is true of
-- every row written before this column existed.

ALTER TABLE "ChainCursor" ADD COLUMN IF NOT EXISTS "lastCheckedAt" TIMESTAMP(3);
