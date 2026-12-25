// GET /api/stocks/marks
//
//   { ok, marks: { [address]: { priceUsd, change24hPct, marketCapUsd } } }
//
// What a share of every registry stock is trading at right now: the Stocks
// board's price feed. Founder, 2026-12-23: "put real prices on the stocks list".
//
// The board used to draw a fixture's sample prices under a "Sample prices"
// banner, because no equity feed was wired (lib/stocks/equityFixture.ts has
// that history, and the three steps it said a feed would take; this is step
// one and two). The feed is the mark lib/stocks/stockPrices.ts already reads
// for the portfolio: the market each stock trades in, from DexScreener or
// CoinGecko. /api/stocks/mark answers for one stock; this answers for all of
// them in one read, so a list of 65 rows costs one request.
//
// A stock the venue cannot mark (no pool deep enough) is LEFT OUT: its row
// reads an em dash, never a sample and never 0. `ok` is false when the venue
// answered for none of them, which is a feed that is down and not 65 stocks
// without a market: the board then falls back to what it drew before.
//
// The registry's stocks on Base and Robinhood Chain are marked with them, by
// the address the registry writes: the phone's search for a token to link
// lists those too. `ok` is still the board's question, of its own rows alone.
//
// The registry's own tokens only, and no request parameters: nothing here can
// be pointed at another token.

import { NextResponse } from "next/server";
import { equityFixtureRows } from "@/lib/stocks/equityFixture";
import { EVM_STOCK_TOKENS } from "@/lib/stocks/spotEquities";
import { stockMarkKey, stockMarks, type StockChain, type StockMark } from "@/lib/stocks/stockPrices";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 20;

export async function GET() {
  const marks: Record<string, Pick<StockMark, "priceUsd" | "change24hPct" | "marketCapUsd">> = {};
  const read = async (chain: StockChain, addresses: string[]): Promise<number> => {
    const found = await stockMarks(chain, addresses);
    for (const address of addresses) {
      const mark = found.get(stockMarkKey(chain, address));
      if (mark) marks[address] = { priceUsd: mark.priceUsd, change24hPct: mark.change24hPct, marketCapUsd: mark.marketCapUsd };
    }
    return found.size;
  };
  const on = (chain: "base" | "robinhood") => EVM_STOCK_TOKENS.filter((s) => s.chain === chain).map((s) => s.address);
  const [solana] = await Promise.all([
    // The registry alone: its mints, with no figures (the switch-off rows).
    read("solana", equityFixtureRows(false).map((r) => r.mint)),
    read("base", on("base")),
    read("robinhood", on("robinhood")),
  ]);
  const ok = solana > 0;
  return NextResponse.json(
    { ok, marks },
    // The marks are held a minute on the server; a failed read is not kept.
    { headers: { "Cache-Control": ok ? "public, max-age=30, s-maxage=60, stale-while-revalidate=120" : "no-store" } }
  );
}
