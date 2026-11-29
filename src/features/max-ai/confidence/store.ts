"use client";
// What the ticket's Confidence score hands the main chart, as two tiny
// stores (useSyncExternalStore): the chart's overlays and its microscope read
// appear only AFTER the score has run (founder, 2026-11-28), and the score
// lives in the ticket while the chart lives in the tab's middle column.
//   • The VIEW: the coin, timeframe and side the score was run for, the read
//     and the score. Published by the ticket's top row while a score is on
//     screen; cleared when it is not (size cleared, Max AI off, market switch).
//   • The OVERLAYS MENU's choices: which overlay types (overlayTypes.ts) the
//     reader switched OFF in the dropdown at the top of the chart. Every type
//     is on by default, and a type added later starts on, because only what
//     was switched off is stored. They show or hide the drawings
//     independently of the score (never changing it), remembered per
//     browser.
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

/** The overlay types a reader switched off, as a JSON list. (The older
 *  "sigma:perps:confidence-overlays" on/off key is no longer read: the menu
 *  starts with every overlay on, as the founder set it.) */
export const OVERLAYS_OFF_KEY = "sigma:perps:confidence-overlays-off";
const NONE_OFF: ReadonlySet<string> = new Set();
let overlaysOff: ReadonlySet<string> | null = null;
const overlayListeners = new Set<() => void>();

function parseOff(raw: string | null): ReadonlySet<string> {
  if (!raw) return NONE_OFF;
  try {
    const list: unknown = JSON.parse(raw);
    return Array.isArray(list) ? new Set(list.filter((x): x is string => typeof x === "string").slice(0, 32)) : NONE_OFF;
  } catch {
    return NONE_OFF;
  }
}

function readOverlaysOff(): ReadonlySet<string> {
  if (overlaysOff === null) {
    try {
      overlaysOff = parseOff(window.localStorage.getItem(OVERLAYS_OFF_KEY));
    } catch {
      overlaysOff = NONE_OFF;
    }
  }
  return overlaysOff;
}

/** Switches one overlay type on or off. */
export function setConfidenceOverlayType(type: string, on: boolean): void {
  const cur = readOverlaysOff();
  if (cur.has(type) === !on) return;
  const next = new Set(cur);
  if (on) next.delete(type);
  else next.add(type);
  overlaysOff = next;
  try {
    window.localStorage.setItem(OVERLAYS_OFF_KEY, JSON.stringify([...next]));
  } catch {
    /* storage blocked: kept in memory for this page */
  }
  for (const l of overlayListeners) l();
}

const subscribeOverlays = (l: () => void) => {
  overlayListeners.add(l);
  const onStorage = (e: StorageEvent) => {
    if (e.key !== OVERLAYS_OFF_KEY) return;
    overlaysOff = parseOff(e.newValue);
    l();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    overlayListeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
};
const overlaysOffOnServer = () => NONE_OFF;

/** The overlay types switched off in the chart's overlays menu (the same Set
 *  until it changes). Empty: every overlay on. */
export function useConfidenceOverlaysOff(): ReadonlySet<string> {
  return useSyncExternalStore(subscribeOverlays, readOverlaysOff, overlaysOffOnServer);
}
