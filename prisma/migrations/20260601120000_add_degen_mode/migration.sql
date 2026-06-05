-- CreateEnum
CREATE TYPE "DegenState" AS ENUM ('NONE', 'PENDING_MINT', 'TRADING', 'BURNING', 'COMPLETE', 'FAILED');

-- AlterTable
ALTER TABLE "TokenLaunch" ADD COLUMN     "degenMode" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "degenUntil" TIMESTAMP(3),
ADD COLUMN     "degenState" "DegenState" NOT NULL DEFAULT 'NONE',
ADD COLUMN     "degenStateAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "TokenLaunch_degenState_degenUntil_idx" ON "TokenLaunch"("degenState", "degenUntil");
