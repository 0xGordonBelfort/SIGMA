// The marketplace's collection loader — Prisma Collection → MarketCollection.
//
// This is the only place a collection row becomes the collection PAGE's view
// model, and it is deliberately separate from lib/collections/getCollections
// (which serves the board's card). The two want different things: the card
// needs a mint price and a progress bar, the page needs a cap table, a trait
// board and a market header. Forcing one VM to carry both is how CollectionVM
// ended up with a `mintPrice` whose unit depends on another column.
//
// WHAT IS REAL HERE, and what is not:
//   REAL   identity, art, creator + badges, supply/minted, the derived mint
//          status and clock, the mint price in USD, the trait LAYER board,
//          owners and owners% (counted over the Mint catalog).
//   NOT    floor, 24h/total volume, listed count and %, top offer, royalty,
//          website/X — see this module's gap stamps and ./gaps.ts.
//
// ⚠️ OWNERS IS COUNTED OVER Mint.ownerWallet, WHICH IS THE MINT RECIPIENT.
// The column's own doc says "the wallet that received the item", and no
// transfer indexer exists on either chain — so after any secondary transfer
// this figure is stale in a direction nobody can measure. It is reported
// anyway, because a cap table of original minters is a true and useful fact
// about a drop; it is reported WITH GAP_TRANSFERS attached so no caller can
// mistake it for current ownership.

import "server-only";

import { prisma } from "@/lib/prisma";
import {
  effectiveCollectionStatus,
  collectionClockFor,
} from "@/lib/collections/getCollections";
import { identityForUser, anonymousIdentity } from "./identity";
import { deriveCollectionArt } from "./art";
import { classifyCollection } from "./category";
import { listingSource } from "./listings";
import { offerSource } from "./offers";
import {
  GAP_TRANSFERS,
  GAP_FLOOR,
  GAP_SECONDARY_SALES,
  GAP_ROYALTY,
  GAP_COLLECTION_SOCIALS,
  GAP_CATEGORY,
  GAP_LISTINGS,
  mergeGaps,
} from "./gaps";
import type { MarketChain, MarketCollection, MarketTraitCategory } from "./types";

/** Prisma MintChain → the spelling the UI uses. One mapping, both directions,
 *  so the chain dropdown filters on the column rather than on a label. */
export function chainToDisplay(chain: string | null | undefined): MarketChain | null {
  switch (chain) {
    case "SOLANA":
      return "Solana";
    case "ETHEREUM":
      return "Ethereum";
    case "ROBINHOOD":
      return "Robinhood";
    default:
      return null;
  }
}

export function displayToChain(chain: string | null | undefined): "SOLANA" | "ETHEREUM" | "ROBINHOOD" | null {
  switch (chain) {
    case "Solana":
      return "SOLANA";
    case "Ethereum":
      return "ETHEREUM";
    case "Robinhood":
      return "ROBINHOOD";
    default:
      return null;
  }
}

/** The token standard the chain implies. Not a column — a consequence. */
function standardFor(chain: MarketChain | null, compressed: boolean): string | null {
  if (chain === "Solana") return compressed ? "Metaplex cNFT" : "Metaplex NFT";
  if (chain === "Ethereum") return "ERC-721";
  // Robinhood's standard is not something this codebase has established. Null
  // rather than a guess — the header renders "—".
  if (chain === "Robinhood") return null;
  return null;
}

/** Explorer name + deep link. Robinhood has no public explorer wired here, so
 *  it returns null rather than a link that 404s. */
function explorerFor(
  chain: MarketChain | null,
  address: string | null
): { explorer: string | null; explorerUrl: string | null } {
  if (!address) return { explorer: null, explorerUrl: null };
  if (chain === "Solana") {
    return { explorer: "Solscan", explorerUrl: `https://solscan.io/token/${address}` };
  }
  if (chain === "Ethereum") {
    return { explorer: "Etherscan", explorerUrl: `https://etherscan.io/address/${address}` };
  }
  return { explorer: null, explorerUrl: null };
}

const SELECT = {
  id: true,
  slug: true,
  name: true,
  symbol: true,
  description: true,
  bannerUrl: true,
  avatarUrl: true,
  glyph: true,
  tier: true,
  mintPriceMicroUsd: true,
  royaltyBps: true,
  supply: true,
  minted: true,
  mintStartsAt: true,
  mintEndsAt: true,
  hearts: true,
  diamonds: true,
  verified: true,
  onChain: true,
  collectionMint: true,
  compressed: true,
  chain: true,
  contractAddress: true,
  createdAt: true,
  createdById: true,
} as const;

/** Resolve by id OR slug in one call.
 *
 *  Both because the page addresses collections by slug (the /collections
 *  route's key) while the dock and the modal carry an id. Making every caller
 *  know which it holds is how `n-<slug>` and `col-<id>` came to name the same
 *  chat room with two keys. `slug` is @unique and a cuid never looks like one,
 *  so the lookup is unambiguous. */
export async function resolveCollectionKey(
  key: string
): Promise<{ id: string; slug: string } | null> {
  if (!key) return null;
  const row = await prisma.collection
    .findFirst({
      where: { OR: [{ id: key }, { slug: key.toLowerCase() }] },
      select: { id: true, slug: true },
    })
    .catch(() => null);
  return row;
}

/** Distinct owning wallets and the per-wallet counts, over CONFIRMED mints.
 *
 *  groupBy rather than a findMany folded in Node: this is an index-only
 *  aggregate over @@index([collectionId, status]), and the house rule is
 *  explicit that aggregates are computed DB-side. */
export async function ownerCounts(
  collectionId: string
): Promise<Map<string, number>> {
  const rows = await prisma.mint
    .groupBy({
      by: ["ownerWallet"],
      where: { collectionId, status: "CONFIRMED" },
      _count: { _all: true },
    })
    .catch(() => [] as { ownerWallet: string; _count: { _all: number } }[]);
  return new Map(rows.map((r) => [r.ownerWallet, r._count._all]));
}

/** The trait LAYER board — layer names and how many values each defines.
 *
 *  ⚠️ AGGREGATE ONLY, AND THAT IS A SECURITY PROPERTY, NOT A SHORTCUT.
 *  GET /api/collections/[id]/traits is creator-only on purpose: it returns
 *  every trait imageUrl and every rarity WEIGHT, and public access "would let
 *  anyone pre-compute the rarity table (and lift the art) before mint". This
 *  returns neither — a name and a count, which is what a public trait board
 *  needs and all it may have. */
export async function traitCategoriesFor(
  collectionId: string
): Promise<MarketTraitCategory[]> {
  const layers = await prisma.traitLayer
    .findMany({
      where: { collectionId },
      orderBy: { zIndex: "asc" },
      select: { name: true, _count: { select: { values: true } } },
    })
    .catch(() => [] as { name: string; _count: { values: number } }[]);
  return layers.map((l) => ({ name: l.name, count: l._count.values }));
}

/**
 * The collection page's header and stats.
 *
 * @param key     collection id or slug
 * @param viewerId the signed-in user, or null — browse surfaces never 401
 * @param demo    the viewer's demo switch (the route's getDemoMode(), REQUIRED).
 *                On, the header's floor / listed count come off the
 *                synthesized book and the seeded offer levels count toward the
 *                top offer; off, the floor is null, nothing is listed, and the
 *                top offer is the best offer a user actually placed.
 */
export async function getMarketCollection(
  key: string,
  viewerId: string | null,
  demo: boolean
): Promise<MarketCollection | null> {
  const resolved = await resolveCollectionKey(key);
  if (!resolved) return null;

  const row = await prisma.collection
    .findUnique({ where: { id: resolved.id }, select: SELECT })
    .catch(() => null);
  if (!row) return null;

  const chain = chainToDisplay(row.chain);
  const address = row.contractAddress ?? row.collectionMint ?? null;

  const [creator, owners, traitCategories, layerNames] = await Promise.all([
    identityForUser(row.createdById),
    ownerCounts(row.id),
    traitCategoriesFor(row.id),
    prisma.traitLayer
      .findMany({ where: { collectionId: row.id }, select: { name: true } })
      .then((ls) => ls.map((l) => l.name))
      .catch(() => [] as string[]),
  ]);

  // Listings are synthesized for a demo viewer only (empty otherwise); the
  // source stamps itself, so the header's floor and listed count carry the
  // same provenance as the grid's prices.
  const listings = listingSource(async () => row.supply, demo);
  const summary = await listings.summary(row.id);

  // ⚠️ THE TOP OFFER COMES FROM THE SAME BOOK THE OFFERS TAB RENDERS.
  // This read `null` at first, on the reasoning that no Offer model exists —
  // which is true of the DATABASE and wrong as an answer, because offers.ts
  // maintains a live book (process memory, seeded) that the Offers tab
  // displays. The header would then have printed an em dash directly above a
  // populated book, and a reader would rightly have trusted neither. One
  // source per figure, read by the header, the trait card and the tab alike —
  // the same single-pipeline discipline the item list already holds.
  const offers = offerSource(async () => summary.floorUsd, demo);
  const book = await offers.list(row.id).catch(() => []);
  const topOfferUsd = book.length
    ? Math.max(...book.map((o) => o.priceUsd))
    : null;

  const status = effectiveCollectionStatus(row);
  const ownerCount = owners.size;

  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    symbol: row.symbol,
    verified: row.verified,
    chain,
    standard: standardFor(chain, row.compressed),
    creator: creator ?? anonymousIdentity(null),
    items: row.supply,
    minted: row.minted,
    supply: row.supply,
    status,
    createdIso: row.createdAt.toISOString(),
    clockIso: collectionClockFor(row, status),
    // Collection.royaltyBps since 2026-11-09 — the creator's declared rate,
    // shown as a percent. Still a declaration: GAP_ROYALTY stays until a fill
    // path collects it.
    royaltyPct: row.royaltyBps / 100,
    // Only call a collection on-chain when `onChain` says so — a non-null
    // collectionMint is not proof (schema: read `onChain`, not the presence
    // of the mint).
    address: row.onChain ? address : null,
    ...explorerFor(chain, row.onChain ? address : null),
    // No socials columns on Collection (TokenLaunch has three; this does not).
    website: null,
    x: null,
    about: row.description,
    avatarUrl: row.avatarUrl,
    bannerUrl: row.bannerUrl,
    glyph: row.glyph,
    tier: (row.tier as MarketCollection["tier"]) ?? null,
    mintPriceUsd:
      row.mintPriceMicroUsd != null ? Number(row.mintPriceMicroUsd) / 1_000_000 : null,
    category: classifyCollection({
      name: row.name,
      symbol: row.symbol,
      description: row.description,
      supply: row.supply,
      layerNames,
      // The peg resolver is asked by the route that needs it; classifying
      // here would make every header read load the token tables.
      pegged: false,
    }),

    floorUsd: summary.floorUsd,
    // A 1d floor change needs two floors an hour apart, which needs a floor
    // history. Null, not 0 — 0% would read as "flat", which is a claim.
    floor1dPct: null,
    topOfferUsd,
    vol24hUsd: null,
    volTotalUsd: null,
    listed: summary.count,
    listedPct: row.supply > 0 ? (summary.count / row.supply) * 100 : null,

    owners: ownerCount,
    // Against MINTED, not supply: owners/supply on a 5%-minted drop reads as
    // 5% held by one wallet when in fact one wallet holds everything minted.
    ownersPct: row.minted > 0 ? (ownerCount / row.minted) * 100 : null,

    art: deriveCollectionArt(row.slug),
    traitCategories,

    // The header is mostly real; the market block is not. "derived" rather
    // than "db" because owners%, status and the clock are computed per-read.
    source: "derived",
    gaps: mergeGaps(
      listings.gaps,
      offers.gaps,
      [
        GAP_FLOOR(demo),
        GAP_LISTINGS(demo),
        GAP_SECONDARY_SALES(),
        GAP_TRANSFERS(),
        GAP_ROYALTY(),
        GAP_COLLECTION_SOCIALS(),
        GAP_CATEGORY(),
      ]
    ),
  };
}
