import "server-only";

// The referral-payouts hot wallet — a SEPARATE keypair (NOT the treasury,
// NOT the diamonds dispenser) that holds only the claimable USDC payout
// float. Clone of the Vault dispenser pattern (src/lib/diamonds/server/
// dispenser.ts): keeping it separate caps the blast radius — a server-key
// compromise can drain at most the float, never the treasury. Ops keeps
// the balance topped up to roughly the outstanding pending-payout total
// (funding steps: docs/referral-payouts.md).
//
// Its secret key lives in REFERRAL_PAYOUTS_SECRET_KEY as a JSON byte
// array (the same shape Solana keypair files use). Server env ONLY.
import { Keypair } from "@solana/web3.js";

let cached: Keypair | null | undefined;

/** The payouts keypair, or null when REFERRAL_PAYOUTS_SECRET_KEY is
 *  unset/malformed — the claim endpoint 503s CLAIMS_NOT_CONFIGURED. */
export function getReferralPayoutsKeypair(): Keypair | null {
  if (cached !== undefined) return cached;
  const raw = process.env.REFERRAL_PAYOUTS_SECRET_KEY;
  if (!raw) {
    cached = null;
    return null;
  }
  try {
    cached = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw) as number[]));
  } catch {
    cached = null;
  }
  return cached;
}

export function referralPayoutsConfigured(): boolean {
  return getReferralPayoutsKeypair() !== null;
}
