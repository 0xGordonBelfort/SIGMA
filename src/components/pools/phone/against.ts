// What a pool of ours may hold against its coin beside SOL and ETH: a dollar or a
// company's stock, each known by its address from the app's own lists. A pool against
// anything else has no value anybody can vouch for, and is left out.
//
// To be shown, and no more: a wallet's trades on a pool, and what it puts in one, are
// paid in SOL or ETH (solanaPool.ts, robinhoodPool.ts).

import { PublicKey } from "@solana/web3.js";
import { QUOTE_ASSETS } from "@/lib/launchpad/quoteAssets";
import { accountDiscriminator } from "@/lib/solana/programs";
import { companyFor, stockTokenFor } from "@/lib/stocks/spotEquities";
import { rateKey, type StockRate } from "@/lib/stocks/stockPools";
import type { PoolSides } from "./poolMath";
import type { Against, PoolHome } from "./types";

/** The dollar or the stock at an address. Null for anything else. */
export function againstOf(home: PoolHome, address: string): Against | null {
  const stock = stockTokenFor(home, address);
  if (stock) {
    const { symbol, name, decimals } = stock;
    return { kind: "stock", address: stock.address, symbol, name, imageUrl: companyFor(home, address)?.logo ?? null, decimals, perToken: 1 };
  }
  // An address on Robinhood is the same one in any case; on Solana it is not.
  const same = (one: string) => (home === "robinhood" ? one.toLowerCase() === address.toLowerCase() : one === address);
  for (const { chain, class: kind, address: at, symbol, decimals } of QUOTE_ASSETS) {
    if (chain === home && kind === "stable" && at !== null && same(at)) return { kind: "dollar", address: at, symbol, name: "Dollars", imageUrl: null, decimals, perToken: 1 };
  }
  return null;
}

/** The same by a Solana pool's own record of it (programs/sigma-dex, PoolQuote): which
 *  coin's pool it is at byte 8, what that is paired with at 40, and how finely that is
 *  counted at 72. Null for a record that is not that, or that counts it otherwise than
 *  the app's list does: a figure would be out by a power of ten. */
export function againstIn(record: Uint8Array, coin: string): Against | null {
  if (record.length < 73) return null;
  if (accountDiscriminator("PoolQuote").some((byte, i) => record[i] !== byte)) return null;
  const at = (from: number) => new PublicKey(record.subarray(from, from + 32)).toBase58();
  if (at(8) !== coin) return null;
  const against = againstOf("solana", at(40));
  return against?.decimals === record[72] ? against : null;
}

/** A pool as it is drawn, and what one token of its other side costs: SOL or ETH by
 *  `native`, a stock by what a share of it costs (`rates`, by stockPools.ts `rateKey`). A
 *  stock without a price has none here either, and the pool no figures. */
export function atRate(home: PoolHome, sides: PoolSides, native: number | null, rates: Readonly<Record<string, StockRate>> | undefined): { sides: PoolSides; usd: number | null } {
  const { against } = sides;
  if (!against) return { sides, usd: native };
  if (against.kind === "dollar") return { sides, usd: 1 };
  const { priceUsd = null, perToken = 1 } = rates?.[rateKey(home, against.address)] ?? {};
  return { sides: { ...sides, against: { ...against, perToken } }, usd: priceUsd && priceUsd * perToken };
}
