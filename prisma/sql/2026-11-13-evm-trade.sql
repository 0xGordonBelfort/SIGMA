-- 2026-11-13-evm-trade.sql — persisted Robinhood (EVM) trade tape + index cursor.
--
-- ✅ APPLIED 2026-11-14 on the founder's go, after PR #74 merged: 5 statements,
-- one at a time, row counts on 11 tables and the @max row hash identical
-- before and after every statement. Both tables created empty; all five
-- indexes valid; EvmTrade_venue_check and EvmTrade_side_check present.
-- Founder rule (2026-10-16, restated 2026-11-13): additive only — new tables
-- and new indexes. Nothing dropped, truncated, deleted or rewritten; no
-- existing table or column is touched. Every statement is IF NOT EXISTS, so a
-- re-run is a no-op. Show each statement before it runs, one at a time, with
-- row counts before and after. NEVER via `prisma db push`.
--
-- The Prisma models (EvmTrade, EvmIndexCursor in prisma/schema.prisma) landed
-- in the change right after the apply, so the generated client never
-- described a table the database did not have. Prisma cannot express the two
-- CHECK constraints; the models document them.
--
-- ── WHY ──
-- The Robinhood tape is served today by a BOUNDED LIVE SCAN of eth_getLogs
-- (src/lib/evm/poolEvents.ts, capped at ~6 h of 0.1 s blocks), so the Stats
-- card's 24h/7d/all windows stay null and indexMarkets reports no 24h volume
-- (VOLUME_NEEDS_TRADE_INDEX). Persisting curve Trade + pool Swap events here,
-- with a cursor per (chain, venue) so each cron tick reads only new blocks, is
-- what lets those windows be computed DB-side the way TokenTrade/DexSwap
-- already are on Solana.
--
-- ── UNITS ──
-- quoteAmount / tokenAmount / fee are RAW integers: wei (or the ERC-20 quote's
-- raw units) and token base units (18 decimals). numeric(78,0) holds any
-- uint256 exactly. No USD column: USD is derived at read time from these and
-- the live ETH/USD rate, never stored as if it were a fill-time fact.
--
-- ── REORGS ──
-- A row is unique on (chain, tx, logIndex), so without the block's HASH a
-- reorged-out log would keep its row forever and a re-mined replacement in a
-- different block would never be re-read past an advanced cursor: a phantom
-- or doubled trade in the 24h/7d stats this table exists to feed. So:
--   • every row stores its "blockHash";
--   • the cursor stores the hash of "lastBlock" ("lastBlockHash");
--   • the writer indexes only up to head − CONFIRMATIONS (a lag, not head);
--   • each tick first re-reads the block at "lastBlock": if its hash is not
--     "lastBlockHash", it rewinds the cursor and re-reads from there. A log
--     re-mined in another block upserts its own (chain, tx, logIndex) row with
--     the new block number + hash; a row whose log is no longer on the
--     canonical chain is FLAGGED "orphaned" and excluded from stats — never
--     deleted (founder rule: no DELETE, ever).
-- The writer is not built; this SQL only makes a reorg DETECTABLE and
-- repairable without a delete. Columns only, nothing else.

-- §1 the tape: one row per on-chain event, idempotent on (chain, tx, logIndex)
CREATE TABLE IF NOT EXISTS "EvmTrade" (
  "id" TEXT PRIMARY KEY,
  "chainId" INTEGER NOT NULL,
  -- 'curve' = SigmaBondingCurve Trade; 'pool' = SigmaPool Swap
  "venue" TEXT NOT NULL CHECK ("venue" IN ('curve', 'pool')),
  "venueAddress" TEXT NOT NULL,
  "tokenAddress" TEXT NOT NULL,
  "trader" TEXT NOT NULL,
  "side" TEXT NOT NULL CHECK ("side" IN ('buy', 'sell')),
  "quoteAmount" NUMERIC(78, 0) NOT NULL,
  "tokenAmount" NUMERIC(78, 0) NOT NULL,
  "fee" NUMERIC(78, 0) NOT NULL,
  "blockNumber" BIGINT NOT NULL,
  -- the block this log was read from; a mismatch with the chain = reorged
  "blockHash" TEXT NOT NULL,
  -- true once a re-read finds this log off the canonical chain (never deleted)
  "orphaned" BOOLEAN NOT NULL DEFAULT false,
  "blockTime" TIMESTAMP(3) NOT NULL,
  "txHash" TEXT NOT NULL,
  "logIndex" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS "EvmTrade_chainId_txHash_logIndex_key"
  ON "EvmTrade" ("chainId", "txHash", "logIndex");

CREATE INDEX IF NOT EXISTS "EvmTrade_tokenAddress_blockNumber_idx"
  ON "EvmTrade" ("tokenAddress", "blockNumber" DESC);

CREATE INDEX IF NOT EXISTS "EvmTrade_trader_idx"
  ON "EvmTrade" ("trader");

-- §2 the cursor: last fully-indexed block per key, e.g. '46630:pool:0xabc…'
CREATE TABLE IF NOT EXISTS "EvmIndexCursor" (
  "key" TEXT PRIMARY KEY,
  "chainId" INTEGER NOT NULL,
  "lastBlock" BIGINT NOT NULL,
  -- hash of "lastBlock" when it was indexed; checked before every advance
  "lastBlockHash" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
