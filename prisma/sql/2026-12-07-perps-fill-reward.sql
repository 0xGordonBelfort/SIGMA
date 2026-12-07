-- 2026-12-07-perps-fill-reward.sql — the perps fill ledger: one row per venue
-- trade of a perps fill that earned diamonds.
--
-- ⛔ NOT APPLIED. Show it to the founder; apply only on an explicit yes, one
-- statement at a time, with row counts before and after. NEVER via
-- `prisma db push`.
--
-- Founder rule (2026-10-16): additive only. One new table and two new
-- indexes; nothing existing is altered, dropped, truncated or deleted. Every
-- statement is IF NOT EXISTS, so a re-run is a no-op.
--
-- WHY (founder 2026-12-07, on what a perps fill earns on the test network):
-- "Internal testers keep every diamond they earned on testnet. Balances carry
-- over to mainnet at migration — no reset for the team helping build this."
-- A kept diamond needs a record of its own: the venue's test network is not
-- Sigma's to keep, and the points engine otherwise recomputes everything from
-- rows it can read.
--
-- WHAT A ROW IS: one trade the venue reports for a tester's own perps
-- account, read by the server (src/lib/perps/fillRewards.ts; the rule is
-- src/features/perps/fillLedger.ts).
--   userId       CASCADE — a deleted account takes its rows with it.
--   role         'TRADER' today. A second role waits on who the founder's
--                "pair creator" is.
--   network      'testnet' | 'mainnet': where it was earned. Nothing reads it
--                to discount a row; it is the record.
--   account      the perps account the trade is on (lowercase 0x…): the
--                user's embedded wallet at the time of the credit.
--   tid, oid     the venue's id of the trade and of this side's order. The
--                trade id is shared by BOTH sides of a trade (the maker's row
--                and the taker's carry the same one), so it names a fill only
--                together with the account.
--   notionalUsd  price × size, to the millionth, rounded down.
--   amount       diamonds, to the millionth, at the rate in force when it was
--                written. It is never recomputed: a later change of the rate
--                does not restate it.
--   filledAt     the venue's time of the trade.
-- A balance is FLOOR(SUM(amount)) over a user's rows (src/lib/points.ts).
-- Rows are only ever inserted: nothing in the app updates or deletes one.
--
-- UNTIL THIS IS APPLIED the table does not exist, and the three readers are
-- each written to degrade:
--   • POST /api/perps/fills/credit answers 503 LEDGER_UNAVAILABLE; the fill's
--     animation then runs without a figure, as it does today.
--   • The points engine's perps term reads nothing and asks again ten
--     minutes later, so balances, the leaderboard and the nav rank are as
--     they are now.
--   • Nothing else selects it.
--
--   npx prisma db execute --file ./prisma/sql/2026-12-07-perps-fill-reward.sql --schema ./prisma/schema.prisma
--
-- Names follow Prisma's generator exactly (schema.prisma model
-- PerpsFillReward). Timestamps are TIMESTAMP(3) to match Prisma's DateTime.

-- ── S1 · the table ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "PerpsFillReward" (
  "id"          TEXT           NOT NULL,
  "userId"      TEXT           NOT NULL,
  "role"        TEXT           NOT NULL,
  "network"     TEXT           NOT NULL,
  "account"     TEXT           NOT NULL,
  "tid"         BIGINT         NOT NULL,
  "oid"         BIGINT         NOT NULL,
  "coin"        TEXT           NOT NULL,
  "side"        TEXT           NOT NULL,
  "notionalUsd" DECIMAL(24, 6) NOT NULL,
  "amount"      DECIMAL(24, 6) NOT NULL,
  "filledAt"    TIMESTAMP(3)   NOT NULL,
  "createdAt"   TIMESTAMP(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PerpsFillReward_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PerpsFillReward_userId_fkey" FOREIGN KEY ("userId")
    REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- ── S2 · one account's side of a venue trade is credited once per role ───────
-- (Changed 2026-12-07 before anything was applied: the first draft keyed on
-- the trade id alone, which would have let only ONE of two testers who trade
-- against each other be credited.)
CREATE UNIQUE INDEX IF NOT EXISTS "PerpsFillReward_network_account_tid_role_key"
  ON "PerpsFillReward"("network", "account", "tid", "role");

-- ── S3 · a user's rows, for the balance and for a day's sum ──────────────────
CREATE INDEX IF NOT EXISTS "PerpsFillReward_userId_filledAt_idx"
  ON "PerpsFillReward"("userId", "filledAt");
