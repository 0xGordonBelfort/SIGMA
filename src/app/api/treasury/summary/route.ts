import { NextResponse } from "next/server";

import { isAdminUser } from "@/lib/admin";
import { getCurrentUser } from "@/lib/auth";
import { treasuryReport } from "@/lib/treasury/report";

/**
 * GET /api/treasury/summary — Sigma's earnings across both chains, in USD.
 *
 * Authenticated: this is revenue, not public data.
 *
 * Every figure crosses the wire as a DOLLAR STRING, never micro-USD and never a
 * native unit. A client that received lamports or wei would have to convert,
 * and the first place someone forgets is the first place a raw native figure
 * reaches the eye. `null` means "could not be priced" and must render as an
 * em-dash, never as $0.00 — see the fail-closed note in the report module.
 */
export const dynamic = "force-dynamic";

const usd = (micro: bigint | null): string | null =>
  micro === null ? null : `$${(Number(micro) / 1_000_000).toFixed(2)}`;

export async function GET() {
  // ⚠️ ADMIN ONLY. This is Sigma's revenue across both chains. requireUser()
  // would have exposed it to every signed-in account — the endpoint answers
  // "how much has the platform earned", which is not a user's data.
  // isAdminUser(), not `user.isAdmin` — the shared helper also honours
  // FOUNDER_EMAIL, which every other admin surface respects. Hand-rolling the
  // check locked the founder out of the one endpoint that reports their own
  // platform's revenue.
  const user = await getCurrentUser();
  if (!isAdminUser(user)) {
    // 404, not 403: an unauthorised caller should not learn the route exists.
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  const r = await treasuryReport();
  return NextResponse.json(
    {
      // Booked = in the ledger, its USDC still in buyers' wallets; collected =
      // paid to the fee treasury by the buy itself (treasury/report.ts).
      booked: usd(r.bookedMicroUsd),
      collected: usd(r.collectedMicroUsd),
      total: usd(r.totalMicroUsd),
      degraded: r.degraded,
      legs: r.legs.map((l) => ({
        chain: l.chain,
        unclaimed: usd(l.unclaimedMicroUsd),
        // Earned during bonding and not yet released. Reported separately
        // because it is a real, different state — not spendable, but earned.
        held: usd(l.heldMicroUsd),
        heldMarketsScanned: l.heldMarketsScanned,
        // Surfaced so a dashboard can say "at least $X" rather than "$X".
        heldTruncated: l.heldTruncated,
        // ⚠️ THE POOL LEG, TOO. These were dropped here, so a total withheld
        // because the pool scan was truncated or a pool was unreadable reached
        // the caller as `degraded: true` with nothing to say which.
        poolsScanned: l.poolsScanned,
        poolsUnaccounted: l.poolsUnaccounted,
        poolsTruncated: l.poolsTruncated,
        reason: l.reason ?? null,
      })),
    },
    { headers: { "cache-control": "no-store" } }
  );
}
