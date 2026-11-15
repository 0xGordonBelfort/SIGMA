-- 2026-11-15-auction-escrow.sql — escrowed (on-chain) NFT auctions: the app's
-- projection of programs/sigma-nft-auction, frozen item metadata for the
-- reveal-hash route, and the chain event log.
--
-- ✅ APPLIED 2026-11-15 on the founder's go, after PR #79 merged (5b44a9ad):
-- 15 statements, one at a time, from this file as committed on main (sha256
-- d02f4250…). Row counts on 11 tables (User, Notification, Auction,
-- AuctionBid, Collection, Mint, CreatorSubscription, Subscription,
-- MarketToken, EvmTrade, TokenLaunch) and the @max row hash identical before
-- and after every statement and start → end. Read back: Auction 26/26 new
-- columns, AuctionBid slot + finality, AuctionChainEvent 14 columns and
-- ItemMetadataSnapshot 9 columns (0 rows each), 9 new indexes all valid,
-- every CHECK and FK present. NEVER via `prisma db push`.
-- The Prisma models are NOT in schema.prisma yet: they land with PR B. Until
-- then the client simply does not select the new columns, which is safe.
--
-- Founder rule (2026-10-16): additive only. New tables, new nullable or
-- defaulted columns, new indexes, one guarded FK. Nothing dropped,
-- truncated, deleted or rewritten; no existing column is altered. Every
-- statement is IF NOT EXISTS (or guarded), so a re-run is a no-op.
--
-- The Prisma models land in the change right after the apply (PR B of
-- docs/auction-p0-app-work-2026-11-14.md §12), so the generated client never
-- describes a column the database does not have. Prisma cannot express the
-- CHECK constraints; the models document them. Timestamps are TIMESTAMP(3) to
-- match Prisma's DateTime (this schema has no timestamptz).
--
-- ── WHY ── (full reasoning: docs/auction-p0-app-work-2026-11-14.md §9)
--   S1–S7  Auction: the escrow row's link to its Auction PDA, the sealed /
--          hash-committed item, settlement and unwind outcomes, the crank's
--          retry + alert bookkeeping, and the transfer-rule-change stamp that
--          drives the bidder warning (founder 2026-11-15: disclose, don't
--          block). Zero Auction rows exist (checked 2026-11-14).
--   S8     AuctionBid: slot + finality for chain-verified bids.
--   S9–S12 AuctionChainEvent: every program event, upserted on
--          (signature, eventIndex). Off-app bids live here (AuctionBid's
--          bidderUserId is NOT NULL and is not altered).
--   S13–14 ItemMetadataSnapshot: the EXACT metadata bytes whose SHA-256 the
--          listing commits on chain. TEXT, never JSONB (JSONB re-serialises
--          and would break the hash). RESTRICT on Collection deletion; the
--          app's HAS_COMMITTED_COLLECTION account-deletion blocker is the gate.
--
-- Deviation from the settlement scope §3: quoteMint is dropped (decision 1
-- made the quote the chain's native token; `chain` carries it). No new
-- AuctionStatus value.

-- ── S1 · Auction: new columns ────────────────────────────────────────────────
ALTER TABLE "Auction"
  ADD COLUMN IF NOT EXISTS "settlementMode"        TEXT CHECK ("settlementMode" IN ('ESCROW_V1', 'DIAMONDS_V2')),
  ADD COLUMN IF NOT EXISTS "chain"                 TEXT,             -- 'SOLANA' in v1
  ADD COLUMN IF NOT EXISTS "auctionPda"            TEXT,             -- stored at list/build; NOT unique (re-auctions)
  ADD COLUMN IF NOT EXISTS "nonce"                 BIGINT,           -- app picks < 2^63
  ADD COLUMN IF NOT EXISTS "collectionId"          TEXT,
  ADD COLUMN IF NOT EXISTS "itemIndex"             INTEGER,
  ADD COLUMN IF NOT EXISTS "sealed"                BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "metadataHash"          TEXT CHECK ("metadataHash" ~ '^[0-9a-f]{64}$'),
  ADD COLUMN IF NOT EXISTS "royaltyBpsSnapshot"    INTEGER,
  ADD COLUMN IF NOT EXISTS "hardEndsAt"            TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "escrowTxSig"           TEXT,
  ADD COLUMN IF NOT EXISTS "settleTxSig"           TEXT,
  ADD COLUMN IF NOT EXISTS "listingError"          TEXT,             -- mismatch / unverifiable listing (§3.4.4)
  ADD COLUMN IF NOT EXISTS "winnerWallet"          TEXT,             -- the winner may not be a Sigma user
  ADD COLUMN IF NOT EXISTS "feeRoyaltyAmount"      BIGINT,
  ADD COLUMN IF NOT EXISTS "sellerProceeds"        BIGINT,
  ADD COLUMN IF NOT EXISTS "deliveredAt"           TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "refundedAt"            TIMESTAMP(3),     -- DIAMONDS_V2 lapse sweep (§8)
  ADD COLUMN IF NOT EXISTS "finality"              TEXT CHECK ("finality" IN ('confirmed', 'finalized')),
  ADD COLUMN IF NOT EXISTS "settleAttempts"        INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "lastSettleError"       TEXT,
  ADD COLUMN IF NOT EXISTS "settleAlertedAt"       TIMESTAMP(3),
  -- D6 unwind (program 0be1f1e3) and the disclose-don't-block warning (§11.2)
  ADD COLUMN IF NOT EXISTS "unwindDelaySecs"       INTEGER,          -- the PDA's snapshot, from AuctionCreated
  ADD COLUMN IF NOT EXISTS "unwoundAt"             TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "unwindTxSig"           TEXT,
  ADD COLUMN IF NOT EXISTS "transferRuleChangedAt" TIMESTAMP(3);     -- set once by the crank; drives the warning + alert

-- ── S2–S7 · Auction: indexes ─────────────────────────────────────────────────
CREATE UNIQUE INDEX IF NOT EXISTS "Auction_escrowTxSig_key" ON "Auction" ("escrowTxSig");
CREATE UNIQUE INDEX IF NOT EXISTS "Auction_settleTxSig_key" ON "Auction" ("settleTxSig");
CREATE UNIQUE INDEX IF NOT EXISTS "Auction_unwindTxSig_key" ON "Auction" ("unwindTxSig");
CREATE INDEX IF NOT EXISTS "Auction_auctionPda_idx" ON "Auction" ("auctionPda");
CREATE INDEX IF NOT EXISTS "Auction_collectionId_itemIndex_idx" ON "Auction" ("collectionId", "itemIndex");
CREATE INDEX IF NOT EXISTS "Auction_settlementMode_status_endsAt_idx" ON "Auction" ("settlementMode", "status", "endsAt");

-- ── S8 · Auction → Collection FK (optional) ──────────────────────────────────
-- SET NULL so a collection deletion never cascades into auction history.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'Auction_collectionId_fkey' AND conrelid = '"Auction"'::regclass) THEN
    ALTER TABLE "Auction" ADD CONSTRAINT "Auction_collectionId_fkey"
      FOREIGN KEY ("collectionId") REFERENCES "Collection"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- ── S9 · AuctionBid ──────────────────────────────────────────────────────────
ALTER TABLE "AuctionBid"
  ADD COLUMN IF NOT EXISTS "slot"     BIGINT,
  ADD COLUMN IF NOT EXISTS "finality" TEXT CHECK ("finality" IN ('confirmed', 'finalized'));

-- ── S10 · New table AuctionChainEvent ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "AuctionChainEvent" (
  "id"         TEXT PRIMARY KEY,
  "signature"  TEXT NOT NULL,
  "eventIndex" INTEGER NOT NULL,        -- position of the event within the tx's logs
  "programId"  TEXT NOT NULL,
  "auctionPda" TEXT,                    -- null for CreditWithdrawn / ConfigUpdated
  "auctionId"  TEXT REFERENCES "Auction"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "kind"       TEXT NOT NULL CHECK ("kind" IN (
                 'AuctionCreated', 'BidPlaced', 'AuctionSettled', 'UnsoldBidRefunded',
                 'AuctionUnwound', 'AuctionCancelled', 'CreditWithdrawn', 'ConfigUpdated')),
  "wallet"     TEXT,                    -- the actor: seller / bidder / owner
  "amount"     BIGINT,                  -- lamports, when the event carries one
  "slot"       BIGINT NOT NULL,
  "blockTime"  TIMESTAMP(3),
  "finality"   TEXT NOT NULL DEFAULT 'confirmed' CHECK ("finality" IN ('confirmed', 'finalized')),
  "payload"    JSONB NOT NULL,          -- decoded event + "source": 'logs' | 'balances'
  "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ── S11–S13 · AuctionChainEvent: indexes ─────────────────────────────────────
CREATE UNIQUE INDEX IF NOT EXISTS "AuctionChainEvent_signature_eventIndex_key" ON "AuctionChainEvent" ("signature", "eventIndex");
CREATE INDEX IF NOT EXISTS "AuctionChainEvent_auctionPda_slot_idx" ON "AuctionChainEvent" ("auctionPda", "slot");
CREATE INDEX IF NOT EXISTS "AuctionChainEvent_wallet_slot_idx" ON "AuctionChainEvent" ("wallet", "slot");

-- ── S14 · New table ItemMetadataSnapshot ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS "ItemMetadataSnapshot" (
  "id"           TEXT PRIMARY KEY,
  -- RESTRICT: a hash-committed snapshot must outlive any deletion attempt;
  -- the HAS_COMMITTED_COLLECTION account-deletion blocker is the real gate.
  "collectionId" TEXT NOT NULL REFERENCES "Collection"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "itemIndex"    INTEGER NOT NULL CHECK ("itemIndex" >= 0),
  "json"         TEXT NOT NULL,         -- the EXACT bytes served; TEXT, never JSONB
  "sha256"       TEXT NOT NULL CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
  "imageSha256"  TEXT CHECK ("imageSha256" ~ '^[0-9a-f]{64}$'),
  "sealed"       BOOLEAN NOT NULL DEFAULT false,
  "revealedAt"   TIMESTAMP(3),
  "frozenAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ── S15 · ItemMetadataSnapshot: one snapshot per item ────────────────────────
CREATE UNIQUE INDEX IF NOT EXISTS "ItemMetadataSnapshot_collectionId_itemIndex_key"
  ON "ItemMetadataSnapshot" ("collectionId", "itemIndex");
