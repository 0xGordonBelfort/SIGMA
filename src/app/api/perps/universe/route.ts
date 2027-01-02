// GET /api/perps/universe — every perps market mainnet lists, on every venue,
// for the Perps market list and search.
//
// { markets: UniverseMarket[], venues: string[], capsAt: number | null, complete: boolean }
//
// The reading, and what is served while a venue or CoinGecko does not answer, is
// features/perps/server/universe.ts.
import { NextResponse } from "next/server";
import { readUniverse } from "@/features/perps/server/universe";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  const read = await readUniverse();
  if (!read) {
    return NextResponse.json({ error: "unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
  // A complete, current list is shared through the CDN. A partial one, or the
  // last good list served while reads are failing, goes out uncached.
  return NextResponse.json(read.body, {
    headers: { "Cache-Control": read.current ? "public, s-maxage=20, stale-while-revalidate=60" : "no-store" },
  });
}
