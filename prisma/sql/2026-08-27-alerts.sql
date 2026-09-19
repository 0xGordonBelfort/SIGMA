-- Alerts engine — additive schema for the price/market-cap alert system.
-- Founder 2026-08-27. Apply with `prisma db execute` (NEVER migrate
-- deploy/dev against this project).
--
-- Everything here is additive. The ONE irreversible step is the
-- NotificationType enum value: Postgres cannot drop an enum value once
-- added. Nothing existing is dropped, renamed or retyped.

-- 1. Enums for the Alert model.
DO $$ BEGIN
  CREATE TYPE "AlertSubjectKind" AS ENUM ('TOKEN', 'MARKET');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "AlertMetric" AS ENUM ('PRICE', 'MARKET_CAP', 'CHANGE_24H');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "AlertDirection" AS ENUM ('ABOVE', 'BELOW');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "AlertStatus" AS ENUM ('ARMED', 'TRIGGERED', 'DISABLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. The Alert table.
CREATE TABLE IF NOT EXISTS "Alert" (
  "id"             TEXT NOT NULL,
  "userId"         TEXT NOT NULL,
  "subjectKind"    "AlertSubjectKind" NOT NULL DEFAULT 'TOKEN',
  "subjectId"      TEXT NOT NULL,
  "subjectLabel"   TEXT NOT NULL,
  "metric"         "AlertMetric" NOT NULL,
  "direction"      "AlertDirection" NOT NULL,
  "threshold"      DECIMAL(20,12) NOT NULL,
  "status"         "AlertStatus" NOT NULL DEFAULT 'ARMED',
  "triggeredValue" DECIMAL(20,12),
  "triggeredAt"    TIMESTAMP(3),
  "repeat"         BOOLEAN NOT NULL DEFAULT false,
  "lastCheckedAt"  TIMESTAMP(3),
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Alert_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "Alert_userId_createdAt_idx"
  ON "Alert" ("userId", "createdAt");
-- The sweep's access path: armed rows, grouped by subject.
CREATE INDEX IF NOT EXISTS "Alert_status_subjectKind_subjectId_idx"
  ON "Alert" ("status", "subjectKind", "subjectId");

DO $$ BEGIN
  ALTER TABLE "Alert"
    ADD CONSTRAINT "Alert_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 3. Notification.alertId — nullable, so every existing row stays valid.
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "alertId" TEXT;

DO $$ BEGIN
  ALTER TABLE "Notification"
    ADD CONSTRAINT "Notification_alertId_fkey"
    FOREIGN KEY ("alertId") REFERENCES "Alert"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 4. The one-way step. Postgres cannot remove an enum value afterwards.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'PRICE_ALERT';
