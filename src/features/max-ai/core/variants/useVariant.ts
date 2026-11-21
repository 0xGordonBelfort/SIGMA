"use client";
// Design-review switch for the pre-trade card. PRESENTATION ONLY: the variant
// picks which layout draws a CheckResult and changes nothing about how the
// result is computed. Set it with `?maxv=1..5` or the corner switcher; the
// choice is remembered in this browser and every card on the page follows it.
import { useSyncExternalStore } from "react";

export const VARIANTS = [
  { id: 1, name: "Classic", note: "Stacked: badge, wheel, full list" },
  { id: 2, name: "Dial", note: "Large centred wheel; checks collapse and step through" },
  { id: 3, name: "Ledger", note: "Dense: weighted bar and a score table" },
  { id: 4, name: "Banner", note: "Verdict-first colour band, failures on top" },
  { id: 5, name: "Quiet", note: "Minimal: one line, thin bar, list on demand" },
  // 6–10 are FULL-CARD layouts: they arrange the chart, the checks and the
  // market analysis, not only the checks.
  { id: 6, name: "Tabs", note: "Verdict strip, then Checks / Market / Liquidations / Catalysts tabs" },
  { id: 7, name: "Brief", note: "Three headline tiles first, everything else folded away" },
  { id: 8, name: "Twin dials", note: "Four cue cards — ticket, market read, liquidation, volume — with the heat map card below" },
  { id: 9, name: "Story", note: "A numbered walk: your ticket, the market, liquidations, what is scheduled" },
  { id: 10, name: "Terminal", note: "Dense: chart first, every check and signal in one table" },
] as const;
export type VariantId = (typeof VARIANTS)[number]["id"];

/** The Dial is LOCKED as the final layout (founder, 2026-11-21). The other
 *  nine stay reachable through the switcher for reference only. */
export const DEFAULT_VARIANT: VariantId = 2;

const PARAM = "maxv";
const KEY = "maxai:variant";
const EVENT = "maxai:variant-change";
const valid = (v: unknown): VariantId | null => {
  const n = Number(v);
  return VARIANTS.some((x) => x.id === n) ? (n as VariantId) : null;
};

let current: VariantId | null = null;

function read(): VariantId {
  if (current != null) return current;
  let v: VariantId | null = null;
  try {
    v = valid(new URLSearchParams(window.location.search).get(PARAM));
    if (v == null) v = valid(window.localStorage.getItem(KEY));
  } catch {
    // Storage can be blocked; the default still renders.
  }
  current = v ?? DEFAULT_VARIANT;
  return current;
}

export function setVariant(v: VariantId) {
  current = v;
  try {
    window.localStorage.setItem(KEY, String(v));
    const url = new URL(window.location.href);
    url.searchParams.set(PARAM, String(v));
    window.history.replaceState(window.history.state, "", url);
  } catch {
    // Same: the in-memory choice still applies.
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}

/** The server and the first client paint both draw the default; the stored
 *  or URL choice applies right after hydration. */
export function useVariant(): VariantId {
  return useSyncExternalStore(subscribe, read, () => DEFAULT_VARIANT);
}

/** The switcher shows in development, or anywhere the URL carries `maxv`. */
export function switcherVisible(): boolean {
  if (process.env.NODE_ENV !== "production") return true;
  try {
    return new URLSearchParams(window.location.search).has(PARAM);
  } catch {
    return false;
  }
}
