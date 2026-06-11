-- Token launch BANNER media + media-type discriminators.
--
-- Adds a wide banner graphic alongside the existing token image, plus a
-- per-asset media-type hint so readers can pick <img> (image/gif) vs
-- <video> (mp4) without sniffing the URL. All nullable, no default —
-- existing rows backfill to NULL, which readers treat as "image".
--
-- A plain TEXT discriminator (not an enum) mirrors the existing
-- PostMedia.kind convention and avoids ALTER TYPE ceremony when a new
-- format (webp/webm) is added later.

ALTER TABLE "TokenLaunch" ADD COLUMN "bannerUrl" TEXT;
ALTER TABLE "TokenLaunch" ADD COLUMN "imageMediaType" TEXT;
ALTER TABLE "TokenLaunch" ADD COLUMN "bannerMediaType" TEXT;
