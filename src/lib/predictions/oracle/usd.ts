// Base units → dollars, for every figure the dispute layer shows a user.
//
// USD-FIRST LAW (project-wide): every figure a user reads is dollars. A bond,
// a pot, a payout — none of them reach the eye as lamports or SOL.
//
// FAILS CLOSED, AND THAT IS THE WHOLE DESIGN. When the rate is unavailable
// this returns null, the caller renders "—", and the action that depended on
// the figure is DISABLED. It never falls back to a hardcoded rate and never
// renders a native amount with a dollar sign in front of it — both of those
// are the unit lie this law exists to stop, and the second one is worse
// because it looks right.

import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";

/**
 * Convert a market's base-unit amount to dollars.
 *
 * The unit depends on the rail, so it is derived from the market rather than
 * assumed:
 *   SOL escrow   → lamports (1e9), priced through the SOL/USD oracle.
 *   USDC escrow  → 1e6 base units, already dollars.
 *   paper market → micro-USD (potRawFor scales volumeUsdc by 1e6), so also
 *                  already dollars.
 *
 * Returns null when a SOL price is needed and cannot be had.
 */
export async function bondUsdFor(
  m: { escrowAddress: string | null; currency: string | null },
  raw: bigint
): Promise<number | null> {
  if (raw <= 0n) return 0;

  // Dollar-denominated rails need no conversion.
  if (!m.escrowAddress || m.currency === "USDC") {
    return Number(raw) / 1e6;
  }

  if (m.currency === "SOL") {
    let solUsd: number;
    try {
      solUsd = await fetchSolUsd();
    } catch {
      // Oracle down → no figure. The caller disables the action; it does NOT
      // proceed with a stale or invented rate.
      return null;
    }
    if (!Number.isFinite(solUsd) || solUsd <= 0) return null;
    return (Number(raw) / 1e9) * solUsd;
  }

  // An unrecognised currency is not a reason to guess a unit.
  return null;
}
