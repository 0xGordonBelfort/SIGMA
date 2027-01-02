// A coin as Max's answers name one, as the app's charts take it (profile/phone/openPerson).

import type { Held as ChartOf } from "@/components/profile/phone/book";
import { chainSign } from "@/lib/marketTokens/chainSign";
import { companyFor, companyName, stockTokenFor } from "@/lib/stocks/spotEquities";

/** The collection it is, by its name in an address: that one has a page and no chart to open. */
export const collectionOf = (coin: { chain: string; address: string }): string | null => (coin.chain === "nft" && coin.address ? coin.address : null);

/** Whose it is, where it is one. `marketMint` is null where no chart can be opened. */
export function chartOn(coin: { symbol: string | null; name: string; imageUrl: string | null; chain: string; address: string; launch?: true }): ChartOf {
  const { chain, address, imageUrl } = coin;
  const ticker = coin.symbol ?? "";
  // A perp is known by its market's name, and has a chart of its own.
  if (/^(hyperliquid|hyperevm|perp)/.test(chain) && !address.startsWith("0x")) return { assetClass: "PERP", name: coin.name, ticker, imageUrl, chain: "hyperevm", marketMint: address ? `perp:${address}` : null };
  if (chain === "nft") return { assetClass: "MEME", name: coin.name, ticker, imageUrl, chain: null, marketMint: null };
  const stock = stockTokenFor(chain, address);
  return {
    assetClass: stock ? "STOCK" : "MEME",
    name: stock ? companyName(stock) : coin.name,
    ticker,
    imageUrl: companyFor(chain, address)?.logo ?? imageUrl,
    chain: chainSign({ chain, ticker: "", address }),
    // One that was launched here goes by its address alone (token/phone/linkable marketToken).
    marketMint: ticker && address ? (coin.launch ? address : `${chain}:${address}`) : null,
  };
}
