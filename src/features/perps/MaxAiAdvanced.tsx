"use client";
// The headline row of the order ticket: the confidence wheel, centred, with
// the Max AI bubble to its right. The bubble opens and closes the advanced
// section that the ticket draws directly underneath (chart, checks, market
// read, liquidation estimate).
// Three states, and the wheel's space is the same size in all of them so the
// ticket below never jumps:
//   • graded      – the wheel with its percentage, inside ConfidenceTip.
//   • not graded  – an empty dashed ring and no number: an empty ticket has
//                   nothing to grade, and a percentage there would be made up.
//   • locked      – (not subscribed) a grey ring with a lock. The percentage,
//                   the per-check tip and anything else from the check are NOT
//                   RENDERED — not hidden with CSS — whatever the ticket holds.
// This file must never decide the subscription itself (no billing import; it
// is told through `subscribed`), never word a verdict (the words live in the
// risk emblem's panel) and never send, block or delay an order.
import { useEffect, useRef, useState } from "react";
import { ChevronDown, Lock } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { COLOR } from "@/features/max-ai/tokens";
import { MaxAiMark } from "@/features/max-ai/core/MaxAiToggle";
import { ConfidenceTip, Ring } from "@/features/max-ai/core/variants/parts";
import type { CheckResult } from "@/features/max-ai/core/riskCheck";
import { FOCUS_RING } from "./SidebarSection";

/** Remembers whether the reader left the advanced section open. */
export const MAXAI_ADVANCED_OPEN_KEY = "sigma:perps:maxai-advanced-open";

/** The one sentence a non-subscriber gets, on the bubble and nowhere longer. */
export const MAXAI_SUBSCRIPTION_NOTE = "Max AI is part of the Sigma subscription";

/** The ticket card's inner width under which the wheel steps down: a 300px
 *  column less the card's own padding and border. */
const NARROW_ROW_PX = 274;

/** A ring with no reading in it. `dashed` is the empty ticket; solid is the
 *  locked state, which carries a glyph instead of a number. */
function BlankRing({
  size,
  stroke,
  dashed,
  children,
}: {
  size: number;
  stroke: number;
  dashed?: boolean;
  children?: React.ReactNode;
}) {
  const r = (size - stroke) / 2;
  return (
    <span className="relative block" style={{ width: size, height: size }}>
      <svg width={size} height={size} aria-hidden>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={dashed ? COLOR.faint : COLOR.border}
          strokeWidth={dashed ? 2 : stroke}
          strokeDasharray={dashed ? "5 6" : undefined}
        />
      </svg>
      {children && (
        <span className="absolute inset-0 flex items-center justify-center text-[#646c64]">{children}</span>
      )}
    </span>
  );
}

export function MaxAiHeadline({
  result,
  graded,
  subscribed,
  open,
  onToggle,
  controlsId,
  className,
}: {
  /** The check result. Only read when `subscribed` and `graded` are both true. */
  result: CheckResult;
  /** True when there is a position to grade: a sendable ticket, or an entry
   *  with both a stop and a target. */
  graded: boolean;
  /** The subscription gate, decided by the tab and only passed through here. */
  subscribed: boolean;
  /** Whether the advanced section is open. Ignored when not subscribed. */
  open: boolean;
  onToggle: () => void;
  /** The id of the advanced section, for aria-controls while it is mounted. */
  controlsId: string;
  className?: string;
}) {
  // 88px, or 72px in a column under 300px. Measured after mount (never during
  // render), so the first paint uses the large size.
  const rowRef = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const row = rowRef.current;
    if (!row || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setNarrow(row.clientWidth < NARROW_ROW_PX));
    ro.observe(row);
    return () => ro.disconnect();
  }, []);
  const size = narrow ? 72 : 88;
  const stroke = narrow ? 6 : 7;
  const expanded = subscribed && open;

  return (
    <div className={className}>
      {/* Equal side cells keep the wheel on the card's centre line: the left
          one is empty and exactly as wide as the one holding the bubble. */}
      <div ref={rowRef} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5">
        <span aria-hidden />
        {!subscribed ? (
          <BlankRing size={size} stroke={stroke}>
            <Lock size={narrow ? 20 : 24} aria-hidden />
          </BlankRing>
        ) : graded ? (
          // The tip is centred under the wheel by a fixed offset (it is 250px
          // wide), so it stays inside the column, which clips sideways.
          <ConfidenceTip result={result} className="rounded-full" tipClassName="left-[calc(50%-125px)]">
            <Ring
              result={result}
              size={size}
              stroke={stroke}
              textClassName={narrow ? "text-[17px]" : "text-[20px]"}
            />
          </ConfidenceTip>
        ) : (
          <BlankRing size={size} stroke={stroke} dashed />
        )}
        {subscribed ? (
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={expanded ? controlsId : undefined}
            aria-label={expanded ? "Max AI: hide the advanced analysis" : "Max AI: show the advanced analysis"}
            onClick={onToggle}
            className={cn(
              "inline-flex h-7 min-w-0 items-center gap-1 justify-self-center rounded-full border px-2 transition-colors duration-150",
              FOCUS_RING,
              expanded
                ? "border-green-400/40 bg-[#1e221e]"
                : "border-[#232723] bg-[#0e100e] hover:border-white/20"
            )}
          >
            <MaxAiMark className="whitespace-nowrap text-[11px]" />
            <ChevronDown
              size={13}
              aria-hidden
              className={cn("shrink-0 text-[#8b938b] transition-transform duration-150", expanded && "rotate-180")}
            />
          </button>
        ) : (
          // aria-disabled rather than disabled: it stays focusable, so the
          // reason can be reached by keyboard and by a tap, and it does nothing.
          <button
            type="button"
            aria-disabled="true"
            aria-label={MAXAI_SUBSCRIPTION_NOTE}
            title={MAXAI_SUBSCRIPTION_NOTE}
            className={cn(
              "inline-flex h-7 min-w-0 cursor-not-allowed items-center gap-1 justify-self-center rounded-full border border-[#232723] bg-[#0e100e] px-2",
              FOCUS_RING
            )}
          >
            <span className="opacity-40 grayscale">
              <MaxAiMark className="whitespace-nowrap text-[11px]" />
            </span>
            <Lock size={12} aria-hidden className="shrink-0 text-[#646c64]" />
          </button>
        )}
      </div>
      <p className="mt-1.5 text-center text-[10px] font-bold uppercase tracking-wide text-[#8b938b]">
        {!subscribed
          ? "Max AI · subscription"
          : graded
            ? "Checks passed, weighted"
            : "Fill in the ticket to grade it"}
      </p>
    </div>
  );
}
