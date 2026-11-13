// MarketHoldings → the profile Holdings tab's row shapes.
//
// Pure, synchronous, and deliberately in its own module rather than inline in
// the profile page. Three reasons, in order of how much they cost when
// ignored: the grouping below has real logic in it (a per-PIECE feed becoming
// per-COLLECTION rows) and logic that only exists inside a 600-line server
// component cannot be exercised without a database, a session and a render;
// the page is already long; and the σ drawer and this tab are now two readers
// of one loader, so the place where their shapes diverge should be findable.
//
// Nothing here reads Prisma, the chain or the session — hand it a book and it
// returns rows. That is what makes it testable.

import type {
  MarketHoldingDiamond,
  MarketHoldingNft,
  MarketHoldingToken,
} from "@/lib/marketplace/types";
import type {
  ProfileDiamondRow,
  ProfileHoldingRow,
  ProfileNftRow,
} from "@/components/profile/ProfileHoldings";
import { collectionHref } from "@/lib/collections/href";

/**
 * Token positions.
 *
 * Every money field stays NULLABLE on the way through. The chain gives a
 * balance; the price comes from a separate source that can be missing, so a
 * position can be real and unpriced at the same time. `?? 0` anywhere in here
 * would turn "we don't know" into "$0.00" on a money surface, which is the one
 * failure these rows must not have.
 */
export function tokenRowsFrom(tokens: MarketHoldingToken[]): ProfileHoldingRow[] {
  return tokens.map((t) => ({
    mint: t.mint,
    ticker: t.ticker,
    name: t.name,
    /** Fallback art. The component prefers `imageUrl` and renders this only
     *  when the launch has no graphic. */
    emoji: t.ticker.slice(0, 1).toUpperCase() || "◎",
    imageUrl: t.imageUrl,
    amount: t.amount,
    valueUsd: t.valueUsd,
    change24h: t.change24hPct,
    /** The token's trading view, with a REAL mint behind it — the fixture
     *  rows this replaced linked tickers that would 404. */
    href: `/trade-view-v2/${t.mint}`,
  }));
}

/**
 * NFT positions, one row per COLLECTION.
 *
 * The loader returns one entry per PIECE, because the σ drawer wants the
 * pieces. This tab wants the collection: a forty-piece holder would otherwise
 * push every other section off the screen, and "Netizens · 40 items" is what a
 * reader actually recognises.
 *
 * Ordered by holding size, largest first — the same ordering the cap table
 * uses, and the only one that answers "what is this account into" at a glance.
 * Ties fall back to the collection name so two equal holdings do not swap
 * places between two renders of identical data.
 */
export function nftRowsFrom(nfts: MarketHoldingNft[]): ProfileNftRow[] {
  const byCollection = new Map<string, ProfileNftRow>();
  for (const n of nfts) {
    const hit = byCollection.get(n.collectionId);
    if (hit) {
      hit.count += 1;
      if (n.listed) hit.listed = (hit.listed ?? 0) + 1;
      // First real render wins — a collection whose first piece has no
      // composited art yet should still show art if a later one does.
      if (!hit.imageUrl && n.item.imageUrl) hit.imageUrl = n.item.imageUrl;
      continue;
    }
    byCollection.set(n.collectionId, {
      collectionId: n.collectionId,
      collectionName: n.collectionName,
      collectionSlug: n.collectionSlug,
      count: 1,
      imageUrl: n.item.imageUrl,
      /** Stays null, and should: valuing a bag needs a floor price, and there
       *  is no Listing model to derive one from. Never 0. */
      valueUsd: null,
      listed: n.listed ? 1 : 0,
      /** The collection link every surface uses (founder 2026-11-12): a real
       *  collection opens its market page, /diamonds/collection/<slug>, in the
       *  real app shell; a sample slug opens its brand page. */
      href: collectionHref(n.collectionSlug),
    });
  }
  return [...byCollection.values()].sort(
    (a, b) => b.count - a.count || a.collectionName.localeCompare(b.collectionName)
  );
}

/** Diamond NFT positions. A straight projection — cNFT ownership is a public
 *  on-chain index, so there is nothing to decide here. */
export function diamondRowsFrom(diamonds: MarketHoldingDiamond[]): ProfileDiamondRow[] {
  return diamonds.map((d) => ({
    id: d.id,
    title: d.title,
    imageUrl: d.imageUrl,
    glyph: d.glyph,
    valueUsd: d.valueUsd,
  }));
}
