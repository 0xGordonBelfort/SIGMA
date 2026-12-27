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
// MAXX AI has no badge there yet, so it comes from the one function that decides
// who has it (connected-apps/access.ts): when its checkout opens, that function
// reads the subscription, and this price follows by itself.
//
// The client is never asked. A request that claims "I have MAXX AI" is ignored;
// the only input is the account row from the server session.
import { getBadgesForUser } from "@/lib/badges";
import { getMaxAiAccess } from "@/lib/connected-apps/access";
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
  user: { id: string; isAdmin?: boolean | null; email?: string | null } | null | undefined
): Promise<VaultCharge> {
  if (!user) return VAULT_CHARGE_FREE;
  // The ONLY thing this wrapper does: fetch the badges the user actually sees and whether they
  // have MAXX AI, then hand both to the pure pricer. All the pricing logic lives in
  // vaultChargeForBadges, which is why it can be exercised end-to-end by
  // scripts/verify-vault-cost-tiers.ts without a session.
  const [badges, maxx] = await Promise.all([getBadgesForUser(user.id), getMaxAiAccess(user)]);
  return vaultChargeForBadges(badges, maxx.unlocked);
}
