import { NextResponse } from "next/server";

import { indexRobinhoodMarkets } from "@/lib/evm/indexMarkets";

/**
 * GET /api/launchpad/evm/cron/sync — the Robinhood price indexer.
 *
 * Vercel Cron injects `Authorization: Bearer $CRON_SECRET` for every path
 * listed in vercel.json, so no extra auth wiring is needed here — but the
 * header IS checked, because this route writes to TokenLaunch and an open
 * endpoint that writes prices is an open endpoint that writes wrong prices.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const auth = req.headers.get("authorization");
    if (auth !== `Bearer ${secret}`) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }
  }
  const result = await indexRobinhoodMarkets();
  return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
}
