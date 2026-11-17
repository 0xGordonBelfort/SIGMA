"use client";

// useTokenChart — client hook that fetches the time-series chart
// data for a given mint from /api/launchpad/[mint]/chart and
// normalizes it into the same `chartSeries: number[]` shape the
// existing UI components consume.
//
// Two consumption patterns:
//   1. Cards on /dex + /launchpad already have a `chartSeries: number[]`
//      from the indexer-populated card data (today: empty array). We
//      can opportunistically fetch the live series and merge in.
//   2. The DEX right rail's pinned-token detail chart wants a bigger
//      ~80px chart — same hook, different bucket count.
//
// Polling
// -------
// `refreshMs` (default 30s) drives a setInterval polling refetch.
// We use a simple in-memory cache keyed by `mint:range:points` so
// multiple mounts of the same chart on one page (e.g. cue card +
// right-rail detail card) share a single fetch.
//
// No deps — just fetch + useEffect. Could swap to SWR / TanStack
// Query later but the surface is tiny enough that hand-rolling
// keeps the bundle lean.

import { useEffect, useRef, useState } from "react";
import { isValidMintParam } from "@/lib/launchpad/mintParam";
import { isFixtureMint } from "@/lib/launchpad/fixtureMint";

export type ChartRange =
  | "1m"
  | "5m"
  | "15m"
  | "30m"
  | "1h"
  | "4h"
  | "6h"
  | "24h"
  | "7d";

export interface TokenChartPoint {
  /** ISO timestamp. */
  t: string;
  /** Lamports-per-token × 1e12 (raw scale; unitless for plotting). */
  priceRaw: number;
}

export interface TokenChartSummary {
  firstPriceRaw: number | null;
  lastPriceRaw: number | null;
  volumeSol: number;
  tradeCount: number;
}

export interface TokenChartState {
  /** Empty until the first successful fetch lands. */
  points: TokenChartPoint[];
  /** Convenience — just the priceRaw values, in chart order. The
   *  card sparkline components consume this directly. */
  priceSeries: number[];
  summary: TokenChartSummary | null;
  loading: boolean;
  error: string | null;
}

interface UseTokenChartOpts {
  /** Base58 mint address. Pass null/undefined to disable the fetch
   *  (returns the empty state). */
  mint: string | null | undefined;
  /** Time window. Default "24h". */
  range?: ChartRange;
  /** Max bucket count. Default 48 (matches the existing sparkline
   *  geometry on the cue cards). */
  points?: number;
  /** Polling interval in milliseconds. 0 = no polling, only the
   *  initial fetch + manual refresh. */
  refreshMs?: number;
}

const EMPTY: TokenChartState = {
  points: [],
  priceSeries: [],
  summary: null,
  loading: false,
  error: null,
};

// Single shared cache so multiple mounts of the same chart share
// the underlying fetch. Keyed by mint:range:points; we cache the
// last known good payload + a timestamp so a stale chart still
// renders something while a refetch is in-flight.
interface CacheEntry {
  state: TokenChartState;
  fetchedAt: number;
}
const cache = new Map<string, CacheEntry>();

export function useTokenChart({
  mint,
  range = "24h",
  points = 48,
  refreshMs = 30_000,
}: UseTokenChartOpts): TokenChartState {
  // Only ids the chart route can answer: a base58 mint, a 0x address, or a
  // board fixture (answered with the empty shape). Anything else — e.g. a
  // `<chain>:<addr>` market key — is a guaranteed 400 BAD_MINT, re-fired on
  // every refresh tick (e2e N1), so it is treated like no mint at all.
  const chartable = !!mint && (isValidMintParam(mint) || isFixtureMint(mint));
  const cacheKey = chartable ? `${mint}:${range}:${points}` : null;
  const [state, setState] = useState<TokenChartState>(() => {
    if (!cacheKey) return EMPTY;
    return cache.get(cacheKey)?.state ?? { ...EMPTY, loading: true };
  });
  // Track the last fetch's abort controller so unmount / dependency
  // change cancels in-flight fetches and we don't setState on a
  // stale promise.
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!cacheKey || !mint) {
      setState(EMPTY);
      return;
    }

    let cancelled = false;

    async function fetchOnce() {
      // Mark loading only if we don't already have a cached payload;
      // a cached series + spinner overlay reads worse than just
      // serving the stale series.
      if (!cache.has(cacheKey!)) {
        setState((s) => ({ ...s, loading: true, error: null }));
      }
      const ctrl = new AbortController();
      abortRef.current?.abort();
      abortRef.current = ctrl;
      try {
        const res = await fetch(
          `/api/launchpad/${mint}/chart?range=${range}&points=${points}`,
          { signal: ctrl.signal, cache: "no-store" }
        );
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const body = (await res.json()) as {
          points?: TokenChartPoint[];
          summary?: TokenChartSummary;
        };
        if (cancelled) return;
        const next: TokenChartState = {
          points: body.points ?? [],
          priceSeries: (body.points ?? []).map((p) => p.priceRaw),
          summary: body.summary ?? null,
          loading: false,
          error: null,
        };
        cache.set(cacheKey!, { state: next, fetchedAt: Date.now() });
        setState(next);
      } catch (e) {
        if (cancelled) return;
        // Don't blow away the cached series on a transient error —
        // surface the error in state but keep the last-good points
        // so the chart stays visible. Aborts (DOMException) are
        // expected during dep changes and don't count as errors.
        if ((e as Error).name === "AbortError") return;
        setState((s) => ({
          ...s,
          loading: false,
          error: (e as Error).message,
        }));
      }
    }

    fetchOnce();

    if (refreshMs <= 0) {
      return () => {
        cancelled = true;
        abortRef.current?.abort();
      };
    }
    const iv = setInterval(fetchOnce, refreshMs);
    return () => {
      cancelled = true;
      clearInterval(iv);
      abortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mint, range, points, refreshMs]);

  return state;
}
