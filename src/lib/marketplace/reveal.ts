// Which GeneratedItem pieces a viewer may see (audit F073, wave 2).
//
// ⚠️ ONE RULE FOR EVERY PUBLIC READ OF THE GENERATED POOL. The paid mint
// hands out the next sequential index, so any surface that shows an UNMINTED
// piece's traits, rarity rank or art lets a buyer read the next index's worth
// before quoting and mint only the rare ones (and lift the art before mint).
// /api/collections/[id]/generate, items/[index]/metadata.json and the
// marketplace item loader (getMarketItems / getMarketItem, which also feed
// Explore, the Traits board's sample mosaics and the NFT modal) all gate
// through here so the rule cannot drift between them.
//
// A piece is revealed when:
//   • the drop is minted out (minted >= supply), or
//   • the viewer is the collection's creator (their own draft output), or
//   • its index is below the counter (indexes are issued in order and BOTH
//     mint paths reserve — increment `minted` — before they send, so a landed
//     asset's index is already below it), or
//   • a non-FAILED Mint row names it (belt and braces: a PENDING reservation,
//     or an older EVM row placed by tokenId).
//
// Aggregate trait COUNTS (traitCounts) are not gated: they say how many
// pieces carry a value, never which index does, so they cannot single out the
// next mint.

import "server-only";

import { prisma } from "@/lib/prisma";

export interface RevealCollection {
  id: string;
  createdById: string;
  minted: number;
  supply: number;
}

export interface RevealScope {
  all: boolean;
  minted: number;
  /** Indexes at or past the counter that a Mint row already names. */
  extra: Set<number>;
}

/** 1-based ERC-721 token id → 0-based index (SigmaNFTCollection pre-increments;
 *  same convention as items.ts EVM_TOKEN_ID_BASE, kept local to avoid an
 *  import cycle). */
const EVM_TOKEN_ID_BASE = 1;

export async function revealScope(c: RevealCollection, viewerId?: string | null): Promise<RevealScope> {
  const all = c.minted >= c.supply || (!!viewerId && viewerId === c.createdById);
  if (all) return { all: true, minted: c.minted, extra: new Set() };
  const rows = await prisma.mint
    .findMany({
      where: {
        collectionId: c.id,
        status: { not: "FAILED" },
        OR: [
          { itemIndex: { gte: c.minted } },
          { itemIndex: null, tokenId: { not: null }, chain: { in: ["ETHEREUM", "ROBINHOOD"] } },
        ],
      },
      select: { itemIndex: true, tokenId: true },
      // Bounded: below-the-counter pieces need no row, so this set is the
      // handful of indexes a recorded mint holds past it.
      take: 5000,
    })
    .catch(() => [] as { itemIndex: number | null; tokenId: string | null }[]);
  const extra = new Set<number>();
  for (const r of rows) {
    if (r.itemIndex != null) {
      if (r.itemIndex >= c.minted && r.itemIndex < c.supply) extra.add(r.itemIndex);
      continue;
    }
    if (!r.tokenId || !/^\d{1,9}$/.test(r.tokenId)) continue;
    const idx = Number(r.tokenId) - EVM_TOKEN_ID_BASE;
    if (Number.isInteger(idx) && idx >= c.minted && idx < c.supply) extra.add(idx);
  }
  return { all: false, minted: c.minted, extra };
}

export function isRevealed(s: RevealScope, index: number): boolean {
  return s.all || index < s.minted || s.extra.has(index);
}

/** The GeneratedItem WHERE fragment for a scope — spread next to
 *  `collectionId`. Empty when everything is revealed. */
export function revealedIndexWhere(
  s: RevealScope
): { OR?: ({ index: { lt: number } } | { index: { in: number[] } })[] } {
  if (s.all) return {};
  return {
    OR: [{ index: { lt: s.minted } }, ...(s.extra.size ? [{ index: { in: [...s.extra] } }] : [])],
  };
}
