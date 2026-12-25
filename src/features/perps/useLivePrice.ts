"use client";
// Tick-by-tick live price for one perp market, from the shared read-only
// socket: best bid/offer, trades and the venue's asset context. It reports
// what the venue sent and nothing else — it must never smooth, tween or
// extrapolate a price (the chart does that) and never fill a gap with a
// made-up number: until a feed has spoken, its fields are null.
//
// Freshness: `price.time` is the exchange time of the latest quote or trade,
// so it stands still on a quiet market even while mark / oracle keep arriving.
// `receivedAt` (local clock, any message for this market) together with
// `connected` is the signal for "is this feed alive".
//
// While the socket is down the last values are kept and `connected` is false;
// nothing here marks them as old beyond that.
import { useEffect, useState } from "react";
import type { LivePrice } from "@/features/max-ai/core/analysisTypes";
import {
  EMPTY_LIVE_PRICE,
  EMPTY_LIVE_STATE,
  foldTick,
  parseAssetCtx,
  parseBbo,
  parseTrades,
  type LiveAssetCtx,
  type LiveTick,
} from "./hl/live";
import { onConnection, subscribe } from "./hl/ws";
import type { VenueNet } from "./hl/readBudget";

// A busy market ticks every few ms; React is told at most this often.
const MIN_UPDATE_MS = 100;

interface Snapshot {
  coin: string | null;
  price: LivePrice;
  ctx: LiveAssetCtx | null;
  receivedAt: number | null;
}

const EMPTY: Snapshot = { coin: null, price: EMPTY_LIVE_PRICE, ctx: null, receivedAt: null };

export interface LivePriceFeed {
  price: LivePrice;
  ctx: LiveAssetCtx | null;
  connected: boolean;
  /** Local time (epoch ms) the latest message of any kind arrived for this
   *  market; null before the first. */
  receivedAt: number | null;
}

/** `net` names the network outright, for a reader that shows the real market
 *  whatever the test network lists (the phone's market page). `everyMs` is the
 *  shortest time between two updates: that page draws the whole of itself on
 *  each one, and a figure that changes ten times a second cannot be read. */
export function useLivePrice(coin: string | null, net?: VenueNet, everyMs: number = MIN_UPDATE_MS): LivePriceFeed {
  const [snap, setSnap] = useState<Snapshot>(EMPTY);
  const [connected, setConnected] = useState(false);

  // The socket THIS market reads over (readNetwork.ts): a market the test
  // network does not list comes over mainnet's public feed.
  useEffect(() => (coin ? onConnection(setConnected, coin, net) : onConnection(setConnected)), [coin, net]);

  useEffect(() => {
    if (!coin) return;
    let live = EMPTY_LIVE_STATE;
    let ctx: LiveAssetCtx | null = null;
    let receivedAt: number | null = null;
    let lastFlush = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const flush = () => {
      timer = null;
      lastFlush = Date.now();
      setSnap({ coin, price: live.price, ctx, receivedAt });
    };
    // Leading + trailing throttle: the first tick after a quiet spell lands at
    // once, a burst collapses into one update per window, and the trailing
    // timer guarantees the newest value is always the one delivered.
    const schedule = () => {
      if (timer) return;
      const wait = everyMs - (Date.now() - lastFlush);
      if (wait <= 0) flush();
      else timer = setTimeout(flush, wait);
    };
    const apply = (tick: LiveTick, at: number) => {
      live = foldTick(live, tick);
      receivedAt = at;
      schedule();
    };

    // The socket routes by coin, but a handler still checks it: a late message
    // for the previous market must not land in this one.
    const offs = [
      // Every (re)open of the socket: the book's changes during the outage are
      // never replayed, so the mid is handed back to the venue's own midPx
      // until the book next speaks. Nothing visible changes yet, so no flush.
      onConnection((open) => {
        if (open) live = foldTick(live, { kind: "reset" });
      }, coin, net),
      // Arrives the moment the subscription is acknowledged, so it is the seed
      // for mark, oracle and (until the first bbo) the mid.
      subscribe({ type: "activeAssetCtx", coin }, (data) => {
        const parsed = parseAssetCtx(data);
        if (!parsed || parsed.coin !== coin) return;
        ctx = parsed;
        const at = Date.now();
        apply({ kind: "ctx", ctx: parsed, receivedAt: at }, at);
      }, net),
      subscribe({ type: "bbo", coin }, (data) => {
        const bbo = parseBbo(data);
        if (bbo && bbo.coin === coin) apply({ kind: "bbo", bbo }, Date.now());
      }, net),
      // The first message after every (re)subscribe is an unmarked backlog of
      // ~30 recent trades. The fold reads only the newest trade of a message,
      // so the backlog seeds `last` and the rest of it is ignored.
      subscribe({ type: "trades", coin }, (data) => {
        const trades = parseTrades(data).filter((t) => t.coin === coin);
        if (trades.length > 0) apply({ kind: "trades", trades }, Date.now());
      }, net),
    ];

    return () => {
      offs.forEach((off) => off());
      if (timer) clearTimeout(timer);
      // A snapshot dies with the subscription that built it. Without this,
      // switching away and straight back would show the old subscription's
      // numbers as current until the new seed arrived.
      setSnap(EMPTY);
    };
  }, [coin, net, everyMs]);

  // A snapshot belongs to the market it was built for. Checking here as well
  // means the render straight after a market switch already shows nothing
  // instead of the previous market's price.
  const current = coin != null && snap.coin === coin ? snap : EMPTY;
  return { price: current.price, ctx: current.ctx, connected, receivedAt: current.receivedAt };
}
