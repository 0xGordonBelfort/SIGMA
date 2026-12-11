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
//   • THE CARD'S ROWS ARE THE PERPS MOCKUP'S (Rounds 4, 6 and 7; built
//     2026-12-06). Top to bottom, with no heading: the order type as tabs
//     (Market first and the default, Limit, then Pro, whose menu lists what
//     the engine cannot place yet) with the margin mode beside them; Long /
//     Short, the one picked tinted in its own colour; on Limit, the price;
//     the SIZE in dollars, then the same amount as a share of what is
//     available, on a slider with its box; the leverage label, which opens
//     the leverage control (LeverageSlider.tsx), with Add TP and Add SL
//     beside it; a compact row for each of the two once it is added; the
//     action button, which names the side and the market ("Long BTC"), with
//     the quick-buy bolt; the size chips; the result line — and the card
//     ENDS there. The Confidence wheel and its check button, which were the
//     card's top row from 2026-11-21, are a card of their own in the page's
//     left column (PerpsTab's LeftFoot); they still score this ticket.
//     The founder's rows of 2026-11-21 (Size (USD), the TP / SL pill, the
//     slider always open, "Place Order" in every state, 8px gaps) are what
//     these replace.
//   • WHAT SHAPES AND SENDS AN ORDER IS BETA'S, UNCHANGED (founder,
//     2026-12-06: the ticket takes the mockup's arrangement and look, and
//     nothing else). The amount is the POSITION'S SIZE in dollars, exactly
//     the Size (USD) field it replaced: the number in it is the number
//     trade() sends, at any leverage. The mockup labels that row "Margin";
//     here it reads "Size", because that is what the number is. (Making it
//     a margin would multiply what a typed number sends by the leverage:
//     that is a decision about orders, not about layout, and it has not
//     been made.) The slider under it, and its percent box, are a second
//     way to fill the same field — the size as a share of what is available
//     to trade (ticketShare.ts) — and send nothing. The size chips fill it
//     too, as they always did.
//   • TAKE PROFIT AND STOP LOSS ARE REAL ORDERS. When they APPLY they are
//     sent with the order, in the same request, and the server attaches them
//     as reduce-only trigger orders. WHEN THEY APPLY IS BETA'S RULE,
//     unchanged, written per level because each now has a row of its own
//     where there was one pill for both (tpApplies / slApplies): on a Limit
//     ticket always — both rows are always on it, as both fields always
//     were — and on a Market ticket ONLY WHILE THE LEVEL'S ROW IS ON THE
//     TICKET. Add TP / Add SL put a row on; its cross takes it off, which
//     keeps what was typed and takes it out of everything at once — not
//     sent, not graded by the checks, not on the score's path, not drawn —
//     exactly as closing the pill did. So a level is never in force while
//     its field is off screen.
//   • SHORT WINDOWS (founder, 2026-11-22: at 1280×720 nothing in the column
//     may be cut off on load). The page is drawn smaller on a short window
//     now (pageScale.ts: one factor, by the window's width and by the
//     columns' height), so the column is always as tall as the ticket's
//     design needs and the ticket keeps its one rhythm: groups 16px apart,
//     16px of padding (PerpsTab's ticketCard). Until 2026-12-07 a window
//     860px tall or less put the groups 8px apart and the padding at 12px
//     instead; with the scale that drew the ticket both smaller and tighter
//     (founder: "the order ticket is compressed against the bottom edge").
//   • PerpsTicket computes and rounds an order and sends it through ONE
//     function, trade(). There is no review screen and no confirmation step
//     (founder, 2026-11-20): one click on the action button sends. Whether it CAN
//     send depends on the second flag:
//       – execution off (the default): the button is disabled.
//       – execution on: the button posts to this app's testnet route, which
//         signs with the server-held agent key and sends to the TEST network.
// It must never report a success it did not get back from the venue, never
// call testnet.place anywhere but inside trade() (no form, no Enter key, no
// fill-from-outside), never send twice for one click, and never let the checks
// or the score's check button block, delay or send an order: they are a read
// on the user's own ticket, not a gate. No verdict is worded anywhere in the
// ticket.
// SIZE CHIPS: with instant buy OFF (the default) a chip only sets the
// ticket's size and must never reach trade(). With instant buy ON (a stored
// quick-buy setting the user switched on in the bolt's modal) a chip sets
// the size AND calls the same trade() with that size, behind every guard the
// action button has; such a chip carries a bolt and says "Send … now", so it
// never looks like one that only fills.
// NO CONTROL MAY MOVE OUT FROM UNDER THE POINTER THAT IS ACTING ON IT, or a
// second press lands on something the user never aimed at (and under the
// chips and the action button, on something that sends). What keeps that
// true, and must stay:
//   – nothing above Long / Short ever changes height, so pressing them
//     cannot move them, and the action button keeps its place and size
//     whichever side it names;
//   – Market / Limit, Add TP, Add SL and a row's remove button change the
//     rows BELOW the type tabs only, and only when the user presses them;
//     from the tab's `lg` the card is bottom-anchored, so those rows push
//     what is ABOVE them up and the action button and chips stay still;
//   – the leverage control's panel and the menus are overlays: they take no
//     height, and while open they cover what is under them;
//   – nothing in the card sits below the chips but the result line, which
//     the tab lays in the card's own padding;
//   – the high-risk notice is a chip on the leverage row (its full text
//     opens as an overlay that pushes nothing), so it can follow the live
//     check without changing any height: no row above the action button
//     comes and goes on its own, on either order type.
// With `maxAiSubscribed` false it must render NO Max AI output at all (no
// high-risk notice, no checks) while the controls, the action button, the
// chips and the result line work exactly as for a subscriber: perps trading
// stays free.
// User-facing copy here never names the venue; it does say "test network".
// Surfaces are the house ones, the same as the rest of the tab
// (columnTheme.ts).
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Plus, TriangleAlert, X, Zap } from "lucide-react";
import { cn } from "@/features/max-ai/host";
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
import { FundsSheet } from "./FundsSheet";
import { LeverageSlider } from "./LeverageSlider";
import { shareOfAvailable, sizeForShare } from "./ticketShare";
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
import { FOCUS_RING } from "./SidebarSection";
import { PLACE_ORDER_GREEN } from "./columnTheme";
import { tickerOf } from "./marketNames";
import { QuickBuyButton, useQuickBuy } from "./QuickBuy";
import type { OrderResult } from "./hl/exec";
import { fillLeverage, fillThesisPrompt } from "./fillThesisPrompt";
import { promptThesisFromTrade } from "@/lib/thesis/prefill";

export interface TicketFields {
  side: "buy" | "sell";
  type: "limit" | "market";
  price: string;
  /** The position's size in USD, as typed (or filled by a size chip or the
   *  share slider). The number trade() sends. */
  size: string;
  /** The Stop Loss and Take Profit prices, as typed. (The names predate the
   *  labels and are what the checks and the levels box call them.) */
  stop: string;
  target: string;
  /** MARKET only: the take profit's row is on the ticket. On a Limit ticket
   *  both rows are always shown and this is not read. See tpApplies. */
  tp?: boolean;
  /** MARKET only: the stop loss's row is on the ticket. See slApplies. */
  sl?: boolean;
}

/** Whether the ticket's Take Profit / Stop Loss is IN FORCE: sent with the
 *  order, graded by the checks, on the score's path and drawn. The one rule
 *  for each, read by the draft and by the rows alike, so a level can never
 *  be in force while its row is off the ticket. It is the rule the single
 *  TP / SL pill had (always on Limit; on Market while open), per level. */
export const tpApplies = (t: Pick<TicketFields, "type" | "tp">) => t.type === "limit" || t.tp === true;
export const slApplies = (t: Pick<TicketFields, "type" | "sl">) => t.type === "limit" || t.sl === true;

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

/** What the score's row is told about the ticket (PerpsTab's LeftFoot): the
 *  same entry rule the ticket uses, in one place. */
export function ticketScoreInputs(market: PerpMarket, ticket: TicketFields, analysis: PerpsAnalysis) {
  const { draft } = analysis;
  const entry = draft.type === "market" ? market.markPx : draft.price;
  return {
    // AN ENTRY is what the Confidence score is measured from: a side (always
    // set) plus a market order or a limit price.
    hasEntry: entry != null && entry > 0,
    // A usable size is what lets the check button run the score, and
    // clearing it forgets the score. It is not an input of the score.
    hasSize: draft.size != null,
    // What the score is computed FROM, as the user typed or picked it: once
    // the score has been run, a change here is what starts the wheel's
    // "computing" loader again. The Stop Loss, the Take Profit and the size
    // are not in it — they are not inputs to the score. A market ticket's
    // entry is the mark, so its (hidden) limit price is left out.
    scoreKey: `${ticket.side}|${ticket.type}|${ticket.type === "limit" ? ticket.price : ""}|${analysis.timeframe}`,
  };
}

/** The frame of every box on the ticket (the mockup's: 5px corners, the
 *  tile's fill, a hairline), and its text input. */
const BOX = "flex min-w-0 items-center rounded-lg border border-[#232723] bg-[#1e221e] focus-within:border-green-400/50";
const BOX_INPUT =
  "h-full w-0 min-w-0 flex-1 border-0 bg-transparent p-0 font-bold tabular-nums text-white outline-none placeholder:text-[#646c64]";

/** A level as the text a ticket field holds: plain decimals, never an
 *  exponent (the fields accept digits and one dot only). */
const levelText = (n: number) =>
  Number.isFinite(n) && n > 0 ? n.toFixed(8).replace(/\.?0+$/, "") : "";

/** THE SEAM FOR FILLING THE TICKET FROM OUTSIDE (e.g. an analysis-levels box).
 *  Returns a new TicketFields with the given levels written in; a level left
 *  out or null is not touched. Hand the result to the same `onTicket` the
 *  ticket uses. It changes neither the side, the type nor the amount. Filling
 *  the fields SENDS NOTHING: there is no review step any more, and the only
 *  thing that sends an order is a click on the ticket's action button,
 *  which sends whatever the fields hold at that moment. A stop or a target
 *  written here is a Stop Loss / Take Profit the user must be able to SEE, so
 *  writing one also puts its row on the ticket (tpApplies / slApplies): a
 *  filled level is never left hidden. */
export function withTicketLevels(
  ticket: TicketFields,
  levels: { price?: number | null; stop?: number | null; target?: number | null }
): TicketFields {
  return {
    ...ticket,
    ...(levels.price != null ? { price: levelText(levels.price) } : {}),
    ...(levels.stop != null ? { stop: levelText(levels.stop) } : {}),
    ...(levels.target != null ? { target: levelText(levels.target) } : {}),
    ...(levels.stop != null ? { sl: true } : {}),
    ...(levels.target != null ? { tp: true } : {}),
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
  // Limit; on Market while their row is on the ticket). A number left in
  // state without its row must
  // not be graded by the checks, bend the score's path or be drawn on the
  // analysis chart as if it were in force — and trade() sends exactly what
  // this draft holds, so it is not sent either.
  const tpOn = tpApplies(ticket);
  const slOn = slApplies(ticket);
  const draft: TradeDraft = useMemo(
    () => ({
      side: ticket.side,
      type: ticket.type,
      price: num(ticket.price),
      size: num(ticket.size),
      stop: slOn ? num(ticket.stop) : null,
      target: tpOn ? num(ticket.target) : null,
    }),
    [ticket, tpOn, slOn]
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

/** The high-risk notice as a CHIP on the leverage row, right after the
 *  leverage label: it takes no height of its own, and the row's two ends
 *  (the label at the left, Add TP / Add SL at the right) are held where they
 *  are, so it can come and go with the live check and nothing — the action
 *  button, the chips — ever moves. (It was a 92px box, then a 36px line of
 *  its own, then a chip over the slider's label row, which is gone.) With
 *  both Add buttons on the row there is room for its mark and count only
 *  (`compact`); the words come back once either has become a row. The whole
 *  notice opens ABOVE the row as an overlay — on hover, on keyboard focus and
 *  on a press (pinned), because a hover-only text cannot be reached on a
 *  phone or by keyboard. It is inside the ticket card (not a portal): it
 *  only ever covers the fields above the row, never the action button or a
 *  chip, and a press on it is swallowed. It draws the warnings it is given
 *  and words nothing itself: the chip's word is the warning's own first
 *  words.
 *  The caller's box must be `relative`: the panel is placed against it. */
function NoticeChip({ result, compact }: { result: CheckResult; compact: boolean }) {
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
          // The pseudo-element widens the press target upward only (never
          // down, where the next row is), and only as far as the row's own
          // top edge: the field above must stay pressable.
          "relative z-10 flex h-[18px] shrink-0 animate-sigma-overlay-in items-center gap-1 rounded-md border border-[#eab308]/30 bg-[#eab308]/[0.08] px-1.5 text-[10px] font-semibold leading-none text-[#eab308] before:absolute before:-top-[3px] before:bottom-0 before:left-0 before:right-0",
          FOCUS_RING
        )}
      >
        <TriangleAlert size={11} aria-hidden className="shrink-0" />
        {lead && !compact && <span className="whitespace-nowrap">{lead}</span>}
        {(count > 1 || !lead || compact) && <span className="tabular-nums">{lead && !compact ? `+${count - 1}` : count}</span>}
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

/** How long the action button stays locked AFTER the reply to a send has landed. With no
 *  review step, nothing else stands between a late second click and a second
 *  identical order: the second half of a double click can arrive after a fast
 *  reply (an OS double click may be ~500 ms apart). Longer than that, short
 *  enough that a deliberate second order is not held up. */
const REARM_MS = 800;
/** A menu on the ticket's top row: its trigger and, under it, a short list.
 *  Opened by a press, closed by a pick, Escape or a press anywhere else. An
 *  overlay: it takes no height. `items` with `soon` are what the engine
 *  cannot do yet — listed so the row is the mockup's, drawn as unavailable
 *  with the word "Soon", and inert: they are never a choice the ticket then
 *  ignores. */
function TicketMenu({
  label,
  trigger,
  items,
  align = "left",
  className,
}: {
  /** The menu's name for assistive technology. */
  label: string;
  /** The trigger's content and class (the tab's look, or a box). */
  trigger: { text: string; className: string; chevron: number };
  items: { text: string; picked?: boolean; soon?: boolean }[];
  align?: "left" | "right";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current?.contains(e.target as Node | null)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={rootRef} className={cn("relative shrink-0", className)}>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((o) => !o)}
        className={cn(trigger.className, FOCUS_RING)}
      >
        {trigger.text}
        <ChevronDown
          size={trigger.chevron}
          aria-hidden
          className={cn("shrink-0 text-[#8b938b] transition-transform duration-150", open && "rotate-180")}
        />
      </button>
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label={label}
          className={cn(
            "absolute top-[calc(100%+6px)] z-20 min-w-full animate-sigma-overlay-in rounded-xl border border-[#2c322c] bg-[#151815] p-1 shadow-[0_18px_48px_-12px_rgba(0,0,0,0.85)]",
            align === "right" ? "right-0" : "left-0"
          )}
        >
          {items.map((item) => (
            <button
              key={item.text}
              type="button"
              role="menuitemradio"
              aria-checked={item.picked === true}
              aria-disabled={item.soon || undefined}
              // A pick closes the menu. One that is not available yet does
              // nothing at all: it is not a choice.
              onClick={item.soon ? undefined : () => setOpen(false)}
              className={cn(
                "flex h-8 w-full items-center justify-between gap-3 whitespace-nowrap rounded-lg px-2.5 text-[12px] font-semibold",
                FOCUS_RING,
                item.soon ? "cursor-default text-[#646c64]" : "text-[#c9d1c9] hover:bg-[#1e221e] hover:text-white"
              )}
            >
              {item.text}
              {item.soon ? (
                <span className="rounded border border-[#232723] px-1 text-[9px] font-bold uppercase leading-[14px] tracking-wide text-[#8b938b]">
                  Soon
                </span>
              ) : item.picked ? (
                <Check size={14} aria-hidden className="shrink-0 text-[#4ade80]" />
              ) : null}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** A percentage as a level's row shows it: one decimal, the sign written
 *  out ("+2.9", "−2.0"). */
const signedPct = (pct: number) => `${pct > 0 ? "+" : pct < 0 ? "−" : ""}${Math.abs(pct).toFixed(1)}`;

/** ONE LEVEL'S ROW: Take Profit or Stop Loss, once it is added (the mockup's
 *  Round 7, item 3). Its tag, the price, the same price as a distance from
 *  the entry in percent, and a cross that removes it. The two boxes are one
 *  value: typing a price moves the percent and typing a percent sets the
 *  price (rounded as the venue takes it). A percent typed without a sign is
 *  taken on the level's own side — above the entry for a long's take profit,
 *  below it for its stop — and a typed sign is kept. While a box has focus
 *  it shows what was typed, not the value worked back from the other.
 *  Without `onRemove` (a Limit ticket, where both rows always stand) there
 *  is no cross, and its place is kept so the boxes line up on both types. */
function LevelRow({
  kind,
  value,
  entry,
  buy,
  invalid,
  round,
  onChange,
  onRemove,
}: {
  kind: "tp" | "sl";
  /** The price as typed (the ticket's field). */
  value: string;
  /** The ticket's entry: the mark, or the limit price. Null: none yet. */
  entry: number | null;
  buy: boolean;
  /** The level is on the wrong side of the entry. Drawn, and said to
   *  assistive technology; it blocks nothing. */
  invalid: boolean;
  /** The venue's rounding for a price on this market. */
  round: (price: number) => number;
  onChange: (price: string) => void;
  onRemove?: () => void;
}) {
  const name = kind === "tp" ? "take profit" : "stop loss";
  const price = num(value);
  const pct = price != null && entry != null && entry > 0 ? ((price - entry) / entry) * 100 : null;
  // What is being typed in the percent box, while it has focus.
  const [pctDraft, setPctDraft] = useState<string | null>(null);
  // The level's own side of the entry: +1 above it, −1 below.
  const own = (kind === "tp") === buy ? 1 : -1;
  const typePct = (raw: string) => {
    const text = raw.replace(/[^0-9.+\-−]/g, "");
    setPctDraft(text);
    const body = text.replace(/[+\-−]/g, "");
    const n = Number(body);
    if (body.trim() === "" || !Number.isFinite(n) || entry == null || !(entry > 0)) return;
    const sign = /^[-−]/.test(text) ? -1 : /^\+/.test(text) ? 1 : own;
    const next = round(entry * (1 + (sign * n) / 100));
    if (next > 0) onChange(levelText(next));
  };
  return (
    <div data-level-row={kind} className="mt-2 grid grid-cols-[22px_minmax(0,1fr)_76px_24px] items-center gap-2">
      <span className={cn("text-[11px] font-extrabold leading-[17px]", kind === "tp" ? "text-[#4ade80]" : "text-[#fb7185]")}>
        {kind === "tp" ? "TP" : "SL"}
      </span>
      <label className={cn(BOX, "h-8 gap-1 px-2", invalid && "border-[#fb7185]/70 focus-within:border-[#fb7185]")}>
        <span className="shrink-0 text-[12px] font-bold text-[#8b938b]">$</span>
        <input
          inputMode="decimal"
          aria-label={`${kind === "tp" ? "Take profit" : "Stop loss"} price`}
          aria-invalid={invalid || undefined}
          value={value}
          placeholder="Price"
          onChange={(e) => onChange(digitsAndPoint(e.target.value))}
          className={cn(BOX_INPUT, "text-[12px]")}
        />
      </label>
      <label className={cn(BOX, "h-8 gap-1 px-2")}>
        <input
          inputMode="decimal"
          aria-label={`${kind === "tp" ? "Take profit" : "Stop loss"}, percent from the price`}
          value={pctDraft ?? (pct != null ? signedPct(pct) : "")}
          placeholder="0.0"
          onFocus={() => setPctDraft(pct != null ? signedPct(pct) : "")}
          onBlur={() => setPctDraft(null)}
          onChange={(e) => typePct(e.target.value)}
          className={cn(BOX_INPUT, "text-right text-[12px]")}
        />
        <span className="shrink-0 text-[12px] font-bold text-[#8b938b]">%</span>
      </label>
      {onRemove ? (
        <button
          type="button"
          aria-label={`Remove the ${name}`}
          onClick={onRemove}
          className={cn("flex h-6 w-6 items-center justify-center rounded-lg text-[#8b938b] transition hover:text-white", FOCUS_RING)}
        >
          <X size={12} aria-hidden />
        </button>
      ) : (
        <span aria-hidden />
      )}
    </div>
  );
}

export function PerpsTicket({
  market,
  ticket,
  onTicket,
  testnet,
  analysis,
  maxAiSubscribed = true,
  tradable = true,
  className,
}: {
  testnet: Testnet;
  market: PerpMarket;
  /** False for a market the test network does not list (a builder venue's
   *  stock, or a coin only mainnet carries): the action button's slot holds a
   *  closed "Mainnet only", no size chip sends, and the leverage control
   *  sends nothing — the ticket behaves exactly as with execution off.
   *  Everything else (fields, checks, Max AI) works as on any market. */
  tradable?: boolean;
  ticket: TicketFields;
  onTicket: (t: TicketFields) => void;
  /** From usePerpsAnalysis, called once by the column. The ticket reads the
   *  draft and the check result from it and computes neither itself. */
  analysis: PerpsAnalysis;
  /** The subscription gate, decided by the tab (PerpsTab) and only passed
   *  through here. False: no Max AI output is rendered anywhere in the ticket.
   *  It never changes what the action button, the fields or the chips do. */
  maxAiSubscribed?: boolean;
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
  // trade yet. Then the action button's slot holds the ONE control that moves
  // it on — "Sign in", "Deposit" (no funds in the account yet; it opens the
  // Deposit sheet) or "Activate Trading" (also after an expiry; founder,
  // 2026-11-22) — and otherwise the action button stays, disabled. Once the
  // approvals are signed the slot is the action button again. Nothing else
  // changes, and no caption is added.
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

  // The high-risk notice follows the live check. It can: it is a chip on
  // the leverage row, so it changes no height anywhere.
  const hasNotice = maxAiLive && check.warnings.length > 0;
  // TAKE PROFIT / STOP LOSS. `draft` holds each only while it applies (its
  // row is on the ticket), and it is what trade() sends; the rows show the
  // same two numbers. A level on the wrong side of the entry is drawn as invalid and
  // nothing more: the server is what refuses it, and the button is not gated.
  const tpOn = tpApplies(ticket);
  const slOn = slApplies(ticket);
  const tpInvalid = draft.target != null && entry != null && (buy ? draft.target <= entry : draft.target >= entry);
  const slInvalid = draft.stop != null && entry != null && (buy ? draft.stop >= entry : draft.stop <= entry);
  const roundLevel = (price: number) => roundPrice(price, market.szDecimals);
  // THE SIZE AS A SHARE OF WHAT IS AVAILABLE to trade (the strip's
  // Available): what the slider and its percent box show, and what either
  // writes back into the Size field (ticketShare.ts). With nothing available
  // (or no account) there is no share to show or to set, and both rest.
  const available = testnet.state.account?.withdrawable ?? null;
  const canShare = available != null && available > 0;
  const share = canShare ? shareOfAvailable(draft.size, available) : null;
  const [shareDraft, setShareDraft] = useState<string | null>(null);
  const setShare = (pct: number) => {
    if (!canShare) return;
    set({ size: sizeForShare(pct, available) });
  };
  const ticker = tickerOf(market.coin);

  // THE ONLY CALLER OF testnet.place. It is run from the action button's
  // onClick and — only while instant buy is on — from a size chip's onClick,
  // which passes the chip's size as `sizeOverride` because the ticket's own
  // size has not re-rendered yet. It re-checks every guard itself rather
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
    // This market's position BEFORE the order (signed, in coin: negative is
    // a short), read before the send. A fill prompts for a thesis only when
    // the order opened a position or added to one — never when it reduced,
    // closed or flipped one. No account read yet: unknown, so it prompts
    // nothing (fillThesisPrompt.ts).
    const account = testnet.state.account;
    const priorSize = account ? (account.positions.find((p) => p.coin === market.coin)?.size ?? 0) : null;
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
      // THE POST-TRADE PROMPT (founder, 2026-12-11: every trade gets a toast
      // that opens Create Thesis pre-filled from it; before, a fill opened
      // the popup itself). Which fills prompt, and which of the order's
      // Take Profit and Stop Loss the position really carries, are
      // fillThesisPrompt.ts's to say: a market or limit order the venue
      // FILLED, sent by the action button, on the signed-in tester's own
      // account, that opened or added to a position. The figures are the
      // venue's own answer and for display; the server re-reads the fill by
      // its order id before anything is posted.
      // (`buy` is this render's ticket.side, the side the order was sent with.)
      const prompt = fillThesisPrompt({
        ok: r.ok,
        order: r.order as OrderResult | undefined,
        coin: market.coin,
        buy,
        fromActionButton: sizeOverride === undefined,
        ownAccount: testnet.tester != null,
        priorSize,
        takeProfit: draft.target ?? null,
        stopLoss: draft.stop ?? null,
      });
      if (prompt) {
        // The leverage is the venue's figure or nothing: the open position's
        // when the order added to one, else the account's setting for this
        // market, asked for now. It is asked for OFF the send's path: the
        // result line above is already set, the cool-down below does not wait
        // for it, and nothing in it can reach the catch below, which would
        // call a filled order "not known".
        const coin = market.coin;
        const held = account?.positions.find((p) => p.coin === coin)?.leverage.value;
        const readLeverage = testnet.readLeverage;
        void fillLeverage(held, () => readLeverage(coin)).then((leverage) =>
          promptThesisFromTrade({ ...prompt, leverage })
        );
      }
    } catch {
      // The request itself failed, so there is no answer either way. Saying
      // "not placed" here would be a guess.
      setResult({
        ok: false,
        text: "No reply from Sigma, so it is not known whether the order was placed. The Orders and History tabs under the chart list open orders and fills.",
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

  // The gap between the card's groups: 16px, at every window size (it was
  // 8px on a window 860px tall or less until the page scaled by height).
  const GROUP = "mt-4";
  return (
    <div className={className}>
      {/* THE TOP ROW: the order type as tabs, a line under the one in use,
          with the margin mode beside them. Nothing is above it, and it never
          changes height. Market first: it is the default. */}
      <div className="flex items-center gap-2">
        <div role="group" aria-label="Order type" className="flex h-8 min-w-0 flex-1 items-center gap-4">
          {(["market", "limit"] as const).map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={ticket.type === t}
              onClick={() => set({ type: t })}
              className={cn(
                "h-8 border-b-2 pt-0.5 text-[13px] font-bold capitalize leading-5 transition-colors duration-150",
                FOCUS_RING,
                ticket.type === t ? "border-white text-white" : "border-transparent text-[#8b938b] hover:text-white"
              )}
            >
              {t}
            </button>
          ))}
          {/* Pro's order types are not ones the engine can place yet, so
              each is listed as unavailable and none can be picked. */}
          <TicketMenu
            label="Pro order types"
            trigger={{
              text: "Pro",
              chevron: 12,
              className:
                "flex h-8 items-center gap-0.5 border-b-2 border-transparent pt-0.5 text-[13px] font-bold leading-5 text-[#8b938b] transition-colors duration-150 hover:text-white",
            }}
            items={[
              { text: "TWAP", soon: true },
              { text: "Trailing Stop", soon: true },
              { text: "Scale", soon: true },
            ]}
          />
        </div>
        {/* The margin mode. Every order here is on cross margin (the engine
            sets leverage as cross and refuses a market held on isolated),
            so Cross is what it says and Isolated is listed as unavailable. */}
        <TicketMenu
          label="Margin mode"
          align="right"
          className="w-[98px]"
          trigger={{
            text: "Cross",
            chevron: 14,
            className:
              "flex h-8 w-full items-center justify-between rounded-xl border border-[#232723] bg-[#1e221e] pl-2.5 pr-2 text-[12px] font-bold text-white",
          }}
          items={[{ text: "Cross", picked: true }, { text: "Isolated", soon: true }]}
        />
      </div>

      {/* The side. The stored values stay "buy" / "sell" (the venue's words,
          and what the server takes); the ticket calls them Long and Short.
          The one picked is tinted in its own colour, see-through; the other
          is the plain tile. */}
      <div className={cn(GROUP, "grid grid-cols-2 gap-2")}>
        {(["buy", "sell"] as const).map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={ticket.side === s}
            onClick={() => set({ side: s })}
            className={cn(
              // 40px tall under the tab's `lg`, where it is a touch target.
              "h-9 rounded-xl text-[14px] font-bold transition-colors duration-150 max-lg:h-10",
              FOCUS_RING,
              ticket.side === s
                ? s === "buy"
                  ? "bg-[#4ade80]/[0.14] text-[#4ade80]"
                  : "bg-[#fb7185]/[0.14] text-[#fb7185]"
                : "bg-[#1e221e] text-[#8b938b] hover:text-white"
            )}
          >
            {s === "buy" ? "Long" : "Short"}
          </button>
        ))}
      </div>

      {/* Plain inputs, deliberately NOT inside a form: pressing Enter in a
          field must never send an order. Every value lives in the ticket's
          state, not in the inputs, so the amount carries over and the limit
          price comes back when Limit is chosen again. */}
      <div className={GROUP}>
        {/* KEYED BY WHAT THEY HOLD: without the keys React could reuse one
            input for the price and the size, and a caret left in it when
            the type is changed from outside (the analysis levels' "use")
            would be typing a size into a price. */}
        {ticket.type === "limit" && (
          <label key="price" className={cn(BOX, "mb-2 h-9 gap-2 px-3")}>
            <span className="shrink-0 text-[12px] font-semibold text-[#8b938b]">Price</span>
            <input
              inputMode="decimal"
              aria-label="Limit price in dollars"
              value={ticket.price}
              placeholder="0.00"
              onChange={(e) => set({ price: digitsAndPoint(e.target.value) })}
              className={cn(BOX_INPUT, "text-right text-[13px]")}
            />
            <span className="shrink-0 text-[12px] font-bold text-[#c9d1c9]">USD</span>
          </label>
        )}
        {/* SIZE: the position's size in dollars, the number that is sent.
            The mockup's row, reading "Size" where it draws "Margin": see WHAT
            SHAPES AND SENDS AN ORDER above. */}
        <label key="size" className={cn(BOX, "h-9 gap-2 px-3")}>
          <span className="shrink-0 text-[12px] font-semibold text-[#8b938b]">Size</span>
          <input
            inputMode="decimal"
            aria-label="Size in dollars"
            value={ticket.size}
            placeholder="0.00"
            onChange={(e) => set({ size: digitsAndPoint(e.target.value) })}
            className={cn(BOX_INPUT, "text-right text-[13px]")}
          />
          <span className="shrink-0 text-[12px] font-bold text-[#c9d1c9]">USD</span>
        </label>
        {/* The same amount as a share of what is available to trade (the
            strip's Available): the slider and its box are one value, and
            moving either fills the Size field above; neither sends. The
            range input is the real control and is transparent; the track,
            the fill and the thumb are drawn under it. With nothing available
            both are drawn at rest and take no input. */}
        <div className="mt-2 grid grid-cols-[minmax(0,1fr)_64px] gap-2">
          <div className={cn("relative h-8 rounded-lg border border-[#232723] bg-[#1e221e]", !canShare && "opacity-60")}>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              disabled={!canShare}
              value={share != null ? Math.min(100, Math.max(0, Math.round(share))) : 0}
              aria-label="Size as a share of what is available"
              aria-valuetext={share != null ? `${Math.round(share)} percent` : "not set"}
              onChange={(e) => setShare(Number(e.target.value))}
              className="peer absolute inset-0 z-10 m-0 h-full w-full cursor-pointer touch-pan-y appearance-none bg-transparent opacity-0 disabled:cursor-default [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-1 [&::-moz-range-thumb]:border-0 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-1 [&::-webkit-slider-thumb]:appearance-none"
            />
            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 left-0 rounded-l-[4px] bg-[#4ade80]/[0.14]"
              style={{ width: `${share != null ? Math.min(100, Math.max(0, share)) : 0}%` }}
            />
            {[25, 50, 75].map((t) => (
              <span
                key={t}
                aria-hidden
                className="pointer-events-none absolute top-1/2 -mt-[3px] h-1.5 w-px bg-[#3a413a]"
                style={{ left: `${t}%` }}
              />
            ))}
            <span
              aria-hidden
              className={cn(
                "pointer-events-none absolute top-[7px] -ml-0.5 h-4 w-1 rounded-sm peer-focus-visible:ring-2 peer-focus-visible:ring-white",
                canShare ? "bg-[#4ade80]" : "bg-[#8b938b]"
              )}
              style={{ left: `clamp(2px, ${share != null ? Math.min(100, Math.max(0, share)) : 0}%, calc(100% - 2px))` }}
            />
          </div>
          <label className={cn(BOX, "h-8 gap-1 px-2", !canShare && "opacity-60")}>
            <input
              inputMode="decimal"
              disabled={!canShare}
              aria-label="Size as a percent of what is available"
              value={shareDraft ?? (share != null ? String(Math.round(share)) : "")}
              placeholder="0"
              onFocus={() => setShareDraft(share != null ? String(Math.round(share)) : "")}
              onBlur={() => setShareDraft(null)}
              onChange={(e) => {
                const text = digitsAndPoint(e.target.value);
                setShareDraft(text);
                if (text.trim() !== "") setShare(Number(text));
              }}
              className={cn(BOX_INPUT, "text-right text-[12px]")}
            />
            <span className="shrink-0 text-[12px] font-bold text-[#8b938b]">%</span>
          </label>
        </div>
      </div>

      {/* LEVERAGE, then Add TP and Add SL. The label shows the multiple in
          use and opens the leverage control under it (an overlay: it takes
          no height). The control sets the account's leverage for this market
          by itself, after the user lets go of it; trade() does not wait for
          it. `relative`: the high-risk notice's panel is placed against this
          row and opens over the fields above it, never over the action
          button or a chip. A non-subscriber, and Max AI off, get no notice.
          Each Add button is on a MARKET ticket only, and only until its level
          is added: the level's own row, under this one, then carries the
          cross that takes it off again. A Limit ticket has both rows always
          and neither button. */}
      <div className={cn(GROUP, "relative flex h-6 items-center justify-between gap-2")}>
        <div className="flex min-w-0 items-center gap-2">
          <LeverageSlider coin={market.coin} maxLeverage={market.maxLeverage} testnet={sliderTestnet} />
          {hasNotice && <NoticeChip result={check} compact={!tpOn && !slOn} />}
        </div>
        <div className="flex shrink-0 items-center gap-3.5">
          {ticket.type === "market" && !tpOn && (
            <button
              type="button"
              data-add-level="tp"
              onClick={() => set({ tp: true })}
              className={cn("flex h-6 items-center gap-1 rounded-md text-[12px] font-semibold text-[#c9d1c9] transition hover:text-white", FOCUS_RING)}
            >
              <Plus size={12} aria-hidden className="text-[#8b938b]" />
              Add TP
            </button>
          )}
          {ticket.type === "market" && !slOn && (
            <button
              type="button"
              data-add-level="sl"
              onClick={() => set({ sl: true })}
              className={cn("flex h-6 items-center gap-1 rounded-md text-[12px] font-semibold text-[#c9d1c9] transition hover:text-white", FOCUS_RING)}
            >
              <Plus size={12} aria-hidden className="text-[#8b938b]" />
              Add SL
            </button>
          )}
        </div>
      </div>
      {tpOn && (
        <LevelRow
          kind="tp"
          value={ticket.target}
          entry={entry ?? null}
          buy={buy}
          invalid={tpInvalid}
          round={roundLevel}
          onChange={(v) => set({ target: v })}
          // Taking the row off keeps what was typed, as closing the pill did.
          onRemove={ticket.type === "market" ? () => set({ tp: false }) : undefined}
        />
      )}
      {slOn && (
        <LevelRow
          kind="sl"
          value={ticket.stop}
          entry={entry ?? null}
          buy={buy}
          invalid={slInvalid}
          round={roundLevel}
          onChange={(v) => set({ stop: v })}
          onRemove={ticket.type === "market" ? () => set({ sl: false }) : undefined}
        />
      )}

      {/* THE ACTION BUTTON, and beside it the quick-buy bolt, the same
          height. The button names the side and the market, in the side's
          colour, see-through ("Long BTC" / "Short BTC": the mockup's P0-1;
          it read "Place Order" in every state from 2026-11-21). The bolt
          only opens the quick-buy settings; it is a sibling of the button,
          never inside it, and it can never send. Nothing about the checks or
          the score disables or delays the button.
          The wrapper around this row and the chips only groups the two
          things that can send; it has no handlers. */}
      {depositOpen && <FundsSheet testnet={testnet} mode="deposit" onClose={closeDeposit} />}
      <div className={GROUP} data-senders>
      <div className="grid grid-cols-[minmax(0,1fr)_40px] gap-2">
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
              "h-10 min-w-0 rounded-xl px-2 text-[14px] font-extrabold transition",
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
          data-order-button={buy ? "long" : "short"}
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
          className={cn(
            "h-10 min-w-0 rounded-xl px-2 text-[14px] font-extrabold transition",
            FOCUS_RING,
            !sendable
              ? "bg-[#232723] text-[#8b938b]"
              : buy
                ? "bg-[#4ade80]/60 text-black hover:bg-[#4ade80]/75"
                : "bg-[#fb7185]/60 text-black hover:bg-[#fb7185]/75"
          )}
        >
          {/* The side and the market, in every state. Why it is greyed out
              is carried by the Account card, never by a caption. */}
          {buy ? "Long" : "Short"} {ticker}
        </button>
        )}
        {/* The bolt is drawn at the action button's height. */}
        <QuickBuyButton className="h-10 w-10" />
      </div>

      {/* Quick sizes, under the action button, from the quick-buy presets.
          Kept clear of the button and drawn as a faint green fill, clearly
          lighter than it, so the two are distinct targets.
          INSTANT BUY OFF (the default): a chip ONLY fills the size field — the
          same setter the input uses — and trade() is not called.
          INSTANT BUY ON: the chip sets the size and calls the SAME trade()
          as the action button, with the chip's size. Every guard in trade()
          applies (the synchronous lock, the cool-down, canSend), a burst or a
          held key sends once, and nothing is sent unless the ticket would be
          sendable with that size. The chip then carries a bolt and its name
          says it sends, so it never looks like one that only fills. */}
      <div className={cn(GROUP, "grid grid-cols-4 gap-1.5")} role="group" aria-label={chipSends ? "Quick sizes. Instant buy is on." : "Quick sizes"}>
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
                // the action button (a keyboard press reports 0 and goes through).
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
                "flex h-7 min-w-0 items-center justify-center gap-0.5 rounded-lg bg-green-500/[0.16] px-1 text-[12px] font-bold tabular-nums text-green-300 transition-colors duration-150 hover:bg-green-500/[0.24] max-lg:h-10",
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
          className={cn("mt-2 text-[12px] font-semibold", line.ok ? "text-white" : "text-[#fb7185]")}
        >
          {line.text}
        </p>
      )}
      {/* NO CAPTION HERE. Nothing is written under the action button or the
          chips: no "sends to", no "no confirmation" line, no helper text. The
          Account card already says whether trading is on. Do not re-add one
          when editing this component. */}
    </div>
  );
}
