// GET /api/perps/candles?net=testnet&coin=BTC&interval=5m&count=240 — a
// market's latest candles, read by the server for a browser whose own read of
// the venue failed (features/perps/hl/client.ts, "When this browser cannot
// read the venue").
//
// { bars: Bar[] }
//
// READ-ONLY public data: the same request the browser makes, from the
// server's address. It never reads cookies, headers or any auth data, never
// echoes a parameter back, and never takes an address to read from: `net` is
// one of two names (features/perps/candleQuery.ts is everything it accepts).
// One read serves every browser for a few seconds, and only so many start in
// a minute (features/perps/server/venueReads.ts).
import { NextResponse } from "next/server";
import { parseCandleQuery } from "@/features/perps/candleQuery";
import { SIGMA_PERPS } from "@/features/perps/config";
import { NO_STORE, failedRead } from "@/features/perps/server/venueReadAnswer";
import { candlesForBrowser } from "@/features/perps/server/venueReads";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// The venue read gives up after 15 s (hl/client.ts CANDLE_READ_TIMEOUT_MS).
export const maxDuration = 30;

// Reachable only where the Perps page is: in development, or with its flag on.
const ENABLED = process.env.NODE_ENV === "development" || SIGMA_PERPS;

export async function GET(request: Request) {
  if (!ENABLED) return new NextResponse(null, { status: 404 });
  // Only the query string is read.
  const query = parseCandleQuery(new URL(request.url).searchParams);
  if (query == null) return NextResponse.json({ error: "Unknown read." }, { status: 400, headers: NO_STORE });
  try {
    return NextResponse.json({ bars: await candlesForBrowser(query) }, { headers: NO_STORE });
  } catch (err) {
    return failedRead(err);
  }
}
