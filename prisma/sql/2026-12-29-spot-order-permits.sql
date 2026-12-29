-- Spot orders that fill by themselves: two small tables — 2026-12-29.
-- Founder, 2026-12-24: "This is supposed to be automatic set it and forget it";
-- 2026-12-28: by the industry's standard.
-- The design is docs/spot-orders-design-2026-12-23.md, section 8; the code is
-- src/lib/orders/permit and src/lib/orders/hand.
--
-- ⚠️ NOT YET APPLIED. Needs the founder's explicit yes before it runs against
-- any database. NEVER via `prisma db push`.
--
-- AFTER prisma/sql/2026-12-23-spot-orders.sql and not before it: the second of
-- these tables points at "SpotOrder", which that file creates. Without it this
-- one fails and rolls back whole.
--
-- The CreateTable / CreateIndex / AddForeignKey statements are lifted VERBATIM
-- (the last two only moved to the end, see LOCKS) from `prisma migrate diff
-- --from-schema-datamodel <HEAD copy> --to-schema-datamodel prisma/schema.prisma
-- --script` (datamodel → datamodel, no database was opened). The diff wanted
-- nothing destructive: it drops nothing and alters no existing table or column.
-- "User" and "SpotOrder" are referenced as foreign keys' targets and are
-- otherwise untouched (the schema's new back-relation fields,
-- User.spotOrderPermits and SpotOrder.try, are Prisma-side only and emit no
-- SQL).
-- Added by hand after the generated part, both NEW tables only (the schema
-- cannot declare them, and the baseline snapshot does not cover them): row-level
-- security (see WHO ELSE MAY REACH THEM), and four CHECKs.
--   • a permission that says it was seen says whose list it is and what is on it;
--   • what an owner was asked to sign is there whole, or not at all;
--   • no count is below nothing;
--   • a trade that was signed is there with what was signed and with the one
--     clock that ends it, and is not at the same time settled.
-- And one setting before it all: SET LOCAL lock_timeout = '3s'. See LOCKS.
--
-- Additive only (founder rule, 2026-10-16). Contents: 2 tables, 1 index (plus
-- the two primary keys'), 2 foreign keys, 4 CHECKs, row-level security on the 2
-- tables. Nothing else. Nothing existing is altered, dropped, truncated or
-- deleted. Re-running this file fails on the first CREATE TABLE and rolls back —
-- by design.
--
-- Apply (only on the founder's yes):
--   npx prisma db execute --file prisma/sql/2026-12-29-spot-order-permits.sql --schema prisma/schema.prisma
--
-- Read back afterwards (all read-only):
--   a. The two tables exist and are empty:
--        SELECT (SELECT count(*) FROM "SpotOrderPermit") AS permits,
--               (SELECT count(*) FROM "SpotOrderTry") AS tries;
--   b. Their constraints (on each one primary key and one foreign key; two
--      CHECKs on each; a later PostgreSQL major also lists each NOT NULL):
--        SELECT conrelid::regclass AS "table", conname, contype, pg_get_constraintdef(oid) AS def
--          FROM pg_constraint
--         WHERE conrelid IN ('public."SpotOrderPermit"'::regclass, 'public."SpotOrderTry"'::regclass)
--         ORDER BY 1, 2;
--   c. Their indexes (two on "SpotOrderPermit": the primary key's, and the one
--      that keeps one row to a wallet and network; the primary key's on
--      "SpotOrderTry"):
--        SELECT tablename, indexname, indexdef FROM pg_indexes
--         WHERE schemaname = 'public' AND tablename IN ('SpotOrderPermit', 'SpotOrderTry')
--         ORDER BY tablename, indexname;
--   d. Row-level security is on for both, and not forced (true, false):
--        SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
--         WHERE oid IN ('public."SpotOrderPermit"'::regclass, 'public."SpotOrderTry"'::regclass);
-- Insert no test row.
--
-- WHAT IS IN THEM. No key, and nothing that allows anything. The permission
-- itself is a list of rules kept at Privy beside the wallet's own key, which only
-- the wallet's owner can write; "SpotOrderPermit" is what Sigma knows of it, and
-- a row changed by hand here makes no trade possible that the list does not
-- already allow. "SpotOrderTry" holds a trade that was signed for one order until
-- it is known what became of it: it is good for a minute or two, for that one
-- trade, and worth nothing after that.
--
-- WHO WRITES AND READS THEM. Only src/lib/orders/server/permitStore.ts, behind
-- src/app/api/orders/permission (the owner's own, by session) and the watcher's
-- cron route.
--
-- WITHOUT THE TABLES, or with them and the switch off, orders are what they were:
-- the owner is told, and slides. The two are then read for three things only: a trade
-- that was already out when the switch went off; what became of the last trade that
-- Sigma made for an order, before anything is made on top of it; and an owner who
-- takes Sigma's key off their wallet.
--
-- THE SWITCH. Applying this file turns nothing on. Orders fill by themselves only
-- where SPOT_ORDERS_AUTOFILL_ENABLED is "1", Sigma's trading key is set up
-- (SPOT_ORDERS_SIGNER_ID, SPOT_ORDERS_SIGNER_KEY) and the watcher runs. All of
-- them are unset by default.
--
-- WHO ELSE MAY REACH THEM: nobody. Row-level security is ENABLED on both, not
-- FORCED, with no policy, for the reasons that are in the first file
-- (prisma/sql/2026-12-23-spot-orders.sql): the app's own role owns the tables and
-- is not subject to it, and every other role that is not a superuser or BYPASSRLS
-- reads no row and is refused every write.
--
-- LOCKS. Creating a table and its indexes locks nothing that exists. The foreign
-- keys take a SHARE ROW EXCLUSIVE lock on the two tables they point at: "User",
-- then "SpotOrder". Reads go on; writes to them wait until COMMIT. So they are the
-- last statements of the file, and both new tables are empty, so each check is
-- instant. lock_timeout makes the file give up after three seconds of waiting for
-- either and roll back whole, instead of queueing behind a long transaction and
-- holding up every write behind it.
--
-- AFTER IT IS APPLIED to a database, say so at the top of this file and in the
-- banner above `model SpotOrderPermit` in prisma/schema.prisma.

BEGIN;

SET LOCAL lock_timeout = '3s';

-- CreateTable
CREATE TABLE "SpotOrderPermit" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "chain" TEXT NOT NULL,
    "network" TEXT NOT NULL,
    "wallet" TEXT NOT NULL,
    "privyWalletId" TEXT,
    "listId" TEXT,
    "signerId" TEXT,
    "grants" JSONB,
    "rulesVersion" INTEGER NOT NULL DEFAULT 0,
    "verifiedAt" TIMESTAMP(3),
    "askId" TEXT,
    "askGrants" JSONB,
    "askExpiresAt" TIMESTAMP(3),
    "askTakenAt" TIMESTAMP(3),
    "offAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SpotOrderPermit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SpotOrderTry" (
    "orderId" TEXT NOT NULL,
    "readyAt" TIMESTAMP(3) NOT NULL,
    "tries" INTEGER NOT NULL DEFAULT 0,
    "nextAt" TIMESTAMP(3),
    "slide" INTEGER NOT NULL DEFAULT 0,
    "settled" BOOLEAN NOT NULL DEFAULT false,
    "ref" TEXT,
    "signed" TEXT,
    "lastBlock" BIGINT,
    "deadline" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SpotOrderTry_pkey" PRIMARY KEY ("orderId")
);

-- CreateIndex
CREATE UNIQUE INDEX "SpotOrderPermit_userId_chain_network_wallet_key" ON "SpotOrderPermit"("userId", "chain", "network", "wallet");

-- ── By hand, on the new tables only ──

-- What was seen on a wallet's list was seen by its name, for one key, and is
-- written down.
ALTER TABLE "SpotOrderPermit" ADD CONSTRAINT "SpotOrderPermit_seen_is_whole_check" CHECK (
    "verifiedAt" IS NULL
    OR ("privyWalletId" IS NOT NULL AND "listId" IS NOT NULL AND "signerId" IS NOT NULL AND "grants" IS NOT NULL)
);

-- What the owner's browser was asked to sign is there whole, or not at all.
ALTER TABLE "SpotOrderPermit" ADD CONSTRAINT "SpotOrderPermit_ask_is_whole_check" CHECK (
    (("askId" IS NULL) = ("askGrants" IS NULL))
    AND (("askId" IS NULL) = ("askExpiresAt" IS NULL))
    AND ("askTakenAt" IS NULL OR "askId" IS NOT NULL)
);

ALTER TABLE "SpotOrderTry" ADD CONSTRAINT "SpotOrderTry_counts_check" CHECK ("tries" >= 0 AND "slide" >= 0);

-- A trade is kept with what was signed and with the one clock that ends it, and
-- is not at the same time known to be over.
ALTER TABLE "SpotOrderTry" ADD CONSTRAINT "SpotOrderTry_sent_is_whole_check" CHECK (
    (("ref" IS NULL) = ("signed" IS NULL))
    AND ("ref" IS NULL OR (("lastBlock" IS NULL) <> ("deadline" IS NULL) AND NOT "settled"))
);

-- Nobody but the app's own role (see the head of this file).
ALTER TABLE "SpotOrderPermit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SpotOrderTry" ENABLE ROW LEVEL SECURITY;

-- ── The two foreign keys, last ──
-- Generated like the tables above, and moved down here: each locks a table that
-- exists, and a lock is kept until COMMIT, so nothing comes after them.

-- AddForeignKey
ALTER TABLE "SpotOrderPermit" ADD CONSTRAINT "SpotOrderPermit_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpotOrderTry" ADD CONSTRAINT "SpotOrderTry_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "SpotOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
