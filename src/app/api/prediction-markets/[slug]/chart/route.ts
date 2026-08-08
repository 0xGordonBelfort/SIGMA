// GET /api/prediction-markets/[slug]/chart?timeframe=1d
//
// Returns time-series snapshot data for the multi-line chart in
// the prediction-markets right rail.
//
// Response shape:
//   {
//     ok: true,
//     timeframe: "1D",
//     truncated: false,   // true → the window held more snapshots than
//                         // the scan cap and only the newest were read,
//                         // so the series does not span the full window
//     series: [
//       { outcomeId, label, order, points: [{t, price, volume}, ...] }
//     ]
//   }
//
// Points are sorted by `t` ascending within each series, and the
// series array is sorted by outcome `order` ascending so the
// consuming chart picks colors deterministically.
//
// Bucketing: v1 returns RAW snapshots within the window — bucketing
// happens client-side. Once snapshot counts grow (10k+ per market)
// the bucketing should move server-side with a continuous
// aggregate or pre-computed rollup. For seeded + early-stage
// markets the raw approach is fine and avoids the complexity.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const TIMEFRAMES = ["1H", "6H", "1D", "1W", "1M", "ALL"] as const;
type Timeframe = (typeof TIMEFRAMES)[number];

const WINDOW_MS: Record<Exclude<Timeframe, "ALL">, number> = {
  "1H": 60 * 60 * 1000,
  "6H": 6 * 60 * 60 * 1000,
  "1D": 24 * 60 * 60 * 1000,
  "1W": 7 * 24 * 60 * 60 * 1000,
  "1M": 30 * 24 * 60 * 60 * 1000,
};

// Cap snapshots per outcome to avoid huge payloads on very active
// markets in the ALL window.
const MAX_POINTS_PER_OUTCOME = 500;

interface ChartSeries {
  outcomeId: string;
  label: string;
  order: number;
  points: Array<{ t: string; price: string; volume: string }>;
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const url = new URL(req.url);
  const tfRaw = url.searchParams.get("timeframe") ?? "1D";
  const tf: Timeframe = TIMEFRAMES.includes(tfRaw as Timeframe)
    ? (tfRaw as Timeframe)
    : "1D";

  try {
    const market = await prisma.predictionMarket.findUnique({
      where: { slug },
      select: {
        id: true,
        createdAt: true,
        outcomes: {
          orderBy: { order: "asc" },
          select: { id: true, label: true, order: true },
        },
      },
    });
    if (!market) {
      return NextResponse.json(
        {
          ok: true,
          timeframe: tf,
          truncated: false,
          series: [] satisfies ChartSeries[],
        },
        { status: 200 }
      );
    }

    // Window start — for ALL we use market.createdAt; for the
    // bounded pills we go back from now by the configured ms.
    const now = Date.now();
    const windowStart =
      tf === "ALL"
        ? market.createdAt
        : new Date(now - WINDOW_MS[tf]);

    // Loose cap — N outcomes × MAX_POINTS each is the practical
    // hard limit; this is a safety net for ALL on a busy market.
    // Scanned newest-FIRST (then reversed below) so a window that
    // overflows the cap drops the oldest snapshots and keeps the
    // chart's right edge — current price action — intact. Flipping
    // this to `asc` silently truncates the live end of every busy
    // market's chart. Same rule as the launchpad chart route.
    const MAX_SCAN_ROWS = MAX_POINTS_PER_OUTCOME * 8;
    const snapshots = await prisma.predictionPriceSnapshot.findMany({
      where: {
        marketId: market.id,
        capturedAt: { gte: windowStart },
      },
      orderBy: { capturedAt: "desc" },
      take: MAX_SCAN_ROWS,
    });
    const truncated = snapshots.length >= MAX_SCAN_ROWS;
    if (truncated) {
      console.warn(
        `[prediction-markets/chart] snapshot scan truncated at ${MAX_SCAN_ROWS} rows (slug=${slug}, tf=${tf}) — oldest snapshots in window dropped`
      );
    }
    // Back to ascending for the bucketing + downsampling pass, which
    // relies on array order to preserve each series' first/last point.
    snapshots.reverse();

    // Bucket snapshots by outcomeId. For each outcome, downsample
    // to MAX_POINTS by even striding if over the cap — preserves
    // first + last points so the line's endpoints stay accurate.
    const byOutcome = new Map<
      string,
      Array<{ t: string; price: string; volume: string }>
    >();
    for (const s of snapshots) {
      let arr = byOutcome.get(s.outcomeId);
      if (!arr) {
        arr = [];
        byOutcome.set(s.outcomeId, arr);
      }
      arr.push({
        t: s.capturedAt.toISOString(),
        price: s.price.toString(),
        volume: s.volumeUsdc.toString(),
      });
    }

    const series: ChartSeries[] = market.outcomes.map((o) => {
      const raw = byOutcome.get(o.id) ?? [];
      let points = raw;
      if (raw.length > MAX_POINTS_PER_OUTCOME) {
        // Stride-downsample while preserving first + last.
        const stride = Math.ceil(raw.length / MAX_POINTS_PER_OUTCOME);
        const downsampled: typeof raw = [];
        for (let i = 0; i < raw.length; i += stride) {
          downsampled.push(raw[i]);
        }
        const last = raw[raw.length - 1];
        if (downsampled[downsampled.length - 1] !== last) {
          downsampled.push(last);
        }
        points = downsampled;
      }
      return {
        outcomeId: o.id,
        label: o.label,
        order: o.order,
        points,
      };
    });

    return NextResponse.json({ ok: true, timeframe: tf, truncated, series });
  } catch (err) {
    console.warn(
      "[prediction-markets/chart] query failed:",
      err instanceof Error ? err.message : err
    );
    return NextResponse.json({
      ok: true,
      timeframe: tf,
      truncated: false,
      series: [] satisfies ChartSeries[],
    });
  }
}
