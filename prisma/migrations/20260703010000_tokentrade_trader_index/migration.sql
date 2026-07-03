-- Portfolio activity feed queries TokenTrade by traderAddress, newest-first.
-- CreateIndex
CREATE INDEX "TokenTrade_traderAddress_createdAt_idx" ON "TokenTrade"("traderAddress", "createdAt");
