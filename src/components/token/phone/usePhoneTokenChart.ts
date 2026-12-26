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
// of the board, and every stock) has no trades here. Its candles come from the board's own
// market-data vendor by way of GET /api/market-tokens/chart (founder
// 2026-12-23: "Wire a feed"; lib/marketTokens/priceHistory.ts has the case).
// Dollar prices, hung from the market cap the same way. That route also
// sends a run-up of candles BEFORE the window, so a long indicator is real by
// the time the window starts: `history` is everything, `points` the window.
//
// WHAT STILL HAS NO CHART. An EVM launch of Sigma's own, a token the board
// does not list, and anything at all when the vendor cannot be read.
// The chart then says so; it never draws a made-up line.
//
// SAMPLE CANDLES, ONLY UNDER THE VIEWER'S DEMO SWITCH. With Demo content on
// and no real candles, the fixture library's candles for that token stand in
// (lib/terminal/demoTokenTables, or the dock's own sample series for a token
// that library has never heard of), spread over the window the reader picked.
// `sample` says so. With the switch off those libraries return nothing.
//
// CANDLE SIZES (founder, 2026-12-26: the chart's candle button). The page asks
// for each window in the size its reader picked, or in the window's own
// (marketTokens/candleSizes), and both routes answer which size they drew
// (`candle`). A caller that does not say (`sizes` left out: a holder's public
// card) is answered as before there were sizes.
//
// LIVE (founder, 2026-12-23: "It should be moving up and down in real time").
// While the page is in view LIVE re-reads its source every few seconds; the
// other ranges read once. Two things make a new read MOVE the line:
//   • the factor that brings a source's candles to the page's dollars is
//     worked out ONCE for a token (from the figure the page was opened with)
//     and held. Before, every read was pinned back to that figure, so the
//     line's end could never move;
//   • the page takes today's value from here (`today`), so the price over the
//     chart moves with it. It is the freshest reading of any window, and
//     every window's line ends on it (phoneTokenMath.freshest).
// A new re-read is not sent while the last is still out: on a slow phone each
// would otherwise be thrown away by the next. A launch with no trade in LIVE's
// window has a price all the same, its last one: the line is drawn level at it.
//
// A READ THAT FAILS (the vendor throttling us, no signal) changes nothing on
// screen once this token's real candles are up: they stay, under their own
// window's name, and the window is asked for again. It never brings in the
// sample, which stands in only for a token with no candles to read.
// A real token moves as fast as its own feed: a Sigma launch with each trade
// the indexer writes, an outside token as its vendor's minute candle is
// re-read (that route keeps one answer fifteen seconds).
// A SAMPLE chart on LIVE (the demo switch only) has no feed, so it ticks by
// itself once a second (phoneTokenMath.liveTick): a small step either way
// about the figure on the page, made to the candle that is forming, as a
// feed's own newest candle moves. It is never mixed into a real series.

import { useEffect, useRef, useState } from "react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import {
  CANDLE_MS,
  candleCount,
  candleStart,
  chartSpan,
  drawnSize,
  isCandleSize,
  isSeconds,
  ownSize,
  type CandleSize,
} from "@/lib/marketTokens/candleSizes";
import { historyWindow } from "@/lib/marketTokens/priceHistory";
import { TRADES_TTL_S } from "@/lib/marketTokens/tokenFeed";
import { demoTokenChart } from "@/lib/terminal/demoTokenTables";
import {
  RANGES,
  freshest,
  liveTick,
  sampleCandles,
  scaleBy,
  scalePoints,
  withEnd,
  type ChartPoint,
  type RangeKey,
  type TodayValue,
} from "./phoneTokenMath";

/** How often LIVE re-reads a real source. */
const LIVE_EVERY_MS = 5_000;
/** LIVE's own clock: a sample chart ticks on each beat of it. */
const LIVE_BEAT_MS = 1_000;

/** A window that could not be read is asked for again this often, this many
 *  times. (LIVE asks again on its own beat.) */
const RETRY_MS = 4_000;
const RETRIES = 5;

/** How old an answer may be. An outside token's route keeps one for every
 *  viewer (historyWindow has how long, by window and size; seconds can be cut
 *  from its list of trades, kept as long as that is); a Sigma launch's is read
 *  off its trades as it is asked for. */
const keptMs = (range: RangeKey, marketChain: string | null, size: CandleSize | null): number =>
  marketChain ? Math.max(historyWindow(range, null, size).ttlS, size && isSeconds(size) ? TRADES_TTL_S : 0) * 1_000 : 0;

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
  /** And the size of candle they are. Null before the first read, and for a
   *  caller that asked for none. */
  candle: CandleSize | null;
  /** The token's value now: the freshest reading of any window. Null until
   *  one could be read. */
  today: TodayValue | null;
}

interface RawPoint {
  t: string | number;
  o: number;
  h: number;
  l: number;
  c: number;
  v?: number;
}

const NOTHING: PhoneTokenChart = { points: null, history: null, loading: true, sample: false, range: null, candle: null, today: null };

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
  marketChain: string | null,
  /** The token's dollar price as the page opened, beside `lastValue`. An
   *  outside token's candles ARE dollar prices, so the two together give the
   *  factor exactly (market cap for each dollar of price) and the line's end
   *  is the feed's own latest price. A Sigma launch's candles are in the
   *  indexer's own unit, and are hung from `lastValue` by their last close. */
  lastPrice: number | null = null,
  /** The candle size picked for this window (null: its own), and when the
   *  token was made. */
  sizes?: { picked: CandleSize | null; bornAt: number | null }
): PhoneTokenChart {
  const sized = sizes !== undefined;
  const picked = sizes?.picked ?? null;
  const bornAt = sizes?.bornAt ?? null;
  const demo = useDemoMode();
  const [state, setState] = useState<PhoneTokenChart>(NOTHING);
  const seq = useRef(0);
  // The factor that brings this token's source to the page's dollars, held
  // from the first read that could work it out (see LIVE, above).
  const anchor = useRef<{ key: string; k: number } | null>(null);
  // Today's value, and the token it is of.
  const today = useRef<{ token: string; value: TodayValue | null }>({ token: "", value: null });

  useEffect(() => {
    const spec = RANGES.find((r) => r.key === range) ?? RANGES[1];
    let stopped = false;
    let timer: number | null = null;
    let retry: number | null = null;
    let tries = 0;
    let reading = false;
    const token = `${mint}|${marketChain ?? ""}`;
    const anchorKey = `${token}|${lastValue ?? ""}|${lastPrice ?? ""}`;
    if (today.current.token !== token) today.current = { token, value: null };
    /** Count a reading, and hand back today's value as it then stands. */
    const know = (next: TodayValue): TodayValue | null => {
      today.current = { token, value: freshest(today.current.value, next) };
      return today.current.value;
    };
    // A sample chart on LIVE: the series as it has ticked so far, the figure
    // it ticks about (null: not a sample), and how far apart its candles are.
    let ticking: ChartPoint[] = [];
    let sampleBase: number | null = null;
    let sampleSize: CandleSize = ownSize(range, null, marketChain === null);

    const read = async (first: boolean) => {
      const id = ++seq.current;
      reading = true;
      if (first) setState((s) => ({ ...s, loading: true }));
      let raw: RawPoint[] = [];
      let shown: number | null = null;
      let candle: CandleSize | null = null;
      let answered = false;
      // Throttled, broken or out of reach: worth asking again. A refusal
      // (signed out, a token the route does not take) is not.
      let failed = true;
      const asked = Date.now();
      try {
        const url = marketChain
          ? `/api/market-tokens/chart?${new URLSearchParams({ chain: marketChain, address: mint, range: spec.key, ...(picked ? { candle: picked } : {}) }).toString()}`
          : `/api/launchpad/${encodeURIComponent(mint)}/chart?${sized ? `window=${spec.key}&candle=${picked ?? "auto"}` : `range=${spec.param}&points=120`}`;
        const res = await fetch(url, { cache: "no-store" });
        failed = res.status >= 500 || res.status === 429;
        if (res.ok) {
          const json = (await res.json()) as { points?: RawPoint[]; shown?: number; candle?: unknown };
          raw = json.points ?? [];
          shown = typeof json.shown === "number" && json.shown > 0 ? json.shown : null;
          candle = sized && isCandleSize(json.candle) ? json.candle : null;
          answered = true;
        }
      } catch {
        // No candles; the sample or the empty state below.
        failed = true;
      }
      reading = false;
      if (stopped || id !== seq.current) return;
      if (!answered) {
        // LIVE's re-read: its next beat asks again.
        if (!first) return;
        if (failed) {
          if (range !== "live" && tries < RETRIES) {
            tries += 1;
            retry = window.setTimeout(() => void read(true), RETRY_MS);
          }
          if (today.current.value && !today.current.value.sample) return;
        }
      }
      if (raw.length > 0) {
        // What one of the source's units is in the page's dollars: for an
        // outside token, the figures the page opened with say it exactly;
        // for a Sigma launch, the first read's last close is hung from them.
        const unit = marketChain && lastPrice != null && lastPrice > 0 ? lastPrice : raw[raw.length - 1].c;
        if (anchor.current?.key !== anchorKey && unit > 0 && lastValue != null && lastValue > 0) {
          anchor.current = { key: anchorKey, k: lastValue / unit };
        }
        const scaled = anchor.current?.key === anchorKey ? scaleBy(raw, anchor.current.k) : null;
        const value = scaled
          ? know({ value: scaled[scaled.length - 1].c, asOf: asked - keptMs(spec.key, marketChain, candle), sample: false })
          : today.current.value;
        const history = scaled && value && !value.sample ? withEnd(scaled, value.value) : scaled;
        sampleBase = null;
        setState({
          history,
          points: history && shown != null ? history.slice(-shown) : history,
          loading: false,
          sample: false,
          range: spec.key,
          candle,
          today: value,
        });
        return;
      }
      const known = today.current.value;
      if (answered && spec.key === "live" && known && !known.sample) {
        // Nothing traded in LIVE's window. The price is what it was: one
        // point at the window's start, which the chart carries to this moment.
        const level: ChartPoint = { t: Date.now() - spec.ms, o: known.value, h: known.value, l: known.value, c: known.value, v: 0 };
        sampleBase = null;
        setState({ points: [level], history: [level], loading: false, sample: false, range: spec.key, candle, today: known });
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
      const part = scaled && scaled.length ? scaled.slice(-Math.max(SAMPLE_MIN, Math.round(scaled.length * SAMPLE_SHARE[spec.key]))) : [];
      // In candles of the size picked, as many as the window holds; ALL of a
      // token younger than that starts where the token did.
      const age = bornAt !== null ? Date.now() - bornAt : null;
      sampleSize = drawnSize(spec.key, picked, age, marketChain === null);
      const step = CANDLE_MS[sampleSize];
      const holds = candleCount(spec.key, sampleSize, age) ?? 1;
      const count = spec.key === "all" && age !== null ? Math.max(2, Math.min(holds, Math.ceil(age / step))) : holds;
      const shape = sampleCandles(part, count, step, candleStart(Date.now(), sampleSize), mint);
      sampleBase = shape.length > 0 ? shape[shape.length - 1].c : null;
      // The shape ends on the figure the page opened with, which is no newer
      // than the page (`asOf` 0): where LIVE has ticked since, it ends there.
      const value = sampleBase != null ? know({ value: sampleBase, asOf: 0, sample: true }) : today.current.value;
      const points = value?.sample ? withEnd(shape, value.value) : shape;
      ticking = points;
      setState({ points, history: points, loading: false, sample: points.length > 0, range: spec.key, candle: sampleSize, today: value });
    };

    void read(true);
    if (range === "live") {
      let beat = 0;
      timer = window.setInterval(() => {
        if (document.visibilityState !== "visible") return;
        beat += 1;
        if (sampleBase != null && ticking.length > 0) {
          // The sample's own tick. It moves the candle that is forming, as
          // a real feed's newest candle moves, and starts the next one when
          // that candle's time is up (the candles that have left the window
          // are dropped then).
          const now = Date.now();
          const forming = ticking[ticking.length - 1];
          const next = liveTick(forming.c, sampleBase, Math.random());
          ticking =
            now - forming.t >= CANDLE_MS[sampleSize]
              ? [
                  ...ticking.filter((p) => p.t >= now - chartSpan("live", sampleSize, 0, null)),
                  { t: candleStart(now, sampleSize), o: forming.c, h: Math.max(forming.c, next), l: Math.min(forming.c, next), c: next, v: 0 },
                ]
              : [...ticking.slice(0, -1), { ...forming, h: Math.max(forming.h, next), l: Math.min(forming.l, next), c: next }];
          const value = know({ value: next, asOf: now, sample: true });
          setState({ points: ticking, history: ticking, loading: false, sample: true, range: spec.key, candle: sampleSize, today: value });
        } else if (!reading && beat % Math.round(LIVE_EVERY_MS / LIVE_BEAT_MS) === 0) {
          void read(false);
        }
      }, LIVE_BEAT_MS);
    }
    return () => {
      stopped = true;
      if (timer != null) window.clearInterval(timer);
      if (retry != null) window.clearTimeout(retry);
    };
  }, [mint, range, lastValue, lastPrice, demo, marketChain, sized, picked, bornAt]);

  return state;
}
