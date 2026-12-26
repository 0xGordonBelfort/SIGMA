"use client";
// Live read-only perps data: markets (polled), candles and the order book
// (snapshot, then the WebSocket feed).
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { Bar } from "@/features/max-ai/types";
import {
  asksSigmaFirst,
  candleToBar,
  fetchBook,
  fetchCandles,
  fetchMainnetMarketContext,
  fetchMarkets,
  parseBook,
  type MainnetMarketContext,
  type Book,
  type CandleInterval,
  type PerpMarket,
  type RawBook,
  type RawCandle,
} from "./hl/client";
import { onConnection, subscribe } from "./hl/ws";
import { rateLimitedMs, type VenueNet } from "./hl/readBudget";
import {
  BOOK_FEED_START,
  BOOK_POLL_MS,
  bookFeedStep,
  bookNeedsRead,
  bookReadWait,
  bookShowsFailure,
  type BookFeedState,
} from "./bookFeed";
import { noteTestnetCoins, readsFromMainnet } from "./hl/readNetwork";
import type { UniverseMarket } from "./hl/universe";
import { classifyReadError, type ReadFailure } from "./readFailure";
import { visiblePoll } from "./visiblePoll";

/** A failed read, written to the console with everything known about it
 *  (founder, 2026-12-07: the chart's error state must log "the actual
 *  failure reason ... so we can see what's dying"). One line for each failed
 *  try; the chart panel, or the Book tab for the order book, prints the same
 *  failure (readFailure.ts). */
function logReadFailure(failure: ReadFailure, err: unknown) {
  const where = failure.what === "book" ? "[perps book]" : "[perps chart]";
  console.error(`${where} read failed`, { ...failure, at: new Date(failure.at).toISOString() }, err);
}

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

/** How often the test network's market list is read while the tab is in view.
 *  It was every 5 s, a third of what one open tab asked the venue for
 *  (hl/readBudget.ts). Nothing on screen ticks by it: the strip's figures are
 *  mainnet's, the live price is the socket's, and a send reads its own price
 *  at the moment it is sent (hl/exec.ts placeOrder). What follows it is the
 *  ticket's preview of a market order and the score's entry. */
const MARKETS_POLL_MS = 10_000;
/** A failed first load is logged for its first three tries, then once in
 *  this many (about a minute's worth). */
const MARKETS_LOG_EVERY = 6;

export function usePerpMarkets(pollMs = MARKETS_POLL_MS) {
  const [markets, setMarkets] = useState<PerpMarket[]>([]);
  const [state, setState] = useState<LoadState>("loading");
  const [nonce, setNonce] = useState(0);
  // When the list on screen was read, and whether the latest refresh failed:
  // the strip's figures are the last good ones in that case, and it says so.
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  // Why the FIRST load failed (the only failure that is an error state):
  // what the chart panel prints. Null once a load has landed.
  const [failure, setFailure] = useState<ReadFailure | null>(null);
  useEffect(() => {
    const ctl = new AbortController();
    let first = true;
    let tries = 0;
    const load = async () => {
      try {
        const m = await fetchMarkets(ctl.signal);
        // Which markets the test network lists decides where every other
        // market's chart and book are read from (readNetwork.ts).
        noteTestnetCoins(m.map((x) => x.coin));
        setMarkets(m);
        setState("ready");
        const at = Date.now();
        setFetchedAt(at);
        setFailed(false);
        setFailure(null);
        tries = 0;
        first = false;
        publishContextRead({ fetchedAt: at, failed: false });
      } catch (err) {
        if (ctl.signal.aborted) return;
        setFailed(true);
        publishContextRead({ fetchedAt: contextRead.fetchedAt, failed: true });
        // A failed refresh keeps the last good list; only a failed FIRST load
        // is an error state, and it stays one, with its reason kept current,
        // until a load lands (the poll below keeps trying).
        if (first) {
          tries += 1;
          const why: ReadFailure = { what: "markets", ...classifyReadError(err), market: null, at: Date.now(), tries };
          // The poll tries every few seconds: the first three failures are
          // logged, then one a minute, so a long outage is on record without
          // burying the console.
          if (tries <= 3 || tries % MARKETS_LOG_EVERY === 0) logReadFailure(why, err);
          setFailure(why);
          setState("error");
        }
      }
    };
    // Now, then `pollMs` after each read ends: only while the tab is in view,
    // and never while the venue is refusing this network's reads for rate
    // (visiblePoll.ts), unless the list is coming from this app's own server
    // for now (hl/client.ts): then the venue is not being asked at all, and
    // there is nothing to wait out.
    const stop = visiblePoll(load, pollMs, { hold: () => (asksSigmaFirst("testnet") ? 0 : rateLimitedMs("testnet")) });
    return () => {
      ctl.abort();
      stop();
      // Nothing is polling any more: a reader mounted later must not find
      // the last tab's read and call it stale.
      publishContextRead(NO_READ);
    };
  }, [pollMs, nonce]);
  const retry = useCallback(() => {
    setState("loading");
    setFailure(null);
    setNonce((n) => n + 1);
  }, []);
  return { markets, state, retry, fetchedAt, failed, failure };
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
/** A read still unanswered by then is abandoned (a hung request never
 *  freezes the poll); a slow one that lands before it still counts. */
const MAINNET_TIMEOUT_MS = 25_000;
/** The FIRST read's say: with no figures in hand by then, the read is marked
 *  failed — so the liquidation estimates waiting for the real open interest
 *  fall back to the market's own before the wheel's 8 s loader cap
 *  (MaxAiAdvanced LOADER_MAX_MS) — while the request itself runs on to
 *  MAINNET_TIMEOUT_MS, and its figures are used when they land. */
const MAINNET_FIRST_READ_MS = 7_000;
const NO_MAINNET_READ: MainnetContextRead = { byCoin: null, fetchedAt: null, failed: false };

// One poller per venue ("" = the main venue; "xyz" for xyz:NVDA and the
// rest of that venue's markets), each started by its first reader and
// stopped by its last.
interface VenuePoll {
  read: MainnetContextRead;
  listeners: Set<() => void>;
  stop: (() => void) | null;
}
const venuePolls = new Map<string, VenuePoll>();
function venuePoll(dex: string): VenuePoll {
  let v = venuePolls.get(dex);
  if (!v) {
    v = { read: NO_MAINNET_READ, listeners: new Set(), stop: null };
    venuePolls.set(dex, v);
  }
  return v;
}
function publishMainnetRead(v: VenuePoll, next: MainnetContextRead) {
  v.read = next;
  v.listeners.forEach((fn) => fn());
}
function startMainnetPoll(dex: string, v: VenuePoll) {
  const ctl = new AbortController();
  const load = async () => {
    // One request, ended by the poll stopping or by the timeout.
    const req = new AbortController();
    const end = () => req.abort();
    ctl.signal.addEventListener("abort", end);
    const killer = setTimeout(end, MAINNET_TIMEOUT_MS);
    const firstCut =
      v.read.fetchedAt === null
        ? setTimeout(() => {
            if (!ctl.signal.aborted && v.read.fetchedAt === null && !v.read.failed) publishMainnetRead(v, { ...v.read, failed: true });
          }, MAINNET_FIRST_READ_MS)
        : undefined;
    try {
      const byCoin = await fetchMainnetMarketContext(req.signal, dex);
      if (ctl.signal.aborted) return;
      publishMainnetRead(v, { byCoin, fetchedAt: Date.now(), failed: false });
    } catch {
      if (ctl.signal.aborted) return;
      publishMainnetRead(v, { ...v.read, failed: true });
    } finally {
      clearTimeout(killer);
      if (firstCut !== undefined) clearTimeout(firstCut);
      ctl.signal.removeEventListener("abort", end);
    }
  };
  // The same cadence as before while the tab is in view (the strip's big
  // price is this read); nothing while it is hidden, and nothing while
  // mainnet is refusing reads for rate (visiblePoll.ts).
  const stop = visiblePoll(load, MAINNET_POLL_MS, { net: "mainnet" });
  return () => {
    ctl.abort();
    stop();
  };
}
const subscribeMainnetRead = (dex: string) => (onChange: () => void) => {
  const v = venuePoll(dex);
  v.listeners.add(onChange);
  if (v.listeners.size === 1 && !v.stop) v.stop = startMainnetPoll(dex, v);
  return () => {
    v.listeners.delete(onChange);
    if (v.listeners.size === 0 && v.stop) {
      v.stop();
      v.stop = null;
      // Nothing is polling: a reader mounted later starts from no read
      // rather than finding old figures and calling them current.
      v.read = NO_MAINNET_READ;
    }
  };
};
const mainnetReadOnServer = () => NO_MAINNET_READ;
const venueOf = (coin: string | null) => (coin && coin.includes(":") ? coin.slice(0, coin.indexOf(":")) : "");

/** Mainnet's oracle, 24h volume, open interest and funding for `coin`,
 *  matched by coin name, from the public info endpoint (read-only) — the
 *  coin's own venue's reply for a builder-venue market ("xyz:NVDA"). `ctx` is
 *  null when mainnet has no such market or has never answered — the strip
 *  then prints "—", never a test-network figure. `stale` as useContextStale. */
export function useMainnetMarketContext(coin: string | null) {
  const dex = venueOf(coin);
  const subscribeVenue = useMemo(() => subscribeMainnetRead(dex), [dex]);
  const readVenue = useCallback(() => venuePoll(dex).read, [dex]);
  const read = useSyncExternalStore(subscribeVenue, readVenue, mainnetReadOnServer);
  const stale = useContextStale(read.fetchedAt, read.failed);
  const ctx = coin && read.byCoin ? (read.byCoin.get(coin) ?? null) : null;
  // `pending`: the venue's first read has not answered yet (neither figures
  // nor a failure), so whether mainnet lists the coin is not known.
  return { ctx, stale, fetchedAt: read.fetchedAt, pending: read.fetchedAt === null && !read.failed };
}

// ── The whole universe, for the market list and search (read-only) ─────────
// Every market mainnet lists on every venue, read through our own route so
// one read serves every viewer (src/app/api/perps/universe). A failed refresh
// keeps the last good list; `state` is "error" only when none has arrived.
const UNIVERSE_POLL_MS = 20_000;

let lastMarkets: readonly UniverseMarket[] = [];

/** The list as it was last read, or read now: for a page opened from somewhere
 *  that keeps none of its own (token/phone/usePhonePages). Empty when it cannot
 *  be read. */
export async function warmPerpMarkets(): Promise<readonly UniverseMarket[]> {
  if (lastMarkets.length === 0) {
    const body = await fetch("/api/perps/universe")
      .then((r) => (r.ok ? (r.json() as Promise<{ markets?: UniverseMarket[] }>) : null))
      .catch(() => null);
    if (lastMarkets.length === 0 && Array.isArray(body?.markets)) lastMarkets = body.markets;
  }
  return lastMarkets;
}

export function usePerpUniverse() {
  const [markets, setMarkets] = useState<UniverseMarket[]>([]);
  const [state, setState] = useState<LoadState>("loading");
  // Whether the reply carried any market cap (CoinGecko configured and
  // answering): without one the list does not offer that order.
  const [hasCaps, setHasCaps] = useState(false);
  useEffect(() => {
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let got = false;
    let gotComplete = false;
    const load = async () => {
      try {
        const res = await fetch("/api/perps/universe", { signal: ctl.signal });
        if (!res.ok) throw new Error(`UNIVERSE_${res.status}`);
        const body = (await res.json()) as { markets?: UniverseMarket[]; complete?: boolean };
        if (!Array.isArray(body.markets) || body.markets.length === 0) throw new Error("UNIVERSE_EMPTY");
        // A partial reply (a server instance that could not read some venue
        // yet) never replaces a complete list already here. A reply without
        // the flag (an older server) counts as complete.
        const complete = body.complete !== false;
        if (complete || !gotComplete) {
          got = true;
          gotComplete = complete;
          setMarkets(body.markets);
          lastMarkets = body.markets;
          setHasCaps(body.markets.some((m) => m.marketCap !== null));
          setState("ready");
        }
      } catch {
        if (ctl.signal.aborted) return;
        if (!got) setState("error");
      }
      if (!ctl.signal.aborted) timer = setTimeout(load, UNIVERSE_POLL_MS);
    };
    load();
    return () => {
      ctl.abort();
      clearTimeout(timer);
    };
  }, []);
  return { markets, state, hasCaps };
}

const EMPTY_BARS: Bar[] = [];

/** A failed candle read is tried again on its own: this many times, this far
 *  apart, with the feed still "loading" (a read that recovers never flashes
 *  an error in between; the info endpoint does fail transiently). With the
 *  endpoint answering promptly, both tries land inside the wheel's 8 s
 *  loader cap (MaxAiAdvanced LOADER_MAX_MS)… */
const CANDLE_RETRIES = 2;
const CANDLE_RETRY_MS = 3000;
/** …then the feed reports "error" (the chart's error card and Retry) and
 *  keeps trying behind it, further apart each time up to the last step: a
 *  feed that only the score reads has no Retry button anyone can see, so it
 *  must recover by itself once the endpoint answers again. */
const CANDLE_SLOW_RETRY_MS = [15_000, 30_000, 60_000];

/** `from` names the network outright, for a reader that shows the real market
 *  whatever the test network lists (the phone's market page); left out, it is
 *  the network the coin's data comes from (hl/readNetwork.ts). */
export function useCandles(coin: string | null, interval: CandleInterval, count = 240, from?: VenueNet) {
  const [bars, setBars] = useState<Bar[]>([]);
  // Which market and timeframe `bars` belongs to. The effect below clears the
  // array, but only AFTER the first render of a switch — without this tag
  // that render would pair the new market with the previous one's candles.
  const [tag, setTag] = useState<string | null>(null);
  const [state, setState] = useState<LoadState>("loading");
  // Why the read is failing, from the first failed try: what the chart panel
  // prints once the feed reports "error". Null while it works.
  const [failure, setFailure] = useState<ReadFailure | null>(null);
  // Bumped by the caller's Retry: a fresh read with a fresh retry budget.
  const [nonce, setNonce] = useState(0);
  const want = coin ? `${coin}:${interval}` : null;
  useEffect(() => {
    // Switched off (a feed the caller does not need right now): forget what
    // it held, so switching it back on can never hand out those candles as
    // current before the new read lands.
    if (!coin) {
      setTag(null);
      return;
    }
    const key = `${coin}:${interval}`;
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let off = () => {};
    let quick = CANDLE_RETRIES;
    let slow = 0;
    let tries = 0;
    // A try made while the venue is refusing this network's reads for rate
    // is a try thrown away: the next one waits for the stand-down to end
    // (hl/readBudget.ts), a moment longer so the polls it held do not all
    // land in the same instant.
    const net: VenueNet = from ?? (readsFromMainnet(coin) ? "mainnet" : "testnet");
    const retryIn = (ms: number) => {
      const held = rateLimitedMs(net);
      return held > 0 ? Math.max(ms, held + 250) : ms;
    };
    setState("loading");
    setBars([]);
    setTag(key);
    setFailure(null);
    const attempt = () => {
      fetchCandles(coin, interval, count, ctl.signal, from)
        .then((snapshot) => {
          if (ctl.signal.aborted) return;
          tries = 0;
          setFailure(null);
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
          }, from);
        })
        .catch((err) => {
          if (ctl.signal.aborted) return;
          // Every failed try is kept and logged, the quick ones too: when
          // the feed does report "error", the reason and the count are there.
          tries += 1;
          const why: ReadFailure = { what: "candles", ...classifyReadError(err), market: `${coin}, ${interval}`, at: Date.now(), tries };
          logReadFailure(why, err);
          setFailure(why);
          if (quick > 0) {
            quick -= 1;
            timer = setTimeout(attempt, retryIn(CANDLE_RETRY_MS));
            return;
          }
          setState("error");
          timer = setTimeout(attempt, retryIn(CANDLE_SLOW_RETRY_MS[Math.min(slow, CANDLE_SLOW_RETRY_MS.length - 1)]));
          slow += 1;
        });
    };
    attempt();
    return () => {
      ctl.abort();
      if (timer !== undefined) clearTimeout(timer);
      off();
    };
  }, [coin, interval, count, nonce, from]);
  const retry = useCallback(() => setNonce((n) => n + 1), []);
  // A switched-off feed is never current: it returns no candles and
  // "loading", never the last activation's candles as if they were live.
  const current = want !== null && tag === want;
  return {
    bars: current ? bars : EMPTY_BARS,
    state: current ? state : ("loading" as LoadState),
    retry,
    /** Why the read is failing; only while the feed reports "error". */
    failure: current && state === "error" ? failure : null,
  };
}

/** A failed book read is logged for its first three tries in a row, then one
 *  in this many: a browser that cannot reach the venue fails every read. */
const BOOK_LOG_EVERY = 20;

/** A market's order book, kept current, and why it cannot be read while it
 *  cannot (bookFeed.ts has the rules). The live feed is the book while it
 *  speaks. While it does not, the book is read every second or two: from the
 *  venue, and where this browser cannot reach the venue, from this app's own
 *  server (hl/client.ts fetchBook). `failure` is set only while there is no
 *  current book to show and reads keep failing; the Book tab prints it
 *  (OrderBook.tsx), and the reads carry on behind it, further apart.
 *  Until 2026-12-08 this was one read and the feed, both failing silently:
 *  a browser that reached neither showed an empty panel and nothing else. */
export function useBook(coin: string | null): { book: Book | null; failure: ReadFailure | null } {
  const [book, setBook] = useState<Book | null>(null);
  const [failure, setFailure] = useState<ReadFailure | null>(null);
  useEffect(() => {
    setBook(null);
    setFailure(null);
    if (!coin) return;
    const ctl = new AbortController();
    const net = readsFromMainnet(coin) ? "mainnet" : "testnet";
    let feed: BookFeedState = BOOK_FEED_START;
    // Why the latest read failed; shown only once bookFeed says so.
    let why: ReadFailure | null = null;
    // The state's say goes on screen: a new book, a book dropped for its
    // age, and the failure while there is one to show.
    const show = (next: BookFeedState, arrived?: Book) => {
      const had = feed.hasBook;
      feed = next;
      if (arrived) setBook(arrived);
      else if (had && !next.hasBook) setBook(null);
      setFailure(bookShowsFailure(next) ? why : null);
    };
    const offFeed = subscribe({ type: "l2Book", coin }, (data) => {
      let arrived: Book;
      try {
        arrived = parseBook(data as RawBook);
      } catch {
        // Not a book: the feed has not spoken.
        return;
      }
      why = null;
      show(bookFeedStep(feed, { type: "book", from: "feed", at: Date.now() }), arrived);
    });
    // The socket closing is the feed going quiet for good: from then the
    // book is read. Its opening says nothing yet; its first book does.
    const offConnection = onConnection((open) => {
      if (!open) show(bookFeedStep(feed, { type: "feed-closed", at: Date.now() }));
    }, coin);
    const read = async () => {
      // A book that grew old while nothing ran (a hidden tab) goes first.
      show(bookFeedStep(feed, { type: "tick", at: Date.now() }));
      if (!bookNeedsRead(feed)) return;
      try {
        const arrived = await fetchBook(coin, ctl.signal);
        if (ctl.signal.aborted) return;
        // The feed spoke while this read was on its way: its book is newer.
        if (!bookNeedsRead(feed)) return;
        why = null;
        show(bookFeedStep(feed, { type: "book", from: "read", at: Date.now() }), arrived);
      } catch (err) {
        if (ctl.signal.aborted) return;
        const at = Date.now();
        const next = bookFeedStep(feed, { type: "read-failed", at });
        why = { what: "book", ...classifyReadError(err), market: coin, at, tries: next.fails };
        if (next.fails <= 3 || next.fails % BOOK_LOG_EVERY === 0) logReadFailure(why, err);
        show(next);
      }
    };
    // Only while the tab is in view; after a failure not before its back-off
    // is over; and not while the venue is refusing this network's reads for
    // rate, unless the book is coming from this app's server for now.
    const stop = visiblePoll(read, BOOK_POLL_MS, {
      hold: () => Math.max(bookReadWait(feed, Date.now()), asksSigmaFirst(net) ? 0 : rateLimitedMs(net)),
    });
    return () => {
      ctl.abort();
      stop();
      offFeed();
      offConnection();
    };
  }, [coin]);
  return { book, failure };
}
