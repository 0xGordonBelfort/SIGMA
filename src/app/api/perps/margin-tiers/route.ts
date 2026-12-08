// GET /api/perps/margin-tiers?net=testnet&id=40 (and &dex=xyz on mainnet) —
// one of the venue's margin tables, read by the server for a browser that
// cannot read the venue itself (features/perps/hl/client.ts, "When this
// browser cannot read the venue"). The liquidation estimate is built on the
// table, so without it the chart has no side bands, no liquidation levels and
// no heat (founder, 2026-12-08, of a laptop where they stayed away: "They
// must draw on every machine").
//
// { tiers: [{ lowerBound, maxLeverage }] }, lowest notional first
//
// READ-ONLY public data, the venue's own configuration: the same requests the
// browser makes, from the server's address. It never reads cookies, headers
// or any auth data, never echoes a parameter back, and never takes an address
// to read from: `net` is one of two names
// (features/perps/marginTiersQuery.ts is everything it accepts). One answer
// serves every browser for half an hour, and only two reads start in a
// minute (features/perps/server/venueReads.ts).
import { NextResponse } from "next/server";
import { SIGMA_PERPS } from "@/features/perps/config";
import { parseMarginTiersQuery } from "@/features/perps/marginTiersQuery";
import { NO_STORE, failedRead } from "@/features/perps/server/venueReadAnswer";
import { marginTiersForBrowser } from "@/features/perps/server/venueReads";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// Two venue requests at the most, 10 s each (hl/client.ts
// MARGIN_TIERS_READ_TIMEOUT_MS).
export const maxDuration = 30;

// Reachable only where the Perps page is: in development, or with its flag on.
const ENABLED = process.env.NODE_ENV === "development" || SIGMA_PERPS;

export async function GET(request: Request) {
  if (!ENABLED) return new NextResponse(null, { status: 404 });
  // Only the query string is read.
  const query = parseMarginTiersQuery(new URL(request.url).searchParams);
  if (query == null) return NextResponse.json({ error: "Unknown read." }, { status: 400, headers: NO_STORE });
  try {
    return NextResponse.json({ tiers: await marginTiersForBrowser(query) }, { headers: NO_STORE });
  } catch (err) {
    return failedRead(err);
  }
}
