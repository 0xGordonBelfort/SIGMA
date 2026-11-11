// One piece's metadata JSON — the builder behind BOTH metadata routes:
//   /api/collections/[id]/items/[index]/metadata.json  (Solana mpl-core uri, 0-based)
//   /api/collections/[id]/token/[tokenId]              (EVM tokenURI, 1-based: index = tokenId - 1)
//
// Extracted (2026-11-10, the EVM NFT mint) from the items route so the two
// chains serve the same document for the same piece and cannot drift.
//
// Reads the GeneratedItem when the collection has been generated (traits →
// attributes, the rendered image when the worker has written it) and falls
// back to the collection's own art when it has not, so a collection can mint
// before its pieces are composited and the URI never 404s for a real index.
//
// ⚠️ THE REVEAL GATE LIVES HERE, NOT IN A ROUTE (audit F073; moved in by hand
// on the 2026-11-15 rebase). An UNMINTED piece's traits, rarity and art stay
// hidden: both URIs are public and the next index is predictable — on EVM it
// is exactly `totalMinted() + 1`, readable by a contract in the same
// transaction as the mint — so serving them let a buyer pre-read the next
// piece and mint only the rare ones. The rule is the shared one,
// src/lib/marketplace/reveal.ts, with NO viewer exemption: this is what
// indexers and wallets cache. Because the gate is in the builder, a route
// cannot be added that forgets it; scripts/verify-robinhood-nft.ts pins that.
//
// The placeholder (collection art, no attributes, no rank) must not be
// cached, or a wallet would keep showing it after the piece is minted — use
// itemMetadataCacheFor(), never a fixed header.

import "server-only";

import { prisma } from "@/lib/prisma";
import { isRevealed, revealScope } from "@/lib/marketplace/reveal";

export type ItemMetadataResult =
  | { ok: true; body: Record<string, unknown>; revealed: boolean }
  | { ok: false; status: 400 | 404; error: "BAD_INDEX" | "NOT_FOUND" | "BEYOND_SUPPLY" };

export interface ItemMetadataOptions {
  /** The chain's own count of minted pieces, asked ONLY when the database
   *  says the index is still unminted. On EVM the database trails the chain
   *  (a mint sent straight to the contract, or a multi-piece mint, is never
   *  recorded), and without this such a piece would serve the placeholder
   *  for good. It can only REVEAL an index the chain has already issued — an
   *  index at or past the chain's count stays hidden — and a failed read
   *  (null) reveals nothing. The requested index is passed so the caller can
   *  answer from memory only when that is safe (a remembered count that
   *  already covers the index — counts only grow) and re-read otherwise; the
   *  comparison itself stays HERE, strictly `index < count`. */
  chainMintedCount?: (
    c: { chain: string | null; contractAddress: string | null },
    index: number
  ) => Promise<number | null>;
  /** The number shown in the piece's NAME, when it is not the 0-based index.
   *  An EVM token is known everywhere by its 1-based token id (the button
   *  says "Mint #1", explorers list token 1), so its document is named
   *  "<Collection> #1" rather than "#0". Unset = the index, which is what the
   *  Solana document has always said. Naming only: it selects nothing. */
  displayNumber?: number;
}

export async function buildItemMetadata(
  collectionId: string,
  i: number,
  opts: ItemMetadataOptions = {}
): Promise<ItemMetadataResult> {
  if (!Number.isInteger(i) || i < 0) return { ok: false, status: 400, error: "BAD_INDEX" };
  const c = await prisma.collection.findUnique({
    where: { id: collectionId },
    select: {
      id: true,
      createdById: true,
      name: true,
      symbol: true,
      description: true,
      avatarUrl: true,
      supply: true,
      minted: true,
      royaltyBps: true,
      chain: true,
      contractAddress: true,
    },
  });
  if (!c) return { ok: false, status: 404, error: "NOT_FOUND" };
  if (i >= c.supply) return { ok: false, status: 404, error: "BEYOND_SUPPLY" };

  let revealed = isRevealed(await revealScope(c, null), i);
  if (!revealed && opts.chainMintedCount) {
    const onChain = await opts.chainMintedCount({ chain: c.chain, contractAddress: c.contractAddress }, i).catch(() => null);
    revealed = onChain !== null && Number.isInteger(onChain) && i < onChain;
  }

  const item = revealed
    ? await prisma.generatedItem.findUnique({
        where: { collectionId_index: { collectionId, index: i } },
        select: { traits: true, imageUrl: true, rarityRank: true },
      })
    : null;
  const traits = (item?.traits ?? {}) as Record<string, unknown>;
  const attributes = Object.entries(traits).map(([trait_type, value]) => ({ trait_type, value: String(value) }));
  return {
    ok: true,
    revealed,
    body: {
      name: `${c.name} #${opts.displayNumber ?? i}`,
      symbol: c.symbol,
      description: c.description ?? "",
      image: item?.imageUrl ?? c.avatarUrl ?? undefined,
      attributes,
      seller_fee_basis_points: 100 + c.royaltyBps,
      properties: { category: "image", rarityRank: item?.rarityRank ?? undefined },
    },
  };
}

/** The cache header for a built document: a minute for a revealed piece,
 *  none at all for the placeholder. */
export function itemMetadataCacheFor(r: { revealed: boolean }): { "cache-control": string } {
  return { "cache-control": r.revealed ? "public, max-age=60, s-maxage=60" : "no-store" };
}
