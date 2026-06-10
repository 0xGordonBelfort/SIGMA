-- CreateEnum
CREATE TYPE "StreamSpaceType" AS ENUM ('CREATOR', 'COMMUNITY');

-- AlterTable
ALTER TABLE "Stream" ADD COLUMN     "spaceType" "StreamSpaceType" NOT NULL DEFAULT 'COMMUNITY';
