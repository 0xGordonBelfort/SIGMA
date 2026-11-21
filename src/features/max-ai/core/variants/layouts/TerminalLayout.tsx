"use client";
// 10 · Terminal — the dense full-card layout. No hero graphic: one status
// line, the chart, then a single table that lists the seven ticket checks and
// the five market signals in one grid, followed by two one-line readouts
// (liquidation estimate, scheduled catalysts). Presentation only: it draws
// the results it is handed and computes nothing from market data.
import { useId, useState, useSyncExternalStore, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronDown, CircleDashed, Minus, Square } from "lucide-react";
import { cn } from "../../../host";
import { COLOR, MICRO } from "../../../tokens";
import { MacroPanel, countdown } from "../../../macro/MacroPanel";
import { LiquidationPanel } from "../../LiquidationPanel";
import { describeLiquidation, formatLiquidationUsd } from "../../liquidation";
import { READ_DEFINITION, type Lean, type MarketRead } from "../../marketRead";
import type { CheckResult } from "../../riskCheck";
import { verdictLabel } from "../../riskCheck";
import type { CardLayoutProps } from "../layoutTypes";
import {
  CardFooter,
  CheckIcon,
  ConfidenceTip,
  SoftWarnings,
  itemColor,
  statusWord,
  verdictColor,
} from "../parts";

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";
const RULE = "border-t border-[#232723]";

// The countdown's clock as an external store with NO timer: the layout never
// ticks by itself. The clock is re-read whenever the card renders (the ticket
// and the feeds re-render it often); the ticking countdown lives in MacroPanel
// behind "Details". The server snapshot is null, so no time is rendered until
// the browser has mounted (no hydration mismatch).
const MINUTE_MS = 60_000;
const subscribeClock = () => () => {};
const clockNow = () => Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS;
const clockOnServer = () => null;

const leanColor = (l: Lean | null) =>
  l === "up" ? COLOR.up : l === "down" ? COLOR.rose : l === "neutral" ? COLOR.muted : COLOR.faint;
const leanWord = (l: Lean | null) =>
  l === "up" ? "Leans up" : l === "down" ? "Leans down" : l === "neutral" ? "Neutral" : "No data";

function LeanGlyph({ lean, size = 11 }: { lean: Lean | null; size?: number }) {
  const Icon = lean === "up" ? ArrowUp : lean === "down" ? ArrowDown : lean === "neutral" ? Minus : CircleDashed;
  return <Icon size={size} strokeWidth={3} className="shrink-0" style={{ color: leanColor(lean) }} aria-hidden />;
}

/** The verdict. Sized to its word and never wrapped: "NO TRADE" stays one line. */
function VerdictBadge({ result }: { result: CheckResult }) {
  const pass = result.verdict === "PASS";
  return (
    <span
      className={cn(
        "shrink-0 whitespace-nowrap rounded px-1.5 py-px text-center text-[10px] font-extrabold uppercase tracking-wide",
        pass ? "bg-[#4ade80] text-[#052e16]" : "bg-[#fb7185] text-[#450a12]"
      )}
    >
      {verdictLabel(result.verdict)}
    </span>
  );
}

/**
 * The market read as a chip: icon plus a short word, never colour alone. Its
 * visible qualifier ("Market read · not a forecast") is the caption directly
 * beneath it in the status block.
 */
function LeanChip({ read }: { read: MarketRead }) {
  const none = read.coverage <= 0;
  const word = none ? "N/A" : read.lean === "up" ? "UP" : read.lean === "down" ? "DOWN" : "MIX";
  const color = none ? COLOR.faint : leanColor(read.lean);
  const Icon = none ? CircleDashed : read.lean === "up" ? ArrowUp : read.lean === "down" ? ArrowDown : Square;
  return (
    <span
      className="ml-auto inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-[#232723] bg-[#0e100e] px-1.5 py-px text-[10px] font-extrabold tracking-wide"
      style={{ color }}
    >
      <Icon size={9} strokeWidth={3} fill={Icon === Square ? "currentColor" : "none"} aria-hidden />
      <span className="sr-only">Market read, not a forecast: </span>
      {none ? (
        <>
          <span aria-hidden>{word}</span>
          <span className="sr-only">no data</span>
        </>
      ) : (
        word
      )}
    </span>
  );
}

/** One table row: a button that opens its detail text directly beneath it. */
function Row({
  open,
  onToggle,
  lead,
  label,
  figure,
  children,
  compact,
}: {
  open: boolean;
  onToggle: () => void;
  lead: ReactNode;
  label: ReactNode;
  figure: ReactNode;
  children: ReactNode;
  compact: boolean;
}) {
  const panelId = useId();
  return (
    <li className={cn(RULE, open && "bg-[#1e221e]/60")}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
        className={cn(
          "grid w-full grid-cols-[14px_minmax(0,1fr)_auto_10px] items-center gap-x-1.5 px-1 text-left transition-colors duration-150 hover:bg-[#1e221e]",
          compact ? "py-[3px]" : "py-1",
          FOCUS
        )}
      >
        <span className="flex justify-center">{lead}</span>
        <span className={cn("min-w-0 truncate font-semibold text-white", compact ? "text-[10.5px]" : "text-[11px]")}>
          {label}
        </span>
        <span className="text-right text-[10.5px] font-semibold tabular-nums">{figure}</span>
        <ChevronDown
          size={10}
          aria-hidden
          className={cn("text-[#646c64] transition-transform duration-150", open && "rotate-180")}
        />
      </button>
      <div id={panelId} hidden={!open}>
        {open && <div className="animate-sigma-overlay-in pb-1.5 pl-[24px] pr-1">{children}</div>}
      </div>
    </li>
  );
}

/** A small "Details" disclosure used by the two readouts. */
function DetailsButton({ open, onToggle, controls, what }: { open: boolean; onToggle: () => void; controls: string; what: string }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      aria-label={`${what} details`}
      onClick={onToggle}
      className={cn(
        "inline-flex shrink-0 items-center gap-0.5 rounded px-1 text-[10px] font-bold text-[#8b938b] transition-colors duration-150 hover:text-white",
        FOCUS
      )}
    >
      Details
      <ChevronDown size={10} aria-hidden className={cn("transition-transform duration-150", open && "rotate-180")} />
    </button>
  );
}

export function TerminalLayout({ result, compact, chart, analysis }: CardLayoutProps) {
  const items = result.items;
  const read = analysis?.read;
  const factors = read?.factors ?? [];
  const liquidation = analysis?.liquidation;
  const macro = analysis?.macro;
  const map = liquidation?.map ?? null;

  // Several rows may be open at once. Keys: "c:<check>" and "s:<signal>".
  const allKeys = [...items.map((i) => `c:${i.key}`), ...factors.map((f) => `s:${f.key}`)];
  const [openRows, setOpenRows] = useState<ReadonlySet<string>>(() => new Set());
  const allOpen = allKeys.length > 0 && allKeys.every((k) => openRows.has(k));
  const toggleRow = (k: string) =>
    setOpenRows((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  const [liqOpen, setLiqOpen] = useState(false);
  const [macroOpen, setMacroOpen] = useState(false);
  const liqId = useId();
  const macroId = useId();

  const now = useSyncExternalStore(subscribeClock, clockNow, clockOnServer);
  const nextMajor =
    macro?.feed && now !== null ? macro.feed.events.find((e) => e.impact === "major" && e.at > now) : undefined;

  const poor = result.ratio != null && result.ratio < 2;
  const gap = compact ? "mt-2" : "mt-2.5";
  const detailText = compact ? "text-[10.5px]" : "text-[11px]";
  const total = map ? map.longUsd + map.shortUsd : 0;
  const longShare = total > 0 && map ? (map.longUsd / total) * 100 : 50;

  return (
    <div className="min-w-0">
      {/* STATUS LINE: verdict · confidence · reward-to-risk · market lean. */}
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
        <VerdictBadge result={result} />
        {/* No "wtd" tag here: the caption under the hairline carries the full
            words, and the line has to hold four figures at 280px. */}
        <ConfidenceTip result={result} className="rounded" tipClassName="-left-[60px] max-w-[calc(100vw-24px)]">
          <span className="text-[13px] font-extrabold tabular-nums text-white underline decoration-[#646c64] decoration-dotted underline-offset-2">
            {result.confidence}%
          </span>
        </ConfidenceTip>
        <span className="inline-flex items-baseline gap-1">
          <span className="text-[9px] font-bold uppercase tracking-wide text-[#8b938b]">
            <span aria-hidden>R:R</span>
            <span className="sr-only">Reward to risk</span>
          </span>
          <span
            className={cn(
              "text-[13px] font-extrabold tabular-nums",
              result.ratio == null ? "text-[#8b938b]" : poor ? "text-[#fb7185]" : "text-white"
            )}
          >
            {result.ratio == null ? "—" : `${result.ratio.toFixed(1)}:1`}
          </span>
        </span>
        {read && <LeanChip read={read} />}
      </div>
      {/* The confidence as a hairline: green only on PASS. */}
      <div className="mt-1.5 h-0.5 overflow-hidden rounded-full bg-[#232723]" aria-hidden>
        <span
          className="block h-full rounded-full transition-[width] duration-300 ease-out"
          style={{ width: `${result.confidence}%`, background: verdictColor(result) }}
        />
      </div>
      {/* Captions, short enough to stay one row each at 280px: the left one
          names the percentage, the right one the R:R figure, and the second
          row sits under the lean chip and qualifies it in plain sight. */}
      <p className="mt-1 flex items-baseline justify-between gap-x-2 whitespace-nowrap text-[9px] font-bold uppercase tracking-wide text-[#8b938b]">
        <span>Checks passed, weighted</span>
        <span className={cn(poor && "text-[#fb7185]")}>
          {result.ratio == null ? "R:R not measured" : poor ? "R:R under 2:1" : "Reward to risk"}
        </span>
      </p>
      {read && (
        <p className="mt-0.5 text-right text-[9px] font-bold uppercase tracking-wide text-[#8b938b]">
          Market read · not a forecast
        </p>
      )}
      <p className={cn("mt-1.5 font-semibold leading-snug text-[#c9d1c9]", compact ? "text-[11px]" : "text-[11.5px]")}>
        {result.reason}
      </p>
      <SoftWarnings result={result} className={gap} />

      {chart != null && <div className={gap}>{chart}</div>}

      {/* ONE TABLE: seven ticket checks, then the five market signals. */}
      <section className={cn(gap, "min-w-0")}>
        <div className="flex items-center justify-between gap-2 pb-1">
          <h3 className={MICRO}>{read ? "Checks and signals" : "Checks"}</h3>
          <button
            type="button"
            onClick={() => setOpenRows(allOpen ? new Set() : new Set(allKeys))}
            className={cn(
              "shrink-0 rounded px-1 text-[10px] font-bold text-[#8b938b] transition-colors duration-150 hover:text-white",
              FOCUS
            )}
          >
            {allOpen ? "Collapse all" : "Expand all"}
          </button>
        </div>
        <div className="grid grid-cols-[14px_minmax(0,1fr)_auto_10px] gap-x-1.5 px-1 pb-0.5 text-[9px] font-bold uppercase tracking-wide text-[#646c64]" aria-hidden>
          <span />
          <span>Ticket check</span>
          <span className="text-right">Points</span>
          <span />
        </div>
        <ul>
          {items.map((i) => {
            const k = `c:${i.key}`;
            const earned = i.pass ? i.weight : 0;
            return (
              <Row
                key={k}
                compact={compact}
                open={openRows.has(k)}
                onToggle={() => toggleRow(k)}
                lead={<CheckIcon pass={i.pass} soft={i.soft} size={12} />}
                label={
                  <>
                    {i.label}
                    <span className="sr-only">: {statusWord(i)}</span>
                  </>
                }
                figure={
                  <span style={{ color: i.pass ? COLOR.soft : itemColor(i.pass, i.soft) }}>
                    {earned}/{i.weight}
                  </span>
                }
              >
                <p className={cn(detailText, "leading-snug text-[#c9d1c9]")}>{i.detail}</p>
                <p className="mt-0.5 text-[10px] tabular-nums text-[#8b938b]">
                  <span style={{ color: itemColor(i.pass, i.soft) }}>{statusWord(i)}</span> · {earned} of {i.weight}{" "}
                  points{i.soft ? " · warns, never blocks" : ""}
                </p>
              </Row>
            );
          })}
        </ul>

        {read && (
          <>
            <div className={cn(RULE, "flex items-center gap-1.5 bg-[#0e100e] px-1 py-1")}>
              <span className="shrink-0 text-[9px] font-extrabold uppercase tracking-wider text-[#8b938b]">
                Market — not a forecast
              </span>
              <span className="h-px min-w-0 flex-1 bg-[#232723]" aria-hidden />
              <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-[#646c64]">Weight</span>
            </div>
            <p className={cn(RULE, "flex items-baseline justify-between gap-2 px-1 py-1 text-[10.5px]")}>
              <span className="min-w-0 font-bold" style={{ color: read.coverage > 0 ? leanColor(read.lean) : COLOR.muted }}>
                {read.headline}
              </span>
              <span className="shrink-0 tabular-nums text-[#646c64]">{read.coverage}% have data</span>
            </p>
            <ul>
              {factors.map((f) => {
                const k = `s:${f.key}`;
                return (
                  <Row
                    key={k}
                    compact={compact}
                    open={openRows.has(k)}
                    onToggle={() => toggleRow(k)}
                    lead={<LeanGlyph lean={f.lean} />}
                    label={
                      <>
                        {f.label}
                        {f.estimated && (
                          <span className="ml-1 text-[9px] font-bold uppercase text-[#8b938b]">est.</span>
                        )}
                        <span className="sr-only">: {leanWord(f.lean)}</span>
                      </>
                    }
                    figure={<span className="text-[#8b938b]">{f.weight}%</span>}
                  >
                    <p className={cn(detailText, "leading-snug", f.lean == null ? "text-[#8b938b]" : "text-[#c9d1c9]")}>
                      {f.detail}
                    </p>
                    {/* The publisher's credit, right under the number it
                        credits (as MarketReadPanel prints it). */}
                    {f.source && <p className="text-[10px] font-semibold text-[#8b938b]">{f.source}</p>}
                    <p className="mt-0.5 text-[10px] tabular-nums text-[#8b938b]">
                      <span style={{ color: leanColor(f.lean) }}>{leanWord(f.lean)}</span> · weight {f.weight}%
                      {f.estimated ? " · estimated" : ""}
                    </p>
                  </Row>
                );
              })}
            </ul>
            <p className={cn(RULE, "px-1 pt-1 text-[10px] leading-snug text-[#646c64]")}>{READ_DEFINITION}</p>
          </>
        )}
      </section>

      {/* LIQUIDATION READOUT: two lines and a two-sided bar, all estimated. */}
      {liquidation && (
        <section className={cn(gap, RULE, "min-w-0 pt-1.5")}>
          <div className="flex items-center justify-between gap-2">
            <h3 className={MICRO}>Liquidation · estimated</h3>
            <DetailsButton open={liqOpen} onToggle={() => setLiqOpen((v) => !v)} controls={liqId} what="Liquidation estimate" />
          </div>
          {liqOpen ? null : map ? (
            <>
              <dl className="mt-1 text-[10.5px] tabular-nums">
                <div className="flex items-baseline justify-between gap-2 px-1 py-0.5">
                  <dt className="min-w-0 truncate text-[#8b938b]">Est. long liq. below</dt>
                  <dd className="shrink-0 font-bold" style={{ color: COLOR.rose }}>
                    {formatLiquidationUsd(map.longUsd)}
                  </dd>
                </div>
                <div className={cn(RULE, "flex items-baseline justify-between gap-2 px-1 py-0.5")}>
                  <dt className="min-w-0 truncate text-[#8b938b]">Est. short liq. above</dt>
                  <dd className="shrink-0 font-bold" style={{ color: COLOR.up }}>
                    {formatLiquidationUsd(map.shortUsd)}
                  </dd>
                </div>
              </dl>
              <div
                role="img"
                aria-label={`Estimated long liquidations below price ${formatLiquidationUsd(map.longUsd)}, estimated short liquidations above price ${formatLiquidationUsd(map.shortUsd)}`}
                className="mt-1 flex h-1 gap-px overflow-hidden rounded-full bg-[#1e221e]"
              >
                {total > 0 && (
                  <>
                    <span style={{ width: `${longShare}%`, backgroundColor: COLOR.rose }} />
                    <span style={{ width: `${100 - longShare}%`, backgroundColor: COLOR.up }} />
                  </>
                )}
              </div>
              <p className="mt-1 flex justify-between gap-2 text-[9px] font-bold uppercase tracking-wide text-[#646c64]">
                <span>Below</span>
                <span className="min-w-0 truncate">Est., within {map.windowPct}% of price</span>
                <span>Above</span>
              </p>
              {!compact && (
                <p className="mt-1 text-[10.5px] leading-snug text-[#c9d1c9]">{describeLiquidation(map).headline}</p>
              )}
            </>
          ) : (
            <p className="mt-1 px-1 text-[10.5px] text-[#8b938b]">
              {liquidation.state === "loading"
                ? "Building the liquidation estimate…"
                : "Liquidation estimate not available for this market."}
            </p>
          )}
          <div id={liqId} hidden={!liqOpen}>
            {liqOpen && (
              <LiquidationPanel
                map={liquidation.map}
                positioning={liquidation.positioning}
                state={liquidation.state}
                className="mt-1.5"
              />
            )}
          </div>
        </section>
      )}

      {/* CATALYST READOUT: the next major scheduled event, one line. */}
      {macro && (
        <section className={cn(gap, RULE, "min-w-0 pt-1.5")}>
          <div className="flex items-center justify-between gap-2">
            <h3 className={MICRO}>Scheduled catalysts</h3>
            <DetailsButton open={macroOpen} onToggle={() => setMacroOpen((v) => !v)} controls={macroId} what="Scheduled catalysts" />
          </div>
          {!macroOpen && (
            <p className="mt-1 flex items-baseline justify-between gap-2 px-1 text-[10.5px]">
              {!macro.feed ? (
                <span className="text-[#8b938b]">
                  {macro.state === "error" ? "Macro feed not connected. No events shown." : "Loading scheduled events."}
                </span>
              ) : now === null ? (
                <span className="text-[#8b938b]">Reading the calendar.</span>
              ) : nextMajor ? (
                <>
                  <span className="min-w-0 truncate text-[#c9d1c9]">
                    <span className="text-[#8b938b]">Next major: </span>
                    <span className="font-semibold">{nextMajor.title}</span>
                  </span>
                  <span
                    className="shrink-0 font-bold tabular-nums"
                    style={{ color: nextMajor.at - now <= 86_400_000 ? COLOR.warn : COLOR.soft }}
                  >
                    {countdown(nextMajor.at - now)}
                  </span>
                </>
              ) : (
                <span className="text-[#8b938b]">No Fed decision listed.</span>
              )}
            </p>
          )}
          <div id={macroId} hidden={!macroOpen}>
            {macroOpen && (
              <MacroPanel
                feed={macro.feed}
                state={macro.state}
                // The panel's own heading and closing line would repeat this
                // section's heading and the card footer, so both are hidden.
                className="mt-1 max-w-none rounded-none border-0 bg-transparent p-0 [&>header+p]:mt-0 [&>header]:hidden [&>p:last-child]:hidden"
              />
            )}
          </div>
        </section>
      )}

      {analysis === undefined && (
        <p className={cn(gap, RULE, "pt-1.5 text-[10.5px] text-[#646c64]")}>
          Market signals, liquidation estimate and catalysts are not connected on this surface.
        </p>
      )}

      <CardFooter />
    </div>
  );
}
