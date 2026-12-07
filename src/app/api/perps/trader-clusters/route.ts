// GET /api/perps/trader-clusters?coin=BTC — where the market's most active
// traders entered, set their stops and would be liquidated, as the clusters
// the Perps chart tags on its left edge.
//
// { at, mark, traders, clusters: TraderCluster[], pending }
//
// READ-ONLY public data, read on the server so one read serves every viewer
// (features/perps/server/traderClusterSource.ts keeps the one copy; a read is
// some hundred and thirty requests to the venue's public info endpoint, which
// no browser should make). It never reads cookies, headers or any auth data,
// never echoes a parameter back, and never sends an address, a name or one
// account's figures: counts and sums per cluster only. The clusters are on
// the REAL market's prices, with the price they were read against (`mark`),
// so the page can place them on a chart that draws another network's candles.
//
// IT NEVER WAITS ON THE VENUE. It answers from the copy in memory and, when
// that copy is ten minutes old (or there is none yet), starts a read AFTER
// the response has gone out. A server that has just started therefore
// answers `pending: true` with no clusters, and the page asks again.
import { NextResponse, after } from "next/server";
import { SIGMA_PERPS } from "@/features/perps/config";
import { parseClusterCoin, traderClustersFor, type TraderClustersResponse } from "@/features/perps/traderClusterData";
import { readTraderBook, refreshTraderBook } from "@/features/perps/server/traderClusterSource";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// The read that runs after the response takes about twenty seconds.
export const maxDuration = 60;

// Reachable only where the Perps page is: in development, or with its flag on.
const ENABLED = process.env.NODE_ENV === "development" || SIGMA_PERPS;

const NO_STORE = { "cache-control": "no-store" };

export async function GET(request: Request) {
  if (!ENABLED) return new NextResponse(null, { status: 404 });
  // Only the query string is read.
  const coin = parseClusterCoin(new URL(request.url).searchParams.get("coin"));
  if (coin == null) return NextResponse.json({ error: "Unknown market." }, { status: 400, headers: NO_STORE });
  const { book, due } = readTraderBook();
  if (due) after(() => refreshTraderBook());
  const mark = book?.marks[coin] ?? null;
  const body: TraderClustersResponse = {
    at: book?.at ?? null,
    mark,
    traders: book?.traders ?? 0,
    clusters: book && mark != null ? traderClustersFor(coin, book, mark) : [],
    pending: book == null,
  };
  return NextResponse.json(body, { headers: NO_STORE });
}
