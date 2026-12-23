"use client";

// The phone token page's chart series for one range button.
//
// A SIGMA LAUNCH reads the source every Sigma chart reads: GET
// /api/launchpad/[mint]/chart, bucketed candles of the token's own indexed
// trades. Its unit is an internal fixed-point price, so the series is hung
// from the launch row's dollars (`lastValue`: today's market cap) exactly as
// the trade view does (tradeViewV2/useTv2Series.ts).
//
// AN OUTSIDE TOKEN (one that did not launch on Sigma: cbBTC, WETH, SOL, most
// of the board) has no trades here. Its candles come from the board's own
// market-data vendor by way of GET /api/market-tokens/chart (founder
// 2026-12-23: "Wire a feed"; lib/marketTokens/priceHistory.ts has the case).
// Dollar prices, hung from the market cap the same way. That route also
// sends a run-up of candles BEFORE the window, so a long indicator is real by
// the time the window starts: `history` is everything, `points` the window.
//
// WHAT STILL HAS NO CHART. A stock, an EVM launch of Sigma's own, a token the
// board does not list, and anything at all when the vendor cannot be read.
// The chart then says so; it never draws a made-up line.
//
// SAMPLE CANDLES, ONLY UNDER THE VIEWER'S DEMO SWITCH. With Demo content on
// and no real candles, the fixture library's candles for that token stand in
// (lib/terminal/demoTokenTables, or the dock's own sample series for a token
// that library has never heard of), spread over the window the reader picked.
// `sample` says so. With the switch off those libraries return nothing.
//
// LIVE re-reads every few seconds while the page is in view; the other
// ranges read once.

import { useEffect, useRef, useState } from "react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { demoTokenChart } from "@/lib/terminal/demoTokenTables";
import { RANGES, respread, scalePoints, type ChartPoint, type RangeKey } from "./phoneTokenMath";

const LIVE_EVERY_MS = 10_000;

export interface PhoneTokenChart {
  /** The window's candles, oldest first. Empty: nothing traded in it. Null:
   *  not read yet, or there is no dollar figure to hang them from. */
  points: ChartPoint[] | null;
  /** The window's candles with whatever run-up came before them (the same
   *  array as `points` when the source sends none). Indicators read this. */
  history: ChartPoint[] | null;
  loading: boolean;
  /** The candles are the demo library's, not this token's trades. */
  sample: boolean;
  /** The range these candles were read for. While another range is being
   *  read the candles on screen are still the last one's, and so is anything
   *  worked out from them (the move beside the price, and the window it is
   *  named for). Null before the first read. */
  range: RangeKey | null;
}

interface RawPoint {
  t: string | number;
  o: number;
  h: number;
  l: number;
  c: number;
  v?: number;
}

const NOTHING: PhoneTokenChart = { points: null, history: null, loading: true, sample: false, range: null };

/** How much of the sample shape each window shows: its latest part. The
 *  fixture library has one shape for a token, and drawn whole in every
 *  window it gave every window the same move (founder, 2026-12-23: "the
 *  percentage of up or down under the token's price ... changes with those
 *  time frames"). A shorter window is a closer look at the end of the same
 *  shape, as it is on a real chart. */
const SAMPLE_SHARE: Record<RangeKey, number> = { live: 0.16, "1h": 0.32, "4h": 0.58, all: 1 };
/** The fewest sample candles a window draws. */
const SAMPLE_MIN = 12;

export function usePhoneTokenChart(
  mint: string,
  range: RangeKey,
  lastValue: number | null,
  /** Set for a token that did not launch on Sigma: the board's name for its
   *  chain ("solana", "base", "bsc", …). Null for a Sigma launch. */
  marketChain: string | null
): PhoneTokenChart {
  const demo = useDemoMode();
  const [state, setState] = useState<PhoneTokenChart>(NOTHING);
  const seq = useRef(0);

  useEffect(() => {
    const spec = RANGES.find((r) => r.key === range) ?? RANGES[1];
    let stopped = false;
    let timer: number | null = null;

    const read = async (first: boolean) => {
      const id = ++seq.current;
      if (first) setState((s) => ({ ...s, loading: true }));
      let raw: RawPoint[] = [];
      let shown: number | null = null;
      try {
        const url = marketChain
          ? `/api/market-tokens/chart?${new URLSearchParams({ chain: marketChain, address: mint, range: spec.key }).toString()}`
          : `/api/launchpad/${encodeURIComponent(mint)}/chart?range=${spec.param}&points=120`;
        const res = await fetch(url, { cache: "no-store" });
        if (res.ok) {
          const json = (await res.json()) as { points?: RawPoint[]; shown?: number };
          raw = json.points ?? [];
          shown = typeof json.shown === "number" && json.shown > 0 ? json.shown : null;
        }
      } catch {
        // No candles; the sample or the empty state below.
      }
      if (stopped || id !== seq.current) return;
      if (raw.length > 0) {
        const history = scalePoints(raw, lastValue);
        setState({
          history,
          points: history && shown != null ? history.slice(-shown) : history,
          loading: false,
          sample: false,
          range: spec.key,
        });
        return;
      }
      // The fixture library keys its candles by a day or more; any range
      // takes the day's shape.
      let standIn: RawPoint[] = demoTokenChart(mint, demo, "24h");
      if (standIn.length === 0 && demo) {
        // A token the fixture library has never heard of (an outside pair, a
        // stock): the dock's own sample series for it, the one its chart
        // draws under the same switch (DockTokenChartCard).
        try {
          const mod = await import("@/components/launchpad/tradeViewV2/TradeViewV2");
          const series = mod.tv2DemoSeries(mint, demo)["1D"];
          standIn = (series?.candles ?? []).map((c, i) => ({ t: i, o: c.open, h: c.high, l: c.low, c: c.close, v: c.vol }));
        } catch {
          // No sample either: the empty state.
        }
        if (stopped || id !== seq.current) return;
      }
      const scaled = standIn.length ? scalePoints(standIn, lastValue) : null;
      // The window's part of the shape: its end, which is today's value.
      const part = scaled && scaled.length ? scaled.slice(-Math.max(SAMPLE_MIN, Math.round(scaled.length * SAMPLE_SHARE[spec.key]))) : null;
      const points = part && part.length ? respread(part, spec.ms, Date.now()) : [];
      setState({ points, history: points, loading: false, sample: points.length > 0, range: spec.key });
    };

    void read(true);
    if (range === "live") {
      timer = window.setInterval(() => {
        if (document.visibilityState === "visible") void read(false);
      }, LIVE_EVERY_MS);
    }
    return () => {
      stopped = true;
      if (timer != null) window.clearInterval(timer);
    };
  }, [mint, range, lastValue, demo, marketChain]);

  return state;
}
