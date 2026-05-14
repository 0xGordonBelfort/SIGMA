// Helpers shared between the org checkout endpoints (Stripe + USDC) and
// the discount-code validate endpoint. Single source of truth for:
//   - resolving a discount code by user input (case-insensitive match)
//   - checking whether the redeeming user is on the free-access whitelist
//   - applying a percentOff to a cents amount
import { prisma } from "@/lib/prisma";

export type DiscountResult =
  | { ok: true; id: string; code: string; percentOff: number }
  | { ok: false; error: string };

/**
 * Look up an org discount code by user input. Case-insensitive on the
 * stored value, plus active/expiry/redemption-cap checks. Returns a
 * structured result so callers can surface the exact reason it failed.
 */
export async function resolveOrgDiscountCode(
  raw: string | null | undefined
): Promise<DiscountResult | null> {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  const row = await prisma.orgDiscountCode.findFirst({
    where: { code: { equals: trimmed, mode: "insensitive" } },
  });
  if (!row) return { ok: false, error: "CODE_NOT_FOUND" };
  if (!row.active) return { ok: false, error: "CODE_INACTIVE" };
  if (row.expiresAt && row.expiresAt.getTime() < Date.now()) {
    return { ok: false, error: "CODE_EXPIRED" };
  }
  if (
    row.maxRedemptions !== null &&
    row.redemptionCount >= row.maxRedemptions
  ) {
    return { ok: false, error: "CODE_REDEMPTION_LIMIT" };
  }
  return {
    ok: true,
    id: row.id,
    code: row.code,
    percentOff: row.percentOff,
  };
}

/** Bump the redemption counter once the org checkout actually completes. */
export async function bumpDiscountRedemption(id: string) {
  await prisma.orgDiscountCode.update({
    where: { id },
    data: { redemptionCount: { increment: 1 } },
  }).catch(() => {});
}

/** Whitelist gate — true if this userId gets free org-badge access. */
export async function isUserOrgWhitelisted(
  userId: string
): Promise<boolean> {
  const row = await prisma.orgWhitelistEntry.findUnique({
    where: { userId },
    select: { id: true },
  });
  return !!row;
}

/** Apply a percentOff to a cents amount; rounds to the nearest cent. */
export function applyPercentOffCents(cents: number, percentOff: number): number {
  if (!percentOff) return cents;
  const pct = Math.max(0, Math.min(100, percentOff));
  const discounted = cents * (1 - pct / 100);
  return Math.max(0, Math.round(discounted));
}
