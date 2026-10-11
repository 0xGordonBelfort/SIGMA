"use client";

// useWorkspaceTokens — ONE fetch + ONE poller shared by every panel in the
// center dock, however many panels are showing a token list.
//
// SOURCE (founder 2026-08-27): REAL multi-chain market data from
// /api/market-tokens, which serves the MarketToken table the DexScreener
// sync sweep materializes. Solana + Base + BNB, real price / market cap /
// 24h volume / 24h change / liquidity.
//
// FIXTURE FALLBACK (founder-requested): when the API is unreachable or has
// no rows, the board falls back to the existing FAKE_SIGMA_LAUNCHES so the
// tab is never a blank rectangle while the sweep is down. Every fallback
// row carries `sample: true` and the UI LABELS it — a fixture that looks
// like live market data is worse than an empty panel, so the fallback is
// always visibly a fallback.
//
// Module-scoped rather than per-hook: the workspace can put four panels on
// screen and a naive per-panel fetch would quadruple upstream load for
// data that is identical in every panel.

import { useEffect, useState } from "react";
import { liveFairLaunches } from "@/components/launchpad/fakeLaunches";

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
  /** Came from the fixture fallback, NOT from live market data. */
  sample: boolean;
};

export type TokensSnapshot = {
  rows: BoardToken[];
  loading: boolean;
  /** The last fetch failed. Rows may still be populated from before. */
  failed: boolean;
  /** A response has landed at least once. */
  loaded: boolean;
  /** Rows are fixtures, not live data. Drives the "Sample data" banner. */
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
 *  whole board or none of it. */
function fallbackRows(): BoardToken[] {
  return liveFairLaunches().map((l) => ({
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
};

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
      sample: false,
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
    const byTicker = new Map<string, BoardToken>();
    for (const r of rows) {
      const k = r.symbol.toUpperCase();
      const prev = byTicker.get(k);
      if (!prev || (r.marketCapUsd ?? -1) > (prev.marketCapUsd ?? -1)) {
        byTicker.set(k, r);
      }
    }
    const deduped = [...byTicker.values()];

    if (deduped.length === 0) {
      // No live rows yet (sweep never ran, or it is down). Show the
      // labelled fixtures rather than an empty tab.
      emit({
        rows: fallbackRows(),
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
    // fixtures if we have nothing at all to show.
    if (snapshot.rows.length === 0) {
      emit({
        rows: fallbackRows(),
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
  return { ...state, reload: () => void load() };
}
