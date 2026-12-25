"use client";

// useWorkspaceTokens — ONE fetch + ONE poller shared by every panel in the
// center dock, however many panels are showing a token list.
//
// SOURCE (founder 2026-08-27): REAL multi-chain market data from
// /api/market-tokens, which serves the MarketToken table the DexScreener
// sync sweep materializes. Solana + Base + BNB, real price / market cap /
// 24h volume / 24h change / liquidity.
//
// FIXTURE FALLBACK (founder-requested), FOR A VIEWER WITH THE DEMO SWITCH ON
// ONLY: when the API is unreachable or has no rows, the board falls back to
// the existing FAKE_SIGMA_LAUNCHES so the tab is never a blank rectangle
// while the sweep is down. Every fallback row carries `sample: true` and the
// UI LABELS it — a fixture that looks like live market data is worse than an
// empty panel, so the fallback is always visibly a fallback. With the switch
// off the panels show their own honest empty / failed states instead.
//
// Module-scoped rather than per-hook: the workspace can put four panels on
// screen and a naive per-panel fetch would quadruple upstream load for
// data that is identical in every panel. The module store therefore holds
// REAL rows only — it outlives any one viewer's render — and the fixtures
// are applied in the hook, per viewer.

import { useEffect, useMemo, useState } from "react";
import { liveFairLaunches } from "@/components/launchpad/fakeLaunches";
import { useDemoMode } from "@/components/beta/DemoModeContext";

export type BoardToken = {
  /** `chain:address` — stable identity across chains. */
  key: string;
  chain: string;
  chainLabel: string;
  tokenAddress: string;
  symbol: string;
  name: string;
  imageUrl: string | null;
  /** The pair page on the source DEX aggregator. */
  dexUrl: string | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
  liquidityUsd: number | null;
  change24hPct: number | null;
  /** When the PAIR was created on its venue, ISO-8601, or null.
   *
   *  REAL and it always was: MarketToken.pairCreatedAt is written by the
   *  DexScreener sweep and /api/market-tokens has served it since it was
   *  written (route.ts:94). This mapper simply used to throw it away — the
   *  field was absent from `ApiToken` below, so the "New pairs" ordering the
   *  founder asked for in 2026-10-09 had no source for no reason. Nothing
   *  upstream changed to make it available; it was already there.
   *
   *  Null is COMMON, not exceptional — DexScreener omits it for plenty of
   *  pairs. The New pairs view therefore drops null rows rather than sorting
   *  them to one end, because a pair with no creation time is not "old" and
   *  is not "new": it is unknown, and the board does not guess. */
  pairCreatedAt: string | null;
  /** Came from the fixture fallback, NOT from live market data. */
  sample: boolean;
  /* ── THE REST OF THE FEED'S ROW, for the phone homepage's Filters sheet ──
     (feed/home/homeFilters, founder 2026-12-22). /api/market-tokens has
     always served these; the mapper below dropped them because no board here
     read them. They are what Sigma Filters needs to judge a row the way the
     DEX board does (the venue for Launchpad, the pool's quote, the 24h trade
     count) and what the sheet's Sort by window reads (volume and move over
     5m / 1h / 6h). OPTIONAL: absent on every row not built from the feed (the
     fixture fallback, a stock, a launch), and absent means UNKNOWN, never 0. */
  dexId?: string | null;
  quoteSymbol?: string | null;
  quoteAddress?: string | null;
  txns24h?: number | null;
  volume5mUsd?: number | null;
  volume1hUsd?: number | null;
  volume6hUsd?: number | null;
  change5mPct?: number | null;
  change1hPct?: number | null;
  change6hPct?: number | null;
};

export type TokensSnapshot = {
  /** The board: one row per ticker, its biggest market. */
  rows: BoardToken[];
  /** Every row the feed has, the other chains' tokens of a ticker with them:
   *  what a pasted contract address is looked for in (the phone's search for a
   *  token to link). No board draws it. */
  every: BoardToken[];
  loading: boolean;
  /** The last fetch failed. Rows may still be populated from before. */
  failed: boolean;
  /** A response has landed at least once. */
  loaded: boolean;
  /** Rows are fixtures, not live data. Drives the "Sample data" banner.
   *  In the module store it means "no live rows" (its `rows` are then `[]`);
   *  the hook fills the fixtures in for a viewer with the demo switch on and
   *  clears the flag for everyone else. */
  usingFallback: boolean;
  /** Live rows exist but the sync sweep has gone quiet. */
  stale: boolean;
  syncedAt: string | null;
};

const POLL_MS = 30_000;

const CHAIN_LABEL: Record<string, string> = {
  solana: "Solana",
  base: "Base",
  bsc: "BNB",
  // The launch-fixture vocabulary says "bnb" where the vendor says "bsc";
  // fallbackRows() indexes this map with the fixture's word.
  bnb: "BNB",
  ethereum: "Ethereum",
  hyperevm: "Hyperliquid",
  robinhood: "Robinhood",
};

let snapshot: TokensSnapshot = {
  rows: [],
  every: [],
  loading: true,
  failed: false,
  loaded: false,
  usingFallback: false,
  stale: false,
  syncedAt: null,
};

const subscribers = new Set<(s: TokensSnapshot) => void>();
let timer: number | null = null;
let inFlight = false;

function emit(next: Partial<TokensSnapshot>) {
  snapshot = { ...snapshot, ...next };
  subscribers.forEach((fn) => fn(snapshot));
}

/** The fixture fallback, mapped into the board shape and MARKED. It is
 *  never silently mixed with live rows — the sweep either supplied the
 *  whole board or none of it. `[]` unless `demo` (the viewer's switch). */
function fallbackRows(demo: boolean): BoardToken[] {
  return liveFairLaunches(demo).map((l) => ({
    key: `sample:${l.mint}`,
    chain: l.chain ?? "solana",
    chainLabel: CHAIN_LABEL[l.chain ?? "solana"] ?? "Solana",
    tokenAddress: l.mint,
    symbol: l.ticker,
    name: l.name,
    imageUrl: l.logoUrl ?? null,
    dexUrl: null,
    priceUsd: l.priceUsd ?? null,
    marketCapUsd: l.marketCapUsd ?? null,
    volume24hUsd: l.volumeUsd24h ?? null,
    liquidityUsd: null,
    change24hPct: l.change24h ?? null,
    // FakeSigmaLaunch carries `launchedAt`, which is when the LAUNCH opened
    // on Sigma — not when a pair was created on an external venue. Mapping
    // one onto the other would put fixture launch dates into a column that
    // claims to describe DEX pair creation, so the fallback declares null and
    // the New pairs view correctly shows nothing while the sweep is down.
    pairCreatedAt: null,
    sample: true,
  }));
}

type ApiToken = {
  chain: string;
  tokenAddress: string;
  symbol: string;
  name: string;
  imageUrl: string | null;
  dexUrl: string | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
  liquidityUsd: number | null;
  change24hPct: number | null;
  /** ISO-8601 or null. Served by /api/market-tokens (route.ts:94); this
   *  declaration is what was missing, not the data. */
  pairCreatedAt: string | null;
  // Served by the same route and kept for the phone Filters sheet (see the
  // note on BoardToken). Optional here too: an older cached response has none.
  dexId?: string | null;
  quoteSymbol?: string | null;
  quoteAddress?: string | null;
  txns24h?: number | null;
  volume5mUsd?: number | null;
  volume1hUsd?: number | null;
  volume6hUsd?: number | null;
  change5mPct?: number | null;
  change1hPct?: number | null;
  change6hPct?: number | null;
};

/** Two chains' readings of one coin differ by less than this. */
const SAME_COIN = 0.05;

/** Is `a` the market a ticker means, rather than `b`? */
export function outranks(
  a: Pick<BoardToken, "marketCapUsd" | "liquidityUsd">,
  b: Pick<BoardToken, "marketCapUsd" | "liquidityUsd">
): boolean {
  const [x, y] = [a.marketCapUsd ?? -1, b.marketCapUsd ?? -1];
  return x > 0 && y > 0 && Math.abs(x - y) <= SAME_COIN * Math.max(x, y)
    ? (a.liquidityUsd ?? 0) > (b.liquidityUsd ?? 0)
    : x > y;
}

async function load() {
  if (inFlight) return;
  inFlight = true;
  emit({ loading: true });
  try {
    // No `limit` — the Live Tokens board shows everything the sweep has.
    const res = await fetch("/api/market-tokens", {
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as {
      tokens?: ApiToken[];
      stale?: boolean;
      syncedAt?: string | null;
      error?: string;
    };
    if (data.error) throw new Error(data.error);

    const rows = (data.tokens ?? []).map<BoardToken>((t) => ({
      key: `${t.chain}:${t.tokenAddress}`,
      chain: t.chain,
      chainLabel: CHAIN_LABEL[t.chain] ?? t.chain,
      tokenAddress: t.tokenAddress,
      symbol: t.symbol,
      name: t.name,
      imageUrl: t.imageUrl,
      dexUrl: t.dexUrl,
      priceUsd: t.priceUsd,
      marketCapUsd: t.marketCapUsd,
      volume24hUsd: t.volume24hUsd,
      liquidityUsd: t.liquidityUsd,
      change24hPct: t.change24hPct,
      // `?? null` rather than a bare read: an older cached response (or any
      // future caller that drops the field) must land as null, not undefined,
      // because the New pairs view tests for a parseable date and `undefined`
      // would widen the field's type for every consumer of BoardToken.
      pairCreatedAt: t.pairCreatedAt ?? null,
      sample: false,
      dexId: t.dexId ?? null,
      quoteSymbol: t.quoteSymbol ?? null,
      quoteAddress: t.quoteAddress ?? null,
      txns24h: t.txns24h ?? null,
      volume5mUsd: t.volume5mUsd ?? null,
      volume1hUsd: t.volume1hUsd ?? null,
      volume6hUsd: t.volume6hUsd ?? null,
      change5mPct: t.change5mPct ?? null,
      change1hPct: t.change1hPct ?? null,
      change6hPct: t.change6hPct ?? null,
    }));

    // ── ONE ROW PER TICKER, ACROSS ALL CHAINS ──
    //
    // The ingest already keeps one contract per (chain, ticker). That was
    // enough while a chain badge sat on every row: two "cbBTC" lines read as
    // Solana's and Base's. With the badge gone (founder 2026-08-28 — "you
    // don't care what chain the token is on"), the same two rows are
    // indistinguishable except by their figures, which reads as a bug rather
    // than as two markets.
    //
    // So the board collapses by ticker too, keeping the LARGEST market cap —
    // the same tie-break the per-chain dedupe uses, and the one that answers
    // "which cbBTC did you mean?" the way a reader expects.
    //
    // A coin on several chains has ONE market cap on all of them, a hair apart
    // with each pool's price (founder, 2026-12-25: a market cap is the whole
    // coin's). Its row is then the chain it trades most on: SOL is Solana's.
    //
    // ⚠️ CONSEQUENCE FOR THE "NEW PAIRS" VIEW (2026-10-09). The tie-break is
    // market cap, NOT pairCreatedAt — so when one ticker trades on two
    // chains, New pairs shows the creation time of the BIGGER market, which
    // may be the older of the two pairs. That is deliberate rather than
    // overlooked: changing the tie-break per view would make the same ticker
    // resolve to different rows on different chips, and two rows that differ
    // only by their figures is exactly what the collapse exists to remove.
    // The board is "the newest pair among the markets we show", and the
    // alternative is a second, chip-specific dedupe nobody can keep in step.
    const byTicker = new Map<string, BoardToken>();
    for (const r of rows) {
      const k = r.symbol.toUpperCase();
      const prev = byTicker.get(k);
      if (!prev || outranks(r, prev)) byTicker.set(k, r);
    }
    const deduped = [...byTicker.values()];

    if (deduped.length === 0) {
      // No live rows yet (sweep never ran, or it is down). The hook shows
      // the labelled fixtures rather than an empty tab — to a viewer with
      // the demo switch on; the store itself stays real-only.
      emit({
        rows: [],
        every: [],
        usingFallback: true,
        stale: true,
        failed: false,
        loaded: true,
        loading: false,
        syncedAt: null,
      });
      return;
    }

    emit({
      rows: deduped,
      every: rows,
      usingFallback: false,
      stale: !!data.stale,
      syncedAt: data.syncedAt ?? null,
      failed: false,
      loaded: true,
      loading: false,
    });
  } catch (err) {
    console.error("[creators workspace] market tokens load failed:", err);
    // A failed POLL must never blank a populated board. Only fall back to
    // fixtures (in the hook, demo switch on) if we have nothing live to show.
    if (snapshot.rows.length === 0) {
      emit({
        rows: [],
        every: [],
        usingFallback: true,
        stale: true,
        failed: true,
        loaded: true,
        loading: false,
      });
    } else {
      emit({ failed: true, loading: false });
    }
  } finally {
    inFlight = false;
  }
}

function onVisible() {
  if (!document.hidden) void load();
}

function start() {
  if (timer !== null) return;
  void load();
  timer = window.setInterval(() => {
    if (document.hidden) return;
    void load();
  }, POLL_MS);
  document.addEventListener("visibilitychange", onVisible);
}

function stop() {
  if (timer === null) return;
  window.clearInterval(timer);
  timer = null;
  document.removeEventListener("visibilitychange", onVisible);
}

export function useWorkspaceTokens(): TokensSnapshot & { reload: () => void } {
  // The viewer's demo switch — the fixture fallback follows it.
  const demo = useDemoMode();
  const [state, setState] = useState<TokensSnapshot>(snapshot);
  useEffect(() => {
    subscribers.add(setState);
    setState(snapshot);
    start();
    return () => {
      subscribers.delete(setState);
      if (subscribers.size === 0) stop();
    };
  }, []);
  // Memoised so the panels' own memos over `rows` stay stable across renders.
  const fallback = useMemo(
    () => (state.usingFallback && demo ? fallbackRows(demo) : null),
    [state.usingFallback, demo]
  );
  const reload = () => void load();
  if (!state.usingFallback) return { ...state, reload };
  // No live rows. Switch on: the labelled fixtures. Switch off: the real empty
  // board — nothing on it is sample data, and with no live rows nothing can
  // be stale either, so the panels' own empty / failed states speak.
  return fallback
    ? { ...state, rows: fallback, reload }
    : { ...state, usingFallback: false, stale: false, reload };
}
