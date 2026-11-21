"use client";
// Feeds the liquidation heat-map card for one perp market: the selected range
// (24H / 1W / 1M), that range's candles, the market's margin tiers, and the
// pure model run over them. Read-only: public info endpoint on the configured
// (testnet) host through hl/client. It must never sign, place an order, show
// one range's picture under another range's label, or fill a missing input
// with a guess (missing = "unavailable").
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { Bar } from "@/features/max-ai/types";
import { LIQ_RANGES, type LiqRange, type LiquidationHeat } from "@/features/max-ai/core/analysisTypes";
import type { MarginTier } from "@/features/max-ai/core/liquidation";
import { HEAT_CANDLES, buildLiquidationHeat } from "@/features/max-ai/core/liquidationHeat";
import { fetchCandles, fetchMarginTiers, type PerpMarket } from "./hl/client";

// ── The selected range ───────────────────────────────────────────────────────
// A tiny external store over localStorage so the card can be server-rendered:
// the server (and hydration) always see "24h", the stored choice arrives right
// after, and every mounted card follows the same toggle.
const RANGE_KEY = "maxai:liq-heat-range";
const DEFAULT_RANGE: LiqRange = "24h";
const isRange = (v: unknown): v is LiqRange => LIQ_RANGES.some((r) => r.id === v);
const rangeListeners = new Set<() => void>();
// Held in memory as well: storage can be blocked (private mode), and the
// toggle still has to work for the life of the page.
let rangeMemory: LiqRange | null = null;

function readRange(): LiqRange {
  if (rangeMemory !== null) return rangeMemory;
  try {
    const stored = window.localStorage.getItem(RANGE_KEY);
    if (isRange(stored)) return stored;
  } catch {
    // Blocked storage reads as "nothing remembered".
  }
  return DEFAULT_RANGE;
}
function subscribeRange(onChange: () => void): () => void {
  rangeListeners.add(onChange);
  // Another tab changing the range: drop the in-memory copy so storage wins.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== RANGE_KEY) return;
    rangeMemory = null;
    onChange();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    rangeListeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}
function writeRange(r: LiqRange) {
  rangeMemory = r;
  try {
    window.localStorage.setItem(RANGE_KEY, r);
  } catch {
    // Not remembered across reloads; the in-memory value still applies.
  }
  rangeListeners.forEach((fn) => fn());
}
const serverRange = () => DEFAULT_RANGE;

// ── Margin tiers ─────────────────────────────────────────────────────────────
// Same policy as useLiquidationMap (venue configuration: one request per table
// for the life of the page, a failure evicted so a retry asks again). Kept as
// this hook's own cache because that file's is private to it.
const tiersCache = new Map<number, Promise<MarginTier[]>>();
function loadTiers(id: number): Promise<MarginTier[]> {
  let p = tiersCache.get(id);
  if (!p) {
    p = fetchMarginTiers(id);
    p.catch(() => tiersCache.delete(id));
    tiersCache.set(id, p);
  }
  return p;
}
/** The info endpoint fails transiently; bounded so a table that truly does
 *  not exist settles on "unavailable" instead of polling forever. */
const TIER_RETRIES = 2;
const TIER_RETRY_MS = 4000;

// ── Candles ──────────────────────────────────────────────────────────────────
/** Closed candles per coin + range, so toggling back to a range already seen
 *  is instant. Only successful loads are stored. */
const candleCache = new Map<string, { bars: Bar[]; at: number }>();
const keyOf = (coin: string, range: LiqRange) => `${coin}:${range}`;
/** The shortest candle here is 15 minutes; five minutes keeps the newest
 *  closed one in without polling. */
const REFRESH_MS = 5 * 60_000;
/** A FIRST load that fails is asked for again on a short timer, like the
 *  tiers: the info endpoint fails transiently, and without this one dropped
 *  request left the range "unavailable" until the five-minute refresh.
 *  Bounded, so a coin with no candles settles instead of polling. */
const CANDLE_RETRIES = 2;
const CANDLE_RETRY_MS = 4000;

/** Mark and open interest tick several times a second and the grid does not
 *  meaningfully change inside these drifts, so the model is only re-run once
 *  a reading has moved this far from the one the current grid was built on. */
const MARK_DRIFT = 0.0005; // 0.05%
const OI_DRIFT = 0.001; // 0.1%
const drifted = (now: number, then: number, by: number) => Math.abs(now - then) > Math.abs(then) * by;

/** The readings the current grid is built on — values the venue actually
 *  sent, never a rounded stand-in, because the card prints the mark. */
interface Snapshot {
  coin: string;
  markPx: number;
  /** Base units, one-sided. */
  openInterest: number;
}

export function useLiquidationHeat(market: PerpMarket | null): {
  heat: LiquidationHeat | null;
  range: LiqRange;
  onRange: (r: LiqRange) => void;
  state: "loading" | "ready" | "unavailable";
} {
  const range = useSyncExternalStore(subscribeRange, readRange, serverRange);
  const onRange = useCallback((r: LiqRange) => {
    if (isRange(r)) writeRange(r);
  }, []);

  const coin = market?.coin ?? null;
  const key = coin === null ? null : keyOf(coin, range);

  // `bars: null` = the first request for that coin + range failed.
  const [fetched, setFetched] = useState<{ key: string; bars: Bar[] | null } | null>(null);
  useEffect(() => {
    if (coin === null) return;
    const k = keyOf(coin, range);
    const spec = HEAT_CANDLES[range];
    const ctl = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = (retriesLeft = 0) =>
      fetchCandles(coin, spec.interval, spec.count, ctl.signal)
        .then((bars) => {
          if (ctl.signal.aborted) return;
          // Closed candles only: the one still forming would move the weights
          // (and the newest column) on every trade.
          const nowS = Date.now() / 1000;
          const step = spec.seconds / spec.count;
          const closed = bars.filter((b) => b.time + step <= nowS);
          candleCache.set(k, { bars: closed, at: Date.now() });
          setFetched({ key: k, bars: closed });
        })
        .catch(() => {
          if (ctl.signal.aborted) return;
          // A failed refresh keeps the last good set; only a range that has
          // never loaded is "unavailable" — and only once its retries are
          // spent (until then the range still reads as loading).
          const kept = candleCache.get(k);
          if (kept) setFetched({ key: k, bars: kept.bars });
          else if (retriesLeft > 0) {
            clearTimeout(retry);
            retry = setTimeout(() => load(retriesLeft - 1), CANDLE_RETRY_MS);
          } else setFetched({ key: k, bars: null });
        });
    // A range seen moments ago is not asked for again on every toggle.
    const cached = candleCache.get(k);
    if (!cached || Date.now() - cached.at >= REFRESH_MS) load(CANDLE_RETRIES);
    const id = setInterval(() => load(), REFRESH_MS);
    return () => {
      ctl.abort();
      clearInterval(id);
      clearTimeout(retry);
    };
  }, [coin, range]);

  // Strictly this coin + range: state from another range is never shown under
  // this one. The cache is only ever filled by the effect above, so it is
  // empty on the server and at hydration. undefined = loading; null = failed.
  const bars: Bar[] | null | undefined =
    key === null ? undefined : fetched !== null && fetched.key === key ? fetched.bars : candleCache.get(key)?.bars;

  const tableId = market?.marginTableId ?? null;
  // `tiers: null` = the request for that id failed, retries included.
  const [loaded, setLoaded] = useState<{ id: number; tiers: MarginTier[] | null } | null>(null);
  useEffect(() => {
    if (tableId === null) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = (retriesLeft: number) => {
      loadTiers(tableId)
        .then((tiers) => {
          if (live) setLoaded({ id: tableId, tiers });
        })
        .catch(() => {
          if (!live) return;
          if (retriesLeft > 0) timer = setTimeout(() => attempt(retriesLeft - 1), TIER_RETRY_MS);
          else setLoaded({ id: tableId, tiers: null });
        });
    };
    attempt(TIER_RETRIES);
    return () => {
      live = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [tableId]);
  // Keyed by id so a market switch never pairs one market's price with the
  // previous market's tiers. undefined = still loading (or retrying).
  const tiers = loaded !== null && loaded.id === tableId ? loaded.tiers : undefined;

  // PerpMarket.openInterest is USD (contracts × mark); the model takes base units.
  const liveMark = market?.markPx ?? 0;
  const liveOi = market && liveMark > 0 ? market.openInterest / liveMark : 0;
  const usable = market !== null && Number.isFinite(liveMark) && liveMark > 0 && Number.isFinite(liveOi);

  // Hysteresis on the real readings (React's "adjust state while rendering"
  // pattern — it converges because the replacement equals the live reading),
  // so a tick does not rebuild a 48 × 36 grid and repaint the canvas.
  const [held, setHeld] = useState<Snapshot | null>(null);
  let snap = held;
  if (!usable || coin === null) {
    if (held !== null) {
      snap = null;
      setHeld(null);
    }
  } else if (
    held === null ||
    held.coin !== coin ||
    drifted(liveMark, held.markPx, MARK_DRIFT) ||
    drifted(liveOi, held.openInterest, OI_DRIFT)
  ) {
    snap = { coin, markPx: liveMark, openInterest: liveOi };
    setHeld(snap);
  }

  const maxLeverage = market?.maxLeverage ?? 0;
  const snapMark = snap?.markPx ?? 0;
  const snapOi = snap?.openInterest ?? 0;

  const heat = useMemo(
    () =>
      tiers && bars
        ? buildLiquidationHeat({ bars, range, markPx: snapMark, openInterest: snapOi, maxLeverage, marginTiers: tiers })
        : null,
    [bars, range, snapMark, snapOi, maxLeverage, tiers]
  );

  const state: "loading" | "ready" | "unavailable" =
    !market || tiers === undefined || bars === undefined
      ? "loading"
      : tiers === null || bars === null
        ? "unavailable"
        : heat
          ? "ready"
          : "unavailable";

  return { heat, range, onRange, state };
}
