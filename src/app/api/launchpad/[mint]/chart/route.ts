// /api/launchpad/[mint]/chart — time-series of TokenTrade points for
// the sparkline + right-rail chart on /dex and /launchpad. Reads
// directly from the TokenTrade table the indexer writes; downsamples
// to a configurable bucket count so the wire payload stays small
// regardless of how active the token is.
//
// Query params:
//   • ?range=5m|15m|30m|1h|6h|24h|7d  — time window (default 24h)
//   • ?points=N            — max returned data points (default 48)
//
// Response shape mirrors the FakeSigmaLaunch.chartSeries the UI
// expects, but with USD pricing so the line tracks what users
// actually see in the price chip. The downsampler picks the LATEST
// price per bucket (TradingView convention) rather than mean — a
// 100% pump in the last second of a bucket should be visible, not
// averaged out.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const MAX_POINTS = 200;
// Hard row cap on the per-mint trade scan. An active mint over a 7d
// window can hold 100K+ rows; we keep the NEWEST rows (most relevant
// to the chart's right edge) and forward-fill handles the rest. The
// real fix is SQL-side bucketing (time_bucket / width_bucket).
const MAX_TRADE_ROWS = 20_000;
const VALID_RANGES: Record<string, number> = {
  "1m": 60_000,
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "30m": 30 * 60_000,
  "1h": 60 * 60_000,
  "4h": 4 * 60 * 60_000,
  "6h": 6 * 60 * 60_000,
  "24h": 24 * 60 * 60_000,
  "7d": 7 * 24 * 60 * 60_000,
};

export async function GET(
  req: Request,
  ctx: { params: Promise<{ mint: string }> }
) {
  const { mint } = await ctx.params;
  if (!mint || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) {
    return NextResponse.json(
      { error: "BAD_MINT", message: "Path param must be a base58 mint." },
      { status: 400 }
    );
  }
  const { searchParams } = new URL(req.url);
  const range = searchParams.get("range") ?? "24h";
  if (!VALID_RANGES[range]) {
    return NextResponse.json(
      { error: "BAD_RANGE", message: `range must be one of ${Object.keys(VALID_RANGES).join(", ")}` },
      { status: 400 }
    );
  }
  const requestedPoints = Number(searchParams.get("points") ?? 48);
  const points = Math.max(
    1,
    Math.min(MAX_POINTS, Number.isFinite(requestedPoints) ? requestedPoints : 48)
  );

  // Single index hit: `[mint, createdAt]` (declared on TokenTrade).
  // We fetch the range capped at MAX_TRADE_ROWS — newest-first so a
  // truncated window keeps the chart's right edge — then re-sort
  // ascending for the bucketing pass below. Long-term we'd push the
  // bucketing into a Postgres GROUP BY with time_bucket (TimescaleDB)
  // or a width_bucket fallback.
  const windowStart = new Date(Date.now() - VALID_RANGES[range]!);
  const trades = await prisma.tokenTrade.findMany({
    where: {
      mint,
      createdAt: { gte: windowStart },
    },
    select: {
      createdAt: true,
      pricePerToken: true,
      side: true,
      solLamports: true,
      tokensRaw: true,
    },
    orderBy: { createdAt: "desc" },
    take: MAX_TRADE_ROWS,
  });
  if (trades.length === MAX_TRADE_ROWS) {
    console.warn(
      `[/api/launchpad/${mint}/chart] trade scan truncated at ${MAX_TRADE_ROWS} rows (range=${range}) — oldest trades in window dropped`
    );
  }
  trades.reverse();

  // No trades → empty series. The UI's procedural sparkline takes
  // over in this branch (cheaper than serving zeros).
  if (trades.length === 0) {
    return NextResponse.json({
      mint,
      range,
      points: [],
      summary: {
        firstPriceUsd: null,
        lastPriceUsd: null,
        volumeUsd: 0,
        tradeCount: 0,
      },
    });
  }

  // We don't have a SOL/USD oracle inline here yet — the indexer
  // bakes the USD-denominated price into TokenLaunch.lastPriceUsd
  // during its aggregate sweep, but TokenTrade.pricePerToken is
  // stored as lamports-per-token * 1e12 (raw scale). The frontend
  // is consuming this for relative motion (sparkline shape), so we
  // emit a `priceRaw` field as the canonical value and a derived
  // `priceUsd` only when we have a usable SOL/USD ratio.
  //
  // Today we sidestep the oracle by leaving priceUsd null —
  // sparklines just rescale on min/max of priceRaw, which is what
  // the procedural fake data already did. The full oracle wire-up
  // lives in the next slice (indexer aggregate sweep).
  const buckets = downsampleBuckets(
    trades.map((t) => ({
      ts: t.createdAt.getTime(),
      priceRaw: Number(t.pricePerToken),
    })),
    points
  );

  // Volume aggregate over the window — SOL summed, divided by SOL
  // count only if we had a USD oracle (which we don't here). Emit
  // it as SOL until the indexer-cached USD value arrives via the
  // TokenLaunch row.
  let volumeSolLamports = 0n;
  for (const t of trades) volumeSolLamports += t.solLamports;

  return NextResponse.json({
    mint,
    range,
    points: buckets.map((b) => ({
      t: new Date(b.ts).toISOString(),
      // priceRaw is lamports-per-token * 1e12 (fixed-precision
      // integer in a Decimal column). Frontends should treat as a
      // unitless number for plotting purposes; absolute scale is
      // not meaningful without the on-chain mint decimals.
      priceRaw: b.priceRaw,
    })),
    summary: {
      firstPriceRaw: buckets[0]?.priceRaw ?? null,
      lastPriceRaw: buckets[buckets.length - 1]?.priceRaw ?? null,
      volumeSol: Number(volumeSolLamports) / 1e9,
      tradeCount: trades.length,
    },
  });
}

/** Last-value downsampling — divide the time range into N equal
 *  buckets and emit the LAST trade's price in each bucket. Buckets
 *  with no trades inherit the previous bucket's close (forward-
 *  fill), keeping the chart visually continuous instead of dropping
 *  to zero in gaps. */
function downsampleBuckets(
  trades: Array<{ ts: number; priceRaw: number }>,
  bucketCount: number
): Array<{ ts: number; priceRaw: number }> {
  if (trades.length === 0) return [];
  if (trades.length <= bucketCount) return trades;
  const start = trades[0]!.ts;
  const end = trades[trades.length - 1]!.ts;
  const span = Math.max(1, end - start);
  const bucketSize = span / bucketCount;
  const out: Array<{ ts: number; priceRaw: number }> = [];
  let cursor = 0;
  let lastSeenPrice = trades[0]!.priceRaw;
  for (let i = 0; i < bucketCount; i++) {
    const bucketEnd = start + (i + 1) * bucketSize;
    // Advance through every trade whose timestamp falls in this
    // bucket; the last one we see is the bucket's emitted value.
    while (cursor < trades.length && trades[cursor]!.ts <= bucketEnd) {
      lastSeenPrice = trades[cursor]!.priceRaw;
      cursor++;
    }
    out.push({ ts: bucketEnd, priceRaw: lastSeenPrice });
  }
  return out;
}
