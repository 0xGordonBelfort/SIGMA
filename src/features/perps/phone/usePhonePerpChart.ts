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
// Each window is drawn in the candle size its reader picked, or in its own
// (marketTokens/candleSizes): the venue's candles of that size, or joined from
// the next one down. It has none under a minute, so a pick of seconds made on a
// token's chart is not one here. ALL's own is a day for a market no more than a
// year old, and a week for an older one.
//
// Two windows drawn from the same candles of the venue ask for them once. While
// another's are on their way the last ones stay up under their own name
// (`shown`), as on a token's page.

import { useEffect, useMemo, useRef, useState } from "react";
import { withEnd, type ChartPoint, type RangeKey } from "@/components/token/phone/phoneTokenMath";
import type { Bar } from "@/features/max-ai/types";
import {
  CANDLE_MS,
  candleCount,
  chartSpan,
  drawnSize,
  isSeconds,
  joinCandles,
  moveName,
  type CandleSize,
  type ChartWindow,
} from "@/lib/marketTokens/candleSizes";
import type { CandleInterval } from "../hl/client";
import { useCandles } from "../hooks";

/** The venue's candle each size is read from. Those that are not its own are
 *  joined from it. */
const FROM: Partial<Record<CandleSize, CandleInterval>> = {
  "1m": "1m",
  "5m": "5m",
  "15m": "15m",
  "30m": "15m",
  "1h": "1h",
  "4h": "4h",
  "12h": "4h",
  "1d": "1d",
  "1w": "1d",
};
/** How many of each are asked for: the longest window drawn from it, and the
 *  run-up a long indicator needs. One number for each, so that going from one
 *  window to another asks for nothing it already has. */
const ASK: Partial<Record<CandleInterval, number>> = { "1m": 440, "5m": 260, "15m": 440, "1h": 440, "4h": 1_000, "1d": 1_000 };

const YEAR_OF_DAYS = 365;

const toPoint = (b: Bar): ChartPoint => ({ t: b.time * 1_000, o: b.open, h: b.high, l: b.low, c: b.close, v: b.volume });

interface Series {
  coin: string;
  range: RangeKey;
  candle: CandleSize;
  /** The window's candles. */
  points: ChartPoint[];
  /** Those, with the run-up before them. */
  history: ChartPoint[];
  /** How long the market has been trading, when the venue sent all of it. */
  ageMs: number | null;
}

export interface PhonePerpChart {
  /** The window picked, and picking another. */
  range: RangeKey;
  setRange: (next: RangeKey) => void;
  /** The window the candles on screen are of, and their size: the last one's,
   *  while another's are being read. */
  shown: RangeKey;
  candle: CandleSize;
  /** What the move from the first of them to the last is named for. */
  named: string;
  /** How wide the window on screen is. */
  spanMs: number;
  /** Null while there is nothing to draw yet; empty when it could not be read. */
  points: ChartPoint[] | null;
  history: ChartPoint[] | null;
}

export function usePhonePerpChart(coin: string, live: number | null, sizes: Partial<Record<ChartWindow, CandleSize>>, first: RangeKey = "1h"): PhonePerpChart {
  const [range, setRange] = useState<RangeKey>(first);
  const picked = sizes[range];
  const size = drawnSize(range, picked && !isSeconds(picked) ? picked : null, null, false);
  const from = FROM[size] ?? "1m";
  const ask = ASK[from] ?? 440;
  const { bars, state } = useCandles(coin, from, ask, "mainnet");

  // What was read, in the size drawn, and that size.
  const all = useMemo(() => {
    const own = bars.filter((b) => b.close > 0).map(toPoint);
    const candle: CandleSize = size === "1d" && !picked && own.length > YEAR_OF_DAYS ? "1w" : size;
    const points = candle === FROM[candle] ? own : joinCandles(own, candle);
    return { candle, points, ageMs: from === "1d" && own.length > 0 && own.length < ask ? Date.now() - own[0].t : null };
  }, [bars, size, picked, from, ask]);

  const fresh = useMemo<Series | null>(() => {
    const { candle, ageMs } = all;
    const last = all.points[all.points.length - 1];
    if (!last) return null;
    const history = live != null ? withEnd(all.points, live) : all.points;
    const reach = (candleCount(range, candle, null) ?? 1) * CANDLE_MS[candle];
    // LIVE's window ends now; the others end at the market's last candle.
    const now = Date.now();
    const since = (range === "live" ? now : last.t) - reach;
    const points = history.filter((p) => p.t > since);
    if (points.length > 0) return { coin, range, candle, points, history, ageMs };
    // Nothing traded in LIVE's window: the price is what it was, and the line
    // is drawn level at it.
    const at = live ?? last.c;
    return { coin, range, candle, points: [{ t: since, o: at, h: at, l: at, c: at, v: 0 }], history, ageMs };
  }, [all, live, coin, range]);

  // What is on screen stays up until the next window's candles are in.
  const kept = useRef<Series | null>(null);
  useEffect(() => {
    if (fresh) kept.current = fresh;
  }, [fresh]);
  const series = fresh ?? (kept.current?.coin === coin ? kept.current : null);

  const failed = state === "error" || (state === "ready" && all.points.length === 0);
  const shown = series?.range ?? range;
  const candle = series?.candle ?? size;
  const drawn = series?.points.length ?? 0;
  return {
    range,
    setRange,
    shown,
    candle,
    named: moveName(shown, candle, drawn, series?.ageMs ?? null),
    spanMs: chartSpan(shown, candle, drawn, null),
    points: series?.points ?? (failed ? [] : null),
    history: series?.history ?? (failed ? [] : null),
  };
}
