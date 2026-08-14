-- Predictions: optimistic-oracle settlement — ADDITIVE ONLY.
--
-- The on-chain program replaced creator-only resolution with a UMA-style
-- optimistic oracle:
--
--   Open --propose(outcome)--> Proposed --4h challenge--> finalize --> Resolved
--                                   \--dispute--> Disputed --adjudicate--> Resolved|Voided
--
-- so the mirror needs the two intermediate statuses and the proposal block
-- (who asserted what, when, who challenged, when the window shuts).
--
-- Contains no destructive statements (no DROP / no column type change) and no
-- backfill: every existing row keeps its status and simply carries NULLs in the
-- new columns, which is exactly right — nothing that settled under the old
-- creator-signature flow ever had a proposal.
--
-- ⚠️ HOW TO RUN THIS — READ BEFORE APPLYING ⚠️
--
--   npx prisma db execute --file prisma/migrations/20260814000000_predictions_optimistic_oracle/migration.sql \
--     --schema prisma/schema.prisma
--
--   NEVER `prisma migrate deploy` / `prisma migrate dev` against this project's
--   database: its `_prisma_migrations` history is not trustworthy here, and
--   either command will attempt a baseline against tables that already exist.
--   `db execute` is the only sanctioned path in this repo.
--
--   The two ALTER TYPE statements below are why the ordering in this file
--   matters. Postgres only allows `ALTER TYPE ... ADD VALUE` inside a
--   transaction block from PG 12 onwards, and even there the new label may not
--   be USED until that transaction commits. This script therefore (a) adds the
--   labels FIRST and (b) never references 'PROPOSED'/'DISPUTED' in any later
--   statement — no default, no backfill UPDATE, no partial-index predicate — so
--   it applies cleanly whether the client wraps the file in one implicit
--   transaction or sends each statement separately. On a pre-12 server, run the
--   two ALTER TYPE lines on their own first, then the rest.
--
--   Every statement is IF NOT EXISTS / idempotent, so a partial run is safe to
--   re-run.

-- AlterEnum: the two optimistic-oracle statuses. Placed AFTER 'CLOSED' so the
-- Postgres label order matches the declaration order in schema.prisma (enum
-- ordering is what `<`/`ORDER BY` on the type follow).
ALTER TYPE "PredictionStatus" ADD VALUE IF NOT EXISTS 'PROPOSED' AFTER 'CLOSED';
ALTER TYPE "PredictionStatus" ADD VALUE IF NOT EXISTS 'DISPUTED' AFTER 'PROPOSED';

-- AlterTable: the proposal block, mirrored from the Market PDA.
--   proposedSide    — the outcome ASSERTED by the proposer (not the settled
--                     winner; `winningSide` stays null until terminal).
--   proposerAddress — wallet that posted PROPOSAL_BOND_LAMPORTS.
--   proposedAt      — on-chain `proposed_at`; the challenge window opens here.
--   disputerAddress — wallet that challenged and matched the bond.
--   challengeEndsAt — proposedAt + CHALLENGE_WINDOW_SECS (4h); denormalized so
--                     the cron can index-scan for finalizable proposals.
ALTER TABLE "PredictionMarket"
  ADD COLUMN IF NOT EXISTS "proposedSide" "PredictionSide",
  ADD COLUMN IF NOT EXISTS "proposerAddress" TEXT,
  ADD COLUMN IF NOT EXISTS "proposedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "disputerAddress" TEXT,
  ADD COLUMN IF NOT EXISTS "challengeEndsAt" TIMESTAMP(3);

-- CreateIndex: the resolver cron's second scan — PARIMUTUEL markets stuck in
-- PROPOSED whose challenge window has expired (ripe to `finalize`). The
-- existing (engine, status, resolvesAt) index cannot serve that range
-- predicate. Deliberately NOT a partial index on status = 'PROPOSED': that
-- would reference the label added moments earlier in the same script.
CREATE INDEX IF NOT EXISTS "PredictionMarket_engine_status_challengeEndsAt_idx"
  ON "PredictionMarket" ("engine", "status", "challengeEndsAt");
