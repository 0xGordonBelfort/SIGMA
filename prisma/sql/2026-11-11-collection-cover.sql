-- 2026-11-11-collection-cover.sql — the NFT collection COVER graphic: the
-- unrevealed art (static image, GIF or video) shown before reveal.
--
-- APPLIED 2026-11-11 by hand on the founder's go (column verified in information_schema).
-- (no `prisma db push`, no `migrate`, no DROP — additive only).
--
--   npx prisma db execute --file ./prisma/sql/2026-11-11-collection-cover.sql --schema ./prisma/schema.prisma
--   npx prisma generate
--
-- "Collection"."coverUrl"  Public URL of the cover art, uploaded through
--                          /api/upload/collection-cover. The media kind
--                          (image / GIF / video) is read off the file
--                          extension, so no kind column. NULL = no cover
--                          (every existing row): surfaces fall back to the
--                          collection's main graphic.
--
-- Reveal is NOT a column: a collection counts as revealed once it is minted
-- out (founder 2026-11-11), derived from status / minted / supply.

ALTER TABLE "Collection" ADD COLUMN IF NOT EXISTS "coverUrl" TEXT;
