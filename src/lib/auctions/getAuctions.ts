import "server-only";

// Auctions — server loader (Prisma → AuctionVM). Real rows first; the demo
// board only ever renders under DEMO_MODE (never on a DB failure in prod —
// the bagwork rule: fake listings must never read as a live marketplace).

import { prisma } from "@/lib/prisma";
import { DEMO_MODE } from "@/lib/demoMode";
import { demoAuctions } from "./demo";
import type { AuctionVM, AuctionCurrency, LootOddsVM } from "./types";
import type { UserBadge } from "@/components/org/BadgeIcon";
import { getBadgesForUsers } from "@/lib/badges";

import { toDisplay, toRawUnits } from "./clientUnits";
export { toDisplay, toRawUnits };

const AUCTION_SELECT = {
  id: true,
  kind: true,
  title: true,
  imageUrl: true,
  glyph: true,
  tier: true,
  currency: true,
  startPrice: true,
  minIncrement: true,
  reservePrice: true,
  currentBid: true,
  bidCount: true,
  endsAt: true,
  status: true,
  odds: true,
  sellerUserId: true,
  assetId: true,
  seller: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
  bids: {
    where: { outbid: false },
    take: 1,
    orderBy: { createdAt: "desc" as const },
    select: { bidder: { select: { username: true } } },
  },
} as const;

type Row = Awaited<ReturnType<typeof fetchRows>>[number];
async function fetchRows() {
  return prisma.auction.findMany({
    where: { status: "LIVE" },
    orderBy: { endsAt: "asc" },
    take: 60,
    select: AUCTION_SELECT,
  });
}

function toVM(r: Row, viewerId: string | null, badges: Map<string, UserBadge[]>): AuctionVM {
  const currency = r.currency as AuctionCurrency;
  const current = r.currentBid ?? r.startPrice;
  return {
    id: r.id,
    kind: r.kind,
    title: r.title,
    imageUrl: r.imageUrl,
    glyph: r.glyph,
    tier: (r.tier as AuctionVM["tier"]) ?? null,
    currency,
    currentBid: toDisplay(current, currency),
    minIncrement: toDisplay(r.minIncrement, currency),
    bids: r.bidCount,
    endsAt: r.endsAt.toISOString(),
    // The board only ever loads LIVE rows; DRAFT never reaches a VM. The VM
    // type intentionally omits DRAFT (a create-internal state).
    status: r.status as AuctionVM["status"],
    reserveMet:
      r.reservePrice == null ? null : (r.currentBid ?? 0n) >= r.reservePrice,
    seller: {
      username: r.seller.username,
      displayName: r.seller.displayName,
      avatarUrl: r.seller.avatarUrl,
      badges: badges.get(r.sellerUserId) ?? [],
    },
    odds: (r.odds as LootOddsVM[] | null) ?? undefined,
    // NOT a verification, so never claimed. assetId was a free-form,
    // seller-supplied string that nothing on-chain ever checked (no DAS
    // getAsset, no owner match), and /[id]/list only proves the seller signed
    // a memo with their own wallet — never that the wallet owns the asset. A
    // "verified cNFT" badge derived from mere presence let any direct API
    // caller mint the trust claim. Real proof = a DAS ownership lookup, which
    // belongs with the phase-2 escrow; until then no real row is verified.
    verified: false,
    topBidder: r.bids[0]?.bidder.username ?? null,
    viewerIsSeller: !!viewerId && r.sellerUserId === viewerId,
  };
}

export async function getAuctions(viewerId: string | null): Promise<AuctionVM[]> {
  try {
    const rows = await fetchRows();
    if (rows.length === 0) return DEMO_MODE ? demoAuctions() : [];
    let badgeMap = new Map<string, UserBadge[]>();
    try {
      badgeMap = await getBadgesForUsers(Array.from(new Set(rows.map((r) => r.sellerUserId))));
    } catch {
      /* cosmetic */
    }
    return rows.map((r) => toVM(r, viewerId, badgeMap));
  } catch (err) {
    console.warn("[auctions] getAuctions failed:", err instanceof Error ? err.message : err);
    return DEMO_MODE ? demoAuctions() : [];
  }
}
