// GET /api/diamonds/vault/reveals — the Vault's "Recent Reveals" feed: the latest
// DELIVERED wins across all collectors (DiamondVaultScan rows that reached AWARDED with
// a cNFT asset id). A refunded or pending win never appears — only a diamond that
// actually landed in someone's wallet. Public read (the cNFT transfer is on chain
// anyway); handle + tier + when, nothing else.
//
// Returns: { reveals: { id, handle, tier, settledAt }[] } — newest first, max 15.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

const LIMIT = 15;

export async function GET() {
  try {
    const rows = await prisma.diamondVaultScan.findMany({
      where: {
        status: "AWARDED",
        assetId: { not: null },
        outcome: { in: ["gold", "blue", "green"] },
        settledAt: { not: null },
      },
      orderBy: { settledAt: "desc" },
      take: LIMIT,
      select: {
        id: true,
        outcome: true,
        settledAt: true,
        user: { select: { username: true } },
      },
    });
    return NextResponse.json(
      {
        reveals: rows.map((r) => ({
          id: r.id,
          handle: r.user.username,
          tier: r.outcome,
          settledAt: r.settledAt!.toISOString(),
        })),
      },
      { headers: { "Cache-Control": "public, s-maxage=15, stale-while-revalidate=30" } }
    );
  } catch (e) {
    console.error("[vault/reveals] read failed:", (e as Error).message);
    return NextResponse.json({ error: "REVEALS_UNAVAILABLE" }, { status: 503 });
  }
}
