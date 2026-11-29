"use client";
// Shared pieces for the pre-trade card variants. Every variant keeps the same
// rules: the passed-weight figure is never shown without its definition one
// hover, focus or tap away; green appears only on PASS; reward-to-risk is its
// own figure and turns red under 2:1.
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Check, Minus, TriangleAlert, X } from "lucide-react";
import { cn } from "../../host";
import { COLOR } from "../../tokens";
import { Disclaimer } from "../MaxAiToggle";
import { PASSED_WEIGHT_DEFINITION, type CheckItem, type CheckResult } from "../riskCheck";

export const verdictColor = (result: CheckResult) =>
  result.verdict === "PASS" ? COLOR.up : COLOR.rose;

/** A soft check that did not pass is a warning (amber), never a failure. */
export const itemColor = (pass: boolean | null, soft?: boolean) =>
  pass == null ? COLOR.faint : pass ? COLOR.up : soft ? COLOR.warn : COLOR.rose;

/** A button that opens the passed-weight definition and the weight table. */
export function PassedWeightTip({
  result,
  children,
  className,
  tipClassName = "left-0",
}: {
  result: CheckResult;
  children: ReactNode;
  className?: string;
  tipClassName?: string;
}) {
  // `open` is what is drawn. `pinned` says a click or tap asked for it, so it
  // stays when the mouse leaves; hover and keyboard focus open it unpinned.
  // Hover, focus and click used to all flip one flag, so a tap (which fires
  // enter, focus AND click) could open the tip and close it in the same press.
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const tipId = useId();
  const close = useCallback(() => {
    setOpen(false);
    setPinned(false);
  }, []);
  // Escape and a press anywhere outside close it. A press inside the tip does
  // not: the reader is reading it (and may select its text).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (t && wrapRef.current?.contains(t)) return;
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
    <span
      ref={wrapRef}
      className="relative inline-flex"
      // Focus leaving the WHOLE wrapper closes it (Tab away). Focus moving
      // from the button to the tip — a press on the tip's text — does not:
      // the tip can take focus (tabIndex -1) so that move is visible here as
      // relatedTarget, instead of cancelling the press and with it text
      // selection.
      onBlur={(e) => {
        const next = e.relatedTarget as Node | null;
        if (next && wrapRef.current?.contains(next)) return;
        close();
      }}
    >
      <button
        type="button"
        aria-describedby={tipId}
        aria-label={`Checks passed, weighted: ${result.passedWeight}%. ${PASSED_WEIGHT_DEFINITION}`}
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
        // An engine without the :focus-visible selector throws on it; opening
        // is the safe fallback there (a pinned click still closes on a second
        // press, Escape or an outside press).
        onFocus={(e) => {
          let keyboard = true;
          try {
            keyboard = e.currentTarget.matches(":focus-visible");
          } catch {
            /* selector not supported */
          }
          if (keyboard) setOpen(true);
        }}
        onClick={() => {
          if (pinned) close();
          else {
            setOpen(true);
            setPinned(true);
          }
        }}
        className={cn(
          "relative shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
          className
        )}
      >
        {children}
      </button>
      <span
        id={tipId}
        role="tooltip"
        hidden={!open}
        // Focusable by a press only (never a Tab stop): see the wrapper's blur.
        tabIndex={-1}
        className={cn(
          "outline-none",
          // `hidden` the class, not only the attribute: a display utility would
          // otherwise override the attribute and leave the tip showing.
          open ? "block" : "hidden",
          "absolute top-full z-30 mt-2 w-[250px] animate-sigma-overlay-in rounded-xl border border-[#232723] bg-[#151815] p-3 text-left shadow-[0_10px_24px_-10px_rgba(0,0,0,0.7)]",
          tipClassName
        )}
      >
        <span className="block text-[11.5px] font-semibold text-white">{PASSED_WEIGHT_DEFINITION}</span>
        <span className="mt-2 block space-y-1">
          {result.items.map((i) => (
            <span key={i.key} className="flex items-center justify-between gap-3 text-[11px]">
              <span className={i.pass ? "text-[#c9d1c9]" : "text-[#8b938b]"}>{i.label}</span>
              <span className="tabular-nums text-[#8b938b]">
                {i.pass ? i.weight : 0} / {i.weight}
              </span>
            </span>
          ))}
        </span>
        {result.checked < result.items.length && (
          <span className="mt-2 block text-[10px] text-[#646c64]">
            {result.items.length - result.checked} not checked yet. Unchecked items earn nothing.
          </span>
        )}
      </span>
    </span>
  );
}

/** The ring alone, with the percentage inside. */
export function Ring({
  result,
  size,
  stroke = 5,
  textClassName = "text-[12px]",
}: {
  result: CheckResult;
  size: number;
  stroke?: number;
  textClassName?: string;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <span className="relative block" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={COLOR.border} strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={verdictColor(result)}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - result.passedWeight / 100)}
          className="transition-[stroke-dashoffset] duration-300 ease-out"
        />
      </svg>
      <span
        className={cn(
          "absolute inset-0 flex items-center justify-center font-extrabold tabular-nums text-white",
          textClassName
        )}
      >
        {result.passedWeight}%
      </span>
    </span>
  );
}

export function RatioFigure({ result, className }: { result: CheckResult; className?: string }) {
  const poor = result.ratio != null && result.ratio < 2;
  return (
    <span className={cn("inline-flex items-baseline gap-1.5", className)}>
      <span className="text-[9px] font-bold uppercase tracking-wide text-[#8b938b]">Reward to risk</span>
      <span
        className={cn(
          "text-[13px] font-extrabold tabular-nums",
          result.ratio == null ? "text-[#8b938b]" : poor ? "text-[#fb7185]" : "text-white"
        )}
      >
        {result.ratio == null ? "—" : `${result.ratio.toFixed(1)}:1`}
      </span>
      {poor && <span className="text-[10px] font-bold text-[#fb7185]">under 2:1</span>}
    </span>
  );
}

export function CheckIcon({
  pass,
  soft,
  size = 16,
}: {
  pass: boolean | null;
  soft?: boolean;
  size?: number;
}) {
  const glyph = Math.round(size * 0.62);
  const warn = pass === false && soft;
  return (
    <span
      style={{ width: size, height: size }}
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full",
        pass == null
          ? "bg-[#1e221e] text-[#8b938b]"
          : pass
            ? "bg-green-500/[0.16] text-green-300"
            : warn
              ? "bg-[#eab308]/[0.16] text-[#eab308]"
              : "bg-[#fb7185]/[0.16] text-[#fb7185]"
      )}
    >
      {pass == null ? (
        <Minus size={glyph} strokeWidth={3} />
      ) : pass ? (
        <Check size={glyph} strokeWidth={3} />
      ) : warn ? (
        <TriangleAlert size={glyph} strokeWidth={2.5} />
      ) : (
        <X size={glyph} strokeWidth={3} />
      )}
    </span>
  );
}

export const statusWord = (i: CheckItem) =>
  i.pass == null ? "Not checked" : i.pass ? "Passed" : i.soft ? "Warning" : "Failed";

/** The soft-warning disclaimer. It flags the ticket and blocks nothing. */
export function SoftWarnings({ result, className }: { result: CheckResult; className?: string }) {
  if (result.warnings.length === 0) return null;
  return (
    <div
      role="note"
      className={cn("rounded-lg border border-[#eab308]/30 bg-[#eab308]/[0.08] p-2.5", className)}
    >
      {result.warnings.map((w) => (
        <p key={w.key} className="flex items-start gap-1.5 text-[11.5px] font-semibold text-[#eab308]">
          <TriangleAlert size={13} className="mt-px shrink-0" />
          <span>{w.detail}</span>
        </p>
      ))}
      <p className="mt-1 text-[10.5px] text-[#8b938b]">
        A warning only. It does not block the order.
      </p>
    </div>
  );
}
export function CardFooter() {
  return (
    <>
      <p className="mt-2 text-[10px] font-semibold text-[#646c64]">
        A risk check on your own ticket, not a trade call.
      </p>
      <Disclaimer />
    </>
  );
}
