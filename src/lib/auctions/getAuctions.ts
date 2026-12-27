import "server-only";

// Auctions — server loader (Prisma → AuctionVM). Real rows first; the demo
// board only ever renders for a viewer whose demo switch is on (never on a
// DB failure in prod — the bagwork rule: fake listings must never read as a
// live marketplace).

import { prisma } from "@/lib/prisma";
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
    startPrice: toDisplay(r.startPrice, currency),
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

/** The live board, and whether the read behind it answered. `failed` is true
 *  when the board's query threw: the rows beside it are then the demo seed or
 *  none at all, and neither of those is "no auctions". A caller that shows the
 *  rows needs the difference to say the board did not load. */
export async function readAuctions(
  viewerId: string | null,
  demo: boolean
): Promise<{ auctions: AuctionVM[]; failed: boolean }> {
  try {
    const rows = await fetchRows();
    if (rows.length === 0) return { auctions: demo ? demoAuctions() : [], failed: false };
    let badgeMap = new Map<string, UserBadge[]>();
    try {
      badgeMap = await getBadgesForUsers(Array.from(new Set(rows.map((r) => r.sellerUserId))));
    } catch {
      /* cosmetic */
    }
    return { auctions: rows.map((r) => toVM(r, viewerId, badgeMap)), failed: false };
  } catch (err) {
    console.warn("[auctions] getAuctions failed:", err instanceof Error ? err.message : err);
    return { auctions: demo ? demoAuctions() : [], failed: true };
  }
}

/** The live board's rows alone, for a caller that has no use for the difference. */
export async function getAuctions(viewerId: string | null, demo: boolean): Promise<AuctionVM[]> {
  return (await readAuctions(viewerId, demo)).auctions;
}

/** An auction the viewer WON — the board above loads LIVE rows only, so once
 *  an auction settled it vanished, and a winner without the URL could not
 *  find it before the 3-day claim window lapsed (audit F183). */
export interface WonAuctionVM {
  id: string;
  title: string;
  imageUrl: string | null;
  glyph: string;
  kind: AuctionVM["kind"];
  currency: AuctionCurrency;
  /** Display units (toDisplay), like the board's figures. */
  winningBid: number | null;
  claimedAt: string | null;
  claimExpiresAt: string | null;
}

/** The viewer's wins from the last 30 days, unrecorded (and still open)
 *  first. Read-only; [] for a signed-out viewer or on a read failure. */
export async function getWonAuctions(viewerId: string | null): Promise<WonAuctionVM[]> {
  if (!viewerId) return [];
  try {
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const rows = await prisma.auction.findMany({
      // SETTLED is where an escrowed (on-chain) auction lands once `settle`
      // delivers; ENDED is the diamonds ledger path.
      where: { winnerUserId: viewerId, status: { in: ["ENDED", "SETTLED"] }, endsAt: { gte: since } },
      orderBy: { endsAt: "desc" },
      take: 20,
      select: {
        id: true,
        title: true,
        imageUrl: true,
        glyph: true,
        kind: true,
        currency: true,
        winningBid: true,
        claimedAt: true,
        claimExpiresAt: true,
      },
    });
    const now = Date.now();
    const open = (r: (typeof rows)[number]) =>
      !r.claimedAt && (!r.claimExpiresAt || r.claimExpiresAt.getTime() > now);
    return rows
      .map((r) => ({ r, open: open(r) }))
      .sort((a, b) => Number(b.open) - Number(a.open))
      .map(({ r }) => ({
        id: r.id,
        title: r.title,
        imageUrl: r.imageUrl,
        glyph: r.glyph,
        kind: r.kind,
        currency: r.currency as AuctionCurrency,
        winningBid: r.winningBid == null ? null : toDisplay(r.winningBid, r.currency as AuctionCurrency),
        claimedAt: r.claimedAt?.toISOString() ?? null,
        claimExpiresAt: r.claimExpiresAt?.toISOString() ?? null,
      }));
  } catch (err) {
    console.warn("[auctions] getWonAuctions failed:", err instanceof Error ? err.message : err);
    return [];
  }
}
