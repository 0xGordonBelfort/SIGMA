"use client";
// What the ticket's Confidence score hands the main chart, as two tiny
// stores (useSyncExternalStore): the chart's overlays and its microscope read
// appear only AFTER the score has run (founder, 2026-11-28), and the score
// lives in the ticket while the chart lives in the tab's middle column.
//   • The VIEW: the coin, timeframe and side the score was run for, the read
//     and the score. Published by the ticket's top row while a score is on
//     screen; cleared when it is not (size cleared, Max AI off, market switch).
//   • The OVERLAYS MENU's choices: which entries (overlayTypes.ts) the reader
//     turned on or off in the dropdown at the top of the chart. Only what a
//     reader chose is stored, so every entry otherwise stands at its own
//     default (all on, Thesis bubbles included since 2026-11-30), and one
//     added later starts at its default. A reader who switched an entry
//     off keeps it off. They show or hide drawings independently
//     of the score (never changing it), remembered per browser.
import { useSyncExternalStore } from "react";
import type { Confidence, MarketRead } from "../core/marketRead";
import type { ConfidenceTf } from "./timeframes";
import type { OverlayChoices } from "./overlayTypes";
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

/** The reader's choices in the overlays menu, as a JSON object
 *  ({"levels": false, "theses": true}). An entry they never touched is
 *  absent and stands at its own default (overlayTypes.ts). */
export const OVERLAY_CHOICES_KEY = "sigma:perps:chart-overlays";
/** The first version of the menu stored only the entries switched OFF, as a
 *  JSON list: read once if the newer key is absent. */
const OVERLAYS_OFF_KEY = "sigma:perps:confidence-overlays-off";
const NO_CHOICES: OverlayChoices = Object.freeze({});
let choices: OverlayChoices | null = null;
const overlayListeners = new Set<() => void>();

function parseChoices(raw: string | null): OverlayChoices | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (Array.isArray(v)) {
      const out: Record<string, boolean> = {};
      for (const k of v.slice(0, 32)) if (typeof k === "string") out[k] = false;
      return out;
    }
    if (v && typeof v === "object") {
      const out: Record<string, boolean> = {};
      for (const [k, on] of Object.entries(v as Record<string, unknown>).slice(0, 32)) if (typeof on === "boolean") out[k] = on;
      return out;
    }
  } catch {
    /* unreadable: treated as no choices */
  }
  return null;
}

function readChoices(): OverlayChoices {
  if (choices === null) {
    try {
      choices =
        parseChoices(window.localStorage.getItem(OVERLAY_CHOICES_KEY)) ??
        parseChoices(window.localStorage.getItem(OVERLAYS_OFF_KEY)) ??
        NO_CHOICES;
    } catch {
      choices = NO_CHOICES;
    }
  }
  return choices;
}

/** Switches one overlay entry on or off (remembered per browser). */
export function setChartOverlayType(type: string, on: boolean): void {
  const cur = readChoices();
  if (cur[type] === on) return;
  const next = { ...cur, [type]: on };
  choices = next;
  try {
    window.localStorage.setItem(OVERLAY_CHOICES_KEY, JSON.stringify(next));
  } catch {
    /* storage blocked: kept in memory for this page */
  }
  for (const l of overlayListeners) l();
}

const subscribeOverlays = (l: () => void) => {
  overlayListeners.add(l);
  const onStorage = (e: StorageEvent) => {
    if (e.key !== OVERLAY_CHOICES_KEY) return;
    choices = parseChoices(e.newValue) ?? NO_CHOICES;
    l();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    overlayListeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
};
const choicesOnServer = () => NO_CHOICES;

/** The reader's choices in the chart's overlays menu (the same object until
 *  it changes); see isOverlayOn. */
export function useChartOverlayChoices(): OverlayChoices {
  return useSyncExternalStore(subscribeOverlays, readChoices, choicesOnServer);
}
