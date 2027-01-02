"use client";

// useTerminalColumns — the board's data entry point. Returns the three
// lifecycle columns of TerminalEntry plus a loading flag, sourced from
// whichever backend the env flag selects:
//
//   • mock → resolved synchronously on first render (no flicker, no fetch).
//     Only with the viewer's demo switch on: the mock source is a dev opt-in
//     that fills the board with fixtures, so a switch-off viewer reads live.
//   • live → seeded empty (or, for a surface that opts in, from a FRESH last
//     good board — lastLiveBoard below), then filled by a fetch effect;
//     refetched when the tab changes, on an explicit refresh() (the error
//     row's Retry), and on a 45s interval while the tab is visible so
//     prices/market caps don't sit stale forever. In-flight requests are
//     aborted on tab switch/unmount. A failed fetch sets `error` (keeping any
//     previously loaded columns) so the board can render an error + retry row
//     instead of the indistinguishable "Nothing here yet." empty state.
//
// Because both paths yield the identical Record<TerminalBucket,
// TerminalEntry[]> shape, the board renders the same regardless of source.

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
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
 * THE LAST GOOD LIVE BOARD, per tab and demo state, for the page's lifetime —
 * a BRIDGE ACROSS A REMOUNT for the surfaces that opt in (seedFromLastGood),
 * which today is only the trending carousel.
 *
 * WHY: the live path seeds EMPTY on every mount, and the carousels remount
 * all the time — every Terminal tab mounts its own, and the Creators tab's
 * communities hub mounts its own only once the hub's data has arrived. Each
 * remount painted an empty 66px strip that grew to 168px a round trip later
 * and pushed everything below it down (measured on the Creators tab,
 * 2026-11-24). An opted-in mount now paints the board as it was moments ago
 * and refreshes it at once, exactly like the 45s interval refresh does.
 *
 * WHY ONLY A BRIDGE, AND ONLY OPT-IN (review, 2026-11-24): a kept board must
 * never stand in for a READ. The Terminal board does not opt in: its outage
 * signal is an EMPTY column (the "Couldn't load live tokens." + Retry row), so
 * a seeded board would show hours-old rows as live through an outage — the
 * failure commit e793582f fixed. And an opted-in seed is (1) only offered
 * while younger than SEED_MAX_AGE_MS, and (2) PROVISIONAL: if the first read
 * after it fails with no demo stand-in, it is dropped and the surface falls
 * back to what it showed before this existed.
 *
 * Only a successful read is kept (an outage never replaces it), keyed with the
 * demo switch so a stand-in board can never seed a switch-off viewer. Module
 * scope: a hard reload starts empty again, and the server (which never runs
 * the effects that fill it) always renders the empty seed.
 */
const lastLiveBoard = new Map<
  string,
  { columns: TerminalColumns; dataState: TerminalDataState; at: number }
>();
const boardKey = (tab: TerminalTab, demo: boolean) => `${tab}|${demo ? "demo" : "live"}`;
/** Two refresh periods: a board any mounted surface has been keeping current. */
const SEED_MAX_AGE_MS = 2 * REFRESH_MS;
const emptyColumns = (): TerminalColumns => ({ new: [], mid: [], graduated: [] });
const never = () => () => {};
/** That board while it is fresh, for one look at a launch: no read of its own. */
export function lastBoard(tab: TerminalTab, demo: boolean): TerminalColumns | null {
  const kept = lastLiveBoard.get(boardKey(tab, demo));
  return kept && Date.now() - kept.at < SEED_MAX_AGE_MS ? kept.columns : null;
}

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

export function useTerminalColumns(
  tab: TerminalTab,
  options?: {
    /** Start from this page's last good board for the tab, if it is fresh,
     *  instead of empty (see lastLiveBoard). For a surface with no outage
     *  signal of its own to lose — the trending carousel — never the board. */
    seedFromLastGood?: boolean;
  }
): UseTerminalColumnsResult {
  // The viewer's demo switch (pinned for the page). It gates both fixture
  // paths: the stand-in below and the mock source itself.
  const demo = useDemoMode();
  const mock = !isLiveTerminal && demo;
  // False while a part of the page is taken over from the server, whose drawing has no seed.
  const ours = useSyncExternalStore(never, () => true, () => false);
  // The opted-in bridge, read once at mount (see lastLiveBoard).
  const [seed] = useState(() => {
    if (mock || !ours || !options?.seedFromLastGood) return null;
    const kept = lastLiveBoard.get(boardKey(tab, demo));
    return kept && Date.now() - kept.at < SEED_MAX_AGE_MS ? kept : null;
  });
  // Mock resolves immediately so the board is populated on first paint; live
  // starts from the seed when there is one, else empty.
  const [columns, setColumns] = useState<TerminalColumns>(() =>
    mock ? getMockTerminalColumns(tab) : seed?.columns ?? emptyColumns()
  );
  const [loading, setLoading] = useState<boolean>(!mock);
  const [error, setError] = useState(false);
  // "live" = nothing anomalous known yet. The pure-mock source never leaves
  // this value, and the board suppresses the chip for it anyway via `source`.
  const [dataState, setDataState] = useState<TerminalDataState>(
    () => seed?.dataState ?? "live"
  );
  // Bumped by refresh() and the visibility-gated interval to refetch.
  const [nonce, setNonce] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  // True while the rows on screen are the seed, not yet confirmed by a read.
  const provisional = useRef(seed !== null);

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
        const next = {
          columns: fallback ?? cols,
          dataState: (fallback ? "demo-empty" : "live") as TerminalDataState,
          at: Date.now(),
        };
        lastLiveBoard.set(boardKey(tab, demo), next);
        provisional.current = false;
        setColumns(next.columns);
        setDataState(next.dataState);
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
        // A feed this page now knows is failing is no bridge for the next
        // mount: forget its last good board, so a remount during an outage
        // starts empty instead of flashing those rows and dropping them.
        lastLiveBoard.delete(boardKey(tab, demo));
        const fallback = demoFallbackColumns(tab, demo);
        if (fallback) {
          setColumns(fallback);
          setDataState("demo-outage");
        } else {
          // A seed never confirmed by a read is not this outage's "previously
          // loaded columns": drop it, so the surface shows what it showed
          // before seeding existed (see lastLiveBoard).
          if (provisional.current) setColumns(emptyColumns());
          setDataState("error");
        }
        provisional.current = false;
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
