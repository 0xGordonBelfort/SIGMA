"use client";

// A thesis's target, as the two drawers that set one show it: Create Thesis
// (TradeDone), and a market on a thesis that has none (SeedMarket). One line:
// the figure, or a small chart while there is none, and the unit it is read in.
//
// It is not typed. A tap opens the token's chart and the target is slid to on
// it (founder, 2026-12-23: "click on the target bubble and a modal with a chart
// pops up and you slide your thumb ... because if someone misspells the market
// cap and puts 3$ instead of 3 billion that is a problem"). Only where there is
// no price today, and so no chart, is it typed, in dollars. The small arrows
// switch the unit (the same day: "choose market cap or USD with a tiny little
// arrow toggle type thing"); a target is one price whichever it is read in.

import type { ReactNode } from "react";
import { ChartSpline, ChevronsUpDown } from "lucide-react";
import type { TargetAsk } from "./TargetChart";
import type { TargetRead, TargetUnit } from "./targetPick";

/** A drawer's pane, and its small words: one look for every field in one. */
export const PANE = "border border-white/[0.09] bg-white/[0.045]";
export const LABEL = "flex-none text-[13px] font-semibold leading-[18px] text-[#8b938b]";
const FIELD = `box-border flex h-11 min-w-0 flex-1 items-center gap-[10px] rounded-[10px] px-3 ${PANE}`;

/** The chart a target is set on: the page's own chart screen with a line to
 *  slide, drawn over whatever asks for it. */
export type TargetPad = (ask: TargetAsk) => ReactNode;

export function TargetField({
  label,
  named = true,
  read,
  chartable,
  autoSold = false,
  typed,
  onTyped,
  onPick,
  onUnit,
}: {
  /** "Target", a perp's "Exit", a sale's "Re-entry". */
  label: string;
  /** Write it inside the field. Off where the drawer names the row itself. */
  named?: boolean;
  read: TargetRead;
  /** There is a chart to set it on. */
  chartable: boolean;
  /** "Auto sell" is on for it. */
  autoSold?: boolean;
  typed: string;
  onTyped: (words: string) => void;
  /** Open that chart. */
  onPick: () => void;
  onUnit: (unit: TargetUnit) => void;
}) {
  const { priceUsd, canCap, inCap, text, bad } = read;
  const name = named ? <span className={LABEL}>{label}</span> : null;
  return (
    <div className={FIELD}>
      {chartable ? (
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={
            priceUsd != null
              ? `${label}: ${text}${inCap ? " market cap" : ""}. Change it on the chart.`
              : `Set the ${label.toLowerCase()} on the chart`
          }
          onClick={onPick}
          className="flex h-full min-w-0 flex-1 items-center gap-[10px] border-0 bg-transparent p-0 text-left [-webkit-tap-highlight-color:transparent]"
        >
          {name}
          {autoSold && priceUsd != null ? (
            <span className="flex-none text-[11px] font-bold uppercase leading-4 tracking-[0.04em] text-[#4ade80]">Auto sell</span>
          ) : null}
          {priceUsd != null ? (
            <span className="min-w-0 flex-1 truncate text-right text-[16px] font-bold leading-5 tabular-nums text-white">{text}</span>
          ) : (
            <span className="flex min-w-0 flex-1 justify-end text-[#8b938b]">
              <ChartSpline size={17} strokeWidth={2.2} aria-hidden />
            </span>
          )}
        </button>
      ) : (
        // No price today, so no chart to set it on: typed, in dollars.
        <label className="flex h-full min-w-0 flex-1 items-center gap-[10px]">
          {name}
          <input
            type="text"
            inputMode="decimal"
            aria-label={label}
            aria-invalid={bad}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            value={typed}
            onChange={(e) => onTyped(e.target.value.replace(/[^0-9.,]/g, ""))}
            className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-right text-[16px] font-bold leading-5 tabular-nums text-white outline-none"
          />
        </label>
      )}
      {canCap ? (
        // The token page's own small arrows (beside its market cap).
        <button
          type="button"
          onClick={() => onUnit(inCap ? "usd" : "mc")}
          aria-label={`${label} ${inCap ? "as market cap. Switch to dollars." : "in dollars. Switch to market cap."}`}
          className="-mr-1.5 inline-flex h-9 flex-none items-center gap-[3px] rounded-[6px] border-0 bg-transparent px-1.5 text-[#8b938b] [-webkit-tap-highlight-color:transparent]"
        >
          <span className={LABEL}>{inCap ? "MC" : "USD"}</span>
          <ChevronsUpDown size={13} strokeWidth={2.4} aria-hidden />
        </button>
      ) : (
        <span className={LABEL}>USD</span>
      )}
    </div>
  );
}
