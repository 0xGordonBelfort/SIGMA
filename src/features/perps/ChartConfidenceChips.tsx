"use client";
// The Max AI controls at the FAR RIGHT of the main chart's header (founder,
// 2026-11-29), kept clear of the price scale and out of the way of the
// chart's own chips on the left:
//   • the OVERLAYS MENU — a dropdown box whose rows switch each overlay on or
//     off (confidence/overlayTypes.ts: Levels first, then Fibonacci, Sweep
//     blocks, Patterns — the score's drawings, on by default — and Thesis
//     bubbles, the theses posted about the market, off by default). The rows
//     come from that list, so a new overlay type is one entry there and the
//     header never changes. It never changes the score, and the choices are
//     remembered per browser (confidence/store.ts). It is the chart-tools
//     dropdown's own trigger, panel and rows (ChartTools), so the header
//     stays one design; it opens toward the chart, from the right;
//   • the MAGNIFIER — a green magnifying glass whose panel says, in a few
//     short sentences, what the model reads on the chart, from the patterns
//     and the score (confidence/read.ts microscopeRead, used as it is). It
//     opens on hover, on keyboard focus and on a tap (pinned), and closes on
//     Escape, a press outside or blur: the Confidence wheel's pattern
//     (MaxAiAdvanced.tsx ConfidenceTip). The panel is drawn in a portal with
//     fixed coordinates because the chart clips. Until a score is on screen
//     for the market on the chart, it says so in one line. It is the pin
//     chip's square (ChartStage), last in the header.
// Max AI only: nothing is drawn while it is off.
//
// This file must never: compute a read (microscopeRead does), change the
// score, add a caption or helper line under a control, or word anything as a
// call to trade.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Layers, Search } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { useMaxAi } from "@/features/max-ai/core/MaxAiProvider";
import { setChartOverlayType, useChartOverlayChoices, useConfidenceView } from "@/features/max-ai/confidence/store";
import { OVERLAY_TYPES, isOverlayOn } from "@/features/max-ai/confidence/overlayTypes";
import { microscopeRead } from "@/features/max-ai/confidence/read";
import {
  CHART_TOOLS_FOCUS,
  CHART_TOOLS_PANEL_CLASS,
  chartToolsRowClass,
  chartToolsTriggerClass,
} from "@/features/max-ai/standalone/ChartTools";
import { PIN_CHIP } from "@/features/max-ai/standalone/ChartStage";
import { useChartFit } from "@/features/max-ai/standalone/chartRowRoom";

/** What the controls take at the header's right end until ChartStage has
 *  measured them: the overlays trigger (the chart-tools trigger: 8px in on
 *  either side, two 13px icons and a 4px gap, a 1px border: 48px), a 4px
 *  gap and the magnifier's 28px square. */
export const CONFIDENCE_CHIPS_W = 48 + 4 + 28;

/** The house green: the magnifier, the overlays icon while any is on, and the
 *  menu rows' swatches. */
const GREEN = "#4ade80";

/** The panel: the Confidence wheel's, a little wider for sentences. */
const TIP_WIDTH = 300;
const TIP_GAP = 8;

/** Lay it in ChartStage's header (`analysisControls`, drawn at the right
 *  end). `coin` is the market on the chart: a score run for another market is
 *  not read here. */
export function ConfidenceChartControls({ coin }: { coin: string | null }) {
  const { enabled } = useMaxAi();
  if (!enabled) return null;
  return (
    <div data-confidence-chips className="flex items-start gap-1">
      <OverlaysMenu />
      <MagnifierChip coin={coin} />
    </div>
  );
}

/** The overlays dropdown: one row per overlay type, in OVERLAY_TYPES' order,
 *  each on or off. The trigger's icon is green while any type is on. */
function OverlaysMenu() {
  const choices = useChartOverlayChoices();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const groupId = useId();
  const shown = OVERLAY_TYPES.filter((t) => isOverlayOn(choices, t.key)).length;

  // A press anywhere outside closes the menu, as the chart-tools one does —
  // including a press on the candles, so a drag of the chart is never fought
  // by a menu lying over it.
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  return (
    <div
      ref={rootRef}
      data-confidence-overlays={shown > 0 ? "on" : "off"}
      className="relative"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        // Only while the menu exists: an id that points at nothing is worse
        // than no reference.
        aria-controls={open ? groupId : undefined}
        aria-label={`Max AI overlays, ${shown} of ${OVERLAY_TYPES.length} shown`}
        title="Overlays"
        className={chartToolsTriggerClass(open)}
      >
        <Layers size={13} aria-hidden style={shown > 0 ? { color: GREEN } : undefined} />
        <ChevronDown size={13} aria-hidden className={cn("transition-transform duration-150", open && "rotate-180")} />
      </button>
      {open && (
        // Opens from the right edge toward the chart: the trigger sits at the
        // header's right end, by the price scale.
        <div id={groupId} role="group" aria-label="Max AI overlays" className={cn(CHART_TOOLS_PANEL_CLASS, "left-auto right-0")}>
          {OVERLAY_TYPES.map((t) => {
            const on = isOverlayOn(choices, t.key);
            return (
              <button
                key={t.key}
                type="button"
                aria-pressed={on}
                data-overlay-type={t.key}
                onClick={() => setChartOverlayType(t.key, !on)}
                className={chartToolsRowClass(on)}
              >
                {/* Filled when shown, hollow when not, as in the chart-tools
                    menu: the shape and the word carry the state. */}
                <span
                  aria-hidden
                  className="inline-block h-2.5 w-2.5 shrink-0 rounded-[2px] border-[1.5px]"
                  style={{ borderColor: GREEN, backgroundColor: on ? GREEN : "transparent" }}
                />
                <span className="flex-1 truncate text-left">{t.label}</span>
                <span aria-hidden className={cn("shrink-0 text-[10px]", on ? "text-[#4ade80]" : "text-[#8b938b]")}>
                  {on ? "On" : "Off"}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** The magnifier and its panel. The panel's place is measured from the chip
 *  and kept inside the window: under the chip when it fits there, else over
 *  it, else on whichever side has more room with its own scroll. A press on
 *  the panel is swallowed, so it can never become a press on the chart. */
function MagnifierChip({ coin }: { coin: string | null }) {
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

  // Placed when it opens, when what it says changes, on scroll / resize, and
  // when the header's fit changes (the button moves and shrinks with it, after
  // the window's 'resize' has fired).
  const fit = useChartFit();
  useLayoutEffect(() => {
    if (!open) return;
    measure();
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, [open, measure, read, fit]);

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
        data-confidence-magnifier={scored ? "read" : "none"}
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
        <Search className="h-3.5 w-3.5" aria-hidden strokeWidth={2.25} />
      </button>
      {open &&
        createPortal(
          <div
            ref={panelRef}
            id={panelId}
            role="tooltip"
            data-confidence-magnifier-panel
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
