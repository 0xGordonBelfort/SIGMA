// Spot orders: the price reader the service is handed. Three readers behind
// one seam (ports.ts `PriceReader`):
//
//   a Sigma launch on Solana      pricesSolana.ts   the curve's or the pool's
//                                                   reserves, from the chain
//   a Sigma launch on Robinhood   pricesEvm.ts      the same, on that chain
//   a registry stock              pricesStock.ts    the deepest pool it trades
//                                                   in, as the market feed
//                                                   reports it
//
// and, asked only when a stock seems to have split, how many shares its token
// says that it stands for (pricesShares.ts).
//
// How the three are put together is assemblePriceReader in pricesDecide.ts,
// which pricesDecide.check.ts runs with readers and a clock of its own:
//
//   - It NEVER throws. A reader that throws, or leaves an asset out, marks
//     that asset "unreachable"; an asset no reader is for is "no-market".
//     The service can always tell "no price, and why" from "a price".
//   - An answer is kept for about three seconds, so that every open page on
//     a token asking at once costs one read of the chain. What is kept is
//     the reading itself with its ORIGINAL time, never a fresh stamp: the
//     evaluator tells two readings apart by that time. A slide and
//     a new order pass the kept answer over (`fresh`): their owner is acting on
//     the figure.
//
// A reading is a price only while it is fresh; how fresh is the evaluator's
// rule, not this file's. A reader with no answer gives a gap, and the last
// figure it had is never served in its place.

import "server-only";
import type { PriceReader } from "../ports";
import { assemblePriceReader } from "./pricesDecide";
import { readEvmLaunchPrices } from "./pricesEvm";
import { readSolanaLaunchPrices } from "./pricesSolana";
import { readSharesPerToken } from "./pricesShares";
import { readStockPrices } from "./pricesStock";

export function createPriceReader(): PriceReader {
  return assemblePriceReader({
    now: () => Date.now(),
    solanaLaunches: readSolanaLaunchPrices,
    robinhoodLaunches: readEvmLaunchPrices,
    stocks: readStockPrices,
    shares: readSharesPerToken,
  });
}
