// Whether the chart's liquidation labels are PINNED (always shown) or shown on
// hover only (founder, 2026-11-23: hover-only by default). One small store, so
// the pin chip on the chart's corner row (ChartStage) and the labels
// (LiquidationUnderlay) read the same flag, and every chart on the page agrees.
//
// useSyncExternalStore rather than state + effect, as ChartTools' store: the
// server snapshot is the default (not pinned), storage is first read on the
// client after hydration, never in a server render.
import { useSyncExternalStore } from "react";

export const LIQ_LABELS_PINNED_STORAGE_KEY = "sigma:chart:liq-labels-pinned:v1";

/** A stored value as the flag: only the exact "1" written by setter is
 *  pinned; anything else (absent, junk, an old shape) is the default. */
export function parseStoredLabelsPinned(raw: string | null | undefined): boolean {
  return raw === "1";
}

let cached: boolean | null = null;
const listeners = new Set<() => void>();

function read(): boolean {
  if (cached !== null) return cached;
  try {
    cached = parseStoredLabelsPinned(window.localStorage.getItem(LIQ_LABELS_PINNED_STORAGE_KEY));
  } catch {
    cached = false; // storage blocked: the choice lasts for the visit
  }
  return cached;
}
function subscribe(onChange: () => void) {
  listeners.add(onChange);
  const onStorage = (e: StorageEvent) => {
    if (e.key !== LIQ_LABELS_PINNED_STORAGE_KEY) return;
    cached = parseStoredLabelsPinned(e.newValue);
    onChange();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}
const serverSnapshot = () => false;

/** The stored flag; false on the server and before hydration. */
export function useLiquidationLabelsPinned(): boolean {
  return useSyncExternalStore(subscribe, read, serverSnapshot);
}

/** Pins or unpins the labels. An event handler's call, never a render's. */
export function setLiquidationLabelsPinned(on: boolean) {
  if (read() === on) return;
  cached = on;
  try {
    window.localStorage.setItem(LIQ_LABELS_PINNED_STORAGE_KEY, on ? "1" : "0");
  } catch {
    /* storage blocked or full: keep the in-memory choice */
  }
  listeners.forEach((fn) => fn());
}
