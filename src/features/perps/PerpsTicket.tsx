"use client";
// Perps order ticket, and the ONE place the pre-trade analysis is computed.
//   • usePerpsAnalysis() turns the ticket fields into the draft, runs the
//     seven-check result once and mounts the liquidation / volume hooks once
//     (the live price is mounted by the tab and handed in). The ticket's
//     confluence wheel and the Max AI area the column draws under the Signals
//     card (the checks line included) all read that same object, so they can
//     never disagree — and they work with that area closed, because the
//     hooks live here and not inside it.
//   • TWO SEPARATE FIGURES: the wheel is the CONFLUENCE score — the market
//     read measured against the ticket's side, from the entry (and the target
//     when there is one on the ticket's side of it). The market-read badge is
//     the market's OWN read and never takes the ticket's path. The risk
//     checks (stop loss, 2:1, size risk, …) are behind the checks line in
//     the Signals card only. The stop loss and the size reach the checks and
//     never the read.
//   • The card reads, top to bottom: the "Order ticket" heading, DIRECTLY
//     under it the top row (the check button that runs the score, the
//     confluence wheel, the market-read badge above the Max AI switch), then
//     Long / Short, Market / Limit (Market first and the default — founder,
//     2026-11-21), the fields, the leverage slider, the "rounds to" line (the
//     high-risk notice is a chip at its right), the Place Order row (Place Order + the quick-buy
//     bolt), the size chips and the result line — and the card ENDS there
//     (the advanced metrics live from the Signals card downward; the tab
//     draws them, see TicketStack in PerpsTab.tsx). Nothing goes between the
//     heading and the top row, or between the top row and Long / Short.
//   • THE FIELDS FOLLOW THE ORDER TYPE. Market: Size and Slippage, one row.
//     Limit: Limit price and Size, then Stop loss and Target. The stop and
//     the target are a LIMIT ticket's: on Market they are kept in state (so
//     toggling back restores them) but are not part of the draft — not
//     graded by the checks, not on the score's path, not drawn. They are
//     never sent as orders on either type: an order is a coin, a side, a
//     type, a size, a limit price or a slippage, and nothing else.
//   • IT IS COMPACT ON PURPOSE (founder, 2026-11-21): Place Order must be on
//     screen without scrolling the column with the order book above at its
//     default height. That is why the wheel is 72px, the gaps are 8px and the
//     high-risk notice is a chip inside the "rounds to" line's box and not a
//     row of its own. Do not add a row above Place Order.
//   • PerpsTicket computes and rounds an order and sends it through ONE
//     function, trade(). There is no review screen and no confirmation step
//     (founder, 2026-11-20): one click on Place Order sends. Whether it CAN
//     send depends on the second flag:
//       – execution off (the default): the button is disabled.
//       – execution on: Place Order posts to this app's testnet route, which
//         signs with the server-held agent key and sends to the TEST network.
// It must never report a success it did not get back from the venue, never
// call testnet.place anywhere but inside trade() (no form, no Enter key, no
// fill-from-outside), never send twice for one click, and never let the checks
// or the score's check button block, delay or send an order: they are a read
// on the user's own ticket, not a gate. No verdict is worded anywhere in the
// ticket.
// SIZE CHIPS: with instant buy OFF (the default) a chip only fills the size
// field and must never reach trade(). With instant buy ON (a stored quick-buy
// setting the user switched on in the bolt's modal) a chip sets the size AND
// calls the same trade() with that size, behind every guard Place Order has;
// such a chip carries a bolt and says "Send … now", so it never looks like
// one that only fills.
// NO CONTROL MAY MOVE OUT FROM UNDER THE POINTER THAT IS ACTING ON IT, or a
// second press lands on something the user never aimed at (and under the
// chips and Place Order, on something that sends). What keeps that true, and
// must stay:
//   – the top row is the same height in every state of the wheel (the loader
//     is drawn INSIDE the ring), of the check button (its pulse takes no
//     layout space) and of the Max AI switch, and it is the first thing in
//     the card: nothing above the switch or Long / Short ever changes
//     height, so pressing them cannot move them;
//   – Market / Limit changes the rows BELOW itself only;
//   – the leverage slider is one fixed height (its result text takes the
//     max tick's place);
//   – the "rounds to" line always holds two lines of space;
//   – nothing in the card sits below the chips but the result line;
//   – the high-risk notice is a chip INSIDE the "rounds to" line's fixed
//     box (its full text opens as an overlay that pushes nothing), so it can
//     follow the live check without changing any height: no row above Place
//     Order comes and goes, on either order type.
// With `maxAiSubscribed` false it must render NO Max AI output at all (no
// percentage, no badge, no check button, no checks) while the controls, Place
// Order, the chips and the result line work exactly as for a subscriber:
// perps trading stays free.
// User-facing copy here never names the venue; it does say "test network".
// Surfaces are the house ones, the same as the rest of the tab
// (columnTheme.ts).
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { TriangleAlert, Zap } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { PILL_OFF } from "@/features/max-ai/tokens";
import { fmtPrice } from "@/features/max-ai/format";
import type { Bar, Detection } from "@/features/max-ai/types";
import type { PreTradeChartInput } from "@/features/max-ai/core/PreTradeCheck";
import type { AnalysisInput } from "@/features/max-ai/core/AnalysisSections";
import {
  DEPTH_WINDOW_PCT,
  runPreTradeCheck,
  type CheckResult,
  type TradeDraft,
} from "@/features/max-ai/core/riskCheck";
import {
  BUILDER_FEE_TENTHS_BP,
  tenthsBpToPercent,
} from "./config";
import type { Book, PerpMarket } from "./hl/client";
import { AccountMenu } from "./AccountMenu";
import { LeverageSlider } from "./LeverageSlider";
import {
  DEFAULT_SLIPPAGE_PCT,
  MAX_SLIPPAGE_PCT,
  MIN_SLIPPAGE_PCT,
  SLIPPAGE_STEP_PCT,
  type Testnet,
} from "./useTestnet";
import { pathForTicket, readMarket, type MarketRead } from "@/features/max-ai/core/marketRead";
import { toMarketEvents } from "@/features/max-ai/macro/fomc";
import type { MacroState } from "@/features/max-ai/macro/useMacro";
import type { MacroFeed } from "@/features/max-ai/core/analysisTypes";
import { useLiquidationHeat } from "./useLiquidationHeat";
import { useLiquidationMap } from "./useLiquidationMap";
import { useVolumeRead } from "./useVolumeRead";
import type { LivePriceFeed } from "./useLivePrice";
import { roundPrice, roundSize } from "./hl/rounding";
import { useMaxAi } from "@/features/max-ai/core/MaxAiProvider";
import { SoftWarnings } from "@/features/max-ai/core/variants/parts";
import {
  COLUMN_INPUT,
  COLUMN_PILL_ON,
  COLUMN_PILL_TRACK,
  FOCUS_RING,
  SECTION_TITLE,
  usePersistedOpen,
} from "./SidebarSection";
import { MaxAiTopRow, SIGNALS_OPEN_KEY } from "./MaxAiAdvanced";
import { QUICK_BUY_MAX_USD, QuickBuyButton, useQuickBuy } from "./QuickBuy";

export interface TicketFields {
  side: "buy" | "sell";
  type: "limit" | "market";
  price: string;
  size: string;
  stop: string;
  target: string;
}

export const EMPTY_TICKET: TicketFields = {
  side: "buy",
  // Market is the default (founder, 2026-11-21). The tab replaces it with the
  // stored quick-buy order type for a fresh ticket.
  type: "market",
  price: "",
  size: "",
  stop: "",
  target: "",
};

const num = (s: string) => {
  const n = Number(s);
  return s.trim() !== "" && Number.isFinite(n) && n > 0 ? n : null;
};

/** Remembers the slippage a user set, across markets and visits. */
const SLIPPAGE_KEY = "sigma:perps:slippage:v1";

/** Any number as a slippage the server will accept: inside the range, on the
 *  0.05 step. Anything that is not a number is the default. */
const digitsAndPoint = (raw: string) => raw.replace(/[^0-9.]/g, "");

function clampSlippage(n: number): number {
  if (!Number.isFinite(n)) return DEFAULT_SLIPPAGE_PCT;
  const stepped = Math.round(n / SLIPPAGE_STEP_PCT) * SLIPPAGE_STEP_PCT;
  // Two decimals: the step is 0.05, and a float sum must not leak digits.
  return Number(Math.min(MAX_SLIPPAGE_PCT, Math.max(MIN_SLIPPAGE_PCT, stepped)).toFixed(2));
}

/** What the slippage field accepts as text. A comma is a decimal point (many
 *  keyboards type one), and a change that would hold anything but digits and
 *  one point is REFUSED, not filtered: stripping characters used to turn
 *  "0,5" into "05" and "1e9" into "19" — ten times the allowance the user
 *  meant, live on the next order. */
function slippageInput(raw: string, prev: string): string {
  const text = raw.replace(/,/g, ".");
  return /^\d*\.?\d*$/.test(text) ? text : prev;
}

/** The field's text as a number, or null while it is not a plain decimal:
 *  empty, a lone point, or a leading zero followed by digits ("05" is a
 *  half-typed "0.5", never five). */
function readSlippage(text: string): number | null {
  if (!/^(?:0|[1-9]\d*)?(?:\.\d*)?$/.test(text) || !/\d/.test(text)) return null;
  return Number(text);
}

function Field({
  label,
  value,
  onChange,
  onBlur,
  sanitize = digitsAndPoint,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  onBlur?: () => void;
  /** Turns what the input now holds into the text to keep (given the text it
   *  held before). */
  sanitize?: (raw: string, prev: string) => string;
  placeholder?: string;
}) {
  return (
    <label className="block min-w-0">
      <span className="mb-0.5 block truncate text-[10px] font-bold uppercase tracking-wide text-[#8b938b]">
        {label}
      </span>
      <input
        inputMode="decimal"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(sanitize(e.target.value, value))}
        onBlur={onBlur}
        className={COLUMN_INPUT}
      />
    </label>
  );
}

/** A level as the text a ticket field holds: plain decimals, never an
 *  exponent (the fields accept digits and one dot only). */
const levelText = (n: number) =>
  Number.isFinite(n) && n > 0 ? n.toFixed(8).replace(/\.?0+$/, "") : "";

/** THE SEAM FOR FILLING THE TICKET FROM OUTSIDE (e.g. an analysis-levels box).
 *  Returns a new TicketFields with the given levels written in; a level left
 *  out or null is not touched. Hand the result to the same `onTicket` the
 *  ticket uses. It changes neither the side, the type nor the size. Filling
 *  the fields SENDS NOTHING: there is no review step any more, and the only
 *  thing that sends an order is a click on the ticket's Place Order button,
 *  which sends whatever the fields hold at that moment. The price, the stop
 *  and the target are only used by a LIMIT ticket. */
export function withTicketLevels(
  ticket: TicketFields,
  levels: { price?: number | null; stop?: number | null; target?: number | null }
): TicketFields {
  return {
    ...ticket,
    ...(levels.price != null ? { price: levelText(levels.price) } : {}),
    ...(levels.stop != null ? { stop: levelText(levels.stop) } : {}),
    ...(levels.target != null ? { target: levelText(levels.target) } : {}),
  };
}

/** Everything derived from one ticket on one market. Computed once per render
 *  of the column and read by both the ticket and the pre-trade card. */
export interface PerpsAnalysis {
  /** The ticket fields as numbers. */
  draft: TradeDraft;
  /** The seven-check result. The single source of the verdict. */
  check: CheckResult;
  /** Ready to pass to <PreTradeCheck chart>. */
  chart: PreTradeChartInput;
  /** Ready to pass to <PreTradeCheck analysis>. `heat` is the whole return of
   *  useLiquidationHeat, so fields added to it flow through untouched. */
  analysis: AnalysisInput;
  /** True while an input of the market read is still arriving (the candles,
   *  the liquidation estimate or the macro feed). The confluence wheel shows
   *  its loader for this, when the ticket has an entry. */
  readPending: boolean;
  /** The read the confluence WHEEL scores. `analysis.read` is the market's
   *  own read (the badge, the Confluences section); this one measures the
   *  liquidation signal along the ticket's entry-to-target path when the
   *  ticket has a target on its own side of the entry, and is otherwise the
   *  very same object as `analysis.read`. */
  confluenceRead: MarketRead;
}

/** The checks that can only be answered with a stop loss (and a target). */
const STOP_CHECKS = new Set(["stop", "wrong", "ratio"]);
/** Biggest-reason order of the hard checks a Market ticket still runs (the
 *  order riskCheck.ts uses for them). */
const MARKET_SEVERITY = ["trend", "liquidity", "news"];

/** The check result as THIS ticket presents it. Two things riskCheck.ts
 *  cannot know about the ticket:
 *   • A MARKET ticket has no Stop loss or Target field, so the three checks
 *     that need them are NOT CHECKED there, never failed: a failure the user
 *     has no field to fix would make every default ticket read as mostly
 *     failed and tell them to set a stop the ticket does not offer. The
 *     counts, the biggest reason and the verdict are worked out again from
 *     the remaining items, the way runPreTradeCheck does it. (Size risk
 *     already reads "not checked" without a stop.)
 *   • The ticket's sides are Long and Short; the trend check words them as
 *     the venue does.
 *  It grades nothing itself. */
function asTicketSpeaks(result: CheckResult, draft: TradeDraft): CheckResult {
  const items = result.items.map((i) => {
    if (draft.type === "market" && STOP_CHECKS.has(i.key))
      return { ...i, pass: null, detail: "Not checked — a market ticket carries no stop loss or target." };
    if (i.key === "trend") return { ...i, detail: i.detail.replace(/^A (buy|sell) goes/, (_, w) => `A ${w === "buy" ? "long" : "short"} goes`) };
    return i;
  });
  if (draft.type !== "market") return { ...result, items };
  const failed = items
    .filter((i) => i.pass === false && !i.soft)
    .sort((a, b) => MARKET_SEVERITY.indexOf(a.key) - MARKET_SEVERITY.indexOf(b.key));
  const warnings = items.filter((i) => i.pass === false && i.soft);
  const checked = items.filter((i) => i.pass != null).length;
  return {
    ...result,
    items,
    warnings,
    checked,
    verdict: failed.length ? "NO TRADE" : "PASS",
    reason:
      failed[0]?.detail ??
      (warnings.length
        ? "No check failed. One high-risk warning."
        : checked === items.length
          ? "All seven checks passed."
          : `All ${checked} checks that could be run passed.`),
    confidence: items.reduce((sum, i) => sum + (i.pass ? i.weight : 0), 0),
  };
}

/** Owns the draft and all derived analysis for the ticket. Call it ONCE per
 *  market (the caller is keyed by market, so a switch remounts it): calling it
 *  twice would run the liquidation hooks twice and could grade two different
 *  drafts. The live price is NOT mounted here: the tab mounts useLivePrice
 *  once per market (its main chart needs the same value) and passes it in. */
export function usePerpsAnalysis({
  market,
  bars,
  detections,
  patternsChecked,
  macro,
  book,
  ticket,
  equity,
  live,
  barsLoading = false,
}: {
  market: PerpMarket;
  /** Live candles from the tab's own feed; the card's chart draws these. */
  bars: Bar[];
  detections: Detection[];
  /** False when there were too few closed candles to look for patterns. */
  patternsChecked: boolean;
  /** The tab's macro feed (the Fed calendar), shared across market switches. */
  macro: { feed: MacroFeed | null; state: MacroState };
  /** Live order book, for the liquidity and spread check. */
  book: Book | null;
  /** The ticket fields: the single source of the draft. */
  ticket: TicketFields;
  /** The test wallet's account value, for the size-risk check. Null when
   *  there is no account: the check then reads "not checked". */
  equity: number | null;
  /** The tab's single useLivePrice(market.coin) result. */
  live: LivePriceFeed;
  /** True while the tab's candles for this market are still loading. */
  barsLoading?: boolean;
}): PerpsAnalysis {
  // The stop and the target belong to a LIMIT ticket. On Market their fields
  // are not on screen, so the numbers left in state must not be graded by the
  // checks, bend the score's path or be drawn on the analysis chart as if
  // they were in force. (Neither is ever sent as an order, on either type.)
  const limit = ticket.type === "limit";
  const draft: TradeDraft = useMemo(
    () => ({
      side: ticket.side,
      type: ticket.type,
      price: num(ticket.price),
      size: num(ticket.size),
      stop: limit ? num(ticket.stop) : null,
      target: limit ? num(ticket.target) : null,
    }),
    [ticket, limit]
  );
  // Liquidity reads the live order book, on the side this order takes.
  const bookSnap = useMemo(() => {
    const bid = book?.bids[0]?.px;
    const ask = book?.asks[0]?.px;
    if (!book || !bid || !ask) return null;
    // The side this order takes: a buy lifts asks, a sell hits bids.
    const takes = ticket.side === "buy" ? book.asks : book.bids;
    const touch = ticket.side === "buy" ? ask : bid;
    const depthUsd = takes
      .filter((l) => (Math.abs(l.px - touch) / touch) * 100 <= DEPTH_WINDOW_PCT)
      .reduce((sum, l) => sum + l.px * l.sz, 0);
    return { bid, ask, depthUsd };
  }, [book, ticket.side]);
  // Scheduled macro events come from the Fed's own calendar (server route).
  // Until the feed has loaded the news check reads "not checked".
  const events = useMemo(
    () => (macro.feed ? toMarketEvents(macro.feed.events, Date.now()) : null),
    [macro.feed]
  );
  const check = useMemo(
    () => asTicketSpeaks(runPreTradeCheck(draft, { bars, events, equity, book: bookSnap }), draft),
    [draft, bars, events, equity, bookSnap]
  );
  // The market side of the card: the tick-by-tick price (from the tab), the
  // ESTIMATED liquidation map and the weighted read. None of it changes the
  // verdict.
  const liquidation = useLiquidationMap(market);
  // The same estimate over time, with its own range, and the market's volume
  // against its own average. Neither feeds the verdict or the market read.
  // outsideHeat: the liquidation card may show an outside source's map; every
  // reader of a dollar figure uses heat.estimate instead.
  const heat = useLiquidationHeat(market, { outsideHeat: true });
  const volume = useVolumeRead(market);
  // TWO READS, on purpose.
  // `read` is the MARKET's own read: no path, nothing from the ticket. The
  // BULLISH / BEARISH badge, the Confluences summary and the signal list show
  // this one, so a target the user types can never change what "the market
  // leans" says.
  const fearGreed = macro.feed?.fearGreed ?? null;
  const predictions = macro.feed?.predictions ?? null;
  const read = useMemo(
    () =>
      readMarket({
        bars,
        liquidation: liquidation.map,
        detections: patternsChecked ? detections : null,
        // The macro feed's sentiment index, when the feed carries one. Null
        // (feed not loaded, or no index in it) is "no data" to the read.
        fearGreed,
        // The prediction-market signal, from the same macro feed.
        predictions,
      }),
    [bars, liquidation.map, detections, patternsChecked, fearGreed, predictions]
  );
  // `confluenceRead` is the read the WHEEL scores: the same signals, with the
  // liquidation signal measured along the ticket's path once there is a
  // target ON THE TICKET'S SIDE of the entry (pathForTicket; a wrong-side or
  // half-typed target is no path). Without one it IS `read` — same object.
  // The entry is the one the ticket itself uses: the market's mark for a
  // market ticket, NOT the tick-by-tick mid, which would re-run the read ten
  // times a second and let a cluster beside the entry flicker the score.
  // The stop loss is deliberately not handed over: it is risk management.
  const pathEntry = draft.type === "market" ? market.markPx : draft.price;
  const path = useMemo(() => pathForTicket(draft.side, pathEntry, draft.target), [draft.side, pathEntry, draft.target]);
  const confluenceRead = useMemo(
    () =>
      path
        ? readMarket({
            bars,
            liquidation: liquidation.map,
            detections: patternsChecked ? detections : null,
            fearGreed,
            predictions,
            path,
          })
        : read,
    [read, path, bars, liquidation.map, detections, patternsChecked, fearGreed, predictions]
  );
  return {
    confluenceRead,
    readPending: barsLoading || liquidation.state === "loading" || macro.state === "loading",
    draft,
    check,
    chart: {
      bars,
      detections,
      liquidation: liquidation.map,
      liquidationState: liquidation.state,
      livePrice: live.price.mid ?? live.price.mark,
      // `live` says these are real venue candles, not demo. `stale` says the
      // tick socket is down, so the price shown may be old.
      live: true,
      stale: !live.connected,
      symbol: `${market.coin}-PERP`,
    },
    analysis: { read, liquidation, macro, heat, volume },
  };
}

/** The high-risk notice as a CHIP at the right of the "rounds to" line, inside
 *  that line's fixed two-line box: it takes no height of its own, so it can
 *  come and go with the live check and nothing under it — Place Order, the
 *  chips — ever moves. (It was a 92px box, then a 36px line of its own; with
 *  the account lines above the order book either one pushed Place Order off
 *  a 900px-tall screen on a Limit ticket.) The whole notice opens ABOVE the
 *  row as an overlay — on hover, on keyboard focus and on a press (pinned),
 *  because a hover-only text cannot be reached on a phone or by keyboard. It
 *  is inside the ticket card (not a portal): it only ever covers the slider
 *  and the fields above the row, never Place Order or a chip, and a press on
 *  it is swallowed. It draws the warnings it is given and words nothing
 *  itself: the chip's word is the warning's own first words.
 *  The caller's row must be `relative`: the panel spans it. */
function NoticeChip({ result }: { result: CheckResult }) {
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [pinned, setPinned] = useState(false);
  const open = hover || focus || pinned;
  // A press anywhere else un-pins it (a browser that does not focus a button
  // on click sends no blur to do that).
  useEffect(() => {
    if (!pinned) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current?.contains(e.target as Node | null)) return;
      setPinned(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [pinned]);
  const count = result.warnings.length;
  const first = result.warnings[0];
  if (!first) return null;
  // "High risk: a stop-out costs …" → "High risk". A warning worded without
  // that lead gets the triangle and the count alone.
  const colon = first.detail.indexOf(":");
  const lead = colon > 0 && colon <= 14 ? first.detail.slice(0, colon) : null;
  return (
    // `contents`: no box of its own, so the chip is the row's flex item and
    // the panel is placed against the row — while the pointer handlers still
    // cover both, so moving from the chip onto the panel keeps it open.
    <div
      ref={rootRef}
      className="contents"
      // Mouse only: a touch also fires an enter, and opening there would make
      // the click that follows close it again.
      onPointerEnter={(e) => {
        if (e.pointerType === "mouse") setHover(true);
      }}
      onPointerLeave={() => setHover(false)}
    >
      <button
        type="button"
        data-notice-line
        aria-label={`High-risk notice, ${count} ${count === 1 ? "warning" : "warnings"}: ${first.detail}`}
        aria-expanded={open}
        aria-describedby={open ? panelId : undefined}
        // Keyboard focus only; a click is handled by onClick.
        onFocus={(e) => {
          if (e.currentTarget.matches(":focus-visible")) setFocus(true);
        }}
        onBlur={() => {
          setFocus(false);
          setPinned(false);
        }}
        onClick={() => setPinned((p) => !p)}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          setFocus(false);
          setPinned(false);
          setHover(false);
        }}
        className={cn(
          "flex h-8 shrink-0 animate-sigma-overlay-in items-center gap-1 rounded-lg border border-[#eab308]/30 bg-[#eab308]/[0.08] px-2 text-[11px] font-semibold text-[#eab308]",
          FOCUS_RING
        )}
      >
        <TriangleAlert size={13} aria-hidden className="shrink-0" />
        {lead && <span className="whitespace-nowrap">{lead}</span>}
        {(count > 1 || !lead) && <span className="tabular-nums">{lead ? `+${count - 1}` : count}</span>}
      </button>
      {open && (
        // The padding, not a margin, is the gap to the row: a margin would
        // be outside this box and the pointer crossing it would close it.
        <div
          id={panelId}
          role="tooltip"
          data-notice-panel
          // Keeps focus on the chip while the panel is pressed or scrolled.
          onMouseDown={(e) => e.preventDefault()}
          className="absolute inset-x-0 bottom-full z-20 animate-sigma-overlay-in pb-1"
        >
          <div className="max-h-[220px] overflow-y-auto overscroll-contain rounded-lg bg-[#151815] shadow-[0_10px_24px_-10px_rgba(0,0,0,0.7)] [scrollbar-width:thin]">
            <SoftWarnings result={result} />
          </div>
        </div>
      )}
    </div>
  );
}

/** Server and venue messages can name the venue; user-facing copy must not.
 *  The words are otherwise left exactly as they came back. */
const withoutVenueName = (text: string) =>
  text.replace(/\bHyperliquid\s+testnet\b/gi, "the test network").replace(/\bHyperliquid\b/gi, "the venue");

/** How long Place Order stays locked AFTER the reply to a send has landed. With no
 *  review step, nothing else stands between a late second click and a second
 *  identical order: the second half of a double click can arrive after a fast
 *  reply (an OS double click may be ~500 ms apart). Longer than that, short
 *  enough that a deliberate second order is not held up. */
const REARM_MS = 800;
export function PerpsTicket({
  market,
  ticket,
  onTicket,
  testnet,
  analysis,
  maxAiSubscribed = true,
  className,
}: {
  testnet: Testnet;
  market: PerpMarket;
  ticket: TicketFields;
  onTicket: (t: TicketFields) => void;
  /** From usePerpsAnalysis, called once by the column. The ticket reads the
   *  draft and the check result from it and computes neither itself. */
  analysis: PerpsAnalysis;
  /** The subscription gate, decided by the tab (PerpsTab) and only passed
   *  through here. False: no Max AI output is rendered anywhere in the ticket.
   *  It never changes what Place Order, the fields or the chips do. */
  maxAiSubscribed?: boolean;
  className?: string;
}) {
  // The Max AI area's open/closed choice. The area itself is drawn by the tab
  // (under the Signals card), which reads the same stored key; the ticket only
  // WRITES it, so that turning Max AI on opens the area.
  const [, setAdvancedOpen] = usePersistedOpen(SIGNALS_OPEN_KEY, false);
  const { enabled: maxAiOn } = useMaxAi();
  // Max AI output exists only for a subscriber with the switch on.
  const maxAiLive = maxAiSubscribed && maxAiOn;
  const quickBuy = useQuickBuy().settings;
  const [sending, setSending] = useState(false);
  // One click, one order. State updates too late to stop a double click (both
  // clicks can run before the re-render that disables the button), so the
  // lock is a ref set synchronously at the top of the handler.
  const sendLock = useRef(false);
  // The lock outlives the request by REARM_MS (see there). `cooling` is the
  // same fact as state, so the button is drawn disabled for that time.
  const [cooling, setCooling] = useState(false);
  const rearmTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (rearmTimer.current) clearTimeout(rearmTimer.current);
    },
    []
  );
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const exec = testnet.state;
  const canSend = exec.enabled && !exec.halted;
  const set = (patch: Partial<TicketFields>) => onTicket({ ...ticket, ...patch });
  const { draft, check } = analysis;
  // SLIPPAGE, for a market order: the text in the field, and the number sent.
  // The first paint is the default on the server and the client alike; the
  // remembered value arrives in an effect (storage is never read in render).
  const [slippageText, setSlippageText] = useState(String(DEFAULT_SLIPPAGE_PCT));
  // The last value the field was LEFT on (or the stored one, or the default).
  const [settledSlippage, setSettledSlippage] = useState(DEFAULT_SLIPPAGE_PCT);
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(SLIPPAGE_KEY);
      if (raw === null) return;
      const n = Number(raw);
      if (raw.trim() === "" || !Number.isFinite(n)) return;
      const stored = clampSlippage(n);
      setSettledSlippage(stored);
      setSlippageText(String(stored));
    } catch {
      // Storage blocked: the default stands for this visit.
    }
  }, []);
  // What goes out with a market order. The text in the field counts only
  // while it is a plain decimal INSIDE the allowed range; anything else
  // (half-typed, empty, out of range) sends the last settled value. A
  // half-typed value is never clamped into an order: clamping is what once
  // made a mistyped field send the 5% maximum before the field was left.
  const typedSlippage = readSlippage(slippageText);
  const slippagePct =
    typedSlippage != null && typedSlippage >= MIN_SLIPPAGE_PCT && typedSlippage <= MAX_SLIPPAGE_PCT
      ? clampSlippage(typedSlippage)
      : settledSlippage;
  // Leaving the field: a plain decimal is brought into the range and onto the
  // step; anything that is not one puts the last settled value back.
  const settleSlippage = () => {
    const next = typedSlippage != null ? clampSlippage(typedSlippage) : settledSlippage;
    setSettledSlippage(next);
    setSlippageText(String(next));
    try {
      window.localStorage.setItem(SLIPPAGE_KEY, String(next));
    } catch {
      // Still applies for this visit.
    }
  };

  // What Hyperliquid would actually accept: 5 significant figures and at most
  // (6 − szDecimals) decimals on the price, szDecimals on the size.
  const entry = draft.type === "market" ? market.markPx : draft.price;
  const px = entry != null ? roundPrice(entry, market.szDecimals) : null;
  const contracts =
    draft.size != null && entry != null ? roundSize(draft.size / entry, market.szDecimals) : null;
  const ready = draft.size != null && px != null && contracts != null && contracts > 0;
  const buy = ticket.side === "buy";
  // AN ENTRY is what the confluence score is measured from: a side (always
  // set) plus a market order or a limit price. Without one the wheel is the
  // empty ring and the check button that runs the score is disabled.
  const hasEntry = entry != null && entry > 0;
  const sendable = ready && canSend && !sending && !cooling;
  // Whether a size chip SENDS. Instant buy alone is not enough: with trading
  // halted or not enabled, or a limit ticket that has no valid price yet, a
  // chip can only fill the size — and then it must not be named or drawn as
  // a sender. (px is the mark for a market ticket, the typed price for a
  // limit one.) trade() re-checks all of this itself.
  const chipSends = quickBuy.instant && canSend && px != null;
  // While a chip-sent order is in flight or cooling down, a chip press would
  // be dropped by trade()'s lock, and filling the size then would show a size
  // that is not the one sent. The chips are held (aria-disabled, so a
  // keyboard user's focus is not thrown away) for that time.
  const chipsHeld = chipSends && (sending || cooling);

  // The high-risk notice follows the live check. It can: it is a chip inside
  // the "rounds to" line's fixed box, so it changes no height anywhere.
  const hasNotice = maxAiLive && check.warnings.length > 0;

  // THE ONLY CALLER OF testnet.place. It is run from the Place Order button's
  // onClick and — only while instant buy is on — from a size chip's onClick,
  // which passes the chip's size as `sizeOverride` because the ticket's own
  // size field has not re-rendered yet. It re-checks every guard itself rather
  // than trusting a button's disabled attribute, and an override must also be
  // a positive size within the per-order cap and round to a real order on
  // this ticket (so a limit ticket with no valid price sends nothing).
  const trade = async (sizeOverride?: number) => {
    if (sendLock.current) return;
    if (!canSend) return;
    let sizeUsd: number;
    if (sizeOverride === undefined) {
      if (!ready || draft.size == null) return;
      sizeUsd = draft.size;
    } else {
      if (!Number.isFinite(sizeOverride) || sizeOverride <= 0 || sizeOverride > QUICK_BUY_MAX_USD) return;
      if (px == null || entry == null) return;
      const rounded = roundSize(sizeOverride / entry, market.szDecimals);
      if (!(rounded > 0)) return;
      sizeUsd = sizeOverride;
    }
    sendLock.current = true;
    setSending(true);
    try {
      const r = await testnet.place({
        coin: market.coin,
        side: ticket.side,
        type: ticket.type,
        price: ticket.type === "limit" ? px : null,
        sizeUsd,
        // A market order carries the ticket's slippage (a chip's order too:
        // it comes through here). JSON drops it for a limit order.
        slippagePct: ticket.type === "market" ? slippagePct : undefined,
      });
      const o = r.order as
        | { status: string; size: string; price: string; avgPx?: string }
        | undefined;
      setResult(
        r.ok && o
          ? {
              ok: true,
              text:
                o.status === "filled"
                  ? `Filled ${o.size} ${market.coin} at ${fmtPrice(Number(o.avgPx))} on testnet.`
                  : `Resting on testnet: ${o.size} ${market.coin} at ${fmtPrice(Number(o.price))}.`,
            }
          : { ok: false, text: `Order not placed — ${withoutVenueName(r.error ?? "no reason given")}` }
      );
    } catch {
      // The request itself failed, so there is no answer either way. Saying
      // "not placed" here would be a guess.
      setResult({
        ok: false,
        text: "No reply from Sigma, so it is not known whether the order was placed. The menu in this card's title row lists open orders and fills.",
      });
    } finally {
      // The reply is in, so the label and the result line say so now — but
      // the lock itself is only released after the cool-down.
      setSending(false);
      setCooling(true);
      rearmTimer.current = setTimeout(() => {
        rearmTimer.current = null;
        sendLock.current = false;
        setCooling(false);
      }, REARM_MS);
    }
  };

  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-2">
        <h2 className={SECTION_TITLE}>Order ticket</h2>
        <span className="ml-auto truncate text-[11px] font-semibold tabular-nums text-[#8b938b]">
          Up to {market.maxLeverage}× · {market.coin}-PERP
        </span>
        {/* The only door to Cancel, "Cancel all and halt" and Resume now that
            the balance button is gone from the tab's top strip. It opens a
            menu and can do nothing else; it renders nothing when execution is
            not flagged. The negative margin keeps this row the height it had,
            so nothing below it in the card moves. */}
        <AccountMenu testnet={testnet} className="-my-1" />
      </div>

      {/* The top row, directly under the heading and above Long / Short
          (founder, 2026-11-21). Its height is the same in every state of the
          wheel (the loader is drawn inside the ring), of the check button and
          of the switch, and nothing above it changes, so neither the switch
          nor Long / Short under it ever moves. */}
      <MaxAiTopRow
        className="mt-2"
        hasEntry={hasEntry}
        // A usable size is what lets the check button run the score, and
        // clearing it forgets the score. It is not an input of the score.
        hasSize={draft.size != null}
        side={ticket.side}
        // What the score is computed FROM, as the user typed it: once the
        // score has been run, a change here is what starts the wheel's
        // "computing" loader again. The stop and the size are not in it —
        // they are not inputs to the score. A market ticket's entry is the
        // mark and it has no target, so its (hidden) limit price and target
        // are left out.
        scoreKey={`${ticket.side}|${ticket.type}|${ticket.type === "limit" ? `${ticket.price}|${ticket.target}` : "|"}`}
        read={analysis.analysis.read}
        confluenceRead={analysis.confluenceRead}
        pending={analysis.readPending}
        subscribed={maxAiSubscribed}
        // Turning Max AI on opens the Max AI area. Turning it off needs no
        // write: the area is closed while Max AI is off.
        onEnabledChange={(on) => {
          if (on) setAdvancedOpen(true);
        }}
      />

      {/* The side. The stored values stay "buy" / "sell" (the venue's words,
          and what the server takes); the ticket calls them Long and Short. */}
      <div className="mt-2 grid grid-cols-2 gap-2">
        {(["buy", "sell"] as const).map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={ticket.side === s}
            onClick={() => set({ side: s })}
            className={cn(
              // 40px tall under the tab's `lg`, where it is a touch target.
              "h-8 rounded-xl text-[13px] font-extrabold uppercase tracking-wide transition max-lg:h-10",
              FOCUS_RING,
              ticket.side === s
                ? s === "buy"
                  ? "bg-[#4ade80] text-[#052e16]"
                  : "bg-[#fb7185] text-[#450a12]"
                : "border border-[#232723] bg-[#1e221e] text-[#8b938b] hover:border-white/20 hover:text-white"
            )}
          >
            {s === "buy" ? "Long" : "Short"}
          </button>
        ))}
      </div>
      {/* Market first: it is the default. */}
      <div className={cn(COLUMN_PILL_TRACK, "mt-2 flex w-full")}>
        {(["market", "limit"] as const).map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={ticket.type === t}
            onClick={() => set({ type: t })}
            className={cn(
              "h-7 flex-1 rounded-lg text-[12px] font-bold capitalize transition-colors duration-150",
              FOCUS_RING,
              ticket.type === t ? COLUMN_PILL_ON : PILL_OFF
            )}
          >
            {t}
          </button>
        ))}
      </div>
      {/* Plain inputs, deliberately NOT inside a form: pressing Enter in a
          field must never send an order.
          MARKET: Size and Slippage, nothing else. LIMIT: Limit price and
          Size, then Stop loss and Target. Every value lives in the ticket's
          state, not in the inputs, so the size carries over and the price,
          the stop and the target come back when Limit is chosen again. */}
      <div className="mt-2 grid grid-cols-2 gap-2">
        {/* KEYED BY WHAT THEY HOLD: without the keys React reuses the first
            input for Size on Market and for Limit price on Limit, and a caret
            left in it when the type is changed from outside (the analysis
            levels' "use") would be typing a size into a price. */}
        {ticket.type === "limit" && (
          <Field key="price" label="Limit price" value={ticket.price} onChange={(v) => set({ price: v })} placeholder="0.00" />
        )}
        <Field key="size" label="Size (USD)" value={ticket.size} onChange={(v) => set({ size: v })} placeholder="0" />
        {ticket.type === "market" && (
          // Brought into the range the server accepts, and remembered, when
          // the field is left; until then only a clean in-range value is
          // used (see slippagePct).
          <Field
            key="slippage"
            label="Slippage (%)"
            value={slippageText}
            onChange={setSlippageText}
            onBlur={settleSlippage}
            sanitize={slippageInput}
            placeholder={String(DEFAULT_SLIPPAGE_PCT)}
          />
        )}
        {ticket.type === "limit" && (
          <Field key="stop" label="Stop loss" value={ticket.stop} onChange={(v) => set({ stop: v })} placeholder="Optional" />
        )}
        {ticket.type === "limit" && (
          <Field key="target" label="Target" value={ticket.target} onChange={(v) => set({ target: v })} placeholder="Optional" />
        )}
      </div>
      {/* Leverage, directly above the "rounds to" line and Place Order on
          both order types — on Limit that is between the stop-loss row and
          Place Order (founder, 2026-11-21). It sets the account's leverage
          for this market by itself, after the user lets go of it; trade()
          neither reads nor waits for it. Its height is fixed in every state,
          so Place Order below never moves. */}
      <LeverageSlider className="mt-2" coin={market.coin} maxLeverage={market.maxLeverage} testnet={testnet} />
      {/* With no review screen, this line is where the rounded order, the
          slippage allowance and the fee are shown before the click. Two
          lines, fixed, held even when it has nothing to say: the chips sit
          under Place Order, and a line appearing or wrapping here on a chip
          press would slide Place Order down under the pointer. The height is
          exact, not a minimum, so a third wrapped line at a very narrow
          column is clipped instead of pushing Place Order down. */}
      <div className="relative mt-1 flex h-8 items-start gap-2">
        <p className="h-8 min-w-0 flex-1 overflow-hidden text-[11px] leading-4 tabular-nums text-[#8b938b]">
          {ready ? (
            <>
              Rounds to {contracts} {market.coin} at{" "}
              {ticket.type === "market" ? `market, max slippage ${slippagePct}%` : fmtPrice(px)} · Sigma fee{" "}
              {tenthsBpToPercent(BUILDER_FEE_TENTHS_BP)}
            </>
          ) : (
            // Empty on purpose: the space is held so Place Order does not move,
            // and no helper sentence is shown around the button (founder,
            // 2026-11-21).
            null
          )}
        </p>
        {/* The high-risk notice, INSIDE this fixed box (see NoticeChip): its
            full text opens over the card above and pushes nothing, so no row
            is added above Place Order whatever the checks find. A
            non-subscriber, and Max AI off, get none. */}
        {hasNotice && <NoticeChip result={check} />}
      </div>

      {/* Place Order, and beside it the quick-buy bolt, the same height. The
          bolt only opens the quick-buy settings; it is a sibling of the
          button, never inside it, and it can never send. Nothing about the
          checks or the score disables or delays Place Order.
          The wrapper around this row and the chips only groups the two
          things that can send; it has no handlers. */}
      <div className="mt-1.5" data-senders>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={!sendable}
          // Only a single, deliberate click sends. `detail` counts clicks in
          // a burst: 2+ is the tail of a double or triple click and is dropped
          // (a keyboard press reports 0 and goes through).
          onClick={(e) => {
            if (e.detail > 1) return;
            void trade();
          }}
          // Holding Enter down auto-repeats, and each repeat would be a fresh
          // click the moment the button re-arms. One key press, one order.
          onKeyDown={(e) => {
            if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
          }}
          aria-label={
            canSend && !sending ? `Place Order: ${buy ? "long" : "short"} ${market.coin}` : undefined
          }
          className={cn(
            "h-10 min-w-0 flex-1 rounded-xl px-2 text-[14px] font-bold transition",
            FOCUS_RING,
            !sendable
              ? "bg-[#232723] text-[#8b938b]"
              : buy
                ? "bg-[#4ade80] text-[#052e16] hover:bg-[#86efac]"
                : "bg-[#fb7185] text-[#450a12] hover:bg-[#fda4af]"
          )}
        >
          {/* The same label in every state (founder, 2026-11-21). Why it is
              greyed out is carried by the menu in this card's title row,
              never by a caption. */}
          Place Order
        </button>
        {/* The bolt is drawn at Place Order's height. */}
        <QuickBuyButton className="h-10 w-10" />
      </div>

      {/* Quick sizes, under Place Order, from the quick-buy presets. Kept 8px
          clear of Place Order and drawn as a faint green fill, clearly
          lighter than the solid Place Order button, so the two are distinct
          targets.
          INSTANT BUY OFF (the default): a chip ONLY fills the size field — the
          same setter the input uses — and trade() is not called.
          INSTANT BUY ON: the chip fills the size and calls the SAME trade()
          as the Place Order button, with the chip's size. Every guard in trade()
          applies (the synchronous lock, the cool-down, canSend), a burst or a
          held key sends once, and nothing is sent unless the ticket would be
          sendable with that size. The chip then carries a bolt and its name
          says it sends, so it never looks like one that only fills. */}
      <div className="mt-2 flex gap-1.5" role="group" aria-label={chipSends ? "Quick sizes. Instant buy is on." : "Quick sizes"}>
        {quickBuy.presets.map((p, i) => {
          const text = String(p);
          const picked = ticket.size === text;
          return (
            <button
              key={i}
              type="button"
              data-size-chip={chipSends ? "instant" : "fill"}
              aria-disabled={chipsHeld || undefined}
              onClick={(e) => {
                if (chipsHeld) return;
                set({ size: text });
                if (!chipSends) return;
                // The tail of a double or triple click is dropped, as on
                // Place Order (a keyboard press reports 0 and goes through).
                if (e.detail > 1) return;
                void trade(p);
              }}
              // One key press, one order: a held key must not repeat it.
              onKeyDown={(e) => {
                if (chipSends && e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
              }}
              aria-label={
                chipSends ? `Send a ${text} dollar ${buy ? "long" : "short"} now` : `Set size to $${text}`
              }
              aria-pressed={picked}
              className={cn(
                // 40px tall under the tab's `lg`, where they are touch targets.
                "flex h-7 min-w-0 flex-1 items-center justify-center gap-0.5 rounded-lg bg-green-500/[0.16] px-1 text-[12px] font-bold tabular-nums text-green-300 transition-colors duration-150 hover:bg-green-500/[0.24] max-lg:h-10",
                FOCUS_RING,
                // The picked chip is outlined as well as tinted.
                picked && "bg-green-500/[0.28] shadow-[inset_0_0_0_1px_rgba(134,239,172,0.7)]",
                chipsHeld && "cursor-default opacity-50 hover:bg-green-500/[0.16]"
              )}
            >
              {chipSends && <Zap size={10} aria-hidden className="shrink-0 fill-current" />}
              <span className="truncate">${text}</span>
            </button>
          );
        })}
      </div>
      </div>
      {result && (
        <p
          role="status"
          className={cn("mt-2 text-[12px] font-semibold", result.ok ? "text-white" : "text-[#fb7185]")}
        >
          {result.text}
        </p>
      )}
      {/* NO CAPTION HERE. Nothing is written under the Place Order button or the
          chips: no "sends to", no "no confirmation" line, no helper text. The
          menu in this card's title row already says whether execution is on.
          Do not re-add one when editing this component. */}
    </div>
  );
}
