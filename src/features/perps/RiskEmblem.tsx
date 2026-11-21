"use client";
// The risk emblem: a small square button at the left of the ticket's top row,
// and the ONLY place in the ticket where the seven pre-trade checks appear
// (the wheel beside it is the confluence score, a different figure, and the
// emblem does not depend on it). It opens a panel with the count of checks
// passed and failed, the biggest reason and the seven checks — on hover, on
// keyboard focus and on a tap, because a hover-only explanation cannot be
// reached on a phone or by keyboard.
// The panel is drawn in a portal with fixed coordinates: the right-hand column
// is a scroller that clips sideways (overflow-x-hidden), so an absolutely
// placed panel could be cut off by it. It is placed above or below the cell
// the emblem sits in (its parent element), never over the emblem itself. A
// press on the panel is swallowed (it neither dismisses the panel nor reaches
// what is behind it), so it can never turn into a press on Trade.
// This file must never send, block, delay or disable an order, must never
// compute a verdict (it only draws the CheckResult it is given) and must never
// word one: no "good" or "bad" trade, only what the checks found. Its surfaces
// are the house ones, the same as the rest of the tab (columnTheme.ts).
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, CircleAlert, Info, TriangleAlert } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { COLOR } from "@/features/max-ai/tokens";
import type { CheckItem, CheckResult } from "@/features/max-ai/core/riskCheck";
import { CheckIcon, statusWord } from "@/features/max-ai/core/variants/parts";

/** What the emblem is saying, worst first. Colour AND glyph change together. */
export type RiskEmblemState = "failed" | "warning" | "unchecked" | "passed";

export function riskEmblemState(result: CheckResult): RiskEmblemState {
  if (result.items.some((i) => i.pass === false && !i.soft)) return "failed";
  if (result.warnings.length > 0) return "warning";
  if (result.checked < result.items.length) return "unchecked";
  return "passed";
}

const LOOK: Record<RiskEmblemState, { color: string; box: string; name: string }> = {
  failed: {
    color: COLOR.rose,
    box: "border-[#fb7185]/50 bg-[#fb7185]/[0.12]",
    name: "a check failed",
  },
  warning: {
    color: COLOR.warn,
    box: "border-[#eab308]/50 bg-[#eab308]/[0.12]",
    name: "a warning",
  },
  unchecked: {
    color: COLOR.muted,
    box: "border-[#232723] bg-[#1e221e]",
    name: "some checks could not be run",
  },
  passed: {
    color: COLOR.up,
    box: "border-[#4ade80]/40 bg-[#4ade80]/[0.10]",
    name: "all checks passed",
  },
};

function Glyph({ state }: { state: RiskEmblemState }) {
  const p = { size: 16, strokeWidth: 2.5, "aria-hidden": true } as const;
  return state === "failed" ? (
    <CircleAlert {...p} />
  ) : state === "warning" ? (
    <TriangleAlert {...p} />
  ) : state === "unchecked" ? (
    <Info {...p} />
  ) : (
    <Check {...p} strokeWidth={3} />
  );
}

/** Failed first, then warnings, then the rest in their usual order. */
const rank = (i: CheckItem) => (i.pass === false ? (i.soft ? 1 : 0) : 2);

const PANEL_WIDTH = 248;
/** "6 of 7 checks passed, 1 failed": what the checks found, in counts. It is
 *  the panel's first line and replaces any verdict wording. */
export function checkCountLine(result: CheckResult): string {
  const total = result.items.length;
  const passed = result.items.filter((i) => i.pass === true).length;
  const failed = result.items.filter((i) => i.pass === false && !i.soft).length;
  const warned = result.warnings.length;
  const unchecked = total - result.checked;
  return [
    `${passed} of ${total} checks passed`,
    failed > 0 ? `${failed} failed` : "",
    warned > 0 ? `${warned} ${warned === 1 ? "warning" : "warnings"}` : "",
    unchecked > 0 ? `${unchecked} not checked` : "",
  ]
    .filter(Boolean)
    .join(", ");
}

/** Clear space kept between the panel and the button row / the screen edge. */
const GAP = 8;

interface Place {
  left: number;
  top: number;
  maxHeight: number;
}

export function RiskEmblem({ result, className }: { result: CheckResult; className?: string }) {
  const state = riskEmblemState(result);
  const look = LOOK[state];
  const panelId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // `open` is what is drawn. `pinned` says a click or tap asked for it, so it
  // stays when the mouse leaves; hover and keyboard focus open it unpinned.
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [place, setPlace] = useState<Place | null>(null);

  const close = useCallback(() => {
    setOpen(false);
    setPinned(false);
  }, []);

  // Where the panel goes: left edge on the emblem's left edge (the emblem sits
  // at the left of the card, so the panel grows rightward, into the column),
  // above the row when it fits there, else below, else whichever side has
  // more room with its own scroll.
  const measure = useCallback(() => {
    const button = buttonRef.current;
    const panel = panelRef.current;
    if (!button || !panel) return;
    const b = button.getBoundingClientRect();
    // Vertically it clears the whole CELL the emblem sits in (as tall as the
    // wheel beside it), so the panel never covers the top row.
    const row = button.parentElement?.getBoundingClientRect() ?? b;
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const width = panel.offsetWidth;
    const height = panel.scrollHeight;
    // The row has been scrolled out of view: a panel left behind would be
    // pinned to nothing, so it closes.
    if (row.bottom <= 0 || row.top >= vh) {
      close();
      return;
    }
    const above = row.top - GAP * 2;
    const below = vh - row.bottom - GAP * 2;
    const goUp = height <= above || above >= below;
    // Never taller than the room really there: no minimum height, because a
    // floor would push the panel past the screen edge where its own scroll
    // cannot reach. In a very short window it is simply a short scroller.
    const maxHeight = Math.max(0, Math.min(height, goUp ? above : below));
    setPlace({
      left: Math.max(GAP, Math.min(b.left, vw - width - GAP)),
      top: goUp ? Math.max(GAP, row.top - GAP - maxHeight) : row.bottom + GAP,
      maxHeight,
    });
  }, [close]);

  // Re-placed when it opens, when its content changes (the ticket was edited
  // while it is open) and whenever anything scrolls or the window resizes.
  useLayoutEffect(() => {
    if (!open) return;
    measure();
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, [open, measure, result]);

  // Escape and a press anywhere outside close it. A press inside the panel
  // does not: it may be a scroll or a text selection.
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

  const rows = [...result.items].sort((a, b) => rank(a) - rank(b));

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={`Risk checks: ${look.name}. Show the summary.`}
        aria-expanded={open}
        aria-describedby={open ? panelId : undefined}
        data-risk-emblem={state}
        // Mouse only: a touch also fires an enter, and opening there would
        // make the click that follows close it again.
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse") setOpen(true);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse" && !pinned) setOpen(false);
        }}
        // Keyboard focus only. A click focuses the button too, and is handled
        // by onClick; opening here as well would turn that click into a close.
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
        style={{ color: look.color }}
        className={cn(
          "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
          look.box,
          className
        )}
      >
        <Glyph state={state} />
      </button>
      {open &&
        createPortal(
          <div
            ref={panelRef}
            id={panelId}
            role="tooltip"
            data-risk-emblem-panel
            // Keeps focus on the emblem while the panel is pressed or scrolled,
            // so the blur handler does not close it under the reader's finger.
            onMouseDown={(e) => e.preventDefault()}
            style={{
              width: PANEL_WIDTH,
              left: place?.left ?? 0,
              top: place?.top ?? 0,
              maxHeight: place?.maxHeight,
              // Not shown until it has been measured and placed.
              visibility: place ? "visible" : "hidden",
            }}
            className="fixed z-50 max-w-[calc(100vw-16px)] animate-sigma-overlay-in overflow-y-auto rounded-xl border border-[#232723] bg-[#151815] p-3 text-left text-white shadow-[0_10px_24px_-10px_rgba(0,0,0,0.7)]"
          >
            {/* The count first. The colour repeats the emblem's; the words
                carry the meaning. No verdict is worded here or anywhere. */}
            <p className="text-[12px] font-extrabold tabular-nums" style={{ color: look.color }}>
              {checkCountLine(result)}
            </p>
            <p className="mt-0.5 text-[10.5px] font-semibold text-[#8b938b]">
              The checks grade the risk plan on your own ticket. Not a prediction.
            </p>
            <p className="mt-1.5 text-[12px] font-semibold text-white">{result.reason}</p>
            <ul className="mt-2 space-y-1 border-t border-[#232723] pt-2">
              {rows.map((i) => {
                const flagged = i.pass === false;
                return (
                  <li key={i.key} className="flex items-start gap-2">
                    <span className="mt-px">
                      <CheckIcon pass={i.pass} soft={i.soft} size={14} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="min-w-0 text-[11.5px] font-bold text-white">{i.label}</span>
                        <span
                          className="shrink-0 text-[10.5px] font-semibold"
                          style={{
                            color: !flagged ? COLOR.muted : i.soft ? COLOR.warn : COLOR.rose,
                          }}
                        >
                          {statusWord(i)}
                        </span>
                      </span>
                      {flagged && (
                        <span className="block text-[11px] leading-snug text-[#c9d1c9]">{i.detail}</span>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
            {result.warnings.length > 0 && (
              <p className="mt-2 text-[11px] font-semibold leading-snug text-[#eab308]">
                {result.warnings.map((w) => w.detail).join(" ")} A warning only.
              </p>
            )}
            <p className="mt-2 border-t border-[#232723] pt-2 text-[10.5px] leading-snug text-[#8b938b]">
              The checks never block the Trade button.
            </p>
          </div>,
          document.body
        )}
    </>
  );
}
