-- 2026-10-24-dex-rocket.sql — the DEX screener's 🚀 rocket ledger (founder
-- 2026-10-24: "the server write should not drift" — a rocket must count
-- toward the real rank and diamond systems the way cue-card hearts got a
-- server path, not only the in-session footer counter).
-- NOT YET APPLIED — flagged to the founder with the commit that adds it.
--
-- WHAT IT IS FOR: one row per (user, token) — the rocket the user fired on a
-- DEX row. The UNIQUE key is the founder's "one rocket per user per token
-- (the button stays lit)" rule, enforced by the database rather than by a
-- read-then-write. The token is the screener's own identity for a market row
-- (MarketToken's chain + tokenAddress; EVM addresses stored lowercase).
-- `creatorId` is stamped at write time from the token's TokenLaunch: the
-- Sigma user who launched it, or NULL when Sigma did not launch the token
-- (Bitcoin, any external pair) or the rocketer IS the creator. NULL is the
-- creator allocation zeroed, recorded on the row. The points engine
-- (src/lib/points.ts computeGatedEngagementPoints) reads this table for both
-- sides: the rocketer's diamond, and the creator's when creatorId is set.
--
-- schema.prisma declares this table (the commit "DEX rocket: a real server
-- write"). Until this file is applied the table does not exist (P2021), and
-- the blast radius is exactly three readers, each written to degrade:
--   • POST /api/dex-rockets answers 503 LEDGER_UNAVAILABLE, and the screener
--     rolls the rocket back (count, lit state and the footer's +1) — so on
--     beta a rocket animates and then un-lights instead of sticking.
--   • GET /api/dex-rockets answers empty counts (every row reads 0, unlit).
--   • The points engine's rocket query is `.catch`ed to zero, so profile
--     points, the leaderboard scan and the left-nav rank keep working.
-- Nothing else selects it. Apply this BEFORE relying on rockets on beta.
--
--   npx prisma db execute --file ./prisma/sql/2026-10-24-dex-rocket.sql --schema ./prisma/schema.prisma
--
-- ADDITIVE ONLY: one new table, its unique key, two indexes and two FKs. No
-- ALTER of an existing table or column, no DROP/TRUNCATE/DELETE/UPDATE.
-- Idempotent: IF NOT EXISTS, and each FK is guarded. Names follow Prisma's
-- generator exactly, so `prisma migrate diff` stays clean after application.

CREATE TABLE IF NOT EXISTS "DexRocket" (
  "id"           TEXT NOT NULL,
  "userId"       TEXT NOT NULL,
  "chain"        TEXT NOT NULL,
  "tokenAddress" TEXT NOT NULL,
  "creatorId"    TEXT,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DexRocket_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "DexRocket_userId_chain_tokenAddress_key"
  ON "DexRocket"("userId", "chain", "tokenAddress");

CREATE INDEX IF NOT EXISTS "DexRocket_chain_tokenAddress_idx"
  ON "DexRocket"("chain", "tokenAddress");

CREATE INDEX IF NOT EXISTS "DexRocket_creatorId_createdAt_idx"
  ON "DexRocket"("creatorId", "createdAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'DexRocket_userId_fkey'
  ) THEN
    ALTER TABLE "DexRocket"
      ADD CONSTRAINT "DexRocket_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'DexRocket_creatorId_fkey'
  ) THEN
    ALTER TABLE "DexRocket"
      ADD CONSTRAINT "DexRocket_creatorId_fkey"
      FOREIGN KEY ("creatorId") REFERENCES "User"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
