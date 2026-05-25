-- CreateEnum
CREATE TYPE "CalloutSubjectKind" AS ENUM ('TOKEN', 'MARKET');

-- CreateEnum
CREATE TYPE "CalloutStatus" AS ENUM ('OPEN', 'RESOLVED');

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'CALLOUT';

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "calloutId" TEXT;

-- CreateTable
CREATE TABLE "Callout" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "subjectKind" "CalloutSubjectKind" NOT NULL,
    "subjectId" TEXT NOT NULL,
    "subjectName" TEXT,
    "calledAtMarketCapUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "lastMultipleAwarded" INTEGER NOT NULL DEFAULT 1,
    "status" "CalloutStatus" NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "Callout_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CalloutReward" (
    "id" TEXT NOT NULL,
    "calloutId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "multiple" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CalloutReward_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Callout_userId_createdAt_idx" ON "Callout"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "Callout_status_createdAt_idx" ON "Callout"("status", "createdAt");

-- CreateIndex
CREATE INDEX "CalloutReward_userId_idx" ON "CalloutReward"("userId");

-- CreateIndex
CREATE INDEX "CalloutReward_calloutId_idx" ON "CalloutReward"("calloutId");

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_calloutId_fkey" FOREIGN KEY ("calloutId") REFERENCES "Callout"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Callout" ADD CONSTRAINT "Callout_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalloutReward" ADD CONSTRAINT "CalloutReward_calloutId_fkey" FOREIGN KEY ("calloutId") REFERENCES "Callout"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalloutReward" ADD CONSTRAINT "CalloutReward_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
