"use client";
// The "Market analysis" box: shows the entry, stop and target that fixed rules
// give for the side the user has ALREADY selected, each with the rule beside
// it, to use or dismiss.
//
// It must never look or read like a trade call: the "Analysis, not advice" tag
// is on its face (not in a tooltip), the use button is neutral (never the
// green buy / rose sell colours), and its only effect is handing three numbers
// to `onUse` — it never submits, sizes or confirms anything and holds no
// order code. It never works out a side or a number itself; a null `levels`
// is shown as "no levels", never as a figure — and so are levels worked out
// for a side other than the one selected, so numbers for one side can never
// sit under, or be handed over as, the other.
import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "../host";
// Surfaces are the perps right column's warm charcoal (the only place this box
// is mounted), never the house green-black.
import { COLUMN_WELL as WELL } from "../../perps/columnTheme";
import { MICRO } from "../tokens";
import type { AnalysisLevels } from "./analysisTypes";
import {
  ANALYSIS_LEVELS_DEFINITION,
  ANALYSIS_LEVELS_SWING_RULE,
  LEVELS_MIN_BARS,
} from "./analysisLevels";

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";
const BUTTON = cn(
  // min-h, not h: a label that has to wrap in a narrow column grows the
  // button instead of spilling past its border.
  "min-h-9 rounded-lg border border-[#35322e] px-3 py-1.5 text-[12px] font-bold leading-tight transition-colors duration-150",
  FOCUS
);

/** One decimal at most, and "2" rather than "2.0" — the figure is a multiple,
 *  not a price. */
const ratioText = (r: number) => String(Number(r.toFixed(1)));

function Row({ label, price, basis }: { label: string; price: string; basis: string }) {
  return (
    <div className="px-2.5 py-2">
      <div className="flex items-baseline justify-between gap-2">
        <dt className="text-[12px] font-semibold text-[#c9d1c9]">{label}</dt>
        <dd className="min-w-0 break-all text-right text-[13px] font-bold tabular-nums text-white">
          {price}
        </dd>
      </div>
      {/* The rule sits under the number, always visible: a level without its
          rule would read as a call. */}
      <dd className="mt-0.5 text-[11px] leading-snug text-[#8b938b]">{basis}</dd>
    </div>
  );
}

export function AnalysisLevelsBox({
  levels,
  side,
  applied,
  onUse,
  onDismiss,
  format,
  className,
}: {
  levels: AnalysisLevels | null;
  side: "buy" | "sell";
  /** True when the ticket's stop and target currently equal these levels. */
  applied: boolean;
  onUse: (l: AnalysisLevels) => void;
  onDismiss: () => void;
  format: (price: number) => string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  // Levels that lag a side flip by a render (a memo, a debounce, an async
  // recompute upstream) are for the side the user just left. Showing them
  // under "for the sell you selected" would be the box choosing a direction.
  const shown = levels !== null && levels.side === side ? levels : null;
  const titleId = useId();
  const aboutId = useId();

  const dismiss: ReactNode = (
    <button
      type="button"
      onClick={onDismiss}
      className={cn(BUTTON, "shrink-0 text-[#8b938b] hover:text-white")}
    >
      Dismiss
    </button>
  );

  return (
    <section
      aria-labelledby={titleId}
      className={cn(WELL, "min-w-0 animate-sigma-overlay-in bg-[#232220] p-3", className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <h3 id={titleId} className={MICRO}>
          Market analysis
        </h3>
        <span className="rounded border border-[#35322e] px-1.5 py-px text-[10px] font-bold uppercase tracking-wide text-[#c9d1c9]">
          Analysis, not advice
        </span>
      </div>

      {shown === null ? (
        <>
          <p className="mt-2 text-[12px] leading-snug text-[#c9d1c9]">
            No levels right now. The rules need {LEVELS_MIN_BARS} closed candles and give nothing
            when the stop they work out is too close, too far, or off this market&rsquo;s price steps.
          </p>
          <div className="mt-2.5 flex">{dismiss}</div>
        </>
      ) : (
        <>
          <p className="mt-2 text-[12px] leading-snug text-[#c9d1c9]">
            Levels worked out by fixed rules for the {side} you selected. They are not a
            recommendation to trade.
          </p>

          <dl className={cn(WELL, "mt-2.5 divide-y divide-[#35322e] bg-[#1c1b19]")}>
            <Row label="Entry" price={format(shown.entry)} basis={shown.basis.entry} />
            <Row label="Stop" price={format(shown.stop)} basis={shown.basis.stop} />
            <Row label="Target" price={format(shown.target)} basis={shown.basis.target} />
          </dl>
          <p className="mt-2 flex items-baseline justify-between gap-2 text-[12px] text-[#8b938b]">
            <span>Reward to risk</span>
            <span className="font-bold tabular-nums text-white">{ratioText(shown.ratio)}:1</span>
          </p>

          <div className="mt-2.5 flex flex-wrap gap-2">
            {/* aria-disabled, not disabled: a disabled button drops keyboard
                focus the moment the user presses it, and screen readers skip
                it, so the "on the ticket" state would go unread. */}
            <button
              type="button"
              aria-disabled={applied}
              onClick={() => {
                if (!applied) onUse(shown);
              }}
              className={cn(
                BUTTON,
                // flex-auto (content basis), not flex-1 (zero basis): with a
                // zero basis the row never wraps, so the longer applied label
                // spilled in a narrow column. Now Dismiss drops to its own
                // line first, and the label itself may wrap after that.
                "flex-auto",
                applied
                  ? "cursor-default bg-transparent text-[#8b938b]"
                  : "bg-[#2b2927] text-white hover:border-[#4a4640]"
              )}
            >
              {applied ? "Levels are on the ticket" : "Use these levels"}
            </button>
            {dismiss}
          </div>
          {/* Announces the change once; the button label alone is not read
              out when it changes under focus. */}
          <span role="status" aria-live="polite" className="sr-only">
            {applied ? "Levels are on the ticket." : ""}
          </span>
          <p className="mt-2 text-[11px] leading-snug text-[#8b938b]">
            Using them fills the price, stop and target fields and sets the ticket to a limit order
            at the entry. Nothing is sent, and every field can still be edited. The levels are built
            to meet the stop and 2:1 checks, so those two pass by construction; the other checks
            still apply.
          </p>
        </>
      )}

      <button
        type="button"
        aria-expanded={open}
        aria-controls={aboutId}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "mt-2 inline-flex items-center gap-1 rounded text-[11px] font-semibold text-[#8b938b] hover:text-white",
          FOCUS
        )}
      >
        What this box is
        <ChevronDown
          aria-hidden
          className={cn("h-3 w-3 transition-transform duration-150", open && "rotate-180")}
        />
      </button>
      <p
        id={aboutId}
        hidden={!open}
        className={cn(open ? "block" : "hidden", "mt-1 text-[11px] leading-snug text-[#8b938b]")}
      >
        {ANALYSIS_LEVELS_DEFINITION} {ANALYSIS_LEVELS_SWING_RULE}
      </p>
    </section>
  );
}
