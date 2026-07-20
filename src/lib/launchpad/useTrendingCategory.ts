"use client";

// useTrendingCategory — round 32 (item 7): ONE app-wide trending-category
// state behind the top bar's "Trending ▾" dropdown, now that the dropdown
// is a SHELL DEFAULT on every page (TopBarContext renders it whenever a
// page registers no trendingSlot of its own).
//
// Module-level store + useSyncExternalStore (the useLocalFavorites
// pattern): the shell-default dropdown WRITES here, and every carousel
// mount that doesn't receive an explicit category prop READS here — so a
// pick on any page re-themes whatever carousel that page has, and the
// selection survives navigation (land on the Terminal and its rail is
// already in the chosen theme).
//
// The store also tracks HOW MANY alternator carousels are currently
// mounted (TerminalRailAlternator registers itself). The shell-default
// dropdown uses the count for its carousel-less-page behavior: when a
// category is picked on a page with NO carousel mounted, it navigates to
// the Terminal (which lands already themed via this store) — the closest
// "act like the Terminal" a carousel-less page can offer.

import { useCallback, useSyncExternalStore, useEffect } from "react";
import type { TrendingCategory } from "@/components/launchpad/TrendingCueRail";

let category: TrendingCategory = "trending";
let railMounts = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function setTrendingCategory(next: TrendingCategory) {
  if (next === category) return;
  category = next;
  emit();
}

export function getTrendingCategory(): TrendingCategory {
  return category;
}

/** Number of alternator carousels currently mounted app-wide. */
export function getRailMountCount(): number {
  return railMounts;
}

/** [category, setCategory] — reactive across every consumer. */
export function useTrendingCategory(): [
  TrendingCategory,
  (c: TrendingCategory) => void,
] {
  const value = useSyncExternalStore(
    subscribe,
    () => category,
    () => "trending" as TrendingCategory
  );
  const set = useCallback((c: TrendingCategory) => setTrendingCategory(c), []);
  return [value, set];
}

/** Called by TerminalRailAlternator — counts mounted carousels so the
 *  shell-default dropdown knows whether this page has one to re-theme. */
export function useRegisterRailMount(): void {
  useEffect(() => {
    railMounts += 1;
    emit();
    return () => {
      railMounts -= 1;
      emit();
    };
  }, []);
}
