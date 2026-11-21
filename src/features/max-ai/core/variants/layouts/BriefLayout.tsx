"use client";
// 7 · Brief — the shortest card. Three headline tiles carry the whole picture
// (the ticket, the market read, the liquidation estimate); one sentence and
// reward-to-risk sit under them; everything detailed is folded into a
// four-row accordion below the chart. Tapping a tile opens its row.
//
// Presentation only: it draws the CheckResult and the AnalysisInput it is
// handed and computes nothing from market data.
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Minus } from "lucide-react";
import { cn } from "../../../host";
import { COLOR, WELL } from "../../../tokens";
import { MacroPanel } from "../../../macro/MacroPanel";
import { LiquidationPanel } from "../../LiquidationPanel";
import { MarketReadPanel } from "../../MarketReadPanel";
import type { Lean } from "../../marketRead";
import type { CardLayoutProps } from "../layoutTypes";
import { verdictLabel } from "../../riskCheck";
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

type SectionKey = "checks" | "read" | "liquidation" | "macro";

// The clock for "which Fed decision is next", read once per render with no
// timer. The server snapshot is null, so nothing time-dependent is rendered
// until the browser has mounted.
const MINUTE_MS = 60_000;
const subscribeNever = () => () => {};
const clockNow = () => Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS;
const clockOnServer = () => null;

const TILE_TITLE = "text-[10px] font-bold leading-tight text-[#8b938b]";
const TILE_NOTE = "text-[10px] font-semibold leading-tight text-[#8b938b]";
const TILE_WORD = "font-extrabold leading-tight text-white";

/** One headline tile. With `onOpen` its title is a real button stretched over
 *  the whole tile, so the tile is one tap target and anything interactive
 *  inside it (the confidence tip) can still sit above without nesting buttons. */
function Tile({
  title,
  compact,
  borderColor,
  label,
  controls,
  onOpen,
  children,
}: {
  title: string;
  compact: boolean;
  borderColor?: string;
  /** The tile's reading and the row it opens, for the button's name. The tile
   *  only ever opens its row (the row header is the toggle), so it carries no
   *  aria-expanded. */
  label: string;
  controls: string;
  onOpen?: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "relative flex min-w-0 flex-col rounded-lg border border-[#232723] bg-[#1e221e]",
        compact ? "gap-0.5 p-1.5" : "gap-1 p-1.5"
      )}
      style={borderColor ? { borderColor } : undefined}
    >
      {onOpen ? (
        <button
          type="button"
          aria-label={label}
          aria-controls={controls}
          onClick={onOpen}
          className={cn(
            TILE_TITLE,
            "text-left after:absolute after:inset-0 after:rounded-lg after:transition-colors after:duration-150 after:content-[''] hover:after:bg-white/[0.04] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-white"
          )}
        >
          {title}
        </button>
      ) : (
        <span className={TILE_TITLE}>{title}</span>
      )}
      {children}
    </div>
  );
}

const NoData = ({ word = "No data", compact }: { word?: string; compact: boolean }) => (
  <span className={cn("font-bold leading-tight text-[#8b938b]", compact ? "text-[11px]" : "text-[12px]")}>
    {word}
  </span>
);

const LEAN_WORD: Record<Lean, string> = { up: "Leans up", down: "Leans down", neutral: "Mixed" };
const leanColor = (l: Lean) => (l === "up" ? COLOR.up : l === "down" ? COLOR.rose : COLOR.muted);

/** One accordion row. The header repeats a one-phrase summary while closed. */
function Row({
  id,
  title,
  summary,
  open,
  onToggle,
  setRef,
  children,
}: {
  id: string;
  title: string;
  summary: ReactNode;
  open: boolean;
  onToggle: () => void;
  setRef: (el: HTMLElement | null) => void;
  children: ReactNode;
}) {
  return (
    <section ref={setRef} className="scroll-mt-2">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={onToggle}
          className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <span className="shrink-0 text-[11.5px] font-bold text-white">{title}</span>
          {/* Wraps under itself rather than truncating: at 280px the phrase
              has about 90px, and a cut-off summary says nothing. */}
          <span className="min-w-0 flex-1 break-words text-right text-[11px] font-semibold leading-tight tabular-nums text-[#c9d1c9]">
            {open ? null : summary}
          </span>
          <ChevronDown
            size={13}
            className={cn("shrink-0 text-[#8b938b] transition-transform duration-150", open && "rotate-180")}
          />
        </button>
      </h3>
      {/* The id stays mounted so aria-controls always resolves. */}
      <div id={id}>{open && <div className="animate-sigma-overlay-in px-2 pb-3">{children}</div>}</div>
    </section>
  );
}

export function BriefLayout({ result, compact, chart, analysis }: CardLayoutProps) {
  const uid = useId();
  const panelId = (k: SectionKey) => `${uid}-${k}`;
  const now = useSyncExternalStore(subscribeNever, clockNow, clockOnServer);

  // undefined = the reader has not chosen yet: the checks open on NO TRADE so
  // the failure is on screen, and everything stays folded on PASS.
  const [chosen, setChosen] = useState<SectionKey | null | undefined>(undefined);
  const open = chosen === undefined ? (result.verdict === "NO TRADE" ? "checks" : null) : chosen;
  const toggle = (k: SectionKey) => setChosen(open === k ? null : k);

  // A tile tap opens its row, then brings it into view once it has rendered.
  const rows = useRef<Partial<Record<SectionKey, HTMLElement | null>>>({});
  const [jump, setJump] = useState<{ key: SectionKey; n: number } | null>(null);
  useEffect(() => {
    if (jump) rows.current[jump.key]?.scrollIntoView({ block: "nearest" });
  }, [jump]);
  const openFromTile = (k: SectionKey) => {
    setChosen(k);
    setJump((j) => ({ key: k, n: (j?.n ?? 0) + 1 }));
  };

  const items = result.items;
  const failed = items.filter((i) => i.pass === false && !i.soft).length;
  const passed = items.filter((i) => i.pass === true).length;
  const warned = result.warnings.length;
  // A warning count is always amber, even beside a failure count in rose.
  const warnedNode =
    warned > 0 ? (
      <>
        {" · "}
        <span style={{ color: COLOR.warn }}>
          {warned} warning{warned === 1 ? "" : "s"}
        </span>
      </>
    ) : null;
  const checksSummary =
    result.checked === 0 ? (
      "None checked yet"
    ) : (
      <>
        {failed > 0 ? (
          <span style={{ color: COLOR.rose }}>{failed} failed</span>
        ) : (
          `${passed} of ${items.length} passed`
        )}
        {warnedNode}
      </>
    );

  const read = analysis && analysis.read.coverage > 0 ? analysis.read : null;
  const liquidation = analysis?.liquidation;
  const map = liquidation?.map ?? null;
  // Both pools empty is "nothing in range", not a balance between two pools
  // (the same case describeLiquidation words as "No estimated liquidations").
  const liqWord =
    map == null
      ? null
      : map.longUsd <= 0 && map.shortUsd <= 0
        ? null
        : map.heavier === "balanced"
          ? "Balanced"
          : `Heavier ${map.heavier === "long" ? "below" : "above"}`;
  const macro = analysis?.macro;
  const nextMajor =
    now === null ? undefined : macro?.feed?.events.find((e) => e.impact === "major" && e.at > now);

  const wordSize = compact ? "text-[11px]" : "text-[12px]";
  const LeanArrow = read ? (read.lean === "up" ? ArrowUp : read.lean === "down" ? ArrowDown : Minus) : Minus;

  return (
    <div>
      {/* 1 · The whole picture in three tiles. */}
      <div className={cn("grid grid-cols-3", compact ? "gap-1" : "gap-1.5")}>
        <Tile
          title="Your ticket"
          compact={compact}
          borderColor={`${verdictColor(result)}55`}
          label={`Your ticket: ${verdictLabel(result.verdict)}. Opens the seven checks.`}
          controls={panelId("checks")}
          onOpen={() => openFromTile("checks")}
        >
          <span
            className={cn("whitespace-nowrap font-extrabold uppercase leading-tight", compact ? "text-[10.5px]" : "text-[11px]")}
            style={{ color: verdictColor(result) }}
          >
            {verdictLabel(result.verdict)}
          </span>
          {/* Above the stretched tile button, so the tip stays its own target. */}
          <span className="relative z-10 flex self-start leading-none">
            <ConfidenceTip result={result} className="rounded" tipClassName="-left-2">
              <span
                className={cn(
                  "font-extrabold leading-none tabular-nums text-white underline decoration-[#646c64] decoration-dotted underline-offset-2",
                  compact ? "text-[13px]" : "text-[15px]"
                )}
              >
                {result.confidence}%
              </span>
            </ConfidenceTip>
          </span>
          <span className="block h-[3px] rounded-full bg-[#232723]" aria-hidden>
            <span
              className="block h-full rounded-full transition-[width] duration-300 ease-out"
              style={{ width: `${result.confidence}%`, background: verdictColor(result) }}
            />
          </span>
          {/* Runs 4px into the tile's right padding and tightens its tracking so
              "Checks passed," holds one line on a ~300px card (two lines, not
              three; at 280px it still takes three). */}
          <span className={cn(TILE_NOTE, "-mr-1 mt-auto tracking-tight")}>Checks passed, weighted</span>
        </Tile>

        <Tile
          title="Market read"
          compact={compact}
          label={`Market read: ${read ? `${LEAN_WORD[read.lean]}, not a forecast` : "no data"}. Opens the market read.`}
          controls={panelId("read")}
          onOpen={analysis ? () => openFromTile("read") : undefined}
        >
          {read ? (
            <>
              <span className={cn(TILE_WORD, wordSize)}>
                <LeanArrow
                  size={12}
                  strokeWidth={3}
                  aria-hidden
                  className="mr-0.5 inline-block align-[-1px]"
                  style={{ color: leanColor(read.lean) }}
                />
                {LEAN_WORD[read.lean]}
              </span>
              <span className={cn(TILE_NOTE, "mt-auto")}>Not a forecast</span>
            </>
          ) : (
            <NoData compact={compact} />
          )}
        </Tile>

        <Tile
          title="Liq. levels"
          compact={compact}
          label={`Liquidation levels: ${
            map
              ? `${liqWord ?? "none in range"}, estimated`
              : liquidation?.state === "loading"
                ? "loading"
                : "no data"
          }. Opens the liquidation levels.`}
          controls={panelId("liquidation")}
          onOpen={analysis ? () => openFromTile("liquidation") : undefined}
        >
          {map ? (
            <>
              {liqWord ? (
                <span className={cn(TILE_WORD, wordSize)}>{liqWord}</span>
              ) : (
                <NoData compact={compact} word="None in range" />
              )}
              <span className={cn(TILE_NOTE, "mt-auto")}>Estimated</span>
            </>
          ) : (
            <NoData compact={compact} word={liquidation?.state === "loading" ? "Loading" : "No data"} />
          )}
        </Tile>
      </div>

      {/* 2 · One sentence, and reward-to-risk. */}
      <p className={cn("font-semibold text-white", compact ? "mt-2 text-[11.5px]" : "mt-2.5 text-[12.5px]")}>
        {result.reason}
      </p>
      <RatioFigure result={result} className="mt-1 flex-wrap" />

      <SoftWarnings result={result} className={compact ? "mt-2" : "mt-2.5"} />

      {chart != null && <div className={compact ? "mt-2" : "mt-3"}>{chart}</div>}

      {/* 3 · Everything detailed, folded. One row open at a time. */}
      <div className={cn(WELL, "divide-y divide-[#232723]", compact ? "mt-2" : "mt-3")}>
        <Row
          id={panelId("checks")}
          title="Seven checks"
          summary={checksSummary}
          open={open === "checks"}
          onToggle={() => toggle("checks")}
          setRef={(el) => {
            rows.current.checks = el;
          }}
        >
          <ul className={compact ? "space-y-1.5" : "space-y-2"}>
            {items.map((i) => (
              <li key={i.key} className="flex items-start gap-2">
                <span className="mt-px">
                  <CheckIcon pass={i.pass} soft={i.soft} size={14} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="min-w-0 text-[11.5px] font-bold text-white">{i.label}</span>
                    <span
                      className="shrink-0 text-[10px] font-bold"
                      style={{ color: i.pass == null ? COLOR.muted : itemColor(i.pass, i.soft) }}
                    >
                      {statusWord(i)}
                    </span>
                  </span>
                  <span className={cn("block text-[#c9d1c9]", compact ? "text-[11px]" : "text-[11.5px]")}>
                    {i.detail}
                  </span>
                  {!compact && (
                    <span className="block text-[10px] tabular-nums text-[#8b938b]">
                      {i.pass ? i.weight : 0} of {i.weight} points
                      {i.soft ? " · warns, never blocks" : ""}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Row>

        {analysis && (
          <Row
            id={panelId("read")}
            title="Market read"
            summary={
              <>
                {analysis.read.headline}
                {read && <span className="block text-[10px] text-[#8b938b]">Not a forecast</span>}
              </>
            }
            open={open === "read"}
            onToggle={() => toggle("read")}
            setRef={(el) => {
              rows.current.read = el;
            }}
          >
            {/* The panel carries "Not a forecast" and the full definition. */}
            <MarketReadPanel read={analysis.read} hideLabel />
          </Row>
        )}

        {liquidation && (
          <Row
            id={panelId("liquidation")}
            title="Liquidation levels"
            summary={
              map == null
                ? liquidation.state === "loading"
                  ? "Loading…"
                  : "No estimate"
                : `Est. · ${liqWord ? liqWord.toLowerCase() : "none in range"}`
            }
            open={open === "liquidation"}
            onToggle={() => toggle("liquidation")}
            setRef={(el) => {
              rows.current.liquidation = el;
            }}
          >
            <LiquidationPanel map={liquidation.map} positioning={liquidation.positioning} state={liquidation.state} />
          </Row>
        )}

        {macro && (
          <Row
            id={panelId("macro")}
            title="Scheduled catalysts"
            summary={
              macro.state === "loading" && !macro.feed
                ? "Loading…"
                : !macro.feed
                  ? "Feed not connected"
                  : now === null
                    ? ""
                    : nextMajor
                      ? nextMajor.title
                      : "No Fed decision listed"
            }
            open={open === "macro"}
            onToggle={() => toggle("macro")}
            setRef={(el) => {
              rows.current.macro = el;
            }}
          >
            {/* The panel is a card of its own elsewhere; here the row is its frame. */}
            <MacroPanel
              feed={macro.feed}
              state={macro.state}
              className="max-w-none rounded-none border-0 bg-transparent p-0"
            />
          </Row>
        )}
      </div>

      <CardFooter />
    </div>
  );
}
