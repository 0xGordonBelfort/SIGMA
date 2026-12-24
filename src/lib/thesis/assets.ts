import "server-only";
// What a thesis is about, resolved on the server from the class and key the
// client sends. The name, ticker, art and chain are read from Sigma's own
// rows and registries, never taken from the client, and snapshotted onto the
// thesis row when it is posted.
//
// Entry for a thesis posted without a fill is the server's own price at
// posting, or null (the row draws "—"), never a guess and never a zero:
//   MEME   the launch's last-trade price (TokenLaunch.lastPriceUsd)
//   PERP   mainnet's mid, the figure the search rows show
//   STOCK  what a share trades at (src/lib/stocks/stockPrices.ts)
//   NFT    null: no reliable floor is recorded.

import type { DexChain } from "@/components/launchpad/dexScreenerData";
import { CRYPTO_NAMES, baseSymbol, describeCoin, tickerOf, venueIconUrl } from "@/features/perps/marketNames";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import { prisma } from "@/lib/prisma";
import { stockTokenFor } from "@/lib/stocks/spotEquities";
import { stockMarkKey, stockMarks } from "@/lib/stocks/stockPrices";
import { perpMainnetMid } from "./perpsFill";
import { thesisSubjectId, type ThesisAssetClass } from "./types";

export interface ResolvedThesisAsset {
  assetClass: ThesisAssetClass;
  subjectId: string;
  name: string;
  ticker: string;
  imageUrl: string | null;
  chain: DexChain | null;
  entryUsd: number | null;
  /** A Sigma launch's market cap at posting, when known (Callout's baseline column). */
  marketCapUsd: number | null;
  /** PERP only: the venue coin. */
  coin: string | null;
}

const num = (v: unknown): number | null => {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

const COLLECTION_CHAIN: Record<string, DexChain> = { SOLANA: "solana", ROBINHOOD: "robinhood", ETHEREUM: "ethereum" };

export async function resolveThesisAsset(assetClass: ThesisAssetClass, key: string): Promise<ResolvedThesisAsset | null> {
  const k = key.trim();
  if (!k || k.length > 120) return null;

  if (assetClass === "MEME") {
    const row = await prisma.tokenLaunch.findFirst({
      where: {
        mint: k,
        status: { in: ["LIVE", "GRADUATED"] },
        OR: [...ROBINHOOD_NETWORK_FILTER.OR],
      },
      select: { mint: true, ticker: true, name: true, imageUrl: true, chain: true, lastPriceUsd: true, marketCapUsd: true },
    });
    if (!row) return null;
    return {
      assetClass,
      subjectId: thesisSubjectId(assetClass, row.mint),
      name: row.name,
      ticker: `$${row.ticker}`,
      imageUrl: row.imageUrl ?? null,
      chain: row.chain === "robinhood" ? "robinhood" : "solana",
      entryUsd: num(row.lastPriceUsd),
      marketCapUsd: num(row.marketCapUsd),
      coin: null,
    };
  }

  if (assetClass === "STOCK") {
    const i = k.indexOf(":");
    if (i < 1) return null;
    const stock = stockTokenFor(k.slice(0, i), k.slice(i + 1));
    if (!stock) return null;
    const tokenAddress = stock.chain === "solana" ? stock.address : stock.address.toLowerCase();
    const [art, marks] = await Promise.all([
      prisma.marketToken
        .findFirst({ where: { chain: stock.chain, tokenAddress }, select: { imageUrl: true } })
        .catch(() => null),
      stockMarks(stock.chain, [stock.address]),
    ]);
    return {
      assetClass,
      subjectId: thesisSubjectId(assetClass, `${stock.chain}:${tokenAddress}`),
      name: stock.name,
      ticker: stock.symbol,
      imageUrl: art?.imageUrl ?? null,
      chain: stock.chain,
      entryUsd: num(marks.get(stockMarkKey(stock.chain, stock.address))?.priceUsd),
      marketCapUsd: null,
      coin: null,
    };
  }

  if (assetClass === "PERP") {
    // Main-venue coins only: builder venues ("xyz:NVDA") are not traded here.
    if (k.includes(":") || !/^[A-Za-z0-9]{1,20}$/.test(k)) return null;
    const mid = await perpMainnetMid(k);
    if (mid == null) return null; // not listed (or the venue is unreachable)
    const name = describeCoin(k, CRYPTO_NAMES[baseSymbol(k).symbol] ?? null).name ?? tickerOf(k);
    return {
      assetClass,
      subjectId: thesisSubjectId(assetClass, k),
      name,
      ticker: `${tickerOf(k)}-PERP`,
      imageUrl: venueIconUrl(k),
      chain: "hyperevm",
      entryUsd: mid,
      marketCapUsd: null,
      coin: k,
    };
  }

  // NFT
  const col = await prisma.collection.findUnique({
    where: { id: k },
    select: { id: true, name: true, symbol: true, avatarUrl: true, chain: true },
  });
  if (!col) return null;
  return {
    assetClass,
    subjectId: thesisSubjectId(assetClass, col.id),
    name: col.name,
    ticker: (col.symbol || col.name).toUpperCase(),
    imageUrl: col.avatarUrl ?? null,
    chain: COLLECTION_CHAIN[String(col.chain)] ?? null,
    entryUsd: null,
    marketCapUsd: null,
    coin: null,
  };
}

/** A perp asset as the row draws it, from the coin alone (for a thesis posted
 *  from a fill, whose coin the venue named). */
export function perpAssetFromCoin(coin: string): Omit<ResolvedThesisAsset, "entryUsd" | "marketCapUsd"> {
  return {
    assetClass: "PERP",
    subjectId: thesisSubjectId("PERP", coin),
    name: describeCoin(coin, CRYPTO_NAMES[baseSymbol(coin).symbol] ?? null).name ?? tickerOf(coin),
    ticker: `${tickerOf(coin)}-PERP`,
    imageUrl: venueIconUrl(coin),
    chain: "hyperevm",
    coin,
  };
}
