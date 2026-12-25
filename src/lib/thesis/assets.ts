import "server-only";
// What a thesis is about, resolved on the server from the class and key the
// client sends. The name, ticker, art and chain are read from Sigma's own
// rows and registries, never taken from the client, and snapshotted onto the
// thesis row when it is posted.
//
// Entry for a thesis posted without a fill is the server's own price at
// posting, or null (the row draws "—"), never a guess and never a zero:
//   MEME   the launch's last-trade price (TokenLaunch.lastPriceUsd); for a
//          token that did not launch here, the board's (marketTokens/figures)
//   PERP   mainnet's mid, the figure the search rows show
//   STOCK  what a share trades at (src/lib/stocks/stockPrices.ts)
//   NFT    null: no reliable floor is recorded.

import type { DexChain } from "@/components/launchpad/dexScreenerData";
import { splitMint } from "@/lib/communities/externalCommunity";
import { CRYPTO_NAMES, baseSymbol, describeCoin, tickerOf, venueIconUrl } from "@/features/perps/marketNames";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import { withFigures } from "@/lib/marketTokens/figures";
import { prisma } from "@/lib/prisma";
import { companyFor, stockTokenFor } from "@/lib/stocks/spotEquities";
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
  /** A MEME's market cap at posting, when known (Callout's baseline column). */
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

/** A stored thesis's picture. A stock's is its company's logo, whatever its row
 *  was written with: most stocks had none before 2026-12-25. */
export function thesisPicture(r: { assetClass: string | null; subjectId: string; assetImageUrl: string | null }): string | null {
  const [, chain, address] = r.assetClass === "STOCK" ? r.subjectId.split(":") : [];
  return companyFor(chain, address)?.logo ?? r.assetImageUrl;
}

export async function resolveThesisAsset(assetClass: ThesisAssetClass, key: string): Promise<ResolvedThesisAsset | null> {
  const k = key.trim();
  if (!k || k.length > 120) return null;

  if (assetClass === "MEME") {
    const { chain, address } = splitMint(k);
    // A registry stock is a stock however it was sent: its price is per share.
    if (stockTokenFor(chain, address)) return resolveThesisAsset("STOCK", k);
    const row = await prisma.tokenLaunch.findFirst({
      where: {
        // A Robinhood launch is stored under its lower-case address.
        mint: { in: [address, address.toLowerCase()] },
        ...(chain ? { chain } : {}),
        status: { in: ["LIVE", "GRADUATED"] },
        OR: [...ROBINHOOD_NETWORK_FILTER.OR],
      },
      select: { mint: true, ticker: true, name: true, imageUrl: true, chain: true, lastPriceUsd: true, marketCapUsd: true },
    });
    if (row) {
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
    // ANY OTHER TOKEN ON THE BOARD, on any of the six chains (founder,
    // 2026-12-24: "You can put a thesis market on any trade or any token on
    // any chain we service"). It is filed under `chain:address`, in the
    // board's own spelling of both, which is what a market on it goes by too.
    // An address on several chains, sent with none, is its deepest pool's.
    const stored = await prisma.marketToken.findFirst({
      where: {
        ...(chain ? { chain } : {}),
        // The board keeps an EVM address in mixed case, and any case is the
        // same address. A Solana mint's case is part of it.
        tokenAddress: address.startsWith("0x") ? { equals: address, mode: "insensitive" } : address,
      },
      orderBy: { liquidityUsd: { sort: "desc", nulls: "last" } },
      select: { chain: true, tokenAddress: true, pairAddress: true, symbol: true, name: true, imageUrl: true, coingeckoId: true, priceUsd: true, marketCapUsd: true },
    });
    if (!stored) return null;
    const [listed] = await withFigures([stored]);
    return {
      assetClass,
      subjectId: thesisSubjectId(assetClass, `${listed.chain}:${listed.tokenAddress}`),
      name: listed.name,
      ticker: `$${listed.symbol.replace(/^\$+/, "")}`,
      imageUrl: listed.imageUrl ?? null,
      chain: listed.chain === "bsc" ? "bnb" : (listed.chain as DexChain),
      entryUsd: num(listed.priceUsd),
      marketCapUsd: num(listed.marketCapUsd),
      coin: null,
    };
  }

  if (assetClass === "STOCK") {
    const i = k.indexOf(":");
    if (i < 1) return null;
    const stock = stockTokenFor(k.slice(0, i), k.slice(i + 1));
    if (!stock) return null;
    const tokenAddress = stock.chain === "solana" ? stock.address : stock.address.toLowerCase();
    const marks = await stockMarks(stock.chain, [stock.address]);
    return {
      assetClass,
      subjectId: thesisSubjectId(assetClass, `${stock.chain}:${tokenAddress}`),
      name: stock.name,
      ticker: stock.symbol,
      imageUrl: companyFor(stock.chain, stock.address)?.logo ?? null,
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
