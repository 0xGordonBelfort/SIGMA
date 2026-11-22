"use client";
// Live read-only perps data: markets (polled), candles and the order book
// (snapshot, then the WebSocket feed).
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { Bar } from "@/features/max-ai/types";
import {
  candleToBar,
  fetchBook,
  fetchCandles,
  fetchMainnetMarketContext,
  fetchMarkets,
  parseBook,
  type MainnetMarketContext,
  type Book,
  type Interval,
  type PerpMarket,
  type RawBook,
  type RawCandle,
} from "./hl/client";
import { subscribe } from "./hl/ws";

export type LoadState = "loading" | "ready" | "error";

// When the market context on screen was read and whether its latest refresh
// failed, as a tiny store: the tab polls it once (usePerpMarkets), and a
// reader several components down (the liquidation estimate, which is built
// on that context's mark and open interest) must be able to say "stale"
// without the flag being threaded through every component between them.
interface ContextRead {
  fetchedAt: number | null;
  failed: boolean;
}
const NO_READ: ContextRead = { fetchedAt: null, failed: false };
let contextRead: ContextRead = NO_READ;
const contextListeners = new Set<() => void>();
function publishContextRead(next: ContextRead) {
  contextRead = next;
  contextListeners.forEach((fn) => fn());
}
const subscribeContextRead = (onChange: () => void) => {
  contextListeners.add(onChange);
  return () => {
    contextListeners.delete(onChange);
  };
};
const readContextRead = () => contextRead;
const contextReadOnServer = () => NO_READ;

export function usePerpMarkets(pollMs = 5000) {
  const [markets, setMarkets] = useState<PerpMarket[]>([]);
  const [state, setState] = useState<LoadState>("loading");
  const [nonce, setNonce] = useState(0);
  // When the list on screen was read, and whether the latest refresh failed:
  // the strip's figures are the last good ones in that case, and it says so.
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let first = true;
    const load = async () => {
      try {
        const m = await fetchMarkets(ctl.signal);
        setMarkets(m);
        setState("ready");
        const at = Date.now();
        setFetchedAt(at);
        setFailed(false);
        publishContextRead({ fetchedAt: at, failed: false });
      } catch {
        if (ctl.signal.aborted) return;
        setFailed(true);
        publishContextRead({ fetchedAt: contextRead.fetchedAt, failed: true });
        // A failed refresh keeps the last good list; only a failed FIRST load
        // is an error state.
        if (first) setState("error");
      }
      first = false;
      if (!ctl.signal.aborted) timer = setTimeout(load, pollMs);
    };
    load();
    return () => {
      ctl.abort();
      clearTimeout(timer);
      // Nothing is polling any more: a reader mounted later must not find
      // the last tab's read and call it stale.
      publishContextRead(NO_READ);
    };
  }, [pollMs, nonce]);
  const retry = useCallback(() => {
    setState("loading");
    setNonce((n) => n + 1);
  }, []);
  return { markets, state, retry, fetchedAt, failed };
}

/** True when the market context on screen is not current: the latest
 *  refresh failed, or nothing has arrived for `maxAgeMs` (a hung request
 *  never fails, it just stops answering). False before the first load —
 *  there is nothing on screen to call old. The clock is read on a timer,
 *  never during render. */
export function useContextStale(fetchedAt: number | null, failed: boolean, maxAgeMs = 30_000): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    setLate(false);
    if (fetchedAt === null) return;
    const id = setTimeout(() => setLate(true), Math.max(0, fetchedAt + maxAgeMs - Date.now()));
    return () => clearTimeout(id);
  }, [fetchedAt, maxAgeMs]);
  return fetchedAt !== null && (failed || late);
}

/** The same flag for a reader that does not hold usePerpMarkets' return:
 *  true when the market context the tab is polling is not current. False
 *  where nothing is polling it. */
export function useMarketContextStale(maxAgeMs = 30_000): boolean {
  const read = useSyncExternalStore(subscribeContextRead, readContextRead, contextReadOnServer);
  return useContextStale(read.fetchedAt, read.failed, maxAgeMs);
}

// ── Mainnet market context (read-only) ──────────────────────────────────────
// One module-level poller, however many components read it: started by the
// first subscriber, stopped by the last, on the same cadence as the test
// network's context. A failed refresh keeps the last good figures and is
// flagged, exactly like the test network's read.
interface MainnetContextRead {
  byCoin: ReadonlyMap<string, MainnetMarketContext> | null;
  fetchedAt: number | null;
  failed: boolean;
}
const MAINNET_POLL_MS = 5000;
const NO_MAINNET_READ: MainnetContextRead = { byCoin: null, fetchedAt: null, failed: false };
let mainnetRead: MainnetContextRead = NO_MAINNET_READ;
const mainnetListeners = new Set<() => void>();
let mainnetStop: (() => void) | null = null;
function publishMainnetRead(next: MainnetContextRead) {
  mainnetRead = next;
  mainnetListeners.forEach((fn) => fn());
}
function startMainnetPoll() {
  const ctl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const load = async () => {
    try {
      const byCoin = await fetchMainnetMarketContext(ctl.signal);
      if (ctl.signal.aborted) return;
      publishMainnetRead({ byCoin, fetchedAt: Date.now(), failed: false });
    } catch {
      if (ctl.signal.aborted) return;
      publishMainnetRead({ ...mainnetRead, failed: true });
    }
    if (!ctl.signal.aborted) timer = setTimeout(load, MAINNET_POLL_MS);
  };
  load();
  return () => {
    ctl.abort();
    clearTimeout(timer);
  };
}
const subscribeMainnetRead = (onChange: () => void) => {
  mainnetListeners.add(onChange);
  if (mainnetListeners.size === 1 && !mainnetStop) mainnetStop = startMainnetPoll();
  return () => {
    mainnetListeners.delete(onChange);
    if (mainnetListeners.size === 0 && mainnetStop) {
      mainnetStop();
      mainnetStop = null;
      // Nothing is polling: a reader mounted later starts from no read
      // rather than finding old figures and calling them current.
      mainnetRead = NO_MAINNET_READ;
    }
  };
};
const readMainnetRead = () => mainnetRead;
const mainnetReadOnServer = () => NO_MAINNET_READ;

/** Mainnet's oracle, 24h volume, open interest and funding for `coin`,
 *  matched by coin name, from the public info endpoint (read-only). `ctx` is
 *  null when mainnet has no such market or has never answered — the strip
 *  then prints "—", never a test-network figure. `stale` as useContextStale. */
export function useMainnetMarketContext(coin: string | null) {
  const read = useSyncExternalStore(subscribeMainnetRead, readMainnetRead, mainnetReadOnServer);
  const stale = useContextStale(read.fetchedAt, read.failed);
  const ctx = coin && read.byCoin ? (read.byCoin.get(coin) ?? null) : null;
  return { ctx, stale, fetchedAt: read.fetchedAt };
}

const EMPTY_BARS: Bar[] = [];

export function useCandles(coin: string | null, interval: Interval) {
  const [bars, setBars] = useState<Bar[]>([]);
  // Which market and timeframe `bars` belongs to. The effect below clears the
  // array, but only AFTER the first render of a switch — without this tag
  // that render would pair the new market with the previous one's candles.
  const [tag, setTag] = useState<string | null>(null);
  const [state, setState] = useState<LoadState>("loading");
  const [nonce, setNonce] = useState(0);
  const want = coin ? `${coin}:${interval}` : null;
  useEffect(() => {
    if (!coin) return;
    const ctl = new AbortController();
    setState("loading");
    setBars([]);
    setTag(`${coin}:${interval}`);
    let off = () => {};
    fetchCandles(coin, interval, 240, ctl.signal)
      .then((snapshot) => {
        setBars(snapshot);
        setState("ready");
        off = subscribe({ type: "candle", coin, interval }, (data) => {
          const bar = candleToBar(data as RawCandle);
          if (!Number.isFinite(bar.close)) return;
          setBars((cur) => {
            const last = cur[cur.length - 1];
            if (!last || bar.time > last.time) return [...cur, bar];
            if (bar.time === last.time) return [...cur.slice(0, -1), bar];
            return cur;
          });
        });
      })
      .catch(() => {
        if (!ctl.signal.aborted) setState("error");
      });
    return () => {
      ctl.abort();
      off();
    };
  }, [coin, interval, nonce]);
  const retry = useCallback(() => setNonce((n) => n + 1), []);
  const current = tag === want;
  return { bars: current ? bars : EMPTY_BARS, state: current ? state : ("loading" as LoadState), retry };
}

export function useBook(coin: string | null) {
  const [book, setBook] = useState<Book | null>(null);
  useEffect(() => {
    if (!coin) return;
    const ctl = new AbortController();
    setBook(null);
    fetchBook(coin, ctl.signal)
      .then(setBook)
      .catch(() => {});
    const off = subscribe({ type: "l2Book", coin }, (data) => setBook(parseBook(data as RawBook)));
    return () => {
      ctl.abort();
      off();
    };
  }, [coin]);
  return book;
}
