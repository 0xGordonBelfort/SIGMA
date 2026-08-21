-- 006-withdrawals.sql
-- The exit. Additive; HAND-WRITTEN, NOT db push.
--
-- ══════════════════════════════════════════════════════════════════════════
--  WHY THIS TABLE EXISTS
-- ══════════════════════════════════════════════════════════════════════════
-- Until now value could enter the USD ledger (deposits) and be spent inside it
-- (cross-chain intents), but there was no way to take it OUT. There is no
-- withdrawal route anywhere in the codebase. A balance you cannot redeem is
-- not a balance.
--
-- ── WHY IT IS NOT JUST "THE USER SENDS THEIR OWN USDC" ──
-- Custody here is the user's OWN embedded wallet, not a platform treasury —
-- the deposit watcher credits USDC that arrives at their address. So a user
-- can already move funds out with any wallet UI. What they cannot do is keep
-- the LEDGER consistent while doing it: the deposit watcher only observes
-- INBOUND transfers, so an outbound one silently leaves the ledger claiming
-- dollars that custody no longer holds, and the reconciler reports a shortfall
-- it cannot attribute.
--
-- This table is what makes an outflow observable: lock, sign, broadcast,
-- confirm, settle to EXTERNAL_WORLD. Same shape as CrossChainIntent, same
-- settlement invariants, same single-key release discipline.
--
-- ── RUN ORDER ──
--   After 004-multichain-tables.sql (needs LedgerTransfer to exist for the
--   settlement keys, and User as an FK target).
--
--   npx prisma db execute --file ./prisma/sql/006-withdrawals.sql \
--     --schema ./prisma/schema.prisma
--
-- Then: npx prisma generate
--
-- ⚠︎ `prisma migrate dev` and `migrate deploy` are unsafe in this repo FOREVER
-- — there is no _prisma_migrations table and production's schema is ahead of
-- this branch on unrelated models. `db execute` is the only safe path.
--
-- Idempotent: every statement is guarded, so a re-run is a no-op. Wrapped in a
-- single transaction — a failure anywhere leaves the database untouched.
-- Contains no DROP, no TRUNCATE, no DELETE, and no ALTER to any pre-existing
-- table.

BEGIN;

-- ── STATES ────────────────────────────────────────────────────────────────
-- Deliberately smaller than IntentState. A withdrawal has no counterparty and
-- no destination execution: it either lands on the chain it was built for, or
-- it does not.
--
--   SIGNING   → funds locked, awaiting the user's signature. NOT terminal.
--   SUBMITTED → broadcast; awaiting confirmation. NOT terminal.
--   CONFIRMED → landed and settled to EXTERNAL_WORLD. Terminal, happy.
--   EXPIRED   → never signed; lock released. Terminal, nothing moved.
--   FAILED    → rejected at broadcast or reverted on chain; lock released.
--               Terminal, nothing moved.
DO $$ BEGIN
  CREATE TYPE "WithdrawalState" AS ENUM ('SIGNING', 'SUBMITTED', 'CONFIRMED', 'EXPIRED', 'FAILED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "Withdrawal" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "state" "WithdrawalState" NOT NULL DEFAULT 'SIGNING',

    -- Which chain the value leaves on, and as what. Solana USDC today; the
    -- column exists so an EVM exit is a row value, not a schema change.
    "caip2" TEXT NOT NULL,
    "asset" TEXT NOT NULL,
    "decimals" INTEGER NOT NULL,

    -- Raw token units actually transferred, and the same amount in the
    -- ledger's unit. Both stored so settlement never re-derives one from the
    -- other — that conversion is where a 10^12 error on an 18-decimal chain
    -- would enter.
    "amountRaw" BIGINT NOT NULL,
    "amountMicroUsd" BIGINT NOT NULL,

    -- Where the user asked for it. `destination` is the OWNER address they
    -- typed; `destinationAta` is the token account we derived from it. Storing
    -- both means a support question about "where did my money go" is answered
    -- from the row rather than by re-deriving and hoping the derivation
    -- matches what was signed.
    "destination" TEXT NOT NULL,
    "destinationAta" TEXT,

    -- The exact unsigned bytes handed to the client, hex. Stored so a replay
    -- of the same idempotency key returns BYTE-IDENTICAL bytes: rebuilding
    -- would pick a new blockhash, so the rebuilt message would not match
    -- builtMessageHash and /submit would reject the user's own signature.
    "payload" TEXT,

    -- Same binding as CrossChainIntent: the submit route re-derives this from
    -- the bytes it is handed and refuses a mismatch, so accepting a submission
    -- cannot move the ledger against a transaction we did not build.
    "builtMessageHash" TEXT,
    -- The chain's own deadline, not a wall clock. Gates lock release.
    "lastValidBlockHeight" BIGINT,
    "quoteExpiresAt" TIMESTAMP(3) NOT NULL,

    "txId" TEXT,
    "lockTransferId" TEXT,
    "settleTransferId" TEXT,

    "idempotencyKey" TEXT NOT NULL,
    "failureCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "terminalAt" TIMESTAMP(3),

CONSTRAINT "Withdrawal_pkey" PRIMARY KEY ("id")
);

-- A retried submit must not open a second withdrawal.
CREATE UNIQUE INDEX IF NOT EXISTS "Withdrawal_idempotencyKey_key" ON "Withdrawal"("idempotencyKey");

CREATE INDEX IF NOT EXISTS "Withdrawal_userId_createdAt_idx" ON "Withdrawal"("userId", "createdAt");
-- The watcher selects on state every tick; without this it seq-scans the table.
CREATE INDEX IF NOT EXISTS "Withdrawal_state_idx" ON "Withdrawal"("state");
CREATE INDEX IF NOT EXISTS "Withdrawal_txId_idx" ON "Withdrawal"("txId");

-- Amounts are unsigned. Sign lives in the ledger's direction column, never in
-- an amount — a negative here would invert a settlement leg.
DO $$ BEGIN
  ALTER TABLE "Withdrawal" ADD CONSTRAINT "Withdrawal_amountRaw_positive" CHECK ("amountRaw" > 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "Withdrawal" ADD CONSTRAINT "Withdrawal_amountMicroUsd_positive" CHECK ("amountMicroUsd" > 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "Withdrawal" ADD CONSTRAINT "Withdrawal_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Re-runnable: 006 was applied before `payload` existed, so add it for any
-- database that already has the table.
ALTER TABLE "Withdrawal" ADD COLUMN IF NOT EXISTS "payload" TEXT;

COMMIT;
