-- Big Red fee-funded buyback config. Only meaningful when
-- TokenLaunch."bigRedButton" = true.
CREATE TYPE "BigRedMode" AS ENUM ('TARGET_MCAP', 'MANUAL');

ALTER TABLE "TokenLaunch" ADD COLUMN "bigRedMode" "BigRedMode" DEFAULT 'MANUAL';
ALTER TABLE "TokenLaunch" ADD COLUMN "bigRedTargetMcapUsd" DECIMAL(20,6);
