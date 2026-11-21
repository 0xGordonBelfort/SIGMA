"use client";
// The Max AI parts of the order ticket card:
//   • MaxAiTopRow — the row directly under "Order ticket": the risk emblem on
//     the left, the confidence wheel in the centre, and on the right the
//     BULLISH / BEARISH badge above the Max AI switch. Under it, the wheel's
//     caption and the "Advanced" chevron.
//   • MaxAiAdvancedSections — what the advanced section holds: four closed,
//     expandable sections in a fixed order (liquidation levels, confluences,
//     prediction markets, scheduled catalysts).
// The wheel has four states, and its space is the same size in all of them so
// the ticket below never jumps:
//   • graded      – the wheel with its percentage, inside ConfidenceTip.
//   • no position – the full ring, grey, reading 0%: nothing is graded yet.
//   • off         – Max AI is switched off: the grey ring and no number.
//   • locked      – (not subscribed) the grey ring with a lock. No percentage
//                   (not even 0%), no badge, no emblem and no advanced section
//                   are RENDERED — not hidden with CSS — whatever the ticket
//                   holds.
// The switch is the real Max AI switch (useMaxAi: the same state that turns
// the chart overlay on). The badge is the market read's lean and nothing else:
// "neutral" or no data prints NEUTRAL, never an invented direction, and it
// replaces every good-or-bad-trade wording.
// This file must never decide the subscription itself (no billing import; it
// is told through `subscribed`), never word a verdict, never send, block or
// delay an order, and never read storage or the clock during render. Its
// surfaces are the right column's warm charcoal (columnTheme.ts).
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { ChevronDown, Lock } from "lucide-react";
import { cn, formatCompactUsd } from "@/features/max-ai/host";
import { MICRO } from "@/features/max-ai/tokens";
import { useMaxAi } from "@/features/max-ai/core/MaxAiProvider";
import { MaxAiMark } from "@/features/max-ai/core/MaxAiToggle";
import { ConfidenceTip, verdictColor } from "@/features/max-ai/core/variants/parts";
import { LiquidationHeatCard } from "@/features/max-ai/core/LiquidationHeatCard";
import { MarketReadPanel } from "@/features/max-ai/core/MarketReadPanel";
import type { Lean } from "@/features/max-ai/core/marketRead";
import type { CheckResult } from "@/features/max-ai/core/riskCheck";
import { MacroPanel, countdown } from "@/features/max-ai/macro/MacroPanel";
import { PredictionStrip } from "@/features/max-ai/macro/PredictionStrip";
import { COLUMN } from "./columnTheme";
import type { PerpsAnalysis } from "./PerpsTicket";
import { RiskEmblem } from "./RiskEmblem";
import { FOCUS_RING } from "./SidebarSection";

// The chart engine touches the DOM, so it loads on the client only.
const AnalysisChart = dynamic(() => import("@/features/max-ai/core/AnalysisChart"), { ssr: false });

/** Remembers whether the reader left the advanced section open. */
export const MAXAI_ADVANCED_OPEN_KEY = "sigma:perps:maxai-advanced-open";

/** Remembers which of the four advanced sections are open. */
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
 *  the switch under it does not move when a position appears. */
const BADGE_SLOT = "h-[36px]";

export function MaxAiTopRow({
  result,
  graded,
  subscribed,
  lean,
  advancedOpen,
  onAdvancedToggle,
  onEnabledChange,
  controlsId,
  className,
}: {
  /** The check result. Only read when subscribed, switched on and `graded`. */
  result: CheckResult;
  /** True when there is a position on the table: a sendable ticket, or an
   *  entry with both a stop and a target. */
  graded: boolean;
  /** The subscription gate, decided by the tab and only passed through here. */
  subscribed: boolean;
  /** The market read's lean (analysis.read.lean). Only shown with a position. */
  lean: Lean;
  /** Whether the advanced section is showing. */
  advancedOpen: boolean;
  /** The "Advanced" chevron: collapse or reopen while Max AI stays on. */
  onAdvancedToggle: () => void;
  /** Told after the switch is pressed, with the new state, so the ticket can
   *  open the advanced section when Max AI is turned on. */
  onEnabledChange: (on: boolean) => void;
  /** The id of the advanced section, for aria-controls while it is mounted. */
  controlsId: string;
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
  const badge = LEAN_BADGE[lean];
  const figure = narrow ? "text-[17px]" : "text-[20px]";

  return (
    <div className={className}>
      {/* Equal side cells keep the wheel on the card's centre line. */}
      <div ref={rowRef} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5">
        {/* LEFT: the risk emblem. Its panel is placed against this cell. */}
        <div className="flex min-w-0 items-center justify-center self-stretch">
          {live && <RiskEmblem result={result} className="max-lg:h-10 max-lg:w-10" />}
        </div>

        {/* CENTRE: the wheel. */}
        {!subscribed ? (
          <Wheel size={size} stroke={stroke} pct={null}>
            <Lock size={narrow ? 20 : 24} aria-hidden className="text-[#8b938b]" />
          </Wheel>
        ) : !enabled ? (
          <Wheel size={size} stroke={stroke} pct={null} />
        ) : graded ? (
          // The tip is centred under the wheel by a fixed offset (it is 250px
          // wide), so it stays inside the column, which clips sideways.
          <ConfidenceTip
            result={result}
            className="rounded-full"
            tipClassName="left-[calc(50%-125px)] border-[#232723] bg-[#151815]"
          >
            <Wheel size={size} stroke={stroke} pct={result.confidence} color={verdictColor(result)}>
              <span className={cn("font-extrabold tabular-nums text-white", figure)}>{result.confidence}%</span>
            </Wheel>
          </ConfidenceTip>
        ) : (
          // No position on the table: the same ring, grey, at zero. The
          // number is in the muted colour and the words below say why.
          <span role="img" aria-label="Confidence 0%. There is no position on the ticket to grade yet.">
            <Wheel size={size} stroke={stroke} pct={0}>
              <span aria-hidden className={cn("font-extrabold tabular-nums text-[#8b938b]", figure)}>
                0%
              </span>
            </Wheel>
          </span>
        )}

        {/* RIGHT: the market-read badge above the Max AI switch. */}
        <div className="flex min-w-0 flex-col items-center gap-1.5">
          <div className={cn("flex flex-col items-center justify-end", BADGE_SLOT)}>
            {live && graded && (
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
              {/* The house `sm` switch (MaxAiToggle), on the charcoal. On and
                  off differ by knob position as well as by colour. */}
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
          {enabled ? "Checks passed, weighted" : "Max AI is off"}
        </p>
      )}

      {/* Collapses or reopens the advanced section while Max AI stays on.
          Under the tab grid's breakpoint it is pressed by touch and is the
          control that reveals (and scrolls to) the card further down, so it
          is 40px tall there. */}
      {live ? (
        <div className="mt-1 flex justify-center">
          <button
            type="button"
            aria-expanded={advancedOpen}
            aria-controls={advancedOpen ? controlsId : undefined}
            onClick={onAdvancedToggle}
            className={cn(
              "inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-semibold text-[#8b938b] transition-colors duration-150 hover:text-white max-lg:h-10",
              FOCUS_RING
            )}
          >
            Advanced
            <ChevronDown
              size={13}
              aria-hidden
              className={cn("shrink-0 transition-transform duration-150", advancedOpen && "rotate-180")}
            />
          </button>
        </div>
      ) : (
        // Max AI off, for a subscriber, in the single column: the chevron's
        // row is kept as empty space, so switching Max AI off and on does not
        // move the fields, Trade or the size chips below (the advanced area is
        // not in the ticket there, so this row was the only thing that did).
        // Not shown at desktop widths, where the row never had a slot.
        subscribed && <div aria-hidden className="mt-1 hidden h-10 max-lg:block" />
      )}
    </div>
  );
}

// ── The advanced section ─────────────────────────────────────────────────────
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
    <section className="min-w-0 border-t border-[#232723]">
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

/** The four sections the advanced box holds, in the founder's order, all
 *  closed by default. The seven check rows are NOT listed here: they are in
 *  the risk emblem's panel. Nothing here changes the checks or the wheel. */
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
          // Flattened: this is a section of the ticket card, not a card in it.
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
