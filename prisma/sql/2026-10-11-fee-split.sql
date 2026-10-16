-- The fee split — the creator leg divided at creation (docs/fee-split-pivot-
-- 2026-10-11.md §6.1 O9, §6.7). Three whole-bps shares per launch, summing to
-- the chain's creator leg (50 on Solana, 70 on Robinhood); the TEAM wallet is
-- the existing `referralWallet` column. Nullable: every row written before the
-- pivot has no split (a legacy market, which trades as before).
--
-- HAND-APPLIED by the founder. Never `prisma db push` on SIGMA's database;
-- the build writes this file and the matching schema.prisma lines and applies
-- NEITHER. The `cashback` column stays, dead — nothing writes it any more.
ALTER TABLE "TokenLaunch"
  ADD COLUMN "teamBps" INTEGER,
  ADD COLUMN "devBps" INTEGER,
  ADD COLUMN "holdersBps" INTEGER;
