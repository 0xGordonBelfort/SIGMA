-- 002-wallet-backfill.sql — populate Wallet from the legacy User columns.
--
--   npx prisma db execute --file ./prisma/sql/002-wallet-backfill.sql --schema ./prisma/schema.prisma
--
-- Idempotent (ON CONFLICT DO NOTHING). Safe to re-run, and safe to run while
-- the app is live — it only INSERTs, never updates or deletes.
--
-- WHAT IT DOES NOT DO
-- User.ethereumAddress is deliberately NOT backfilled. It is self-declared,
-- unverified, has no chain scope (an address the user typed in for display
-- next to their Bitcoin and Dogecoin addresses), and Sigma has never routed a
-- transaction through it. Promoting it to a spendable Wallet row would mean
-- crediting deposits to an address nobody proved they control. If it is ever
-- wanted, it needs an explicit opt-in verification flow (sign a nonce), not a
-- backfill.

-- ── 1. The Privy embedded Solana wallet → the PRIMARY Solana row ─────────
INSERT INTO "Wallet" (
  "id", "userId", "caip2", "chainType", "address",
  "provider", "isPrimary", "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid()::text,       -- cuid() is client-side; uuid is fine as a surrogate
  u."id",
  'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
  'SOLANA',
  u."embeddedWalletAddress",
  'PRIVY_EMBEDDED',
  TRUE,
  u."createdAt",                 -- preserve real provenance, not backfill time
  NOW()
FROM "User" u
WHERE u."embeddedWalletAddress" IS NOT NULL
  AND u."embeddedWalletAddress" <> ''
ON CONFLICT ("caip2", "address") DO NOTHING;

-- ── 2. The legacy external Solana wallet → a NON-primary Solana row ──────
-- isPrimary is TRUE only when the user has no embedded wallet at all.
-- Two reasons this matters:
--   • The partial unique index forbids a second primary on the same chain, so
--     an unconditional TRUE here would abort the whole statement for every
--     user who has both.
--   • A legacy-only account still needs A primary, or resolveWallet() returns
--     null and that user silently drops out of every wallet-keyed lookup
--     (diamond accrual, bounty payouts, referral attribution).
INSERT INTO "Wallet" (
  "id", "userId", "caip2", "chainType", "address",
  "provider", "isPrimary", "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid()::text,
  u."id",
  'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
  'SOLANA',
  u."walletAddress",
  'EXTERNAL',
  (u."embeddedWalletAddress" IS NULL OR u."embeddedWalletAddress" = ''),
  u."createdAt",
  NOW()
FROM "User" u
WHERE u."walletAddress" IS NOT NULL
  AND u."walletAddress" <> ''
ON CONFLICT ("caip2", "address") DO NOTHING;

-- ── 3. Reconcile — run this after, and expect zero rows ──────────────────
-- Any row returned is a user whose legacy address did not make it into Wallet.
-- Investigate before switching any reader over to the resolver.
--
-- SELECT u."id", u."username", u."embeddedWalletAddress", u."walletAddress"
-- FROM "User" u
-- WHERE (u."embeddedWalletAddress" IS NOT NULL AND u."embeddedWalletAddress" <> '')
--    OR (u."walletAddress" IS NOT NULL AND u."walletAddress" <> '')
-- EXCEPT
-- SELECT u."id", u."username", u."embeddedWalletAddress", u."walletAddress"
-- FROM "User" u
-- JOIN "Wallet" w ON w."userId" = u."id" AND w."chainType" = 'SOLANA';
