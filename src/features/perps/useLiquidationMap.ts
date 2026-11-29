"use client";
// Feeds the pre-trade card its liquidation ESTIMATE and positioning read for
// one perp market. Read-only: it fetches the market's margin tiers and its
// own fixed set of hourly candles from the public info endpoint and runs the pure model — it must never sign, place an
// order, or fill a missing input with a guess (missing = "unavailable").
import { useEffect, useMemo, useState } from "react";
import type { Bar } from "@/features/max-ai/types";
import type { LiquidationMap, PositioningSkew } from "@/features/max-ai/core/analysisTypes";
import {
  buildLiquidationMap,
  readPositioning,
  type MarginTier,
} from "@/features/max-ai/core/liquidation";
import { fetchCandles, fetchMarginTiersByKey, marginTiersKey, type PerpMarket } from "./hl/client";

// Tiers are venue configuration, not market data: one request per table id
// for the life of the page, shared by every mounted card. A failed request is
// evicted so a retry (or the next mount) asks again instead of caching the
// failure.
const tiersCache = new Map<string, Promise<MarginTier[]>>();
function loadTiers(id: string): Promise<MarginTier[]> {
  let p = tiersCache.get(id);
  if (!p) {
    p = fetchMarginTiersByKey(id);
    p.catch(() => tiersCache.delete(id));
    tiersCache.set(id, p);
  }
  return p;
}

/** The info endpoint does fail transiently (HTTP 500s have been seen). A
 *  bounded retry keeps one blip from leaving the panel on "unavailable" until
 *  the market is switched; bounded, so a table that truly does not exist
 *  settles on "unavailable" instead of polling forever. */
const TIER_RETRIES = 2;
const TIER_RETRY_MS = 4000;

/** Mark and open interest tick several times a second and the map does not
 *  meaningfully change inside these drifts, so the model is only re-run once
 *  a reading has moved this far from the one the current map was built on. */
const MARK_DRIFT = 0.0005; // 0.05%
const OI_DRIFT = 0.001; // 0.1%
const drifted = (now: number, then: number, by: number) => Math.abs(now - then) > Math.abs(then) * by;

/** The readings the current map is built on. These are values the venue
 *  actually sent — never a rounded stand-in — because the panel prints
 *  `map.markPx` and measures every cluster's distance from it. */
interface Snapshot {
  coin: string;
  markPx: number;
  /** Base units, one-sided. */
  openInterest: number;
}

/** THE MODEL'S OWN CANDLES. The estimate weights where volume traded with a
 *  48-hour half-life, so it needs a fixed span that covers several half-lives:
 *  240 one-hour candles, ten days. It must NOT follow the chart's timeframe
 *  pill — on 1-minute candles the same 240 bars are four hours and on weekly
 *  ones four years, and the heavier side flipped with the button. */
const MODEL_INTERVAL = "1h" as const;
const MODEL_BARS = 240;
/** Hourly candles only change on the hour; five minutes keeps the newest
 *  closed one in without polling. */
const MODEL_REFRESH_MS = 5 * 60_000;
const HOUR_S = 3600;

export function useLiquidationMap(
  market: PerpMarket | null,
  opts: {
    /** The REAL market's open interest, USD (mainnet's, read-only). When
     *  given, the estimate is sized on it instead of the market's own: a
     *  market the ticket trades on the test network has test-network open
     *  interest (a few million dollars on BTC, against billions on the real
     *  market), and the Confidence score's liquidation thresholds are
     *  real-market dollars. Prices and candles stay the market's own, so
     *  every level still sits on the chart's price axis. Null or absent: the
     *  market's own open interest. */
    openInterestUsd?: number | null;
    /** True while that open interest has not been read yet: the estimate
     *  waits ("loading") rather than being sized on the market's own for a
     *  moment and then jumping to real-market scale. */
    openInterestPending?: boolean;
  } = {}
): {
  map: LiquidationMap | null;
  positioning: PositioningSkew | null;
  state: "loading" | "ready" | "unavailable";
} {
  const coin = market?.coin ?? null;
  // `bars: null` = the candle request for that coin failed.
  const [candles, setCandles] = useState<{ coin: string; bars: Bar[] | null } | null>(null);
  useEffect(() => {
    if (coin === null) return;
    const ctl = new AbortController();
    const load = () =>
      fetchCandles(coin, MODEL_INTERVAL, MODEL_BARS, ctl.signal)
        .then((bars) => {
          // Closed candles only: the hour still forming would change the
          // weights on every trade.
          const nowS = Date.now() / 1000;
          const closed = bars.filter((b) => b.time + HOUR_S <= nowS);
          if (!ctl.signal.aborted) setCandles({ coin, bars: closed });
        })
        .catch(() => {
          // Keep the last good set on a failed refresh; only a first load
          // that fails is "unavailable".
          if (!ctl.signal.aborted) setCandles((c) => (c && c.coin === coin && c.bars ? c : { coin, bars: null }));
        });
    load();
    const id = setInterval(load, MODEL_REFRESH_MS);
    return () => {
      ctl.abort();
      clearInterval(id);
    };
  }, [coin]);
  // undefined = still loading; null = failed.
  const bars = candles !== null && candles.coin === coin ? candles.bars : undefined;

  // Keyed by network and venue as well as id (marginTiersKey).
  const tableId = market ? marginTiersKey(market) : null;
  // `tiers: null` = the request for that id failed, retries included.
  const [loaded, setLoaded] = useState<{ id: string; tiers: MarginTier[] | null } | null>(null);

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
  const realOi = opts.openInterestUsd != null && Number.isFinite(opts.openInterestUsd) && opts.openInterestUsd > 0 ? opts.openInterestUsd : null;
  const oiPending = opts.openInterestPending === true && realOi === null;
  const oiUsd = realOi ?? market?.openInterest ?? 0;
  const liveOi = market && liveMark > 0 ? oiUsd / liveMark : 0;
  const usable = !oiPending && market !== null && Number.isFinite(liveMark) && liveMark > 0 && Number.isFinite(liveOi);

  // Held in state and replaced during render only when the market changes or a
  // reading drifts past its threshold (React's "adjust state while rendering"
  // pattern — it converges because the replacement equals the live reading).
  // A hysteresis on the real value, rather than snapping to a grid, so what
  // reaches the model is always a real mark and a price sitting on a grid
  // line cannot flip the map back and forth.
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
  const sizedOnReal = realOi !== null;
  const snapMark = snap?.markPx ?? 0;
  const snapOi = snap?.openInterest ?? 0;

  const map = useMemo(() => {
    const built =
      tiers && bars
        ? buildLiquidationMap({ bars, markPx: snapMark, openInterest: snapOi, maxLeverage, marginTiers: tiers })
        : null;
    // Say which candles the estimate stands on, first, so it is clear the
    // chart's timeframe does not change it.
    return built
      ? {
          ...built,
          assumptions: [
            "Built from one-hour candles over the last ten days, whichever chart timeframe is selected.",
            ...(sizedOnReal ? ["Sized on the real market's open interest."] : []),
            ...built.assumptions,
          ],
        }
      : null;
  }, [bars, snapMark, snapOi, maxLeverage, tiers, sizedOnReal]);

  // Only the two readings matter; `market` itself is a new object on every
  // poll, so it is kept out of the dependencies.
  const hasMarket = market !== null;
  const premium = market ? market.premium : null;
  const funding = market ? market.funding : null;
  const positioning = useMemo(
    () => (hasMarket ? readPositioning({ premium, fundingHourly: funding }) : null),
    [hasMarket, premium, funding]
  );

  const state: "loading" | "ready" | "unavailable" =
    !market || tiers === undefined || bars === undefined || oiPending
      ? "loading"
      : tiers === null || bars === null
        ? "unavailable"
        : map
          ? "ready"
          : "unavailable";

  return { map, positioning, state };
}
