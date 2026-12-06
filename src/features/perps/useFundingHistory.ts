"use client";
// The funding view's read (founder, 2026-12-06): a market's hourly funding
// from mainnet's public history, turned into the periods of the funding
// view's timeframe (funding.ts).
//
// Funding already paid never changes, so every hour read is kept for the
// visit, per market, in one module-level map: switching the funding view's
// timeframe, or coming back to a market, asks only for hours not yet held.
// One read is the latest 231 hours (which is all the 1h timeframe needs, and
// is asked for again every few minutes so a new hour arrives), then, for 8h
// and 1d, the older hours their 230 periods still lack, a window of 480 hours
// at a time (the venue's 500-row limit) and four windows at once.
//
// Nothing is read while the view is not shown (`enabled` false, or no market).
// This file must never read anything but that public history: no account, no
// test network, nothing that could send.
import { useEffect, useMemo, useState } from "react";
import { fetchFundingHistory } from "./hl/client";
import {
  fundingHour,
  fundingPeriods,
  missingFundingWindows,
  type FundingFrame,
  type FundingPeriod,
} from "./funding";

const HOUR_MS = 3_600_000;
/** The latest hours every read asks for: the 1h timeframe's 230, and one. */
const LATEST_HOURS = 231;
/** How often the latest hours are asked for again while the view is shown. */
const REFRESH_MS = 5 * 60_000;
/** Older windows asked for at once. */
const AT_ONCE = 4;

interface Held {
  rates: Map<number, number>;
  newest: number;
}
const HELD = new Map<string, Held>();
const heldFor = (coin: string): Held => {
  let h = HELD.get(coin);
  if (!h) {
    h = { rates: new Map(), newest: 0 };
    HELD.set(coin, h);
  }
  return h;
};

/** Reads `[from, to]` (hour numbers) into the market's map; true when any
 *  hour was new. Half an hour either side, so the stamps' few milliseconds
 *  never lose the first or the last hour. */
async function readHours(coin: string, from: number, to: number, signal: AbortSignal): Promise<boolean> {
  const rows = await fetchFundingHistory(coin, from * HOUR_MS - HOUR_MS / 2, to * HOUR_MS + HOUR_MS / 2, signal);
  const held = heldFor(coin);
  let added = false;
  for (const r of rows) {
    const h = fundingHour(r.time);
    if (!held.rates.has(h)) added = true;
    held.rates.set(h, r.rate);
    if (h > held.newest) held.newest = h;
  }
  return added;
}

export type FundingState = "loading" | "ready" | "empty" | "error";

export function useFundingHistory(
  coin: string | null,
  frame: FundingFrame,
  enabled: boolean
): { periods: FundingPeriod[]; state: FundingState } {
  // Bumped whenever the market's map has new hours: the periods are read
  // from the map again.
  const [version, setVersion] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);
  const [settled, setSettled] = useState<string | null>(null);
  const key = coin ? `${coin}:${frame}` : null;

  useEffect(() => {
    if (!enabled || !coin) return;
    const ctl = new AbortController();
    const want = `${coin}:${frame}`;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      try {
        const now = fundingHour(Date.now());
        if (await readHours(coin, now - LATEST_HOURS, now, ctl.signal)) setVersion((v) => v + 1);
        // The older hours this timeframe still lacks. A stretch the venue
        // has nothing for is asked for once, not for ever.
        for (let guard = 0; guard < 8 && !ctl.signal.aborted; guard++) {
          const held = heldFor(coin);
          const windows = missingFundingWindows(held.rates, held.newest, frame);
          if (windows.length === 0) break;
          let added = false;
          for (let i = 0; i < windows.length && !ctl.signal.aborted; i += AT_ONCE) {
            const got = await Promise.all(windows.slice(i, i + AT_ONCE).map(([from, to]) => readHours(coin, from, to, ctl.signal)));
            if (got.some(Boolean)) {
              added = true;
              setVersion((v) => v + 1);
            }
          }
          if (!added) break;
        }
        if (ctl.signal.aborted) return;
        setFailed(null);
        setSettled(want);
      } catch {
        if (ctl.signal.aborted) return;
        setFailed(want);
        setSettled(want);
      }
      if (!ctl.signal.aborted) timer = setTimeout(run, REFRESH_MS);
    };
    void run();
    return () => {
      ctl.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [coin, frame, enabled]);

  const periods = useMemo(
    () => {
      if (!coin) return [];
      const held = HELD.get(coin);
      return held ? fundingPeriods(held.rates, held.newest, frame) : [];
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` says the market's map changed
    [coin, frame, version]
  );

  const state: FundingState =
    periods.length > 0 ? "ready" : failed === key ? "error" : settled === key ? "empty" : "loading";
  return { periods, state };
}
