// GET /api/stocks/pools/region → { allowed }: may a tokenized stock be bought from
// where this request comes from? The rule is src/lib/stocks/region.ts; this only hands
// it the two headers. It never says back what it read from them.
//
// What it is and is not: what the phone's button asks beforehand. The order itself is
// asked about again where it is priced (/api/intents/quote).

import { NextResponse } from "next/server";
import { stocksRegionOf } from "@/lib/stocks/region";

export const dynamic = "force-dynamic";
export const revalidate = 0;

// The answer is one person's, so nothing between them and here may keep it.
const NO_STORE = {
  "Cache-Control": "private, no-store, max-age=0",
  "CDN-Cache-Control": "no-store",
  "Vercel-CDN-Cache-Control": "no-store",
};

export async function GET(req: Request) {
  return NextResponse.json({ allowed: stocksRegionOf(req.headers, "buy").allowed }, { headers: NO_STORE });
}
