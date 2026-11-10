-- 2026-11-10-nft-mint-delegate.sql — public (buyer-paid) NFT minting
-- (docs/nft-mint-path-2026-11-09.md, "Payment leg").
--
-- APPLIED 2026-11-10 by hand on the founder's go (column verified in information_schema).
-- (no `prisma db push`, no `migrate`, no DROP — additive only).
--
--   npx prisma db execute --file ./prisma/sql/2026-11-10-nft-mint-delegate.sql --schema ./prisma/schema.prisma
--   npx prisma generate
--
-- "Collection"."mintDelegate"  Sigma's mint-authority public key, written only
--                              after the server has read the mpl-core
--                              collection and found it named as an
--                              UpdateDelegate additional delegate. NULL =
--                              creator-only minting (the state every existing
--                              row is in).

ALTER TABLE "Collection" ADD COLUMN IF NOT EXISTS "mintDelegate" TEXT;
