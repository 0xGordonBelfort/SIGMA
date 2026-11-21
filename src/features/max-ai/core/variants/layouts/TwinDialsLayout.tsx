"use client";
// 8 · Twin dials, second version — the chosen base layout. Four cue cards of
// identical size open the card (your ticket, the market read, the estimated
// liquidation levels, volume) so no one reading looks more important than
// another; under the chart the seven checks and the five signals sit as two
// collapsing lists.
//
// Presentation only: nothing here computes, fetches or re-derives. It must
// never show a count without saying what it counts (the page's design
// switcher runs 1–10 and a bare "7" was read as a number of designs), never
// show a liquidation figure or picture without "est." beside it, and never
// word anything as an instruction.
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronsDown, ChevronsUp, Equal, Minus } from "lucide-react";
import { cn } from "../../../host";
import { COLOR, MICRO, WELL } from "../../../tokens";
import { MacroPanel } from "../../../macro/MacroPanel";
import { LIQ_RANGES, type LiquidationHeat, type LiquidationMap, type VolumeRead } from "../../analysisTypes";
import { describeLiquidation, formatLiquidationUsd } from "../../liquidation";
import { READ_DEFINITION, type Lean, type MarketRead, type ReadFactor } from "../../marketRead";
import type { CheckResult } from "../../riskCheck";
import { verdictLabel } from "../../riskCheck";
import { VOLUME_DEFINITION, volumeWord } from "../../volumeRead";
import type { CardLayoutProps } from "../layoutTypes";
import {
  CardFooter,
  CheckIcon,
  ConfidenceTip,
  RatioFigure,
  Ring,
  SoftWarnings,
  itemColor,
  statusWord,
  verdictColor,
} from "../parts";

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";
const SUB = "text-[10px] font-bold uppercase tracking-wide text-[#8b938b]";
const COUNT_WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
const countWord = (n: number) => COUNT_WORDS[n] ?? String(n);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// The word under each graphic sits in one chip on all four cue cards: the same
// box, the same quiet border, colour on the text only. The verdict used to be
// a solid filled block here, which made "Your ticket" the heaviest card of the
// four; it now reads PASS / NO TRADE in the verdict colour like its neighbours.
const CHIP =
  "inline-flex h-[22px] max-w-full items-center whitespace-nowrap rounded-md border px-1.5 text-[10.5px] font-extrabold uppercase leading-none tracking-wide";

const leanColor = (l: Lean | null) =>
  l === "up" ? COLOR.up : l === "down" ? COLOR.rose : l === "neutral" ? COLOR.muted : COLOR.faint;
const leanWord = (l: Lean | null) =>
  l === "up" ? "Leans up" : l === "down" ? "Leans down" : l === "neutral" ? "Neutral" : "No data";
const leanIcon = (l: Lean | null) => (l === "up" ? ArrowUp : l === "down" ? ArrowDown : Minus);

/** A click handler cannot assume smooth scrolling is welcome. */
function scrollToNode(node: Element | null) {
  if (node == null) return;
  const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  node.scrollIntoView({ block: "nearest", behavior: calm ? "auto" : "smooth" });
}

/** The heat-map card that belongs to THIS pre-trade card. A page can hold
 *  several cards (the review page shows four), each followed by its own heat
 *  map, so a document-wide lookup would always land on the first one. Walking
 *  up from the layout and taking the first ancestor that contains a heat map
 *  finds the nearest one; the id is only the fallback for a page that marks
 *  the card some other way. */
function findHeatMap(from: Element | null): Element | null {
  for (let node = from?.parentElement ?? null; node != null; node = node.parentElement) {
    const hit = node.querySelector("[data-maxai-liq-heat]");
    if (hit != null) return hit;
  }
  return document.getElementById("maxai-liq-heat");
}

/** A usable estimate has two finite pools. Anything else is "no estimate":
 *  a broken number must never be drawn as a ring or worded as a reading. */
/** The range-specific estimate in the shape the cue card draws: the two
 *  pools and which is larger. Fields the cue card never reads are left empty. */
function heatAsMap(heat: LiquidationHeat): LiquidationMap {
  return {
    estimated: true,
    markPx: heat.markPx,
    openInterestUsd: 0,
    // The range estimate counts levels at any distance, so the only wording
    // that reads this ("within N% of price", on an empty map) stays true.
    windowPct: 100,
    clusters: [],
    longUsd: heat.longUsd,
    shortUsd: heat.shortUsd,
    heavier: heat.heavier,
    ratio: heat.ratio,
    largest: { long: null, short: null },
    assumptions: heat.assumptions,
  };
}

function usableMap(map: LiquidationMap | null | undefined): LiquidationMap | null {
  return map != null && Number.isFinite(map.longUsd) && Number.isFinite(map.shortUsd) ? map : null;
}

/** The same rule for volume: a ratio that is not a finite, non-negative
 *  number is not a ratio. */
function usableRatio(read: VolumeRead | null): number | null {
  const ratio = read?.ratio;
  return ratio != null && Number.isFinite(ratio) && ratio >= 0 ? ratio : null;
}

function WordChip({ children, color }: { children: ReactNode; color: string }) {
  return (
    <span className={cn(CHIP, "border-[#232723]")} style={{ color }}>
      {children}
    </span>
  );
}

/** The frame every market graphic shares with the confidence Ring: the same
 *  diameter, the same stroke, a track, and one small thing in the centre.
 *  `dashed` is the track for "there is no reading here". */
function Dial({
  size,
  stroke,
  dashed,
  arcs,
  centre,
  color,
}: {
  size: number;
  stroke: number;
  dashed: boolean;
  /** Receives radius and circumference; draws inside the rotated svg, where
   *  angle 0 is the top of the ring and angles run clockwise. */
  arcs?: (r: number, c: number) => ReactNode;
  centre: ReactNode;
  color: string;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <span className="relative block" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={dashed ? COLOR.faint : COLOR.border}
          strokeWidth={dashed ? 2 : stroke}
          strokeDasharray={dashed ? "3 5" : undefined}
        />
        {!dashed && arcs?.(r, c)}
      </svg>
      <span
        className="absolute inset-0 flex flex-col items-center justify-center text-center font-extrabold leading-none"
        style={{ color }}
      >
        {centre}
      </span>
    </span>
  );
}

/** Market read: the arc grows from the top-centre tick (mixed) toward the
 *  right for a read that leans up and toward the left for one that leans
 *  down, reaching the bottom at ±100. The centre is the lean's arrow, never
 *  the raw score. */
function ReadDial({ read, size, stroke }: { read: MarketRead | null; size: number; stroke: number }) {
  const empty = read == null || read.coverage === 0;
  const Icon = leanIcon(empty ? null : read.lean);
  const color = empty ? COLOR.faint : read.lean === "neutral" ? COLOR.soft : leanColor(read.lean);
  return (
    <Dial
      size={size}
      stroke={stroke}
      dashed={empty}
      color={color}
      centre={<Icon size={Math.round(size * 0.3)} strokeWidth={3} aria-hidden />}
      arcs={(r, c) => {
        const magnitude = read == null ? 0 : Math.min(100, Math.abs(read.score));
        const arc = (c / 2) * (magnitude / 100);
        return (
          <>
            {arc > 0 && (
              <circle
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke={color}
                strokeWidth={stroke}
                // Butt, not round: a round cap would spill past the top-centre
                // tick onto the other side and blur a small lean.
                strokeLinecap="butt"
                strokeDasharray={`${arc} ${c}`}
                // Drawn clockwise from the top for "up"; mirrored for "down".
                transform={read != null && read.score < 0 ? `translate(0 ${size}) scale(1 -1)` : undefined}
                className="transition-[stroke-dasharray] duration-300 ease-out"
              />
            )}
            {/* The mixed mark: top-centre once the svg is rotated. */}
            <line
              x1={size - stroke - 3}
              y1={size / 2}
              x2={size}
              y2={size / 2}
              stroke="#ffffff"
              strokeWidth={2}
            />
          </>
        );
      }}
    />
  );
}

/** Liquidation levels: the ring is split between the two ESTIMATED pools.
 *  Short liquidations sit above price, so their arc is centred on the top of
 *  the ring; long liquidations sit below price, so theirs is centred on the
 *  bottom. Longs are GREEN and shorts are RED here as in every liquidation
 *  view (founder, 2026-11-21); never the other way round. The centre always
 *  carries "est." — this is a model, never real
 *  positions, and the picture must say so on its own. */
function LiquidationDial({ map, size, stroke }: { map: LiquidationMap | null; size: number; stroke: number }) {
  const total = map == null ? 0 : Math.max(0, map.longUsd) + Math.max(0, map.shortUsd);
  const Icon =
    map == null || total <= 0
      ? Minus
      : map.heavier === "long"
        ? ChevronsDown
        : map.heavier === "short"
          ? ChevronsUp
          : Equal;
  const color =
    map == null
      ? COLOR.faint
      : total <= 0 || map.heavier === "balanced"
        ? COLOR.soft
        : map.heavier === "long"
          ? COLOR.up
          : COLOR.rose;
  return (
    <Dial
      size={size}
      stroke={stroke}
      dashed={map == null}
      color={color}
      centre={
        <>
          <Icon size={Math.round(size * 0.25)} strokeWidth={3} aria-hidden />
          {map != null && <span className="mt-0.5 text-[10px] font-bold text-[#8b938b]">est.</span>}
        </>
      }
      arcs={(r, c) => {
        if (map == null || total <= 0) return null;
        // A sliver of track between the two arcs keeps them apart for anyone
        // who cannot tell the two colours from each other.
        const gap = 2;
        const short = Math.max(0, (Math.max(0, map.shortUsd) / total) * c - gap);
        const long = Math.max(0, (Math.max(0, map.longUsd) / total) * c - gap);
        const common = {
          cx: size / 2,
          cy: size / 2,
          r,
          fill: "none",
          strokeWidth: stroke,
          strokeLinecap: "butt" as const,
        };
        return (
          <>
            {short > 0 && (
              <circle
                {...common}
                stroke={COLOR.rose}
                strokeDasharray={`${short} ${c}`}
                strokeDashoffset={short / 2}
              />
            )}
            {long > 0 && (
              <circle
                {...common}
                stroke={COLOR.up}
                strokeDasharray={`${long} ${c}`}
                strokeDashoffset={long / 2 - c / 2}
              />
            )}
          </>
        );
      }}
    />
  );
}

// Capped: the ring is full from 2× anyway, and a longer figure would not fit
// inside it.
const timesFigure = (ratio: number) =>
  ratio >= 99.5 ? "99×+" : `${ratio >= 9.95 ? ratio.toFixed(0) : ratio.toFixed(1)}×`;

/** Volume: the ring fills with the last 24 hours against this market's own
 *  average. 1× is half the ring (the tick at the bottom), 2× or more is the
 *  whole ring. One neutral colour: volume is activity, not direction, so it
 *  is never green or rose. */
function VolumeDial({ read, size, stroke }: { read: VolumeRead | null; size: number; stroke: number }) {
  const ratio = usableRatio(read);
  return (
    <Dial
      size={size}
      stroke={stroke}
      dashed={ratio == null}
      color={ratio == null ? COLOR.faint : "#ffffff"}
      centre={
        ratio == null ? (
          <Minus size={Math.round(size * 0.3)} strokeWidth={3} aria-hidden />
        ) : (
          <span className={cn("tabular-nums", size < 60 ? "text-[12px]" : "text-[13px]")}>
            {timesFigure(ratio)}
          </span>
        )
      }
      arcs={(r, c) => {
        if (ratio == null) return null;
        const fill = (Math.min(2, Math.max(0, ratio)) / 2) * c;
        return (
          <>
            {fill > 0 && (
              <circle
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke={COLOR.soft}
                strokeWidth={stroke}
                strokeLinecap="butt"
                strokeDasharray={`${fill} ${c}`}
                className="transition-[stroke-dasharray] duration-300 ease-out"
              />
            )}
            {/* The 1× mark: half-way round, which is the bottom of the ring.
                It reaches a little inside the ring so it shows over the fill. */}
            <line x1={0} y1={size / 2} x2={stroke + 3} y2={size / 2} stroke="#ffffff" strokeWidth={2} />
          </>
        );
      }}
    />
  );
}

/** One cue card. All four share this frame and this order — label, graphic,
 *  word, caption — in fixed-height slots, so the grid reads as four equals.
 *
 *  The card's own action is a button stretched over the whole frame rather
 *  than a button wrapping the content: the confidence ring inside "Your
 *  ticket" is already a button (it opens the definition), and a button may
 *  not contain another. */
function CueCard({
  label,
  ariaLabel,
  onActivate,
  expanded,
  controls,
  graphic,
  graphicSize,
  graphicIsControl,
  word,
  caption,
}: {
  label: string;
  /** The card's reading, in words. */
  ariaLabel: string;
  onActivate: () => void;
  /** Only for a card that really toggles something it controls. A card that
   *  just shows a list leaves this out: the list's own header is the
   *  disclosure, and "expanded" on a button that never collapses is a lie. */
  expanded?: boolean;
  controls?: string;
  graphic: ReactNode;
  /** The shared diameter; the slot is fixed to it. */
  graphicSize: number;
  /** True when the graphic is itself a control and must stay reachable. */
  graphicIsControl?: boolean;
  word: ReactNode;
  caption: string;
}) {
  return (
    // The frame never changes with state. A border that brightened while a
    // card's list was open made two of the four look heavier on first paint,
    // because both lists start open.
    <div className={cn(WELL, "relative flex min-w-0 flex-col items-center bg-[#1e221e]/40 px-1.5 py-2 text-center")}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-expanded={expanded}
        aria-controls={controls}
        onClick={onActivate}
        className={cn("absolute inset-0 rounded-lg hover:bg-white/[0.03]", FOCUS)}
      />
      {/* The button's label already states all of this for a screen reader. */}
      <span
        aria-hidden
        className={cn(MICRO, "pointer-events-none flex h-6 items-center justify-center leading-[12px]")}
      >
        {label}
      </span>
      {/* A flex slot of exactly the diameter: an inline graphic in a plain
          block would sit on a text baseline and add a few pixels under the
          ring, leaving that card taller than the others. */}
      <div
        className={cn("mt-1.5 flex shrink-0 items-center justify-center", !graphicIsControl && "pointer-events-none")}
        style={{ height: graphicSize }}
        aria-hidden={!graphicIsControl || undefined}
      >
        {graphic}
      </div>
      <div aria-hidden className="pointer-events-none mt-1.5 flex h-[22px] max-w-full items-center">
        {word}
      </div>
      <p
        aria-hidden
        className={cn(SUB, "pointer-events-none mt-1 flex min-h-[24px] items-start justify-center leading-[12px]")}
      >
        {caption}
      </p>
    </div>
  );
}

/** One collapsing row, shared by both lists so they read as a pair. */
function Row({
  open,
  onToggle,
  icon,
  label,
  tag,
  meta,
  metaHidden,
  children,
}: {
  open: boolean;
  onToggle: () => void;
  icon: ReactNode;
  label: string;
  tag?: string;
  meta?: string;
  /** Keep the meta for screen readers only (compact rows). */
  metaHidden?: boolean;
  children: ReactNode;
}) {
  return (
    <li className={cn("rounded-lg", open ? "bg-[#1e221e]" : "bg-[#1e221e]/50")}>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className={cn("flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left", FOCUS)}
      >
        {icon}
        <span className="flex min-w-0 flex-1 items-baseline gap-1">
          <span className="truncate text-[11.5px] font-bold text-white">{label}</span>
          {tag && <span className="shrink-0 text-[10px] font-bold uppercase text-[#8b938b]">{tag}</span>}
        </span>
        {meta && (
          <span className={metaHidden ? "sr-only" : "shrink-0 text-[10px] tabular-nums text-[#8b938b]"}>
            {meta}
          </span>
        )}
        <ChevronDown
          size={13}
          className={cn("shrink-0 text-[#8b938b] transition-transform duration-150", open && "rotate-180")}
        />
      </button>
      {open && <div className="animate-sigma-overlay-in px-2 pb-2 pl-[30px]">{children}</div>}
    </li>
  );
}

/** The header of a list, and the button that opens and closes it. The note
 *  always names what it counts. */
function ListHead({
  title,
  note,
  marks,
  open,
  onToggle,
  controls,
}: {
  title: string;
  note: string;
  marks: ReactNode;
  open: boolean;
  onToggle: () => void;
  controls: string;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      className={cn("block w-full rounded text-left", FOCUS)}
    >
      <span className="flex items-center justify-between gap-2">
        <span className={cn(MICRO, "truncate")}>{title}</span>
        <ChevronDown
          size={13}
          className={cn("shrink-0 text-[#8b938b] transition-transform duration-150", open && "rotate-180")}
          aria-hidden
        />
      </span>
      {/* On its own wrapping line: the full sentence never fits beside the
          title on a 280px card, and it must not be cut. */}
      <span className="mt-0.5 block break-words text-[11px] font-semibold tabular-nums text-[#c9d1c9]">
        {note}
      </span>
      <span className="mt-1.5 flex h-1.5 gap-0.5" aria-hidden>
        {marks}
      </span>
    </button>
  );
}

/** "6 of 7 checks passed, 1 warning" — every number followed by its noun. */
function checksNote(result: CheckResult) {
  const items = result.items;
  const passed = items.filter((i) => i.pass === true).length;
  const failed = items.filter((i) => i.pass === false && !i.soft).length;
  const warned = items.filter((i) => i.pass === false && i.soft).length;
  const unchecked = items.filter((i) => i.pass == null).length;
  return [
    `${passed} of ${items.length} checks passed`,
    failed > 0 ? `${failed} failed` : null,
    warned > 0 ? plural(warned, "warning", "warnings") : null,
    unchecked > 0 ? `${unchecked} not checked` : null,
  ]
    .filter((p) => p != null)
    .join(", ");
}

function ChecksList({
  result,
  compact,
  open: listOpen,
  onToggle,
  sectionRef,
}: {
  result: CheckResult;
  compact: boolean;
  open: boolean;
  onToggle: () => void;
  sectionRef: RefObject<HTMLElement | null>;
}) {
  const bodyId = useId();
  const items = result.items;
  // undefined = no choice made yet, so the biggest problem opens: the hard
  // failure behind the verdict, else the first warning, else nothing.
  const [chosen, setChosen] = useState<string | null | undefined>(undefined);
  const auto =
    items.find((i) => i.pass === false && !i.soft && i.detail === result.reason)?.key ??
    items.find((i) => i.pass === false && !i.soft)?.key ??
    items.find((i) => i.pass === false)?.key ??
    null;
  const open = chosen === undefined ? auto : chosen;
  return (
    <section ref={sectionRef} aria-label="Checks on the ticket" className="min-w-0 scroll-mt-2">
      <ListHead
        title={`${countWord(items.length)} checks`}
        note={checksNote(result)}
        open={listOpen}
        onToggle={onToggle}
        controls={bodyId}
        marks={items.map((i) => (
          <span
            key={i.key}
            className="rounded-[2px]"
            style={{
              flexGrow: i.weight,
              flexBasis: 0,
              background: i.pass == null ? COLOR.border : itemColor(i.pass, i.soft),
              // Green is the PASS colour: on a failed ticket passed marks dim.
              opacity: i.pass === true && result.verdict !== "PASS" ? 0.45 : 1,
            }}
          />
        ))}
      />
      <ul id={bodyId} hidden={!listOpen} className={cn("mt-2 space-y-1", listOpen && "animate-sigma-overlay-in")}>
        {items.map((i, n) => {
          const isOpen = i.key === open;
          return (
            <Row
              key={i.key}
              open={isOpen}
              onToggle={() => setChosen(isOpen ? null : i.key)}
              icon={<CheckIcon pass={i.pass} soft={i.soft} size={14} />}
              label={i.label}
              meta={statusWord(i)}
              metaHidden={compact}
            >
              <p className={cn("text-[#c9d1c9]", compact ? "text-[11px]" : "text-[11.5px]")}>{i.detail}</p>
              <p className="mt-0.5 text-[10px] tabular-nums text-[#8b938b]">
                Check {n + 1} of {items.length} · {statusWord(i)} · {i.pass ? i.weight : 0} of {i.weight} points
                {i.soft ? " · warns, never blocks" : ""}
              </p>
            </Row>
          );
        })}
      </ul>
    </section>
  );
}

function FactorIcon({ factor }: { factor: ReadFactor }) {
  const Icon = leanIcon(factor.lean);
  return (
    <span
      className="flex h-[14px] w-[14px] shrink-0 items-center justify-center rounded-full bg-[#232723]"
      style={{ color: leanColor(factor.lean) }}
    >
      <Icon size={9} strokeWidth={3} aria-hidden />
    </span>
  );
}

function SignalsList({
  read,
  compact,
  open: listOpen,
  onToggle,
  sectionRef,
}: {
  read: MarketRead;
  compact: boolean;
  open: boolean;
  onToggle: () => void;
  sectionRef: RefObject<HTMLElement | null>;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const bodyId = useId();
  const withData = read.factors.filter((f) => f.lean != null).length;
  return (
    <section ref={sectionRef} aria-label="Market signals" className="min-w-0 scroll-mt-2">
      <ListHead
        title={`${countWord(read.factors.length)} signals`}
        note={`${withData} of ${read.factors.length} signals have data`}
        open={listOpen}
        onToggle={onToggle}
        controls={bodyId}
        marks={read.factors.map((f) => (
          <span
            key={f.key}
            className="rounded-[2px]"
            style={{
              flexGrow: f.weight,
              flexBasis: 0,
              background: f.lean == null ? COLOR.border : leanColor(f.lean),
            }}
          />
        ))}
      />
      <div id={bodyId} hidden={!listOpen} className={cn(listOpen && "animate-sigma-overlay-in")}>
      <ul className="mt-2 space-y-1">
        {read.factors.map((f, n) => {
          const isOpen = f.key === open;
          return (
            <Row
              key={f.key}
              open={isOpen}
              onToggle={() => setOpen(isOpen ? null : f.key)}
              icon={<FactorIcon factor={f} />}
              label={f.label}
              tag={f.estimated ? "est." : undefined}
              meta={`weight ${f.weight}`}
            >
              <p
                className={cn(
                  compact ? "text-[11px]" : "text-[11.5px]",
                  f.lean == null ? "text-[#8b938b]" : "text-[#c9d1c9]"
                )}
              >
                {f.detail}
              </p>
              {/* The publisher's credit, right under the number it credits
                  (as MarketReadPanel prints it). */}
              {f.source && <p className="text-[10px] font-semibold text-[#8b938b]">{f.source}</p>}
              <p className="mt-0.5 text-[10px] tabular-nums text-[#8b938b]">
                Signal {n + 1} of {read.factors.length} · {leanWord(f.lean)} · {f.lean == null ? 0 : f.weight} of{" "}
                {f.weight} weight
                {f.estimated ? " · estimated, not measured" : ""}
              </p>
            </Row>
          );
        })}
      </ul>
      <p className="mt-1.5 text-[10px] text-[#8b938b]">
        {read.coverage === 0 ? "No market signals yet. " : `${read.headline}. `}Not a forecast.
      </p>
      {/* The cue card no longer opens a tip, so the definition lives here. */}
      <p className="mt-1 text-[10px] text-[#646c64]">{READ_DEFINITION}</p>
      </div>
    </section>
  );
}

/** A closed-by-default section hosting one of the existing market panels. */
function Disclosure({
  title,
  tag,
  summary,
  children,
}: {
  title: string;
  tag?: string;
  summary: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <section className="border-t border-[#232723]">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
        className={cn("flex w-full items-center gap-2 rounded py-2 text-left", FOCUS)}
      >
        {/* The summary sits on its own wrapping line under the title, so a
            280px card never cuts it down to a letter. */}
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-1">
            <span className={cn(MICRO, "truncate")}>{title}</span>
            {tag && <span className="shrink-0 text-[10px] font-bold uppercase text-[#8b938b]">{tag}</span>}
          </span>
          {!open && (
            <span className="mt-0.5 block break-words text-[11px] font-semibold text-[#c9d1c9]">
              {summary}
            </span>
          )}
        </span>
        <ChevronDown
          size={13}
          className={cn("shrink-0 text-[#8b938b] transition-transform duration-150", open && "rotate-180")}
        />
      </button>
      <div id={panelId} hidden={!open}>
        {open && <div className="animate-sigma-overlay-in pb-3">{children}</div>}
      </div>
    </section>
  );
}

export function TwinDialsLayout({ result, compact, chart, analysis }: CardLayoutProps) {
  // One diameter and one stroke for all four graphics.
  const size = compact ? 56 : 64;
  const stroke = compact ? 5 : 6;
  const gap = compact ? "mt-2.5" : "mt-3";

  const [checksOpen, setChecksOpen] = useState(true);
  const [signalsOpen, setSignalsOpen] = useState(true);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const checksRef = useRef<HTMLElement | null>(null);
  const signalsRef = useRef<HTMLElement | null>(null);
  const volumeId = useId();

  // A cue card opens its list and scrolls to it. The scroll has to be measured
  // after the open list is on the page, so the click only records a request
  // and this effect, which runs after that render is committed, does the
  // scrolling. A new object per click, so a repeat click scrolls again.
  const [scrollRequest, setScrollRequest] = useState<{ to: "checks" | "signals" } | null>(null);
  useEffect(() => {
    if (scrollRequest == null) return;
    scrollToNode(scrollRequest.to === "checks" ? checksRef.current : signalsRef.current);
  }, [scrollRequest]);

  const read = analysis?.read ?? null;
  const hasRead = read != null && read.coverage > 0;
  const macro = analysis?.macro;

  // Where the page has the liquidation card with its range toggle, this cue
  // card follows THAT range, so the two never name different sides. Without
  // it, the card falls back to the fixed ten-day estimate.
  const heat = analysis?.heat;
  // Always Sigma's own estimate for the dollar figures: an outside source's
  // map is intensity on real-market prices, not notional on this chart's.
  const cueHeat = heat ? (heat.estimate ?? { heat: heat.heat, state: heat.state }) : null;
  const liquidation = cueHeat
    ? { map: cueHeat.heat ? heatAsMap(cueHeat.heat) : null, state: cueHeat.state }
    : analysis?.liquidation;
  const liqRange = heat ? LIQ_RANGES.find((r) => r.id === heat.range) : undefined;
  const map = usableMap(liquidation?.map);
  const mapEmpty = map != null && map.longUsd <= 0 && map.shortUsd <= 0;
  const liqWord =
    analysis == null
      ? "No data"
      : map == null
        ? liquidation?.state === "loading"
          ? "Loading…"
          : "No estimate"
        : mapEmpty
          ? "None"
          : map.heavier === "long"
            ? "Below"
            : map.heavier === "short"
              ? "Above"
              : "Even";
  const liqColor =
    map == null ? COLOR.faint : mapEmpty || map.heavier === "balanced" ? COLOR.soft : map.heavier === "long" ? COLOR.up : COLOR.rose;

  const volume = analysis?.volume;
  const volumeRead = volume?.read ?? null;
  const volumeRatio = usableRatio(volumeRead);
  const volWord =
    volume == null
      ? "No data"
      : volumeRead == null
        ? volume.state === "loading"
          ? "Loading…"
          : "Not available"
        : // A level without a usable ratio behind it is not a reading.
          volumeRatio == null
          ? volumeWord(null)
          : volumeWord(volumeRead);
  const volumeDetail =
    volumeRead != null && (volumeRead.ratio == null || volumeRatio != null)
      ? volumeRead.detail
      : volumeRead != null
        ? "Volume against its average is not available."
        : volume?.state === "loading"
          ? "Volume is loading."
          : "Volume is not available on this surface.";

  const passed = result.items.filter((i) => i.pass === true).length;
  const readWord = !hasRead
    ? "No data"
    : read.lean === "up"
      ? "Leans up"
      : read.lean === "down"
        ? "Leans down"
        : "Mixed";

  return (
    <div ref={rootRef} className="min-w-0">
      {/* Four cue cards, always 2 × 2, down to a 280px card. */}
      <div className="grid grid-cols-2 gap-2">
        <CueCard
          label="Your ticket"
          ariaLabel={`Your ticket: ${verdictLabel(result.verdict)}, confidence ${result.confidence}%, ${passed} of ${result.items.length} checks passed. Shows the checks list.`}
          onActivate={() => {
            setChecksOpen(true);
            setScrollRequest({ to: "checks" });
          }}
          graphicSize={size}
          graphicIsControl
          graphic={
            <ConfidenceTip
              result={result}
              className="rounded-full"
              tipClassName="-left-8 w-[240px] max-w-[calc(100vw-32px)]"
            >
              <Ring
                result={result}
                size={size}
                stroke={stroke}
                textClassName={compact ? "text-[13px]" : "text-[15px]"}
              />
            </ConfidenceTip>
          }
          word={<WordChip color={verdictColor(result)}>{verdictLabel(result.verdict)}</WordChip>}
          caption="Checks passed, weighted"
        />

        <CueCard
          label="Market read"
          ariaLabel={
            hasRead
              ? `Market read: ${read.headline}. Not a forecast. Shows the signals list.`
              : `Market read: no data${read != null ? ". Shows the signals list." : " on this surface."}`
          }
          onActivate={() => {
            if (read == null) return;
            setSignalsOpen(true);
            setScrollRequest({ to: "signals" });
          }}
          graphicSize={size}
          graphic={<ReadDial read={read} size={size} stroke={stroke} />}
          word={
            <WordChip color={!hasRead ? COLOR.faint : read.lean === "neutral" ? COLOR.soft : leanColor(read.lean)}>
              {readWord}
            </WordChip>
          }
          caption="Not a forecast"
        />

        <CueCard
          label="Liquidation levels"
          ariaLabel={
            map == null
              ? `Liquidation levels, estimated: ${liqWord.replace("…", "").toLowerCase()}.`
              : `Liquidation levels, estimated: ${describeLiquidation(map).headline}. Est. ${formatLiquidationUsd(map.longUsd)} of long liquidations below price, est. ${formatLiquidationUsd(map.shortUsd)} of short liquidations above. A model, not real positions. Shows the estimated heat map where the page has one.`
          }
          onActivate={() => {
            // The heat-map card is placed by the page, outside this layout.
            // Where the page has none, the card stays a plain reading.
            scrollToNode(findHeatMap(rootRef.current));
          }}
          graphicSize={size}
          graphic={<LiquidationDial map={map} size={size} stroke={stroke} />}
          word={<WordChip color={liqColor}>{liqWord}</WordChip>}
          caption={liqRange ? `Estimated · ${liqRange.label}` : "Estimated"}
        />

        <CueCard
          label="Volume"
          ariaLabel={`Volume: ${volWord.replace("…", "").toLowerCase()}. ${volumeRead != null ? `${volumeDetail} ` : ""}Activity, not direction. Shows the detail.`}
          expanded={volumeOpen}
          controls={volumeId}
          onActivate={() => setVolumeOpen((o) => !o)}
          graphicSize={size}
          graphic={<VolumeDial read={volumeRead} size={size} stroke={stroke} />}
          word={
            <WordChip color={volumeRead?.level == null || volumeRatio == null ? COLOR.faint : COLOR.soft}>
              {volWord}
            </WordChip>
          }
          caption="24h vs own average"
        />
      </div>

      <div id={volumeId} hidden={!volumeOpen}>
        {volumeOpen && (
          <div className="mt-2 animate-sigma-overlay-in rounded-lg bg-[#1e221e] p-2">
            <p className={MICRO}>Volume</p>
            <p className={cn("mt-1 break-words font-semibold tabular-nums text-[#c9d1c9]", compact ? "text-[11px]" : "text-[11.5px]")}>
              {volumeDetail}
            </p>
            <p className="mt-1 text-[10px] text-[#8b938b]">{VOLUME_DEFINITION}</p>
          </div>
        )}
      </div>

      {/* The reason behind the verdict, and reward to risk. */}
      <div className={cn("border-t border-[#232723] pt-2 text-center", gap)}>
        <p className={cn("break-words font-semibold text-white", compact ? "text-[11.5px]" : "text-[12.5px]")}>
          {result.reason}
        </p>
        <RatioFigure result={result} className="mt-1" />
      </div>

      <SoftWarnings result={result} className={gap} />

      {chart != null && <div className={gap}>{chart}</div>}

      {/* The ticket and the market again, as lists. Side by side only where
          each column has room; on the trading tab's narrow card they stack. */}
      <div
        className={cn("grid gap-x-3 gap-y-3", gap)}
        style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 232px), 1fr))" }}
      >
        <ChecksList
          result={result}
          compact={compact}
          open={checksOpen}
          onToggle={() => setChecksOpen((o) => !o)}
          sectionRef={checksRef}
        />
        {read != null && (
          <SignalsList
            read={read}
            compact={compact}
            open={signalsOpen}
            onToggle={() => setSignalsOpen((o) => !o)}
            sectionRef={signalsRef}
          />
        )}
      </div>

      {/* The liquidation estimate is not a section here any more: it has its
          own heat-map card below this one, and the cue card above points to it. */}
      {macro && (
        <div className={gap}>
          <Disclosure
            title="Scheduled catalysts"
            summary={
              macro.feed ? "Fed calendar" : macro.state === "loading" ? "Loading…" : "Feed not connected"
            }
          >
            <MacroPanel feed={macro.feed} state={macro.state} className="max-w-none border-0 bg-transparent p-0" />
          </Disclosure>
        </div>
      )}

      <CardFooter />
    </div>
  );
}
