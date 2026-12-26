// /api/launchpad/[mint]/chart — time-series of TokenTrade points for
// the sparkline + right-rail chart on /dex and /launchpad. Reads
// directly from the TokenTrade table the indexer writes; downsamples
// to a configurable bucket count so the wire payload stays small
// regardless of how active the token is.
//
// Query params:
//   • ?range=5m|15m|30m|1h|6h|24h|7d  — time window (default 24h)
//   • ?points=N            — max returned data points (default 48)
//   • ?window=live|1h|4h|all&candle=30s|5m|…|auto, instead of both: the
//     phone's chart, drawn in the candle size its reader picked. Answers
//     { mint, window, candle, shown, points } (lib/launchpad/launchCandles.ts)
//
// Response shape mirrors the FakeSigmaLaunch.chartSeries the UI
// expects, but with USD pricing so the line tracks what users
// actually see in the price chip. The downsampler picks the LATEST
// price per bucket (TradingView convention) rather than mean — a
// 100% pump in the last second of a bucket should be visible, not
// averaged out.

import { NextResponse } from "next/server";
import { isValidMintParam, isEvmMintParam } from "@/lib/launchpad/mintParam";
import { prisma } from "@/lib/prisma";
import { isFixtureMint } from "@/lib/launchpad/fixtureMint";
import { launchCandles } from "@/lib/launchpad/launchCandles";
import { isCandleSize } from "@/lib/marketTokens/candleSizes";
import { isHistoryRange } from "@/lib/marketTokens/priceHistory";

export const dynamic = "force-dynamic";

const MAX_POINTS = 200;
// Hard row cap on the per-mint trade scan. An active mint over a 7d
// window can hold 100K+ rows; we keep the NEWEST rows (most relevant
// to the chart's right edge) and forward-fill handles the rest. The
// real fix is SQL-side bucketing (time_bucket / width_bucket).
const MAX_TRADE_ROWS = 20_000;
/** Matches the on-chain mint init (src/lib/launchpad/aggregateSweep.ts:30). */
const TOKEN_DECIMALS = 6; // mirrors sigma-launchpad::TOKEN_DECIMALS
const DAY = 24 * 60 * 60_000;
const VALID_RANGES: Record<string, number> = {
  "1m": 60_000,
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "30m": 30 * 60_000,
  "1h": 60 * 60_000,
  "4h": 4 * 60 * 60_000,
  "6h": 6 * 60 * 60_000,
  "24h": DAY,
  "5d": 5 * DAY,
  "7d": 7 * DAY,
  // Longer windows for the expanded trade view's 1M/3M/1Y tabs. Same query,
  // wider `createdAt` floor — still one index hit on [mint, createdAt].
  "30d": 30 * DAY,
  "90d": 90 * DAY,
  "1y": 365 * DAY,
};

export async function GET(
  req: Request,
  ctx: { params: Promise<{ mint: string }> }
) {
  const { mint } = await ctx.params;

  // ── SAME MISSING TAPE AS /trades ──
  // This reads TokenTrade, which only the SOLANA indexer writes. For a
  // Robinhood mint the query matched nothing and the response was
  // indistinguishable from a quiet Solana market: an empty series with a
  // tradeCount of 0. The summary nulls kept it from being a fabricated PRICE,
  // but "no trades" and "no index" are different facts and only one of them is
  // true here. Say which, the same way the trades route does.
  //
  // (TOKEN_DECIMALS below is 6 — Solana's. SigmaLaunchToken is 18. That is
  // latent rather than live, because no EVM writer puts rows in this table;
  // it becomes load-bearing the moment one does.)
  if (mint && isEvmMintParam(mint)) {
    return NextResponse.json({
      mint,
      range: new URL(req.url).searchParams.get("range") ?? "24h",
      points: [],
      summary: {
        firstPriceUsd: null,
        lastPriceUsd: null,
        volumeUsd: null,
        tradeCount: null,
      },
      unsupported: "EVM_TRADES_NOT_INDEXED",
    });
  }

  if (!mint || !isValidMintParam(mint)) {
    // Terminal-board fixture mints (…sigma suffixes) fail base58 BY DESIGN —
    // they're not on-chain keys, but every fixture surface still links here
    // and TV2 polls the endpoint. Answer them with the no-trades shape (the
    // client's DEMO_MODE tables fill the visuals from that empty branch)
    // instead of a 400 the console re-logs on every poll cycle.
    if (mint && isFixtureMint(mint)) {
      const { searchParams } = new URL(req.url);
      return NextResponse.json({
        mint,
        range: searchParams.get("range") ?? "24h",
        points: [],
        summary: {
          firstPriceUsd: null,
          lastPriceUsd: null,
          volumeUsd: 0,
          tradeCount: 0,
        },
      });
    }
    return NextResponse.json(
      { error: "BAD_MINT", message: "Path param must be a base58 Solana mint or a 0x EVM address." },
      { status: 400 }
    );
  }
  const { searchParams } = new URL(req.url);
  const window = searchParams.get("window");
  if (window !== null) {
    if (!isHistoryRange(window)) {
      return NextResponse.json({ error: "BAD_WINDOW", message: "window must be one of live, 1h, 4h, all" }, { status: 400 });
    }
    const candle = searchParams.get("candle");
    return NextResponse.json({ mint, window, ...(await launchCandles(mint, window, isCandleSize(candle) ? candle : null)) });
  }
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
  // BOTH real tapes, merged — the curve tape (TokenTrade) FREEZES at
  // graduation, so a TokenTrade-only scan would flatline every
  // GRADUATED token's chart at the graduation moment while the Trades
  // tab (which already merges the DexSwap tape — see
  // ../trades/route.ts) keeps streaming live AMM fills. Each tape is
  // read newest-first at MAX_TRADE_ROWS so a truncated window keeps
  // the chart's right edge.
  const [curveRows, swapRows] = await Promise.all([
    prisma.tokenTrade.findMany({
      where: {
        mint,
        createdAt: { gte: windowStart },
      },
      select: {
        createdAt: true,
        pricePerToken: true,
        solLamports: true,
      },
      orderBy: { createdAt: "desc" },
      take: MAX_TRADE_ROWS,
    }),
    prisma.dexSwap.findMany({
      where: {
        mint,
        createdAt: { gte: windowStart },
      },
      select: {
        createdAt: true,
        solLamports: true,
        tokensRaw: true,
      },
      orderBy: { createdAt: "desc" },
      take: MAX_TRADE_ROWS,
    }),
  ]);

  // Normalize both tapes onto TokenTrade's pricePerToken raw scale
  // (SOL-per-whole-token * 1e15 — the trades route's unit notes).
  // DexSwap has no price column, so derive the realized rate from the
  // fill itself (SOL in/out over tokens out/in), exactly as
  // ../trades/route.ts does; zero-token swaps can't price and are
  // skipped rather than plotted as a bogus 0.
  const merged = [
    ...curveRows.map((t) => ({
      ts: t.createdAt.getTime(),
      priceRaw: Number(t.pricePerToken),
      solLamports: t.solLamports,
    })),
    ...swapRows
      .filter((s) => Number(s.tokensRaw) > 0)
      .map((s) => ({
        ts: s.createdAt.getTime(),
        priceRaw:
          (Number(s.solLamports) /
            1e9 /
            (Number(s.tokensRaw) / 10 ** TOKEN_DECIMALS)) *
          1e15,
        solLamports: s.solLamports,
      })),
  ].sort((a, b) => b.ts - a.ts);
  const truncatedScan =
    curveRows.length >= MAX_TRADE_ROWS ||
    swapRows.length >= MAX_TRADE_ROWS ||
    merged.length > MAX_TRADE_ROWS;
  if (truncatedScan) {
    console.warn(
      `[/api/launchpad/${mint}/chart] trade scan truncated at ${MAX_TRADE_ROWS} rows (range=${range}) — oldest trades in window dropped`
    );
  }
  const trades = merged.slice(0, MAX_TRADE_ROWS);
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
  const buckets = downsampleBuckets(trades, points);

  // Volume aggregate over the window — SOL summed, divided by SOL
  // count only if we had a USD oracle (which we don't here). Emit
  // it as SOL until the indexer-cached USD value arrives via the
  // TokenLaunch row.
  let volumeSolLamports = 0n;
  for (const t of trades) volumeSolLamports += t.solLamports;

  return NextResponse.json({
    mint,
    range,
    /** True → the window held more than MAX_TRADE_ROWS trades and only the
     *  newest were scanned, so the series does not span the full `range`. */
    truncated: truncatedScan,
    points: buckets.map((b) => ({
      t: new Date(b.ts).toISOString(),
      // priceRaw is lamports-per-token * 1e12 (fixed-precision
      // integer in a Decimal column). Frontends should treat as a
      // unitless number for plotting purposes; absolute scale is
      // not meaningful without the on-chain mint decimals.
      priceRaw: b.priceRaw,
      // Real OHLCV over the trades that actually landed in this bucket, for
      // candlestick consumers. A forward-filled (tradeless) bucket reports
      // o==h==l==c at the carried price with v/n zero — a flat, volumeless
      // bar, which is the honest rendering of "nothing traded here".
      o: b.o,
      h: b.h,
      l: b.l,
      c: b.c,
      v: b.volSol,
      n: b.trades,
    })),
    summary: {
      firstPriceRaw: buckets[0]?.priceRaw ?? null,
      lastPriceRaw: buckets[buckets.length - 1]?.priceRaw ?? null,
      volumeSol: Number(volumeSolLamports) / 1e9,
      tradeCount: trades.length,
    },
  });
}

interface Bucket {
  ts: number;
  priceRaw: number; // == c, kept for existing sparkline consumers
  o: number;
  h: number;
  l: number;
  c: number;
  volSol: number;
  trades: number;
}

/** Bucketed OHLCV — divide the time range into N equal buckets and
 *  aggregate the trades that land in each: open = first price, high /
 *  low = extremes, close = last price (the TradingView convention the
 *  sparkline already relied on), volume = SOL summed. Buckets with no
 *  trades inherit the previous close as a flat o/h/l/c with zero volume
 *  (forward-fill), keeping the chart continuous instead of dropping to
 *  zero in gaps — without inventing a range the token never traded. */
function downsampleBuckets(
  trades: Array<{ ts: number; priceRaw: number; solLamports: bigint }>,
  bucketCount: number
): Bucket[] {
  if (trades.length === 0) return [];
  // Fewer real trades than buckets → emit ONE bucket PER TRADE rather than
  // padding out to `bucketCount` with forward-filled flats. This preserves the
  // long-standing contract that `points.length` reflects how much real data
  // exists: DexPageRightRail and the other sparkline consumers test
  // `points.length >= 2` to decide whether to fall back to their own series,
  // and padding would defeat that guard for a mint with a single trade.
  if (trades.length <= bucketCount) {
    return trades.map((t) => ({
      ts: t.ts,
      priceRaw: t.priceRaw,
      o: t.priceRaw,
      h: t.priceRaw,
      l: t.priceRaw,
      c: t.priceRaw,
      volSol: Number(t.solLamports) / 1e9,
      trades: 1,
    }));
  }
  const start = trades[0]!.ts;
  const end = trades[trades.length - 1]!.ts;
  const span = Math.max(1, end - start);
  const bucketSize = span / bucketCount;
  const out: Bucket[] = [];
  let cursor = 0;
  let lastSeenPrice = trades[0]!.priceRaw;
  for (let i = 0; i < bucketCount; i++) {
    const bucketEnd = start + (i + 1) * bucketSize;
    let o: number | null = null;
    let h = -Infinity;
    let l = Infinity;
    let vol = 0n;
    let n = 0;
    // Advance through every trade whose timestamp falls in this bucket.
    while (cursor < trades.length && trades[cursor]!.ts <= bucketEnd) {
      const p = trades[cursor]!.priceRaw;
      if (o === null) o = p;
      if (p > h) h = p;
      if (p < l) l = p;
      vol += trades[cursor]!.solLamports;
      lastSeenPrice = p;
      n++;
      cursor++;
    }
    out.push(
      n === 0
        ? {
            ts: bucketEnd,
            priceRaw: lastSeenPrice,
            o: lastSeenPrice,
            h: lastSeenPrice,
            l: lastSeenPrice,
            c: lastSeenPrice,
            volSol: 0,
            trades: 0,
          }
        : {
            ts: bucketEnd,
            priceRaw: lastSeenPrice,
            o: o!,
            h,
            l,
            c: lastSeenPrice,
            volSol: Number(vol) / 1e9,
            trades: n,
          }
    );
  }
  return out;
}
