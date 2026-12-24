"use client";

// The reader's saved orders, on one line along the top of the chart, spread
// from its left margin to its right (orderMath.orderNotes has the founder's
// words). The same words, size and grey as when they were written at the
// chart's left edge. The line stands in the gap between the price row and the
// plot, so the chart gives up no height for it. The whole of it is one button:
// a tap turns every figure from a price to a market cap, and back.
//
// Whether they are shown at all is each drawer's "Show on chart" switch. The
// unit is this line's own (useLineUnit): market caps until it is tapped.

import type { LevelUnit } from "./orderMath";
import s from "./phoneToken.module.css";

export function OrderNotes({
  notes,
  more,
  unit,
  onUnit,
  canCap,
}: {
  notes: readonly { id: string; text: string }[];
  /** How many saved orders the line has no room for. */
  more: number;
  unit: LevelUnit;
  onUnit: (unit: LevelUnit) => void;
  /** The token has a market cap for a level to be read as. */
  canCap: boolean;
}) {
  if (notes.length === 0) return null;
  const inCap = canCap && unit === "mc";
  return (
    <button
      type="button"
      className={s.orderNotes}
      disabled={!canCap}
      onClick={() => onUnit(inCap ? "usd" : "mc")}
      aria-label={`${notes.map((n) => n.text.replace(/ [\u25b2\u25bc]$/, "")).join(", ")}${more > 0 ? `, and ${more} more` : ""}. ${inCap ? "Show prices" : "Show market caps"}`}
    >
      {notes.map((n) => (
        <span key={n.id}>{n.text}</span>
      ))}
      {more > 0 ? <span>+{more}</span> : null}
    </button>
  );
}
