// GET /api/perps/markets — the test network's market list, read by the
// server for a browser whose own read of the venue failed
// (features/perps/hl/client.ts, "When this browser cannot read the venue").
//
// { markets: PerpMarket[] }
//
// READ-ONLY public data: the same request the browser makes, from the
// server's address. It takes no parameter and never reads cookies, headers
// or any auth data. One read serves every browser for a few seconds, and
// only so many start in a minute (features/perps/server/venueReads.ts).
import { NextResponse } from "next/server";
import { SIGMA_PERPS } from "@/features/perps/config";
import { NO_STORE, failedRead } from "@/features/perps/server/venueReadAnswer";
import { marketsForBrowser } from "@/features/perps/server/venueReads";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

// Reachable only where the Perps page is: in development, or with its flag on.
const ENABLED = process.env.NODE_ENV === "development" || SIGMA_PERPS;

export async function GET() {
  if (!ENABLED) return new NextResponse(null, { status: 404 });
  try {
    return NextResponse.json({ markets: await marketsForBrowser() }, { headers: NO_STORE });
  } catch (err) {
    return failedRead(err);
  }
}
