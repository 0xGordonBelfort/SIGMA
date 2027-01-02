"use client";
// The Max AI parts of the perps tab's left column:
//   • MaxAiTopRow — the CONFIDENCE CARD's content (the perps mockup's Rounds
//     2 and 5, built 2026-12-06: the score is a card of its own under the
//     rank bar; from 2026-11-21 this row opened the order ticket card): on
//     the left the round check button that RUNS the Confidence score with
//     the BULLISH / BEARISH badge directly under it, the CONFIDENCE wheel in
//     the centre, and at the right the timeframe stepper, the score's master
//     switch (founder, 2026-11-28). It still scores the ticket on screen.
//     The Max AI switch is in the Signals card's header.
//   • MaxAiSwitch — the Max AI on/off switch, drawn in the Signals card's
//     header where the status label used to be.
//   • MaxAiSections — the body of the Signals card (founder, 2026-11-21):
//     the analysis chart and, directly under it, the liquidation levels
//     (header, figures and map — no text under them) and the prediction
//     markets, open — all always on screen — then three one-line dropdown
//     rows, closed by default and remembered: signal metrics (the trend
//     line, the lean and the weighted signals that used to sit with the
//     chart), patterns (handed in by the card), scheduled catalysts.
//     EVERY BLOCK SITS DIRECTLY ON THE CARD'S OWN COLOUR (founder,
//     2026-11-21: "a single charcoal background throughout — no two-tone
//     bubbles"): no tile, well or bordered box inside the body; hairlines
//     and spacing separate the blocks. Controls keep their own styling.
//   • MaxAiChecksLine — the risk checks' count, a button that opens the
//     seven checks (RiskEmblem.tsx); the card's last block, directly above
//     the market analysis.
// THE WHEEL SHOWS THE CONFIDENCE SCORE (founder, 2026-11-28): how much of the weighted market-signal set agrees
// with the side on the ticket, on the selected timeframe (confidenceFor in
// marketRead.ts). It is NOT the risk checks' figure (that one is the "passed
// weight"): the stop loss, the 2:1 check, size risk and the rest are risk
// management and live only behind the checks line in the Signals card, so
// typing a stop cannot move the wheel. Its colour is the score's band, never the risk verdict.
// Once a score is on screen the top row publishes it (confidence/store.ts) so
// the main chart can draw its overlays and its microscope read.
// THE SCORE IS RUN BY THE CHECK BUTTON (founder, 2026-11-21). Until it is
// pressed for the ticket on screen the wheel is the grey 0% ring and there is
// no badge. A press shows the loader for at least RUN_MIN_MS and then the
// score; from then on the score is live and re-runs with the loader whenever
// its levels change. It is forgotten (grey ring again) when the size is
// cleared, when Max AI is switched off and on a market switch (the ticket
// remounts). The button is analysis only: it never sends, arms or confirms an
// order, and must never be given a handler that does.
// The wheel has these states, and its space is the same size in all of them
// so the ticket below never jumps:
//   • scored     – the ring with the score, inside a button that opens the
//                  list of signals. Needs the score to have been run and an
//                  ENTRY (a side plus a market order or a limit price).
//   • working    – the SAME ring, drawn as the grey track alone (no arc and
//                  no colour left over from the last score), with the dotted
//                  cube turning in its centre where the number goes. While
//                  there is an entry and either the score's inputs are still
//                  arriving (never longer than LOADER_MAX_MS, never shorter
//                  than LOADER_MIN_MS) or the user is changing the levels the
//                  score is computed from (until COMPUTE_SETTLE_MS after the
//                  last change). The ring is not a way into the signals panel
//                  for that time, and does not name a score.
//   • not run    – (and: no entry) the full ring, grey, reading 0%: nothing
//                  has been measured yet.
//   • off        – Max AI is switched off: the grey ring and no number.
//   • locked     – (not subscribed) the grey ring with a lock. No percentage
//                  (not even 0%), no badge, no check button, no loader, no tip and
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
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronLeft, ChevronRight, Lock, Minus } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { COLOR, MICRO } from "@/features/max-ai/tokens";
import { useMaxAi } from "@/features/max-ai/core/MaxAiProvider";
import { LiquidationHeatCard } from "@/features/max-ai/core/LiquidationHeatCard";
import { MarketReadPanel } from "@/features/max-ai/core/MarketReadPanel";
import {
  CONFIDENCE_DEFINITION,
  CONFIDENCE_HIGH,
  CONFIDENCE_LOW,
  confidenceFor,
  type Confidence,
  type Lean,
  type MarketRead,
} from "@/features/max-ai/core/marketRead";
import { CONFIDENCE_TFS, TF_LABEL, TF_WORDS, type ConfidenceTf } from "@/features/max-ai/confidence/timeframes";
import { setConfidenceView } from "@/features/max-ai/confidence/store";
import type { CheckResult } from "@/features/max-ai/core/riskCheck";
import type { LiqFreshness, LiqTotals } from "@/features/max-ai/core/analysisTypes";
import { CatalystsFreshness, MacroPanel, catalystsStale, countdown } from "@/features/max-ai/macro/MacroPanel";
import { Freshness } from "@/features/max-ai/core/Freshness";
import { PredictionBoardStrip } from "@/features/max-ai/macro/PredictionBoardStrip";
import { COLUMN } from "./columnTheme";
import { CubeLoader } from "./CubeLoader";
import type { PerpsAnalysis } from "./PerpsTicket";
import { ChecksLine } from "./RiskEmblem";
import { FOCUS_RING, usePersistedFlags } from "./SidebarSection";

// The chart engine touches the DOM, so it loads on the client only.
const AnalysisChart = dynamic(() => import("@/features/max-ai/core/AnalysisChart"), { ssr: false });

/** The one sentence a non-subscriber gets, under the locked row. */
export const MAXAI_SUBSCRIPTION_NOTE = "Maxx AI is part of the Sigma subscription";
/** That sentence's element id. The locked switch now sits in another card
 *  (the Signals header) and still names the sentence as its description, so
 *  the id is shared rather than generated in the row. One ticket is mounted
 *  at a time, so it is unique. */
export const MAXAI_SUBSCRIPTION_NOTE_ID = "sigma-perps-maxai-subscription-note";

/** The card's inner width under which the wheel's figure steps down. The
 *  left column's card is 272px wide, 246px inside its padding and border. */
const NARROW_ROW_PX = 230;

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
    className: "text-[#4ade80]",
  },
  down: {
    word: "Bearish",
    spoken: "bearish",
    className: "text-[#fb7185]",
  },
  neutral: {
    word: "Neutral",
    spoken: "neutral",
    className: "text-[#8b938b]",
  },
};

/** The Max AI switch's own box: the track with a few px around it to press.
 *  It is taller than the header line it sits on, so the negative margin keeps
 *  that line the height it had.
 *  `max-lg:`: under the tab grid's breakpoint the header is used by touch, so
 *  the check button and this switch are at least 40px tall there. */
const SWITCH_ROW =
  "group -my-1.5 inline-flex h-7 shrink-0 items-center rounded-lg px-1 max-lg:min-h-10 max-lg:px-2";

/** The left block — the check button with the badge under it. The block is
 *  exactly the button: it stays where the founder put it (flush left on the
 *  card's text column, 3px under the cell's centre line) and the badge's
 *  line HANGS under it, out of the flow and centred on it. A badge word is
 *  wider than the button, so it overhangs a few px each side, inside the
 *  card's padding; being out of the flow, it can move nothing when it
 *  appears or changes word. */
const CHECK_BLOCK = "relative flex shrink-0 translate-y-[3px]";
const BADGE_LINE = "absolute left-1/2 top-full mt-0.5 flex h-[14px] -translate-x-1/2 items-center justify-center";

/** The score's band decides the ring's colour: 60 and above green, 40 and
 *  below rose, between them the neutral soft grey. The number is always
 *  printed in the ring, so the colour is never the only carrier. */
export const confidenceColor = (score: number) =>
  score >= CONFIDENCE_HIGH ? COLOR.up : score <= CONFIDENCE_LOW ? COLOR.rose : COLOR.soft;

/** Once shown, the loader stays at least this long, so it never flashes. */
const LOADER_MIN_MS = 300;
/** A press on the check button shows the loader (and the button's pulse) for
 *  at least this long: with every input already in hand the score is instant,
 *  and a pulse shorter than this cannot be seen to have happened. */
const RUN_MIN_MS = 600;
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

/** The wheel: 72px across with a 6px ring at every column width (it was 88px
 *  in a wide column until the ticket was compacted, 2026-11-21, so that Place
 *  Order is on screen without scrolling). It keeps this size on a short
 *  window too, where the rest of the ticket is compacted (PerpsTicket.tsx):
 *  the inner circle (60px) is what holds the score at its type size, and
 *  "100%" is 60px wide. */
const WHEEL_PX = 72;
const WHEEL_STROKE = 6;
/** The cube's drawn size inside the ring. The ring's inner circle is 60px
 *  across; the cube's square must fit it corner to corner (its diagonal is
 *  45px) with room to spare, because a turning cube reaches its square's
 *  edges. */
const CUBE_IN_WHEEL = 32;

/** The ticket's side as the ticket names it. */
const sideWord = (side: "buy" | "sell") => (side === "buy" ? "long" : "short");

/** The wheel as a button, and the panel it opens: what the score is, on
 *  which timeframe, the six weighted signals with this timeframe's weights
 *  and which way each leans against the ticket's side, the RSI divergence
 *  bonus when there is one, and how many signals had data. Opens on hover, on keyboard focus
 *  and on a tap (pinned), and closes on Escape or a press outside — the same
 *  pattern as the checks line's panel. Drawn in a portal with fixed
 *  coordinates because the column clips sideways. A press on the panel is
 *  swallowed, so it can never become a press on what is behind it.
 *  `busy` (the score is being worked out): the button stays where it is — it
 *  is the ring — but opens nothing, closes a panel that was open, and its
 *  name says "working" instead of the score that is being replaced. It is
 *  aria-disabled rather than disabled so that keyboard focus resting on it is
 *  not thrown away every time a level is typed. */
function ConfidenceTip({
  read,
  side,
  confidence,
  busy = false,
  children,
}: {
  read: MarketRead;
  side: "buy" | "sell";
  confidence: Confidence;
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
  const { score } = confidence;
  const tf = TF_LABEL[read.timeframe];

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={
          busy
            ? "Confidence: working out the score."
            : score == null
              ? `Confidence: no trend read on the ${TF_WORDS[read.timeframe]} chart yet. Show the signals.`
              : `Confidence ${score}% for this ${sideWord(side)} on the ${TF_WORDS[read.timeframe]} chart. Show the signals.`
        }
        aria-disabled={busy || undefined}
        aria-expanded={open && !busy}
        aria-describedby={open && !busy ? panelId : undefined}
        data-confidence={busy ? "working" : (score ?? "none")}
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
            data-confidence-panel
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
              style={{ color: score == null ? COLOR.muted : confidenceColor(score) }}
            >
              {score == null ? `Confidence: no trend read on the ${tf} yet` : `Confidence ${score}% for this ${sideWord(side)} · ${tf}`}
            </p>
            <p className="mt-0.5 text-[11px] leading-snug text-[#8b938b]">{CONFIDENCE_DEFINITION}</p>
            <ul className="mt-2 space-y-1.5 border-t border-[#232723] pt-2">
              {read.factors.map((f) => (
                <li key={f.key} className="flex items-start gap-2">
                  <LeanGlyph lean={f.lean} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0 text-[11.5px] font-bold text-white">
                        {f.label}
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
                        <span className="text-[#8b938b]">neither way</span>
                      ) : f.lean === want ? (
                        <span className="font-semibold text-[#4ade80]">with this {sideWord(side)}</span>
                      ) : (
                        <span className="font-semibold text-[#fb7185]">against this {sideWord(side)}</span>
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
            {/* The event, apart from the weighted signals: it adds a flat bonus
                when it is on this side and nothing otherwise. */}
            <p className="mt-2 flex items-baseline justify-between gap-2 border-t border-[#232723] pt-2 text-[11px] leading-snug">
              <span className="min-w-0 font-bold text-white">RSI divergence</span>
              <span
                className={cn(
                  "shrink-0 font-semibold tabular-nums",
                  confidence.bonus > 0 ? "text-[#4ade80]" : "text-[#8b938b]"
                )}
              >
                {read.divergence == null
                  ? "None"
                  : confidence.bonus > 0
                    ? `${read.divergence.kind === "bullish" ? "Bullish" : "Bearish"} · +${confidence.bonus}`
                    : `${read.divergence.kind === "bullish" ? "Bullish" : "Bearish"} · no bonus`}
              </span>
            </p>
            <p className="mt-2 border-t border-[#232723] pt-2 text-[11px] font-semibold tabular-nums text-[#c9d1c9]">
              {withData} of {read.factors.length} signals have data
            </p>
            <p className="mt-1 text-[10.5px] leading-snug text-[#8b938b]">
              Risk checks such as the stop loss are separate: see the checks count under Signals.
            </p>
          </div>,
          document.body
        )}
    </>
  );
}

/** THE CONFIDENCE TIMEFRAME STEPPER: the current timeframe between a left
 *  and a right arrow; each press steps to the previous or next, wrapping at
 *  the ends, and ArrowLeft / ArrowRight do the same on either arrow. One
 *  64px by 28px box in the tile's charcoal (the mockup's Round 4, item 3,
 *  and Round 5, item 3: it was 80px wide and near-black, and sat 8px from
 *  the wheel). Every label sits in one grid cell with only the current one
 *  seen, so the box never changes width and the arrows never move under the
 *  pointer. The timeframe is said in words to assistive technology, and
 *  announced when it changes. */
function TimeframeCycler({ value, onChange }: { value: ConfidenceTf; onChange: (tf: ConfidenceTf) => void }) {
  const at = CONFIDENCE_TFS.indexOf(value);
  const step = (d: -1 | 1) => onChange(CONFIDENCE_TFS[(at + d + CONFIDENCE_TFS.length) % CONFIDENCE_TFS.length]);
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    step(e.key === "ArrowLeft" ? -1 : 1);
  };
  const prev = CONFIDENCE_TFS[(at - 1 + CONFIDENCE_TFS.length) % CONFIDENCE_TFS.length];
  const next = CONFIDENCE_TFS[(at + 1) % CONFIDENCE_TFS.length];
  const arrow = cn(
    "flex h-[22px] w-[18px] shrink-0 items-center justify-center rounded-md text-[#8b938b] transition-colors hover:text-white max-lg:h-10 max-lg:w-10",
    FOCUS_RING
  );
  return (
    <div
      role="group"
      aria-label="Confidence timeframe"
      data-confidence-tf={value}
      className="box-border flex h-7 w-16 items-center justify-between rounded-xl border border-[#232723] bg-[#1e221e] px-0.5 max-lg:h-auto max-lg:w-auto"
    >
      <button type="button" aria-label={`Previous timeframe: ${TF_WORDS[prev]}`} onClick={() => step(-1)} onKeyDown={onKeyDown} className={arrow}>
        <ChevronLeft size={14} aria-hidden />
      </button>
      <span className="grid text-center text-[11px] font-bold leading-[17px] tabular-nums text-white">
        {CONFIDENCE_TFS.map((tf) => (
          <span key={tf} aria-hidden className={cn("col-start-1 row-start-1", tf !== value && "invisible")}>
            {TF_LABEL[tf]}
          </span>
        ))}
      </span>
      {/* The timeframe in words for a screen reader, announced on a step. */}
      <span className="sr-only" aria-live="polite">
        {`${TF_WORDS[value]} timeframe`}
      </span>
      <button type="button" aria-label={`Next timeframe: ${TF_WORDS[next]}`} onClick={() => step(1)} onKeyDown={onKeyDown} className={arrow}>
        <ChevronRight size={14} aria-hidden />
      </button>
    </div>
  );
}

export function MaxAiTopRow({
  coin,
  hasEntry,
  hasSize,
  side,
  read,
  confidenceRead,
  timeframe,
  onTimeframe,
  pending,
  scoreKey,
  subscribed,
  className,
}: {
  /** The market on the ticket: the chart only draws a score published for
   *  its own coin. */
  coin: string;
  /** The Confidence timeframe: the master switch (confidence/timeframes.ts).
   *  The toggles beside the wheel set it, and the tab moves the chart with it. */
  timeframe: ConfidenceTf;
  onTimeframe: (tf: ConfidenceTf) => void;
  /** True when the ticket has an entry: a side plus either a market order or
   *  a limit price. */
  hasEntry: boolean;
  /** True when the ticket has a usable size. The size is not an input of the
   *  score; it is what makes the ticket worth scoring, so the check button is
   *  disabled without one and a score that was run is forgotten when it is
   *  cleared. */
  hasSize: boolean;
  /** The side on the ticket: what the signals are measured against. */
  side: "buy" | "sell";
  /** The MARKET's own read (analysis.read): the badge's lean. Nothing from
   *  the ticket is in it, so a typed target cannot move the badge. */
  read: MarketRead;
  /** The read the WHEEL scores (PerpsAnalysis.confidenceRead): the same
   *  signals taken at the ticket's entry and side, so a sweep block, the
   *  Fibonacci zone and the liquidity hunt are measured where the order is.
   *  Omitted: the wheel scores `read`. */
  confidenceRead?: MarketRead;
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
  className?: string;
}) {
  const { enabled } = useMaxAi();
  // A narrow column steps the figure down. Measured after mount (never during
  // render), so the first paint is the wide layout.
  const rowRef = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const row = rowRef.current;
    if (!row || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setNarrow(row.clientWidth < NARROW_ROW_PX));
    ro.observe(row);
    return () => ro.disconnect();
  }, []);
  const size = WHEEL_PX;
  const stroke = WHEEL_STROKE;
  // Max AI output exists only for a subscriber with the switch on.
  const live = subscribed && enabled;
  const lean = read.lean;
  const badge = LEAN_BADGE[lean];
  // The figure keeps its size (compacting must not shrink type); only a
  // narrow column, where it always was 17px, steps down.
  const figure = narrow ? "text-[17px]" : "text-[20px]";
  // The wheel and its tip score the read taken at the entry; the badge reads
  // the market's own (`read`).
  const scored = confidenceRead ?? read;
  const confidence = useMemo(() => confidenceFor(scored, side), [scored, side]);
  // WHETHER THE SCORE HAS BEEN RUN for this ticket. Set only by the check
  // button; dropped during render (state adjusted from props, so no frame
  // shows a score that should be gone) when the size is cleared or Max AI
  // goes off. A market switch remounts the ticket, which starts it false.
  const [run, setRun] = useState(false);
  if (run && !(live && hasSize)) setRun(false);
  // The press's own minimum window. A timer only; restarted by a second
  // press, cleared on unmount. "first" is the press that runs a score that
  // was not on screen: the badge waits for that one to land.
  const [pressed, setPressed] = useState<false | "first" | "again">(false);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (pressTimer.current) clearTimeout(pressTimer.current);
    },
    []
  );
  const runnable = live && hasSize && hasEntry;
  const runScore = () => {
    // Analysis only: this sets two flags of this row and nothing else.
    if (!runnable) return;
    setRun(true);
    setPressed(run ? "again" : "first");
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = setTimeout(() => {
      pressTimer.current = null;
      setPressed(false);
    }, RUN_MIN_MS);
  };
  // The score is on screen (or being worked out): it was run, and the ticket
  // still has what it needs. A limit ticket whose price is cleared shows the
  // grey ring until the price is back, without a second press.
  const scoring = run && runnable;
  // Never for a non-subscriber, with Max AI off, without an entry or before
  // the button has been pressed.
  const loaderWanted = scoring;
  const inputsLoading = useLoaderGate(pending, loaderWanted);
  // The user is changing the score's levels. The window (500 ms) is longer
  // than the loader's minimum display, so it needs no hold of its own.
  const computing = useComputingWindow(scoreKey) && loaderWanted;
  // One loader for both reasons: it is the same element across keystrokes,
  // so the cube keeps turning instead of restarting.
  const working = inputsLoading || computing || (pressed !== false && scoring);

  // THE CHART HEARS ABOUT THE SCORE HERE (confidence/store.ts): its overlays
  // and its microscope read exist only while a score is on screen. While a
  // new score is being worked out (a timeframe switch, a level being typed)
  // the last one stays published, so the chart does not blink; it is dropped
  // the moment no score is on screen, and on unmount (a market switch).
  useEffect(() => {
    if (!scoring) {
      setConfidenceView(null);
      return;
    }
    if (working) return;
    // Settled with no score (no trend read on this timeframe yet): nothing
    // is drawn, rather than the last timeframe's shapes.
    if (confidence.score == null) {
      setConfidenceView(null);
      return;
    }
    setConfidenceView({ coin, tf: timeframe, side, read: scored, confidence });
  }, [scoring, working, coin, timeframe, side, scored, confidence]);
  useEffect(() => () => setConfidenceView(null), []);

  return (
    <div className={className}>
      {/* Equal side cells keep the wheel on the card's centre line. */}
      <div ref={rowRef} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5">
        {/* LEFT: the button that runs the score, in the spot and footprint
            the risk emblem had: on the card's text column (flush left, the
            same left edge as the headings below the row) and 3px under the
            cell's centre line (founder, 2026-11-21). Directly under it and
            centred on it, the market-read badge (founder, 2026-11-21).
            The cell is kept when there is no button
            (not subscribed, Max AI off), so the wheel stays on the card's
            centre line.
            ROUND, OUTLINED AND SMALL on purpose: Place Order is a wide solid
            bar, and the two must never be mistaken for each other. Grey and
            disabled until the ticket has a size (and a limit ticket a
            price); green once pressed; a ring pulses around it while the
            score is being worked out and stops when it lands. The state is
            also in aria-pressed / aria-busy and in the tick's weight, so the
            colour is not the only carrier. */}
        <div className="flex min-w-0 items-center justify-start self-stretch">
          {live && (
            <div className={CHECK_BLOCK}>
            <button
              type="button"
              disabled={!runnable}
              aria-label="Run the Confidence score"
              aria-pressed={scoring}
              aria-busy={working}
              data-confidence-run={working ? "running" : scoring ? "done" : "idle"}
              onClick={runScore}
              className={cn(
                "relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition-colors duration-150 max-lg:h-10 max-lg:w-10",
                FOCUS_RING,
                scoring
                  ? "border-[#4ade80]/50 bg-[#4ade80]/[0.12] text-[#4ade80]"
                  : runnable
                    ? "border-[#232723] bg-[#1e221e] text-[#8b938b] hover:border-white/20 hover:text-white"
                    : "cursor-not-allowed border-[#232723] bg-[#1e221e] text-[#646c64]"
              )}
            >
              {working && (
                <>
                  {/* The pulse: a ring that grows and fades. It takes no
                      pointer input and no layout space. */}
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-0 animate-ping rounded-full border border-[#4ade80] motion-reduce:hidden"
                  />
                  {/* Reduced motion: the same ring, standing still. */}
                  <span
                    aria-hidden
                    className="pointer-events-none absolute -inset-[3px] hidden rounded-full border border-[#4ade80]/60 motion-reduce:block"
                  />
                </>
              )}
              <Check size={16} strokeWidth={scoring ? 3 : 2} aria-hidden />
            </button>
            {/* The badge: plain bold capitals in the lean's colour, no frame
                and no fill.
                Not while the INPUTS are still arriving: a lean worked out
                from them would sit beside "working". Not during the FIRST
                press's window either: the badge and the score land together.
                It stays through every later computing window, though: the
                market's own read does not depend on the levels being typed. */}
            <div className={BADGE_LINE}>
              {scoring && !inputsLoading && pressed !== "first" && (
                <span
                  role="img"
                  aria-label={`Market read: ${badge.spoken}. A weighted read of market signals, not a forecast.`}
                  data-market-read={lean}
                  className={cn(
                    "animate-sigma-overlay-in whitespace-nowrap text-[10px] font-bold uppercase leading-[14px] tracking-wide",
                    badge.className
                  )}
                >
                  {badge.word}
                </span>
              )}
            </div>
            </div>
          )}
        </div>

        {/* CENTRE: the wheel. */}
        {!subscribed ? (
          <Wheel size={size} stroke={stroke} pct={null}>
            <Lock size={20} aria-hidden className="text-[#8b938b]" />
          </Wheel>
        ) : !enabled ? (
          <Wheel size={size} stroke={stroke} pct={null} />
        ) : !scoring ? (
          // Not run yet (or nothing to run it on): the same ring, grey, at
          // zero. The number is in the muted colour.
          <span role="img" aria-label="Confidence 0%. The score has not been run for this ticket.">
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
            <ConfidenceTip read={scored} side={side} confidence={confidence} busy={working}>
              {working ? (
                // The grey track alone: the arc and colour of the score being
                // replaced must not stand beside the loader.
                <Wheel size={size} stroke={stroke} pct={null} />
              ) : confidence.score == null ? (
                // Settled, and no signal has data: a dash, never a made-up figure.
                <Wheel size={size} stroke={stroke} pct={0}>
                  <span aria-hidden className={cn("font-extrabold tabular-nums text-[#8b938b]", figure)}>
                    –
                  </span>
                </Wheel>
              ) : (
                <Wheel size={size} stroke={stroke} pct={confidence.score} color={confidenceColor(confidence.score)}>
                  <span className={cn("font-extrabold tabular-nums text-white", figure)}>{confidence.score}%</span>
                </Wheel>
              )}
            </ConfidenceTip>
            {/* The loader, where the number goes. A SIBLING of the button, not
                a child: a button's content is presentational to a screen
                reader, which would drop the loader's status role. It takes no
                pointer input, so the ring under it keeps its own. It is the
                same element for the whole working window (both reasons, every
                keystroke), so the cube keeps turning instead of restarting. */}
            {working && (
              <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <CubeLoader box={CUBE_IN_WHEEL} />
              </span>
            )}
          </span>
        )}

        {/* RIGHT: the Confidence timeframe (founder, 2026-11-28): ONE value
            at a time with a left and a right arrow that step through the five
            (5M 1H 1D 1W 1M), wrapping at the ends; it is the score's master
            switch. Every label is laid in one cell with only the current one
            seen, so the box is as wide as the widest label and stepping moves
            nothing (the exchange cycler's rule). The cell keeps its width
            with or without it, so the wheel stays on the card's centre line.
            Shown wherever the check button is (a subscriber with Max AI on). */}
        <div className="flex min-w-0 items-center justify-end self-stretch">
          {live && <TimeframeCycler value={timeframe} onChange={onTimeframe} />}
        </div>
      </div>

      {/* The word under the wheel, centred on it, 8px clear (the mockup's
          Round 4, item 2). One 15px line in every state, so the card's
          height never changes. */}
      {!subscribed ? (
        <p id={MAXAI_SUBSCRIPTION_NOTE_ID} className="mt-2 truncate text-center text-[10px] font-semibold leading-[15px] text-[#8b938b]" title={MAXAI_SUBSCRIPTION_NOTE}>
          {MAXAI_SUBSCRIPTION_NOTE}
        </p>
      ) : (
        <p className="mt-2 text-center text-[10px] font-bold uppercase leading-[15px] tracking-wide text-[#8b938b]">
          {enabled ? "Confidence" : "Maxx AI is off"}
        </p>
      )}
    </div>
  );
}

/** The Max AI switch, in the Signals card's header (founder, 2026-11-21: it
 *  sits where the card's status label was). It is the real switch — useMaxAi,
 *  the same state that turns the chart overlay on — and the track alone: the
 *  wordmark is the card's title, directly to its left, and its accessible
 *  name is unchanged. A sibling of the card's show/hide button, never inside
 *  it, so a press here cannot collapse the card. */
export function MaxAiSwitch({
  subscribed,
  onEnabledChange,
  describedBy,
  className,
}: {
  /** The subscription gate, decided by the tab and only passed through here. */
  subscribed: boolean;
  /** Told after a press, with the new state. */
  onEnabledChange?: (on: boolean) => void;
  /** The id of the subscription sentence, when it is on screen. */
  describedBy?: string;
  className?: string;
}) {
  const { enabled, setEnabled } = useMaxAi();
  if (subscribed)
    return (
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label="Maxx AI"
        data-maxai-switch
        onClick={(e) => {
          e.stopPropagation();
          const next = !enabled;
          setEnabled(next);
          onEnabledChange?.(next);
        }}
        className={cn(SWITCH_ROW, FOCUS_RING, className)}
      >
        {/* The house `sm` switch (MaxAiToggle). On and off differ by knob
            position as well as by colour. */}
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
    );
  return (
    // aria-disabled rather than disabled: it stays focusable, so the reason
    // (the subscription sentence) is read out, and it does nothing when
    // pressed.
    <button
      type="button"
      role="switch"
      aria-checked={false}
      aria-disabled="true"
      aria-label="Maxx AI, locked"
      aria-describedby={describedBy}
      data-maxai-switch="locked"
      onClick={(e) => e.stopPropagation()}
      className={cn(SWITCH_ROW, "cursor-not-allowed", FOCUS_RING, className)}
    >
      {/* The greyed track with a lock where the knob would be: the same width
          as the live switch, and "locked" is a glyph, not only a colour. */}
      <span
        aria-hidden
        className="box-border flex h-4 w-7 shrink-0 items-center justify-center rounded-full border border-[#2c322c] bg-[#1e221e]"
      >
        <Lock size={10} strokeWidth={2.5} className="text-[#8b938b]" />
      </span>
    </button>
  );
}

/** What the risk checks found, as a count, and the way into the seven checks
 *  themselves: the line is a button that opens their panel (ChecksLine in
 *  RiskEmblem.tsx, which words both, so the two can never differ). It is
 *  drawn after the sections, directly above the market-analysis block. */
export function MaxAiChecksLine({ result, className }: { result: CheckResult; className?: string }) {
  return <ChecksLine result={result} className={className} />;
}

// ── The Signals card's body ──────────────────────────────────────────────────
/** One always-visible block of the Signals card's body (the chart, the
 *  liquidation levels, the prediction markets; the pattern block when it is
 *  the whole body). No chevron and no state. A
 *  hairline separates it from the block above; the first has none, the
 *  card's header is directly over it.
 *  `title` is left out where the content prints its own label. */
export function AreaSection({
  title,
  tight = false,
  children,
}: {
  title?: string;
  /** Less room under the block, where dropdown rows follow it directly. */
  tight?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={cn("min-w-0 border-t border-[#232723] first:border-t-0 first:pt-0", tight ? "pb-2 pt-3" : "py-3")}>
      {title != null && <h3 className={cn(MICRO, "mb-2")}>{title}</h3>}
      {children}
    </section>
  );
}

/** The one storage key for every dropdown row's open/closed choice. */
const ROWS_OPEN_KEY = "sigma:perps:signals-rows-open";
// (A stored "predictions" flag from when that block was a row is ignored.)
type RowKey = "metrics" | "patterns" | "catalysts";

/** One dropdown row of the Signals card's body: a single line when closed
 *  (the label, a one-figure summary at the right, the chevron), its content
 *  under it when open. The content is MOUNTED ONLY WHILE OPEN: nothing the
 *  score reads lives in it (the analysis object is built by the ticket's
 *  hook whether or not a row is open), so a closed row costs nothing and
 *  cannot stall the wheel. The summary is dropped while open: the content
 *  under it says the same thing in full. A closed row with no figure to
 *  give ends in a dash, never in a blank. */
function AreaDropdown({
  title,
  summary,
  fresh,
  stale = false,
  open,
  onToggle,
  children,
}: {
  title: string;
  summary?: ReactNode;
  /** The block's figures are a kept copy. The closed row says so in one
   *  word before its summary — which is printed from that kept copy and
   *  would otherwise read as current; the open row's `fresh` line carries
   *  it, with the time. */
  stale?: boolean;
  /** The block's freshness line. It takes the summary's place while the row
   *  is open — the right of the block's heading row, as on every other
   *  block — and is not drawn while it is closed. */
  fresh?: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const panelId = useId();
  return (
    <section className="min-w-0 border-t border-[#232723]">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          // Only while the panel exists: an id that points at nothing reads
          // as broken to assistive technology.
          aria-controls={open ? panelId : undefined}
          data-signals-row={title}
          onClick={onToggle}
          // `max-lg:`: under the tab grid's breakpoint the card is used by
          // touch, so the row is 40px tall there. A set height: a row with
          // no summary is the same line as one with.
          className={cn("flex h-8 w-full min-w-0 items-center gap-2 rounded-md text-left max-lg:h-10", FOCUS_RING)}
        >
          <span className={cn(MICRO, "shrink-0")}>{title}</span>
          {/* Its own item, never truncated: it is the summary that gives way. */}
          {!open && stale && <span className="shrink-0 text-[10px] font-semibold text-[#eab308]">Stale</span>}
          <span className="min-w-0 flex-1 truncate text-right text-[11px] font-semibold tabular-nums text-[#c9d1c9]">
            {open ? (fresh ?? null) : (summary ?? <span className="text-[#8b938b]">—</span>)}
          </span>
          <ChevronDown
            size={13}
            aria-hidden
            className={cn("shrink-0 text-[#8b938b] transition-transform duration-150", open && "rotate-180")}
          />
        </button>
      </h3>
      {open && (
        <div id={panelId} className="min-w-0 animate-sigma-overlay-in pb-3 pt-1">
          {children}
        </div>
      )}
    </section>
  );
}

// The clock for the catalysts row's countdown, as an external store: the
// server snapshot is null, so no time is rendered until the browser has
// mounted, and the clock is never read during render.
const CLOCK_TICK_MS = 30_000;
const subscribeClock = (onTick: () => void) => {
  const id = setInterval(onTick, CLOCK_TICK_MS);
  return () => clearInterval(id);
};
// Quantised so the snapshot is stable between ticks, as the hook requires.
const clockNow = () => Math.floor(Date.now() / CLOCK_TICK_MS) * CLOCK_TICK_MS;
const clockOnServer = () => null;

/** The analysis chart's header line without the market's name (it is the
 *  line's only `truncate` span); the price, the Live mark and the view
 *  switch stay. See where it is used. */
const CHART_HEAD_NO_SYMBOL = "[&>div:first-child>span:first-child>.truncate]:hidden";
const LEGEND_ONE_LINE = [
  "[&>[role=group]]:-mx-0.5 [&>[role=group]]:flex-nowrap [&>[role=group]]:overflow-x-auto [&>[role=group]]:p-0.5",
  "[&>[role=group]]:overscroll-x-contain [&>[role=group]]:[scrollbar-width:thin]",
  "[&>[role=group]>button]:max-w-none [&>[role=group]>button]:shrink-0",
].join(" ");

const LEAN_SHORT: Record<Lean, { word: string; color: string }> = {
  up: { word: "Lean up", color: COLOR.up },
  down: { word: "Lean down", color: COLOR.rose },
  neutral: { word: "Mixed", color: COLOR.muted },
};

/** The Signals card's body above the checks line, in the founder's order: the
 *  analysis chart; the liquidation levels; the prediction markets directly
 *  under them, open; then the dropdown rows — signal metrics, patterns,
 *  scheduled catalysts. The seven
 *  check rows are NOT listed here: they are in the checks line's panel.
 *  Nothing here changes the checks or the wheel (Signal metrics lists the
 *  MARKET's own read; the wheel scores the same signals, with the
 *  liquidation one read along the ticket's path once the ticket has a
 *  target). */
export function MaxAiSections({
  analysis,
  symbol,
  patterns,
  className,
}: {
  /** The one analysis object the ticket also reads (usePerpsAnalysis). */
  analysis: PerpsAnalysis;
  /** The market's display name, e.g. "BTC-PERP". */
  symbol: string;
  /** The pattern readout, bare (SignalsCard owns it). It is the content of
   *  the "Patterns" row. */
  patterns: ReactNode;
  className?: string;
}) {
  const { check, chart } = analysis;
  const { read, macro, heat } = analysis.analysis;
  const { detections, status } = useMaxAi();
  const [rows, setRow] = usePersistedFlags(ROWS_OPEN_KEY);
  const row = (key: RowKey) => ({ open: rows[key] === true, onToggle: () => setRow(key, rows[key] !== true) });
  const now = useSyncExternalStore(subscribeClock, clockNow, clockOnServer);

  // The trend line, moved out from under the chart: the same check item the
  // chart's own note reads, so the two can never differ.
  const trend = check.items.find((i) => i.key === "trend");
  const leanShort = read.coverage === 0 ? null : LEAN_SHORT[read.lean];
  const nextEvent = now === null ? undefined : macro?.feed?.events.find((e) => e.at > now);
  const fearGreed = macro?.feed?.fearGreed ?? null;
  const catalystsAreStale = macro ? catalystsStale(macro.feed, macro.state) : false;
  // `heat` is the whole return of useLiquidationHeat (PerpsTicket hands it
  // over as it is), which also carries where the figures came from and
  // when. The shared AnalysisInput type does not list those three yet, so
  // they are read through this wider view; each is optional here, and the
  // card draws no status line for one that is absent.
  const liq: (typeof heat & { totals?: LiqTotals; recorded?: LiqTotals | null; heatmap?: LiqFreshness; perExchange?: boolean }) | undefined = heat;

  return (
    <div className={cn("min-w-0", className)}>
      {/* No title, and the chart's own header line does not name the market
          here either (CHART_HEAD_NO_SYMBOL): in the left column's 272px card
          there is no room for it beside the price and the view switch, and
          a name cut to a letter reads as broken. The liquidation block
          directly under the chart is headed with the market's name, and the
          page's header shows the pair. */}
      <AreaSection tight>
        {/* The chart's notes line (its last child) is not drawn here: the
            trend it names is in Signal metrics and the liquidation sides are
            named, in their colours, in the card directly under the chart.
            The chart is at its compact size — the smaller plot, and the
            RSI pane off until the reader switches it on — so
            that the liquidation card under it starts within the first
            scroll of the column; its legend is ONE line that scrolls
            sideways (a thin bar shows there is more) instead of three
            wrapped ones; its entries keep their width. The 2px of padding
            keeps the entries' focus rings inside the scroller's clip. */}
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
          compact
          className={cn("[&>p:last-child]:hidden", CHART_HEAD_NO_SYMBOL, LEGEND_ONE_LINE)}
        />
      </AreaSection>

      {/* ALWAYS ON SCREEN, LEVELS ONLY (founder, 2026-11-21: "strip the
          explanatory text … keep signal levels only, cut everything below
          it"): the card prints its "Liquidation levels" label (no
          "Estimated" tag: founder 2026-11-23), its exchange and range controls, the two figures
          with their bar and the map at full size — no bias sentence, no
          source line, no caption and no "Clusters and method" disclosure,
          and no well around the map. `levelsOnly` is this surface's alone:
          every other consumer of the card keeps its text. */}
      <AreaSection tight>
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
            totals={liq?.totals}
            recorded={liq?.recorded ?? null}
            heatmap={liq?.heatmap}
            perExchange={liq?.perExchange}
            symbol={symbol}
            levelsOnly
            className="min-w-0"
          />
        ) : (
          <p className="text-[12px] text-[#8b938b]">The liquidation map is not available here.</p>
        )}
      </AreaSection>

      {/* DIRECTLY UNDER THE LIQUIDATION LEVELS, OPEN (founder, 2026-11-21):
          a block of the card, not a dropdown row — its own label, then the
          markets drawn on the card's colour. Since the Confidence pass
          (2026-11-28) it is the prediction board the score reads: crypto and
          tech markets correlated into this coin and resolving inside the
          Confidence timeframe's horizon, closest and most correlated first. */}
      <AreaSection tight>
        <PredictionBoardStrip
          board={analysis.predictions.board}
          state={analysis.predictions.state}
          serverOffsetMs={analysis.predictions.serverOffsetMs}
          tfLabel={TF_LABEL[analysis.timeframe]}
        />
      </AreaSection>

      <AreaDropdown
        title="Signal metrics"
        summary={leanShort && <span style={{ color: leanShort.color }}>{leanShort.word}</span>}
        {...row("metrics")}
      >
        <MarketReadPanel
          read={read}
          hideLabel
          // The lean glyphs' tile-coloured discs would be a second tone on
          // this card: here the arrows sit on the card itself. Scoped to
          // this surface; the panel is untouched for its other consumers.
          className="[&_li>span:first-child>span]:bg-transparent"
          lead={
            trend?.pass != null && (
              <p className={cn("text-[11px] font-semibold", trend.pass ? "text-[#c9d1c9]" : "text-[#fb7185]")}>
                {trend.pass ? "With the trend" : "Against the trend"}
              </p>
            )
          }
        />
        {/* The one signal here that is read from an outside publisher. Its
            time is the publisher's own stamp (one reading a day, so the day
            is printed); "Stale" when the latest read failed and this is the
            reading kept from before. No reading: no line — the panel's own
            row already says the signal has no data. */}
        {fearGreed && (
          // One line in every state: the label never wraps, and when
          // "Stale" makes the status too long for the column it is the
          // source's name that is cut short, so the row keeps its height
          // when a read fails and when it recovers.
          <p className="mt-2 flex items-center justify-between gap-2">
            <span className={cn(MICRO, "shrink-0 whitespace-nowrap")}>Fear and Greed</span>
            <Freshness
              source={`via ${fearGreed.source}`}
              asOf={fearGreed.asOf}
              withDate
              stale={fearGreed.stale === true || macro?.state === "error"}
              name="Fear and Greed"
              className="shrink"
            />
          </p>
        )}
      </AreaDropdown>

      <AreaDropdown
        title="Patterns"
        summary={status === "ready" && detections.length > 0 ? detections.length : undefined}
        {...row("patterns")}
      >
        {patterns}
      </AreaDropdown>

      <AreaDropdown
        title="Scheduled catalysts"
        summary={
          nextEvent && now !== null
            ? // Stale: the row's "Stale" word takes the room the event's name
              // had, so the countdown — the row's one figure — is never the
              // part cut off. The name is in the row once it is open.
              catalystsAreStale
              ? countdown(nextEvent.at - now)
              : `${nextEvent.title} · ${countdown(nextEvent.at - now)}`
            : macro?.state === "loading"
              ? "Loading…"
              : undefined
        }
        fresh={macro ? <CatalystsFreshness feed={macro.feed} state={macro.state} announce={false} /> : undefined}
        stale={catalystsAreStale}
        {...row("catalysts")}
      >
        {macro ? (
          // Flattened: this is a row of the Signals card, not a card in it,
          // and the row's own label replaces the panel's header.
          <MacroPanel
            feed={macro.feed}
            state={macro.state}
            // The row's label already names the panel: its two explanatory
            // paragraphs are not repeated here.
            brief
            // No wells: its lists sit on the card's colour, like every
            // other block here.
            flat
            className="max-w-none rounded-none border-0 bg-transparent p-0 [&>header]:hidden [&>header+p]:mt-0"
          />
        ) : (
          <p className="text-[12px] text-[#8b938b]">No scheduled events are shown here.</p>
        )}
      </AreaDropdown>
    </div>
  );
}
