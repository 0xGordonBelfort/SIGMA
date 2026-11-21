"use client";
// 8 · Twin dials — two wheels of the same size, side by side, so the two
// halves of the card are compared at a glance: the ticket's weighted checks
// on the left, the market read on the right. Under the chart the same pairing
// repeats as two lists of collapsing rows: the seven checks and the five
// signals. Presentation only: nothing here computes, fetches or re-derives.
import { useId, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Minus } from "lucide-react";
import { cn } from "../../../host";
import { COLOR, MICRO } from "../../../tokens";
import { MacroPanel } from "../../../macro/MacroPanel";
import { LiquidationPanel } from "../../LiquidationPanel";
import { READ_DEFINITION, type Lean, type MarketRead, type ReadFactor } from "../../marketRead";
import type { CheckResult } from "../../riskCheck";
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
} from "../parts";

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";
const SUB = "text-[10px] font-bold uppercase tracking-wide text-[#8b938b]";
const COUNT_WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
const countWord = (n: number) => COUNT_WORDS[n] ?? String(n);

// The two labels under the wheels share one box so they line up as a pair.
const CHIP =
  "inline-flex h-[22px] items-center whitespace-nowrap rounded-md font-extrabold uppercase leading-none";

const leanColor = (l: Lean | null) =>
  l === "up" ? COLOR.up : l === "down" ? COLOR.rose : l === "neutral" ? COLOR.muted : COLOR.faint;
const leanWord = (l: Lean | null) =>
  l === "up" ? "Leans up" : l === "down" ? "Leans down" : l === "neutral" ? "Neutral" : "No data";
const leanIcon = (l: Lean | null) => (l === "up" ? ArrowUp : l === "down" ? ArrowDown : Minus);

function Badge({ result }: { result: CheckResult }) {
  const pass = result.verdict === "PASS";
  return (
    <span
      className={cn(
        CHIP,
        "border border-transparent px-2 text-[11px] tracking-wider",
        pass ? "bg-[#4ade80] text-[#052e16]" : "bg-[#fb7185] text-[#450a12]"
      )}
    >
      {result.verdict}
    </span>
  );
}

/** The right-hand wheel. A neutral ring with a tick at the top-centre (mixed);
 *  the arc grows from that tick toward the left for a read that leans down
 *  and toward the right for one that leans up, reaching the bottom at ±100.
 *  The centre carries the lean in words, never the raw score. Tapping it
 *  opens the read's definition, as the left wheel opens the confidence one. */
function ReadDial({
  read,
  size,
  stroke,
  compact,
}: {
  read: MarketRead | null;
  size: number;
  stroke: number;
  compact: boolean;
}) {
  const [open, setOpen] = useState(false);
  // What the pointer found when it went down. A tap fires focus and then
  // click; a plain toggle on click would shut the tip the focus just opened.
  const down = useRef<{ open: boolean; mouse: boolean } | null>(null);
  const tipId = useId();
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const mid = size / 2;
  const empty = read == null || read.coverage === 0;
  const magnitude = empty ? 0 : Math.min(100, Math.abs(read.score));
  const arc = (c / 2) * (magnitude / 100);
  const color = empty ? COLOR.faint : leanColor(read.lean);
  const Icon = leanIcon(empty ? null : read.lean);
  const word = empty
    ? "No market data"
    : read.lean === "up"
      ? "Leans up"
      : read.lean === "down"
        ? "Leans down"
        : "Mixed";
  return (
    <span className="relative inline-flex">
      <button
        type="button"
        aria-expanded={open}
        aria-describedby={tipId}
        aria-label={
          empty
            ? `Market read: no market data. ${READ_DEFINITION}`
            : `Market read: ${read.headline}. ${READ_DEFINITION}`
        }
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse") setOpen(true);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") setOpen(false);
        }}
        onPointerDown={(e) => {
          down.current = { open, mouse: e.pointerType === "mouse" };
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
        }}
        onClick={() => {
          const d = down.current;
          down.current = null;
          // Keyboard: toggle. Mouse: hover already governs, a click keeps it
          // open. Touch: one tap opens, the next tap closes.
          if (d == null) setOpen((o) => !o);
          else setOpen(d.mouse ? true : !d.open);
        }}
        className={cn("relative shrink-0 rounded-full", FOCUS)}
      >
        <span className="relative block" style={{ width: size, height: size }}>
          <svg width={size} height={size} className="-rotate-90" aria-hidden>
            <circle
              cx={mid}
              cy={mid}
              r={r}
              fill="none"
              stroke={COLOR.border}
              strokeWidth={empty ? 2 : stroke}
              strokeDasharray={empty ? "3 5" : undefined}
            />
            {arc > 0 && (
              <circle
                cx={mid}
                cy={mid}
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
            {!empty && (
              <line
                x1={size - stroke - 1}
                y1={mid}
                x2={size + 1}
                y2={mid}
                stroke={COLOR.soft}
                strokeWidth={2}
                strokeLinecap="round"
              />
            )}
          </svg>
          <span
            className="absolute inset-0 flex flex-col items-center justify-center px-3 text-center font-extrabold leading-[1.1]"
            style={{ color: empty ? COLOR.faint : read.lean === "neutral" ? COLOR.soft : color }}
          >
            {!empty && <Icon size={compact ? 11 : 13} strokeWidth={3} aria-hidden />}
            <span className={cn("mt-0.5", compact ? "text-[10px]" : empty ? "text-[10.5px]" : "text-[12px]")}>
              {word}
            </span>
          </span>
        </span>
      </button>
      <span
        id={tipId}
        role="tooltip"
        hidden={!open}
        className={cn(
          open ? "block" : "hidden",
          "absolute right-0 top-full z-30 mt-2 w-[240px] max-w-[calc(100vw-32px)] animate-sigma-overlay-in rounded-xl border border-[#232723] bg-[#151815] p-3 text-left shadow-[0_10px_24px_-10px_rgba(0,0,0,0.7)]"
        )}
      >
        {!empty && (
          <span className="mb-1 block text-[11.5px] font-extrabold" style={{ color: leanColor(read.lean) }}>
            {read.headline}
          </span>
        )}
        <span className="block text-[11px] font-semibold text-[#c9d1c9]">{READ_DEFINITION}</span>
      </span>
    </span>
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

function ListHead({ title, note, marks }: { title: string; note: string; marks: ReactNode }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className={cn(MICRO, "truncate")}>{title}</span>
        <span className="shrink-0 text-[10px] font-semibold tabular-nums text-[#8b938b]">{note}</span>
      </div>
      <span className="mt-1.5 flex h-1.5 gap-0.5" aria-hidden>
        {marks}
      </span>
    </div>
  );
}

function ChecksList({ result, compact }: { result: CheckResult; compact: boolean }) {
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
    <section aria-label="Checks on the ticket" className="min-w-0">
      <ListHead
        title={`${countWord(items.length)} checks`}
        note={`${result.checked} of ${items.length} checked`}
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
      <ul className="mt-2 space-y-1">
        {items.map((i) => {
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
                {statusWord(i)} · {i.pass ? i.weight : 0} of {i.weight} points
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

function SignalsList({ read, compact }: { read: MarketRead; compact: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section aria-label="Market signals" className="min-w-0">
      <ListHead
        title={`${countWord(read.factors.length)} signals`}
        note={read.coverage === 0 ? "No market data" : `${read.coverage}% have data`}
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
      <ul className="mt-2 space-y-1">
        {read.factors.map((f) => {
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
              <p className="mt-0.5 text-[10px] tabular-nums text-[#8b938b]">
                {leanWord(f.lean)} · {f.lean == null ? 0 : f.weight} of {f.weight} weight
                {f.estimated ? " · estimated, not measured" : ""}
              </p>
            </Row>
          );
        })}
      </ul>
      <p className="mt-1.5 text-[10px] text-[#646c64]">
        {read.coverage === 0 ? "No market signals yet. " : `${read.headline}. `}Not a forecast.
      </p>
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
  const size = compact ? 68 : 84;
  const stroke = compact ? 6 : 7;
  const read = analysis?.read ?? null;
  const hasRead = read != null && read.coverage > 0;
  const liquidation = analysis?.liquidation;
  const macro = analysis?.macro;
  const gap = compact ? "mt-2.5" : "mt-3";

  return (
    <div className="min-w-0">
      {/* The pair. Always two columns, down to a 280px card. */}
      <div className="grid grid-cols-2 gap-2">
        <div className="flex min-w-0 flex-col items-center text-center">
          <span className={MICRO}>Your ticket</span>
          <div className="mt-1.5">
            <ConfidenceTip result={result} className="rounded-full" tipClassName="-left-5 w-[240px] max-w-[calc(100vw-32px)]">
              <Ring
                result={result}
                size={size}
                stroke={stroke}
                textClassName={compact ? "text-[16px]" : "text-[20px]"}
              />
            </ConfidenceTip>
          </div>
          <div className="mt-1.5">
            <Badge result={result} />
          </div>
          <p className={cn(SUB, "mt-1")}>Checks passed, weighted</p>
        </div>

        <div className="flex min-w-0 flex-col items-center text-center">
          <span className={MICRO}>Market read</span>
          <div className="mt-1.5">
            <ReadDial read={read} size={size} stroke={stroke} compact={compact} />
          </div>
          {hasRead ? (
            <>
              <div className="mt-1.5">
                <span className={cn(CHIP, "border border-[#2c322c] px-1.5 text-[10px] tracking-wide text-[#8b938b]")}>
                  Not a forecast
                </span>
              </div>
              <p className={cn(SUB, "mt-1 tabular-nums")}>{read.coverage}% of signals have data</p>
            </>
          ) : (
            <p className={cn(SUB, "mt-1.5 text-[#646c64]")}>
              {analysis ? "No market signals yet" : "Not connected on this surface"}
            </p>
          )}
        </div>
      </div>

      {/* What joins the two: the reason behind the verdict, and reward to risk. */}
      <div className={cn("border-t border-[#232723] pt-2 text-center", gap)}>
        <p className={cn("break-words font-semibold text-white", compact ? "text-[11.5px]" : "text-[12.5px]")}>
          {result.reason}
        </p>
        <RatioFigure result={result} className="mt-1" />
      </div>

      <SoftWarnings result={result} className={gap} />

      {chart != null && <div className={gap}>{chart}</div>}

      {/* The same pair again, as lists. Side by side only where each column
          has room; on the trading tab's narrow card they stack. */}
      <div
        className={cn("grid gap-x-3 gap-y-3", gap)}
        style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 232px), 1fr))" }}
      >
        <ChecksList result={result} compact={compact} />
        {read != null && <SignalsList read={read} compact={compact} />}
      </div>

      {(liquidation || macro) && (
        <div className={gap}>
          {liquidation && (
            <Disclosure
              title="Liquidation levels"
              tag="est."
              summary={
                liquidation.map == null
                  ? liquidation.state === "loading"
                    ? "Loading…"
                    : "No estimate"
                  : liquidation.map.heavier === "balanced"
                    ? "Balanced, est."
                    : `Heavier ${liquidation.map.heavier === "long" ? "below" : "above"} price, est.`
              }
            >
              <LiquidationPanel
                map={liquidation.map}
                positioning={liquidation.positioning}
                state={liquidation.state}
              />
            </Disclosure>
          )}
          {macro && (
            <Disclosure
              title="Scheduled catalysts"
              summary={
                macro.feed
                  ? "Fed calendar"
                  : macro.state === "loading"
                    ? "Loading…"
                    : "Feed not connected"
              }
            >
              <MacroPanel
                feed={macro.feed}
                state={macro.state}
                className="max-w-none border-0 bg-transparent p-0"
              />
            </Disclosure>
          )}
        </div>
      )}

      <CardFooter />
    </div>
  );
}
