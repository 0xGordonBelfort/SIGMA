"use client";
// The Max AI chips on the main chart's corner row (founder, 2026-11-28),
// right after Liquidations:
//   • OVERLAYS — a checkbox that shows or hides the patterns the Confidence
//     score drew on the chart (standalone/ConfidenceOverlay.tsx). It never
//     changes the score, and it is remembered per browser
//     (confidence/store.ts).
//   • The MICROSCOPE — a green icon whose panel says, in a few short
//     sentences, what the model reads on the chart, from the patterns and the
//     score (confidence/read.ts microscopeRead, used as it is). It opens on
//     hover, on keyboard focus and on a tap (pinned), and closes on Escape, a
//     press outside or blur: the Confidence wheel's pattern
//     (MaxAiAdvanced.tsx ConfidenceTip). The panel is drawn in a portal with
//     fixed coordinates because the chart clips. Until a score is on screen
//     for the market on the chart, it says so in one line.
// Both are the corner row's own chips: the checkbox is the Liquidations
// chip's (ChartTools' trigger and the same box), the microscope the pin
// chip's square (ChartStage), so the row stays one design. Max AI only:
// nothing is drawn while it is off.
//
// This file must never: compute a read (microscopeRead does), change the
// score, add a caption or helper line under a chip, or word anything as a
// call to trade.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Microscope } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { useMaxAi } from "@/features/max-ai/core/MaxAiProvider";
import { setConfidenceOverlays, useConfidenceOverlays, useConfidenceView } from "@/features/max-ai/confidence/store";
import { microscopeRead } from "@/features/max-ai/confidence/read";
import { CHART_TOOLS_FOCUS, chartToolsTriggerClass } from "@/features/max-ai/standalone/ChartTools";
import { PIN_CHIP } from "@/features/max-ai/standalone/ChartStage";

/** What the two chips add to the corner row, each with the 4px gap before
 *  it, until ChartStage has measured the row: the Overlays chip (the 12px
 *  box, a 6px gap and "Overlays" at 11px bold, 8px in on either side, about
 *  84px) and the microscope's 28px square. */
export const CONFIDENCE_CHIPS_W = 4 + 84 + 4 + 28;

/** A button filling its chip (LiquidationTools' PART). */
const PART = cn("flex h-full items-center rounded-lg transition hover:text-white", CHART_TOOLS_FOCUS);

/** The panel: the Confidence wheel's, a little wider for sentences. */
const TIP_WIDTH = 300;
const TIP_GAP = 8;

/** Lay it in ChartStage's corner row (`analysisControls`). `coin` is the
 *  market on the chart: a score run for another market is not read here. */
export function ConfidenceChartControls({ coin }: { coin: string | null }) {
  const { enabled } = useMaxAi();
  if (!enabled) return null;
  return (
    <div data-confidence-chips className="flex items-start gap-1">
      <OverlaysChip />
      <MicroscopeChip coin={coin} />
    </div>
  );
}

/** The checkbox chip: the Liquidations chip's look, border kept transparent,
 *  with the box and its label in one button. */
function OverlaysChip() {
  const on = useConfidenceOverlays();
  return (
    <div
      data-confidence-overlays={on ? "on" : "off"}
      className={cn(chartToolsTriggerClass(false), "gap-0 border-transparent px-0 hover:border-transparent")}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={on}
        aria-label="Show Max AI overlays on chart"
        onClick={() => setConfidenceOverlays(!on)}
        className={cn(PART, "gap-1.5 px-2")}
      >
        <span
          aria-hidden
          className={cn(
            "flex h-3 w-3 shrink-0 items-center justify-center rounded-[3px] border-[1.5px]",
            on ? "border-[#4ade80] bg-[#4ade80] text-[#0e100e]" : "border-[#646c64] bg-transparent"
          )}
        >
          {on && <Check size={9} strokeWidth={4} />}
        </span>
        <span className="text-[11px] font-bold">Overlays</span>
      </button>
    </div>
  );
}

/** The microscope and its panel. The panel's place is measured from the chip
 *  and kept inside the window: under the chip when it fits there, else over
 *  it, else on whichever side has more room with its own scroll. A press on
 *  the panel is swallowed, so it can never become a press on the chart. */
function MicroscopeChip({ coin }: { coin: string | null }) {
  const view = useConfidenceView();
  const scored = view && coin != null && view.coin === coin ? view : null;
  const read = useMemo(
    () => (scored ? microscopeRead(scored.read, scored.confidence, scored.side) : null),
    [scored]
  );
  const panelId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // `open` is what is drawn; `pinned` says a click or tap asked for it, so it
  // stays when the mouse leaves.
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [place, setPlace] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  const close = useCallback(() => {
    setOpen(false);
    setPinned(false);
  }, []);

  const measure = useCallback(() => {
    const button = buttonRef.current;
    const panel = panelRef.current;
    if (!button || !panel) return;
    const b = button.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    // Scrolled out of view: a panel left behind would point at nothing.
    if (b.bottom <= 0 || b.top >= vh) {
      close();
      return;
    }
    const width = panel.offsetWidth;
    const height = panel.scrollHeight;
    const above = b.top - TIP_GAP * 2;
    const below = vh - b.bottom - TIP_GAP * 2;
    const goDown = height <= below || below >= above;
    const maxHeight = Math.max(0, Math.min(height, goDown ? below : above));
    setPlace({
      left: Math.max(TIP_GAP, Math.min(b.left + b.width / 2 - width / 2, vw - width - TIP_GAP)),
      top: goDown ? b.bottom + TIP_GAP : Math.max(TIP_GAP, b.top - TIP_GAP - maxHeight),
      maxHeight,
    });
  }, [close]);

  // Placed when it opens, when what it says changes and on scroll / resize.
  useLayoutEffect(() => {
    if (!open) return;
    measure();
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, [open, measure, read]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (t && (buttonRef.current?.contains(t) || panelRef.current?.contains(t))) return;
      close();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown, true);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown, true);
    };
  }, [open, close]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label="Max AI read"
        // Not while the panel is open: the browser's own tooltip would come
        // up over it saying the same thing.
        title={open ? undefined : "Max AI read"}
        aria-expanded={open}
        aria-describedby={open ? panelId : undefined}
        data-confidence-microscope={scored ? "read" : "none"}
        // Mouse only: a touch also fires an enter, and opening there would
        // make the click that follows close it again.
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse") setOpen(true);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse" && !pinned) setOpen(false);
        }}
        // Keyboard focus only; a click is handled by onClick.
        onFocus={(e) => {
          if (e.currentTarget.matches(":focus-visible")) setOpen(true);
        }}
        onBlur={close}
        onClick={() => {
          if (pinned) close();
          else {
            setOpen(true);
            setPinned(true);
          }
        }}
        className={cn(
          PIN_CHIP,
          CHART_TOOLS_FOCUS,
          "text-[#4ade80]",
          open ? "border-[#4ade80]/60 hover:border-[#4ade80]" : "border-[#232723] hover:border-[#3a403a]"
        )}
      >
        <Microscope className="h-3.5 w-3.5" aria-hidden strokeWidth={2.25} />
      </button>
      {open &&
        createPortal(
          <div
            ref={panelRef}
            id={panelId}
            role="tooltip"
            data-confidence-microscope-panel
            // Keeps focus on the chip while the panel is pressed or scrolled,
            // so the blur handler does not close it.
            onMouseDown={(e) => e.preventDefault()}
            style={{
              width: TIP_WIDTH,
              left: place?.left ?? 0,
              top: place?.top ?? 0,
              maxHeight: place?.maxHeight,
              // Not shown until it has been measured and placed.
              visibility: place ? "visible" : "hidden",
            }}
            className="fixed z-50 max-w-[calc(100vw-16px)] animate-sigma-overlay-in overflow-y-auto rounded-xl border border-[#232723] bg-[#151815] p-3 text-left text-white shadow-[0_10px_24px_-10px_rgba(0,0,0,0.7)]"
          >
            {read ? (
              <>
                <p className="text-[12px] font-extrabold tabular-nums">{read.headline}</p>
                {read.lines.length > 0 && (
                  <ul className="mt-2 divide-y divide-[#232723] border-t border-[#232723]">
                    {read.lines.map((line, i) => (
                      <li key={i} className="py-1.5 text-[11px] leading-snug text-[#c9d1c9] last:pb-0">
                        {line}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : (
              <p className="text-[11px] leading-snug text-[#c9d1c9]">
                Run the Confidence score on the ticket to see the read.
              </p>
            )}
          </div>,
          document.body
        )}
    </>
  );
}
