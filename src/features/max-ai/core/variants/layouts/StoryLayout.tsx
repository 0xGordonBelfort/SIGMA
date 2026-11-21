"use client";
// 9 · Story — the card as a numbered walk-through. A thin rail runs down the
// left edge with one numbered node per step; each step states its conclusion
// in one line beside the node and keeps its evidence in a body that folds.
// The reader is led: the ticket first, then the market, then the estimated
// liquidation levels, then what is scheduled.
//
// Presentation only. Nothing here is computed from market data: every
// sentence is one the data already carries (result.reason, read.headline,
// factor.detail, describeLiquidation, item.detail).
import { useEffect, useId, useState, useSyncExternalStore, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Minus } from "lucide-react";
import { cn } from "../../../host";
import { COLOR, MICRO } from "../../../tokens";
import { MacroPanel, countdown } from "../../../macro/MacroPanel";
import { LiquidationPanel } from "../../LiquidationPanel";
import { describeLiquidation } from "../../liquidation";
import { READ_DEFINITION, type Lean, type ReadFactor } from "../../marketRead";
import type { CheckItem, CheckResult } from "../../riskCheck";
import { verdictLabel } from "../../riskCheck";
import type { CardLayoutProps } from "../layoutTypes";
import {
  CardFooter,
  CheckIcon,
  ConfidenceTip,
  RatioFigure,
  SoftWarnings,
  itemColor,
  statusWord,
  verdictColor,
} from "../parts";

type StepKey = "ticket" | "market" | "liquidation" | "macro";
const OPEN_KEY = "maxai:layout-story:open";
const DEFAULT_OPEN: Record<StepKey, boolean> = {
  ticket: true,
  market: true,
  liquidation: false,
  macro: false,
};

// A display clock for the step-4 countdown, as an external store: the server
// snapshot is null, so no time is rendered until the browser has mounted.
// It re-reads the wall clock only; it fetches nothing.
const TICK_MS = 30_000;
const subscribeClock = (onTick: () => void) => {
  const id = setInterval(onTick, TICK_MS);
  return () => clearInterval(id);
};
// Surfaces with no scheduled-events step run no timer at all.
const subscribeNever = () => () => {};
const clockNow = () => Math.floor(Date.now() / TICK_MS) * TICK_MS;
const clockOnServer = () => null;

const leanColor = (l: Lean | null) =>
  l === "up" ? COLOR.up : l === "down" ? COLOR.rose : l === "neutral" ? COLOR.muted : COLOR.faint;
const leanWord = (l: Lean | null) =>
  l === "up" ? "Leans up" : l === "down" ? "Leans down" : l === "neutral" ? "Neutral" : "No data";

/** One step of the walk-through: a numbered node on the rail, a header that
 *  folds the body, and the body indented to the right of the rail. The rail
 *  is a pseudo-line on the step itself, so it follows the step's height. */
function Step({
  n,
  title,
  tone,
  conclusion,
  aside,
  open,
  onToggle,
  compact,
  children,
}: {
  n: number;
  title: string;
  /** Tint of the node. The conclusion beside it always says the same in words. */
  tone: string;
  conclusion: ReactNode;
  /** A short tag at the right of the title, e.g. the verdict. */
  aside?: ReactNode;
  open: boolean;
  onToggle: () => void;
  compact: boolean;
  children: ReactNode;
}) {
  const bodyId = useId();
  return (
    <li
      className={cn(
        "relative last:pb-0",
        compact ? "pb-2.5" : "pb-3.5",
        "before:absolute before:bottom-0.5 before:left-[9.5px] before:top-[22px] before:w-px before:bg-[#232723] last:before:hidden"
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? bodyId : undefined}
        onClick={onToggle}
        className="group flex w-full items-start gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
      >
        <span
          aria-hidden
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-extrabold tabular-nums"
          style={{ borderColor: tone, color: tone, background: `${tone}1f` }}
        >
          {n}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-h-5 items-center gap-1.5">
            <span className={cn(MICRO, "min-w-0 flex-1 truncate")}>
              <span className="sr-only">Step {n}: </span>
              {title}
            </span>
            {aside}
            <ChevronDown
              size={13}
              aria-hidden
              className={cn(
                "shrink-0 text-[#8b938b] transition-transform duration-150 group-hover:text-white",
                open && "rotate-180"
              )}
            />
          </span>
          <span
            className={cn(
              "mt-0.5 block break-words font-semibold leading-snug text-white",
              compact ? "text-[11.5px]" : "text-[12.5px]"
            )}
          >
            {conclusion}
          </span>
        </span>
      </button>
      {open && (
        <div id={bodyId} className={cn("ml-7 animate-sigma-overlay-in", compact ? "mt-2" : "mt-2.5")}>
          {children}
        </div>
      )}
    </li>
  );
}

/** The confidence figure as one thin bar: seven segments, each as wide as its
 *  check's weight. A passed segment is green only when the verdict is PASS. */
function ConfidenceBar({ result, compact }: { result: CheckResult; compact: boolean }) {
  const passed = result.verdict === "PASS" ? verdictColor(result) : COLOR.soft;
  return (
    // A grid so the tip's wrapper stretches to the full width of the body.
    <div className="grid">
      <ConfidenceTip result={result} className="w-full rounded text-left" tipClassName="-left-7">
        <span className="flex items-baseline gap-1.5">
          <span
            className={cn(
              "font-extrabold leading-none tabular-nums text-white",
              compact ? "text-[17px]" : "text-[20px]"
            )}
          >
            {result.confidence}%
          </span>
          <span className="min-w-0 truncate text-[9px] font-bold uppercase tracking-wide text-[#8b938b]">
            Checks passed, weighted
          </span>
        </span>
        <span className="mt-1.5 flex h-1.5 gap-0.5" aria-hidden>
          {result.items.map((i) => (
            <span
              key={i.key}
              className="rounded-[2px]"
              style={{
                flexGrow: i.weight,
                flexBasis: 0,
                background: i.pass == null ? COLOR.border : i.pass ? passed : itemColor(i.pass, i.soft),
              }}
            />
          ))}
        </span>
      </ConfidenceTip>
    </div>
  );
}

/** The seven checks as ruled rows. One is open at a time. */
function CheckRows({ result, compact }: { result: CheckResult; compact: boolean }) {
  const items = result.items;
  // undefined = the reader has not chosen yet, so the biggest problem opens:
  // the failure behind the verdict, else the first hard failure, else nothing.
  // A soft warning is not opened: SoftWarnings above already states it.
  const [chosen, setChosen] = useState<string | null | undefined>(undefined);
  const auto =
    items.find((i) => i.pass === false && !i.soft && i.detail === result.reason)?.key ??
    items.find((i) => i.pass === false && !i.soft)?.key ??
    null;
  const openKey = chosen === undefined ? auto : chosen;
  if (items.length === 0) return null;
  return (
    <ul className="border-t border-[#232723]">
      {items.map((i: CheckItem) => {
        const isOpen = i.key === openKey;
        return (
          <li key={i.key} className="border-b border-[#232723]">
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => setChosen(isOpen ? null : i.key)}
              className={cn(
                "flex w-full items-start gap-2 rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                compact ? "py-1" : "py-1.5"
              )}
            >
              {/* Each piece is as tall as the label's first line, so a label
                  that wraps keeps the icon, status and chevron on line one. */}
              <span className="flex h-4 shrink-0 items-center">
                <CheckIcon pass={i.pass} soft={i.soft} size={14} />
              </span>
              <span className="min-w-0 flex-1 break-words text-[11.5px] font-bold leading-4 text-white">
                {i.label}
              </span>
              <span
                className="shrink-0 text-[10px] font-bold leading-4"
                style={{ color: i.pass == null ? COLOR.muted : itemColor(i.pass, i.soft) }}
              >
                {statusWord(i)}
              </span>
              <ChevronDown
                size={12}
                aria-hidden
                className={cn(
                  "mt-0.5 shrink-0 text-[#646c64] transition-transform duration-150",
                  isOpen && "rotate-180"
                )}
              />
            </button>
            {isOpen && (
              <div className="animate-sigma-overlay-in pb-2 pl-[22px]">
                <p className={cn("break-words leading-snug text-[#c9d1c9]", compact ? "text-[11px]" : "text-[11.5px]")}>
                  {i.detail}
                </p>
                <p className="mt-0.5 text-[10px] tabular-nums text-[#8b938b]">
                  {i.pass ? i.weight : 0} of {i.weight} points
                  {i.soft ? " · warns, never blocks" : ""}
                </p>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function SignalRow({ factor, compact }: { factor: ReadFactor; compact: boolean }) {
  const Icon = factor.lean === "up" ? ArrowUp : factor.lean === "down" ? ArrowDown : Minus;
  return (
    <li className="flex items-start gap-2">
      <span
        aria-hidden
        className="mt-px flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#1e221e]"
        style={{ color: leanColor(factor.lean) }}
      >
        <Icon size={10} strokeWidth={3} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-1.5">
          <span className="min-w-0 break-words text-[11.5px] font-bold leading-snug text-white">
            {factor.label}
          </span>
          {/* Its own piece, so a long label can never push the tag out of view. */}
          {factor.estimated && (
            <span className="shrink-0 text-[9px] font-bold uppercase text-[#8b938b]">est.</span>
          )}
          <span className="ml-auto shrink-0 pl-1 text-[10px] font-bold" style={{ color: leanColor(factor.lean) }}>
            {leanWord(factor.lean)}
          </span>
        </span>
        <span
          className={cn(
            "block break-words leading-snug",
            compact ? "text-[10.5px]" : "text-[11px]",
            factor.lean == null ? "text-[#646c64]" : "text-[#8b938b]"
          )}
        >
          {/* Named as a weight, so the figure is not read as the size of the lean. */}
          <span className="tabular-nums text-[#646c64]">Weight {factor.weight}% · </span>
          {factor.detail}
        </span>
        {/* The publisher's credit, on its own line right under the number
            it credits (as MarketReadPanel prints it). */}
        {factor.source && <span className="block text-[10px] font-semibold text-[#8b938b]">{factor.source}</span>}
      </span>
    </li>
  );
}

export function StoryLayout({ result, compact, chart, analysis }: CardLayoutProps) {
  const [open, setOpen] = useState(DEFAULT_OPEN);
  // Read after mount, never during render: the card is server-rendered.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(OPEN_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) as Partial<Record<StepKey, unknown>> | null;
      if (!saved || typeof saved !== "object") return;
      setOpen((o) => {
        const next = { ...o };
        (Object.keys(o) as StepKey[]).forEach((k) => {
          if (typeof saved[k] === "boolean") next[k] = saved[k] as boolean;
        });
        return next;
      });
    } catch {
      // Storage blocked or unreadable: the defaults stand.
    }
  }, []);
  const toggle = (k: StepKey) =>
    setOpen((o) => {
      const next = { ...o, [k]: !o[k] };
      try {
        window.localStorage.setItem(OPEN_KEY, JSON.stringify(next));
      } catch {
        // The choice still applies for this visit.
      }
      return next;
    });
  const read = analysis?.read;
  const liquidation = analysis?.liquidation;
  const macro = analysis?.macro;
  const now = useSyncExternalStore(macro?.feed ? subscribeClock : subscribeNever, clockNow, clockOnServer);

  // Step 3 mirrors the panel's own three states, in the panel's own words.
  const map = liquidation && liquidation.state !== "unavailable" ? liquidation.map : null;
  const liquidationTone =
    map == null
      ? COLOR.faint
      : map.heavier === "long"
        ? COLOR.rose
        : map.heavier === "short"
          ? COLOR.up
          : COLOR.muted;
  const liquidationLine =
    map != null
      ? describeLiquidation(map).headline
      : liquidation?.state === "loading"
        ? "Building the liquidation estimate…"
        : "Liquidation estimate not available for this market.";

  // Step 4: the next Fed decision in the feed, with the panel's own countdown.
  // Before the browser clock exists (the server render), the feed's own
  // timestamp picks the event and the line carries its title with no time.
  const nextMajor = macro?.feed
    ? macro.feed.events.find((e) => e.impact === "major" && e.at > (now ?? macro.feed!.asOf))
    : undefined;
  const macroLine = !macro
    ? ""
    : !macro.feed
      ? macro.state === "error"
        ? "The macro feed could not be reached."
        : "Loading scheduled events."
      : !nextMajor
        ? "No Fed decision listed"
        : now === null
          ? nextMajor.title
          : `${nextMajor.title} · ${countdown(nextMajor.at - now)}`;

  const pass = result.verdict === "PASS";
  const gap = compact ? "space-y-2" : "space-y-2.5";

  // Built as a list so a missing step drops out and the numbering closes up.
  const steps: { key: StepKey; node: (n: number) => ReactNode }[] = [
    {
      key: "ticket",
      node: (n) => (
        <Step
          key="ticket"
          n={n}
          title="Your ticket"
          tone={verdictColor(result)}
          conclusion={result.reason}
          aside={
            <span
              className={cn(
                "shrink-0 rounded px-1.5 py-px text-[10px] font-extrabold uppercase tracking-wider",
                pass ? "bg-[#4ade80] text-[#052e16]" : "bg-[#fb7185] text-[#450a12]"
              )}
            >
              {verdictLabel(result.verdict)}
            </span>
          }
          open={open.ticket}
          onToggle={() => toggle("ticket")}
          compact={compact}
        >
          <div className={gap}>
            <ConfidenceBar result={result} compact={compact} />
            <RatioFigure result={result} className="flex-wrap" />
            <SoftWarnings result={result} />
            <CheckRows result={result} compact={compact} />
          </div>
        </Step>
      ),
    },
  ];
  if (read) {
    steps.push({
      key: "market",
      node: (n) => (
        <Step
          key="market"
          n={n}
          title="The market"
          tone={read.coverage === 0 ? COLOR.faint : leanColor(read.lean)}
          conclusion={
            <>
              {read.headline} <span className="font-semibold text-[#8b938b]">· not a forecast</span>
            </>
          }
          open={open.market}
          onToggle={() => toggle("market")}
          compact={compact}
        >
          <p className="text-[10px] font-bold uppercase tracking-wide tabular-nums text-[#646c64]">
            {read.coverage}% of signals have data
          </p>
          <ul className={cn("mt-1.5", compact ? "space-y-1" : "space-y-1.5")}>
            {read.factors.map((f) => (
              <SignalRow key={f.key} factor={f} compact={compact} />
            ))}
          </ul>
          <p className="mt-2 text-[10px] leading-snug text-[#646c64]">{READ_DEFINITION}</p>
        </Step>
      ),
    });
  }
  if (liquidation) {
    steps.push({
      key: "liquidation",
      node: (n) => (
        <Step
          key="liquidation"
          n={n}
          title="Liquidation levels (estimated)"
          tone={liquidationTone}
          conclusion={liquidationLine}
          open={open.liquidation}
          onToggle={() => toggle("liquidation")}
          compact={compact}
        >
          <LiquidationPanel
            map={liquidation.map}
            positioning={liquidation.positioning}
            state={liquidation.state}
          />
        </Step>
      ),
    });
  }
  if (macro) {
    steps.push({
      key: "macro",
      node: (n) => (
        <Step
          key="macro"
          n={n}
          title="What is scheduled"
          tone={macro.feed ? COLOR.muted : COLOR.faint}
          conclusion={macroLine}
          open={open.macro}
          onToggle={() => toggle("macro")}
          compact={compact}
        >
          {/* The panel is a card of its own elsewhere; here it sits flat on the
              rail. Its own title and its closing "Detection, not advice." are
              hidden: the step header is the title, and CardFooter carries that
              line once for the whole card. */}
          <MacroPanel
            feed={macro.feed}
            state={macro.state}
            className="max-w-none rounded-none border-0 bg-transparent p-0 [&>header+p]:mt-0 [&>header]:hidden [&>p:last-child]:hidden"
          />
        </Step>
      ),
    });
  }

  return (
    <div>
      {chart != null && chart !== false && (
        <div className={cn("border-b border-[#232723]", compact ? "mb-2.5 pb-2.5" : "mb-3 pb-3")}>{chart}</div>
      )}
      <div className="flex items-center justify-between gap-2">
        <span className={MICRO}>Pre-trade check</span>
        <span className="text-[10px] font-bold tabular-nums text-[#646c64]">
          {steps.length === 1 ? "1 step" : `${steps.length} steps`}
        </span>
      </div>
      <ol className={compact ? "mt-2" : "mt-2.5"}>{steps.map((s, idx) => s.node(idx + 1))}</ol>
      {!analysis && (
        <p className="mt-2 text-[10.5px] leading-snug text-[#646c64]">
          No market data on this surface. The ticket check stands on its own.
        </p>
      )}
      <CardFooter />
    </div>
  );
}
