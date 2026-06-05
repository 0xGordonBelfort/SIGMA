"use client";

// useTerminalColumns — the board's data entry point. Returns the three
// lifecycle columns of TerminalEntry plus a loading flag, sourced from
// whichever backend the env flag selects:
//
//   • mock → resolved synchronously on first render (no flicker, no fetch).
//   • live → seeded empty, then filled by a fetch effect; refetched when
//     the tab changes. In-flight requests are aborted on tab switch/unmount.
//
// Because both paths yield the identical Record<TerminalBucket,
// TerminalEntry[]> shape, the board renders the same regardless of source.

import { useEffect, useRef, useState } from "react";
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

export type TerminalColumns = Record<TerminalBucket, TerminalEntry[]>;

export interface UseTerminalColumnsResult {
  columns: TerminalColumns;
  loading: boolean;
  /** Active source, handy for a dev badge ("mock" vs "live"). */
  source: "mock" | "live";
}

export function useTerminalColumns(tab: TerminalTab): UseTerminalColumnsResult {
  // Mock resolves immediately so the board is populated on first paint.
  const [columns, setColumns] = useState<TerminalColumns>(() =>
    isLiveTerminal ? { new: [], mid: [], graduated: [] } : getMockTerminalColumns(tab)
  );
  const [loading, setLoading] = useState<boolean>(isLiveTerminal);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!isLiveTerminal) {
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
        if (!ctrl.signal.aborted) setColumns(cols);
      })
      .catch(() => {
        /* aborted or already warned in fetchLiveTerminalColumns */
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });

    return () => ctrl.abort();
  }, [tab]);

  return { columns, loading, source: isLiveTerminal ? "live" : "mock" };
}
