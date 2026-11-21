"use client";
// The Max AI parts of the perps tab's right-hand column:
//   • MaxAiTopRow — in the order ticket card, the row directly under the
//     "Order ticket" heading and above Buy / Sell (founder, 2026-11-21): the
//     risk emblem on the left, the CONFLUENCE wheel in the centre, and on the
//     right the BULLISH / BEARISH badge above the Max AI switch. Under it,
//     the wheel's caption.
//   • MaxAiAdvancedCard — the Max AI area: a card of its own directly under
//     the Signals card (founder, 2026-11-21: the advanced metrics live from
//     Signals downward). Its header is the "Advanced" chevron that collapses
//     or reopens the whole area while Max AI stays on.
//   • MaxAiAdvancedSections — the four closed, expandable sections the area
//     starts with, in a fixed order (liquidation levels, confluences,
//     prediction markets, scheduled catalysts).
//   • MaxAiChecksLine — the risk checks' count, in the emblem's own words;
//     the area's last block, directly above the market analysis.
// THE WHEEL SHOWS THE CONFLUENCE SCORE (founder, 2026-11-21): how much of the
// weighted market-signal set agrees with the side on the ticket
// (confluenceFor in marketRead.ts). It is NOT the risk checks' figure any
// more: the stop loss, the 2:1 check, size risk and the rest are risk
// management and live only behind the emblem, so typing a stop cannot move
// the wheel. Its colour is the score's band, never the risk verdict.
// The wheel has these states, and its space is the same size in all of them
// so the ticket below never jumps:
//   • scored     – the ring with the score, inside a button that opens the
//                  list of signals. Needs only an ENTRY (a side plus a market
//                  order or a limit price); no size, stop or target.
//   • working    – the SAME ring, drawn as the grey track alone (no arc and
//                  no colour left over from the last score), with the dotted
//                  cube turning in its centre where the number goes. While
//                  there is an entry and either the score's inputs are still
//                  arriving (never longer than LOADER_MAX_MS, never shorter
//                  than LOADER_MIN_MS) or the user is changing the levels the
//                  score is computed from (until COMPUTE_SETTLE_MS after the
//                  last change). The ring is not a way into the signals panel
//                  for that time, and does not name a score.
//   • no entry   – the full ring, grey, reading 0%: nothing to measure yet.
//   • off        – Max AI is switched off: the grey ring and no number.
//   • locked     – (not subscribed) the grey ring with a lock. No percentage
//                  (not even 0%), no badge, no emblem, no loader, no tip and
//                  no Max AI area are RENDERED — not hidden with CSS —
//                  whatever the ticket holds.
// The switch is the real Max AI switch (useMaxAi: the same state that turns
// the chart overlay on). The badge is the market read's own lean and nothing
// else: "neutral" or no data prints NEUTRAL, never an invented direction, and
// it replaces every good-or-bad-trade wording.
// This file must never decide the subscription itself (no billing import; it
// is told through `subscribed`), never word a verdict, never send, block or
// delay an order, and never read storage or the clock during render. Its
// surfaces are the house ones, the same as the rest of the tab
// (columnTheme.ts).
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { ArrowDown, ArrowUp, ChevronDown, Lock, Minus } from "lucide-react";
import { cn, formatCompactUsd } from "@/features/max-ai/host";
import { COLOR, MICRO } from "@/features/max-ai/tokens";
import { useMaxAi } from "@/features/max-ai/core/MaxAiProvider";
import { MaxAiMark } from "@/features/max-ai/core/MaxAiToggle";
import { LiquidationHeatCard } from "@/features/max-ai/core/LiquidationHeatCard";
import { MarketReadPanel } from "@/features/max-ai/core/MarketReadPanel";
import {
  CONFLUENCE_DEFINITION,
  CONFLUENCE_HIGH,
  CONFLUENCE_LOW,
  confluenceFor,
  type Confluence,
  type Lean,
  type MarketRead,
} from "@/features/max-ai/core/marketRead";
import type { CheckResult } from "@/features/max-ai/core/riskCheck";
import { MacroPanel, countdown } from "@/features/max-ai/macro/MacroPanel";
import { PredictionStrip } from "@/features/max-ai/macro/PredictionStrip";
import { COLUMN } from "./columnTheme";
import { CubeLoader } from "./CubeLoader";
import type { PerpsAnalysis } from "./PerpsTicket";
import { RiskEmblem, checkCountLine } from "./RiskEmblem";
import { FOCUS_RING, SidebarSection, usePersistedOpen } from "./SidebarSection";

// The chart engine touches the DOM, so it loads on the client only.
const AnalysisChart = dynamic(() => import("@/features/max-ai/core/AnalysisChart"), { ssr: false });

/** Remembers whether the reader left the Advanced card open. */
export const MAXAI_ADVANCED_OPEN_KEY = "sigma:perps:maxai-advanced-open";

/** Remembers which of the Advanced card's four sections are open. */
export const ADVANCED_SECTIONS_KEY = "sigma:perps:advanced-sections:v1";

/** The one sentence a non-subscriber gets, under the locked row. */
export const MAXAI_SUBSCRIPTION_NOTE = "Max AI is part of the Sigma subscription";

/** The ticket card's inner width under which the wheel steps down: a 300px
 *  column less the column's and the card's own padding and border. */
const NARROW_ROW_PX = 262;

/** The ring. `pct` null draws the grey track alone; a number adds the arc. */
function Wheel({
  size,
  stroke,
  pct,
  color,
  children,
}: {
  size: number;
  stroke: number;
  pct: number | null;
  color?: string;
  children?: ReactNode;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <span className="relative block" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={COLUMN.border} strokeWidth={stroke} />
        {pct != null && pct > 0 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - pct / 100)}
            className="transition-[stroke-dashoffset] duration-300 ease-out"
          />
        )}
      </svg>
      {children != null && (
        <span className="absolute inset-0 flex items-center justify-center">{children}</span>
      )}
    </span>
  );
}

const LEAN_BADGE: Record<Lean, { word: string; spoken: string; className: string }> = {
  up: {
    word: "Bullish",
    spoken: "bullish",
    className: "border-[#4ade80]/50 bg-[#4ade80]/[0.10] text-[#4ade80]",
  },
  down: {
    word: "Bearish",
    spoken: "bearish",
    className: "border-[#fb7185]/50 bg-[#fb7185]/[0.10] text-[#fb7185]",
  },
  neutral: {
    word: "Neutral",
    spoken: "neutral",
    className: "border-[#232723] bg-[#1e221e] text-[#8b938b]",
  },
};

/** The Max AI switch: its name, then the track. In a narrow column the side
 *  cell (76px at a 280px column) is narrower than the two side by side, so
 *  the name sits above the track there instead of spilling out of the cell. */
// `max-lg:`: under the tab grid's breakpoint the row is used by touch, so the
// emblem, this switch and the section headers are at least 40px tall there.
// Desktop sizes are untouched.
const SWITCH_ROW = "group inline-flex h-7 max-w-full items-center gap-1 rounded-lg px-0.5 max-lg:min-h-10";
const SWITCH_STACKED = "h-auto flex-col gap-0.5 py-0.5";

/** The height the badge and its caption take, kept when there is no badge so
 *  the switch under it does not move when an entry appears. */
const BADGE_SLOT = "h-[36px]";

/** The score's band decides the ring's colour: 60 and above green, 40 and
 *  below rose, between them the neutral soft grey. The number is always
 *  printed in the ring, so the colour is never the only carrier. */
export const confluenceColor = (score: number) =>
  score >= CONFLUENCE_HIGH ? COLOR.up : score <= CONFLUENCE_LOW ? COLOR.rose : COLOR.soft;

/** Once shown, the loader stays at least this long, so it never flashes. */
const LOADER_MIN_MS = 300;
/** A source that never answers must not leave the wheel spinning: after this
 *  long the score is shown from whatever signals have data. */
const LOADER_MAX_MS = 8000;

/** Whether the loader is drawn.
 *  `loading` = an input of the read is still arriving, whether or not there
 *  is an entry. `wanted` = the loader may be drawn at all (a subscriber with
 *  Max AI on and an entry on the ticket).
 *  The 8-second give-up is counted against the LOADING INPUTS, not against
 *  the entry: clearing the limit price and typing another while a source is
 *  stuck must not buy that source another 8 seconds of cube. It is forgotten
 *  only when the inputs themselves settle.
 *  Timers only; the clock is never read during render. */
function useLoaderGate(loading: boolean, wanted: boolean): boolean {
  // Set when LOADER_MAX_MS ran out with the inputs still loading; cleared
  // when they settle, so a later load (a timeframe switch) can show the
  // loader again.
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    if (!loading) {
      setGaveUp(false);
      return;
    }
    const t = setTimeout(() => setGaveUp(true), LOADER_MAX_MS);
    return () => clearTimeout(t);
  }, [loading]);

  const active = wanted && loading && !gaveUp;
  // Held true for LOADER_MIN_MS after it first shows.
  const [held, setHeld] = useState(false);
  const shownAt = useRef<number | null>(null);
  useEffect(() => {
    if (active) {
      if (shownAt.current === null) shownAt.current = performance.now();
      setHeld(true);
      return;
    }
    if (shownAt.current === null) return;
    const release = () => {
      shownAt.current = null;
      setHeld(false);
    };
    const left = LOADER_MIN_MS - (performance.now() - shownAt.current);
    if (left <= 0) {
      release();
      return;
    }
    const t = setTimeout(release, left);
    return () => clearTimeout(t);
  }, [active]);
  // `active` covers the render before the effect has run, so the score is
  // never painted for a frame ahead of the loader. `wanted &&`: the minimum
  // hold never keeps a loader up once the entry is gone.
  return wanted && (held || active);
}

/** How long after the LAST change to the score's levels the loader keeps
 *  turning: it spans the typing and settles half a second after it stops. */
const COMPUTE_SETTLE_MS = 500;

/** True from a change of `key` until COMPUTE_SETTLE_MS after the last one.
 *  `key` is the levels the score is computed from, as typed. The first key
 *  (mount, a market switch) is not a change.
 *  The change is noticed DURING render (state adjusted from a prop), not in
 *  an effect: an effect would let the new score paint for a frame before the
 *  loader covered it. The timer is the only clock; it restarts on every
 *  change and is cleared on unmount. */
function useComputingWindow(key: string): boolean {
  const [seen, setSeen] = useState(key);
  const [computing, setComputing] = useState(false);
  if (seen !== key) {
    setSeen(key);
    setComputing(true);
  }
  useEffect(() => {
    if (!computing) return;
    const t = setTimeout(() => setComputing(false), COMPUTE_SETTLE_MS);
    return () => clearTimeout(t);
  }, [key, computing]);
  return computing || seen !== key;
}

const leanWord = (l: Lean | null) =>
  l === "up" ? "Leans up" : l === "down" ? "Leans down" : l === "neutral" ? "Neutral" : "No data";

function LeanGlyph({ lean }: { lean: Lean | null }) {
  const Icon = lean === "up" ? ArrowUp : lean === "down" ? ArrowDown : Minus;
  return (
    <span
      className="mt-px flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#1e221e]"
      style={{ color: lean === "up" ? COLOR.up : lean === "down" ? COLOR.rose : COLOR.muted }}
    >
      <Icon size={10} strokeWidth={3} aria-hidden />
    </span>
  );
}

const TIP_WIDTH = 264;
const TIP_GAP = 8;

/** The cube's drawn size inside the ring, per wheel size. The ring's inner
 *  circle is 74px across at the 88px wheel and 60px at the 72px one; the
 *  cube's square must fit it corner to corner (its diagonal is 57px and 45px)
 *  with room to spare, because a turning cube reaches its square's edges. */
const CUBE_IN_WHEEL = { wide: 40, narrow: 32 } as const;

/** The wheel as a button, and the panel it opens: what the score is, the
 *  seven signals with their weights and which way each leans against the
 *  ticket's side, and how many had data. Opens on hover, on keyboard focus
 *  and on a tap (pinned), and closes on Escape or a press outside — the same
 *  pattern as the risk emblem's panel. Drawn in a portal with fixed
 *  coordinates because the column clips sideways. A press on the panel is
 *  swallowed, so it can never become a press on what is behind it.
 *  `busy` (the score is being worked out): the button stays where it is — it
 *  is the ring — but opens nothing, closes a panel that was open, and its
 *  name says "working" instead of the score that is being replaced. It is
 *  aria-disabled rather than disabled so that keyboard focus resting on it is
 *  not thrown away every time a level is typed. */
function ConfluenceTip({
  read,
  side,
  confluence,
  busy = false,
  children,
}: {
  read: MarketRead;
  side: "buy" | "sell";
  confluence: Confluence;
  busy?: boolean;
  children: ReactNode;
}) {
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
  // A panel open when the working window starts would go on showing the
  // signals of the score being replaced. Closed during render (state adjusted
  // from a prop) so it is never painted beside the loader.
  if (busy && (open || pinned)) {
    setOpen(false);
    setPinned(false);
  }

  // Centred on the wheel, below it when it fits there, else above, else on
  // whichever side has more room with its own scroll.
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

  // Re-placed when it opens, when its content changes and on scroll / resize.
  useLayoutEffect(() => {
    if (!open) return;
    measure();
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, [open, measure, read, side]);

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

  const want: Lean = side === "buy" ? "up" : "down";
  const withData = read.factors.filter((f) => f.lean != null).length;
  const { score } = confluence;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={
          busy
            ? "Confluence: working out the score."
            : score == null
              ? "Confluence: no market signal has data yet. Show the signals."
              : `Confluence ${score}% for this ${side}. Show the signals.`
        }
        aria-disabled={busy || undefined}
        aria-expanded={open && !busy}
        aria-describedby={open && !busy ? panelId : undefined}
        data-confluence={busy ? "working" : (score ?? "none")}
        // Mouse only: a touch also fires an enter, and opening there would
        // make the click that follows close it again.
        onPointerEnter={(e) => {
          if (!busy && e.pointerType === "mouse") setOpen(true);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse" && !pinned) setOpen(false);
        }}
        // Keyboard focus only; a click is handled by onClick.
        onFocus={(e) => {
          if (!busy && e.currentTarget.matches(":focus-visible")) setOpen(true);
        }}
        onBlur={close}
        onClick={() => {
          if (busy) return;
          if (pinned) close();
          else {
            setOpen(true);
            setPinned(true);
          }
        }}
        className={cn("block rounded-full", busy && "cursor-default", FOCUS_RING)}
      >
        {children}
      </button>
      {open &&
        !busy &&
        createPortal(
          <div
            ref={panelRef}
            id={panelId}
            role="tooltip"
            data-confluence-panel
            // Keeps focus on the wheel while the panel is pressed or
            // scrolled, so the blur handler does not close it.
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
            <p
              className="text-[12px] font-extrabold tabular-nums"
              style={{ color: score == null ? COLOR.muted : confluenceColor(score) }}
            >
              {score == null ? "Confluence: no signal has data yet" : `Confluence ${score}% for this ${side}`}
            </p>
            <p className="mt-0.5 text-[11px] leading-snug text-[#8b938b]">{CONFLUENCE_DEFINITION}</p>
            <ul className="mt-2 space-y-1.5 border-t border-[#232723] pt-2">
              {read.factors.map((f) => (
                <li key={f.key} className="flex items-start gap-2">
                  <LeanGlyph lean={f.lean} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0 text-[11.5px] font-bold text-white">
                        {f.label}
                        {f.estimated && <span className="ml-1 text-[10px] font-bold uppercase text-[#8b938b]">est.</span>}
                      </span>
                      <span className="shrink-0 text-[10.5px] font-semibold tabular-nums text-[#8b938b]">
                        Weight {f.weight}%
                      </span>
                    </span>
                    {/* Which way it leans, then what that is to THIS ticket:
                        said in words, the colour only repeats it. */}
                    <span className="block text-[11px] leading-snug">
                      <span className="text-[#c9d1c9]">{leanWord(f.lean)}</span>
                      <span className="text-[#8b938b]"> · </span>
                      {f.lean == null ? (
                        <span className="text-[#8b938b]">not counted</span>
                      ) : f.lean === "neutral" ? (
                        <span className="text-[#8b938b]">counts half</span>
                      ) : f.lean === want ? (
                        <span className="font-semibold text-[#4ade80]">with this {side}</span>
                      ) : (
                        <span className="font-semibold text-[#fb7185]">against this {side}</span>
                      )}
                    </span>
                    {/* The credit belongs beside a reading. A signal with no
                        data has none, so no source is named under it. */}
                    {f.source && f.lean != null && (
                      <span className="block text-[10px] font-semibold text-[#8b938b]">{f.source}</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-2 border-t border-[#232723] pt-2 text-[11px] font-semibold tabular-nums text-[#c9d1c9]">
              {withData} of {read.factors.length} signals have data
            </p>
            <p className="mt-1 text-[10.5px] leading-snug text-[#8b938b]">
              Risk checks such as the stop loss are separate: see the emblem.
            </p>
          </div>,
          document.body
        )}
    </>
  );
}

export function MaxAiTopRow({
  result,
  hasEntry,
  side,
  read,
  confluenceRead,
  pending,
  scoreKey,
  subscribed,
  onEnabledChange,
  className,
}: {
  /** The risk-check result. Read by the emblem ONLY; the wheel never sees it. */
  result: CheckResult;
  /** True when the ticket has an entry: a side plus either a market order or
   *  a limit price. No size, stop or target is needed. */
  hasEntry: boolean;
  /** The side on the ticket: what the signals are measured against. */
  side: "buy" | "sell";
  /** The MARKET's own read (analysis.read): the badge's lean. Nothing from
   *  the ticket is in it, so a typed target cannot move the badge. */
  read: MarketRead;
  /** The read the WHEEL scores (PerpsAnalysis.confluenceRead): `read` with
   *  the liquidation signal measured along the ticket's path when it has a
   *  target on its side of the entry. Omitted: the wheel scores `read`. */
  confluenceRead?: MarketRead;
  /** True while an input of the read is still loading (candles, the
   *  liquidation estimate or the macro feed). */
  pending: boolean;
  /** The levels the score is computed from, as the user typed them: the
   *  side, the order type, the limit price and the target — never the stop or
   *  the size. Only compared for change: each change shows the loader in the
   *  wheel's centre until the typing has stopped. */
  scoreKey: string;
  /** The subscription gate, decided by the tab and only passed through here. */
  subscribed: boolean;
  /** Told after the switch is pressed, with the new state, so the ticket can
   *  open the Max AI area (under the Signals card) when Max AI is turned on. */
  onEnabledChange: (on: boolean) => void;
  className?: string;
}) {
  const { enabled, setEnabled } = useMaxAi();
  // 88px, or 72px in a narrow column. Measured after mount (never during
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
  const noteId = useId();
  // Max AI output exists only for a subscriber with the switch on.
  const live = subscribed && enabled;
  const lean = read.lean;
  const badge = LEAN_BADGE[lean];
  const figure = narrow ? "text-[17px]" : "text-[20px]";
  // The wheel and its tip score the path-aware read; the badge above reads
  // the market's own (`read`). They are the same object until the ticket has
  // a target on its side of the entry.
  const scored = confluenceRead ?? read;
  const confluence = confluenceFor(scored, side);
  // Never for a non-subscriber, with Max AI off or without an entry.
  const loaderWanted = live && hasEntry;
  const inputsLoading = useLoaderGate(pending, loaderWanted);
  // The user is changing the score's levels. The window (500 ms) is longer
  // than the loader's minimum display, so it needs no hold of its own.
  const computing = useComputingWindow(scoreKey) && loaderWanted;
  // One loader for both reasons: it is the same element across keystrokes,
  // so the cube keeps turning instead of restarting.
  const working = inputsLoading || computing;

  return (
    <div className={className}>
      {/* Equal side cells keep the wheel on the card's centre line. */}
      <div ref={rowRef} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5">
        {/* LEFT: the risk emblem, the only home of the risk checks. Its panel
            is placed against this cell. It sits on the card's text column
            (flush left, the same left edge as the headings below the row)
            and 3px under the cell's centre line (founder, 2026-11-21). */}
        <div className="flex min-w-0 items-center justify-start self-stretch">
          {live && <RiskEmblem result={result} className="translate-y-[3px] max-lg:h-10 max-lg:w-10" />}
        </div>

        {/* CENTRE: the wheel. */}
        {!subscribed ? (
          <Wheel size={size} stroke={stroke} pct={null}>
            <Lock size={narrow ? 20 : 24} aria-hidden className="text-[#8b938b]" />
          </Wheel>
        ) : !enabled ? (
          <Wheel size={size} stroke={stroke} pct={null} />
        ) : !hasEntry ? (
          // No entry on the ticket: the same ring, grey, at zero. The number
          // is in the muted colour.
          <span role="img" aria-label="Confluence 0%. There is no entry on the ticket to measure yet.">
            <Wheel size={size} stroke={stroke} pct={0}>
              <span aria-hidden className={cn("font-extrabold tabular-nums text-[#8b938b]", figure)}>
                0%
              </span>
            </Wheel>
          </span>
        ) : (
          // ONE tree for "working" and "scored": the ring never leaves, only
          // what is in it changes. The wrapper is the wheel's exact box in
          // both, so nothing around it moves.
          <span className="relative block" style={{ width: size, height: size }} data-wheel-state={working ? "working" : "scored"}>
            <ConfluenceTip read={scored} side={side} confluence={confluence} busy={working}>
              {working ? (
                // The grey track alone: the arc and colour of the score being
                // replaced must not stand beside the loader.
                <Wheel size={size} stroke={stroke} pct={null} />
              ) : confluence.score == null ? (
                // Settled, and no signal has data: a dash, never a made-up figure.
                <Wheel size={size} stroke={stroke} pct={0}>
                  <span aria-hidden className={cn("font-extrabold tabular-nums text-[#8b938b]", figure)}>
                    –
                  </span>
                </Wheel>
              ) : (
                <Wheel size={size} stroke={stroke} pct={confluence.score} color={confluenceColor(confluence.score)}>
                  <span className={cn("font-extrabold tabular-nums text-white", figure)}>{confluence.score}%</span>
                </Wheel>
              )}
            </ConfluenceTip>
            {/* The loader, where the number goes. A SIBLING of the button, not
                a child: a button's content is presentational to a screen
                reader, which would drop the loader's status role. It takes no
                pointer input, so the ring under it keeps its own. It is the
                same element for the whole working window (both reasons, every
                keystroke), so the cube keeps turning instead of restarting. */}
            {working && (
              <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <CubeLoader box={narrow ? CUBE_IN_WHEEL.narrow : CUBE_IN_WHEEL.wide} />
              </span>
            )}
          </span>
        )}

        {/* RIGHT: the market-read badge above the Max AI switch. */}
        <div className="flex min-w-0 flex-col items-center gap-1.5">
          <div className={cn("flex flex-col items-center justify-end", BADGE_SLOT)}>
            {/* Not while the INPUTS are still arriving: a lean worked out
                from them would sit beside "working". It stays through the
                computing window, though: the market's own read does not
                depend on the levels being typed. */}
            {live && hasEntry && !inputsLoading && (
              <span
                role="img"
                aria-label={`Market read: ${badge.spoken}. A weighted read of market signals, not a forecast.`}
                data-market-read={lean}
                className="flex animate-sigma-overlay-in flex-col items-center"
              >
                <span
                  className={cn(
                    "inline-flex h-5 items-center rounded-full border px-2 text-[10px] font-extrabold uppercase leading-none tracking-wider",
                    badge.className
                  )}
                >
                  {badge.word}
                </span>
                <span className="mt-0.5 text-[10px] font-semibold leading-[14px] text-[#8b938b]">Market read</span>
              </span>
            )}
          </div>
          {subscribed ? (
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label="Max AI"
              data-maxai-switch
              onClick={() => {
                const next = !enabled;
                setEnabled(next);
                onEnabledChange(next);
              }}
              className={cn(SWITCH_ROW, narrow && SWITCH_STACKED, FOCUS_RING)}
            >
              <MaxAiMark className="whitespace-nowrap text-[11px]" />
              {/* The house `sm` switch (MaxAiToggle). On and off differ by
                  knob position as well as by colour. */}
              <span
                aria-hidden
                className={cn(
                  "relative box-border h-4 w-7 shrink-0 rounded-full border transition-colors duration-150",
                  enabled ? "border-green-400 bg-green-500" : "border-[#2c322c] bg-[#232723]"
                )}
              >
                <span
                  className={cn(
                    "absolute top-[1px] h-3 w-3 rounded-full shadow-[0_1px_2px_rgba(0,0,0,0.5)] transition-[left,background-color] duration-150",
                    enabled ? "left-[13px] bg-black" : "left-[1px] bg-[#8a938a]"
                  )}
                />
              </span>
            </button>
          ) : (
            // aria-disabled rather than disabled: it stays focusable, so the
            // reason (the sentence under the row) is read out, and it does
            // nothing when pressed.
            <button
              type="button"
              role="switch"
              aria-checked={false}
              aria-disabled="true"
              aria-label="Max AI, locked"
              aria-describedby={noteId}
              data-maxai-switch="locked"
              className={cn(SWITCH_ROW, narrow && SWITCH_STACKED, "cursor-not-allowed", FOCUS_RING)}
            >
              <span className="opacity-40 grayscale">
                <MaxAiMark className="whitespace-nowrap text-[11px]" />
              </span>
              {/* The greyed track with a lock where the knob would be: the
                  same width as the live switch, so it fits the same cell at
                  280px, and "locked" is a glyph, not only a colour. */}
              <span
                aria-hidden
                className="box-border flex h-4 w-7 shrink-0 items-center justify-center rounded-full border border-[#2c322c] bg-[#1e221e]"
              >
                <Lock size={10} strokeWidth={2.5} className="text-[#8b938b]" />
              </span>
            </button>
          )}
        </div>
      </div>

      {!subscribed ? (
        <p id={noteId} className="mt-1.5 text-center text-[11px] font-semibold leading-snug text-[#8b938b]">
          {MAXAI_SUBSCRIPTION_NOTE}
        </p>
      ) : (
        <p className="mt-1.5 text-center text-[10px] font-bold uppercase tracking-wide text-[#8b938b]">
          {enabled ? "Confluence" : "Max AI is off"}
        </p>
      )}
    </div>
  );
}

/** THE MAX AI AREA: one card, directly under the Signals card and framed
 *  like it (SidebarSection), so the column reads as one system. Its header is
 *  the "Advanced" chevron — it used to be a bare chevron under the ticket's
 *  size chips; the ticket card now ends at the chips, and the control sits on
 *  the thing it opens. The open/closed choice is the same stored key as
 *  before, which the ticket's Max AI switch also writes (on = open).
 *  It renders NOTHING with Max AI switched off, and the caller does not
 *  render it for a non-subscriber. The body is mounted only while open: it
 *  holds chart instances, and there must never be a second copy of it. */
export function MaxAiAdvancedCard({ children }: { children: ReactNode }) {
  const { enabled } = useMaxAi();
  // Closed by default; the stored choice arrives after hydration (never read
  // during render).
  const [open, setOpen] = usePersistedOpen(MAXAI_ADVANCED_OPEN_KEY, false);
  if (!enabled) return null;
  return (
    <SidebarSection
      title="Advanced"
      lead={<MaxAiMark className="shrink-0 text-[11px]" />}
      open={open}
      onToggle={() => setOpen(!open)}
      // `relative`: the containing block of the `sr-only` spans inside the
      // sections, so none of them is positioned against the column.
      className="relative"
    >
      {children}
    </SidebarSection>
  );
}

/** What the risk checks found, as a count, in exactly the words the emblem's
 *  panel uses (checkCountLine) so the two can never differ. It is drawn after
 *  the four sections, directly above the market-analysis block. Plain text: not a banner, not a control. The count is
 *  in the soft colour, the rest muted; the words carry the meaning. */
export function MaxAiChecksLine({ result, className }: { result: CheckResult; className?: string }) {
  const line = checkCountLine(result);
  // "2 of 7" | " checks passed, 1 warning"
  const cut = line.indexOf(" checks");
  return (
    <p
      data-checks-line
      className={cn("text-[11px] font-semibold leading-4 tabular-nums text-[#8b938b]", className)}
    >
      {cut > 0 ? (
        <>
          <span className="text-[#c9d1c9]">{line.slice(0, cut)}</span>
          {line.slice(cut)}
        </>
      ) : (
        line
      )}
    </p>
  );
}

// ── The Advanced card's four sections ────────────────────────────────────────
type SectionKey = "liquidation" | "confluences" | "predictions" | "catalysts";
const SECTION_KEYS: SectionKey[] = ["liquidation", "confluences", "predictions", "catalysts"];
/** All four closed until the reader opens one. */
const ALL_CLOSED: Record<SectionKey, boolean> = {
  liquidation: false,
  confluences: false,
  predictions: false,
  catalysts: false,
};

function Section({
  title,
  summary,
  open,
  onToggle,
  children,
}: {
  title: string;
  /** One line, shown only while closed. */
  summary: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const bodyId = useId();
  return (
    // No rule above the first one: it sits directly under the card's header.
    <section className="min-w-0 border-t border-[#232723] first:border-t-0">
      <h3>
        {/* The summary has its own line: beside the title it would be the
            first thing a 280px column cuts off. */}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? bodyId : undefined}
          onClick={onToggle}
          className={cn(
            "block w-full min-w-0 rounded-md py-2 text-left max-lg:flex max-lg:min-h-10 max-lg:flex-col max-lg:justify-center",
            FOCUS_RING
          )}
        >
          <span className="flex items-center justify-between gap-2">
            <span className={cn(MICRO, "min-w-0 truncate text-[#c9d1c9]")}>{title}</span>
            <ChevronDown
              size={13}
              aria-hidden
              className={cn("shrink-0 text-[#8b938b] transition-transform duration-150", open && "rotate-180")}
            />
          </span>
          {!open && (
            <span className="mt-0.5 block truncate text-[11px] font-semibold tabular-nums text-[#8b938b]">
              <span className="sr-only">: </span>
              {summary}
            </span>
          )}
        </button>
      </h3>
      {open && (
        <div id={bodyId} className="min-w-0 animate-sigma-overlay-in pb-3">
          {children}
        </div>
      )}
    </section>
  );
}

// The clock for the catalysts summary, as an external store: the server
// snapshot is null, so no countdown is rendered until the browser has mounted.
const TICK_MS = 30_000;
const subscribeClock = (onTick: () => void) => {
  const id = setInterval(onTick, TICK_MS);
  return () => clearInterval(id);
};
const clockNow = () => Math.floor(Date.now() / TICK_MS) * TICK_MS;
const clockOnServer = () => null;

/** "<1%", "88%", ">99%" — the same wording the prediction strip uses. */
const oddsText = (p: number) => {
  const pct = p * 100;
  return pct < 1 ? "<1%" : pct > 99 ? ">99%" : `${Math.round(pct)}%`;
};

/** The four sections the Max AI area starts with, in the founder's order, all
 *  closed by default. The seven check rows are NOT listed here: they are in
 *  the risk emblem's panel. Nothing here changes the checks or the wheel
 *  (the Confluences section lists the MARKET's own read; the wheel scores
 *  the same signals, with the liquidation one read along the ticket's path
 *  once the ticket has a target). */
export function MaxAiAdvancedSections({
  analysis,
  symbol,
  className,
}: {
  /** The one analysis object the ticket also reads (usePerpsAnalysis). */
  analysis: PerpsAnalysis;
  /** The market's display name, e.g. "BTC-PERP". */
  symbol: string;
  className?: string;
}) {
  const [open, setOpen] = useState(ALL_CLOSED);
  // The stored choice arrives after mount; only real booleans for the four
  // known keys are taken from it.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(ADVANCED_SECTIONS_KEY);
      if (!raw) return;
      const stored: unknown = JSON.parse(raw);
      if (stored === null || typeof stored !== "object") return;
      const next = { ...ALL_CLOSED };
      for (const k of SECTION_KEYS) {
        const v = (stored as Record<string, unknown>)[k];
        if (typeof v === "boolean") next[k] = v;
      }
      setOpen(next);
    } catch {
      // Storage blocked or unreadable: all four stay closed.
    }
  }, []);
  const toggle = (k: SectionKey) =>
    setOpen((o) => {
      const next = { ...o, [k]: !o[k] };
      try {
        window.localStorage.setItem(ADVANCED_SECTIONS_KEY, JSON.stringify(next));
      } catch {
        // The choice still applies for this visit.
      }
      return next;
    });
  const now = useSyncExternalStore(subscribeClock, clockNow, clockOnServer);

  const { check, chart } = analysis;
  const { read, macro, heat } = analysis.analysis;

  // 1. Liquidation levels: the two figures for the selected range, ALWAYS
  // from Sigma's own estimate (heat.estimate), which is in dollars and is what
  // "Est." means here. heat.heat can be an outside source's map, whose sizes
  // are model intensity and not dollars; this line does not print the source,
  // so it must not print those figures. When the open card is showing the
  // outside source, the summary names it instead of giving numbers.
  const est = heat?.estimate;
  const estReady = est != null && est.state === "ready" && est.heat != null && est.heat.range === heat?.range;
  const liquidationSummary =
    heat == null || est == null
      ? "Not available"
      : heat.source?.kind === "coinglass"
        ? "CoinGlass model · sizes are not dollars"
        : estReady && est.heat
          ? `Est. ${formatCompactUsd(est.heat.longUsd)} longs · ${formatCompactUsd(est.heat.shortUsd)} shorts`
          : est.state === "loading" || est.state === "ready"
            ? "Loading…"
            : "Not available";

  // 3. Prediction markets: the leading market's outcome and its odds.
  const lead = macro?.feed?.predictions?.markets[0];
  const predictionSummary = lead
    ? `${lead.outcome} · odds ${oddsText(lead.probability)}`
    : macro?.feed?.predictions
      ? "No active markets"
      : macro?.state === "loading"
        ? "Loading…"
        : "Not connected";

  // 4. Scheduled catalysts: the next major event and how far off it is.
  const nextMajor =
    now === null ? undefined : macro?.feed?.events.find((e) => e.impact === "major" && e.at > now);
  const catalystSummary = !macro
    ? "Not connected"
    : macro.state === "loading" && !macro.feed
      ? "Loading…"
      : !macro.feed
        ? "Feed not connected"
        : nextMajor && now !== null
          ? `${nextMajor.title} ${countdown(nextMajor.at - now)}`
          : "No Fed decision listed";

  return (
    <div className={cn("min-w-0", className)}>
      <Section
        title="Liquidation levels"
        summary={liquidationSummary}
        open={open.liquidation}
        onToggle={() => toggle("liquidation")}
      >
        {heat ? (
          <LiquidationHeatCard
            heat={heat.heat}
            range={heat.range}
            onRange={heat.onRange}
            state={heat.state}
            exchange={heat.exchange}
            onExchange={heat.onExchange}
            source={heat.source}
            extras={heat.extras}
            symbol={symbol}
            className="min-w-0"
          />
        ) : (
          <p className="text-[12px] text-[#8b938b]">The liquidation estimate is not available here.</p>
        )}
      </Section>

      <Section
        title="Confluences"
        summary={read.headline}
        open={open.confluences}
        onToggle={() => toggle("confluences")}
      >
        <AnalysisChart
          bars={chart.bars}
          detections={chart.detections}
          liquidation={chart.liquidation}
          liquidationState={chart.liquidationState}
          stale={chart.stale}
          livePrice={chart.livePrice}
          live={chart.live}
          symbol={chart.symbol}
          result={check}
        />
        {/* The section header is the label; the panel prints its coverage. */}
        <MarketReadPanel read={read} hideLabel className="mt-3 border-t border-[#232723] pt-3" />
      </Section>

      <Section
        title="Prediction markets"
        summary={predictionSummary}
        open={open.predictions}
        onToggle={() => toggle("predictions")}
      >
        <PredictionStrip predictions={macro?.feed?.predictions} state={macro?.state ?? "error"} />
      </Section>

      <Section
        title="Scheduled catalysts"
        summary={catalystSummary}
        open={open.catalysts}
        onToggle={() => toggle("catalysts")}
      >
        {macro ? (
          // Flattened: this is a section of the Max AI card, not a card in it.
          <MacroPanel
            feed={macro.feed}
            state={macro.state}
            className="max-w-none rounded-none border-0 bg-transparent p-0"
          />
        ) : (
          <p className="text-[12px] text-[#8b938b]">Scheduled events are not connected here.</p>
        )}
      </Section>
    </div>
  );
}
