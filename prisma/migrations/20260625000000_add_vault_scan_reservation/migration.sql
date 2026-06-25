-- Per-scan asset/signature reservation breadcrumb for the Vault award engine.
-- reservedAssetId is UNIQUE on a nullable column: Postgres treats NULLs as distinct, so many
-- un-reserved rows coexist while any non-null leaf can be claimed by at most one scan.

-- AlterTable
ALTER TABLE "DiamondVaultScan" ADD COLUMN     "reservedAssetId" TEXT,
ADD COLUMN     "reservedTxSigs" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateIndex
CREATE UNIQUE INDEX "DiamondVaultScan_reservedAssetId_key" ON "DiamondVaultScan"("reservedAssetId");
