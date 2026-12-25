// Spot orders: what a registry stock trades at right now. This file only
// wires the reader to the app's one source of stock prices; the reader
// itself, and the whole case for how it behaves, is createStockReader in
// pricesDecide.ts, and pricesDecide.check.ts runs it against a clock moved by
// hand.
//
// ── WHAT IS READ ──
// `stockMarks` (src/lib/stocks/stockPrices.ts): for each stock, the price in
// the deepest pool it trades in, as the market feeds report it, on Solana, on
// Base and on Robinhood.
//
// ── THE UNIT: DOLLARS PER SHARE, AND NOTHING HERE RESCALES IT ──
// A pool trades tokens, and one token can stand for several shares. That file
// has divided by the count already, and gives the count with the mark. The
// phone chart's price for a stock is this same function's answer
// (src/components/token/phone/useStockMark.ts reads /api/stocks/mark), and
// an order's level is set on that chart. So the level and this reading are in
// one unit. The count is handed on with the reading: a split changes it.
//
// ── HOW FRESH ──
// `stockMarks` keeps each answer of the feeds for a minute, and each mark says
// when they were asked for it. That is the reading's time, so a figure is
// never thought younger than it is. A look takes the kept answer; a slide asks
// the feeds again. Only a limit buy can be placed on a stock, and the buy
// itself is priced by the rail when the owner slides.
//
// ── THE ADDRESS IS THE REGISTRY'S OWN SPELLING ──
// An order keeps an EVM address lower-cased. The feeds are asked with the
// registry's spelling of it, exactly as the chart's own route asks, so the
// two requests are the same request and share the one kept mark.

import "server-only";
import { stockTokenFor } from "@/lib/stocks/spotEquities";
import { stockMarkKey, stockMarks } from "@/lib/stocks/stockPrices";
import { createStockReader } from "./pricesDecide";

/** One read per registry stock asked for, keyed by assetKey. Never throws. */
export const readStockPrices = createStockReader({
  now: () => Date.now(),
  marks: stockMarks,
  markKey: stockMarkKey,
  registryAddress: (chain, address) => stockTokenFor(chain, address)?.address ?? null,
});
