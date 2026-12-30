// Spot orders: who bears out a stock's price before an order on it is ready by it
// (ports.ts `StockWitness`). The app's own check of a stock's price is asked, the one
// that every purchase of a stock is held to (src/lib/stocks/stockCheck.ts): sources
// that are not the pools the price was read from, which have to agree. Per share, as
// every price of a stock is here.
//
// That check lets a trade be a good deal better than everybody else's price. An order
// is not ready by such a price: its trade is made at the market a moment later, and
// would then land past what its owner asked for.

import "server-only";
import { stockTokenFor } from "@/lib/stocks/spotEquities";
import { checkStockPrice } from "@/lib/stocks/stockCheck";
import { OWN_PRICE_WITHIN_BPS, STOCK_ASKED_FOR_MS } from "../constants";
import type { StockWitness } from "../ports";
import { settleWithin } from "./pricesDecide";

export const stockWitness: StockWitness = {
  async agrees(asset, side, priceUsd) {
    const stock = stockTokenFor(asset.chain, asset.address);
    if (!stock) return false;
    const said = await settleWithin(() => checkStockPrice({ chain: stock.chain, address: stock.address, side, routePerShareUsd: priceUsd }), STOCK_ASKED_FOR_MS);
    return said.ok && said.value.ok && said.value.against.worseBps >= -OWN_PRICE_WITHIN_BPS;
  },
};
