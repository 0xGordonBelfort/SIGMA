"use client";

// The sample markets a visitor has starred, for the visit and nowhere else: a
// sample is no row on the server to save one against. Kept whole, so one that
// was starred on a token's page stands under the star of the homepage's Thesis
// tab too, and opens from there.

import { useSyncExternalStore } from "react";
import type { TokenThesis } from "@/lib/thesis/tokenTheses";

/** By the market's id. */
let starred: ReadonlyMap<string, TokenThesis> = new Map();
const NONE: ReadonlyMap<string, TokenThesis> = new Map();
const listeners = new Set<() => void>();

export function toggleSampleStar(t: TokenThesis): void {
  if (!t.market) return;
  const next = new Map(starred);
  if (!next.delete(t.market.id)) next.set(t.market.id, t);
  starred = next;
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export const useSampleStars = (): ReadonlyMap<string, TokenThesis> =>
  useSyncExternalStore(
    subscribe,
    () => starred,
    () => NONE
  );
