-- 2026-11-22-perps-builder-whitelist.sql — the Perps beta whitelist: Sigma
-- accounts (by platform @handle, User.username) allowed to trade on the test
-- network from anywhere, past the region fence.
--
-- ⛔ NOT APPLIED. Show it to the founder; apply only on an explicit yes, one
-- statement at a time, with row counts before and after. NEVER via
-- `prisma db push`.
--
-- Founder rule (2026-10-16): additive only. One new table and two new
-- indexes; nothing existing is altered, dropped, truncated or deleted. Every
-- statement is IF NOT EXISTS, so a re-run is a no-op.
--
-- WHY A NEW TABLE (founder 2026-11-22): TesterWhitelist is documented as the
-- Solana test-SOL list and needs a wallet address up front. This one is keyed
-- on userId, so a handle can be added BEFORE the user has an EVM wallet; the
-- gate (/api/perps/eligibility) reads userId only. "evmAddress" is a display
-- and audit snapshot of the user's Privy embedded EOA, refreshed on read.
--   userId     CASCADE  — a deleted account takes its entry with it.
--   addedById  SET NULL — an admin's entries never block that admin's own
--                         account deletion (TesterWhitelist's Cascade does).
--   active     soft revoke; removal never DELETEs, re-adding reactivates.
-- Timestamps are TIMESTAMP(3) to match Prisma's DateTime.

-- ── S1 · the table ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "PerpsBuilderWhitelist" (
  "id"         TEXT         NOT NULL,
  "userId"     TEXT         NOT NULL,
  "username"   TEXT         NOT NULL,
  "evmAddress" TEXT,
  "active"     BOOLEAN      NOT NULL DEFAULT true,
  "addedById"  TEXT,
  "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PerpsBuilderWhitelist_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PerpsBuilderWhitelist_userId_fkey" FOREIGN KEY ("userId")
    REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PerpsBuilderWhitelist_addedById_fkey" FOREIGN KEY ("addedById")
    REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- ── S2 · one entry per account ───────────────────────────────────────────────
CREATE UNIQUE INDEX IF NOT EXISTS "PerpsBuilderWhitelist_userId_key"
  ON "PerpsBuilderWhitelist"("userId");

-- ── S3 · lookup by address (audit) ───────────────────────────────────────────
CREATE INDEX IF NOT EXISTS "PerpsBuilderWhitelist_evmAddress_idx"
  ON "PerpsBuilderWhitelist"("evmAddress");
