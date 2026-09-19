import "server-only";

// The server's own view of what a Vault scan costs THIS user.
//
// Single source of entitlement: getBadgesForUser() from src/lib/badges.ts — the
// exact function every render path uses to decide which badges appear next to a
// username. We do NOT re-query Subscription / Organization / OrganizationMember
// here, because a second entitlement check is a second thing that can drift from
// the badges the user actually sees. Badges in → tier out, via the pure
// vaultCostTierForBadges() (see src/lib/diamonds/vault.ts for the tier table,
// the cheapest-wins rule and the GRACE_PERIOD decision).
//
// The client is never asked. A request that claims "I am gold check" is ignored;
// the only input is `userId` from the server session.
import { getBadgesForUser } from "@/lib/badges";
import {
  VAULT_COST_BY_TIER,
  vaultChargeForBadges,
  type VaultCostTier,
} from "@/lib/diamonds/vault";

export interface VaultCharge {
  tier: VaultCostTier;
  /** Green Diamonds this user pays for one scan. */
  cost: number;
}

/** The most expensive tier — what an unknown/unauthenticated viewer is quoted.
 *  Quoting the free rate can only ever over-state the price, never under-state
 *  it, so the UI can't promise a discount the server would refuse. */
export const VAULT_CHARGE_FREE: VaultCharge = {
  tier: "FREE",
  cost: VAULT_COST_BY_TIER.FREE,
};

/**
 * Resolve the scan price for a user. Throws only if the badge lookup itself
 * fails — callers that merely DISPLAY the price should catch and fall back to
 * VAULT_CHARGE_FREE; the caller that CHARGES must let it throw rather than
 * guess an amount.
 */
export async function resolveVaultCharge(
  userId: string | null | undefined
): Promise<VaultCharge> {
  if (!userId) return VAULT_CHARGE_FREE;
  // The ONLY thing this wrapper does: fetch the badges the user actually sees, then hand them
  // to the pure pricer. All the pricing logic lives in vaultChargeForBadges, which is why it
  // can be exercised end-to-end by scripts/verify-vault-cost-tiers.ts without a session.
  const badges = await getBadgesForUser(userId);
  return vaultChargeForBadges(badges);
}
