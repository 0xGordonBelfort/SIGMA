// GET /api/stocks/mark?chain=solana|base|robinhood&address=<the stock token>
//
//   { mark: { priceUsd, change24hPct, marketCapUsd } | null }
//
// What one share of a registry stock is trading at right now, and its market
// cap: the mark lib/stocks/stockPrices.ts already reads for the portfolio
// (that file has the whole case). The phone token page reads it:
// a stock's page had no price and no market cap of its own, so its header
// read "—" and a thesis target could not be typed as a market cap. Founder,
// 2026-12-23: "Every token has a known market cap even perps. We have access
// to all the needed info."
//
// Registry stocks only (an exact address on spotEquities' list): this is not
// a proxy to the venue for any token. `mark` is null when neither feed has a
// pool deep enough to mark the stock; the page then reads "—", as before.

import { NextResponse } from "next/server";
import { stockTokenFor } from "@/lib/stocks/spotEquities";
import { stockMarkKey, stockMarks } from "@/lib/stocks/stockPrices";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const stock = stockTokenFor(q.get("chain"), q.get("address"));
  if (!stock) return NextResponse.json({ error: "UNKNOWN_STOCK" }, { status: 404 });
  const marks = await stockMarks(stock.chain, [stock.address]);
  const found = marks.get(stockMarkKey(stock.chain, stock.address));
  const mark = found
    ? { priceUsd: found.priceUsd, change24hPct: found.change24hPct, marketCapUsd: found.marketCapUsd }
    : null;
  // The marks are held a minute on the server; the page asks about as often. No
  // mark is not kept: the page asks again in seconds.
  return NextResponse.json({ mark }, { headers: { "Cache-Control": mark ? "public, max-age=30" : "no-store" } });
}
