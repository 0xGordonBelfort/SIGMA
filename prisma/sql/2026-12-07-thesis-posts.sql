-- 2026-12-07-thesis-posts.sql: a thesis is a Callout row with its asset,
-- stance, entry and target, linked one-to-one to the Post that carries it in
-- the feed (founder 2026-12-07: ship the accepted thesis designs to beta;
-- designs 3, 8 and 9 of the review).
--
-- NOT YET APPLIED. Each statement needs the founder's yes before it runs.
-- Apply BEFORE the deploy whose schema.prisma names these columns:
--   - POST /api/theses writes them;
--   - the feed shaper reads them (inside a try/catch: before this file the
--     feed still renders, thesis posts show as plain text);
--   - every other Callout read selects its columns explicitly, the profile
--     Call Outs tab included, so no existing page depends on this file.
--
--   npx prisma db execute --file ./prisma/sql/2026-12-07-thesis-posts.sql --schema ./prisma/schema.prisma
--
-- Read-only check, before and after:
--   SELECT column_name, data_type FROM information_schema.columns
--    WHERE table_name = 'Callout' ORDER BY ordinal_position;
--   SELECT conname FROM pg_constraint WHERE conrelid = '"Callout"'::regclass;
--
-- ADDITIVE ONLY: ten NULLABLE columns on an existing table (metadata-only,
-- no rewrite; every existing row reads NULL), two unique indexes, and one
-- foreign key that validates instantly because every existing postId is
-- NULL. Nothing existing is altered, dropped, truncated or rewritten.
-- Idempotent: IF NOT EXISTS everywhere, the constraint behind a guard.
-- No CHECK constraints (widening one later would need a drop).
--
-- The columns:
--   assetClass      MEME | STOCK | PERP | NFT: the category tag in Create
--                   Thesis and the marker that this row is a thesis.
--   assetChain      the chain plate on the bubble's art (solana, base,
--                   robinhood, ethereum, hyperevm), as posted.
--   assetTicker     the ticker under the name ($GRAIN, NVDAx, BTC-PERP).
--   assetImageUrl   the bubble's art, as posted.
--   stance          LONG | SHORT. marketSide keeps the YES / NO of market
--                   calls, so the two meanings never mix.
--   entryPriceUsd   Entry: the verified fill's average price, or the
--                   server's own price at posting. calledAtMarketCapUsd is a
--                   market cap, not a price.
--   targetPriceUsd  Target, from Create Thesis. DECIMAL(20,12) holds up to
--                   eight whole digits; the route caps it below that.
--   leverage        a perp's leverage, read on the server from the author's
--                   position after the fill. Never typed by the author.
--   tradeRef        the fill a thesis was posted from ("hl-testnet:<oid>").
--                   Unique: one thesis per fill.
--   postId          the Post that gives the thesis its place in the feed,
--                   likes, replies and reposts. Unique (one-to-one). ON
--                   DELETE SET NULL: deleting the post never deletes the
--                   Callout row or, through its cascade, any reward rows;
--                   the thesis text lives only in the post body, so it goes
--                   with the post.

ALTER TABLE "Callout"
  ADD COLUMN IF NOT EXISTS "assetClass" TEXT,
  ADD COLUMN IF NOT EXISTS "assetChain" TEXT,
  ADD COLUMN IF NOT EXISTS "assetTicker" TEXT,
  ADD COLUMN IF NOT EXISTS "assetImageUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "stance" TEXT,
  ADD COLUMN IF NOT EXISTS "entryPriceUsd" DECIMAL(20,12),
  ADD COLUMN IF NOT EXISTS "targetPriceUsd" DECIMAL(20,12),
  ADD COLUMN IF NOT EXISTS "leverage" INTEGER,
  ADD COLUMN IF NOT EXISTS "tradeRef" TEXT,
  ADD COLUMN IF NOT EXISTS "postId" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "Callout_tradeRef_key" ON "Callout"("tradeRef");

CREATE UNIQUE INDEX IF NOT EXISTS "Callout_postId_key" ON "Callout"("postId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Callout_postId_fkey') THEN
    ALTER TABLE "Callout"
      ADD CONSTRAINT "Callout_postId_fkey"
      FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE SET NULL;
  END IF;
END $$;
