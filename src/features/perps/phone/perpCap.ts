// What a market's coin or company is worth, for the phone's Perps screens.
//
// Founder: "Every token has a known market cap even perps. We have access to
// all the needed info", and of the figures: "make sure the prices and the
// markets are correct metrics for these tokens."
//
// A COIN'S comes with the market list, which reads it from CoinGecko.
// A COMPANY'S is every share of it at the perp's price, since the perp's price
// is one share's. The shares are the Stocks tab's own (lib/stocks/companies),
// so NVIDIA is worth the same on both lists.
//
// What has neither (a company not listed anywhere, an index, a fund or stock
// the Stocks tab does not carry) has no market cap here, and its row shows what
// was traded today.
//
// Pure: no React, no fetch. perpCap.check.ts runs it.

import { companyByTicker, companyCap } from "../../../lib/stocks/companies";
import type { UniverseMarket } from "../hl/universe";
import { tickerOf } from "../marketNames";

/** In dollars, at `price`: the market's own from the list unless a newer one
 *  is given. Null when there is none to show. */
export function perpCap(market: Pick<UniverseMarket, "coin" | "kind" | "markPx" | "marketCap">, price: number = market.markPx): number | null {
  if (!(price > 0) || !(market.markPx > 0)) return null;
  if (market.marketCap !== null) return market.marketCap * (price / market.markPx);
  const company = market.kind === "stock" ? companyByTicker(tickerOf(market.coin)) : null;
  return company && companyCap(company, price);
}
