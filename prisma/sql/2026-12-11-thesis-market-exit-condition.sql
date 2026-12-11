-- 2026-12-11-thesis-market-exit-condition.sql: a thesis market's exit
-- condition, its author's seed and whether it takes real money, in structured
-- columns, and the market's link to its thesis
-- (founder 2026-12-11: "Every thesis market needs a target price field — the
-- asset, above or below, the exact level, and the deadline. That exit is what
-- the oracle checks at resolution … the condition has to be machine-readable
-- or the resolution can't run.").
--
-- NOT YET APPLIED. Each statement needs the founder's yes before it runs.
-- Until it runs, Create Thesis posts plain theses as before, and a thesis
-- with a market answers MARKETS_NOT_READY with nothing written (the market's
-- raw UPDATE in src/lib/thesis/market.ts fails, so its transaction rolls back).
-- The feed's lookup of attached markets reads none until then, by design.
--
--   npx prisma db execute --file ./prisma/sql/2026-12-11-thesis-market-exit-condition.sql --schema ./prisma/schema.prisma
--
-- Read-only check, before and after (after: six rows: text, text, text,
-- numeric 20/12, numeric 20/6, text — if a column already existed with
-- another type, IF NOT EXISTS skipped it and this shows it):
--   SELECT column_name, data_type, numeric_precision, numeric_scale
--     FROM information_schema.columns
--    WHERE table_name = 'PredictionMarket'
--      AND column_name IN ('thesisId', 'priceSource', 'priceSourceRef', 'exitLevelUsd', 'authorSeedUsdc', 'moneyMode');
--   SELECT indexname FROM pg_indexes
--    WHERE tablename = 'PredictionMarket' AND indexname = 'PredictionMarket_thesisId_key';
--   SELECT conname FROM pg_constraint
--    WHERE conrelid = '"PredictionMarket"'::regclass AND conname = 'PredictionMarket_thesisId_fkey';
--
-- ADDITIVE ONLY: six NULLABLE columns on an existing table (metadata-only,
-- no rewrite; every existing row reads NULL), one unique index, and one
-- foreign key that validates instantly because every existing thesisId is
-- NULL. Nothing existing is altered, dropped, truncated or rewritten.
-- Idempotent: IF NOT EXISTS everywhere, the constraint behind a guard.
-- No CHECK constraints (widening one later would need a drop).
--
-- WHAT IS REUSED, NOT ADDED. The rest of the condition goes in columns
-- PredictionMarket already has: comparator (the author's side: Bullish/Long
-- → GTE, at or above the exit price; Bearish/Short → LTE),
-- thresholdUsd (the level, when it fits DECIMAL(20,6)), resolvesAt (the
-- deadline), closesAt (when betting stops: 60 s before the deadline on a
-- 5-minute market, at most an hour), pythFeedId (a major's feed),
-- durationSeconds, and tokenMint (the thesis's subject key, which keeps the
-- market off the site-wide feed and out of the paper resolve cron).
--
-- The columns:
--   thesisId        the thesis (Callout.id) this market is attached to.
--                   Unique: one market per thesis (the row's market icon is
--                   blue with none, green with one). ON DELETE SET NULL: a
--                   deleted thesis row never deletes a market, which may hold
--                   money once its escrow opens it; the condition below is all
--                   the oracle needs.
--   priceSource     MAJOR | SIGMA | STOCK: which oracle path settles it (a
--                   Pyth feed; a Sigma launch's own pool reserves; the
--                   Chainlink feed that prices a stock's share).
--   priceSourceRef  what that path reads, never a ticker: the Pyth feed id;
--                   "solana:<mint>" or "robinhood:<0x… lowercased>"; or
--                   "ethereum:<Chainlink feed proxy, lowercased>".
--   exitLevelUsd    the exact level at twelve decimals, the precision of the
--                   thesis's own Entry and Target. thresholdUsd keeps six
--                   decimals (prediction-escrow's threshold_e6), which every
--                   major and stock level fits, and which a Sigma token's level
--                   often does not (a fresh launch trades near $0.0000056):
--                   such a market has thresholdUsd NULL, never a rounded one.
--   authorSeedUsdc  the author's seed (founder 2026-12-11: "the author
--                   deposits it to open a real-money market"): an amount they
--                   choose, at least $100, in USD (the escrow holds USDC). It
--                   is the market's opening YES liquidity at 50/50 (the YES /
--                   NO outcomes are written at 0.5). Recorded at creation;
--                   the deposit itself is the escrow's, when it lands.
--   moneyMode       REAL | PLAY: whether the market may take real money
--                   (founder 2026-12-11, with the resolution spec's defaults:
--                   majors only while the Pyth plan is active, Sigma pool
--                   tokens play money until the price history exists, stocks
--                   real). Decided by the server at creation. Only a REAL row
--                   may ever be opened with real money; NULL on every market
--                   that is not a thesis market.
--
-- THE PRISMA MODEL CHANGE THAT GOES WITH IT (proposed, not applied here:
-- schema.prisma is being edited on another branch). Until it lands, the app
-- writes and reads these six columns with raw SQL only.
--
--   model PredictionMarket {
--     …
--     // THESIS MARKET exit condition (2026-12-11), hand-applied by
--     // prisma/sql/2026-12-11-thesis-market-exit-condition.sql.
--     thesisId       String?   @unique
--     thesis         Callout?  @relation("CalloutMarket", fields: [thesisId], references: [id], onDelete: SetNull, onUpdate: NoAction)
--     priceSource    String?
--     priceSourceRef String?
--     exitLevelUsd   Decimal?  @db.Decimal(20, 12)
--     authorSeedUsdc Decimal?  @db.Decimal(20, 6)
--     moneyMode      String?
--   }
--
--   model Callout {
--     …
--     // The thesis market attached to this thesis, if any (no column here).
--     market PredictionMarket? @relation("CalloutMarket")
--   }

ALTER TABLE "PredictionMarket"
  ADD COLUMN IF NOT EXISTS "thesisId" TEXT,
  ADD COLUMN IF NOT EXISTS "priceSource" TEXT,
  ADD COLUMN IF NOT EXISTS "priceSourceRef" TEXT,
  ADD COLUMN IF NOT EXISTS "exitLevelUsd" DECIMAL(20,12),
  ADD COLUMN IF NOT EXISTS "authorSeedUsdc" DECIMAL(20,6),
  ADD COLUMN IF NOT EXISTS "moneyMode" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "PredictionMarket_thesisId_key" ON "PredictionMarket"("thesisId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PredictionMarket_thesisId_fkey') THEN
    ALTER TABLE "PredictionMarket"
      ADD CONSTRAINT "PredictionMarket_thesisId_fkey"
      FOREIGN KEY ("thesisId") REFERENCES "Callout"("id") ON DELETE SET NULL;
  END IF;
END $$;
