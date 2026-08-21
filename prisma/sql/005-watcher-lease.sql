-- 005-watcher-lease.sql — single-writer lease for the sidecar watchers.
--
-- Additive: one new table, nothing else touched. Idempotent, transactional.
--
--   npx prisma db execute --file ./prisma/sql/005-watcher-lease.sql --schema ./prisma/schema.prisma
--
-- WHY THIS REPLACES A pg ADVISORY LOCK
-- Advisory locks die with their SESSION. Prisma pools connections and
-- reconnects on an idle timeout or a network blip — Supabase's direct endpoint
-- recycles idle connections routinely — so the lock silently vanished while the
-- process kept running. The watcher's liveness check correctly treated that as
-- fatal and exited, which made it unrunnable as a long-lived sidecar: it died
-- within a tick or two, every time, observed live.
--
-- A lease row is durable state rather than session state. It survives
-- reconnects, and a crashed holder is reclaimed by EXPIRY instead of by a human
-- noticing.

BEGIN;

CREATE TABLE IF NOT EXISTS "WatcherLease" (
    "name" TEXT NOT NULL,
    "holder" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "WatcherLease_pkey" PRIMARY KEY ("name")
);

COMMIT;
