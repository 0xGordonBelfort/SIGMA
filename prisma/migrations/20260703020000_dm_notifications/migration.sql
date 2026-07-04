-- Direct-message notifications: a MESSAGE notification type + a conversationId
-- link on Notification so a DM rings the bell and deep-links to its thread.
-- (Applied to the shared dev DB via `prisma db push`; this file is for fresh
-- environments provisioned with `prisma migrate deploy`.)

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'MESSAGE';

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN "conversationId" TEXT;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
