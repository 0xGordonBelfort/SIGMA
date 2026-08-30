-- 2026-08-30-whitelist-merkle.sql — freeze the presale whitelist membership set.
--
--   npx prisma db execute --file ./prisma/sql/2026-08-30-whitelist-merkle.sql --schema ./prisma/schema.prisma
--   npx prisma generate
--
-- Idempotent: both statements are ADD COLUMN IF NOT EXISTS. Additive only —
-- nothing is dropped, nothing is backfilled, and every existing row keeps NULL
-- in both new columns (which is the correct value for them: no launch created
-- before this ever selected PresaleWhitelist, because the client had no code
-- path to do so).
--
-- WHY THESE COLUMNS EXIST
--   create_launch writes Market.whitelist_root ONCE and no instruction updates
--   it, so a launch's allowlist is frozen at the moment it is signed. The
--   proof endpoint has to rebuild the same tree months later. Rebuilding it
--   from usernames cannot work: LaunchWhitelistEntry.userId is null for a
--   handle that was unregistered at creation, and the day that person signs up
--   the rebuilt tree gains a leaf, the computed root stops matching the
--   on-chain one, and EVERY buyer's proof fails at once — including the ones
--   who were verifying fine yesterday.
--
--   Storing the resolved wallet per entry makes the leaf set immutable, and
--   storing the root lets the server detect drift instead of discovering it
--   through a wave of failed buys.

ALTER TABLE "LaunchWhitelistEntry" ADD COLUMN IF NOT EXISTS "wallet" TEXT;
ALTER TABLE "TokenLaunch"          ADD COLUMN IF NOT EXISTS "whitelistRoot" TEXT;
