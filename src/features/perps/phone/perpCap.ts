// What a market's coin or company is worth, for the phone's Perps screens.
//
// Founder: "Every token has a known market cap even perps. We have access to
// all the needed info", and of the figures: "make sure the prices and the
// markets are correct metrics for these tokens."
//
// A COIN'S comes with the market list, which reads it from CoinGecko.
// A COMPANY'S is every share of it at the perp's price, since the perp's price
// is one share's. The shares are the Stocks tab's own (lib/stocks/companies),
// so NVIDIA is worth the same on both lists, then those of the companies only
// perps carry (../perpShares).
//
// What has neither (a company not listed in America, most funds, an index) has no
// market cap here, and its row shows what was traded today.
//
// Pure: no React, no fetch. perpCap.check.ts runs it.

import { companyByTicker, companyCap } from "../../../lib/stocks/companies";
import type { UniverseMarket } from "../hl/universe";
import { tickerOf } from "../marketNames";
import { PERP_SHARES } from "../perpShares";

/** A listed company's shares outstanding, in millions, by its exact ticker. */
function sharesOf(ticker: string): number | null {
  const shares = companyByTicker(ticker)?.shares ?? PERP_SHARES[ticker];
  // Asked its type, not whether it is there: every object has a "constructor".
  return typeof shares === "number" ? shares : null;
}

/** In dollars, at `price`: the market's own from the list unless a newer one
 *  is given. Null when there is none to show. */
export function perpCap(market: Pick<UniverseMarket, "coin" | "kind" | "markPx" | "marketCap">, price: number = market.markPx): number | null {
  if (!(price > 0) || !(market.markPx > 0)) return null;
  if (market.marketCap !== null) return market.marketCap * (price / market.markPx);
  const shares = market.kind === "stock" ? sharesOf(tickerOf(market.coin)) : null;
  return shares === null ? null : companyCap({ shares }, price);
}
