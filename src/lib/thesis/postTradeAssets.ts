// The post-trade prompt's description of a spot or NFT trade
// (src/lib/thesis/postTradePrompt.ts), built the same way on every success
// path that calls it. Each key is the one Create Thesis and POST /api/theses
// resolve the asset by (src/lib/thesis/assets.ts): a Sigma launch by its mint,
// a stock as `${chain}:${address}`, an NFT collection by its id.
//
// Every buy and mint is LONG. Pure; reads nothing.
import { companyOf } from "../stocks/companies";
import type { PostTrade, PromptChain } from "./postTradePrompt";

const tick = (t: string | null | undefined): string => {
  const s = (t ?? "").trim().replace(/^\$+/, "");
  return s ? `$${s}` : "";
};

/** A buy of a Sigma launch (the bonding curve, the Sigma pool, or the
 *  Robinhood curve). `id` is the transaction's signature or hash. */
export function launchBuyTrade(i: {
  mint: string;
  ticker?: string | null;
  chain: "solana" | "robinhood";
  id: string;
}): PostTrade {
  const ticker = tick(i.ticker) || `${i.mint.slice(0, 4)}…`;
  return {
    kind: "spot",
    id: i.id,
    side: "LONG",
    asset: { assetClass: "MEME", key: i.mint, name: ticker.slice(1) || ticker, ticker, imageUrl: null, chain: i.chain },
  };
}

/** What a coin bought for dollars has that a registry stock does not need. */
export interface BoughtCoin {
  imageUrl: string | null;
}

/** A filled buy out of the dollar balance: a tokenized stock, or a coin Sigma
 *  has no market for (`coin`). `id` is the order intent's id. */
export function stockBuyTrade(
  stock: { chain: "solana" | "base" | "robinhood"; address: string; symbol: string; name: string; coin?: BoughtCoin },
  id: string
): PostTrade {
  if (stock.coin) {
    const key = `${stock.chain}:${stock.address}`;
    const { imageUrl } = stock.coin;
    return { kind: "spot", id, side: "LONG", asset: { assetClass: "MEME", key, name: stock.name, ticker: tick(stock.symbol), imageUrl, chain: stock.chain } };
  }
  return {
    kind: "spot",
    id,
    side: "LONG",
    asset: {
      assetClass: "STOCK",
      key: `${stock.chain}:${stock.address}`,
      name: stock.name,
      ticker: stock.symbol,
      imageUrl: companyOf(stock.symbol)?.logo ?? null,
      chain: stock.chain,
    },
  };
}

/** An NFT bought or minted. `id` is the transaction's signature or hash. */
export function nftTrade(i: {
  collectionId: string;
  name: string;
  symbol?: string | null;
  chain: PromptChain | null;
  imageUrl?: string | null;
  id: string;
}): PostTrade {
  return {
    kind: "nft",
    id: i.id,
    side: "LONG",
    asset: {
      assetClass: "NFT",
      key: i.collectionId,
      name: i.name,
      // The server's own rule for the row (src/lib/thesis/assets.ts).
      ticker: ((i.symbol ?? "").trim() || i.name).toUpperCase(),
      imageUrl: i.imageUrl ?? null,
      chain: i.chain,
    },
  };
}
