"use client";

// The "$TICKER"s there are charts for (tagIndex), off the lists the search reads.

import { useCallback, useMemo } from "react";
import { getTerminalEntryByMint } from "@/components/launchpad/terminalData";
import type { Found } from "./linkable";
import { useLists } from "./LinkToken";
import { offered, tagIndex } from "./tagIndex";

const made = (f: Found) => f.row.sample || (f.row.key.startsWith("launch:") && getTerminalEntryByMint(f.row.tokenAddress) !== null);

export function useTags() {
  const { lists, settled, failed } = useLists("", false);
  const index = useMemo(() => tagIndex(lists, made), [lists]);
  return {
    find: useCallback((ticker: string) => index.get(ticker.toLowerCase()) ?? null, [index]),
    offer: useCallback((typed: string) => offered(typed, lists, index, made), [lists, index]),
    /** Every list is in. */
    settled,
    failed,
  };
}
