"use client";

// A thesis's target, as the two drawers that set one show it: Create Thesis
// (ThesisDrawer), and a market on a thesis that has none (SeedMarket). One line:
// the box it is typed in and, beside it, the button that opens the token's
// chart to slide it to instead.
//
// Founder, 2026-12-24: "Take that chart icon and place it to the right of the
// set target field on the same eyeline just like we do the buy button and the
// lightning icon, and the user can just type the market cap [or] can click in
// that chart icon button and set their target via the set target / chart page."
//
// A MARKET CAP IS TYPED IN THE LETTER TODAY'S IS WRITTEN WITH, which stands
// beside the digits as they come (targetPick.typedTarget). His worry when a
// target was first typed (2026-12-23: "if someone misspells the market cap and
// puts 3$ instead of 3 billion that is a problem") is what that is for: on a
// token at $3.1B, "3" is $3B.
//
// The target is told on every key, so the question over the box follows it. A
// tap in the box greys what stands there, and the first digit takes its place.
// The small arrows switch the unit (2026-12-23: "choose market cap or USD with
// a tiny little arrow toggle type thing"); a target is one price whichever it
// is read in.

import { useState, type ReactNode, type RefObject } from "react";
import { ChartSpline, ChevronsUpDown } from "lucide-react";
import { cn } from "@/lib/utils";
import type { TargetAsk } from "./TargetChart";
import { typedTarget, type TargetNow, type TargetRead, type TargetUnit } from "./targetPick";

/** A drawer's pane, and its small words: one look for every field in one. */
export const PANE = "border border-white/[0.09] bg-white/[0.045]";
export const LABEL = "flex-none text-[13px] font-semibold leading-[18px] text-[#8b938b]";
const FIELD = `box-border flex h-11 min-w-0 flex-1 items-center gap-[10px] rounded-[10px] px-3 ${PANE}`;

/** The chart a target is set on: the page's own chart screen with a line to
 *  slide, drawn over whatever asks for it. */
export type TargetPad = (ask: TargetAsk) => ReactNode;

/** Puts the phone's keyboard away as a full screen opens: an iPhone leaves it
 *  up when the tap was on a button. */
export const dropKeyboard = () => {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
};

export function TargetField({
  label,
  read,
  priceNow,
  capNow,
  autoSold = false,
  box,
  onTarget,
  onChart,
  onUnit,
}: TargetNow & {
  /** "Target", a perp's "Exit", a sale's "Re-entry": written inside the box. */
  label: string;
  read: TargetRead;
  /** "Auto sell" is on for it. */
  autoSold?: boolean;
  /** The box itself, for a drawer that sends the reader to it. */
  box?: RefObject<HTMLInputElement | null>;
  /** Typed: the price it comes to, null while it comes to none. */
  onTarget: (priceUsd: number | null) => void;
  /** Open the chart. Left out where there is no price today to draw one from. */
  onChart?: () => void;
  /** Switch the unit. Left out where it is a market cap and nothing else. */
  onUnit?: (unit: TargetUnit) => void;
}) {
  const { priceUsd, canCap, inCap, text } = read;
  // The digits as they are typed; null while nobody is in the box.
  const [typing, setTyping] = useState<string | null>(null);
  const type = (raw: string) => {
    // Some phones' number keys have a comma where others have the point.
    const words = (raw.endsWith(",") ? `${raw.slice(0, -1)}.` : raw).replace(/[^0-9.kmbt]/gi, "").slice(0, 15).toUpperCase();
    if (words.split(".").length > 2) return;
    setTyping(words);
    onTarget(typedTarget(words, { inCap, priceNow, capNow }).priceUsd);
  };
  const letter = typing ? typedTarget(typing, { inCap, priceNow, capNow }).letter : "";
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <div className={FIELD}>
        <label className="flex h-full min-w-0 flex-1 items-center gap-[10px]">
          <span className={LABEL}>{label}</span>
          {autoSold && priceUsd != null ? (
            <span className="flex-none text-[11px] font-bold uppercase leading-4 tracking-[0.04em] text-[#4ade80]">Auto sell</span>
          ) : null}
          <span className="flex h-full min-w-0 flex-1 items-center text-[16px] font-bold leading-5 tabular-nums text-white">
            <input
              ref={box}
              type="text"
              inputMode="decimal"
              enterKeyHint="done"
              aria-label={inCap ? `${label}, as a market cap` : `${label}, in dollars`}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder={text || "$0"}
              value={typing === null ? text : typing === "" ? "" : `$${typing}`}
              onFocus={() => setTyping("")}
              onBlur={() => setTyping(null)}
              onChange={(e) => type(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              className="h-full w-full min-w-0 flex-1 border-0 bg-transparent p-0 text-right text-[16px] font-bold leading-5 tabular-nums text-white outline-none placeholder:text-[#8b938b]"
            />
            {letter ? (
              <span className="flex-none text-[#8b938b]" aria-hidden="true">
                {letter}
              </span>
            ) : null}
          </span>
        </label>
        {canCap && onUnit ? (
          // The token page's own small arrows (beside its market cap).
          <button
            type="button"
            onClick={() => {
              // What is typed is a target already: it is read in the other
              // unit, never typed over again in it.
              setTyping((t) => (t === null ? null : ""));
              onUnit(inCap ? "usd" : "mc");
            }}
            aria-label={`${label} ${inCap ? "as market cap. Switch to dollars." : "in dollars. Switch to market cap."}`}
            className="-mr-1.5 inline-flex h-9 flex-none items-center gap-[3px] rounded-[6px] border-0 bg-transparent px-1.5 text-[#8b938b] [-webkit-tap-highlight-color:transparent]"
          >
            <span className={LABEL}>{inCap ? "MC" : "USD"}</span>
            <ChevronsUpDown size={13} strokeWidth={2.4} aria-hidden />
          </button>
        ) : (
          <span className={LABEL}>{inCap ? "MC" : "USD"}</span>
        )}
      </div>
      {onChart ? (
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={`Set the ${label.toLowerCase()} on the chart`}
          onClick={() => {
            dropKeyboard();
            onChart();
          }}
          className={cn("box-border inline-flex h-11 w-11 flex-none items-center justify-center rounded-[10px] p-0 text-white", PANE)}
        >
          <ChartSpline size={19} strokeWidth={2.2} aria-hidden />
        </button>
      ) : null}
    </div>
  );
}
