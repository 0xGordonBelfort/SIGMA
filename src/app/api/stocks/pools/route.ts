// GET /api/stocks/pools
//
//   { pools, rates, partial }
//
// The pools on Robinhood and Solana that hold a company's stock: Swap's Pools tab, with
// Stocks picked. lib/stocks/stockPools.ts has what each of them carries, and which are
// left out.
//
// The registry's own stocks only, and no request parameters: nothing here can be pointed
// at another token.

import { NextResponse } from "next/server";
import { readStockPools } from "@/lib/stocks/stockPoolsRead";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

export async function GET() {
  const answer = await readStockPools();
  if (!answer) return NextResponse.json({ error: "NO_ANSWER" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  // Held for minutes on the server. One with a piece missing is asked for again in seconds.
  return NextResponse.json(answer, { headers: { "Cache-Control": answer.partial ? "no-store" : "public, max-age=30, s-maxage=60, stale-while-revalidate=120" } });
}
