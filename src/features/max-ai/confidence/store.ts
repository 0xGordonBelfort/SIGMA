"use client";
// What the ticket's Confidence score hands the main chart, as two tiny
// stores (useSyncExternalStore): the chart's overlays and its microscope read
// appear only AFTER the score has run (founder, 2026-11-28), and the score
// lives in the ticket while the chart lives in the tab's middle column.
//   • The VIEW: the coin, timeframe and side the score was run for, the read
//     and the score. Published by the ticket's top row while a score is on
//     screen; cleared when it is not (size cleared, Max AI off, market switch).
//   • The OVERLAYS SWITCH: the checkbox at the top of the chart. It shows or
//     hides the drawn patterns independently of the score (it never changes
//     the score), and is remembered per browser.
import { useSyncExternalStore } from "react";
import type { Confidence, MarketRead } from "../core/marketRead";
import type { ConfidenceTf } from "./timeframes";
import type { Side } from "./types";

export interface ConfidenceView {
  coin: string;
  tf: ConfidenceTf;
  side: Side;
  read: MarketRead;
  confidence: Confidence;
}

let view: ConfidenceView | null = null;
const viewListeners = new Set<() => void>();

export function setConfidenceView(next: ConfidenceView | null): void {
  if (next === view) return;
  view = next;
  for (const l of viewListeners) l();
}

const subscribeView = (l: () => void) => {
  viewListeners.add(l);
  return () => viewListeners.delete(l);
};
const readView = () => view;
const viewOnServer = () => null;

/** The score on screen, or null when none has been run (or it was dropped). */
export function useConfidenceView(): ConfidenceView | null {
  return useSyncExternalStore(subscribeView, readView, viewOnServer);
}

export const OVERLAYS_KEY = "sigma:perps:confidence-overlays";
let overlaysOn: boolean | null = null;
const overlayListeners = new Set<() => void>();

function readOverlays(): boolean {
  if (overlaysOn === null) {
    try {
      // On unless the reader switched them off.
      overlaysOn = window.localStorage.getItem(OVERLAYS_KEY) !== "0";
    } catch {
      overlaysOn = true;
    }
  }
  return overlaysOn;
}

export function setConfidenceOverlays(on: boolean): void {
  overlaysOn = on;
  try {
    window.localStorage.setItem(OVERLAYS_KEY, on ? "1" : "0");
  } catch {
    /* storage blocked: kept in memory for this page */
  }
  for (const l of overlayListeners) l();
}

const subscribeOverlays = (l: () => void) => {
  overlayListeners.add(l);
  const onStorage = (e: StorageEvent) => {
    if (e.key !== OVERLAYS_KEY) return;
    overlaysOn = e.newValue !== "0";
    l();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    overlayListeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
};
const overlaysOnServer = () => true;

/** The chart's overlays checkbox. */
export function useConfidenceOverlays(): boolean {
  return useSyncExternalStore(subscribeOverlays, readOverlays, overlaysOnServer);
}
