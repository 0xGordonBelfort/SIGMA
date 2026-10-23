-- 2026-10-23-thesis-market-token.sql — the token a thesis market is about
-- (founder 2026-10-23, beta item 26: "Fully expanded modal, below recent
-- callouts, add thesis markets section. … Thesis markets are binary yes-no
-- conviction bets — poster seeds pool with opening position, others buy
-- yes or no.").
-- NOT YET APPLIED — flagged to the founder with the beta-pass report.
--
-- WHAT IT IS FOR: PredictionMarket has no link to a token, so the trading
-- modal could not list the markets posted against one. One nullable column,
-- NULL for every existing market, plus the index the modal's list reads.
--
-- schema.prisma declares the column (the beta pass commit "Trading modal:
-- thesis markets, holder theses, the holder menu"). Until this file is
-- applied, GET/POST /api/launchpad/[mint]/thesis-markets fail P2022; every
-- other PredictionMarket read that selects default scalars (the open
-- markets feed, the bet route) fails the same way — apply BEFORE deploying.
--
--   npx prisma db execute --file ./prisma/sql/2026-10-23-thesis-market-token.sql --schema ./prisma/schema.prisma
--
-- ADDITIVE ONLY: one NULLABLE column on an existing table (metadata-only,
-- no rewrite) and one index. No ALTER of an existing column, no
-- DROP/TRUNCATE/DELETE/UPDATE. Idempotent: IF NOT EXISTS.

ALTER TABLE "PredictionMarket"
  ADD COLUMN IF NOT EXISTS "tokenMint" TEXT;

CREATE INDEX IF NOT EXISTS "PredictionMarket_tokenMint_status_idx"
  ON "PredictionMarket"("tokenMint", "status");
