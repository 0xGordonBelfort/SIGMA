-- Whitelist-Only Bonding Curve (Presale / PUMP_MAX opt-in).
-- Only wallets linked to a @handle in "LaunchWhitelistEntry" may buy on
-- the launch's bonding curve. Enforced at the product layer (UI + API)
-- today; hard on-chain enforcement requires a program change.

-- TokenLaunch: opt-in flag + graduation timing.
ALTER TABLE "TokenLaunch" ADD COLUMN "whitelistBondingCurve" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TokenLaunch" ADD COLUMN "bondingMaxDays" INTEGER NOT NULL DEFAULT 30;
ALTER TABLE "TokenLaunch" ADD COLUMN "customGraduationAt" TIMESTAMP(3);
ALTER TABLE "TokenLaunch" ADD COLUMN "bondingGraduationFiredAt" TIMESTAMP(3);

-- Cheap scan for the auto-graduate cron (live whitelist curves).
CREATE INDEX "TokenLaunch_whitelistBondingCurve_status_idx"
  ON "TokenLaunch" ("whitelistBondingCurve", "status");

-- One row per (mint, @handle) on a launch's allowlist.
CREATE TABLE "LaunchWhitelistEntry" (
  "id"        TEXT NOT NULL,
  "mint"      TEXT NOT NULL,
  "username"  TEXT NOT NULL,
  "userId"    TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LaunchWhitelistEntry_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LaunchWhitelistEntry_mint_username_key"
  ON "LaunchWhitelistEntry" ("mint", "username");
CREATE INDEX "LaunchWhitelistEntry_mint_idx"
  ON "LaunchWhitelistEntry" ("mint");
CREATE INDEX "LaunchWhitelistEntry_username_idx"
  ON "LaunchWhitelistEntry" ("username");
CREATE INDEX "LaunchWhitelistEntry_userId_idx"
  ON "LaunchWhitelistEntry" ("userId");

ALTER TABLE "LaunchWhitelistEntry"
  ADD CONSTRAINT "LaunchWhitelistEntry_mint_fkey"
  FOREIGN KEY ("mint") REFERENCES "TokenLaunch" ("mint")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LaunchWhitelistEntry"
  ADD CONSTRAINT "LaunchWhitelistEntry_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User" ("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
