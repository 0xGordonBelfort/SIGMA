-- 003-ledger.sql — invariants the Prisma schema cannot express.
--
--   npx prisma db push   # first: creates the ledger tables + enums
--   npx prisma db execute --file ./prisma/sql/003-ledger.sql --schema ./prisma/schema.prisma
--
-- Idempotent. Safe to re-run.
--
-- These are enforced in the DATABASE, not in TypeScript, deliberately. The
-- application is the thing most likely to be wrong: a refactor that posts an
-- unbalanced transfer, a script run by hand at 2am, a future contributor who
-- has not read postTransfer.ts. A trigger cannot be forgotten.

-- ── 1. Amounts are always positive ───────────────────────────────────────
-- Sign belongs to `direction`. A negative amount combined with a direction is
-- two representations of the same thing, and they WILL disagree eventually.
ALTER TABLE "LedgerEntry" DROP CONSTRAINT IF EXISTS "LedgerEntry_amount_positive_ck";
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_amount_positive_ck"
  CHECK ("amountMicroUsd" > 0);

-- ── 2. Entries are append-only ───────────────────────────────────────────
-- Correction happens by posting a REVERSING transfer, never by mutating
-- history. An UPDATE here would silently change a balance that has already
-- been reconciled and reported.
CREATE OR REPLACE FUNCTION ledger_entry_is_immutable()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION
    'LedgerEntry is append-only (attempted % on entry %). Post a reversing transfer instead.',
    TG_OP, COALESCE(OLD."id", NEW."id");
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "LedgerEntry_no_update" ON "LedgerEntry";
CREATE TRIGGER "LedgerEntry_no_update"
  BEFORE UPDATE OR DELETE ON "LedgerEntry"
  FOR EACH ROW EXECUTE FUNCTION ledger_entry_is_immutable();

-- ── 3. Every transfer balances ───────────────────────────────────────────
-- DEFERRED to COMMIT: entries are inserted one statement at a time, so the
-- transfer is legitimately unbalanced mid-transaction. Checking immediately
-- would reject every valid write. This fires once, at commit, when the
-- complete set is visible.
CREATE OR REPLACE FUNCTION ledger_assert_transfer_balanced()
RETURNS TRIGGER AS $$
DECLARE
  net BIGINT;
  n   INT;
BEGIN
  SELECT
    COALESCE(SUM(CASE WHEN "direction" = 'DEBIT'
                      THEN "amountMicroUsd" ELSE -"amountMicroUsd" END), 0),
    COUNT(*)
    INTO net, n
  FROM "LedgerEntry"
  WHERE "transferId" = NEW."transferId";

  -- A transfer whose entries were all rolled back is not an error.
  IF n = 0 THEN RETURN NULL; END IF;

  IF net <> 0 THEN
    RAISE EXCEPTION
      'Unbalanced transfer % : debits - credits = % micro-USD across % entries',
      NEW."transferId", net, n;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "LedgerEntry_balanced" ON "LedgerEntry";
CREATE CONSTRAINT TRIGGER "LedgerEntry_balanced"
  AFTER INSERT ON "LedgerEntry"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ledger_assert_transfer_balanced();

-- ── 4. Floored accounts may never go negative ────────────────────────────
-- postTransfer's guarded UPDATE is the primary defence; this is the backstop
-- for anything that writes the table directly.
ALTER TABLE "LedgerAccount" DROP CONSTRAINT IF EXISTS "LedgerAccount_floor_ck";
ALTER TABLE "LedgerAccount" ADD CONSTRAINT "LedgerAccount_floor_ck"
  CHECK (NOT "hasFloor" OR "balanceMicroUsd" >= 0);

-- ── 5. Operator views ────────────────────────────────────────────────────

-- Trial balance. MUST be exactly 0. Anything else means the ledger has lost
-- track of money and withdrawals should halt until it is explained.
CREATE OR REPLACE VIEW "LedgerTrialBalance" AS
  SELECT
    COALESCE(SUM("balanceMicroUsd"), 0)::BIGINT AS net_micro_usd,
    COUNT(*)                                    AS account_count
  FROM "LedgerAccount";

-- Cross-check: the cached balance on each account vs. the sum of its entries.
-- Rows returned = accounts whose cache has drifted from the journal. Expect none.
CREATE OR REPLACE VIEW "LedgerBalanceDrift" AS
  SELECT
    a."id",
    a."ownerType",
    a."ownerId",
    a."kind",
    a."balanceMicroUsd" AS cached,
    COALESCE(e.computed, 0)::BIGINT AS computed,
    a."balanceMicroUsd" - COALESCE(e.computed, 0)::BIGINT AS drift
  FROM "LedgerAccount" a
  LEFT JOIN (
    SELECT "accountId",
           SUM(CASE WHEN "direction" = 'DEBIT'
                    THEN "amountMicroUsd" ELSE -"amountMicroUsd" END) AS computed
    FROM "LedgerEntry"
    GROUP BY "accountId"
  ) e ON e."accountId" = a."id"
  WHERE a."balanceMicroUsd" <> COALESCE(e.computed, 0)::BIGINT;

-- Per-chain custody the ledger BELIEVES it holds. Compare against the real
-- on-chain balance of the deposit addresses; a divergence beyond epsilon is
-- either a missed deposit or a double credit.
CREATE OR REPLACE VIEW "LedgerChainCustody" AS
  SELECT
    "caip2",
    (-SUM("balanceMicroUsd"))::BIGINT AS custody_micro_usd
  FROM "LedgerAccount"
  WHERE "kind" = 'EXTERNAL_WORLD'
  GROUP BY "caip2";
