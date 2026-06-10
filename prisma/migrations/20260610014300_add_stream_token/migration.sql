-- CreateEnum
CREATE TYPE "StreamTokenRole" AS ENUM ('TRADE', 'OVERLAY', 'PINNED');

-- CreateTable
CREATE TABLE "StreamToken" (
    "id" TEXT NOT NULL,
    "streamId" TEXT NOT NULL,
    "mint" TEXT NOT NULL,
    "role" "StreamTokenRole" NOT NULL DEFAULT 'PINNED',
    "attachedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StreamToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StreamToken_mint_idx" ON "StreamToken"("mint");

-- CreateIndex
CREATE UNIQUE INDEX "StreamToken_streamId_mint_key" ON "StreamToken"("streamId", "mint");

-- AddForeignKey
ALTER TABLE "StreamToken" ADD CONSTRAINT "StreamToken_streamId_fkey" FOREIGN KEY ("streamId") REFERENCES "Stream"("id") ON DELETE CASCADE ON UPDATE CASCADE;
