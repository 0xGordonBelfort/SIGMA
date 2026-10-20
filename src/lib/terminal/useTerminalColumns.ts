"use client";

// useTerminalColumns — the board's data entry point. Returns the three
// lifecycle columns of TerminalEntry plus a loading flag, sourced from
// whichever backend the env flag selects:
//
//   • mock → resolved synchronously on first render (no flicker, no fetch).
//     Only with the viewer's demo switch on: the mock source is a dev opt-in
//     that fills the board with fixtures, so a switch-off viewer reads live.
//   • live → seeded empty, then filled by a fetch effect; refetched when
//     the tab changes, on an explicit refresh() (the error row's Retry),
//     and on a 45s interval while the tab is visible so prices/market caps
//     don't sit stale forever. In-flight requests are aborted on tab
//     switch/unmount. A failed fetch sets `error` (keeping any previously
//     loaded columns) so the board can render an error + retry row instead
//     of the indistinguishable "Nothing here yet." empty state.
//
// Because both paths yield the identical Record<TerminalBucket,
// TerminalEntry[]> shape, the board renders the same regardless of source.

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  TerminalBucket,
  TerminalEntry,
  TerminalTab,
} from "@/components/launchpad/terminalData";
import {
  fetchLiveTerminalColumns,
  getMockTerminalColumns,
  isLiveTerminal,
} from "./source";
import { useDemoMode } from "@/components/beta/DemoModeContext";

export type TerminalColumns = Record<TerminalBucket, TerminalEntry[]>;

/** True when the live feed answered but had nothing in it. */
function isEmptyColumns(c: TerminalColumns): boolean {
  return c.new.length + c.mid.length + c.graduated.length === 0;
}

/**
 * Demo stand-in for a live board that answered with nothing (or could not be
 * reached at all).
 *
 * WHY: the board's source flag is `live` in this environment
 * (NEXT_PUBLIC_TERMINAL_DATA_SOURCE=live) and /api/terminal/board answers
 * `{ tokens: [] }` off a frozen, empty TokenLaunch table — so all three
 * board tabs render "Nothing here yet." over the whole primary DEX surface.
 *
 * The live path is UNCHANGED: a feed with even one token still renders that
 * token and nothing else. This only substitutes for a board that would
 * otherwise be blank, and only with the viewer's demo switch on. With it off
 * this returns null and the board keeps its honest empty / error state.
 */
function demoFallbackColumns(
  tab: TerminalTab,
  demo: boolean
): TerminalColumns | null {
  if (!demo) return null;
  const cols = getMockTerminalColumns(tab);
  return isEmptyColumns(cols) ? null : cols;
}

/** Refetch cadence while the board is open + visible (live source only). */
const REFRESH_MS = 45_000;

/**
 * WHERE THE ROWS ON SCREEN ACTUALLY CAME FROM. The board previously had no
 * way to say this, and the demo stand-in cleared the error latch on an
 * outage — so "the market is empty", "the indexer is down" and "the board
 * is healthy" all rendered as the same fully-populated screen, to the
 * operator as much as to the user. The stand-in stays (it is deliberate);
 * what changes is that it now announces itself.
 */
export type TerminalDataState =
  | "live" // real rows straight off the feed
  | "demo-empty" // feed answered fine, had nothing → demo stand-in
  | "demo-outage" // feed FAILED → demo stand-in (was indistinguishable)
  | "error"; // feed failed and no stand-in (production posture)

export interface UseTerminalColumnsResult {
  columns: TerminalColumns;
  loading: boolean;
  /** The last live fetch failed (previously loaded columns are kept).
   *  Stays TRUE even when the demo stand-in supplies the rows — see
   *  `dataState` for which of the two outage shapes is on screen. */
  error: boolean;
  /** Provenance of `columns`. Drives the board's demo/outage chip. */
  dataState: TerminalDataState;
  /** Manual refetch — wired to the board's error-row Retry button. */
  refresh: () => void;
  /** Active source, handy for a dev badge ("mock" vs "live"). */
  source: "mock" | "live";
}

export function useTerminalColumns(tab: TerminalTab): UseTerminalColumnsResult {
  // The viewer's demo switch (pinned for the page). It gates both fixture
  // paths: the stand-in below and the mock source itself.
  const demo = useDemoMode();
  const mock = !isLiveTerminal && demo;
  // Mock resolves immediately so the board is populated on first paint.
  const [columns, setColumns] = useState<TerminalColumns>(() =>
    mock ? getMockTerminalColumns(tab) : { new: [], mid: [], graduated: [] }
  );
  const [loading, setLoading] = useState<boolean>(!mock);
  const [error, setError] = useState(false);
  // "live" = nothing anomalous known yet. The pure-mock source never leaves
  // this value, and the board suppresses the chip for it anyway via `source`.
  const [dataState, setDataState] = useState<TerminalDataState>("live");
  // Bumped by refresh() and the visibility-gated interval to refetch.
  const [nonce, setNonce] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (mock) {
      // Mock: re-resolve synchronously when the tab changes.
      setColumns(getMockTerminalColumns(tab));
      setLoading(false);
      return;
    }

    // Live: fetch for the active tab, aborting any prior in-flight request.
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);

    fetchLiveTerminalColumns(tab, ctrl.signal)
      .then((cols) => {
        if (ctrl.signal.aborted) return;
        // A live feed with rows always wins. An EMPTY live feed falls back
        // to the demo board (the viewer's demo switch only; null otherwise →
        // unchanged).
        const fallback = isEmptyColumns(cols)
          ? demoFallbackColumns(tab, demo)
          : null;
        setColumns(fallback ?? cols);
        setDataState(fallback ? "demo-empty" : "live");
        setError(false);
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted || (err as Error)?.name === "AbortError") return;
        console.warn(
          "[terminal] live board fetch failed:",
          err instanceof Error ? err.message : err
        );
        // Same posture on an outage: the demo switch shows the demo board,
        // everyone else keeps the error + Retry row.
        //
        // The error latch is NOT cleared when the stand-in fills in. It used
        // to be, which is what made a dead board endpoint render as a healthy
        // full board with no signal anywhere — the 45s refresh could then fail
        // forever in silence. The rows are still shown; `dataState` is what
        // tells the board (and the operator) they are a stand-in for an
        // outage rather than the market.
        const fallback = demoFallbackColumns(tab, demo);
        if (fallback) {
          setColumns(fallback);
          setDataState("demo-outage");
        } else {
          setDataState("error");
        }
        setError(true);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });

    return () => ctrl.abort();
  }, [tab, nonce, mock, demo]);

  // Background refresh — only while the browser tab is visible, so a
  // backgrounded board doesn't burn indexer quota.
  useEffect(() => {
    if (mock) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") setNonce((n) => n + 1);
    }, REFRESH_MS);
    return () => window.clearInterval(id);
  }, [mock]);

  return {
    columns,
    loading,
    error,
    dataState,
    refresh,
    source: mock ? "mock" : "live",
  };
}
