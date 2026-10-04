// Pure referral payout-wallet selection — no DB, no `server-only`, so it can be
// unit-tested directly (scripts/referral-resolve-check.ts). The DB reads + the
// ?ref= code→user resolution live in src/lib/referral.ts, which feeds resolved
// candidates into chooseReferrerWallet.
import { isValidSolana } from "@/lib/wallets";

export type ReferrerCandidate = {
  id: string;
  embeddedWalletAddress: string | null;
  walletAddress: string | null;
} | null;

/** The SOL address that should receive a user's referral payouts: the Privy
 *  embedded "Sigma Wallet" (where all earnings land), falling back to the
 *  legacy external wallet. null if neither is a valid Solana address. */
export function payoutWallet(user: NonNullable<ReferrerCandidate>): string | null {
  // First VALID of [embedded, legacy] — embedded is validated on write, so the
  // fallback only matters for legacy-only or corrupt-embedded rows.
  for (const addr of [user.embeddedWalletAddress, user.walletAddress]) {
    if (addr && isValidSolana(addr)) return addr;
  }
  return null;
}

/**
 * Pick the referrer SOL wallet to credit, by precedence:
 *   1. the ?ref= referrer (runtime override), if non-self and payable;
 *   2. else the signup referrer, if non-self and payable;
 *   3. else null → nobody is named, and the on-chain swap leaves the slice
 *      with the CREATOR (sigma-dex's `compute_fees` adds it to the creator leg
 *      on every non-`Payable` referrer state). It does NOT reach House.
 * A present-but-unpayable ?ref= referrer (no wallet) falls THROUGH to the
 * signup referrer rather than blackholing the fee.
 *
 * ⚠️ THIS SAID "folds the referral slice to House". That was the retired
 * four-leg model, where Sigma collected the undelegated 10 bps; returning null
 * now costs Sigma nothing and pays the creator their whole leg.
 */
export function chooseReferrerWallet(
  traderUserId: string,
  refCandidate: ReferrerCandidate,
  signupCandidate: ReferrerCandidate
): string | null {
  for (const c of [refCandidate, signupCandidate]) {
    if (c && c.id !== traderUserId) {
      const w = payoutWallet(c);
      if (w) return w;
    }
  }
  return null;
}
