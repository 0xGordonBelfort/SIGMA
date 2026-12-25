"use client";
// The phone's chart of a perps market: the token page's four windows (LIVE,
// 1H, 4H, ALL), read from the venue's own candles and ending on its live
// price.
//
// THE REAL MARKET, ALWAYS. The market list and its figures are the real
// market's; the desktop's chart of a coin the test network also lists is the
// TEST network's, whose price can be a quarter away. This page shows one
// market, so its price, its chart and its trades are all the real one's
// ("mainnet", read only). What an account holds and what an order fills at
// are the network's it trades on, and are read there (usePhonePerp).
//
// The chart counts in PRICE, not in market cap as a token's does: a perp's
// levels (entry, liquidation, take profit) are prices, and most markets here
// have no market cap.
//
// LIVE and 1H are the same one-minute candles, so moving between them asks
// for nothing. While another window's candles are on their way the last
// one's stay up under their own name (`shown`), as on a token's page.

import { useCallback, useMemo, useState } from "react";
import { RANGES, withEnd, type ChartPoint, type RangeKey } from "@/components/token/phone/phoneTokenMath";
import type { Bar } from "@/features/max-ai/types";
import type { CandleInterval } from "../hl/client";
import { useCandles } from "../hooks";

/** What each window is drawn from. The candles before the window are the
 *  run-up a long indicator needs. */
const SOURCE: Record<RangeKey, { interval: CandleInterval; count: number }> = {
  live: { interval: "1m", count: 240 },
  "1h": { interval: "1m", count: 240 },
  "4h": { interval: "5m", count: 240 },
  // Everything there is, by the day: the venue has kept candles since 2023.
  all: { interval: "1d", count: 1_000 },
};

/** The most candles ALL is drawn with: past this, days are joined. */
const ALL_MOST = 240;

const toPoint = (b: Bar): ChartPoint => ({ t: b.time * 1_000, o: b.open, h: b.high, l: b.low, c: b.close, v: b.volume });

/** `points` in at most `most` candles, each a run of whole ones. Grouped from
 *  the end, so the candle that is forming is always in the last. */
export function joined(points: readonly ChartPoint[], most: number): ChartPoint[] {
  const size = Math.ceil(points.length / most);
  if (size <= 1) return points.slice();
  const out: ChartPoint[] = [];
  for (let end = points.length; end > 0; end -= size) {
    const run = points.slice(Math.max(0, end - size), end);
    out.push({
      t: run[0].t,
      o: run[0].o,
      h: Math.max(...run.map((p) => p.h)),
      l: Math.min(...run.map((p) => p.l)),
      c: run[run.length - 1].c,
      v: run.reduce((sum, p) => sum + p.v, 0),
    });
  }
  return out.reverse();
}

interface Series {
  coin: string;
  range: RangeKey;
  /** The window's candles. */
  points: ChartPoint[];
  /** Those, with the run-up before them. */
  history: ChartPoint[];
}

export interface PhonePerpChart {
  /** The window picked, and picking another. */
  range: RangeKey;
  setRange: (next: RangeKey) => void;
  /** The window the candles on screen are of: the last one's, while another's
   *  are being read. */
  shown: RangeKey;
  /** Null while there is nothing to draw yet; empty when it could not be read. */
  points: ChartPoint[] | null;
  history: ChartPoint[] | null;
}

export function usePhonePerpChart(coin: string, live: number | null): PhonePerpChart {
  const [range, setPicked] = useState<RangeKey>("1h");
  const [kept, setKept] = useState<Series | null>(null);
  const source = SOURCE[range];
  const { bars, state } = useCandles(coin, source.interval, source.count, "mainnet");

  const all = useMemo(() => {
    const points = bars.filter((b) => b.close > 0).map(toPoint);
    return range === "all" ? joined(points, ALL_MOST) : points;
  }, [bars, range]);

  const fresh = useMemo<Series | null>(() => {
    const last = all[all.length - 1];
    if (!last) return null;
    const history = live != null ? withEnd(all, live) : all;
    const spec = RANGES.find((r) => r.key === range) ?? RANGES[1];
    if (range === "all") return { coin, range, points: history, history };
    // LIVE's window ends now; the others end at the market's last candle.
    const now = Date.now();
    const from = (range === "live" ? now : last.t) - spec.ms;
    const points = history.filter((p) => p.t > from);
    if (points.length > 0) return { coin, range, points, history };
    // Nothing traded in LIVE's window: the price is what it was, and the line
    // is drawn level at it.
    const at = live ?? last.c;
    return { coin, range, points: [{ t: now - spec.ms, o: at, h: at, l: at, c: at, v: 0 }], history };
  }, [all, live, coin, range]);

  const held = kept && kept.coin === coin ? kept : null;
  const series = fresh ?? held;

  const setRange = useCallback(
    (next: RangeKey) => {
      // What is on screen stays up until the next window's candles are in.
      setKept(fresh ?? held);
      setPicked(next);
    },
    [fresh, held]
  );

  const failed = state === "error" || (state === "ready" && all.length === 0);
  return {
    range,
    setRange,
    shown: series?.range ?? range,
    points: series?.points ?? (failed ? [] : null),
    history: series?.history ?? (failed ? [] : null),
  };
}
