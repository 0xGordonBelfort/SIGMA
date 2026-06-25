import "server-only";

// Shared, idempotent ledger transitions for Vault scans — used by BOTH the live scan route
// and the reconciliation sweeper, so the "refund exactly once" rule has a single home.
import { prisma } from "@/lib/prisma";

/**
 * Refund a still-PENDING Vault scan: flip it REFUNDED and credit the cost back to the user,
 * exactly once. The `status: "PENDING"` guard on the conditional update is the idempotency
 * key — a second call (a retry, or the sweeper racing the live route) matches zero rows and
 * credits nothing, so a scan can never be over-credited. Returns true iff THIS call performed
 * the refund (the row was still PENDING and is now REFUNDED).
 *
 * `cost` is the amount actually debited for that scan (DiamondVaultScan.cost), so a future
 * change to VAULT_COST never refunds the wrong amount for an old row.
 *
 * Refunding also RELEASES the leaf reservation (`reservedAssetId` → null) so a leaf a
 * never-delivered win had claimed returns to the awardable pool. (Recovery — when a reserved
 * leaf's transfer actually landed — does NOT go through here; the sweeper settles those to
 * AWARDED directly, keeping the reservation.)
 */
export async function refundPendingScan(
  scanId: string,
  userId: string,
  cost: number
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const moved = await tx.diamondVaultScan.updateMany({
      where: { id: scanId, status: "PENDING" },
      data: { status: "REFUNDED", settledAt: new Date(), reservedAssetId: null },
    });
    if (moved.count === 0) return false;
    await tx.user.update({
      where: { id: userId },
      data: { greenDiamonds: { increment: cost } },
    });
    return true;
  });
}
