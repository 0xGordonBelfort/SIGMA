-- Record WHICH creator wallet a USDC super chat was quoted against.
--
-- The create route hands the client a destination (embedded Sigma Wallet →
-- legacy external → treasury) and the confirm route re-derived that same
-- chain independently. If the creator linked or changed a wallet between the
-- two calls, confirm expected a different address than the viewer was told to
-- pay and rejected a perfectly good payment with PAYMENT_NOT_VERIFIED.
--
-- Confirm now prefers this recorded value and only falls back to re-deriving
-- for rows created before the column existed (i.e. the old behavior, so no
-- in-flight tip breaks on deploy). Null for card payments, which have no
-- on-chain destination.

-- AlterTable
ALTER TABLE "SuperChat" ADD COLUMN     "creatorWallet" TEXT;
