// THE CHART'S OVERLAY MENU (founder, 2026-11-29): which of the Confidence
// score's drawings each entry of the overlays dropdown shows. The dropdown at
// the right of the chart header (perps/ChartConfidenceChips.tsx) lists these
// entries in this order, every one on by default, and the chart's layer
// (standalone/ConfidenceOverlay.tsx) draws only the kinds of the entries that
// are on. Pure, so the self-check can run it.
//
// ADDING AN OVERLAY TYPE: give the score's read a new ConfidenceOverlay kind
// (confidence/types.ts, built in overlays.ts), draw it in
// ConfidenceOverlay.tsx's overlayGeometry, and add one entry here. Nothing in
// the header changes: the menu is built from this list. KIND_TYPE below must
// name every kind (TypeScript holds it to that), so no drawing can be left
// without a switch. A new entry starts on for every reader: the store
// remembers what a reader switched OFF, never what is on.
import type { ConfidenceOverlay } from "./types";

export const OVERLAY_TYPES = [
  /** The higher-timeframe support and resistance the score reads. */
  { key: "levels", label: "Levels" },
  /** The Fibonacci retracements, the entry zone emphasised. */
  { key: "fibonacci", label: "Fibonacci" },
  /** Liquidity sweep order blocks. */
  { key: "sweeps", label: "Sweep blocks" },
  /** Head and shoulders, cup and handle, double tops and bottoms. */
  { key: "patterns", label: "Patterns" },
] as const;

export type OverlayTypeKey = (typeof OVERLAY_TYPES)[number]["key"];

/** Which entry shows each kind of drawing. */
export const KIND_TYPE: Readonly<Record<ConfidenceOverlay["kind"], OverlayTypeKey>> = {
  levels: "levels",
  fib: "fibonacci",
  lsob: "sweeps",
  lines: "patterns",
  markers: "patterns",
};

export const isOverlayTypeKey = (v: unknown): v is OverlayTypeKey => OVERLAY_TYPES.some((t) => t.key === v);

/** The drawings to show, given the entries a reader switched off. The same
 *  array when nothing is filtered out (the chart's layer keys on it). */
export function visibleOverlays(overlays: readonly ConfidenceOverlay[], off: ReadonlySet<string>): readonly ConfidenceOverlay[] {
  if (off.size === 0) return overlays;
  const kept = overlays.filter((o) => !off.has(KIND_TYPE[o.kind]));
  return kept.length === overlays.length ? overlays : kept;
}
