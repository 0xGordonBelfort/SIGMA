"use client";

// useTv2Series — the expanded trade view's REAL chart data.
//
// Fetches GET /api/launchpad/[mint]/chart, which buckets the TokenTrade rows the
// indexer writes into OHLCV. Nothing here synthesizes price action: a bucket's
// high/low are the actual extremes traded in that window, and a bucket where
// nothing traded renders flat with zero volume rather than inventing a range.
//
// Scale note: the endpoint emits `priceRaw` (lamports-per-token × 1e12), which
// is unitless for plotting. We rescale it to MARKET CAP so the y-axis matches
// the header readout — using the launch's own lastPrice→marketCap ratio, so the
// mapping is the indexer's, not ours. Without a market cap (oracle down) we plot
// raw price and the axis is labelled accordingly.

import { useEffect, useMemo, useRef, useState } from "react";
import { tv2SeriesFrom, type Candle, type Series } from "./tv2ChartMath";
import type { Tv2CalloutRow } from "./useTv2Tables";
// Demo stand-in. Takes the viewer's demo switch (empty array with it off —
// the hook reads useDemoMode() once and passes it) and is only consulted when
// the real endpoint answers with NO points, so the live chart and the
// switch-off render are untouched. The fixture series is pinned to the same
// close the header prints — see src/lib/terminal/demoTokenTables.ts.
import {
  demoTokenChart,
  demoTokenTradeCount,
} from "@/lib/terminal/demoTokenTables";
import { useDemoMode } from "@/components/beta/DemoModeContext";

/** UI timeframe tab → the API's `range` window. */
export const TV2_RANGE_PARAM: Record<string, string> = {
  "1D": "24h",
  "5D": "5d",
  "1M": "30d",
  "3M": "90d",
  "1Y": "1y",
};

interface ChartPoint {
  t: string;
  priceRaw: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  n: number;
}

interface FetchState {
  pts: ChartPoint[] | null;
  loading: boolean;
  empty: boolean;
  error: string | null;
  tradeCount: number;
}

export interface Tv2SeriesState {
  series: Series | null;
  loading: boolean;
  /** True when the token has no trades in this window — render an honest
   *  "no trades yet" state instead of a chart. */
  empty: boolean;
  error: string | null;
  tradeCount: number;
}

export function useTv2Series(
  mint: string,
  range: string,
  /** marketCapUsd / priceUsd from the launch row — the indexer's own ratio, used
   *  to express the chart in market cap. Null when the oracle has no USD price. */
  mcapScale: number | null,
  /** REAL callouts for this mint (GET /api/callouts/by-mint). Each is placed on
   *  the candle covering its actual call time — no procedural scattering. */
  callouts: Tv2CalloutRow[] = []
): Tv2SeriesState {
  const demo = useDemoMode();
  const [state, setState] = useState<FetchState>({
    pts: null,
    loading: true,
    empty: false,
    error: null,
    tradeCount: 0,
  });
  // Guards against a slow earlier range resolving after a newer one.
  const reqIdRef = useRef(0);

  // The FETCH depends only on (mint, range), plus the demo switch, which is
  // pinned for the page and so never triggers one. Callouts are layered on
  // afterwards in a memo — previously `callouts` sat in these deps, so the
  // whole chart was re-fetched from the network the moment the callouts
  // request resolved.
  useEffect(() => {
    const param = TV2_RANGE_PARAM[range] ?? "24h";
    const id = ++reqIdRef.current;
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null }));

    fetch(
      `/api/launchpad/${encodeURIComponent(mint)}/chart?range=${param}&points=200`,
      { cache: "no-store" }
    )
      .then(async (r) => {
        if (!r.ok) throw new Error(`chart ${r.status}`);
        return (await r.json()) as {
          points: ChartPoint[];
          summary?: { tradeCount?: number };
        };
      })
      .then((json) => {
        if (cancelled || id !== reqIdRef.current) return;
        const real = json.points ?? [];
        // A 200 with zero points is what every fixture mint gets back (the
        // indexer has no trades for it). The demo switch substitutes a series
        // that CLOSES on the token's own price; [] with it off → honest empty
        // state.
        const standIn =
          real.length === 0 ? demoTokenChart(mint, demo, param) : [];
        const pts = real.length ? real : standIn;
        setState({
          pts: pts.length ? pts : null,
          loading: false,
          empty: pts.length === 0,
          error: null,
          tradeCount:
            json.summary?.tradeCount ??
            (standIn.length ? demoTokenTradeCount(mint, demo) : 0),
        });
      })
      .catch((e: unknown) => {
        if (cancelled || id !== reqIdRef.current) return;
        // No procedural fallback with the viewer's demo switch off: a chart
        // we invented is worse than no chart. With it on, the same fixture
        // series stands in.
        const standIn = demoTokenChart(mint, demo, param);
        if (standIn.length) {
          setState({
            pts: standIn,
            loading: false,
            empty: false,
            error: null,
            tradeCount: demoTokenTradeCount(mint, demo),
          });
          return;
        }
        setState({
          pts: null,
          loading: false,
          empty: false,
          error: e instanceof Error ? e.message : "Failed to load chart",
          tradeCount: 0,
        });
      });

    return () => {
      cancelled = true;
    };
  }, [mint, range, demo]);

  const series = useMemo(
    () => (state.pts ? buildSeries(state.pts, mcapScale, callouts) : null),
    [state.pts, mcapScale, callouts]
  );

  return {
    series,
    loading: state.loading,
    empty: state.empty,
    error: state.error,
    tradeCount: state.tradeCount,
  };
}

function buildSeries(
  pts: ChartPoint[],
  mcapScale: number | null,
  callouts: Tv2CalloutRow[]
): Series {
  // Rescale raw price → market cap using the launch's own ratio, anchored on the
  // latest bucket so the chart's right edge lines up with the header readout.
  const lastRaw = pts[pts.length - 1]!.c;
  const k = mcapScale != null && lastRaw > 0 ? mcapScale / lastRaw : 1;

  const maxVol = pts.reduce((m, p) => Math.max(m, p.v), 0);
  const candles: Candle[] = pts.map((p) => ({
    open: p.o * k,
    close: p.c * k,
    high: p.h * k,
    low: p.l * k,
    up: p.c >= p.o,
    // Normalized 0..1 for the histogram. Tradeless buckets are genuinely 0.
    vol: maxVol > 0 ? p.v / maxVol : 0,
  }));
  const times = pts.map((p) => Math.floor(new Date(p.t).getTime() / 1000));

  // Place each REAL callout on the candle covering the moment it was made.
  // Calls that predate the visible window are dropped rather than clamped onto
  // the first candle, which would misrepresent when they happened.
  const first = times[0]!;
  const last = times[times.length - 1]!;
  const span = Math.max(1, last - first);
  const seen: Record<number, number> = {};
  const placed = callouts
    .map((c) => {
      const t = Math.floor(new Date(c.calledAtIso).getTime() / 1000);
      if (!Number.isFinite(t) || t < first || t > last) return null;
      const at = (t - first) / span;
      const i = Math.round(at * (candles.length - 1));
      const stack = seen[i] ?? 0;
      seen[i] = stack + 1;
      return {
        i,
        stack,
        co: {
          id: c.key,
          name: c.name,
          handle: c.handle,
          // Empty string would make <img src=""> re-request the page; readers
          // branch on falsy and render an initial instead.
          avatarUrl: c.avatarUrl ?? "",
          at,
          // No position store exists — see /api/callouts/by-mint. `positionKnown:
          // false` tells the hover card to stay silent instead of asserting the
          // caller has exited.
          hasPosition: false,
          positionKnown: false,
          positionUsd: 0,
          pnlUsd: 0,
          pnlPct: 0,
          diamonds: c.diamonds,
          // Carry the REAL call time + recorded cap so the hover/popover show
          // measured values rather than deriving them from chart position.
          calledAtIso: c.calledAtIso,
          calledAtMcUsd: c.calledAtMcUsd,
        },
      };
    })
    .filter((x): x is NonNullable<typeof x> => !!x);

  return tv2SeriesFrom(candles, placed, times, true);
}
