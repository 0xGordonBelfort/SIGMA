-- 2026-11-09-nft-royalty-bps.sql — the two values the NFT royalty program
-- needs that the app did not store (docs/nft-hybrid-create-audit-2026-11-09.md).
--
-- APPLIED 2026-11-10 by hand on the founder's go (columns, CHECK and partial index
-- verified from information_schema / pg_constraint / pg_indexes). Hand-written,
-- never `prisma db push`, never `migrate`, no DROP — additive only. Kept as the
-- record of what ran.
--
--   npx prisma db execute --file ./prisma/sql/2026-11-09-nft-royalty-bps.sql --schema ./prisma/schema.prisma
--   npx prisma generate
--
-- "Collection"."royaltyBps"  the creator's royalty in whole bps, 0..500 — the
--                            value `initialize(royalty_bps)` was signed with.
--                            The mpl-core Royalties plugin declares 100 + this
--                            (Sigma's leg + the creator's). DEFAULT 0 so every
--                            existing row stays valid; CHECK mirrors the
--                            program's MAX_ROYALTY_BPS.
-- "Mint"."itemIndex"         which GeneratedItem (by index) the asset was
--                            minted as; NULL when none. Read by /mints from
--                            the asset's on-chain uri, never from the body;
--                            unique per collection (partial index below).
--
-- The collection ADDRESS already has a column ("Collection"."collectionMint",
-- unique) — the confirm route now writes it.

ALTER TABLE "Collection" ADD COLUMN IF NOT EXISTS "royaltyBps" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "Collection" ADD CONSTRAINT "Collection_royaltyBps_range_ck"
  CHECK ("royaltyBps" >= 0 AND "royaltyBps" <= 500);

ALTER TABLE "Mint" ADD COLUMN IF NOT EXISTS "itemIndex" INTEGER;

-- One asset per generated piece: a recorded mint names its item index once.
-- Partial, so legacy rows (NULL) stay valid. Prisma cannot express a partial
-- unique index, which is why it lives here and not in schema.prisma.
CREATE UNIQUE INDEX IF NOT EXISTS "Mint_collectionId_itemIndex_key"
  ON "Mint" ("collectionId", "itemIndex") WHERE "itemIndex" IS NOT NULL;
