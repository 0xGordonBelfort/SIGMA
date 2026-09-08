// The shared body of /api/oracle/sol-usd and /api/oracle/eth-usd.
//
// Both routes are the same six lines, and the interesting six: the null-on-
// failure contract, the 200 status, and the CDN cache header that collapses N
// polling clients into ~1 upstream hit per minute. Two hand-written copies is
// two places for that contract to drift — and the drift that matters here is
// silent (a route that 500s instead of returning `usd: null` makes the client's
// catch swallow it and render nothing, which looks identical to a healthy
// withheld figure).
import { NextResponse } from "next/server";
import { fetchNativeUsd } from "@/lib/launchpad/solUsdOracle";
import type { FeeChain } from "@/lib/launchpad/fees";

/** A dumb, cacheable native-coin/USD quote for client surfaces. Backed by
 *  fetchNativeUsd()'s 60s per-asset in-process cache, plus a 60s CDN s-maxage.
 *  On oracle failure returns `usd: null` with 200 — a null the client must
 *  WITHHOLD on ("—", disabled action), never substitute a constant for. See
 *  usdDisplay.ts and useNativeUsd.ts. */
export async function nativeUsdResponse(chain: FeeChain): Promise<NextResponse> {
  let usd: number | null = null;
  try {
    usd = await fetchNativeUsd(chain);
  } catch {
    // SolOracleError — degrade to null rather than erroring the client.
  }
  return NextResponse.json(
    { usd },
    {
      headers: {
        "Cache-Control": "public, s-maxage=60, stale-while-revalidate=60",
      },
    }
  );
}
