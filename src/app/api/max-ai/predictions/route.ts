// GET /api/max-ai/predictions?coin=<coin>&tf=<tf> — the prediction-market
// board for the Confidence score (macro/predictionBoard.ts): Polymarket (and,
// with the server switch MAX_AI_KALSHI "on", Kalshi) crypto and tech markets
// filtered to the timeframe's strict horizon and read into the traded coin by
// correlation. Public, read-only market context: it must never read cookies,
// headers or any auth data, and the two query values are pattern-checked
// before anything is read for them (neither ever reaches a URL path).
import { NextResponse } from "next/server";
import { isConfidenceTf } from "@/features/max-ai/confidence/timeframes";
import { MAX_AI_CHART_VIEW, MAX_AI_EMBED } from "@/features/max-ai/flags";
import { getPredictionBoard, isBoardCoin } from "@/features/max-ai/macro/predictionBoard";
import { SIGMA_PERPS } from "@/features/perps/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Reachable only where a Max AI surface is: in development, or when one of
// the surface flags is on. With every flag off the route does not exist, so
// Sigma serves nothing new.
const ENABLED =
  process.env.NODE_ENV === "development" || MAX_AI_CHART_VIEW || MAX_AI_EMBED || SIGMA_PERPS;

const NO_STORE = { "cache-control": "no-store" };

export async function GET(req: Request) {
  if (!ENABLED) return new NextResponse(null, { status: 404 });
  const params = new URL(req.url).searchParams;
  const coin = params.get("coin");
  const tf = params.get("tf");
  // "BTC", "kPEPE", "xyz:NVDA"; one of the seven Confidence timeframes.
  if (!isBoardCoin(coin) || !isConfidenceTf(tf)) {
    return NextResponse.json({ error: "coin or tf is not valid" }, { status: 400, headers: NO_STORE });
  }
  // getPredictionBoard never throws; a failed venue is an empty board plus
  // `errors`. The venue reads are cached upstream (discovery 2.5 min, odds
  // 1 min), so each board is cheap and the response is not cached again.
  return NextResponse.json(await getPredictionBoard(coin, tf), { headers: NO_STORE });
}
