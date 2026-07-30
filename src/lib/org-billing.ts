// Helpers shared between the org checkout endpoints (Stripe + USDC) and
// the discount-code validate endpoint. Single source of truth for:
//   - checking whether the redeeming user is on the free-access whitelist
//   - the PERCENT-shaped view of a discount code its three checkout callers
//     already compile against
//
// Discount resolution and the money math themselves now live in
// src/lib/discounts.ts (which also understands FIXED amounts, per-user caps
// and the redemption ledger). Everything below is a thin façade over it so
// the existing call sites keep their exact shapes and error strings.
import { prisma } from "@/lib/prisma";
import { computeDiscountCents, resolveDiscountCode } from "@/lib/discounts";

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
  const resolved = await resolveDiscountCode(raw);
  if (!resolved) return null;
  if (!resolved.ok) return { ok: false, error: resolved.error };
  if (resolved.kind !== "PERCENT") {
    // This resolver's callers can only apply a percentage (Stripe's
    // percent_off, applyPercentOffCents). Handing them a FIXED code would
    // charge full price AFTER the redemption was consumed, so refuse it
    // here — percent-and-fixed-aware callers use resolveDiscountCode.
    return { ok: false, error: "CODE_INVALID_CONFIG" };
  }
  return {
    ok: true,
    id: resolved.id,
    code: resolved.code,
    percentOff: resolved.percentOff,
  };
}

/** Bump the redemption counter once the org checkout actually completes. */
export async function bumpDiscountRedemption(id: string) {
  await prisma.orgDiscountCode.update({
    where: { id },
    data: { redemptionCount: { increment: 1 } },
    // Return only the id: a default update SELECTs every column, which would
    // throw P2022 (and silently no-op behind the .catch) until the migration
    // adding kind/amountOffCents/label/maxPerUser lands.
    select: { id: true },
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

/**
 * Apply a percentOff to a cents amount, i.e. the amount STILL PAYABLE.
 * Derived from computeDiscountCents so percent math has exactly one home;
 * both org prices are whole dollars, so this stays cent-for-cent identical
 * to the arithmetic it replaced.
 */
export function applyPercentOffCents(cents: number, percentOff: number): number {
  if (!percentOff) return cents;
  const off = computeDiscountCents(
    { kind: "PERCENT", percentOff, amountOffCents: null },
    cents
  );
  return Math.max(0, Math.round(cents) - off);
}
