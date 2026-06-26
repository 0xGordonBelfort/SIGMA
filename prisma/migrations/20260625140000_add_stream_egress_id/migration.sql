-- Streams data-layer: Stream.egressId — LiveKit egress id for the live HLS egress
-- (set on go-live, cleared on stop/end; lets the egress webhook correlate events
-- back to a stream and lets stop target the exact egress).

-- AlterTable
ALTER TABLE "Stream" ADD COLUMN     "egressId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Stream_egressId_key" ON "Stream"("egressId");
