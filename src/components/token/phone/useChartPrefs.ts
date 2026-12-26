"use client";

// What a reader has chosen for the phone token chart, kept on the phone.
//
//   sigma:token:chart              one record for every token: line or
//                                  candles, the "Toggle displays" switches,
//                                  which indicators are picked, and the candle
//                                  size picked for each window (candleSizes)
//   sigma:token:drawings:<mint>    the drawings on ONE token's chart
// Both are `sigma:` keys, so they go with the account (clearUserLocalState).
//
// The switches start as the founder's reference sheet shows them
// (2026-12-23): Buys, Sells, Indicators, Drawings and Avg. entry on, Volume
// off; no indicator picked.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { parseDrawings, type Drawing } from "./chartDrawings";
import { INDICATORS, type IndicatorKey } from "./chartIndicators";
import type { ChartShow, TradeMark } from "./TokenChart";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { CHART_WINDOWS, isCandleSize, type CandleSize, type ChartWindow } from "@/lib/marketTokens/candleSizes";
import { demoTokenTrades } from "@/lib/terminal/demoTokenTables";

const PREFS_KEY = "sigma:token:chart";
const drawingsKey = (mint: string) => `sigma:token:drawings:${mint}`;

export const DEFAULT_SHOW: ChartShow = {
  buys: true,
  sells: true,
  volume: false,
  indicators: true,
  drawings: true,
  avgEntry: true,
};

interface Prefs {
  candles: boolean;
  show: ChartShow;
  indicators: IndicatorKey[];
  /** A window with no pick is drawn in its own size. */
  sizes: Partial<Record<ChartWindow, CandleSize>>;
}

const DEFAULTS: Prefs = { candles: false, show: DEFAULT_SHOW, indicators: [], sizes: {} };

function readPrefs(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null") as Partial<Prefs> | null;
    if (!raw || typeof raw !== "object") return DEFAULTS;
    const show = { ...DEFAULT_SHOW };
    for (const key of Object.keys(DEFAULT_SHOW) as (keyof ChartShow)[]) {
      if (typeof raw.show?.[key] === "boolean") show[key] = raw.show[key];
    }
    const known = new Set<string>(INDICATORS.map((i) => i.key));
    const sizes: Prefs["sizes"] = {};
    for (const window of CHART_WINDOWS) {
      const size: unknown = raw.sizes?.[window];
      if (isCandleSize(size)) sizes[window] = size;
    }
    return {
      candles: raw.candles === true,
      show,
      indicators: Array.isArray(raw.indicators)
        ? (raw.indicators.filter((k) => typeof k === "string" && known.has(k)) as IndicatorKey[])
        : [],
      sizes,
    };
  } catch {
    return DEFAULTS;
  }
}

function readDrawings(mint: string): Drawing[] {
  try {
    return parseDrawings(JSON.parse(localStorage.getItem(drawingsKey(mint)) ?? "[]"));
  } catch {
    return [];
  }
}

const save = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Not remembered past this visit; it still applies now.
  }
};

export function useChartPrefs(mint: string) {
  // Read as the page opens: a candle size that came a moment later would ask
  // for the chart twice. (The pages this is for open on a tap, so none of it was
  // drawn on the server first.)
  const [prefs, setPrefs] = useState<Prefs>(readPrefs);
  const [drawings, setDrawings] = useState<Drawing[]>(() => readDrawings(mint));
  useEffect(() => {
    setPrefs(readPrefs());
    setDrawings(readDrawings(mint));
  }, [mint]);

  // Every change starts from what is stored NOW, not from the render that
  // made the handler: two changes from one tap (pick an indicator, and switch
  // the indicators on) must both land.
  const latest = useRef(prefs);
  latest.current = prefs;
  const write = useCallback((change: (p: Prefs) => Prefs) => {
    const next = change(latest.current);
    latest.current = next;
    setPrefs(next);
    save(PREFS_KEY, next);
  }, []);

  const api = useMemo(
    () => ({
      setCandles: (candles: boolean) => write((p) => ({ ...p, candles })),
      pickSize: (window: ChartWindow, size: CandleSize) => write((p) => ({ ...p, sizes: { ...p.sizes, [window]: size } })),
      toggleShow: (key: keyof ChartShow) => write((p) => ({ ...p, show: { ...p.show, [key]: !p.show[key] } })),
      /** Pick or drop an indicator. Picking one also switches the chart's
       *  indicators on: a pick that draws nothing reads as broken. */
      pickIndicator: (key: IndicatorKey) =>
        write((p) =>
          p.indicators.includes(key)
            ? { ...p, indicators: p.indicators.filter((k) => k !== key) }
            : { ...p, indicators: [...p.indicators, key], show: { ...p.show, indicators: true } }
        ),
      /** Drawing something switches the chart's drawings on, for the same
       *  reason. */
      showDrawings: () => write((p) => (p.show.drawings ? p : { ...p, show: { ...p.show, drawings: true } })),
    }),
    [write]
  );

  const addDrawing = useCallback(
    (d: Drawing) =>
      setDrawings((all) => {
        const next = [...all, d];
        save(drawingsKey(mint), next);
        return next;
      }),
    [mint]
  );
  const removeDrawing = useCallback(
    (id: string) =>
      setDrawings((all) => {
        const next = all.filter((d) => d.id !== id);
        save(drawingsKey(mint), next);
        return next;
      }),
    [mint]
  );

  /** A drawing dragged to a new place keeps its id and its kind. */
  const moveDrawing = useCallback(
    (id: string, pts: Drawing["pts"]) =>
      setDrawings((all) => {
        const next = all.map((d) => (d.id === id ? { ...d, pts } : d));
        save(drawingsKey(mint), next);
        return next;
      }),
    [mint]
  );

  return { ...prefs, ...api, drawings, addDrawing, removeDrawing, moveDrawing };
}

/** The moments of a token's recent trades, for the chart's buy and sell
 *  marks. A Sigma launch's own indexed tape (the Activity tab's source). A
 *  token with no tape here has no marks. With the viewer's Demo switch on and
 *  no real tape, the demo library's tape stands in, as it does on that tab. */
export function useTradeMarks(mint: string, on: boolean): TradeMark[] {
  const demo = useDemoMode();
  const [marks, setMarks] = useState<TradeMark[]>([]);
  useEffect(() => {
    if (!on || !mint) {
      setMarks([]);
      return;
    }
    let live = true;
    void (async () => {
      let rows: { side: string; at: string }[] = [];
      try {
        const res = await fetch(`/api/launchpad/${encodeURIComponent(mint)}/trades?limit=80&window=24h`, { cache: "no-store" });
        if (res.ok) rows = ((await res.json()) as { trades?: { side: string; at: string }[] }).trades ?? [];
      } catch {
        // No tape: no marks.
      }
      if (rows.length === 0) rows = demoTokenTrades(mint, demo, "24h", 60)?.trades ?? [];
      if (!live) return;
      setMarks(
        rows
          .map((r) => ({ t: Date.parse(r.at), side: r.side === "buy" ? ("buy" as const) : ("sell" as const) }))
          .filter((m) => Number.isFinite(m.t))
      );
    })();
    return () => {
      live = false;
    };
  }, [mint, on, demo]);
  return marks;
}
