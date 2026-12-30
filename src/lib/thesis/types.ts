// The thesis row's data, shared by the server (shapePosts, POST /api/theses)
// and the client (PostCard, Create Thesis).
//
// Type-only and client-safe: numbers, strings and nulls, never a Decimal or a
// BigInt, so a shaped thesis crosses the server → client boundary as it is.
//
// A thesis is a Callout row (the existing callout store, renamed Thesis in the
// product) linked one-to-one to the Post that gives it a place in the feed.
// See prisma/sql/2026-12-07-thesis-posts.sql for the columns.

import type { DexChain } from "@/components/launchpad/dexScreenerData";

export type ThesisAssetClass = "MEME" | "STOCK" | "PERP" | "NFT";
export type ThesisStance = "LONG" | "SHORT";

/** What a thesis is about, as Create Thesis picks it and the row draws it. */
export interface ThesisAsset {
  assetClass: ThesisAssetClass;
  /** The asset's key within its class:
   *  - MEME: the Sigma launch's mint, or `${chain}:${address}` for any
   *    other token on the board (the market feed's name for the chain: "bsc")
   *  - STOCK: `${chain}:${address}` (chain is solana, base or robinhood)
   *  - PERP: the venue coin, e.g. "BTC"
   *  - NFT: the collection id */
  key: string;
  /** "Bitcoin", "Grain", "NVIDIA", "Vault Keys". */
  name: string;
  /** "BTC-PERP", "$GRAIN", "NVDAx", "VKEYS". */
  ticker: string;
  imageUrl: string | null;
  chain: DexChain | null;
}

/** A thesis as the feed draws it under its post (designs 8 and 9). */
export interface ShapedThesis {
  /** The thesis row, and the key a market on it is filed under (market.ts): the
   *  phone's card opens the token's chart, or seeds a market, with them. */
  id: string;
  marketMint: string | null;
  assetClass: ThesisAssetClass;
  name: string;
  ticker: string;
  imageUrl: string | null;
  chain: DexChain | null;
  stance: ThesisStance;
  /** Where the author got in: the verified fill price, or the server's own
   *  price when the thesis was posted. Null when no price could be read. */
  entryUsd: number | null;
  targetUsd: number | null;
  /** Where the author got out, once they have: a perp's from its closing
   *  fills. Null while they are in, and for a spot thesis in the feed (the
   *  token page's own reader has a spot author's sales: byToken.ts). */
  exitUsd: number | null;
  /** A perp's leverage, read from the author's position when the thesis was
   *  posted from a fill. Null otherwise. */
  leverage: number | null;
  /** What the author holds in this asset now and its unrealised profit, the
   *  venue's own figures; with an exit, what they closed and what it made.
   *  Null when nothing is held or nothing could be read: the row draws "—",
   *  never a derived or zero figure. */
  positionUsd: number | null;
  profitUsd: number | null;
  /** Diamonds the thesis has earned (its CalloutReward rows). Zero until a
   *  multiple pays. */
  diamonds: number;
  /** "live" once somebody has seeded a market on it, and the money sign is
   *  green; "none" draws it blue. */
  market: "none" | "live";
  /** Dollars traded in that market so far. Null with none open. */
  marketVolumeUsd: number | null;
}

/** A filled perps order the ticket hands to Create Thesis. */
export interface ThesisFill {
  venue: "hl-testnet";
  oid: number;
  /** The venue coin, e.g. "BTC". */
  coin: string;
  /** The fill's direction. */
  side: ThesisStance;
  /** The fill's average price and its notional, as the venue answered. The
   *  server re-reads both; these only draw the bubble before posting. */
  entryUsd: number;
  sizeUsd: number;
}

/** POST /api/theses */
export interface CreateThesisBody {
  text: string;
  asset: { assetClass: ThesisAssetClass; key: string };
  stance: ThesisStance;
  targetPriceUsd?: number | null;
  fill?: { venue: "hl-testnet"; oid: number } | null;
  /** Already uploaded (POST /api/upload/post-media). */
  media?: readonly { url: string; kind: "image" | "video" }[];
}

/** The subject key a thesis row is stored under. Every class is prefixed, so
 *  no reader that takes a Callout subjectId for a bare mint (by-mint, the
 *  resolve cron, the fixture catalog) ever mistakes a thesis for a call. */
export function thesisSubjectId(assetClass: ThesisAssetClass, key: string): string {
  return `${assetClass.toLowerCase()}:${key}`;
}

/** The fill a thesis was posted from. */
export function thesisTradeRef(fill: { venue: "hl-testnet"; oid: number }): string {
  return `${fill.venue}:${fill.oid}`;
}

/** Every thesis class, in one place. */
export const THESIS_ASSET_CLASSES = ["MEME", "STOCK", "PERP", "NFT"] as const satisfies readonly ThesisAssetClass[];

/** The subjectId prefixes thesis rows are stored under: "meme:", "stock:",
 *  "perp:", "nft:", built by the same function that writes them. A call on
 *  an external token is keyed "chain:address" (solana, base, bsc, ethereum,
 *  hyperevm, robinhood) and never starts with one of these. */
export const THESIS_SUBJECT_PREFIXES: readonly string[] = THESIS_ASSET_CLASSES.map((c) => thesisSubjectId(c, ""));
