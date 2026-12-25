// What Create Thesis finds besides a token: the perps and the NFT collections,
// as the desktop's pop-up (thesis/CreateThesisModal) and the phone's drawer
// (token/phone/LinkToken) both list them. Pure: no React, no fetch.

import type { DexChain } from "@/components/launchpad/dexScreenerData";
import { describeCoin, tickerOf, venueIconUrl } from "@/features/perps/marketNames";
import type { ThesisAsset } from "./types";

/** A main-venue perp as Create Thesis draws it. `cryptoName` is the universe
 *  row's name when it has one. */
export function perpAsset(coin: string, cryptoName: string | null): ThesisAsset {
  return {
    assetClass: "PERP",
    key: coin,
    name: describeCoin(coin, cryptoName).name ?? tickerOf(coin),
    ticker: `${tickerOf(coin)}-PERP`,
    imageUrl: venueIconUrl(coin),
    chain: "hyperevm",
  };
}

/** NFT collections fetched per search. The route matches anywhere in a name,
 *  newest first; a list keeps word-start matches only, so it asks for more
 *  than it shows. */
export const NFT_TAKE = 12;

const NFT_CHAIN: Record<string, DexChain> = { Solana: "solana", Ethereum: "ethereum", Robinhood: "robinhood" };

/** GET /api/marketplace/collections → its collections. The route's floorUsd is
 *  left behind: it is synthesized for a viewer with the demo switch on. */
export function nftAssets(body: unknown): ThesisAsset[] {
  const list = (body as { collections?: unknown } | null)?.collections;
  if (!Array.isArray(list)) return [];
  const out: ThesisAsset[] = [];
  for (const c of list as Record<string, unknown>[]) {
    if (!c || typeof c.id !== "string" || typeof c.name !== "string") continue;
    const symbol = typeof c.symbol === "string" ? c.symbol.trim() : "";
    out.push({
      assetClass: "NFT",
      key: c.id,
      name: c.name,
      // The server's own rule for the row (src/lib/thesis/assets.ts).
      ticker: (symbol || c.name).toUpperCase(),
      imageUrl: typeof c.avatarUrl === "string" && c.avatarUrl ? c.avatarUrl : null,
      chain: typeof c.chain === "string" ? (NFT_CHAIN[c.chain] ?? null) : null,
    });
  }
  return out;
}

/** What the server searches are sent: "$SO" and "SOL-PERP" search "SO" and
 *  "SOL". */
export function serverQuery(q: string): string {
  return q.trim().replace(/^\$/, "").replace(/-perp$/i, "").trim();
}
