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

/**
 * Bump the redemption counter. NOT on completion, despite what this line used
 * to say: both org rails call it at QUOTE time — the USDC init POST before any
 * signature is claimed or USDC moves, and the Stripe rail as soon as a payable
 * Checkout session exists — so the counter counts quotes issued, not sales.
 * Nothing releases it: this increment is the ONLY writer of redemptionCount in
 * the repo (no decrement on abandonment, a 402, a 503, or a discarded quote),
 * so anyone who can reach an org checkout can exhaust a capped code without
 * ever paying. Bound that per user by setting maxPerUser alongside
 * maxRedemptions — resolveDiscountCode counts DiscountRedemption rows, which
 * are written at that same quote-time moment. Whether maxRedemptions should
 * count holds or sales is an open product decision; see the call-site comment
 * in orgs/[slug]/checkout/route.ts.
 *
 * The increment is GUARDED, not blind. resolveDiscountCode only ever compares
 * a snapshot of redemptionCount taken at validation time, so two concurrent
 * checkouts of a maxRedemptions:1 code both pass that gate; re-stating the cap
 * inside the UPDATE (WHERE redemptionCount < maxRedemptions) is what actually
 * enforces it, because Postgres re-evaluates the predicate under the row lock
 * and the loser updates zero rows. Do not simplify this back to a plain
 * increment.
 *
 * updateMany also has no RETURNING list, so unlike a default `update` it
 * cannot trip P2022 on a column the DB doesn't have yet.
 *
 * Returns false when the redemption was NOT consumed — cap already exhausted,
 * code gone, or the write failed — so a caller can decline to hand out the
 * discount. Never throws: the counter must not 500 a checkout.
 */
export async function bumpDiscountRedemption(id: string): Promise<boolean> {
  try {
    const row = await prisma.orgDiscountCode.findUnique({
      where: { id },
      // maxRedemptions predates the 2026-07-31 migration, so this read is safe
      // whatever the schema state.
      select: { maxRedemptions: true },
    });
    if (!row) return false;
    const { count } = await prisma.orgDiscountCode.updateMany({
      where:
        row.maxRedemptions === null
          ? { id }
          : { id, redemptionCount: { lt: row.maxRedemptions } },
      data: { redemptionCount: { increment: 1 } },
    });
    return count > 0;
  } catch (err) {
    // Logged rather than swallowed: a silently-failing bump under-enforces the
    // cap forever, which is exactly the failure this function exists to stop.
    console.error(
      "[org-billing] discount redemption bump failed:",
      err instanceof Error ? err.message : err
    );
    return false;
  }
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
