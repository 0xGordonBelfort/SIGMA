"use client";

// Real data for the expanded trade view's Holders / Trades / Stats / Callouts.
//
// Every row here comes from a real source:
//   • holders  → GET /api/launchpad/[mint]/holders  (on-chain getTokenLargestAccounts,
//                curve-vault excluded, ATA→owner resolved, owners→Sigma identities)
//   • trades   → GET /api/launchpad/[mint]/trades   (TokenTrade ∪ DexSwap)
//   • callouts → GET /api/callouts/by-mint          (the real Callout table)
//
// Fields with NO backing store are typed `null` so the render sites are forced
// to show "—" instead of a plausible-looking number. Specifically absent:
//   entry market cap, P&L, per-row hearts, per-row token-specific diamonds.
// See each route's header comment for why.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { tv2ShortAddr } from "./tokenContext";
// Demo stand-ins. Both helpers take the viewer's demo switch (null with it
// off — each hook reads useDemoMode() once and passes it) and are only
// consulted AFTER the real request has failed or come back empty, so the live
// data path and the switch-off render are untouched. See the module header in
// src/lib/terminal/demoTokenTables.ts for the coherence contract.
import {
  demoTokenHolders,
  demoTokenTrades,
} from "@/lib/terminal/demoTokenTables";
import { useDemoMode } from "@/components/beta/DemoModeContext";

/* ── formatting ───────────────────────────────────────────────────────────── */

/** 28_300_000 → "28.3M". */
export function tv2Compact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return n.toFixed(abs >= 1 ? 0 : 2);
}

function fmtUsd(n: number | null): string | null {
  if (n == null || !Number.isFinite(n)) return null;
  if (Math.abs(n) >= 1000) return `$${tv2Compact(n)}`;
  return `$${n.toFixed(2)}`;
}

function ago(iso: string): string {
  const s = Math.max(
    0,
    Math.floor((Date.now() - new Date(iso).getTime()) / 1000),
  );
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

/* ── shared fetch state ───────────────────────────────────────────────────── */

interface Fetched<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
}

// Several cards read the SAME endpoint (HoldersPanel + AuditCard both want
// holders; ChartSection + CalloutsCard both want callouts). Without coalescing
// each mount fires its own request — and the holders route is an on-chain RPC
// read, so duplicates cost real quota. One in-flight promise per URL, plus a
// short result TTL, collapses them.
const INFLIGHT = new Map<string, Promise<unknown>>();
const RESULT_TTL_MS = 15_000;
const RESULTS = new Map<string, { at: number; data: unknown }>();

function fetchShared<T>(url: string): Promise<T> {
  const cached = RESULTS.get(url);
  if (cached && Date.now() - cached.at < RESULT_TTL_MS) {
    return Promise.resolve(cached.data as T);
  }
  const existing = INFLIGHT.get(url);
  if (existing) return existing as Promise<T>;
  const p = fetch(url, { cache: "no-store" })
    .then(async (r) => {
      if (!r.ok) throw new Error(`${r.status}`);
      return (await r.json()) as T;
    })
    .then((data) => {
      // Sweep expired entries on every write. The TTL above is only consulted
      // on READ, so without this the map keeps a full response body (tape,
      // holder list, callouts) for every url — mint × window × limit — that
      // the tab ever fetched, forever. Cheap: the map is a handful of keys.
      const now = Date.now();
      for (const [k, v] of RESULTS) {
        if (now - v.at >= RESULT_TTL_MS) RESULTS.delete(k);
      }
      RESULTS.set(url, { at: now, data });
      return data;
    })
    .finally(() => {
      INFLIGHT.delete(url);
    });
  INFLIGHT.set(url, p);
  return p;
}

function useJson<T>(url: string | null): Fetched<T> & { reload: () => void } {
  const [state, setState] = useState<Fetched<T>>({
    data: null,
    loading: !!url,
    error: null,
  });
  const [nonce, setNonce] = useState(0);
  const reqRef = useRef(0);
  const reload = useCallback(() => {
    // Bypass the shared result cache on an explicit reload.
    if (url) RESULTS.delete(url);
    setNonce((n) => n + 1);
  }, [url]);

  useEffect(() => {
    if (!url) {
      setState({ data: null, loading: false, error: null });
      return;
    }
    const id = ++reqRef.current;
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null }));
    fetchShared<T>(url)
      .then((data) => {
        if (cancelled || id !== reqRef.current) return;
        setState({ data, loading: false, error: null });
      })
      .catch((e: unknown) => {
        if (cancelled || id !== reqRef.current) return;
        setState({
          data: null,
          loading: false,
          error: e instanceof Error ? e.message : "Request failed",
        });
      });
    return () => {
      cancelled = true;
    };
  }, [url, nonce]);

  return { ...state, reload };
}

/* ── demo deadline ────────────────────────────────────────────────────────── */

/**
 * Demo switch only: `true` once `ms` has elapsed since `key` last changed.
 *
 * WHY: the holders route is an on-chain RPC read. Against a fixture mint on a
 * demo box it does not 404 quickly — it hangs past 100s — so a fallback gated
 * purely on `!loading` never opens and the panel sits on "Reading holders from
 * chain…" forever. This gives the real request a couple of seconds to win and
 * then lets the stand-in through. Always false with the viewer's switch off,
 * so the panel keeps waiting on the real read exactly as it does without it.
 */
function useDemoDeadline(key: string, ms: number, demo: boolean): boolean {
  const [past, setPast] = useState(false);
  useEffect(() => {
    if (!demo || !key) return;
    setPast(false);
    const id = window.setTimeout(() => setPast(true), ms);
    return () => window.clearTimeout(id);
  }, [key, ms, demo]);
  return past;
}

/* ── holders ──────────────────────────────────────────────────────────────── */

export interface Tv2HolderRow {
  key: string;
  rank: number;
  /** Truncated OWNER wallet for display (not the token account). */
  wallet: string;
  fullWallet: string | null;
  handle: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  isDev: boolean;
  supply: string; // "2.83%"
  supplyPct: number;
  balance: string; // "28.3M"
  /** The same balance as a number of tokens, for a surface that prices it
   *  (the phone token page shows each holder's dollars: amount × price). */
  amount: number;
  /** The wallet's average entry ÷ the price of the launch's latest trade,
   *  replayed from the trade ledger by the holders route (0.5 = entered at
   *  half today's price). Null with no recorded buy still held. The phone
   *  token page turns it into an entry market cap and a move since entry. */
  entryRatio: number | null;
  /** Not filled here: the desktop table's own entry and P&L columns still
   *  read "—" (they could be worked out from entryRatio; not done). */
  entry: null;
  pnlUsd: null;
  pnlPct: null;
  hearts: null;
  diamonds: null;
}

interface HoldersResponse {
  top10Pct: number | null;
  holders: {
    rank: number;
    owner: string | null;
    tokenAccount: string;
    amount: number;
    pct: number;
    isDev: boolean;
    handle: string | null;
    displayName: string | null;
    avatarUrl: string | null;
    entryRatio?: number | null;
  }[];
  error?: string;
}

export function useTv2Holders(mint: string) {
  const { data, loading, error } = useJson<HoldersResponse>(
    mint ? `/api/launchpad/${encodeURIComponent(mint)}/holders` : null,
  );
  // The holders route 404s for every fixture mint (no TokenLaunch row on a
  // frozen DB), which renders as a permanently empty holders table under a
  // header that prints 188.4K holders. With the viewer's demo switch on,
  // substitute the board card's OWN top-10 split; null with it off → the
  // real (possibly empty) read.
  const demo = useDemoMode();
  const pastDeadline = useDemoDeadline(mint, 2_500, demo);
  const standIn = useMemo(
    () =>
      (!loading || pastDeadline) && !(data?.holders ?? []).length
        ? demoTokenHolders(mint, demo)
        : null,
    [mint, demo, loading, pastDeadline, data],
  );
  const source = standIn ?? data;
  const rows: Tv2HolderRow[] = useMemo(
    () =>
      (source?.holders ?? []).map((h) => ({
        key: h.tokenAccount,
        rank: h.rank,
        wallet: h.owner ? tv2ShortAddr(h.owner) : tv2ShortAddr(h.tokenAccount),
        fullWallet: h.owner,
        // The demo rows are raw wallets with no Sigma identity behind them —
        // the table then shows the address, never an invented @handle.
        handle: "handle" in h ? h.handle : null,
        displayName: "displayName" in h ? h.displayName : null,
        avatarUrl: "avatarUrl" in h ? h.avatarUrl : null,
        isDev: h.isDev,
        supply: `${h.pct.toFixed(2)}%`,
        supplyPct: h.pct,
        balance: tv2Compact(h.amount),
        amount: h.amount,
        // The demo rows carry none: they are not wallets with a ledger.
        entryRatio: "entryRatio" in h && typeof h.entryRatio === "number" && h.entryRatio > 0 ? h.entryRatio : null,
        entry: null,
        pnlUsd: null,
        pnlPct: null,
        hearts: null,
        diamonds: null,
      })),
    [source],
  );
  return {
    rows,
    top10Pct: source?.top10Pct ?? null,
    // A stand-in that is already on screen is not "still loading".
    loading: standIn ? false : loading,
    // An explicit chain error must not read as "no holders" — but a demo
    // stand-in supersedes the 404 that produced it.
    error: standIn ? null : (error ?? data?.error ?? null),
    // True when `rows` are the demo stand-in, not an on-chain read — the
    // panel's copy keys off this, never off the build flag.
    sample: standIn != null,
  };
}

/* ── trades + stats ───────────────────────────────────────────────────────── */

export interface Tv2TradeRow {
  key: string;
  side: "BUY" | "SELL";
  venue: "curve" | "amm";
  wallet: string;
  fullWallet: string;
  handle: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  /** The launch's creator wallet traded (the holders route's Dev rule). */
  isDev: boolean;
  amount: string; // "0.50 SOL"
  usd: string | null; // null when the SOL/USD oracle is down
  time: string;
  txHash: string;
  /** No per-trade social engagement store exists. */
  hearts: null;
  diamonds: null;
}

export interface Tv2Stats {
  buys: number;
  sells: number;
  buyers: number;
  sellers: number;
  volume: string | null;
  buyVol: string | null;
  sellVol: string | null;
  volumeSol: number;
  buySol: number;
  sellSol: number;
  /** Share of window volume that was buys, 0..100. Null when nothing traded. */
  buyVolPct: number | null;
}

interface TradesResponse {
  solUsd: number | null;
  trades: {
    id: string;
    venue: "curve" | "amm";
    side: "buy" | "sell";
    wallet: string;
    handle: string | null;
    displayName: string | null;
    avatarUrl: string | null;
    isDev?: boolean;
    sol: number;
    usd: number | null;
    tokens: number;
    priceUsd: number | null;
    txHash: string;
    at: string;
  }[];
  /** NULL when the tape is not indexed for this chain — Robinhood has no
   *  TokenTrade/DexSwap rows (see the route). The Stats card renders "—".
   *  It must NOT be typed non-null: the route already returned zeros for that
   *  case and the type said they were real. */
  stats: {
    buys: number;
    sells: number;
    buyers: number;
    sellers: number;
    buySol: number;
    sellSol: number;
    volumeSol: number;
    buyUsd: number | null;
    sellUsd: number | null;
    volumeUsd: number | null;
  } | null;
  /** Set when the tape cannot be served for this chain, naming why. */
  unsupported?: string;
}

/** @param window one of 5m | 1h | 6h | 24h | 7d | 30d | all — drives `stats`. */
export function useTv2Trades(mint: string, window = "24h", limit = 50) {
  const { data, loading, error } = useJson<TradesResponse>(
    mint
      ? `/api/launchpad/${encodeURIComponent(mint)}/trades?limit=${limit}&window=${encodeURIComponent(window)}`
      : null,
  );
  // Same posture as holders: the trades route 404s for fixture mints, so the
  // tape and the Stats card render "—" under a header that prints $142.00M of
  // 24h volume. The viewer's demo switch substitutes a tape whose volume is a
  // slice of that same figure; null with it off → the real (possibly empty)
  // read.
  const demo = useDemoMode();
  const pastDeadline = useDemoDeadline(mint, 2_500, demo);
  const standIn = useMemo(
    () =>
      (!loading || pastDeadline) && !(data?.trades ?? []).length
        ? demoTokenTrades(mint, demo, window, limit)
        : null,
    [mint, demo, window, limit, loading, pastDeadline, data],
  );
  const src = standIn ?? data;

  const rows: Tv2TradeRow[] = useMemo(
    () =>
      (src?.trades ?? []).map((t) => ({
        key: t.id,
        side: t.side === "buy" ? "BUY" : "SELL",
        venue: t.venue,
        wallet: tv2ShortAddr(t.wallet),
        fullWallet: t.wallet,
        // Demo tape rows are bare wallets — no invented Sigma identities.
        handle: "handle" in t ? t.handle : null,
        displayName: "displayName" in t ? t.displayName : null,
        avatarUrl: "avatarUrl" in t ? t.avatarUrl : null,
        isDev: "isDev" in t ? !!t.isDev : false,
        // USD-first: the tape prints dollars; withheld ("—") when the
        // oracle couldn't price the row — never the SOL figure.
        amount: fmtUsd(t.usd) ?? "—",
        usd: fmtUsd(t.usd),
        time: ago(t.at),
        txHash: t.txHash,
        hearts: null,
        diamonds: null,
      })),
    [src],
  );

  const s = src?.stats;
  const totalSol = s ? s.volumeSol : 0;
  const stats: Tv2Stats | null = s
    ? {
        buys: s.buys,
        sells: s.sells,
        buyers: s.buyers,
        sellers: s.sellers,
        volume: fmtUsd(s.volumeUsd) ?? "—",
        buyVol: fmtUsd(s.buyUsd) ?? "—",
        sellVol: fmtUsd(s.sellUsd) ?? "—",
        volumeSol: s.volumeSol,
        buySol: s.buySol,
        sellSol: s.sellSol,
        buyVolPct: totalSol > 0 ? (s.buySol / totalSol) * 100 : null,
      }
    : null;

  return {
    rows,
    stats,
    solUsd: src?.solUsd ?? null,
    loading: standIn ? false : loading,
    error: standIn ? null : error,
    // True when the tape and `stats` are the demo stand-in, not indexed
    // trades.
    sample: standIn != null,
  };
}

/* ── callouts ─────────────────────────────────────────────────────────────── */

export interface Tv2CalloutRow {
  key: string;
  handle: string;
  name: string;
  avatarUrl: string | null;
  time: string;
  /** Raw ISO call time — the chart maps this onto a candle. */
  calledAtIso: string;
  /** Market cap at call time — real, captured by POST /api/callouts. */
  price: string | null;
  /** Same value, unformatted, for chart math. */
  calledAtMcUsd: number | null;
  /** Multiple since the call. Null when the live cap is unknown. */
  mult: string | null;
  /** The token's CURRENT market cap, formatted — where it sits now, against
   *  the `price` it was called at. Null when the oracle has no price. */
  currentPrice: string | null;
  /** Display label for the token that was called (Callout.subjectName). The
   *  card names WHICH token a call is about — load-bearing in the recent feed,
   *  where consecutive rows can be different tokens. */
  subjectName: string | null;
  /** The called token's artwork, for the card's leading graphic. Null → the
   *  card draws a lettered tile rather than a broken image. */
  tokenImageUrl: string | null;
  /** The called token's display NAME — the card's main title. Null when the
   *  launch row is gone; the card then falls back to the ticker. */
  tokenName: string | null;
  /** Its ticker, set beside the name in a muted tone. */
  tokenTicker: string | null;
  /** Raw current market cap (USD) — the display strings above are formatted,
   *  and the Call composer's subject needs the REAL figure or none. */
  currentMcUsd: number | null;
  /** Mint of the CALLED token — the row's identity, and the only thing a
   *  click can safely act on. Ticker is not a key: two launches can share
   *  one, and charting the wrong "$X" under a bolt armed to buy it is the
   *  failure this field exists to prevent. Null when the wire omits it,
   *  which makes the row non-interactive rather than a guess. */
  mint: string | null;
  /** Not served: greenDiamonds is private and not token-specific. */
  diamonds: null;
  /** The caller's quote/thesis from the quote-first call composer
   *  (Callout.quote) — null for legacy quote-less calls. */
  note: string | null;
  /** Baseline heart count (Callout.heartCount / the demo seed) — null only
   *  when the wire predates the field. The panel lays the reader's own tap
   *  on top optimistically. */
  hearts: number | null;
}

interface CalloutsResponse {
  callouts: {
    id: string;
    handle: string;
    name: string;
    avatarUrl: string | null;
    calledAt: string;
    calledAtMarketCapUsd: number | null;
    currentMarketCapUsd?: number | null;
    multiple: number | null;
    quote?: string | null;
    subjectName?: string | null;
    tokenImageUrl?: string | null;
    tokenName?: string | null;
    tokenTicker?: string | null;
    mint?: string | null;
    heartCount?: number | null;
  }[];
}

/** Map the wire shape both callout endpoints share into the table row.
 *  Extracted so by-mint and the recent feed cannot drift — they return
 *  identical field names precisely so ONE renderer serves both. */
function toCalloutRows(data: CalloutsResponse | null | undefined): Tv2CalloutRow[] {
  return (data?.callouts ?? []).map((c) => ({
    key: c.id,
    handle: c.handle,
    name: c.name,
    avatarUrl: c.avatarUrl,
    time: ago(c.calledAt),
    calledAtIso: c.calledAt,
    price:
      c.calledAtMarketCapUsd != null
        ? `$${tv2Compact(c.calledAtMarketCapUsd)}`
        : null,
    calledAtMcUsd: c.calledAtMarketCapUsd,
    mult: c.multiple != null ? `${c.multiple.toFixed(1)}x` : null,
    currentPrice:
      c.currentMarketCapUsd != null
        ? `$${tv2Compact(c.currentMarketCapUsd)}`
        : null,
    subjectName: c.subjectName ?? null,
    tokenImageUrl: c.tokenImageUrl ?? null,
    tokenName: c.tokenName ?? null,
    tokenTicker: c.tokenTicker ?? c.subjectName ?? null,
    currentMcUsd: c.currentMarketCapUsd ?? null,
    mint: c.mint ?? null,
    diamonds: null,
    note: c.quote ?? null,
    hearts: c.heartCount ?? null,
  }));
}

/**
 * Callouts for ONE token, or the RECENT feed across every token when `mint`
 * is null (founder 2026-08-16: the DEX drawer's panel is contextual with a
 * chart open and still useful when browsing).
 *
 * ⚠️ ONE HOOK, TWO URLS — not two hooks. The endpoints return the same shape
 * by design, so the only thing that varies is which URL is fetched; splitting
 * them would duplicate the mapper and let the two views of the same data
 * drift. Passing `""`/null is a deliberate mode, not a missing argument.
 */
export function useTv2CalloutsFeed(mint: string | null) {
  const { data, loading, error } = useJson<CalloutsResponse>(
    mint
      ? `/api/callouts/by-mint?mint=${encodeURIComponent(mint)}`
      : `/api/callouts?limit=24`,
  );
  const rows = useMemo(() => toCalloutRows(data), [data]);
  return { rows, loading, error };
}

export function useTv2Callouts(mint: string) {
  const { data, loading, error, reload } = useJson<CalloutsResponse>(
    mint ? `/api/callouts/by-mint?mint=${encodeURIComponent(mint)}` : null,
  );
  const rows: Tv2CalloutRow[] = useMemo(
    () =>
      (data?.callouts ?? []).map((c) => ({
        key: c.id,
        handle: c.handle,
        name: c.name,
        avatarUrl: c.avatarUrl,
        time: ago(c.calledAt),
        calledAtIso: c.calledAt,
        price:
          c.calledAtMarketCapUsd != null
            ? `$${tv2Compact(c.calledAtMarketCapUsd)}`
            : null,
        calledAtMcUsd: c.calledAtMarketCapUsd,
        mult: c.multiple != null ? `${c.multiple.toFixed(1)}x` : null,
        currentPrice:
          c.currentMarketCapUsd != null
            ? `$${tv2Compact(c.currentMarketCapUsd)}`
            : null,
        subjectName: c.subjectName ?? null,
        tokenImageUrl: c.tokenImageUrl ?? null,
        tokenName: c.tokenName ?? null,
        tokenTicker: c.tokenTicker ?? c.subjectName ?? null,
        currentMcUsd: c.currentMarketCapUsd ?? null,
        mint: c.mint ?? null,
        diamonds: null,
        note: c.quote ?? null,
        hearts: c.heartCount ?? null,
      })),
    [data],
  );
  // `reload`: a just-posted thesis (beta item 27) re-reads the list.
  return { rows, loading, error, reload };
}
