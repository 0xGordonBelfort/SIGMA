"use client";
// Live read-only perps data: markets (polled), candles and the order book
// (snapshot, then the WebSocket feed).
import { useCallback, useEffect, useState } from "react";
import type { Bar } from "@/features/max-ai/types";
import {
  candleToBar,
  fetchBook,
  fetchCandles,
  fetchMarkets,
  parseBook,
  type Book,
  type Interval,
  type PerpMarket,
  type RawBook,
  type RawCandle,
} from "./hl/client";
import { subscribe } from "./hl/ws";

export type LoadState = "loading" | "ready" | "error";

export function usePerpMarkets(pollMs = 5000) {
  const [markets, setMarkets] = useState<PerpMarket[]>([]);
  const [state, setState] = useState<LoadState>("loading");
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let first = true;
    const load = async () => {
      try {
        const m = await fetchMarkets(ctl.signal);
        setMarkets(m);
        setState("ready");
      } catch {
        if (ctl.signal.aborted) return;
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
    };
  }, [pollMs, nonce]);
  const retry = useCallback(() => {
    setState("loading");
    setNonce((n) => n + 1);
  }, []);
  return { markets, state, retry };
}

export function useCandles(coin: string | null, interval: Interval) {
  const [bars, setBars] = useState<Bar[]>([]);
  const [state, setState] = useState<LoadState>("loading");
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!coin) return;
    const ctl = new AbortController();
    setState("loading");
    setBars([]);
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
  return { bars, state, retry };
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
