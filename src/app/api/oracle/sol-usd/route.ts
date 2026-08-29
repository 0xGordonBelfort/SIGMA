// GET /api/oracle/sol-usd — dumb, cacheable SOL/USD quote for client
// surfaces. Backed by fetchSolUsd()'s 60s in-process cache, plus a
// 60s CDN s-maxage, so N polling clients collapse to ~1 upstream
// CoinGecko hit per minute. On oracle failure we return `usd: null`
// with 200 — a null the client must WITHHOLD on ("—", disabled action), never
// substitute a constant for. See usdDisplay.ts and useSolUsd.ts.
import { NextResponse } from "next/server";
import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";

export const dynamic = "force-dynamic";

export async function GET() {
  let usd: number | null = null;
  try {
    usd = await fetchSolUsd();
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
