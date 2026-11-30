"use client";
// Perps order ticket, and the ONE place the pre-trade analysis is computed.
//   • usePerpsAnalysis() turns the ticket fields into the draft, runs the
//     seven-check result once and mounts the liquidation / volume hooks once
//     (the live price is mounted by the tab and handed in). The ticket's
//     Confidence wheel and the Signals card's body (the checks line
//     included) all read that same object, so they can never disagree — and
//     they work with that card closed, because the hooks live here and not
//     inside it.
//   • TWO SEPARATE FIGURES: the wheel is the CONFIDENCE score — the market
//     read on the Confidence timeframe, taken at the ticket's entry and
//     measured against its side. The market-read badge is the market's OWN
//     read, at the last close, with nothing from the ticket in it. The
//     risk checks (stop loss, 2:1, size risk, …) are behind the checks line
//     in the Signals card only. The Stop Loss and the size reach the checks
//     and never the read.
//   • The card reads, top to bottom: the "Order ticket" heading, DIRECTLY
//     under it the top row (the check button that runs the score with the
//     market-read badge under it, the Confidence wheel centred and the
//     timeframe toggles at its right; the Max
//     AI switch is in the Signals card's header, not here),
//     then Long / Short, Market / Limit (Market first and the default —
//     founder, 2026-11-21), the fields, the leverage slider (the high-risk
//     notice is a chip at the right of its label), the Place Order row
//     (Place Order + the quick-buy bolt), the size chips and the result line
//     — and the card ENDS there (the advanced metrics live from the Signals
//     card downward; the tab draws them, see TicketStack in PerpsTab.tsx).
//     Nothing goes between the heading and the top row, or between the top
//     row and Long / Short, and there is NO line of text between the slider
//     and Place Order (founder, 2026-11-21).
//   • THE FIELDS FOLLOW THE ORDER TYPE. Market: Size and the "TP / SL" pill
//     in one row; the pill opens a row with Take Profit and Stop Loss.
//     Limit: Limit price and Size, then Take Profit and Stop Loss, always.
//   • TAKE PROFIT AND STOP LOSS ARE REAL ORDERS. When they APPLY they are
//     sent with the order, in the same request, and the server attaches them
//     as reduce-only trigger orders. They apply on a Limit ticket always and
//     on a Market ticket ONLY WHILE THE PILL IS OPEN (tpslApplies): closing
//     the pill keeps what was typed and takes it out of everything at once —
//     not sent, not graded by the checks, not on the score's path, not drawn.
//     So a level is never in force while its field is off screen, and the
//     pill is lit exactly when its levels are in force.
//   • IT IS COMPACT ON PURPOSE (founder, 2026-11-21): Place Order must be on
//     screen without scrolling the column with the order book above at its
//     default height. That is why the wheel is 72px, the gaps are 8px and the
//     high-risk notice is a chip on the slider's label row and not a row of
//     its own. Do not add a row above Place Order.
//   • SHORT WINDOWS (founder, 2026-11-22: at 1280×720 nothing in the column
//     may be cut off on load). From the tab's `lg` and at a window height of
//     860px or less (`lg:[@media(max-height:860px)]:`, written out on each
//     class because Tailwind needs whole class names) the same card takes a
//     tighter vertical rhythm: 4px gaps for 8px, inputs and the TP / SL pill
//     32px for 36px, Place Order and the bolt 36px for 40px, the type switch
//     and the size chips 24px for 28px, the title on a 16px line, and the
//     field and slider labels and the slider's ticks on a 12px line. The
//     wheel stays 72px: its 60px inner circle is what holds a "100%" score.
//     No type size changes and no input goes under 32px. With it the ticket (Market or Limit), the
//     Signals header and the shell fit 1280×720 with the column at rest at
//     scrollTop 0; the card (PerpsTab's ticketCard) and the order book card
//     take the same rhythm for their padding.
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
//     layout space) and of Max AI being on or off, and it is the first
//     thing in the card: nothing above Long / Short ever changes height, so
//     pressing them cannot move them;
//   – Market / Limit and the TP / SL pill change the rows BELOW themselves
//     only, and only when the user presses them;
//   – the leverage slider is one fixed height (its result text takes the
//     max tick's place);
//   – nothing in the card sits below the chips but the result line;
//   – the high-risk notice is a chip laid OVER the slider's label row (its
//     full text opens as an overlay that pushes nothing), so it can follow
//     the live check without changing any height: no row above Place Order
//     comes and goes, on either order type.
// With `maxAiSubscribed` false it must render NO Max AI output at all (no
// percentage, no badge, no check button, no checks) while the controls, Place
// Order, the chips and the result line work exactly as for a subscriber:
// perps trading stays free.
// User-facing copy here never names the venue; it does say "test network".
// Surfaces are the house ones, the same as the rest of the tab
// (columnTheme.ts).
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, TriangleAlert, Zap } from "lucide-react";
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
import type { Book, PerpMarket } from "./hl/client";
import { AccountMenu } from "./AccountMenu";
import { FundsSheet } from "./FundsSheet";
import { LeverageSlider } from "./LeverageSlider";
import type { Testnet } from "./useTestnet";
import { readMarket, type MarketRead } from "@/features/max-ai/core/marketRead";
import type { ConfidenceTf } from "@/features/max-ai/confidence/timeframes";
import type { PredictionBoard } from "@/features/max-ai/confidence/types";
import { usePredictionBoard, type BoardState } from "./usePredictionBoard";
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
} from "./SidebarSection";
import { MaxAiTopRow } from "./MaxAiAdvanced";
import { PLACE_ORDER_GREEN } from "./columnTheme";
import { tickerOf } from "./marketNames";
import { QuickBuyButton, useQuickBuy } from "./QuickBuy";

export interface TicketFields {
  side: "buy" | "sell";
  type: "limit" | "market";
  price: string;
  size: string;
  /** The Stop Loss and Take Profit prices, as typed. (The names predate the
   *  labels and are what the checks and the levels box call them.) */
  stop: string;
  target: string;
  /** MARKET only: the TP / SL pill is open. On a Limit ticket the two fields
   *  are always shown and this is not read. See tpslApplies. */
  tpsl?: boolean;
}

/** Whether the ticket's Take Profit and Stop Loss are IN FORCE: sent with the
 *  order, graded by the checks, on the score's path and drawn. The one rule,
 *  read by the draft and by the fields alike, so a level can never be in
 *  force while its field is hidden. */
export const tpslApplies = (t: Pick<TicketFields, "type" | "tpsl">) => t.type === "limit" || t.tpsl === true;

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

const digitsAndPoint = (raw: string) => raw.replace(/[^0-9.]/g, "");

function Field({
  label,
  value,
  onChange,
  placeholder,
  invalid = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  /** The value cannot stand as typed (a level on the wrong side of the
   *  entry). Drawn, and said to assistive technology; it blocks nothing. */
  invalid?: boolean;
}) {
  return (
    <label className="block min-w-0">
      <span className="mb-0.5 block truncate text-[10px] font-bold uppercase tracking-wide text-[#8b938b] lg:[@media(max-height:860px)]:mb-0 lg:[@media(max-height:860px)]:leading-3">
        {label}
      </span>
      <input
        inputMode="decimal"
        value={value}
        placeholder={placeholder}
        aria-invalid={invalid || undefined}
        onChange={(e) => onChange(digitsAndPoint(e.target.value))}
        className={cn(COLUMN_INPUT, "lg:[@media(max-height:860px)]:h-8", invalid && "border-[#fb7185]/70 focus:border-[#fb7185]")}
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
 *  which sends whatever the fields hold at that moment. A stop or a target
 *  written here is a Stop Loss / Take Profit the user must be able to SEE, so
 *  writing one also opens the Market ticket's TP / SL pill (tpslApplies):
 *  a filled level is never left hidden. */
export function withTicketLevels(
  ticket: TicketFields,
  levels: { price?: number | null; stop?: number | null; target?: number | null }
): TicketFields {
  return {
    ...ticket,
    ...(levels.price != null ? { price: levelText(levels.price) } : {}),
    ...(levels.stop != null ? { stop: levelText(levels.stop) } : {}),
    ...(levels.target != null ? { target: levelText(levels.target) } : {}),
    ...(levels.stop != null || levels.target != null ? { tpsl: true } : {}),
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
  /** True while an input of the market read is still arriving (the
   *  Confidence timeframe's candles or the higher timeframe's, the
   *  liquidation estimate, the macro feed or the prediction board's first
   *  read). The Confidence wheel shows its loader for this, when the ticket
   *  has an entry. */
  readPending: boolean;
  /** The read the Confidence WHEEL scores: the same signals as
   *  `analysis.read` (the market's own read: the badge, Signal metrics), taken
   *  at the ticket's entry and side, so a sweep block, the Fibonacci zone and
   *  the liquidity hunt are measured where the order is. The very same object
   *  as `analysis.read` while the ticket has no entry. */
  confidenceRead: MarketRead;
  /** The Confidence timeframe every signal above was read on. */
  timeframe: ConfidenceTf;
  /** The prediction-market board the read used, for the Signals card's
   *  Prediction markets block. */
  predictions: { board: PredictionBoard | null; state: BoardState; serverOffsetMs?: number };
}

/** Owns the draft and all derived analysis for the ticket. Call it ONCE per
 *  market (the caller is keyed by market, so a switch remounts it): calling it
 *  twice would run the liquidation hooks twice and could grade two different
 *  drafts. The live price is NOT mounted here: the tab mounts useLivePrice
 *  once per market (its main chart needs the same value) and passes it in. */
export function usePerpsAnalysis({
  market,
  bars,
  closedBars,
  htfBars,
  timeframe,
  realOpenInterestUsd,
  realOpenInterestStale = false,
  realOpenInterestPending = false,
  detections,
  patternsChecked,
  macro,
  book,
  ticket,
  equity,
  live,
  barsLoading = false,
  maxAi = true,
}: {
  market: PerpMarket;
  /** The CONFIDENCE TIMEFRAME's candles, the forming one included: the risk
   *  checks and the Signals card's chart read these. */
  bars: Bar[];
  /** The same candles, CLOSED only: every signal of the read is taken on
   *  these, so the score cannot flicker with the forming candle's ticks. */
  closedBars: Bar[];
  /** The higher timeframe's closed candles (HIGHER_TF), for support and
   *  resistance. */
  htfBars: Bar[];
  /** The Confidence timeframe: the master switch. */
  timeframe: ConfidenceTf;
  /** The real market's open interest, USD (mainnet's, read-only), or null
   *  until it has been read. The liquidation estimate is sized on it, so a
   *  pool of "$20M" means what it says even for a market the ticket trades on
   *  the test network. */
  realOpenInterestUsd: number | null;
  /** That read has stopped answering: the figure is a kept one, and the
   *  estimate sized on it is marked stale. */
  realOpenInterestStale?: boolean;
  /** That read has not answered yet: the estimate waits for it instead of
   *  being sized on the test network's open interest for a moment. */
  realOpenInterestPending?: boolean;
  /** The pattern detector's result on `closedBars`. */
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
  /** False for a viewer without Max AI: none of the read is shown to them,
   *  so the prediction board is not polled for them. */
  maxAi?: boolean;
}): PerpsAnalysis {
  // The Stop Loss and the Take Profit count only while they APPLY (always on
  // Limit; on Market while the pill is open). With the pill closed the
  // numbers left in state must not be graded by the checks, bend the score's
  // path or be drawn on the analysis chart as if they were in force — and
  // trade() sends exactly what this draft holds, so they are not sent either.
  const applies = tpslApplies(ticket);
  const draft: TradeDraft = useMemo(
    () => ({
      side: ticket.side,
      type: ticket.type,
      price: num(ticket.price),
      size: num(ticket.size),
      stop: applies ? num(ticket.stop) : null,
      target: applies ? num(ticket.target) : null,
    }),
    [ticket, applies]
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
    () => runPreTradeCheck(draft, { bars, events, equity, book: bookSnap }),
    [draft, bars, events, equity, bookSnap]
  );
  // The market side of the card: the tick-by-tick price (from the tab), the
  // ESTIMATED liquidation map and the weighted read. None of it changes the
  // verdict. Every Sigma estimate here (this map, and the heat map below) is
  // sized on the REAL market's open interest once it has been read — the
  // founder's thresholds are real-market dollars ($20M on the daily, $100M on
  // the weekly), and the header strip already shows the real market's open
  // interest — and on the market's own until then.
  const liquidation = useLiquidationMap(market, { openInterestUsd: realOpenInterestUsd, openInterestPending: realOpenInterestPending });
  // The same estimate over time, with its own range, and the market's volume
  // against its own average. Neither feeds the verdict or the market read.
  // outsideHeat: the liquidation card may show an outside source's map; every
  // reader of a dollar figure uses heat.estimate instead.
  // Sized on the same real-market open interest as the score's map, so the
  // card, the chart's bands and the score print one basis of dollars.
  const heat = useLiquidationHeat(market, {
    outsideHeat: true,
    openInterestUsd: realOpenInterestUsd,
    openInterestStale: realOpenInterestStale,
    openInterestPending: realOpenInterestPending,
  });
  const volume = useVolumeRead(market);
  // The prediction-market board for this coin on this timeframe.
  const board = usePredictionBoard(maxAi ? market.coin : null, timeframe);
  // TWO READS, on purpose.
  // `read` is the MARKET's own read, at the last close, with nothing from the
  // ticket in it. The BULLISH / BEARISH badge and Signal metrics show this
  // one, so nothing the user types can change what "the market leans" says.
  const fearGreed = macro.feed?.fearGreed ?? null;
  const read = useMemo(
    () =>
      readMarket({
        bars: closedBars,
        timeframe,
        htfBars,
        liquidation: liquidation.map,
        detections: patternsChecked ? detections : null,
        // The macro feed's sentiment index, when the feed carries one. Null
        // (feed not loaded, or no index in it) is "no data" to the read.
        fearGreed,
        // The score's view of the board: through a failed refresh, only the
        // kept board's open markets, and only for a few minutes.
        predictions: board.scoreBoard,
        predictionsState: board.state,
      }),
    [closedBars, timeframe, htfBars, liquidation.map, detections, patternsChecked, fearGreed, board.scoreBoard, board.state]
  );
  // `confidenceRead` is the read the WHEEL scores: the same signals taken at
  // the ticket's ENTRY and side. The entry is the one the ticket itself uses:
  // the market's mark for a market ticket, NOT the tick-by-tick mid, which
  // would re-run the read ten times a second. Without an entry it IS `read`.
  // The stop loss and the target are deliberately not handed over: they are
  // risk management, never a market signal.
  const entryPrice = draft.type === "market" ? market.markPx : draft.price;
  const entryOk = entryPrice != null && Number.isFinite(entryPrice) && entryPrice > 0;
  const confidenceRead = useMemo(
    () =>
      entryOk
        ? readMarket({
            bars: closedBars,
            timeframe,
            htfBars,
            liquidation: liquidation.map,
            detections: patternsChecked ? detections : null,
            fearGreed,
            predictions: board.scoreBoard,
            predictionsState: board.state,
            entry: { side: draft.side, price: entryPrice },
          })
        : read,
    [read, entryOk, entryPrice, draft.side, closedBars, timeframe, htfBars, liquidation.map, detections, patternsChecked, fearGreed, board.scoreBoard, board.state]
  );
  return {
    confidenceRead,
    timeframe,
    predictions: board,
    // The board's FIRST read only (and only where it is read at all): a
    // later re-read never brings the wheel's loader back.
    readPending: barsLoading || liquidation.state === "loading" || macro.state === "loading" || (maxAi && board.firstRead),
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
      symbol: `${tickerOf(market.coin)}-PERP`,
    },
    analysis: { read, liquidation, macro, heat, volume },
  };
}

/** The high-risk notice as a CHIP laid over the right end of the leverage
 *  slider's label row: it takes no height of its own, so it can come and go
 *  with the live check and nothing under it — Place Order, the chips — ever
 *  moves. (It was a 92px box, then a 36px line of its own, then a chip in
 *  the "rounds to" line, which is gone.) It is the label row's height, and
 *  clear of the slider's own value pill, which starts under that row. The
 *  whole notice opens ABOVE the slider as an overlay — on hover, on keyboard
 *  focus and on a press (pinned), because a hover-only text cannot be reached
 *  on a phone or by keyboard. It is inside the ticket card (not a portal): it
 *  only ever covers the fields above the slider, never Place Order or a
 *  chip, and a press on it is swallowed. It draws the warnings it is given
 *  and words nothing itself: the chip's word is the warning's own first
 *  words.
 *  The caller's box must be `relative`: the chip and the panel are placed
 *  against it. */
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
    // `contents`: no box of its own, so the chip and the panel are both
    // placed against the caller's box — while the pointer handlers still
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
          // The pseudo-element widens the press target upward and to the
          // left only: never down, where the slider is. Further up under the
          // tab's `lg`, where this is a touch target and a press is the only
          // way to read the warning — but only as far as the lower edge of
          // the field above, which must stay pressable. On a short window
          // (the compact rhythm, 4px gap above) the chip sits 3px up and the
          // reach upward is 1px, so it stops at that gap's top edge.
          "absolute -top-0.5 right-0 z-10 flex h-[18px] lg:[@media(max-height:860px)]:-top-[3px] lg:[@media(max-height:860px)]:h-4 animate-sigma-overlay-in items-center gap-1 rounded-md border border-[#eab308]/30 bg-[#eab308]/[0.08] px-1.5 text-[10px] font-semibold leading-none text-[#eab308] before:absolute before:-left-2 before:-top-2 before:bottom-0 before:right-0 max-lg:before:-left-3 max-lg:before:-top-3 lg:[@media(max-height:860px)]:before:-top-px",
          FOCUS_RING
        )}
      >
        <TriangleAlert size={11} aria-hidden className="shrink-0" />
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

const TPSL_NAME = { tp: "Take Profit", sl: "Stop Loss" } as const;

/** The result line for an order the venue took. Words only what came back:
 *  the fill or the resting order, and — when a Take Profit or Stop Loss was
 *  sent with it and is not confirmed as set — that the order is placed and
 *  which of the two is NOT set, in the venue's own words. A market order the
 *  venue filled only in part says how much filled: the position is smaller
 *  than what was sent, and it carries no Take Profit or Stop Loss. */
function placedResult(
  o: {
    status: string;
    size: string;
    price: string;
    avgPx?: string;
    partFilled?: string | null;
    attached?: { kind: "tp" | "sl"; ok: boolean; error?: string }[];
  },
  coin: string
): { ok: boolean; text: string } {
  const part = o.partFilled !== undefined;
  const placed = part
    ? `Filled ${o.partFilled ?? "part"} of ${o.size} ${coin} at ${fmtPrice(Number(o.avgPx))} on testnet.`
    : o.status === "filled"
      ? `Filled ${o.size} ${coin} at ${fmtPrice(Number(o.avgPx))} on testnet.`
      : `Resting on testnet: ${o.size} ${coin} at ${fmtPrice(Number(o.price))}.`;
  const missed = (o.attached ?? []).filter((a) => !a.ok);
  if (missed.length)
    return {
      // Drawn as a failure: a position without the stop the user asked for
      // must not read like a clean success.
      ok: false,
      text: `${part ? placed : "Order placed."} ${missed
        .map((a) => `${TPSL_NAME[a.kind]} not set: ${withoutVenueName(a.error ?? "no reason given")}`)
        .join(" ")}`,
    };
  return { ok: true, text: placed };
}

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
  tradable = true,
  titleAction,
  onConfidenceTf,
  className,
}: {
  testnet: Testnet;
  market: PerpMarket;
  /** Sets the Confidence timeframe (the toggles beside the wheel). The tab
   *  owns it: it is the master switch and moves the chart with it. */
  onConfidenceTf: (tf: ConfidenceTf) => void;
  /** False for a market the test network does not list (a builder venue's
   *  stock, or a coin only mainnet carries): the Place Order slot holds a
   *  closed "Mainnet only", no size chip sends, and the leverage slider sends
   *  nothing — the ticket behaves exactly as with execution off. Everything
   *  else (fields, checks, Max AI) works as on any market. */
  tradable?: boolean;
  ticket: TicketFields;
  onTicket: (t: TicketFields) => void;
  /** From usePerpsAnalysis, called once by the column. The ticket reads the
   *  draft and the check result from it and computes neither itself. */
  analysis: PerpsAnalysis;
  /** The subscription gate, decided by the tab (PerpsTab) and only passed
   *  through here. False: no Max AI output is rendered anywhere in the ticket.
   *  It never changes what Place Order, the fields or the chips do. */
  maxAiSubscribed?: boolean;
  /** Drawn in the title row before the account menu: the column's
   *  "Expand order book" door while the book card is hidden (PerpsTab). Not
   *  an order control; `-my-1` sized, so the row keeps its height. */
  titleAction?: ReactNode;
  className?: string;
}) {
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
  // A signed-in tester's own account (testnet.tester) may not be ready to
  // trade yet. Then the Place Order slot holds the ONE control that moves it
  // on — "Sign in", "Deposit" (no funds in the account yet; it opens the
  // Deposit sheet) or "Activate Trading" (also after an expiry; founder,
  // 2026-11-22) — and otherwise Place Order stays, disabled. Once the
  // approvals are signed the slot is Place Order again. Nothing else changes, and no caption is added.
  const tester = testnet.tester;
  const gate = !tradable
    ? ({ label: "Mainnet only", run: null } as const)
    : tester == null
      ? null
      : tester.status === "needs-sign-in"
        ? ({ label: "Sign in", run: "sign-in" } as const)
        : tester.status === "needs-funding" && tester.funds
          ? ({ label: "Deposit", run: "deposit" } as const)
          : tester.status === "needs-enable"
          ? ({ label: "Activate Trading", run: "enable" } as const)
          : tester.status === "expired"
            ? ({ label: "Activate Trading", run: "enable" } as const)
            : tester.status === "enabling"
              ? ({ label: "Activating…", run: null } as const)
              : null;
  // A market that cannot be traded here: the slider runs as with execution
  // off (it moves and is remembered, and never asks or sets the account).
  const sliderTestnet = useMemo(
    () => (tradable ? testnet : { ...testnet, state: { ...testnet.state, enabled: false } }),
    [tradable, testnet]
  );
  // Its own lock: one press asks the wallet once.
  const gateLock = useRef(false);
  // "Deposit" opens the Deposit sheet; the wallet is asked from there.
  const [depositOpen, setDepositOpen] = useState(false);
  const closeDeposit = useCallback(() => setDepositOpen(false), []);
  const pressGate = async () => {
    if (!tester || !gate || gate.run == null || gateLock.current) return;
    if (gate.run === "sign-in") {
      tester.signIn();
      return;
    }
    if (gate.run === "deposit") {
      setDepositOpen(true);
      return;
    }
    gateLock.current = true;
    try {
      const r = await tester.enable();
      setResult(
        r.ok
          ? { ok: true, text: "Trading activated." }
          : { ok: false, text: `Not activated — ${withoutVenueName(r.error ?? "no reason given")}` }
      );
    } finally {
      gateLock.current = false;
    }
  };
  const exec = testnet.state;
  // The result line: the last action's result, or with none a settled refusal
  // from the tester's source (the region fence: "Trading isn't available in
  // your region.") — the one line allowed there besides results.
  // When the fence starts refusing (or its line changes), an earlier result
  // such as "Trading activated." must not mask it: drop that result so the
  // region line shows. Adjusted during render, keyed on the notice text.
  const notice = tester?.notice ?? null;
  const [seenNotice, setSeenNotice] = useState<string | null>(notice);
  if (seenNotice !== notice) {
    setSeenNotice(notice);
    if (notice) setResult(null);
  }
  const line = result ?? (notice ? { ok: false, text: notice } : null);
  const canSend = tradable && exec.enabled && !exec.halted;
  const set = (patch: Partial<TicketFields>) => onTicket({ ...ticket, ...patch });
  const { draft, check } = analysis;
  // What Hyperliquid would actually accept: 5 significant figures and at most
  // (6 − szDecimals) decimals on the price, szDecimals on the size.
  const entry = draft.type === "market" ? market.markPx : draft.price;
  const px = entry != null ? roundPrice(entry, market.szDecimals) : null;
  const contracts =
    draft.size != null && entry != null ? roundSize(draft.size / entry, market.szDecimals) : null;
  const ready = draft.size != null && px != null && contracts != null && contracts > 0;
  const buy = ticket.side === "buy";
  // AN ENTRY is what the Confidence score is measured from: a side (always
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

  // The high-risk notice follows the live check. It can: it is a chip laid
  // over the slider's label row, so it changes no height anywhere.
  const hasNotice = maxAiLive && check.warnings.length > 0;
  // TAKE PROFIT / STOP LOSS. `draft` holds them only while they apply, and it
  // is what trade() sends; the fields below show the same two numbers. A
  // level on the wrong side of the entry is drawn as invalid and nothing
  // more: the server is what refuses it, and Place Order is not gated.
  const applies = tpslApplies(ticket);
  const tpslPanelId = useId();
  const tpInvalid = draft.target != null && entry != null && (buy ? draft.target <= entry : draft.target >= entry);
  const slInvalid = draft.stop != null && entry != null && (buy ? draft.stop >= entry : draft.stop <= entry);
  const tpslFields = (
    <>
      <Field
        key="target"
        label="Take Profit"
        value={ticket.target}
        onChange={(v) => set({ target: v })}
        placeholder="Optional"
        invalid={tpInvalid}
      />
      <Field
        key="stop"
        label="Stop Loss"
        value={ticket.stop}
        onChange={(v) => set({ stop: v })}
        placeholder="Optional"
        invalid={slInvalid}
      />
    </>
  );

  // THE ONLY CALLER OF testnet.place. It is run from the Place Order button's
  // onClick and — only while instant buy is on — from a size chip's onClick,
  // which passes the chip's size as `sizeOverride` because the ticket's own
  // size field has not re-rendered yet. It re-checks every guard itself rather
  // than trusting a button's disabled attribute, and an override must also be
  // a finite size above zero (no maximum) and round to a real order on
  // this ticket (so a limit ticket with no valid price sends nothing).
  const trade = async (sizeOverride?: number) => {
    if (sendLock.current) return;
    if (!canSend) return;
    let sizeUsd: number;
    if (sizeOverride === undefined) {
      if (!ready || draft.size == null) return;
      sizeUsd = draft.size;
    } else {
      if (!Number.isFinite(sizeOverride) || sizeOverride <= 0) return;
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
        // The Take Profit and Stop Loss, only while they apply (the draft
        // holds null otherwise, and JSON drops undefined). A chip's order
        // carries them too: it comes through here.
        takeProfit: draft.target ?? undefined,
        stopLoss: draft.stop ?? undefined,
      });
      const o = r.order as Parameters<typeof placedResult>[0] | undefined;
      setResult(
        r.ok && o
          ? placedResult(o, market.coin)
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
        <h2 className={cn(SECTION_TITLE, "lg:[@media(max-height:860px)]:leading-4")}>Order ticket</h2>
        <span className="ml-auto truncate text-[11px] font-semibold tabular-nums text-[#8b938b]">
          Up to {market.maxLeverage}× · {tickerOf(market.coin)}-PERP
        </span>
        {/* The only door to Cancel, "Cancel all and halt" and Resume now that
            the balance button is gone from the tab's top strip. It opens a
            menu and can do nothing else; it renders nothing when execution is
            not flagged. The negative margin keeps this row the height it had,
            so nothing below it in the card moves. */}
        {titleAction}
        <AccountMenu testnet={testnet} className="-my-1" />
      </div>

      {/* The top row, directly under the heading and above Long / Short
          (founder, 2026-11-21). Its height is the same in every state of the
          wheel (the loader is drawn inside the ring) and of the check button,
          and nothing above it changes, so Long / Short under it never moves.
          The Max AI switch is not in it: it is in the Signals card's header. */}
      <MaxAiTopRow
        className="mt-2 lg:[@media(max-height:860px)]:mt-1"
        hasEntry={hasEntry}
        // A usable size is what lets the check button run the score, and
        // clearing it forgets the score. It is not an input of the score.
        hasSize={draft.size != null}
        side={ticket.side}
        // What the score is computed FROM, as the user typed or picked it:
        // once the score has been run, a change here is what starts the
        // wheel's "computing" loader again. The Stop Loss, the Take Profit and
        // the size are not in it — they are not inputs to the score. A market
        // ticket's entry is the mark, so its (hidden) limit price is left out.
        scoreKey={`${ticket.side}|${ticket.type}|${ticket.type === "limit" ? ticket.price : ""}|${analysis.timeframe}`}
        read={analysis.analysis.read}
        confidenceRead={analysis.confidenceRead}
        coin={market.coin}
        timeframe={analysis.timeframe}
        onTimeframe={onConfidenceTf}
        pending={analysis.readPending}
        subscribed={maxAiSubscribed}
      />

      {/* The side. The stored values stay "buy" / "sell" (the venue's words,
          and what the server takes); the ticket calls them Long and Short. */}
      <div className="mt-2 grid grid-cols-2 gap-2 lg:[@media(max-height:860px)]:mt-1">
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
      <div className={cn(COLUMN_PILL_TRACK, "mt-2 flex w-full lg:[@media(max-height:860px)]:p-0.5 lg:[@media(max-height:860px)]:mt-1")}>
        {(["market", "limit"] as const).map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={ticket.type === t}
            onClick={() => set({ type: t })}
            className={cn(
              "h-7 flex-1 rounded-lg text-[12px] font-bold capitalize lg:[@media(max-height:860px)]:h-6 transition-colors duration-150",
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
          MARKET: Size and the TP / SL pill; the pill opens the Take Profit
          and Stop Loss row. LIMIT: Limit price and Size, then Take Profit
          and Stop Loss. Every value lives in the ticket's state, not in the
          inputs, so the size carries over and the price and the two levels
          come back when Limit (or the pill) is chosen again. */}
      <div className="mt-2 grid grid-cols-2 gap-2 lg:[@media(max-height:860px)]:mt-1 lg:[@media(max-height:860px)]:gap-y-1">
        {/* KEYED BY WHAT THEY HOLD: without the keys React reuses the first
            input for Size on Market and for Limit price on Limit, and a caret
            left in it when the type is changed from outside (the analysis
            levels' "use") would be typing a size into a price. */}
        {ticket.type === "limit" && (
          <Field key="price" label="Limit price" value={ticket.price} onChange={(v) => set({ price: v })} placeholder="0.00" />
        )}
        <Field key="size" label="Size (USD)" value={ticket.size} onChange={(v) => set({ size: v })} placeholder="0" />
        {ticket.type === "market" && (
          // The pill is the on/off of the two levels as well as the door to
          // their fields: lit and open are one state (see tpslApplies), so
          // an unlit pill always means no Take Profit or Stop Loss goes with
          // the order. Closing it clears nothing. It sits on the inputs'
          // line, and only the row under it changes when it is pressed.
          <div key="tpsl" className="flex min-w-0 items-end">
            <button
              type="button"
              data-tpsl-pill
              aria-label="Take Profit and Stop Loss"
              aria-expanded={applies}
              aria-controls={tpslPanelId}
              onClick={() => set({ tpsl: !applies })}
              className={cn(
                "flex h-9 w-full min-w-0 items-center justify-center gap-1 rounded-lg border px-2 lg:[@media(max-height:860px)]:h-8 text-[12px] font-bold transition-colors duration-150",
                FOCUS_RING,
                applies
                  ? "border-[#4ade80]/50 bg-[#4ade80]/[0.12] text-[#4ade80]"
                  : "border-[#232723] bg-[#1e221e] text-[#8b938b] hover:border-white/20 hover:text-white"
              )}
            >
              {/* The tick says a level is set and in force; the chevron
                  says which way the pill is, so colour is not the only
                  carrier of either. */}
              {(draft.target != null || draft.stop != null) && (
                <Check size={13} strokeWidth={3} aria-hidden className="shrink-0" />
              )}
              <span className="truncate">TP / SL</span>
              <ChevronDown
                size={13}
                aria-hidden
                className={cn("shrink-0 transition-transform duration-150", applies && "rotate-180")}
              />
            </button>
          </div>
        )}
        {ticket.type === "limit" && tpslFields}
      </div>
      {ticket.type === "market" && (
        // Always in the tree, so aria-controls has a target; it has no
        // height while the pill is closed.
        <div id={tpslPanelId} className={cn("grid grid-cols-2 gap-2", applies && "mt-2 lg:[@media(max-height:860px)]:mt-1")}>
          {applies && tpslFields}
        </div>
      )}
      {/* Leverage, directly above Place Order on both order types (founder,
          2026-11-21). It sets the account's leverage for this market by
          itself, after the user lets go of it; trade() neither reads nor
          waits for it. Its height is fixed in every state, so Place Order
          below never moves.
          NO LINE OF TEXT UNDER IT (founder, 2026-11-21): the "rounds to …
          fee" line is gone and nothing replaces it.
          The high-risk notice is laid over the right end of the slider's
          label row (see NoticeChip): its full text opens over the card above
          and pushes nothing, so no row is added above Place Order whatever
          the checks find. A non-subscriber, and Max AI off, get none. */}
      <div className="relative mt-2 lg:[@media(max-height:860px)]:mt-1">
        <LeverageSlider coin={market.coin} maxLeverage={market.maxLeverage} testnet={sliderTestnet} />
        {hasNotice && <NoticeChip result={check} />}
      </div>

      {/* Place Order, and beside it the quick-buy bolt, the same height. The
          bolt only opens the quick-buy settings; it is a sibling of the
          button, never inside it, and it can never send. Nothing about the
          checks or the score disables or delays Place Order.
          The wrapper around this row and the chips only groups the two
          things that can send; it has no handlers. */}
      {depositOpen && <FundsSheet testnet={testnet} mode="deposit" onClose={closeDeposit} />}
      <div className="mt-2 lg:[@media(max-height:860px)]:mt-1" data-senders>
      <div className="flex items-center gap-2">
        {gate ? (
          // The same button, in the same place, at the same size.
          <button
            type="button"
            disabled={gate.run == null}
            onClick={(e) => {
              if (e.detail > 1) return;
              void pressGate();
            }}
            className={cn(
              "h-10 min-w-0 flex-1 rounded-xl px-2 text-[14px] font-bold transition lg:[@media(max-height:860px)]:h-9",
              FOCUS_RING,
              gate.run == null
                ? "bg-[#232723] text-[#8b938b]"
                : buy
                  ? PLACE_ORDER_GREEN
                  : "bg-[#fb7185] text-[#450a12] hover:bg-[#fda4af]"
            )}
          >
            {gate.label}
          </button>
        ) : (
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
            "h-10 min-w-0 flex-1 rounded-xl px-2 text-[14px] font-bold transition lg:[@media(max-height:860px)]:h-9",
            FOCUS_RING,
            !sendable
              ? "bg-[#232723] text-[#8b938b]"
              : buy
                ? PLACE_ORDER_GREEN
                : "bg-[#fb7185] text-[#450a12] hover:bg-[#fda4af]"
          )}
        >
          {/* The same label in every state (founder, 2026-11-21). Why it is
              greyed out is carried by the menu in this card's title row,
              never by a caption. */}
          Place Order
        </button>
        )}
        {/* The bolt is drawn at Place Order's height. */}
        <QuickBuyButton className="h-10 w-10 lg:[@media(max-height:860px)]:h-9 lg:[@media(max-height:860px)]:w-9" />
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
      <div className="mt-2 flex gap-1.5 lg:[@media(max-height:860px)]:mt-1" role="group" aria-label={chipSends ? "Quick sizes. Instant buy is on." : "Quick sizes"}>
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
                "flex h-7 min-w-0 flex-1 items-center justify-center gap-0.5 rounded-lg bg-green-500/[0.16] px-1 text-[12px] font-bold tabular-nums text-green-300 transition-colors duration-150 hover:bg-green-500/[0.24] max-lg:h-10 lg:[@media(max-height:860px)]:h-6",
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
      {/* The last action's result; with none, a settled refusal from the
          tester's source (the region fence: "Trading isn't available in your
          region."), the one line allowed here besides results. */}
      {line && (
        <p
          role="status"
          // The tab draws this line cut to one line from its grid's
          // breakpoint up; the title carries the whole sentence there for a
          // reader who cannot hover it open.
          title={line.text}
          className={cn("mt-2 text-[12px] font-semibold lg:[@media(max-height:860px)]:mt-1", line.ok ? "text-white" : "text-[#fb7185]")}
        >
          {line.text}
        </p>
      )}
      {/* NO CAPTION HERE. Nothing is written under the Place Order button or the
          chips: no "sends to", no "no confirmation" line, no helper text. The
          menu in this card's title row already says whether execution is on.
          Do not re-add one when editing this component. */}
    </div>
  );
}
