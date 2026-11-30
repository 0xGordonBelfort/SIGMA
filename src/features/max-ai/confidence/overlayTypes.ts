// THE CHART'S OVERLAY MENU (founder, 2026-11-29): the entries of the overlays
// dropdown at the right of the chart header (perps/ChartConfidenceChips.tsx),
// in this order, each on or off. Most are the Confidence score's drawings:
// the chart's layer (standalone/ConfidenceOverlay.tsx) draws only the kinds
// of the entries that are on. An entry can also be a layer of its own: Thesis
// bubbles (perps/ThesisBubblesLayer.tsx) is the theses posted about the
// market, not a score drawing, and is ON by default like the rest (founder,
// 2026-11-30, production too; it was off on 2026-11-29). Pure, so the
// self-check can run it.
//
// ADDING AN OVERLAY TYPE: either give the score's read a new ConfidenceOverlay
// kind (confidence/types.ts, built in overlays.ts) and draw it in
// ConfidenceOverlay.tsx's overlayGeometry, or draw a layer of its own; then
// add one entry here with its default. Nothing in the header changes: the
// menu is built from this list. KIND_TYPE below must name every score
// drawing kind (TypeScript holds it to that), so no drawing is left without a
// switch. The store keeps only what a reader CHOSE, so a new entry starts at
// its own default for everyone.
import type { ConfidenceOverlay } from "./types";

export const OVERLAY_TYPES = [
  /** The higher-timeframe support and resistance the score reads. */
  { key: "levels", label: "Levels", defaultOn: true },
  /** The Fibonacci retracements, the entry zone emphasised. */
  { key: "fibonacci", label: "Fibonacci", defaultOn: true },
  /** Liquidity sweep order blocks. */
  { key: "sweeps", label: "Sweep blocks", defaultOn: true },
  /** Head and shoulders, cup and handle, double tops and bottoms. */
  { key: "patterns", label: "Patterns", defaultOn: true },
  /** The theses posted about this market, as the meme chart's callout
   *  bubbles (founder, 2026-11-30: default on, production too). */
  { key: "theses", label: "Thesis bubbles", defaultOn: true },
] as const;

export type OverlayTypeKey = (typeof OVERLAY_TYPES)[number]["key"];

/** What a reader chose, per entry; an entry they never touched is absent. */
export type OverlayChoices = Readonly<Record<string, boolean>>;

/** Whether an entry is on: the reader's choice, else its default. */
export function isOverlayOn(choices: OverlayChoices, key: OverlayTypeKey): boolean {
  const chosen = choices[key];
  if (typeof chosen === "boolean") return chosen;
  return OVERLAY_TYPES.find((t) => t.key === key)?.defaultOn ?? false;
}

/** Which entry shows each kind of the score's drawings. */
export const KIND_TYPE: Readonly<Record<ConfidenceOverlay["kind"], OverlayTypeKey>> = {
  levels: "levels",
  fib: "fibonacci",
  lsob: "sweeps",
  lines: "patterns",
  markers: "patterns",
};

export const isOverlayTypeKey = (v: unknown): v is OverlayTypeKey => OVERLAY_TYPES.some((t) => t.key === v);

/** The score's drawings to show, given the reader's choices. The same array
 *  when nothing is filtered out (the chart's layer keys on it). */
export function visibleOverlays(overlays: readonly ConfidenceOverlay[], choices: OverlayChoices): readonly ConfidenceOverlay[] {
  const kept = overlays.filter((o) => isOverlayOn(choices, KIND_TYPE[o.kind]));
  return kept.length === overlays.length ? overlays : kept;
}
