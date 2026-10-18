-- 2026-10-17-pre-launch-marketing.sql — pre-launch marketing's three modes,
-- the hashtag key, and the dashboard's participant list.
-- Design: docs/pre-launch-marketing-2026-10-17.md §3.5 (revision 2).
--
-- ⚠️ NOT APPLIED. Hand-written, to be shown to the founder statement by
-- statement and run only on the founder's go (§5 question 1). Nothing in
-- this build ran it. It must be applied BEFORE this branch deploys — the
-- order is: apply this file, redeploy the launchpad, `--record`, then merge
-- (§3.3 "Deploy order"). Until it runs, the code that reads the new columns
-- probes for the "MarketingParticipant" table first and answers a degraded
-- (never a 500) reply on the hot read paths; that probe is honest only
-- because the whole file is ONE transaction (BEGIN … COMMIT below): the table
-- exists exactly when the columns and the enums do.
--
--   npx prisma db execute --file ./prisma/sql/2026-10-17-pre-launch-marketing.sql --schema ./prisma/schema.prisma
--   npx prisma generate
--
-- Before deploying, a read-only check that the grind tables this build now
-- WRITES to exist (verified 2026-10-17; re-check on the target database):
--   SELECT to_regclass('"GrindHashtag"'), to_regclass('"XAccountLink"');
--
-- WHY HAND-WRITTEN: `prisma db push` is permanently retired on this database
-- (it reads the hand-written partial indexes and CHECK constraints this
-- schema does not carry as drift, and proposes to DROP them).
--
-- ADDITIVE ONLY: two enums, three columns on "MarketingCampaign", one unique
-- index, one table with its indexes and foreign key. NO DROP, TRUNCATE,
-- DELETE, UPDATE or RENAME, and no ALTER of an existing column. The new
-- "mode" column's DEFAULT 'OPEN' is what every existing campaign is.
--
-- Idempotent: safe to re-run. Every statement is IF NOT EXISTS or guarded.
--
-- NAMES ARE LOAD-BEARING — they match what schema.prisma implies
-- (MarketingCampaign_hashtag_key, MarketingParticipant_campaignId_wallet_key,
-- MarketingParticipant_campaignId_status_idx, MarketingParticipant_campaignId_fkey),
-- so Prisma's view of the database and this file never disagree.

BEGIN;

-- ── Enums ────────────────────────────────────────────────────────────────
-- The founder's three modes. On "MarketingCampaign" this is the INTENT; the
-- enforced mode is the allocation's MarketingGate on chain.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'MarketingMode') THEN
    CREATE TYPE "MarketingMode" AS ENUM ('OPEN', 'WHITELIST', 'CURATED');
  END IF;
END $$;

-- A wallet's standing on the dashboard's list. CLEARED is an Open-mode undo,
-- never APPROVED, so a public-mode undo can never become a whitelist add.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'MarketingParticipantStatus') THEN
    CREATE TYPE "MarketingParticipantStatus" AS ENUM ('APPROVED', 'REMOVED', 'CLEARED');
  END IF;
END $$;

-- ── "MarketingCampaign": the intent, the hashtag key, the switch's clock ──
ALTER TABLE "MarketingCampaign" ADD COLUMN IF NOT EXISTS "mode" "MarketingMode" NOT NULL DEFAULT 'OPEN';
ALTER TABLE "MarketingCampaign" ADD COLUMN IF NOT EXISTS "hashtag" TEXT;
ALTER TABLE "MarketingCampaign" ADD COLUMN IF NOT EXISTS "modeChangedAt" TIMESTAMP(3);

-- One campaign per hashtag. A plain unique index: Postgres admits any number
-- of NULLs, which is what `hashtag String? @unique` means (a curated campaign
-- and every legacy ticker row carry none). The ticker index stays (§4).
CREATE UNIQUE INDEX IF NOT EXISTS "MarketingCampaign_hashtag_key" ON "MarketingCampaign"("hashtag");

-- ── "MarketingParticipant": the dashboard's list (staging; the chain is the
--    authority) and the handle ↔ wallet record. Rows are never deleted. ──
CREATE TABLE IF NOT EXISTS "MarketingParticipant" (
  "id"         TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "wallet"     TEXT NOT NULL,
  -- The Sigma account the wallet was added for. No foreign key on purpose:
  -- the rows outlive a deleted user (they are the list's history).
  "userId"     TEXT,
  "status"     "MarketingParticipantStatus" NOT NULL,
  -- Founder-curated only: the slice in whole bps of SUPPLY.
  "sliceBps"   INTEGER,
  "addedById"  TEXT NOT NULL,
  "addedAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"  TIMESTAMP(3) NOT NULL,
  CONSTRAINT "MarketingParticipant_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "MarketingParticipant_campaignId_wallet_key"
  ON "MarketingParticipant"("campaignId", "wallet");
CREATE INDEX IF NOT EXISTS "MarketingParticipant_campaignId_status_idx"
  ON "MarketingParticipant"("campaignId", "status");

-- ON DELETE CASCADE like the sibling tables of 2026-09-30 (XPostScore,
-- XEngagementScore, MarketingSnapshot): a campaign row is never deleted by
-- the app, and if one ever were its list would mean nothing.
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'MarketingParticipant_campaignId_fkey'
  ) THEN
    ALTER TABLE "MarketingParticipant"
      ADD CONSTRAINT "MarketingParticipant_campaignId_fkey"
      FOREIGN KEY ("campaignId") REFERENCES "MarketingCampaign"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

COMMIT;
