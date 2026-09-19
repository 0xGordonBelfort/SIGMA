-- 2026-08-30-indexes.sql — three ADDITIVE indexes. Apply with `prisma db
-- execute` (NEVER `migrate dev` / `migrate deploy` — this repo has no
-- _prisma_migrations table; see 001-wallet.sql:8-10. NEVER `db push` either:
-- 004-multichain-tables.sql:10-18 documents that db push against this database
-- would DROP live PredictionMarket columns).
--
--   npx prisma db execute --file ./prisma/sql/2026-08-30-indexes.sql \
--     --schema ./prisma/schema.prisma
--
-- 100% ADDITIVE. No DROP, no DELETE, no TRUNCATE, no ALTER, no data touched.
-- Idempotent (IF NOT EXISTS on all three) — safe to re-run.
--
-- ⚠️ NOT `CONCURRENTLY`. Verified empirically against this database on
-- 2026-08-30 with prisma 5.22.0: a db-execute file containing MORE THAN ONE
-- statement runs inside an implicit transaction block (a bare `LOCK TABLE`
-- succeeded), and `CREATE INDEX CONCURRENTLY` cannot run there. A single-
-- statement file does NOT (the same LOCK raised 25P01) — so CONCURRENTLY would
-- require three separate files and three invocations. It buys nothing here:
-- live row counts on 2026-08-30 were TokenLaunch = 0, Alert = 0,
-- LedgerEntry = 70, so each build is sub-millisecond and the SHARE lock (which
-- blocks writers, never readers) is held for microseconds. The multi-statement
-- form is also ATOMIC: if any one statement fails, none of the three land.

-- ── 1. M25 — /api/terminal/board's default (trending) tab sorts every poll ──
-- src/app/api/terminal/board/route.ts:74-79 issues
--   WHERE status IN ('LIVE','GRADUATED')
--   ORDER BY "volume24hUsd" DESC NULLS LAST, "createdAt" DESC
--   LIMIT 100
-- Confirmed against a live EXPLAIN (2026-08-30), not against a comment: the
-- plan is a Bitmap Index Scan on "TokenLaunch_status_kind_createdAt_idx"
-- (status only) feeding an explicit
--   Sort Key: "volume24hUsd" DESC NULLS LAST, "createdAt" DESC.
-- The two existing composite indexes are (status, kind, volume24hUsd) and
-- (status, kind, createdAt): `kind` sits in position 2 and the board has no
-- kind predicate, so neither can emit ordered rows.
--
-- ⚠️ The NULLS LAST is load-bearing and is exactly why this cannot live in
-- schema.prisma: Prisma can express `sort: Desc` but NOT nulls placement, and
-- Postgres defaults DESC to NULLS FIRST. An @@index in the schema would build
-- the WRONG index under the same name and a later `db push` would silently
-- replace this one with it.
CREATE INDEX IF NOT EXISTS "TokenLaunch_board_trending_idx"
  ON "TokenLaunch" ("status", "volume24hUsd" DESC NULLS LAST, "createdAt" DESC);

-- ── 2. The Alert dedupe constraint the code says is missing ────────────────
-- prisma/schema.prisma:1445-1449 and src/app/api/alerts/route.ts:133-140 both
-- name the same tuple. Live duplicate check on 2026-08-30: 0 duplicate groups,
-- 0 excess rows (the table is empty), so CREATE UNIQUE INDEX cannot fail on
-- pre-existing data.
--
-- ⚠️ PARTIAL, and the predicate is not decoration. route.ts:141-151 dedupes
-- with `status: { in: ["ARMED","DISABLED"] }`, and src/lib/alerts.ts:312 parks
-- a fired non-repeat alert at TRIGGERED. An UNCONDITIONAL unique index would
-- therefore be STRICTER than the application: re-arming a fired alert from the
-- bell would findFirst-miss the TRIGGERED row, reach the uncaught
-- prisma.alert.create at route.ts:175, and raise P2002 as a 500. This
-- predicate matches the application's own dedupe exactly, so it closes the
-- documented concurrent-create race and adds no new refusal.
-- (Prisma cannot express a partial unique index — same reason
-- "Wallet_one_primary_per_user_chain" lives in 001-wallet.sql.)
CREATE UNIQUE INDEX IF NOT EXISTS "Alert_active_condition_key"
  ON "Alert" ("userId", "subjectKind", "subjectId", "metric", "direction", "threshold")
  WHERE "status" IN ('ARMED', 'DISABLED');

-- ── 3. LedgerBalanceDrift's aggregate over the append-only journal ─────────
-- OPS.md:174-183. "LedgerBalanceDrift" (003-ledger.sql:94-115) sums
--   CASE WHEN "direction" = 'DEBIT' THEN "amountMicroUsd" ELSE -"amountMicroUsd" END
-- GROUP BY "accountId" over the whole of "LedgerEntry", on EVERY money request
-- (solvencyBlock, in front of POST /api/withdrawals and POST
-- /api/intents/quote). Live EXPLAIN today: Seq Scan + HashAggregate.
-- Existing indexes on the table are LedgerEntry_pkey(id),
-- LedgerEntry_transferId_idx and LedgerEntry_accountId_createdAt_idx — the
-- last shares the leading key but carries neither summed column, so it cannot
-- serve an index-only scan. This one is additive to it, NOT a duplicate, and
-- neither makes the other redundant.
-- (Prisma cannot express INCLUDE / covering indexes.)
CREATE INDEX IF NOT EXISTS "LedgerEntry_drift_covering_idx"
  ON "LedgerEntry" ("accountId") INCLUDE ("direction", "amountMicroUsd");
