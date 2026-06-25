-- Diamonds earned by hearting a stream, aggregated per (stream, sender). Mirrors StreamHeart.

-- CreateTable
CREATE TABLE "StreamDiamond" (
    "id" TEXT NOT NULL,
    "streamId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StreamDiamond_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StreamDiamond_senderId_idx" ON "StreamDiamond"("senderId");

-- CreateIndex
CREATE INDEX "StreamDiamond_streamId_idx" ON "StreamDiamond"("streamId");

-- CreateIndex
CREATE UNIQUE INDEX "StreamDiamond_streamId_senderId_key" ON "StreamDiamond"("streamId", "senderId");

-- AddForeignKey
ALTER TABLE "StreamDiamond" ADD CONSTRAINT "StreamDiamond_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StreamDiamond" ADD CONSTRAINT "StreamDiamond_streamId_fkey" FOREIGN KEY ("streamId") REFERENCES "Stream"("id") ON DELETE CASCADE ON UPDATE CASCADE;
