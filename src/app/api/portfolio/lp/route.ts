// GET /api/portfolio/lp?owner=<wallet> — the viewer's REAL LP positions in
// graduated Sigma DEX pools. For each graduated launch, reads the wallet's LP
// token balance and the pool state on-chain, and derives the position value +
// pool share. Empty when the wallet provides no liquidity anywhere.
//
// feesEarnedUsd / aprPct are NULL — per-position fee accrual isn't tracked
// yet (would need an LP-events indexer), and the row renders "—" rather than a
// confident "$0 fees · APR 0.0%"; value + share are real.
//
// This route decides WHOSE wallets are read: the signed-in account's. The read
// itself — the graduated-launch query, the one token-account read per wallet,
// the per-pool valuation through lpPositionValueUsd, the sort — is
// readLpPositions (src/lib/portfolio/lpPositions.ts), which the public
// creator-holdings route also calls for a launch creator's wallet (M1).
import { NextResponse } from "next/server";
import { readLpPositions } from "@/lib/portfolio/lpPositions";
import { resolvePortfolioOwners } from "@/lib/portfolio/owners";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

export const runtime = "nodejs";

export async function GET(req: Request) {
  // Audit #33: each call costs one token-account read per wallet plus one pool read per graduated launch.
  // Session-scoped already (resolvePortfolioOwners), so this only bounds a
  // runaway client or a signed-in loop. Keyed by IP, ahead of the session read,
  // so an anonymous flood is turned away without touching the DB either.
  // Per-instance only — see src/lib/rateLimit.ts. User-specific data: no
  // public Cache-Control.
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = await rateLimit(`portfolio:lp:${ip}`, { max: 30, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // Subject = the signed-in ACCOUNT. See src/lib/portfolio/owners.ts.
  const res_ = await resolvePortfolioOwners(req);
  if (!res_.ok) {
    return NextResponse.json({ error: res_.error }, { status: res_.status });
  }
  const owners = res_.owners;
  if (owners.length === 0) {
    return NextResponse.json({ lpPositions: [] });
  }

  const { lpPositions } = await readLpPositions({ owners });
  return NextResponse.json({ lpPositions });
}
