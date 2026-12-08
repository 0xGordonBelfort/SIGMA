// GET /api/perps/book?net=testnet&coin=BTC — a market's order book as it
// stands, read by the server for a browser that cannot read the venue itself
// (features/perps/hl/client.ts, "When this browser cannot read the venue";
// founder, 2026-12-08, of a laptop whose book stayed empty: "Route the book
// through the same server-side proxy").
//
// { book: { coin, bids: [{ px, sz }], asks: [{ px, sz }] } }
//
// READ-ONLY public data: the same request the browser makes, from the
// server's address. It never reads cookies, headers or any auth data, never
// echoes a parameter back, and never takes an address to read from: `net` is
// one of two names (features/perps/bookQuery.ts is everything it accepts).
// One read serves every browser asking for that market for a second and a
// half, and only so many start in a minute
// (features/perps/server/venueReads.ts). Nothing an order needs comes this
// way: a send reads its own price from the venue.
import { NextResponse } from "next/server";
import { parseBookQuery } from "@/features/perps/bookQuery";
import { SIGMA_PERPS } from "@/features/perps/config";
import { NO_STORE, failedRead } from "@/features/perps/server/venueReadAnswer";
import { bookForBrowser } from "@/features/perps/server/venueReads";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// The venue read gives up after 5 s (hl/client.ts BOOK_READ_TIMEOUT_MS).
export const maxDuration = 15;

// Reachable only where the Perps page is: in development, or with its flag on.
const ENABLED = process.env.NODE_ENV === "development" || SIGMA_PERPS;

export async function GET(request: Request) {
  if (!ENABLED) return new NextResponse(null, { status: 404 });
  // Only the query string is read.
  const query = parseBookQuery(new URL(request.url).searchParams);
  if (query == null) return NextResponse.json({ error: "Unknown read." }, { status: 400, headers: NO_STORE });
  try {
    return NextResponse.json({ book: await bookForBrowser(query) }, { headers: NO_STORE });
  } catch (err) {
    return failedRead(err);
  }
}
