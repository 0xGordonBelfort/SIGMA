import "server-only";

// Shared, idempotent ledger transitions for Vault scans — used by BOTH the live scan route
// and the reconciliation sweeper, so the "refund exactly once" rule has a single home.
import { prisma } from "@/lib/prisma";

/**
 * Refund a still-PENDING Vault scan: flip it REFUNDED and credit back EXACTLY what that scan
 * was charged, once. The `status: "PENDING"` guard on the conditional update is the idempotency
 * key — a second call (a retry, or the sweeper racing the live route) matches zero rows and
 * credits nothing, so a scan can never be over-credited. Returns true iff THIS call performed
 * the refund (the row was still PENDING and is now REFUNDED).
 *
 * THE AMOUNT IS NOT A PARAMETER, ON PURPOSE. The scan-in price is TIERED by the scanner's badge
 * (500 gold check / 1,000 Δ-or-Matrix / 2,000 free), so there is no constant that is "the" cost:
 * refunding a constant would over-credit a free-tier user by 1,500 or short-change them by the
 * same. This helper reads DiamondVaultScan.cost — the amount actually debited, persisted by the
 * charging transaction — inside its own transaction. A caller CANNOT pass a wrong number because
 * a caller cannot pass a number at all.
 *
 * `userId` is a caller-asserted identity CHECK, not the credit target: the credit always goes to
 * the row's own `userId`, so a mismatched caller refunds nobody.
 *
 * Refunding also RELEASES the leaf reservation (`reservedAssetId` → null) so a leaf a
 * never-delivered win had claimed returns to the awardable pool. (Recovery — when a reserved
 * leaf's transfer actually landed — does NOT go through here; the sweeper settles those to
 * AWARDED directly, keeping the reservation.)
 */
export async function refundPendingScan(
  scanId: string,
  userId: string
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    // The persisted charge for THIS scan. Read inside the tx, alongside the status flip.
    const row = await tx.diamondVaultScan.findUnique({
      where: { id: scanId },
      select: { userId: true, cost: true },
    });
    if (!row) {
      console.error("[vaultLedger] refund requested for a missing scan row", scanId);
      return false;
    }
    if (row.userId !== userId) {
      console.error(
        "[vaultLedger] refund identity mismatch — refusing to credit",
        scanId,
        userId
      );
      return false;
    }
    const moved = await tx.diamondVaultScan.updateMany({
      where: { id: scanId, status: "PENDING" },
      data: { status: "REFUNDED", settledAt: new Date(), reservedAssetId: null },
    });
    if (moved.count === 0) return false;
    await tx.user.update({
      where: { id: row.userId },
      // row.cost — what this scan actually paid, never a constant and never recomputed.
      data: { greenDiamonds: { increment: row.cost } },
    });
    return true;
  });
}
