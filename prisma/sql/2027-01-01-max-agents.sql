-- Max AI: a wallet for each connected model, and every action it asked for — 2027-01-01.
-- Founder, 2026-12-30 (issue #165): "Each connected model gets its own isolated wallet
-- that the user funds. The model never touches the user's primary wallet." Max reads
-- every action back and it happens when the person says "confirm"; the rules they set
-- once decide what may be proposed at all.
--
-- ⚠️ NOT YET APPLIED. Needs the founder's explicit yes before it runs against any
-- database. NEVER via `prisma db push`. 2026-12-21-ai-provider-keys.sql comes first: a
-- model without a saved key is never given a wallet.
--
-- Lifted VERBATIM from `prisma migrate diff --from-schema-datamodel <HEAD copy>
-- --to-schema-datamodel prisma/schema.prisma --script` (datamodel → datamodel, no
-- database was opened). The diff wanted nothing destructive: it drops nothing and alters
-- no existing table, column or enum. "User" is the target of the two foreign keys and is
-- otherwise untouched.
-- Added by hand after the generated part, both on the NEW tables only:
--   • two partial unique indexes, which the schema cannot declare. See ONE AT A TIME;
--   • row-level security ON, with NO policies. See ROW-LEVEL SECURITY.
-- And one setting before it all: SET LOCAL lock_timeout = '3s'. See LOCKS.
--
-- Additive only (founder rule, 2026-10-16). Contents: 2 tables, 7 indexes (plus the
-- primary keys'), 2 foreign keys, row-level security on the new tables. Nothing else.
-- Re-running this file fails on the first CREATE TABLE and rolls back — by design.
--
-- Apply (only on the founder's yes):
--   npx prisma db execute --file prisma/sql/2027-01-01-max-agents.sql --schema prisma/schema.prisma
--
-- Read back afterwards (all read-only):
--   a. Owner and row-level security (two rows; rls true, rls_forced false):
--        SELECT relname, pg_get_userbyid(relowner) AS owner, relrowsecurity AS rls,
--               relforcerowsecurity AS rls_forced
--          FROM pg_class
--         WHERE oid IN ('public."AgentWallet"'::regclass, 'public."AgentAction"'::regclass);
--   b. The constraints (two primary keys, two foreign keys to "User"):
--        SELECT conrelid::regclass, conname, contype, pg_get_constraintdef(oid) AS def
--          FROM pg_constraint
--         WHERE conrelid IN ('public."AgentWallet"'::regclass, 'public."AgentAction"'::regclass)
--         ORDER BY 1, 2;
--   c. The indexes (nine rows, the two partial ones with their WHERE):
--        SELECT indexname, indexdef FROM pg_indexes
--         WHERE schemaname = 'public' AND tablename IN ('AgentWallet', 'AgentAction')
--         ORDER BY indexname;
--   d. No policies (zero rows):
--        SELECT policyname FROM pg_policies
--         WHERE schemaname = 'public' AND tablename IN ('AgentWallet', 'AgentAction');
-- Insert no test row.
--
-- AFTER IT IS APPLIED to a database, say so at the top of this file and in the banner
-- above `model AgentWallet` in prisma/schema.prisma.
--
-- ── WHAT A ROW IS ───────────────────────────────────────────────────────────
-- "AgentWallet": one per (account, model). The address of a Privy wallet of that same
-- person which was made for this model, and the rules it trades under. "evm" is the address
-- of a second one, in small letters: its perps account, null until the first dollars go there.
-- No key: the wallet
-- is signed for on the person's own device. "desk" is the one secret, sealed with
-- AI_KEY_ENCRYPTION_KEY: with it the server can ask after the wallet's waiting orders and
-- stop them, and nothing else. What lies in their vault leaves it only to this wallet.
-- "AgentAction": one thing Max read back. It waits for a yes, is carried out, and keeps
-- what became of it. The rows of trades that went through are also what a holding cost,
-- so they are never deleted.
-- Both go when the ACCOUNT is deleted (ON DELETE CASCADE, as AiProviderKey), which the
-- app refuses while a model's wallet still holds money (src/lib/accountDeletion.ts).
--
-- WHO READS AND WRITES THEM: src/lib/max/agent/store.ts, for the routes under
-- /api/max. ON A DATABASE WITHOUT THEM every model's card reads "no wallet", making one
-- is refused, and Max answers without acting. Nothing else changes.
--
-- ── ONE AT A TIME ───────────────────────────────────────────────────────────
-- "confirm" must never leave a doubt about what was confirmed, so one action a person
-- waits at most. And the rules are held against what a wallet has: two trades under way
-- in the same one would each be measured without the other, so that is one at most too.
-- The database itself refuses the second (23505), whatever the app does.
--
-- ── ROW-LEVEL SECURITY ──────────────────────────────────────────────────────
-- ENABLE, not FORCE, and no policy, for the reasons written out in
-- 2026-12-21-ai-provider-keys.sql: the app's own role owns the tables and is not subject
-- to it; the hosted data API's roles and preview_app read nothing and write nothing.
--
-- ── LOCKS ───────────────────────────────────────────────────────────────────
-- Each foreign key's ALTER needs a lock on "User" that waits for every write to "User"
-- still open, and while it waits every NEW write to "User" waits behind it. lock_timeout
-- makes it give up after three seconds instead: the transaction rolls back, nothing has
-- been made, and the file can be run again at a quieter moment.

BEGIN;

SET LOCAL lock_timeout = '3s';

-- CreateTable
CREATE TABLE "AgentWallet" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "solana" TEXT NOT NULL,
    "privyWalletId" TEXT,
    "evm" TEXT,
    "evmWalletId" TEXT,
    "positionUsd" INTEGER,
    "dayLossUsd" INTEGER,
    "can" TEXT[],
    "pausedAt" TIMESTAMP(3),
    "desk" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentWallet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentAction" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "card" JSONB NOT NULL,
    "plan" JSONB NOT NULL,
    "until" TIMESTAMP(3) NOT NULL,
    "yesAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "outcome" TEXT,
    "step" INTEGER NOT NULL DEFAULT 0,
    "built" JSONB,
    "builtHash" TEXT,
    "sentAt" TIMESTAMP(3),
    "txId" TEXT,
    "coin" TEXT,
    "units" TEXT,
    "usdMicro" BIGINT,
    "placed" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentAction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AgentWallet_solana_key" ON "AgentWallet"("solana");

-- CreateIndex
CREATE UNIQUE INDEX "AgentWallet_evm_key" ON "AgentWallet"("evm");

-- CreateIndex
CREATE UNIQUE INDEX "AgentWallet_userId_model_key" ON "AgentWallet"("userId", "model");

-- CreateIndex
CREATE INDEX "AgentAction_userId_model_createdAt_idx" ON "AgentAction"("userId", "model", "createdAt");

-- CreateIndex
CREATE INDEX "AgentAction_userId_state_idx" ON "AgentAction"("userId", "state");

-- AddForeignKey
ALTER TABLE "AgentWallet" ADD CONSTRAINT "AgentWallet_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentAction" ADD CONSTRAINT "AgentAction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Added by hand: one action a person waits, and one a wallet is under way (see the header).
CREATE UNIQUE INDEX "AgentAction_one_waiting" ON "AgentAction"("userId") WHERE "state" = 'waiting';
CREATE UNIQUE INDEX "AgentAction_one_working" ON "AgentAction"("userId", "model") WHERE "state" = 'working';

-- Added by hand: row-level security on, no policies (see the header).
ALTER TABLE "AgentWallet" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AgentAction" ENABLE ROW LEVEL SECURITY;

COMMIT;
