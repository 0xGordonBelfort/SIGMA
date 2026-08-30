-- 2026-08-30-compression-solana-only.sql — compression is a Solana primitive.
--
--   npx prisma db execute --file ./prisma/sql/2026-08-30-compression-solana-only.sql --schema ./prisma/schema.prisma
--
-- Additive and idempotent. NOTHING is dropped and no row is rewritten.
--
-- WHY A DATABASE CONSTRAINT AND NOT JUST A ROUTE CHECK
--   cNFTs are state compression + a Bubblegum merkle tree — a Solana-only
--   construct. On Ethereum and Robinhood Chain (an Arbitrum Orbit EVM L2) the
--   standard is ERC-721 and there is nothing to compress. A persisted
--   `compressed = true` on an EVM row is not a cosmetic error: it tells the
--   mint adapter, the unified catalog and the marketplace that a compressed
--   asset exists on a chain that cannot hold one.
--
-- EXISTING ROWS ARE SAFE. Every collection created before multi-chain minting
-- has chain NULL, and the constraint permits NULL: a DB-only collection has no
-- chain to contradict, and `compressed` there is inert. Only an explicitly
-- EVM-chained row is constrained.
ALTER TABLE "Collection" DROP CONSTRAINT IF EXISTS "Collection_compression_solana_only_ck";
ALTER TABLE "Collection" ADD CONSTRAINT "Collection_compression_solana_only_ck"
  CHECK (
    "chain" IS NULL
    OR "chain" = 'SOLANA'
    OR "compressed" = false
  );
