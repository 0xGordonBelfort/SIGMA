-- Group DMs: pairKey becomes nullable (groups are never deduped) + isGroup /
-- title. (Applied to the dev DB via `prisma db push`; this file is for fresh
-- environments provisioned with `prisma migrate deploy`.)

-- AlterTable
ALTER TABLE "Conversation" ALTER COLUMN "pairKey" DROP NOT NULL,
ADD COLUMN     "isGroup" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "title" TEXT;
