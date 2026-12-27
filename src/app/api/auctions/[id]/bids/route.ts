import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { toDisplay } from "@/lib/auctions/getAuctions";
import type { AuctionCurrency } from "@/lib/auctions/types";

export const dynamic = "force-dynamic";

// GET /api/auctions/[id]/bids — the ladder (latest first). Public read:
// bids are on-chain-adjacent public activity, mirroring the board.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // DRAFT auctions are create-internal — never expose them on a public read.
  const a = await prisma.auction.findFirst({
    where: { id, status: { not: "DRAFT" } },
    select: { currency: true },
  });
  if (!a) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const currency = a.currency as AuctionCurrency;

  const rows = await prisma.auctionBid.findMany({
    where: { auctionId: id },
    orderBy: { createdAt: "desc" },
    take: 12,
    select: {
      id: true,
      amount: true,
      outbid: true,
      createdAt: true,
      bidder: { select: { username: true, avatarUrl: true } },
    },
  });

  return NextResponse.json({
    bids: rows.map((b) => ({
      id: b.id,
      bidder: b.bidder.username,
      avatarUrl: b.bidder.avatarUrl,
      amount: toDisplay(b.amount, currency),
      at: b.createdAt.toISOString(),
      outbid: b.outbid,
    })),
  });
}
