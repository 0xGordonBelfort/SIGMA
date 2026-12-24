"use client";

// The reader's saved orders, on one line along the top of the chart, spread
// from its left margin to its right (orderMath.orderNotes has the founder's
// words). The same words, size and grey as when they were written at the
// chart's left edge. The line stands in the gap between the price row and the
// plot, so the chart gives up no height for it. A tap on it turns every figure
// from a price to a market cap, and back.
//
// The count at its end is a button of its own: it brings the next order's
// figures (orderMath.noteLines). Founder, 2026-12-24: "make the +2 metric green
// with a slight glow so it's noticeable".
//
// Whether they are shown at all is each drawer's "Show on chart" switch. The
// unit is this line's own (useLineUnit): market caps until it is tapped.

import type { LevelUnit } from "./orderMath";
import s from "./phoneToken.module.css";

export function OrderNotes({
  notes,
  more,
  onNext,
  unit,
  onUnit,
  canCap,
}: {
  notes: readonly { id: string; text: string }[];
  /** How many figures stand on the other lines. */
  more: number;
  /** The count was tapped: the next line. */
  onNext: () => void;
  unit: LevelUnit;
  onUnit: (unit: LevelUnit) => void;
  /** The token has a market cap for a level to be read as. */
  canCap: boolean;
}) {
  if (notes.length === 0) return null;
  const inCap = canCap && unit === "mc";
  return (
    <div className={s.orderNotes}>
      <button
        type="button"
        className={s.orderNotesUnit}
        disabled={!canCap}
        onClick={() => onUnit(inCap ? "usd" : "mc")}
        aria-label={`${notes.map((n) => n.text.replace(/ [\u25b2\u25bc]$/, "")).join(", ")}. ${inCap ? "Show prices" : "Show market caps"}`}
      />
      {notes.map((n) => (
        <span key={n.id} aria-hidden="true">
          {n.text}
        </span>
      ))}
      {more > 0 ? (
        <button type="button" className={s.orderNotesMore} onClick={onNext} aria-label={`${more} more. Show the next order`}>
          +{more}
        </button>
      ) : null}
    </div>
  );
}
