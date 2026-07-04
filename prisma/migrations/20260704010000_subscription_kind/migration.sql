-- Subscription kinds: the Subscription table is repurposed for the badge
-- revenue model. Historical $18 all-access rows stay kind ACCESS (the login
-- gate itself is already removed); new $18/mo personal "Matrix" badge subs
-- are kind GREEN_MATRIX (hollow matrix-green checkmark + 2x Diamond rewards).
-- (Applied to the shared dev DB via `prisma db push`; this file is for fresh
-- environments provisioned with `prisma migrate deploy`.)

-- CreateEnum
CREATE TYPE "SubscriptionKind" AS ENUM ('ACCESS', 'GREEN_MATRIX');

-- AlterTable
ALTER TABLE "Subscription" ADD COLUMN "kind" "SubscriptionKind" NOT NULL DEFAULT 'ACCESS';

-- CreateIndex — the badge + Diamond-multiplier paths probe
-- (userId, kind, status) on every render batch.
CREATE INDEX "Subscription_userId_kind_status_idx" ON "Subscription"("userId", "kind", "status");
