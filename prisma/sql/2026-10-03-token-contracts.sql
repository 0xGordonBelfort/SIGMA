-- Token-side contracts: Gold, the Big Red split, the quote-asset key, the
-- launch referral — 2026-10-03.
-- Contract: docs/TOKEN_CONTRACTS_SPEC.md §5 (companion: docs/MARKETING_ALLOCATION_SPEC.md).
--
-- Lifted VERBATIM from `prisma migrate diff --from-schema-datamodel <pre-edit copy>
-- --to-schema-datamodel prisma/schema.prisma --script` (datamodel → datamodel,
-- no database was opened). The diff wanted nothing destructive: ONE ALTER
-- TABLE adding five nullable-or-defaulted columns to "TokenLaunch". Nothing is
-- dropped, no existing column, index, constraint or enum changes, no row is
-- rewritten. ADD COLUMN only — safe to re-review line by line.
--
-- WHY FIVE COLUMNS AND NOT A REWRITE
--   gold             The merged Holders + Golden Hour contract. The legacy
--                    "goldenHour" column STAYS, read-only: new writes set
--                    "gold", and the badge resolver reads goldenHour as Gold so
--                    every pre-pass row keeps its meaning without a backfill.
--   goldHourUtc      The creator's one UTC hour (0–23) in which the creator
--                    leg is not charged. Mirrors the chain (set_gold_hour /
--                    setGoldHour); NULL whenever gold is false.
--   bigRedBuybackBps The Big Red buyback/liquidity split (2000–8000, step
--                    100). The dashboard printed a hardcoded 50 because no
--                    column recorded the split; NULL here means "not
--                    recorded", and readers must not invent 50 for it.
--   quoteAssetKey    The registry key of the paired asset
--                    (src/lib/launchpad/quoteAssets.ts). Until now NOTHING on
--                    the row recorded the pair, so the stock badge had no
--                    data. NULL on rows that predate it.
--   referralWallet   The launch referral partner (spec §1.6): 0.1% of every
--                    curve trade out of the CREATOR'S OWN cut. NULL = no
--                    referral, which is every row today — the column lands in
--                    this pass's one migration so the referral workflow that
--                    follows (spec §7) can write it without a second SQL file.
--                    Nothing writes it until that workflow's server-side badge
--                    check (D9) exists.
--
-- The 2000–8000 and 0–23 bounds are enforced by the two routes that write the
-- columns (/api/launchpad/metadata, /api/launchpad/evm/record), not by a CHECK:
-- this file is ADD COLUMN only by the spec's rule 3, and a constraint on a
-- range the product may re-tune belongs with the validation, not in a
-- migration that has to be re-reviewed to move it.
--
-- Apply:  npx prisma db execute --file prisma/sql/2026-10-03-token-contracts.sql --schema prisma/schema.prisma
--
-- ⚠️ UNAPPLIED. The founder applies this file; nothing in the loop runs it.
-- Re-running it after it has been applied fails on the first ADD COLUMN
-- ("column already exists") and rolls back — by design.

BEGIN;

-- AlterTable
ALTER TABLE "TokenLaunch" ADD COLUMN     "bigRedBuybackBps" INTEGER,
ADD COLUMN     "gold" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "goldHourUtc" INTEGER,
ADD COLUMN     "quoteAssetKey" TEXT,
ADD COLUMN     "referralWallet" TEXT;

COMMIT;
