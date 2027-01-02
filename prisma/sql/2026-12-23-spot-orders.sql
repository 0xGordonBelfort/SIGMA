-- Spot orders: a limit order and a take profit / stop loss — 2026-12-23.
-- Founder, 2026-12-23: a limit order from a small clock button on the phone's
-- chart, and a take profit and a stop loss from a target button beside it, on
-- anything in the app that has a chart.
-- The design is docs/spot-orders-design-2026-12-23.md; the code is
-- src/lib/orders and src/app/api/orders.
--
-- ⚠️ NOT YET APPLIED. Needs the founder's explicit yes before it runs against
-- any database. NEVER via `prisma db push`.
--
-- The CreateEnum / CreateTable / CreateIndex / AddForeignKey statements are
-- lifted VERBATIM (the last five only moved to the end, see LOCKS) from
-- `prisma migrate diff --from-schema-datamodel <HEAD copy>
-- --to-schema-datamodel prisma/schema.prisma --script` (datamodel → datamodel,
-- no database was opened). The diff wanted nothing destructive: it drops
-- nothing and alters no existing table or column. "User" and "Notification"
-- are referenced as foreign keys' targets and are otherwise untouched (the
-- schema's new back-relation fields, User.spotOrders, User.spotOrderCoins,
-- User.spotOrderSwaps and Notification.orderEvent, are Prisma-side only and emit
-- no SQL; the "Notification" table gains NO column).
-- ONE statement of that diff is NOT here: `ALTER TYPE "NotificationType" ADD
-- VALUE 'SPOT_ORDER'`. It is the only statement that touches something
-- existing, and it has its own one-statement file,
-- prisma/sql/2026-12-23-spot-orders-notification-type.sql, to be run AFTER this
-- one, by itself (a new enum value cannot be used in the transaction that adds
-- it, and this file is one transaction).
-- Added by hand after the generated part, all on the NEW tables only (the
-- schema cannot declare them, and the baseline snapshot does not cover them):
--   • "SpotOrder_one_live_exit_uq": one live take profit and one live stop
--     loss per account per asset. PARTIAL (live statuses only, and not the
--     exits a limit buy carried), so a cancelled or filled one never blocks the
--     next, and a buy's own stop stands beside the asset's;
--   • "SpotOrder_fillRef_uq": one trade proves one order. PARTIAL (rows that
--     are filled by a trade; what a browser merely reports is kept in another
--     column and holds nothing);
--   • ten CHECKs on "SpotOrder": the level is over zero; so is the price it was
--     placed at;
--     a stock's order says how many shares a token stands for, and no other
--     does; the size fits the kind; a launch's limit buy says how much of its
--     chain's coin is set aside for it, and only a buy does; only a limit buy
--     carries exits, a gain and a loss of less than all; slippage is not
--     negative; an order is FILLED only with the trade that proves it; an order
--     is FILLING only while a slide holds it; only a limit buy that has filled
--     is put away;
--   • one CHECK on "SpotOrderSwap": it is of some of the coin, and it is known
--     how much of it moved exactly where it is over;
--   • row-level security on the four tables. See WHO ELSE MAY REACH THEM.
-- And one setting before it all: SET LOCAL lock_timeout = '3s'. See LOCKS.
--
-- Additive only (founder rule, 2026-10-16). Contents: 3 enum types, 4 tables,
-- 10 indexes (plus the four primary keys'), 5 foreign keys, 11 CHECKs, row-level
-- security on the 4 tables. Nothing else. Nothing existing is altered, dropped,
-- truncated or deleted. Re-running this file fails on the first CREATE TYPE and
-- rolls back — by design.
--
-- Apply (only on the founder's yes), this file first:
--   npx prisma db execute --file prisma/sql/2026-12-23-spot-orders.sql --schema prisma/schema.prisma
-- then, by itself:
--   npx prisma db execute --file prisma/sql/2026-12-23-spot-orders-notification-type.sql --schema prisma/schema.prisma
--
-- Read back afterwards (all read-only):
--   a. The four tables exist and are empty:
--        SELECT (SELECT count(*) FROM "SpotOrder") AS orders,
--               (SELECT count(*) FROM "SpotOrderEvent") AS events,
--               (SELECT count(*) FROM "SpotOrderCoin") AS coins,
--               (SELECT count(*) FROM "SpotOrderSwap") AS swaps;
--   b. The constraints on "SpotOrder" (one primary key, one foreign key, ten
--      CHECKs; a later PostgreSQL major also lists each NOT NULL):
--        SELECT conname, contype, pg_get_constraintdef(oid) AS def
--          FROM pg_constraint
--         WHERE conrelid = 'public."SpotOrder"'::regclass
--         ORDER BY conname;
--   c. The indexes (eight on "SpotOrder": the primary key's, the key's unique
--      one, four plain ones and the two partial unique ones; three on
--      "SpotOrderEvent": the primary key's, the unique one on the bell row,
--      and one plain one; the primary key's on "SpotOrderCoin"; that and one
--      plain one on "SpotOrderSwap"):
--        SELECT tablename, indexname, indexdef FROM pg_indexes
--         WHERE schemaname = 'public'
--           AND tablename IN ('SpotOrder', 'SpotOrderEvent', 'SpotOrderCoin', 'SpotOrderSwap')
--         ORDER BY tablename, indexname;
--   d. "Notification" has the columns it had (no "orderId"):
--        SELECT column_name FROM information_schema.columns
--         WHERE table_schema = 'public' AND table_name = 'Notification'
--         ORDER BY ordinal_position;
--   e. Row-level security is on for all four, and not forced (true, false):
--        SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
--         WHERE oid IN ('public."SpotOrder"'::regclass, 'public."SpotOrderEvent"'::regclass,
--                       'public."SpotOrderCoin"'::regclass, 'public."SpotOrderSwap"'::regclass);
-- Insert no test row.
--
-- WHO WRITES IT. Only src/lib/orders/server/prismaStore.ts, behind the routes
-- under src/app/api/orders (the owner's own orders, by session) and the watcher's
-- cron route. Who reads it: the same, and the three files beside it that look for
-- the proof of a fill (evidenceSolana.ts, evidenceEvm.ts, evidenceStock.ts). The
-- bell reads "SpotOrderEvent" by notification id to word a SPOT_ORDER row.
--
-- WITHOUT THE TABLES the feature stays dark: every orders route answers 503
-- ("Orders aren't available yet."), the watcher's cron answers that it has
-- nothing to do, and no screen offers an order. Nothing else in the app reads
-- these tables. With the tables and WITHOUT the enum value the routes
-- say the same: they ask for both, because an order could then never become
-- ready (the write that makes it ready also writes its bell row, in one
-- transaction, and both would roll back together).
--
-- THE SWITCHES. Applying this file turns nothing on. Orders are placed only
-- where SPOT_ORDERS_ENABLED is "1", and watched only where
-- SPOT_ORDERS_WATCH_ENABLED is "1" as well; both are unset by default.
--
-- WHO ELSE MAY REACH THEM: nobody. Row-level security is ENABLED on all four, not
-- FORCED, with no policy, as on "AiProviderKey"
-- (prisma/sql/2026-12-21-ai-provider-keys.sql). The app's own role owns the
-- tables and is not subject to it: it reads and writes as it does any table.
-- Every other role that is not a superuser or BYPASSRLS reads no row and is
-- refused every write, whatever it is granted: the hosted data API's (anon,
-- authenticated), and preview_app, which the schema's default privileges would
-- let in. These rows say what is sold and at what price, and only the app is to
-- write them. So a deployment that connects as preview_app has no orders.
--
-- LOCKS. Creating a type, a table and its indexes locks nothing that exists.
-- Four of the foreign keys take a SHARE ROW EXCLUSIVE lock on a table that does:
-- "User", then "Notification". Reads go on; writes to them wait until COMMIT.
-- So the foreign keys are the last statements of the file, and the new tables
-- are empty, so each check is instant. lock_timeout makes the file give up
-- after three seconds of waiting for either and roll back whole, instead of
-- queueing behind a long transaction and holding up every write behind it.
--
-- AFTER IT IS APPLIED to a database, say so at the top of this file and in the
-- banner above `enum SpotOrderKind` in prisma/schema.prisma.

BEGIN;

SET LOCAL lock_timeout = '3s';

-- CreateEnum
CREATE TYPE "SpotOrderKind" AS ENUM ('LIMIT_BUY', 'LIMIT_SELL', 'TAKE_PROFIT', 'STOP_LOSS');

-- CreateEnum
CREATE TYPE "SpotOrderStatus" AS ENUM ('OPEN', 'TRIGGERED', 'FILLING', 'FILLED', 'FAILED', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "SpotOrderAssetKind" AS ENUM ('LAUNCH', 'STOCK');

-- CreateTable
CREATE TABLE "SpotOrder" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "assetKind" "SpotOrderAssetKind" NOT NULL,
    "chain" TEXT NOT NULL,
    "evmChainId" INTEGER,
    "cluster" TEXT,
    "address" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "kind" "SpotOrderKind" NOT NULL,
    "levelUsd" DECIMAL(30,18) NOT NULL,
    "sizeUsd" DECIMAL(20,6),
    "sizePct" DECIMAL(5,2),
    "sizeTokens" DECIMAL(40,18),
    "tpPct" DECIMAL(9,2),
    "slPct" DECIMAL(5,2),
    "parentId" TEXT,
    "slippageBps" INTEGER NOT NULL,
    "wallet" TEXT,
    "payMostRaw" DECIMAL(78,0),
    "swappedRaw" DECIMAL(78,0),
    "placedPriceUsd" DECIMAL(30,18) NOT NULL,
    "sharesPerToken" DECIMAL(30,18),
    "status" "SpotOrderStatus" NOT NULL DEFAULT 'OPEN',
    "executor" TEXT NOT NULL DEFAULT 'notify',
    "linkId" TEXT,
    "expiresAt" TIMESTAMP(3),
    "pendingSince" TIMESTAMP(3),
    "pendingPriceUsd" DECIMAL(30,18),
    "lastCheckedAt" TIMESTAMP(3),
    "lastPriceUsd" DECIMAL(30,18),
    "lastPriceAt" TIMESTAMP(3),
    "triggeredAt" TIMESTAMP(3),
    "triggeredPriceUsd" DECIMAL(30,18),
    "triggerCount" INTEGER NOT NULL DEFAULT 0,
    "lastNotifiedAt" TIMESTAMP(3),
    "fillClaimId" TEXT,
    "fillWallet" TEXT,
    "fillTokens" DECIMAL(40,18),
    "fillStartedAt" TIMESTAMP(3),
    "fillEndedAt" TIMESTAMP(3),
    "fillAttempts" INTEGER NOT NULL DEFAULT 0,
    "fillReportedAt" TIMESTAMP(3),
    "fillReportedRef" TEXT,
    "fillSearchedAt" TIMESTAMP(3),
    "fillRef" TEXT,
    "attention" TEXT,
    "filledAt" TIMESTAMP(3),
    "filledPriceUsd" DECIMAL(30,18),
    "filledTokensRaw" DECIMAL(78,0),
    "filledQuoteRaw" DECIMAL(78,0),
    "filledTokens" DECIMAL(40,18),
    "filledUsd" DECIMAL(20,6),
    "filledWallet" TEXT,
    "soldAll" BOOLEAN NOT NULL DEFAULT false,
    "filledAway" BOOLEAN NOT NULL DEFAULT false,
    "putAwayAt" TIMESTAMP(3),
    "bookedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "closeReason" TEXT,
    "askedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SpotOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SpotOrderEvent" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "priceUsd" DECIMAL(30,18),
    "detail" TEXT,
    "notificationId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SpotOrderEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SpotOrderCoin" (
    "userId" TEXT NOT NULL,
    "chain" TEXT NOT NULL,
    "network" TEXT NOT NULL,
    "wallet" TEXT NOT NULL,
    "restRaw" DECIMAL(78,0) NOT NULL DEFAULT 0,
    "turn" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SpotOrderCoin_pkey" PRIMARY KEY ("userId","chain","network","wallet")
);

-- CreateTable
CREATE TABLE "SpotOrderSwap" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "chain" TEXT NOT NULL,
    "network" TEXT NOT NULL,
    "wallet" TEXT NOT NULL,
    "back" BOOLEAN NOT NULL,
    "unitsRaw" DECIMAL(78,0) NOT NULL,
    "needsRaw" DECIMAL(78,0),
    "askKey" TEXT,
    "begunAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "movedRaw" DECIMAL(78,0),

    CONSTRAINT "SpotOrderSwap_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SpotOrder_idempotencyKey_key" ON "SpotOrder"("idempotencyKey");

-- CreateIndex
CREATE INDEX "SpotOrder_userId_status_createdAt_idx" ON "SpotOrder"("userId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "SpotOrder_userId_chain_address_status_idx" ON "SpotOrder"("userId", "chain", "address", "status");

-- CreateIndex
CREATE INDEX "SpotOrder_status_idx" ON "SpotOrder"("status");

-- CreateIndex
CREATE INDEX "SpotOrder_linkId_idx" ON "SpotOrder"("linkId");

-- CreateIndex
CREATE UNIQUE INDEX "SpotOrderEvent_notificationId_key" ON "SpotOrderEvent"("notificationId");

-- CreateIndex
CREATE INDEX "SpotOrderEvent_orderId_createdAt_idx" ON "SpotOrderEvent"("orderId", "createdAt");

-- CreateIndex
CREATE INDEX "SpotOrderSwap_userId_endedAt_idx" ON "SpotOrderSwap"("userId", "endedAt");

-- ── By hand, on the new tables only ──

-- One live take profit and one live stop loss per account per asset. The
-- asset is the chain, the address AND the network: the two COALESCEs make a
-- NULL network compare equal to itself (a plain column would let two NULLs
-- both in). PARTIAL: only live orders count, so a cancelled, expired or filled
-- one never blocks the next; and an exit that a limit buy carried is that
-- buy's own and stands beside them.
CREATE UNIQUE INDEX "SpotOrder_one_live_exit_uq"
    ON "SpotOrder"("userId", "chain", "address", "kind", COALESCE("evmChainId", 0), COALESCE("cluster", ''))
    WHERE "kind" IN ('TAKE_PROFIT', 'STOP_LOSS') AND "status" IN ('OPEN', 'TRIGGERED', 'FILLING') AND "parentId" IS NULL;

-- One trade proves one order. "fillRef" is written only by a fill; what the
-- browser REPORTS is kept in "fillReportedRef", which holds nothing and may
-- repeat.
CREATE UNIQUE INDEX "SpotOrder_fillRef_uq" ON "SpotOrder"("fillRef") WHERE "fillRef" IS NOT NULL;

ALTER TABLE "SpotOrder" ADD CONSTRAINT "SpotOrder_level_check" CHECK ("levelUsd" > 0);

-- The price the server read when the order was placed. Never nothing: an
-- order is only kept where its price could be read.
ALTER TABLE "SpotOrder" ADD CONSTRAINT "SpotOrder_placed_price_check" CHECK ("placedPriceUsd" > 0);

-- The prices on a stock's order are per share, so it says how many shares one
-- token stands for in them; no other order does.
ALTER TABLE "SpotOrder" ADD CONSTRAINT "SpotOrder_shares_check" CHECK (
    ("assetKind" = 'STOCK') = ("sharesPerToken" IS NOT NULL)
    AND ("sharesPerToken" IS NULL OR "sharesPerToken" > 0)
);

-- A buy is sized in dollars; a limit sell in dollars or as a share, never
-- both; a take profit and a stop loss as a share, or, where a limit buy
-- carried them, in tokens. Tokens and a parent come together, and with nothing
-- else.
ALTER TABLE "SpotOrder" ADD CONSTRAINT "SpotOrder_size_check" CHECK (
    ("sizeUsd" IS NULL OR "sizeUsd" > 0)
    AND ("sizePct" IS NULL OR ("sizePct" > 0 AND "sizePct" <= 100))
    AND ("sizeTokens" IS NULL OR "sizeTokens" > 0)
    AND (("parentId" IS NULL) = ("sizeTokens" IS NULL))
    AND (
        ("kind" = 'LIMIT_BUY' AND "sizeUsd" IS NOT NULL AND "sizePct" IS NULL AND "sizeTokens" IS NULL)
        OR ("kind" = 'LIMIT_SELL' AND (("sizeUsd" IS NULL) <> ("sizePct" IS NULL)) AND "sizeTokens" IS NULL)
        OR ("kind" IN ('TAKE_PROFIT', 'STOP_LOSS') AND "sizeUsd" IS NULL AND (("sizePct" IS NULL) <> ("sizeTokens" IS NULL)))
    )
);

-- A launch is paid for in its chain's own coin, and its limit buy says how much of
-- that is set aside for it. A sell pays with none. A stock's has none either, being
-- paid for in dollars; no rule here keeps it off one, as another kind of asset may be
-- paid for in a coin some day. Some of what is set aside was made of dollars, or all
-- of it.
ALTER TABLE "SpotOrder" ADD CONSTRAINT "SpotOrder_set_aside_check" CHECK (
    ("payMostRaw" IS NULL OR ("kind" = 'LIMIT_BUY' AND "payMostRaw" > 0))
    AND ("payMostRaw" IS NOT NULL OR "kind" <> 'LIMIT_BUY' OR "assetKind" <> 'LAUNCH')
    AND ("swappedRaw" IS NULL OR ("payMostRaw" IS NOT NULL AND "swappedRaw" > 0 AND "swappedRaw" <= "payMostRaw"))
);

-- Only a limit buy carries a take profit and a stop of its own: a gain in
-- percent, and a loss of less than all of it.
ALTER TABLE "SpotOrder" ADD CONSTRAINT "SpotOrder_exits_check" CHECK (
    ("tpPct" IS NULL OR ("kind" = 'LIMIT_BUY' AND "tpPct" > 0))
    AND ("slPct" IS NULL OR ("kind" = 'LIMIT_BUY' AND "slPct" > -100 AND "slPct" < 0))
);

ALTER TABLE "SpotOrder" ADD CONSTRAINT "SpotOrder_slippage_check" CHECK ("slippageBps" >= 0);

-- An order is FILLED only with the trade that proves it.
ALTER TABLE "SpotOrder" ADD CONSTRAINT "SpotOrder_filled_has_proof_check"
    CHECK ("status" <> 'FILLED' OR ("fillRef" IS NOT NULL AND "fillRef" <> '' AND "filledAt" IS NOT NULL));

-- An order is FILLING only while one slide holds it.
ALTER TABLE "SpotOrder" ADD CONSTRAINT "SpotOrder_filling_has_claim_check"
    CHECK ("status" <> 'FILLING' OR ("fillClaimId" IS NOT NULL AND "fillStartedAt" IS NOT NULL));

-- Only a limit buy that has filled is a trade that can be put away.
ALTER TABLE "SpotOrder" ADD CONSTRAINT "SpotOrder_put_away_check"
    CHECK ("putAwayAt" IS NULL OR ("kind" = 'LIMIT_BUY' AND "status" = 'FILLED'));

-- A swap is of some of the coin; and it is over exactly where it is known how much of it
-- moved, which can be none.
ALTER TABLE "SpotOrderSwap" ADD CONSTRAINT "SpotOrderSwap_moved_check" CHECK (
    "unitsRaw" > 0
    AND (("endedAt" IS NULL) = ("movedRaw" IS NULL))
    AND ("movedRaw" IS NULL OR "movedRaw" >= 0)
);

-- Nobody but the app's own role (see the head of this file).
ALTER TABLE "SpotOrder" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SpotOrderEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SpotOrderCoin" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SpotOrderSwap" ENABLE ROW LEVEL SECURITY;

-- ── The five foreign keys, last ──
-- Generated like the tables above, and moved down here: four of them lock a
-- table that exists, and a lock is kept until COMMIT, so nothing comes after
-- them.

-- AddForeignKey
ALTER TABLE "SpotOrder" ADD CONSTRAINT "SpotOrder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpotOrderCoin" ADD CONSTRAINT "SpotOrderCoin_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpotOrderSwap" ADD CONSTRAINT "SpotOrderSwap_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpotOrderEvent" ADD CONSTRAINT "SpotOrderEvent_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "SpotOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpotOrderEvent" ADD CONSTRAINT "SpotOrderEvent_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "Notification"("id") ON DELETE SET NULL ON UPDATE CASCADE;

COMMIT;
