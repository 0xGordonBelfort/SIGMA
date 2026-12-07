-- 2026-12-07-perps-fill-ledger.sql — the perps fill ledger: one row per venue
-- trade of a perps fill that earned diamonds.
--
-- ✅ APPLIED 2026-12-07 to the live database (the one sigmadex.io reads;
-- PostgreSQL 17.6), on the founder's yes of that day ("Approve both") for the
-- two statements exactly as they stand below, by the procedure below, each
-- run once: step 0 clear (all four NULL), S1, read-backs a, b and c as
-- described there, S2, the three indexes as described there. No row was
-- inserted. They were sent by a script through the app's own database
-- client, not typed into an editor: S1 in a transaction of its own, after
-- SET LOCAL lock_timeout = '3s' (so that it would give up, instead of
-- holding writes to "User" behind it, had the lock not come); everything
-- else that script sent was a read.
-- DO NOT RUN IT THERE AGAIN (S1 would fail: the table exists).
-- Any OTHER database is given it only on the founder's yes, by the same
-- procedure. NEVER via `prisma db push`.
--
-- (The founder's first yes of 2026-12-07, "Approve them", was for an earlier
-- draft of three statements, for a table called "PerpsFillReward". That draft
-- was NOT run: its key was wrong (see the key's note in S1). What was applied
-- differs from it: the table's NAME, five more columns (px, sz, dir, hash,
-- venueRow), another key, the key INSIDE the table's own statement (so there
-- are two statements, not three), and no IF NOT EXISTS on the table. The
-- second yes was for the statements as they stand here.)
--
-- WHY THE NAME CHANGED. Two earlier drafts of this file exist in the
-- branch's history (commits d6cf54d0 and 2953db5e, as
-- prisma/sql/2026-12-07-perps-fill-reward.sql), each headed "apply only on an
-- explicit yes", each for a table "PerpsFillReward" with fewer columns and a
-- narrower key, every statement IF NOT EXISTS. Run by mistake against a table
-- of THAT name, a draft's table statement would be skipped without an error
-- and its key added as a second, narrower unique index, which could never be
-- dropped and would silently refuse rows this code is right to write. Under
-- this name a draft can only make a table of its own that nothing reads.
--
-- Founder rule (2026-10-16): additive only. One new table, with its key, and
-- one new index; nothing existing is altered, dropped, truncated or deleted.
--
-- ONCE THE TABLE EXISTS ITS SHAPE IS FOR KEEPS under that rule: a column can
-- be added later but old rows cannot be given what was not kept, and a
-- unique key can be joined by a tighter one but never dropped for a looser
-- one. That is why the row keeps the venue's own figures and its whole row,
-- and why the key is the wide one.
--
-- ── HOW TO APPLY IT ─────────────────────────────────────────────────────────
-- One statement at a time, in this order, in the database's own SQL editor
-- (or psql). Do NOT run the file as a whole (`prisma db execute --file`
-- sends it as one script and says only "Script executed successfully": it
-- cannot show what each statement did).
--
-- 0. BEFORE S1, read-only. One row of four NAMED columns:
--      SELECT to_regclass('public."PerpsFillLedger"')                                       AS the_table,
--             to_regclass('public."PerpsFillLedger_network_account_tid_filledAt_role_key"') AS the_key,
--             to_regclass('public."PerpsFillLedger_userId_filledAt_idx"')                   AS user_idx,
--             to_regclass('public."PerpsFillReward"')                                       AS an_earlier_draft;
--    The first three must be NULL; if one is not, STOP and say so.
--    If the fourth is not NULL, an earlier draft was run at some point. Its
--    table is not this one and nothing reads it: go on, and tell the founder.
--
-- 1. S1. It has no IF NOT EXISTS on purpose: if a table of this name is
--    there after all, it fails instead of being skipped.
--    • If the editor offers to turn on row-level security for the new table,
--      answer NO, as for every other table in this schema (none has it on).
--      The app is the same either way (its role owns the table, and an owner
--      is not subject to it), but any other role would be: preview_app would
--      read no rows here and be refused every write.
--    • If S1 has not answered within a few seconds, cancel it and say so. Its
--      foreign key needs a lock on "User" that waits for every write to that
--      table still open, and while it waits every NEW write to "User" waits
--      behind it. Cancelled, it has made nothing. If the editor reports a
--      timeout instead of an answer, run step 0 again before anything else:
--      the statement may still have finished.
--    Then read back what was made, not that it exists.
--    a. The columns (18 rows, in S1's order):
--      SELECT column_name, data_type, numeric_precision, numeric_scale,
--             datetime_precision, is_nullable, column_default
--        FROM information_schema.columns
--       WHERE table_schema = 'public' AND table_name = 'PerpsFillLedger'
--       ORDER BY ordinal_position;
--       What right looks like (the catalog does not echo S1's words):
--         the eleven TEXT columns     text; the three precision columns NULL
--         tid, oid                    bigint; numeric_precision 64, numeric_scale 0
--         "venueRow"                  jsonb; the three precision columns NULL
--         "notionalUsd", amount       numeric; numeric_precision 24, numeric_scale 6
--         "filledAt", "createdAt"     timestamp without time zone; datetime_precision 3
--         is_nullable NO on all eighteen; column_default NULL on all but
--         "createdAt", which reads CURRENT_TIMESTAMP.
--    b. The key, the primary key and the foreign key (exactly three rows on
--       PostgreSQL 17, which this database is; a later major also lists each
--       NOT NULL):
--      SELECT conname, contype, pg_get_constraintdef(oid) AS def
--        FROM pg_constraint
--       WHERE conrelid = 'public."PerpsFillLedger"'::regclass
--       ORDER BY conname;
--         PerpsFillLedger_network_account_tid_filledAt_role_key | u | UNIQUE (network, account, tid, "filledAt", role)
--         PerpsFillLedger_pkey                                  | p | PRIMARY KEY (id)
--         PerpsFillLedger_userId_fkey                           | f | FOREIGN KEY ("userId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE CASCADE
--    c. Who can reach it (WHO CAN REACH IT below was read before it existed):
--      SELECT pg_get_userbyid(relowner) AS owner, relrowsecurity AS rls, relacl
--        FROM pg_class WHERE oid = 'public."PerpsFillLedger"'::regclass;
--       owner is the app's role (the owner of "User"); rls reads false;
--       relacl names no role but the owner and preview_app (NULL means the
--       owner alone; an entry that begins with = is everyone: STOP).
--
-- 2. S2. Then the indexes (exactly three rows: the primary key's, the key's
--    on network, account, tid, "filledAt", role, and S2's on "userId",
--    "filledAt"):
--      SELECT indexname, indexdef FROM pg_indexes
--       WHERE schemaname = 'public' AND tablename = 'PerpsFillLedger';
--
-- If a statement errors, stop there and report the error's text. Insert no
-- test row: a row cannot be deleted afterwards.
--
-- AFTER IT IS APPLIED to a database, say so where that database's state is
-- kept. For the live database it is said at the top of this file.
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Founder 2026-12-07, on what a perps fill earns on the test network:
-- "Internal testers keep every diamond they earned on testnet. Balances carry
-- over to mainnet at migration — no reset for the team helping build this."
-- A kept diamond needs a record of its own: the venue's test network is not
-- Sigma's to keep, and the points engine otherwise recomputes everything from
-- rows it can read.
--
-- WHAT A ROW IS: one trade the venue reports for a tester's own perps
-- account, read by the server (src/lib/perps/fillRewards.ts; the rule is
-- src/features/perps/fillLedger.ts).
--   userId       CASCADE — a deleted account takes its rows with it, as it
--                does its PointGift, CalloutReward and DexRocket rows. That is
--                the ONE way a row is ever removed, and it cannot be changed
--                later (a constraint cannot be dropped under the rule above).
--   role         'TRADER' today. A second role waits on who the founder's
--                "pair creator" is.
--   network      'testnet' | 'mainnet': where it was earned. Nothing reads it
--                to discount a row; it is the record.
--   account      the perps account the trade is on (lowercase 0x…): the
--                user's embedded wallet at the time of the credit. The code
--                always writes it in lowercase; the table does not enforce
--                that (a CHECK can be added later, additively, if another
--                writer ever appears).
--   tid, oid     the venue's id of the trade and of this side's order. The
--                trade id is a hash of the two orders, shared by BOTH sides
--                of a trade (the maker's row and the taker's carry the same
--                one), so it names a fill only together with the account and
--                the trade's time.
--   coin, side   the market, and 'buy' | 'sell'.
--   px, sz, dir  the venue's own price, size and wording of the row, as it
--                sent them (decimal strings; 'Open Long', 'Close Short', …):
--                what notionalUsd was worked out from and what the row was
--                judged by.
--   hash         the venue's transaction hash of the trade ('' when it sent
--                none that reads as one).
--   venueRow     the venue's WHOLE row as the server received it: its fee,
--                whether it took or made, whether a builder fee was paid
--                (the amount; the venue's row does not say to whom), the
--                liquidation mark, and whatever else the venue sent. Kept so
--                that a row can be checked, or a later rule applied to it,
--                after the venue has stopped listing the trade. '{}' when
--                the row could not be kept as it was (the server's log says
--                so when that happens).
--   notionalUsd  price × size, to the millionth, rounded down.
--   amount       diamonds, to the millionth, at the rate in force when it was
--                written. It is never recomputed: a later change of the rate
--                does not restate it.
--   filledAt     the venue's time of the trade.
-- A balance is FLOOR(SUM(amount)) over a user's rows (src/lib/points.ts).
-- Rows are only ever inserted: nothing in the app updates or deletes one.
--
-- WHO CAN REACH IT (read from the live database's catalog, 2026-12-07, before
-- the table existed; read-back c after S1 agreed: owned by the app's role,
-- row-level security off, privileges for the owner and preview_app and no
-- one else): tables in schema public are owned by the app's own role; the
-- browser-facing roles (anon, authenticated) hold no privilege on any table
-- there and no USAGE on the schema, so this table is not reachable through
-- the hosted data API; no table in the schema has row-level security on.
-- The schema's default privileges give one other role, preview_app, read and
-- write on every new table, this one included, as on every table before it.
--
-- WHO WRITES IT: POST /api/perps/fills/credit of a PRODUCTION deployment
-- (VERCEL_ENV=production). A preview deployment, a production build run
-- locally and a development server may be pointed at the same database and
-- do not write unless PERPS_FILL_REWARDS_DEV=1 is set for them. (A
-- production deployment that a later one has replaced is still one, at its
-- own address, with the rule and the rate it was built with.)
--
-- ON A DATABASE WITHOUT THE TABLE (any but the live one), and in a process
-- whose generated client predates the model, its two readers are each written
-- to degrade:
--   • POST /api/perps/fills/credit answers a listed account 503
--     LEDGER_UNAVAILABLE; the fill's animation then runs without a figure. It
--     finds the table within a minute of its being applied.
--   • The points engine's perps term reads nothing and asks again a minute
--     later, so balances, the leaderboard and the nav rank are what they are
--     without it.
--
-- Column, key and index names follow Prisma's generator exactly (schema.prisma
-- model PerpsFillLedger). Timestamps are TIMESTAMP(3) to match Prisma's
-- DateTime. The generator writes the key as a separate CREATE UNIQUE INDEX of
-- the same name and columns; here it is a UNIQUE constraint inside the table's
-- statement, which makes the same unique index under the same name.

-- ── S1 · the table, with its key ─────────────────────────────────────────────
-- THE KEY: one account's side of a venue trade is credited once per role. It
-- is INSIDE this statement so that the table never exists without it: until
-- the key exists only the code's own lock keeps a trade from being written
-- twice, and a duplicate, once written, could not be deleted, so the key
-- could then never be created.
-- (Changed twice on 2026-12-07, before anything was applied. The first draft
-- keyed on the trade id alone, which would have let only ONE of two testers
-- who trade against each other be credited: both sides of a trade carry the
-- same id. The second added the account. This one adds the trade's time: the
-- id is a hash, not a serial number, and the venue names a trade by its time,
-- market and id together. The market is left out on purpose: one the venue
-- renamed would make its old trades read as new.)
CREATE TABLE "PerpsFillLedger" (
  "id"          TEXT           NOT NULL,
  "userId"      TEXT           NOT NULL,
  "role"        TEXT           NOT NULL,
  "network"     TEXT           NOT NULL,
  "account"     TEXT           NOT NULL,
  "tid"         BIGINT         NOT NULL,
  "oid"         BIGINT         NOT NULL,
  "coin"        TEXT           NOT NULL,
  "side"        TEXT           NOT NULL,
  "px"          TEXT           NOT NULL,
  "sz"          TEXT           NOT NULL,
  "dir"         TEXT           NOT NULL,
  "hash"        TEXT           NOT NULL,
  "venueRow"    JSONB          NOT NULL,
  "notionalUsd" DECIMAL(24, 6) NOT NULL,
  "amount"      DECIMAL(24, 6) NOT NULL,
  "filledAt"    TIMESTAMP(3)   NOT NULL,
  "createdAt"   TIMESTAMP(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PerpsFillLedger_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PerpsFillLedger_network_account_tid_filledAt_role_key"
    UNIQUE ("network", "account", "tid", "filledAt", "role"),
  CONSTRAINT "PerpsFillLedger_userId_fkey" FOREIGN KEY ("userId")
    REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- ── S2 · a user's rows: the balance, and the account's latest recorded fill ──
CREATE INDEX IF NOT EXISTS "PerpsFillLedger_userId_filledAt_idx"
  ON "PerpsFillLedger"("userId", "filledAt");
