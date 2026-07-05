// /api/launchpad/[mint] — single-launch lookup by mint. Exists for
// cold deep-links (?token=<mint> arriving from feed Q-cards, shared
// links, live-room pins) where the client holds nothing but the mint:
// the list feed (/api/launchpad/live) caps at the top-100 rows by
// volume, so resolving a specific mint through it would silently
// "not found" any quieter launch. This route reads the exact row.
//
// Response:
//   • 200 { launch: LaunchCardData }  — same serializeForCard shape
//     every launch surface (/dex, /launchpad, live rooms) consumes.
//   • 404 { error: "NOT_FOUND" }      — no TokenLaunch row for the
//     mint (deleted or never existed); callers render an honest
//     not-found state, never a fixture fallback.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serializeForCard } from "@/lib/launchpad/serialize";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ mint: string }> }
) {
  const { mint } = await ctx.params;
  // Same base58 guard the sibling chart route uses.
  if (!mint || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) {
    return NextResponse.json(
      { error: "BAD_MINT", message: "Path param must be a base58 mint." },
      { status: 400 }
    );
  }
  try {
    const row = await prisma.tokenLaunch.findUnique({ where: { mint } });
    if (!row) {
      return NextResponse.json(
        { error: "NOT_FOUND", message: "No launch for this mint." },
        { status: 404 }
      );
    }
    return NextResponse.json({ launch: serializeForCard(row) });
  } catch (e) {
    console.error("[launchpad/[mint]] query failed:", e);
    return NextResponse.json(
      { error: "QUERY_FAILED", message: (e as Error).message },
      { status: 500 }
    );
  }
}
