"use client";
// Sigma Perps — the body of the Sigma Terminal's Perps tab: live TEST-NETWORK
// markets, candles, order book, funding and open interest, with the Max AI
// core (overlay, signals rail, pre-trade checks) running on the real candles.
// Nothing here touches a wallet or signs; the ticket's trade() is the only
// path to the testnet order route (one click, no review step).
// THE TOP STRIP carries the market figures (oracle, 24h volume, open interest,
// funding) and, after them in the same cells, the account's three (founder,
// 2026-11-21): what is available to trade, the position in the market on
// screen and its PNL. From the grid's breakpoint up the seven are equal
// tracks across everything to the right of the lead, so the strip uses the
// whole width of the page. The Testnet badge and a balance BUTTON were removed from the strip
// earlier the same day; that button was also the door to the account menu
// (open orders with their Cancel, fills, the kill switch and Resume), which
// was MOVED, not removed — its trigger is an icon button in the order
// ticket's title row (AccountMenu.tsx), and it shows a halt on itself.
// THE MIDDLE COLUMN is the chart card, which keeps the column's full height,
// and — only while a position is open — the Positions section under it
// (PositionCards.tsx), built like the Signals card (founder, 2026-11-22): a
// header on the shared baseline ("Positions", the count, Close All, the
// chevron), closed by default, whose cards open DOWNWARD past the baseline
// and are reached by the middle column's own scroll (useMiddleColumn).
// THE RIGHT-HAND COLUMN IS BOTTOM-ANCHORED from the grid's breakpoint up
// (founder, 2026-11-21): it is exactly as tall as the other two columns, and
// with the Signals card closed it has nothing to scroll. The order book is
// the one flexible card — it takes all the height the ticket and the Signals
// header leave and shows as many rows as fit (OrderBook.tsx), and is hidden
// whole when not one row a side fits — so the Signals header's bottom edge
// is the column's, level with the market list and the chart. A ticket that
// gets taller (Limit, the TP / SL fields) grows UPWARD into the book: Place
// Order, the chips and the Signals header stay where they are.
// THE SIGNALS CARD OPENS DOWNWARD, PAST THAT BASELINE (founder, 2026-11-21):
// its body takes no height in the stack (SignalsCard.tsx), so the book keeps
// its rows, the ticket and the Signals header do not move, and the column —
// alone; the page and the other two columns do not grow — scrolls down to
// the rest of the body, with a thin scrollbar in the page's right padding,
// beside the cards (it narrows nothing). The ticket's upward growth is the
// same while the column is scrolled, because the stack's height is still the
// column's. Closing the card puts the column back at its top.
// ON A WINDOW TOO SHORT for the ticket and the Signals header together (the
// book has nothing left to give) the stack is taller than the column, and the
// column is kept scrolled to the stack's BOTTOM: the growth still leaves by
// the column's top, and Place Order, the chips and the Signals header still
// do not move (useHoldPressedStill).
// The right-hand column reads, top to bottom: order book; order ticket (the
// check button that runs the score, the Confidence wheel and the market-read
// badge; the controls; Place Order with the quick-buy bolt; size chips — and
// the card ends there); the Signals card, the column's ONE dropdown (founder,
// 2026-11-21): its header holds the Max AI switch, and its body is the
// analysis chart, the liquidation card at full size, then one-line
// dropdown rows closed by default (signal metrics, patterns, prediction
// markets, scheduled catalysts), then the checks line directly above the
// market-analysis block. Nothing follows it: the automated orders card was
// removed from this tab (founder, 2026-11-21). Its
// surfaces are the SAME house two-tone ones as the first two columns (a warm
// charcoal was tried and reverted; columnTheme.ts).
// THE TIMEFRAME is a box in the chart's corner row, right after the chart
// tools (founder, 2026-12-06; ChartTimeframeBox.tsx): its menu lists the
// venue's seven intervals and ends with LIVE, and the chart opens on 5m. The
// row of buttons it replaced sat under the chart; without it the chart runs
// down to the foot of its card, the time axis its last strip. LIVE is
// one-minute candles with the chart in its live mode. Everything keyed on
// the candle interval (pattern detection, the analysis levels) treats LIVE
// as 1m.
// PRICE | FUNDING (founder, 2026-12-06; FundingView.tsx): a switch at the
// right of the chart's header swaps the chart for the market's funding rate,
// one green line with a timeframe of its own (1h, 8h, 1d). A pick in the
// chart's timeframe box moves that timeframe to the one that goes with the
// candles; a pick in the funding view's own row changes the funding view
// alone.
// The live price is mounted ONCE per market, in <LiveFeed> (useLivePrice),
// and handed to the main chart, to the chart's P&L chip and down to the
// ticket's analysis: a
// second mount would open a second set of subscriptions. It is a component
// and not a hook in the tab body so a tick does not re-render the whole tab.
// It must compute the pre-trade analysis once (TicketStack) so the wheel, the
// checks line and the Signals card's body cannot disagree. `maxAiSubscribed` is the
// single place the Max AI subscription gate is decided; nothing below reads
// billing itself, and the gate never touches Place Order. User-facing copy never
// names the venue; it keeps "testnet" / "test network" so nobody takes this
// for real.
// BELOW THE GRID'S ONE BREAKPOINT (Tailwind `lg`, 1024px) the tab is a single
// column and the sequence changes (founder, 2026-11-21): chart, order ticket,
// order book, then Signals as on desktop. The top strip is three fixed lines
// there (lead, market figures, account). The market list is not in the flow there (it is hidden under `lg`,
// as it always was). Only the SEQUENCE of the ticket and the book changes:
// they are two keyed elements rendered in the other order there (so focus
// order follows the screen, and neither remounts; see useSingleColumn). The
// Signals body is one element at one place in the column at every
// width, so there is never a second instance of its charts and hooks.
// NO DESIGN SWITCHER is mounted here (founder, 2026-11-21): the layout is
// locked to the Dial, and nothing in this tab reads the `?maxv` choice. The
// switcher and the other layouts live on under /max-ai-preview only.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import { ChevronDown } from "lucide-react";
import { createPortal } from "react-dom";
import {
  getPerpsSidebar,
  getPerpsSidebarServer,
  registerPerpsShell,
  subscribePerpsSidebar,
} from "@/components/nav/perpsSidebar";
import { cn, formatCompactUsd } from "@/features/max-ai/host";
import { CARD, MICRO } from "@/features/max-ai/tokens";
import { fmtPrice } from "@/features/max-ai/format";
import type { Detection, MaxAiStatus } from "@/features/max-ai/types";
import { MaxAiProvider, useMaxAi } from "@/features/max-ai/core/MaxAiProvider";
import { detectPatterns } from "@/features/max-ai/core/patterns";
import { useMacro } from "@/features/max-ai/macro/useMacro";
import { INTERVAL_MS } from "./hl/client";
import type { LiqExchange, LiqTotals, MacroFeed } from "@/features/max-ai/core/analysisTypes";
import type { MacroState } from "@/features/max-ai/macro/useMacro";
import type { Bar } from "@/features/max-ai/types";
import { ChartStage } from "@/features/max-ai/standalone/ChartStage";
import { ConfidenceOverlayLayer } from "@/features/max-ai/standalone/ConfidenceOverlay";
import { ThesisBubblesLayer } from "./ThesisBubblesLayer";
import { CONFIDENCE_CHIPS_W, ConfidenceChartControls } from "./ChartConfidenceChips";
import { useChartRowRoom } from "@/features/max-ai/standalone/chartRowRoom";
import type { ChartLiquidations } from "@/features/max-ai/standalone/LiquidationUnderlay";
import { chooseChartClusters, holdChartMark } from "@/features/max-ai/standalone/liquidationChart";
import { INTERVALS, type Book, type CandleInterval, type Interval, type PerpMarket } from "./hl/client";
import {
  DEFAULT_CONFIDENCE_TF,
  HIGHER_TF,
  HTF_BARS,
  TF_BARS,
  type ConfidenceTf,
} from "@/features/max-ai/confidence/timeframes";
import { useBook, useCandles, useMainnetMarketContext, usePerpMarkets, usePerpUniverse } from "./hooks";
import { BUBBLE_COINS, MarketList, type ListMarket } from "./MarketList";
import { tickerOf } from "./marketNames";
import { ExpandBookButton, OrderBook } from "./OrderBook";
import {
  EMPTY_TICKET,
  PerpsTicket,
  usePerpsAnalysis,
  withTicketLevels,
  type TicketFields,
} from "./PerpsTicket";
import { AnalysisLevelsBox } from "@/features/max-ai/core/AnalysisLevelsBox";
import { computeAnalysisLevels, snapAnalysisLevels } from "@/features/max-ai/core/analysisLevels";
import { MAX_AI_SUGGESTED_LEVELS } from "@/features/max-ai/flags";
import { roundPrice } from "./hl/rounding";
import { COLUMN_BUTTON, FOCUS_RING, SECTION_TITLE, usePersistedOpen } from "./SidebarSection";
import { SIGNALS_OPEN_KEY, SignalsCard } from "./SignalsCard";
import { AccountMenu } from "./AccountMenu";
import { POSITIONS_OPEN_KEY, PositionCards, known, signedUsd, usd } from "./PositionCards";
import { CHART_POSITION_CHIPS_W, ChartPositionChips } from "./ChartPositionChips";
import { ChartTimeframeBox } from "./ChartTimeframeBox";
import { CHART_VIEW_SWITCH_W, ChartViewSwitch, FundingView, type ChartViewKind } from "./FundingView";
import { fundingFrameFor, type FundingFrame } from "./funding";
import { setPerpsTicker } from "@/components/nav/perpsTicker";
import { change24hText, headerPnl } from "./headerPnl";
import { COLUMN_CARD } from "./columnTheme";
import { MAXAI_SUBSCRIPTION_NOTE_ID, MaxAiChecksLine, MaxAiSections } from "./MaxAiAdvanced";
import { readQuickBuy } from "./QuickBuy";
import { useLivePrice, type LivePriceFeed } from "./useLivePrice";
import { type Testnet, type TestnetAccount } from "./useTestnet";
import { useActivePerps } from "./useActivePerps";

const COIN_KEY = "sigma:perps:coin";
/** The timeframe box's menu: the venue's candle intervals, then LIVE. LIVE
 *  is not a candle interval of its own — it is one-minute candles drawn in
 *  the chart's live mode. */
type Timeframe = Interval | "LIVE" | "1M";
const TIMEFRAMES: readonly Timeframe[] = [...INTERVALS, "LIVE"];
const LIVE_INTERVAL: Interval = "1m";
/** The markets whose prices the Terminal's bottom bar carries on this tab. */
const TICKER_COINS = ["BTC", "ETH", "HYPE", "SOL"] as const;
/** The chart's own candle window. Never shorter than the score's windows:
 *  when the chart is on the Confidence timeframe or its higher timeframe, its
 *  candles stand in for the score's own feed (useClosedBars trims them to
 *  TF_BARS / HTF_BARS), so a longer score window must not make moving the
 *  chart change the score. */
const CHART_BARS = Math.max(240, TF_BARS, HTF_BARS);
/** The detector needs this many closed candles before it can run. */
const PATTERN_MIN_BARS = 60;
/** What a non-subscriber's Max AI provider is given. One stable array, so the
 *  provider's memo does not see a new list on every render. */
const NO_DETECTIONS: Detection[] = [];

/** A feed's CLOSED candles, with an identity that changes only when a candle
 *  closes. The venue sends no candle for an interval with no trade yet, so on
 *  a quiet market the last bar is already closed — it is dropped only while
 *  its interval is still running. The last closed bar's own values are in the
 *  key: its final update can land just after it is first treated as closed,
 *  and must not be frozen out.
 *  `limit`: at most this many, the newest. A feed grows by a candle each
 *  interval for as long as the page is open, and the score must read the same
 *  window whichever feed its candles come from (the chart's own, when the
 *  chart is on that timeframe, or a read of their own). */
function useClosedBars(bars: Bar[], interval: CandleInterval, coin: string, limit = Infinity): Bar[] {
  const last = bars[bars.length - 1];
  const forming = last != null && Date.now() / 1000 < last.time + INTERVAL_MS[interval] / 1000;
  const count = bars.length - (forming ? 1 : 0);
  const lc = bars[count - 1];
  const key = `${coin}:${interval}:${count}:${limit}:${lc?.time ?? 0}:${lc?.close ?? 0}:${lc?.high ?? 0}:${lc?.low ?? 0}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on closed candles, not on every tick
  return useMemo(() => bars.slice(Math.max(0, count - limit), count), [key]);
}

// The grid's own breakpoint, as a media query: Tailwind's `lg` is
// (min-width: 1024px), so "single column" is exactly that query NOT matching —
// the same line the `lg:` / `max-lg:` classes below switch on, never a second
// breakpoint.
const DESKTOP_QUERY = "(min-width: 1024px)";
const subscribeDesktop = (onChange: () => void) => {
  const mq = window.matchMedia(DESKTOP_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
};
const isSingleColumn = () => !window.matchMedia(DESKTOP_QUERY).matches;
// The server (and the hydrating first paint) always gets the desktop layout,
// so the two renders match; the single-column placement applies right after.
const singleColumnOnServer = () => false;
/** True while the tab is laid out as one column (under the grid's `lg`). */
function useSingleColumn(): boolean {
  return useSyncExternalStore(subscribeDesktop, isSingleColumn, singleColumnOnServer);
}

/** The longest the ticket takes no pointer input after a press on the Signals
 *  header put the column back at its top: longer than a double-click. */
const SETTLE_MS = 700;
/** A pointer that has travelled this far from that press is no longer the
 *  second half of a double-click: it was moved on purpose, and the ticket
 *  takes input again at once. */
const SETTLE_MOVE_PX = 6;

/** ORDER SAFETY, wherever the column scrolls: under the grid's breakpoint
 *  (where the pane — the grid — scrolls, the column in its flow, after the
 *  chart and the Positions section) and from it up
 *  while the Signals card is open (its body is below the column's baseline).
 *  Either way the Signals body sits
 *  further down the column than Place Order and the chips, so a press that
 *  makes it shorter (closing a dropdown row or a disclosure in it,
 *  dismissing the levels box; under the breakpoint also collapsing the card
 *  or switching Max AI off) can leave the column's
 *  scroller with less to scroll than it is scrolled: the browser clamps
 *  scrollTop and everything above slides DOWN — on a tall window far enough
 *  to put Place Order or a size chip under the pointer that just pressed, where a
 *  second tap would send. So a press may never cost the column scroll
 *  position: scrollTop is read before the press is handled and again before
 *  the next paint, and if the browser took some away it is put back, with the
 *  trailing spacer grown by exactly what the scroller lacks. The spacer is
 *  given back as the reader scrolls up (or as content grows again), so it is
 *  never a standing gap.
 *  THE ONE EXCEPTION, from the breakpoint up: a press on the Signals header
 *  that takes the body away (collapsing the card, switching Max AI off).
 *  The column then has nothing under its baseline and goes back to its top,
 *  clean, with no spacer — which slides the header down from under the
 *  pointer and brings the ticket's chips or Place Order to where it was. So
 *  from that press, for SETTLE_MS, the ticket card takes no pointer input
 *  (`data-settling` on the scroller; the card's class in TicketStack reads
 *  it): the second half of a double-click lands on nothing. It is set in
 *  the press itself, before anything has moved, and ends as soon as the
 *  pointer is moved away from where it pressed (a deliberate move to the
 *  ticket is not swallowed), or after SETTLE_MS. With the column at its
 *  resting position nothing moves and nothing is shielded.
 *  THE RESTING POSITION is the column's top wherever the stack fits the
 *  column, which is every window the book has a row in. Where the ticket and
 *  the Signals header alone are taller than the column (a window under about
 *  670px high, less with a Limit ticket) it is the stack's BOTTOM: the column
 *  is kept scrolled by exactly what the stack overflows, so the Signals
 *  header stays on the baseline and the overflow leaves by the column's top.
 *  A ticket that grows there (Limit, the TP / SL fields) would otherwise
 *  grow DOWNWARD, sliding Place Order and the chips under the pointer that
 *  pressed; so a press in the ticket is followed the same way as one below
 *  it — the Signals header's place on screen is read before the press is
 *  handled and again before the next paint, and the column is scrolled by
 *  whatever the header moved. Where the stack fits, the header never moves
 *  and this does nothing. That is the ONE thing done for a press inside the
 *  ticket card: scroll position only.
 *  The second read is in an animation frame or a zero timer, whichever is first (see below), NOT in a React commit of this
 *  component: for a real click the browser runs microtasks between listeners,
 *  so anything this hook rendered from its own listener committed BEFORE
 *  React had handled the press, saw nothing moved and stood down (only
 *  script-driven clicks passed). A frame callback runs after every commit the
 *  press causes, in whichever component, and before anything is painted.
 *  Presses inside the order ticket card get the scroll hold above and
 *  nothing else: no spacer, no shield, nothing about Place Order's own
 *  surroundings is changed from here.
 *  Returns the ref for that spacer, which must be the LAST thing the
 *  scroller (`[data-perps-column]`) holds: the Signals card's `tail`. */
function useHoldPressedStill() {
  const spacerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const spacer = spacerRef.current;
    // The spacer is the last child of the column's stack; the stack's parent
    // is the column. From `lg` the column is the scroller; under it the
    // column is in the pane's flow and the PANE (the grid, `data-perps-pane`)
    // scrolls — the spacer is then the last thing the pane holds, since the
    // column is the grid's last box.
    const scroller = spacer?.closest<HTMLElement>("[data-perps-column]");
    const pane = spacer?.closest<HTMLElement>("[data-perps-pane]");
    const stack = spacer?.closest<HTMLElement>("[data-perps-stack]");
    if (!spacer || !scroller || !pane || !stack) return;
    /** What scrolls right now: the column from `lg`, the pane under it. */
    const scrollerNow = () => (isSingleColumn() ? pane : scroller);
    let pad = 0;
    let frame = 0;
    let timer = 0;
    let holdFrame = 0;
    let holdTimer = 0;
    let shield = 0;
    /** What the stack overflowed the column by when it was last looked at. */
    let lastOver = 0;

    /** How much taller the stack is than the column: the resting scroll
     *  position. Zero wherever the stack fits, and under the breakpoint,
     *  where the column scrolls from its top. */
    const over = () => {
      if (isSingleColumn()) return 0;
      const by = stack.getBoundingClientRect().height - scroller.getBoundingClientRect().height;
      return by > 0.5 ? by : 0;
    };
    /** Follow a change in that overflow nothing here was told about (the
     *  window resized, the first layout, a ticket that changed height
     *  without a press): the column is scrolled by the change, so a column
     *  at rest stays at rest. A press has already been followed by the time
     *  this runs, and then there is no change left. */
    const followOver = () => {
      const now = over();
      const delta = now - lastOver;
      lastOver = now;
      if (delta !== 0 && !isSingleColumn()) scroller.scrollTop += delta;
    };
    const headerTop = () => scroller.querySelector("[data-signals-header]")?.getBoundingClientRect().top ?? null;

    const endShield = () => {
      window.clearTimeout(shield);
      window.removeEventListener("pointermove", onShieldMove, true);
      scroller.removeAttribute("data-settling");
    };
    let pressX = 0;
    let pressY = 0;
    function onShieldMove(e: PointerEvent) {
      if (Math.hypot(e.clientX - pressX, e.clientY - pressY) > SETTLE_MOVE_PX) endShield();
    }

    /** Give back as much of the spacer as can go without moving anything. */
    const giveBack = () => {
      if (pad <= 0) return;
      const sc = scrollerNow();
      const room = Math.floor(sc.scrollHeight - sc.clientHeight - sc.scrollTop);
      if (room <= 0) return;
      pad = Math.max(0, pad - room);
      spacer.style.height = `${pad}px`;
    };

    // Capture phase on the scroller: this runs before React's own handler for
    // the same press, so what is read here is from before anything changed.
    // A keyboard press on a button arrives as a click too; `change` is for
    // the controls that do not click.
    const onPress = (e: Event) => {
      // Listened for on the pane, so that under `lg` a press in the middle
      // column (the Positions header, a card's editor) is held too: it is
      // in the same scroller there. From `lg` only the column's own presses
      // are this hook's; the middle column has its own (useMiddleColumn).
      if (!isSingleColumn() && !(e.target instanceof Node && scroller.contains(e.target))) return;
      if (e.target instanceof Element && e.target.closest("[data-ticket-card]")) {
        // Scroll position only: see THE RESTING POSITION above.
        if (isSingleColumn()) return;
        const top = headerTop();
        if (top == null) return;
        cancelAnimationFrame(holdFrame);
        window.clearTimeout(holdTimer);
        const hold = () => {
          // Once: see `settle` below.
          cancelAnimationFrame(holdFrame);
          window.clearTimeout(holdTimer);
          const now = headerTop();
          // Reading the header's place lays the column out, so a clamp has
          // happened by now and is part of what is measured.
          if (now != null && Math.abs(now - top) > 0.5) scroller.scrollTop += now - top;
          lastOver = over();
        };
        holdFrame = requestAnimationFrame(hold);
        holdTimer = window.setTimeout(hold, 0);
        return;
      }
      if (e.type !== "click") return;
      // Read once, at the press: the press cannot change the breakpoint.
      const sc = scrollerNow();
      const before = sc.scrollTop;
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      // The exception: see above. Decided here, in the press, from what is
      // on screen before React has handled it.
      const closing =
        before > lastOver + 0.5 &&
        !isSingleColumn() &&
        e.target instanceof Element &&
        e.target.closest("[data-signals-header]") !== null &&
        scroller.querySelector("[data-signals-body]") !== null;
      if (closing) {
        endShield();
        scroller.setAttribute("data-settling", "");
        if (e instanceof MouseEvent) {
          pressX = e.clientX;
          pressY = e.clientY;
          window.addEventListener("pointermove", onShieldMove, true);
        }
        shield = window.setTimeout(endShield, SETTLE_MS);
      }
      const settle = () => {
        // ONCE, by whichever of the two below comes first. What this
        // compares against was read at the press; run a second time after a
        // late frame (seconds, in a pane that is not on screen) it would
        // take a scroll or a reopening made since for something the press
        // cost, and undo it.
        cancelAnimationFrame(frame);
        window.clearTimeout(timer);
        if (closing && scroller.querySelector("[data-signals-body]") === null) {
          pad = 0;
          spacer.style.height = "";
          // The resting position: the top, or the stack's bottom on a window
          // the stack does not fit.
          lastOver = over();
          scroller.scrollTop = lastOver;
          return;
        }
        // Reading scrollTop lays the column out, so a clamp has happened by now.
        const lost = before - sc.scrollTop;
        if (lost <= 0.5) {
          giveBack();
          return;
        }
        // scrollHeight never reads below clientHeight, so when what is left
        // is shorter than the column itself (Max AI switched off leaves the
        // Signals card as one header line) a plain reading hides part of the
        // shortfall — and so does a second one taken with that much spacer in
        // place, whenever the two together are still shorter than the column
        // (a tall window, a small scroll): the pressed control then slid by
        // the rest, onto a size chip. So the content is measured with the
        // spacer one whole column taller than it is, where the floor cannot
        // be reached, and the spacer is then set to exactly what scrolling
        // back to `before` needs. Nothing paints in between.
        const view = sc.clientHeight;
        spacer.style.height = `${pad + view}px`;
        const content = sc.scrollHeight - view - pad;
        pad = Math.max(pad, Math.ceil(before + view - content));
        spacer.style.height = `${pad}px`;
        sc.scrollTop = before;
      };
      // Whichever comes first. The frame is the one that is always ahead of
      // the paint; but a frame can be a long time coming (half a second was
      // measured in an unfocused pane), and hit-testing does not wait for
      // one — a second press in that gap landed on the slid column. A zero
      // timer is a task of its own, so it too runs after every commit the
      // press caused. The first to run cancels the other.
      frame = requestAnimationFrame(settle);
      timer = window.setTimeout(settle, 0);
    };
    // Observer callbacks run after layout and before the paint, so the frame
    // in which the window or the ticket changed height is already drawn at
    // the resting position. The first callback is the first layout.
    const observer = new ResizeObserver(followOver);
    observer.observe(stack);
    observer.observe(scroller);
    pane.addEventListener("click", onPress, true);
    pane.addEventListener("change", onPress, true);
    scroller.addEventListener("scroll", giveBack, { passive: true });
    pane.addEventListener("scroll", giveBack, { passive: true });
    return () => {
      observer.disconnect();
      pane.removeEventListener("click", onPress, true);
      pane.removeEventListener("change", onPress, true);
      scroller.removeEventListener("scroll", giveBack);
      pane.removeEventListener("scroll", giveBack);
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      cancelAnimationFrame(holdFrame);
      window.clearTimeout(holdTimer);
      endShield();
      spacer.style.height = "";
    };
  }, []);

  return spacerRef;
}

/** THE MIDDLE COLUMN'S SCROLLER (`data-perps-middle`), from `lg` up, where it
 *  scrolls to the open Positions cards under its baseline. Returns its ref.
 *  Three jobs:
 *  1. `--perps-middle-bar`: the width of the scroller's reserved scrollbar
 *     gutter, measured (0 with overlay scrollbars, the house 6px where the
 *     browser takes globals.css's styling). The stack inside is the
 *     scroller's width − 12px + that, which is the grid track's width: the
 *     bar sits in the 12px the scroller borrows from the gap, never over or
 *     beside the chart. Measured before the first paint and again whenever
 *     the scroller is resized.
 *  2. The same press rule as the right-hand column (useHoldPressedStill):
 *     a press may never cost the column scroll position. A press that makes
 *     the cards shorter (closing a TP / SL editor, Cancel, a Save that closes
 *     it) with the column scrolled to its end would let the browser clamp
 *     scrollTop and slide the header and cards DOWN under the pointer — onto
 *     Close All or another card's controls. So scrollTop is read before the
 *     press is handled and again before the next paint (an animation frame
 *     or a zero timer, whichever is first), and what was lost is put back
 *     with the trailing spacer (`data-positions-spacer`, the last thing the
 *     column scrolls) grown by exactly what is missing; the spacer is given
 *     back as the reader scrolls up. THE ONE EXCEPTION: a press on the
 *     Positions header that closes the section puts the column back at its
 *     top, clean, with no spacer (founder: closing resets the scroll). Above
 *     the header there is only the chart, which sends nothing.
 *  3. The wheel while the cards are open (see `onWheel`): the column's, so
 *     the reader scrolls down to the cards from over the chart too.
 *  The spacer is read from the DOM at each use (it is unmounted with the
 *  section while the wallet is flat), and its height IS the state: nothing
 *  here can go stale across a remount. Under `lg` the column does not
 *  scroll and none of this runs. */
function useMiddleColumn() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const scroller = ref.current;
    if (!scroller) return;
    const measure = () => {
      const bar = Math.max(0, scroller.offsetWidth - scroller.clientWidth);
      scroller.style.setProperty("--perps-middle-bar", `${bar}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);

    let frame = 0;
    let timer = 0;
    const scrolls = () => !isSingleColumn() && getComputedStyle(scroller).overflowY !== "visible";
    const spacerOf = () => scroller.querySelector<HTMLElement>("[data-positions-spacer]");
    const padOf = (spacer: HTMLElement) => parseFloat(spacer.style.height) || 0;
    const setPad = (spacer: HTMLElement, px: number) => {
      spacer.style.height = px > 0 ? `${px}px` : "";
    };
    /** Give back as much of the spacer as can go without moving anything. */
    const giveBack = () => {
      const spacer = spacerOf();
      if (!spacer) return;
      const pad = padOf(spacer);
      if (pad <= 0) return;
      const room = Math.floor(scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop);
      if (room <= 0) return;
      setPad(spacer, Math.max(0, pad - room));
    };
    // Capture phase: this runs before React's own handler for the same press.
    const onPress = (e: Event) => {
      if (!scrolls()) return;
      if (e.type === "click" && e.target instanceof Element && e.target.closest("[data-close-all]")) {
        // Close All changes nothing in the column until the reply; the
        // cards then go away with the positions, which is not a press.
        return;
      }
      const before = scroller.scrollTop;
      const closing =
        e.type === "click" &&
        e.target instanceof Element &&
        e.target.closest("[data-positions-toggle]") !== null &&
        scroller.querySelector("[data-positions-body]") !== null;
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      const settle = () => {
        // ONCE, by whichever of the two below comes first.
        cancelAnimationFrame(frame);
        window.clearTimeout(timer);
        const spacer = spacerOf();
        if (closing && scroller.querySelector("[data-positions-body]") === null) {
          if (spacer) setPad(spacer, 0);
          scroller.scrollTop = 0;
          return;
        }
        if (!spacer) return;
        // Reading scrollTop lays the column out, so a clamp has happened by now.
        const lost = before - scroller.scrollTop;
        if (lost <= 0.5) {
          giveBack();
          return;
        }
        // As useHoldPressedStill: measure the content with the spacer one
        // whole column taller than it is (scrollHeight never reads below
        // clientHeight), then set it to exactly what `before` needs.
        const pad = padOf(spacer);
        const view = scroller.clientHeight;
        spacer.style.height = `${pad + view}px`;
        const content = scroller.scrollHeight - view - pad;
        setPad(spacer, Math.max(pad, Math.ceil(before + view - content)));
        scroller.scrollTop = before;
      };
      frame = requestAnimationFrame(settle);
      timer = window.setTimeout(settle, 0);
    };
    // THE WHEEL, while the cards are open: a plain vertical wheel anywhere
    // in the column is the column's, not the chart's (whose own listeners,
    // below this one, would zoom and cancel the scroll). Stopped here in the
    // capture phase, it never reaches them and the browser scrolls the
    // column. Ctrl / ⌘ + wheel (a trackpad pinch) and a sideways wheel still
    // go to the chart; with the section closed, or flat, nothing is taken.
    const onWheel = (e: WheelEvent) => {
      if (!scrolls() || e.ctrlKey || e.metaKey) return;
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      if (scroller.querySelector("[data-positions-body]") === null) return;
      e.stopPropagation();
    };
    scroller.addEventListener("click", onPress, true);
    scroller.addEventListener("change", onPress, true);
    scroller.addEventListener("scroll", giveBack, { passive: true });
    scroller.addEventListener("wheel", onWheel, { capture: true, passive: true });
    return () => {
      observer.disconnect();
      scroller.removeEventListener("click", onPress, true);
      scroller.removeEventListener("change", onPress, true);
      scroller.removeEventListener("scroll", giveBack);
      scroller.removeEventListener("wheel", onWheel, true);
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      const spacer = spacerOf();
      if (spacer) setPad(spacer, 0);
    };
  }, []);
  return ref;
}

/** "SHOW POSITIONS" (founder, 2026-11-22): an optional shortcut to the
 *  Positions cards under the middle column's baseline; the column's own
 *  scroll (and the wheel over the chart while the cards are open) is
 *  unchanged. A round button, from `lg` only (under it the cards are in the
 *  pane's flow), drawn while the Positions header exists.
 *  WHERE: centred on the seam between the chart card and the Positions
 *  header, in the frame around the scroller, so it never scrolls and never
 *  moves. Its bottom is 36px over the column's baseline: the header is 44px
 *  tall and the gap above it 12px, so the seam's middle is 50px up and a
 *  28px button spans 36–64px — clear of the header's text line (which starts
 *  32px up), and nowhere near the price axis at the chart's right edge. Its
 *  top 8px lie over the chart card's foot: the card's 4px of padding and the
 *  last 4px of the time axis, under the axis's labels (the chart is flush to
 *  the card's foot since 2026-12-06; a timeframe row used to end 68px up).
 *  PRESS: opens the section if it is closed and smoothly scrolls the column
 *  until the cards' bottom meets the column's (never past the Positions
 *  header's top). Nothing else: it is not a trading control, and opening the
 *  section moves nothing above the baseline (the body has no height there).
 *  WHEN THE CARDS ARE IN VIEW (the first card's bottom at or above the
 *  column's — whole inside it, or scrolled off the top of a long list — or
 *  the column unable to go further down) it is not drawn: it hides rather
 *  than flipping to an up arrow, and is never a press that does nothing; the reader
 *  scrolls back with the wheel, or closes the section from its header. */
/** THE CHAINED ARROW (founder, 2026-11-23: "every section that has content
 *  below the fold gets its own arrow"). Once a column's shortcut has brought
 *  its section in (the first arrow, on the seam, has done its job) and that
 *  section still runs past the column's bottom edge, the same round, faint
 *  28px ChevronDown sits at the column's bottom edge instead; each press
 *  scrolls about a screen further (CONTINUE_PAGE of the column), never past
 *  the section's end or the column's. It hides once the section's end is in
 *  view. */
const CONTINUE_PAGE = 0.8;
/** How much of `last` is still under the scroller's bottom edge that the
 *  column can scroll to (0 = nothing left to bring in). */
function stillBelow(scroller: HTMLElement, last: Element | null): number {
  if (!last) return 0;
  const room = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
  return Math.max(0, Math.min(last.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom, room));
}
function continueDown(scroller: HTMLElement, last: Element | null) {
  const by = Math.min(scroller.clientHeight * CONTINUE_PAGE, stillBelow(scroller, last));
  if (by < 1) return;
  const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  scroller.scrollTo({ top: scroller.scrollTop + by, behavior: smooth ? "smooth" : "auto" });
}
/** The chained arrow itself: the shortcut's look, at the column's bottom. */
function ContinueArrow({
  label,
  onPress,
  scrollerRef,
}: {
  label: string;
  onPress: () => void;
  scrollerRef: RefObject<HTMLDivElement | null>;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      data-continue-arrow
      onClick={onPress}
      onWheel={(e) => scrollerRef.current?.scrollBy({ top: e.deltaY })}
      className={cn(
        "absolute bottom-3 left-1/2 z-20 flex h-7 w-7 -translate-x-1/2 items-center justify-center rounded-full shadow-[0_6px_16px_-6px_rgba(0,0,0,0.8)] max-lg:hidden",
        COLUMN_BUTTON,
        FOCUS_RING
      )}
    >
      <ChevronDown size={15} aria-hidden />
    </button>
  );
}
const lastPositionCard = (scroller: HTMLElement) => {
  const cards = scroller.querySelectorAll("[data-position-list] > *");
  return cards.length ? cards[cards.length - 1] : null;
};
const signalsBody = (scroller: HTMLElement) => scroller.querySelector("[data-signals-body]");

/** How far down a "Show positions" press scrolls the column: until the
 *  cards' bottom meets the column's, never past the Positions header's top,
 *  and never past the column's own end. 0 when there is nothing to bring in
 *  (no open body, or the column is already as far down as that goes). */
function revealBy(scroller: HTMLElement): number {
  const body = scroller.querySelector<HTMLElement>("[data-positions-body]");
  if (!body) return 0;
  const header = scroller.querySelector<HTMLElement>("[data-positions]");
  const s = scroller.getBoundingClientRect();
  const b = body.getBoundingClientRect();
  const cap = header ? header.getBoundingClientRect().top - s.top : b.top - s.top;
  const room = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
  return Math.max(0, Math.min(b.bottom - s.bottom, cap, room));
}

function PositionsShortcut({ scrollerRef }: { scrollerRef: RefObject<HTMLDivElement | null> }) {
  const [open, setOpen] = usePersistedOpen(POSITIONS_OPEN_KEY, false);
  const [inView, setInView] = useState(false);
  /** Cards still under the column's bottom edge (the chained arrow). */
  const [more, setMore] = useState(false);
  const revealOnOpen = useRef(false);

  const reveal = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const by = revealBy(scroller);
    if (by < 1) return;
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    scroller.scrollTo({ top: scroller.scrollTop + by, behavior: smooth ? "smooth" : "auto" });
  }, [scrollerRef]);

  // Whether there is nothing left for a press to bring in: on scroll, on a
  // resize, and when the cards come or go (the section opening or closing).
  // The cards count as in view once the first card's bottom is at or above
  // the column's — whole inside it, OR scrolled off its top past the others
  // (a long list read to its end) — and also whenever reveal() would not
  // move the column (no cards left under the baseline, or the cap on the
  // header reached). A press is never a no-op: the button is drawn only
  // while the cards are below the fold and the column can still go down.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    let frame = 0;
    const read = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const card = scroller.querySelector("[data-position-list] > *");
        setMore(stillBelow(scroller, lastPositionCard(scroller)) > 1);
        if (!card) {
          setInView(false);
          return;
        }
        const c = card.getBoundingClientRect();
        const s = scroller.getBoundingClientRect();
        setInView(c.bottom <= s.bottom + 1 || revealBy(scroller) < 1);
      });
    };
    read();
    scroller.addEventListener("scroll", read, { passive: true });
    const resize = new ResizeObserver(read);
    resize.observe(scroller);
    const mutations = new MutationObserver(read);
    mutations.observe(scroller, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", read);
      resize.disconnect();
      mutations.disconnect();
    };
  }, [scrollerRef]);

  // A press that opened the section scrolls once the cards are laid out.
  useEffect(() => {
    if (!open || !revealOnOpen.current) return;
    revealOnOpen.current = false;
    const frame = requestAnimationFrame(reveal);
    return () => cancelAnimationFrame(frame);
  }, [open, reveal]);

  if (open && inView) {
    return more ? (
      <ContinueArrow
        label="More positions"
        scrollerRef={scrollerRef}
        onPress={() => {
          const scroller = scrollerRef.current;
          if (scroller) continueDown(scroller, lastPositionCard(scroller));
        }}
      />
    ) : null;
  }
  return (
    <button
      type="button"
      aria-label="Show positions"
      data-positions-shortcut
      onClick={() => {
        if (open) {
          reveal();
          return;
        }
        revealOnOpen.current = true;
        setOpen(true);
      }}
      // The wheel over it is the column's, as it is over the chart.
      onWheel={(e) => scrollerRef.current?.scrollBy({ top: e.deltaY })}
      className={cn(
        "absolute bottom-[36px] left-1/2 z-20 flex h-7 w-7 -translate-x-1/2 items-center justify-center rounded-full shadow-[0_6px_16px_-6px_rgba(0,0,0,0.8)] max-lg:hidden",
        COLUMN_BUTTON,
        FOCUS_RING
      )}
    >
      <ChevronDown size={15} aria-hidden />
    </button>
  );
}

/** How far down a Signals shortcut press scrolls the right column: until the
 *  Signals body's bottom meets the column's, never past the Signals header's
 *  top, and never past the column's own end. 0 when there is nothing to
 *  bring in (no open body, or the column is already as far down as that goes). */
function signalsRevealBy(scroller: HTMLElement): number {
  const body = scroller.querySelector<HTMLElement>("[data-signals-body]");
  if (!body) return 0;
  const header = scroller.querySelector<HTMLElement>("[data-signals-header]")?.closest("section") ?? null;
  const s = scroller.getBoundingClientRect();
  const b = body.getBoundingClientRect();
  const cap = header ? header.getBoundingClientRect().top - s.top : b.top - s.top;
  const room = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
  return Math.max(0, Math.min(b.bottom - s.bottom, cap, room));
}

/** THE SIGNALS SHORTCUT (founder, 2026-11-23): the right column's twin of
 *  "Show positions" — the same round, faint 28px ChevronDown — on the seam
 *  just above the Max AI Signals header, in the frame around the column so it
 *  never scrolls. Drawn only while the Max AI switch is on (and the reader is
 *  subscribed: the caller), from `lg` only, and only while there is Signals
 *  content below the column's fold: once the body is in view, or the column
 *  cannot go further down, it hides rather than being a press that does
 *  nothing. PRESS: opens the card if it is closed, then smoothly scrolls the
 *  column until the body's bottom meets the column's (never past the header's
 *  top). Not a trading control. Its height above the baseline is measured
 *  from the header itself, so a taller or shorter header keeps it centred on
 *  the seam. */
/** How long a Signals shortcut press that opened the card keeps following
 *  the body as it lays out. */
const FOLLOW_MS = 1500;

function SignalsShortcut({ scrollerRef }: { scrollerRef: RefObject<HTMLDivElement | null> }) {
  const { enabled } = useMaxAi();
  const [open, setOpen] = usePersistedOpen(SIGNALS_OPEN_KEY, false);
  const [inView, setInView] = useState(false);
  /** Signals content still under the column's bottom edge (the chained arrow). */
  const [more, setMore] = useState(false);
  /** px from the frame's bottom to the button's bottom; null = the header is
   *  not on screen in the column, so there is no seam to sit on. */
  const [bottom, setBottom] = useState<number | null>(null);
  const revealOnOpen = useRef(false);

  const reveal = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const by = signalsRevealBy(scroller);
    if (by < 1) return;
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    scroller.scrollTo({ top: scroller.scrollTop + by, behavior: smooth ? "smooth" : "auto" });
  }, [scrollerRef]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    const frameEl = scroller?.parentElement;
    if (!scroller || !frameEl) return;
    let frame = 0;
    const read = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const s = scroller.getBoundingClientRect();
        const header = scroller.querySelector<HTMLElement>("[data-signals-header]")?.closest("section") ?? null;
        if (header) {
          const h = header.getBoundingClientRect();
          // The seam: 3px over the header (half the stack's 6px gap); the
          // 28px button is centred on it.
          const seam = h.top - 3;
          const f = frameEl.getBoundingClientRect();
          setBottom(seam >= s.top + 14 && seam <= s.bottom ? Math.round(f.bottom - seam - 14) : null);
        } else setBottom(null);
        const body = scroller.querySelector<HTMLElement>("[data-signals-body]");
        setInView(body ? body.getBoundingClientRect().bottom <= s.bottom + 1 || signalsRevealBy(scroller) < 1 : false);
        setMore(stillBelow(scroller, body) > 1);
      });
    };
    read();
    scroller.addEventListener("scroll", read, { passive: true });
    const resize = new ResizeObserver(read);
    resize.observe(scroller);
    const mutations = new MutationObserver(read);
    mutations.observe(scroller, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", read);
      resize.disconnect();
      mutations.disconnect();
    };
  }, [scrollerRef]);

  // A press that opened the card scrolls once the body is laid out — and,
  // because the body's charts and rows arrive over the next moments, keeps
  // following it as it grows for FOLLOW_MS, unless the reader scrolls (a
  // wheel, a touch or a key) in the meantime: then the column is theirs.
  useEffect(() => {
    if (!open || !revealOnOpen.current) return;
    revealOnOpen.current = false;
    const scroller = scrollerRef.current;
    let frame = requestAnimationFrame(reveal);
    if (!scroller) return () => cancelAnimationFrame(frame);
    let stopped = false;
    const stop = () => {
      stopped = true;
    };
    const grow = new ResizeObserver(() => {
      if (stopped) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(reveal);
    });
    const body = scroller.querySelector("[data-signals-body]");
    if (body) grow.observe(body);
    scroller.addEventListener("wheel", stop, { passive: true });
    scroller.addEventListener("touchstart", stop, { passive: true });
    scroller.addEventListener("keydown", stop);
    const timer = window.setTimeout(stop, FOLLOW_MS);
    return () => {
      cancelAnimationFrame(frame);
      grow.disconnect();
      scroller.removeEventListener("wheel", stop);
      scroller.removeEventListener("touchstart", stop);
      scroller.removeEventListener("keydown", stop);
      window.clearTimeout(timer);
    };
  }, [open, reveal, scrollerRef]);

  if (!enabled) return null;
  if (open && inView) {
    return more ? (
      <ContinueArrow
        label="More Max AI Signals"
        scrollerRef={scrollerRef}
        onPress={() => {
          const scroller = scrollerRef.current;
          if (scroller) continueDown(scroller, signalsBody(scroller));
        }}
      />
    ) : null;
  }
  if (bottom === null) return null;
  return (
    <button
      type="button"
      aria-label="Show Max AI Signals"
      data-signals-shortcut
      onClick={() => {
        if (open) {
          reveal();
          return;
        }
        revealOnOpen.current = true;
        setOpen(true);
      }}
      // The wheel over it is the column's.
      onWheel={(e) => scrollerRef.current?.scrollBy({ top: e.deltaY })}
      style={{ bottom }}
      className={cn(
        "absolute left-1/2 z-20 flex h-7 w-7 -translate-x-1/2 items-center justify-center rounded-full shadow-[0_6px_16px_-6px_rgba(0,0,0,0.8)] max-lg:hidden",
        COLUMN_BUTTON,
        FOCUS_RING
      )}
    >
      <ChevronDown size={15} aria-hidden />
    </button>
  );
}

// THE SUBSCRIPTION GATE IS DECIDED HERE, AND ONLY HERE: `maxAiSubscribed`.
// Perps trading stays free; Max AI (the Confidence percentage, its check
// button, the Signals card's body) needs the Sigma subscription. No
// subscription or billing code is wired yet, so the prop defaults to true:
// when the entitlement exists, the caller passes it in and nothing else in the
// column has to change. False must never lock the ticket controls, Place Order, the
// size chips or a kill switch — and must leave no Max AI output in the DOM.
// That covers the whole tab, not only the right-hand column: a non-subscriber's
// provider is given NO detections (so the chart overlay has nothing to draw)
// and the ticket's Max AI switch is drawn locked.
/** Before the first read arrives (or with no market): the tool is offered,
 *  nothing is drawn. One object, so the chart is not handed a new one a render. */
const NO_LIQUIDATIONS: ChartLiquidations = { clusters: null, estimated: true };
/** The network this tab's candles, and so the chart's price axis, are read
 *  from. Typed as the union so the comparison with a source's network stays a
 *  real one on the day the tab is pointed at the other. */
const CHART_NETWORK: "mainnet" | "testnet" = "testnet";

export function PerpsTab({
  maxAiSubscribed = true,
  marketListInShell = false,
}: {
  maxAiSubscribed?: boolean;
  /** Mounted in the app shell (the Terminal's Perps tab): the market list is
   *  shown in the left rail instead of a column here (perpsSidebar.ts), and
   *  the chart and the right-hand column take the width. False (the preview,
   *  which has no shell): the column, as before. */
  marketListInShell?: boolean;
} = {}) {
  // The rail's slot for the market list, while the rail shows it. One
  // MarketList either way: portalled there, or in the column here.
  const railSlot = useSyncExternalStore(
    subscribePerpsSidebar,
    () => getPerpsSidebar().target,
    () => getPerpsSidebarServer().target
  );
  // Only hand the list over when a rail is actually mounted to take it; a
  // Terminal mounted without the shell keeps the column.
  const railMounted = useSyncExternalStore(
    subscribePerpsSidebar,
    () => getPerpsSidebar().railMounted,
    () => getPerpsSidebarServer().railMounted
  );
  const inRail = marketListInShell && railMounted;
  useEffect(() => (inRail ? registerPerpsShell() : undefined), [inRail]);
  // The test network's market list: the rail, the chart's market and the
  // ticket's size rules. The strip's figures are NOT read from it (mainnet's,
  // see stripPrice), so its staleness has no tag on the strip.
  const { markets, state: marketsState, retry: retryMarkets } = usePerpMarkets();
  // The market LIST is mainnet's whole universe: every venue, the stocks,
  // indexes, commodities and currencies included (founder, 2026-11-24). A
  // market the test network also lists trades there, as before; any other is
  // charted from mainnet's public feed (hl/readNetwork.ts) and its ticket's
  // Place Order is closed (PerpsTicket's `tradable`). While the universe has
  // not arrived, or cannot be read, the list is the test network's own.
  const { markets: universe, state: universeState, hasCaps } = usePerpUniverse();
  const listMarkets = useMemo<ListMarket[]>(
    () =>
      universe.length > 0
        ? universe
        : markets.map((m) => ({
            coin: m.coin,
            dex: "",
            name: null,
            // The test network's own list is its main venue: all crypto.
            kind: "crypto" as const,
            markPx: m.markPx,
            change24h: m.change24h,
            volume24h: m.volume24h,
            marketCap: null,
          })),
    [universe, markets]
  );
  // The bottom bar's four prices on this tab (founder, 2026-12-06): BTC,
  // ETH, HYPE and SOL, as the list has them. Cleared when the tab unmounts,
  // and the bar goes back to its own SOL figure.
  const tickerKey = TICKER_COINS.map((c) => listMarkets.find((m) => m.coin === c)?.markPx ?? "").join(":");
  useEffect(() => {
    const marks = tickerKey.split(":").map((v) => (v === "" ? null : Number(v)));
    setPerpsTicker(TICKER_COINS.map((coin, i) => ({ coin, markPx: marks[i] })));
  }, [tickerKey]);
  useEffect(() => () => setPerpsTicker(null), []);
  const [coin, setCoin] = useState<string | null>(null);
  // The selected timeframe is not stored (it never was): a reload starts on
  // 5m (founder, 2026-12-06; it was 1h), LIVE included. The month ("1M") is
  // never in the menu: the chart is on it only when the Confidence
  // timeframe's toggle put it there.
  const [timeframe, setTimeframe] = useState<Timeframe>("5m");
  // The chart's view, and the funding view's own timeframe. Neither is
  // stored. The funding timeframe moves IN TANDEM with the chart's (every
  // way the chart's timeframe is set goes through `pickTimeframe`), and on
  // its own from the funding view's row.
  const [chartView, setChartView] = useState<ChartViewKind>("price");
  const [fundingFrame, setFundingFrame] = useState<FundingFrame>(fundingFrameFor("5m"));
  const pickTimeframe = useCallback((t: Timeframe) => {
    setTimeframe(t);
    setFundingFrame(fundingFrameFor(t));
  }, []);
  const liveMode = timeframe === "LIVE";
  // The candle interval everything below is keyed on. LIVE is 1m.
  const interval: CandleInterval = liveMode ? LIVE_INTERVAL : timeframe;
  // THE CONFIDENCE TIMEFRAME (founder, 2026-11-28): the toggles beside the
  // ticket's wheel. It is the MASTER SWITCH: every Max AI signal reads its
  // candles, and picking one moves the chart to it, so the chart and its
  // overlays show what was scored. The chart's own timeframe box changes
  // only the chart. Not stored, like the chart's own.
  const [confidenceTf, setConfidenceTf] = useState<ConfidenceTf>(DEFAULT_CONFIDENCE_TF);
  const pickConfidenceTf = useCallback(
    (tf: ConfidenceTf) => {
      setConfidenceTf(tf);
      pickTimeframe(tf);
    },
    [pickTimeframe]
  );
  const [ticket, setTicket] = useState<TicketFields>(EMPTY_TICKET);
  // The liquidation read lives in TicketStack (one mount per market); what the
  // chart's Liquidations tool draws is that same read, handed up. Tagged with
  // its coin so a switch of market never draws the last coin's clusters.
  const [liquidations, setLiquidations] = useState<(ChartLiquidations & { coin: string }) | null>(null);
  // Between two markets the clusters are withheld, but the range is not a
  // market's: it is the page's one, so the chart's range pills keep it
  // (and its setter) while the next market's read arrives.
  const chartLiquidations = useMemo<ChartLiquidations>(
    () =>
      liquidations === null
        ? NO_LIQUIDATIONS
        : liquidations.coin === coin
          ? liquidations
          : {
              ...NO_LIQUIDATIONS,
              range: liquidations.range,
              onRange: liquidations.onRange,
              // The exchange is the page's too, not a market's.
              exchange: liquidations.exchange,
              onExchange: liquidations.onExchange,
              perExchange: liquidations.perExchange,
            },
    [liquidations, coin]
  );
  // The tester's own account when signed in; the shared dev wallet only in a
  // development build with nobody signed in (useActivePerps).
  const testnet = useActivePerps();
  // The middle column's scroller (it scrolls from `lg` only, to the open
  // Positions cards under its baseline).
  const middleRef = useMiddleColumn();
  const rightRef = useRef<HTMLDivElement | null>(null);
  // PositionCards draws its header exactly while this is true; the chart's
  // floor from `lg` gives way by that header row (see the middle column).
  const hasPositionsHeader = (testnet.state.account?.positions.length ?? 0) > 0;
  // The order book is stretched by the column only where there are columns.
  const singleColumn = useSingleColumn();

  // Default to the remembered market, else BTC, else the most traded. Waits
  // for the test network's list (it decides where a market is read from) and
  // for the universe's first answer (a remembered stock lives only there).
  useEffect(() => {
    if (coin || markets.length === 0 || universeState === "loading") return;
    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem(COIN_KEY);
    } catch {
      /* storage blocked */
    }
    const pick =
      listMarkets.find((m) => m.coin === saved) ??
      markets.find((m) => m.coin === "BTC") ??
      markets[0];
    // A market the list opened in this same commit (an Enter that waited for
    // the universe) wins: with storage blocked the remembered market above
    // cannot reflect it.
    setCoin((c) => c ?? pick.coin);
    // The first market is a fresh ticket too: it takes the quick-buy default
    // order type — unless the user has already touched the ticket.
    setTicket((t) => (t === EMPTY_TICKET ? { ...EMPTY_TICKET, type: readQuickBuy().orderType } : t));
  }, [coin, markets, listMarkets, universeState]);

  const pick = useCallback((c: string) => {
    setCoin(c);
    // A market switch starts a fresh ticket, with the quick-buy default order
    // type. That setting is read here and nowhere else, so changing it never
    // alters a ticket that is being edited.
    setTicket({ ...EMPTY_TICKET, type: readQuickBuy().orderType });
    try {
      window.localStorage.setItem(COIN_KEY, c);
    } catch {
      /* storage blocked */
    }
  }, []);

  const testnetMarket = markets.find((m) => m.coin === coin) ?? null;
  // An order can be sent only for a main-venue market the test network lists.
  const tradable = testnetMarket !== null && coin !== null && !coin.includes(":");
  // The whole strip (the big price, the 24h change and the four market cells)
  // is MAINNET's figures (read-only public info), matched by coin name — the
  // coin's own venue's reply for a builder-venue market.
  // Everything else here, execution pricing included, is the test network for
  // a tradable market; a market only mainnet lists is drawn from mainnet.
  const { ctx: mainnetCtx, stale: mainnetStale, pending: mainnetPending } = useMainnetMarketContext(coin);
  const universeRow = useMemo(
    () => (testnetMarket || !coin ? null : (universe.find((m) => m.coin === coin) ?? null)),
    [testnetMarket, coin, universe]
  );
  // A market only mainnet lists: its sizes, leverage and tiers are mainnet's
  // (the universe row), its four strip figures mainnet's context.
  const market = useMemo<PerpMarket | null>(() => {
    if (testnetMarket) return testnetMarket;
    if (!universeRow) return null;
    const absent: PerpMarket["absent"][number][] = [];
    if (!mainnetCtx || mainnetCtx.absent.includes("oracle")) absent.push("oracle");
    if (!mainnetCtx || mainnetCtx.absent.includes("funding")) absent.push("funding");
    return {
      coin: universeRow.coin,
      szDecimals: universeRow.szDecimals,
      maxLeverage: universeRow.maxLeverage,
      markPx: mainnetCtx?.markPx ?? universeRow.markPx,
      oraclePx: mainnetCtx && !mainnetCtx.absent.includes("oracle") ? mainnetCtx.oraclePx : 0,
      change24h: universeRow.change24h,
      volume24h: universeRow.volume24h,
      funding: mainnetCtx?.funding ?? 0,
      openInterest: universeRow.openInterest,
      premium: null,
      impactBid: null,
      impactAsk: null,
      marginTableId: universeRow.marginTableId,
      absent,
    };
  }, [testnetMarket, universeRow, mainnetCtx]);
  const { bars, state: candleState, retry: retryCandles } = useCandles(coin, interval, CHART_BARS);
  const book = useBook(coin);
  // The live price is NOT read in this body: it ticks up to ten times a
  // second, and a hook here would re-render the whole tab (market list,
  // header, order book) on every tick. <LiveFeed> below mounts it once and
  // re-renders only the chart and the ticket stack.
  // The test wallet's fills on THIS market, as the chart draws them. Other
  // markets' fills are left out; with no account there are none.
  const accountFills = testnet.state.account?.fills;
  const chartFills = useMemo(
    () =>
      (accountFills ?? [])
        .filter((f) => f.coin === coin)
        .map((f) => ({ time: Math.floor(f.at / 1000), side: f.side, price: f.price, size: f.size })),
    [accountFills, coin]
  );
  // Its resting limit orders on this market, drawn on the chart until they
  // fill (they then arrive in the fills above) or are cancelled.
  const accountOrders = testnet.state.account?.orders;
  const chartOrders = useMemo(
    () =>
      (accountOrders ?? [])
        .filter((o) => o.coin === coin)
        // A TP / SL trigger is drawn at the price that sets it off, not at its
        // worst-fill limit, which sits far from where the order acts.
        .map((o) => ({ id: o.oid, time: Math.floor(o.at / 1000), side: o.side, price: o.trigger?.price ?? o.price, size: o.size })),
    [accountOrders, coin]
  );

  // The chart's closed candles (the analysis-levels box reads these).
  const closedBars = useClosedBars(bars, interval, coin ?? "");
  // THE CONFIDENCE TIMEFRAME'S CANDLES: every Max AI signal reads these. The
  // chart's own when the chart is on that timeframe (the usual case: the
  // toggles move the chart), otherwise a read of their own, so the chart's
  // row can show anything without moving the score.
  const confOnChart = !liveMode && interval === confidenceTf;
  // Neither feed of the score's own runs for a viewer without Max AI:
  // nothing read from them is shown to them.
  const confFeed = useCandles(confOnChart || !maxAiSubscribed ? null : coin, confidenceTf, TF_BARS);
  const confBars = confOnChart ? bars : confFeed.bars;
  const confState = confOnChart ? candleState : confFeed.state;
  const retryConf = confFeed.retry;
  const confFeedFailed = confFeed.state === "error";
  const confClosed = useClosedBars(confBars, confidenceTf, coin ?? "", TF_BARS);
  // The HIGHER timeframe, for the nearest significant support and resistance
  // (the month has nothing above it and reads its own candles).
  const htf = HIGHER_TF[confidenceTf];
  const htfOwn = htf === confidenceTf;
  const htfOnChart = !htfOwn && !liveMode && interval === htf;
  const htfFeed = useCandles(htfOwn || htfOnChart || !maxAiSubscribed ? null : coin, htf, HTF_BARS);
  const htfBars = htfOwn ? confBars : htfOnChart ? bars : htfFeed.bars;
  const htfState = htfOwn ? confState : htfOnChart ? candleState : htfFeed.state;
  const retryHtf = htfFeed.retry;
  const htfFeedFailed = htfFeed.state === "error";
  const htfClosed = useClosedBars(htfBars, htf, coin ?? "", HTF_BARS);
  // PATTERNS come from the rule-based detector in max-ai/core/patterns.ts,
  // which returns nothing unless a full rule set is met (the old placeholder
  // in detect.ts force-fitted templates and stays on the mock gallery only).
  // It reads the Confidence timeframe's CLOSED candles, like every other
  // signal of the score, so a pattern cannot flicker with every tick.
  const detections: Detection[] = useMemo(() => detectPatterns(confClosed), [confClosed]);
  /** False when there are too few closed candles for the detector to run, so
   *  "no pattern" is never shown for a chart that was not analysed. */
  const patternsChecked = confClosed.length >= PATTERN_MIN_BARS;
  // One macro feed for the tab. The ticket remounts on every market switch;
  // held here, the Fed calendar is not refetched and the news check does not
  // drop to "not checked" each time.
  const macro = useMacro();

  const chartState: "loading" | "ready" | "empty" | "error" =
    marketsState === "error" || candleState === "error"
      ? "error"
      : marketsState === "loading" || candleState === "loading" || !coin
        ? "loading"
        : bars.length === 0
          ? "empty"
          : "ready";
  const status: MaxAiStatus = chartState;
  const retry = useCallback(() => {
    retryMarkets();
    retryCandles();
    // The score's own feeds too, but only one that has failed: a Retry for
    // the chart must not throw away a working score's candles. (They keep
    // retrying on their own as well; see useCandles.)
    if (confFeedFailed) retryConf();
    if (htfFeedFailed) retryHtf();
  }, [retryMarkets, retryCandles, retryConf, retryHtf, confFeedFailed, htfFeedFailed]);

  // Handed to TicketStack when there is a market (see `orderBook` there).
  const orderBookCard = (
    // From `lg` the column's ONE flexible card: a zero basis and no floor,
    // so it is given exactly what the ticket and the Signals card leave,
    // down to nothing. The SLOT is the flex item and clips: the card inside
    // has padding and a border, which a flex item cannot shrink below, and
    // on a short window a Limit ticket leaves less than that. When the book cannot show one whole row a side it says
    // so (`data-book-depth="0"`) and the card is hidden, frame and all,
    // rather than left as a strip cut by the column's edge; still laid out,
    // so it is measured and returns when there is room. While it is hidden
    // its "Expand order book" door is the one in the ticket's title row
    // (TicketStack's `bookDoor`), so the modal opens on a short window too.
    <div key="book" className="min-w-0 lg:min-h-0 lg:flex-[1_1_0px] lg:overflow-hidden">
      <section
        className={cn(
          COLUMN_CARD,
          "min-w-0 p-3 lg:flex lg:h-full lg:flex-col lg:has-[[data-book-depth='0']]:invisible lg:[@media(max-height:860px)]:py-2"
        )}
      >
        <OrderBook book={book} coin={coin ?? ""} fill={!singleColumn} className="lg:min-h-0 lg:flex-1" />
      </section>
    </div>
  );
  // The strip's market figures and the market list are built HERE, outside
  // <LiveFeed>, so each element keeps its identity across price ticks and
  // React skips it: nothing in them reads the tick.
  // The lead line is coin · price · 24h change. Neither figure reads the
  // tick, so they are built here and keep their identity. (The P&L is on the
  // chart's corner row, right of Liquidations: founder, 2026-11-23.)
  const stripName = <span className="text-[15px] font-bold">{coin ? `${tickerOf(coin)}-PERP` : "Perps"}</span>;
  // The mark and the 24h change are MAINNET's (founder, 2026-11-22),
  // read-only, from the same metaAndAssetCtxs reply as the four cells: no
  // extra request. A coin mainnet does not list or a missing field is "—",
  // never a test-network figure. The chart, the order book and every price
  // the ticket sends stay on the test network. When the mainnet read is a
  // kept one they are muted, so the strip's largest figure does not go on
  // reading as live.
  const stripPrice = (
    <span className={cn("text-[22px] font-bold leading-none tracking-tight tabular-nums", mainnetStale && "text-[#8b938b]")}>
      {fmtPrice(mainnetCtx?.markPx)}
    </span>
  );
  // Dollar move on the left, percent on the right (founder, 2026-11-23).
  const stripChange = (
    <span
      className={cn(
        "whitespace-nowrap text-[12px] font-bold tabular-nums",
        !mainnetCtx?.change24h || mainnetStale
          ? "text-[#8b938b]"
          : mainnetCtx.change24h > 0
            ? "text-[#4ade80]"
            : "text-[#f87171]"
      )}
    >
      {change24hText(mainnetCtx?.change24hUsd, mainnetCtx?.change24h, fmtPrice)}
    </span>
  );
  // Under the grid's breakpoint the market figures are one line that can
  // scroll sideways, where a tag at its end could sit off screen. There it
  // closes the lead line instead, which never scrolls. From the breakpoint up
  // mainnet's tag is in the cells.
  const stripLeadTag = mainnetStale ? <StaleTag className="ml-auto text-[10px] lg:ml-0 lg:hidden" /> : null;
  // Each of the four is mainnet's figure for this coin (oracle price, 24h
  // notional, open interest as contracts × mark, hourly funding). A coin
  // mainnet does not list, a read that never answered, or a field left out
  // of the reply is "—" — never a test-network figure in its place.
  const has = (field: PerpMarket["absent"][number]) => mainnetCtx !== null && !mainnetCtx.absent.includes(field);
  const staleValue = mainnetStale ? "text-[#8b938b]" : undefined;
  // From the breakpoint up only: under it the tag is on the lead line. It
  // marks the four mainnet figures, so only the mainnet read going stale
  // shows it; the test-network read has its own tag on the lead line.
  const staleTag = mainnetStale ? <StaleTag className="ml-1.5 max-lg:hidden" /> : null;
  const marketCells = (
    <>
      <StripCell label="Oracle" valueClassName={staleValue}>
        {has("oracle") ? fmtPrice(mainnetCtx?.oraclePx) : "—"}
      </StripCell>
      {/* The tag closes the market figures. It sits in the last of them that
          is on screen: Funding, or 24h volume once Funding has given way. */}
      <StripCell
        label="24h volume"
        valueClassName={staleValue}
        tag={staleTag && <span className={TAG_WHEN_FUNDING_DROPPED}>{staleTag}</span>}
      >
        {has("volume") ? formatCompactUsd(mainnetCtx?.volume24h) : "—"}
      </StripCell>
      {/* The two that give way, whole, so the other five always have a track
          wide enough for their figures: Open interest first, then Funding.
          By the room the cells actually have (STRIP_CELLS), and only from
          the grid's breakpoint up — under it nothing is dropped. */}
      <StripCell label="Open interest" className={DROP_FIRST} valueClassName={staleValue}>
        {has("openInterest") ? formatCompactUsd(mainnetCtx?.openInterest) : "—"}
      </StripCell>
      <StripCell label="Funding / h" className={DROP_SECOND} valueClassName={staleValue} tag={staleTag}>
        {mainnetCtx && has("funding") ? `${mainnetCtx.funding >= 0 ? "+" : ""}${(mainnetCtx.funding * 100).toFixed(4)}%` : "—"}
      </StripCell>
    </>
  );
  const marketListCard = (
    <section
      className={
        inRail
          ? "flex min-h-0 flex-1 flex-col"
          : cn(CARD, "hidden min-h-0 p-2.5 lg:flex lg:flex-col")
      }
    >
      {marketsState === "error" ? (
        <div className="p-2">
          <p className="text-[12px] font-semibold">Couldn&apos;t reach the test network.</p>
          <button
            type="button"
            onClick={retryMarkets}
            className="mt-1.5 text-[11px] font-bold text-green-300 hover:text-green-200"
          >
            Try again
          </button>
        </div>
      ) : marketsState === "loading" ? (
        <div className="space-y-1.5 p-1">
          <p className="text-[12px] text-[#8b938b]">Loading markets…</p>
          {Array.from({ length: 9 }, (_, i) => (
            <div key={i} className="h-9 animate-pulse rounded-lg bg-[#1e221e]" />
          ))}
        </div>
      ) : (
        <MarketList
          markets={listMarkets}
          active={coin}
          onPick={pick}
          hasCaps={hasCaps && universe.length > 0}
          universeState={universeState}
          // In the rail: every token in one bubble, these pinned at its foot
          // (founder 2026-11-29). In the tab's own column: one plain list.
          pinnedCoins={inRail ? BUBBLE_COINS : undefined}
          className="flex-1"
        />
      )}
    </section>
  );
  return (
    // Live testnet candles and the rule-based detector: nothing here is demo data.
    // A non-subscriber's provider gets an empty list: the chart overlay and
    // anything else reading useMaxAi() then has no pattern to put in the DOM.
    <MaxAiProvider
      detections={maxAiSubscribed ? detections : NO_DETECTIONS}
      status={status}
      onRetry={retry}
      demo={false}
    >
      {inRail && railSlot && createPortal(marketListCard, railSlot)}
      {/* The top strip's P&L, the chart and the right-hand column are
          the readers of the live price, so the one <LiveFeed> wraps the tab's
          body and only what is written inline below re-renders when it
          ticks: the strip's market figures and the market list are elements
          built above, which keep their identity and are skipped. */}
      <LiveFeed coin={coin}>
        {(live) => (
      <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 pb-4 pt-1 text-white">
        {/* ── Market strip ─────────────────────────────────────────── */}
        {/* One line from the grid's breakpoint up. Below it, three lines at
            every width and for every value: the lead, the market figures,
            the account's three. The strip's height sets where the chart, the
            ticket and Place Order sit, so it may never depend on what the
            figures read — a position opening, or a figure ticking, must not add or
            take a line and slide a control under a pointer. */}
        <div className="flex min-w-0 flex-col gap-y-2 lg:flex-row lg:items-center lg:gap-x-6">
          <div className="flex shrink-0 items-baseline gap-2.5">
            {stripName}
            {stripPrice}
            {stripChange}
            {stripLeadTag}
          </div>
          <div className={STRIP_ROOM}>
            <div className={STRIP_CELLS}>
              <dl className={MARKET_CELLS}>{marketCells}</dl>
              <dl className={ACCOUNT_CELLS}>
                <AccountCells account={testnet.state.account} coin={coin} />
              </dl>
            </div>
          </div>
        </div>

        {/* ── Three columns ────────────────────────────────────────── */}
        {/* One row, as tall as the pane: every column is stretched to it, so
            the three bottoms are one line whatever each column holds. The
            right-hand track is the 328px its cards always were; the column
            has no padding of its own from `lg`, so its cards' edges are the
            page's right edge and the row's top and bottom. */}
        {/* Under `lg` the grid itself is the pane's ONE scroller: its rows
            are each box's natural height (the chart's floor, the Positions
            header and, open, its cards, then the right-hand column whole),
            so nothing is squeezed by anything above it; the right-hand
            column does not scroll on its own there. */}
        <div
          data-perps-pane
          className={cn(
            "grid min-h-0 flex-1 grid-cols-1 gap-3 max-lg:relative max-lg:overflow-y-auto max-lg:overflow-x-hidden max-lg:[overflow-anchor:none] max-lg:[scrollbar-gutter:stable]",
            inRail
              ? "lg:grid-cols-[minmax(0,1fr)_328px]"
              : "lg:grid-cols-[230px_minmax(0,1fr)_328px]"
          )}
        >
          {!inRail && marketListCard}

          {/* The chart and the right-hand column stay direct children of the
              grid. */}
              <>
              {/* THE MIDDLE COLUMN works like the right-hand one (founder,
                  2026-11-22: "the chart keeps its full height and the
                  position bubbles sit below it ... users scroll down to see
                  them"). The chart card takes the column's whole height,
                  floor 360px, at every width and whether or not a position
                  is open. While one is, the Positions HEADER (PositionCards)
                  is the column's last box, its bottom edge on the shared
                  baseline: the chart gives up exactly that header and the
                  gap above it, nothing more. Its cards hang BELOW the
                  baseline, taking no height in the column, and from `lg` the
                  column scrolls down to them on its own (`data-perps-middle`,
                  overflow-y) — the page and the other two columns do not
                  move, and neither does anything above the header. That
                  natural scroll is the whole "parallax": the chart and the
                  header slide up as one sheet as the cards come in; no
                  scroll-linked effect is drawn.
                  The scroller is 12px wider than its track, into the gap
                  before the right-hand column, with its gutter reserved
                  (`scrollbar-gutter: stable`), and the stack inside it keeps
                  the track's width (`--perps-middle-bar` is the gutter's
                  measured width, useMiddleColumn): the bar is drawn in the
                  gap, so the chart is exactly as wide as it always was and
                  nothing narrows when the cards open. `overflow-anchor:
                  none`, as on the right: content changing height while the
                  column is scrolled must not scroll it.
                  SHORT WINDOWS: while the header is there the chart's floor
                  from `lg` is 304px (360 − the header's 44 − the 12px gap),
                  so the chart is the flat chart less exactly the header row
                  at every height, and the header stays on the baseline down
                  to a 360px column — the same line the flat chart scrolls
                  at.
                  THE WHEEL: while the cards are open, a plain vertical wheel
                  anywhere in the column scrolls the column (useMiddleColumn
                  keeps it from the chart, whose wheel would zoom); zoom is
                  Ctrl / ⌘ + wheel (a trackpad pinch) and a sideways wheel
                  pans, as always. Closed, or flat, the chart has the wheel.
                  Under `lg` none of that applies: the column is in the
                  pane's scrolling flow (the grid scrolls), chart, then the
                  Positions header and (open) its cards, at natural height,
                  then the right-hand column. */}
              {/* The frame: the grid's box for the middle column, holding
                  the scroller and, beside it (so it does not scroll with the
                  chart), the "Show positions" shortcut. */}
              <div data-perps-middle-frame className="relative flex min-w-0 flex-col lg:min-h-0">
              <div
                ref={middleRef}
                data-perps-middle
                className="relative flex min-w-0 flex-col lg:-mr-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overflow-x-hidden lg:[overflow-anchor:none] lg:[scrollbar-gutter:stable] lg:supports-[not_selector(::-webkit-scrollbar)]:[scrollbar-width:thin]"
              >
              <div className="flex min-w-0 flex-col gap-3 lg:w-[calc(100%-12px+var(--perps-middle-bar,0px))] lg:flex-[1_0_auto]">
              <section
                className={cn(
                  CARD,
                  // 4px under the chart: its time axis is the card's last
                  // strip (founder, 2026-12-06; a row of timeframe buttons
                  // used to sit under it).
                  "flex min-h-[360px] min-w-0 flex-[1_0_360px] flex-col p-3 pb-1",
                  hasPositionsHeader && "lg:min-h-[304px] lg:basis-[304px]"
                )}
              >
                <div className="relative min-h-0 flex-1 select-none">
                  {/* `tools`: the chart draws its own indicator menu, top left. */}
                  <ChartStage
                    bars={bars}
                    state={chartState}
                    tools
                    onRetry={retry}
                    liveMode={liveMode}
                    livePrice={live.price.mid ?? live.price.mark}
                    fills={chartFills}
                    fillUnit={coin ?? undefined}
                    orders={chartOrders}
                    liquidations={chartLiquidations}
                    // The chart's timeframe, right after the tools (founder,
                    // 2026-12-06): a 28px box, 4px of gap before it.
                    cornerLead={<ChartTimeframeBox value={timeframe} options={TIMEFRAMES} onPick={pickTimeframe} />}
                    cornerLeadWidth={4 + 28}
                    // The P&L, then (only with a position open on this
                    // market) the TP / SL and close chips (founder,
                    // 2026-11-23; ChartPositionChips).
                    cornerExtra={
                      <>
                        <ChartPnlChip account={testnet.state.account} coin={coin} liveMark={live.price.mark} />
                        <ChartPositionChips testnet={testnet} coin={coin} liveMark={live.price.mark} />
                      </>
                    }
                    cornerExtraWidth={
                      CHART_PNL_CHIP_W +
                      (coin && testnet.state.account?.positions.some((p) => p.coin === coin && p.size !== 0)
                        ? CHART_POSITION_CHIPS_W
                        : 0)
                    }
                    // The chart starts under the corner row (8px in, 28px
                    // tall, 4px of air), so the row never covers the top
                    // price label (founder, 2026-11-23). The card is unchanged.
                    chartTop={40}
                    // THE CONFIDENCE SCORE'S CHART LAYER (founder, 2026-11-28):
                    // once the ticket's score has run, its patterns are drawn
                    // here (sweep blocks, head and shoulders, double tops, the
                    // Fibonacci levels), with the Overlays checkbox and the
                    // microscope read at the top of the chart. It replaces the
                    // plain detection overlay on this chart. Subscribers only:
                    // a non-subscriber gets no Max AI output in the DOM.
                    detectionOverlay={false}
                    analysisOverlay={
                      maxAiSubscribed ? (adapter) => (
                          // Both direct children of the price pane (ChartStage).
                          <>
                            <ConfidenceOverlayLayer adapter={adapter} coin={coin} chartTf={liveMode ? null : interval} />
                            <ThesisBubblesLayer adapter={adapter} coin={coin} bars={bars} />
                          </>
                        ) : undefined
                    }
                    // The header's right end: the Price | Funding switch
                    // (for everyone: funding is the venue's figure, not Max
                    // AI output), then the Max AI controls.
                    analysisControls={
                      <div className="flex items-start gap-1">
                        <ChartViewSwitch view={chartView} onView={setChartView} />
                        {maxAiSubscribed && <ConfidenceChartControls coin={coin} />}
                      </div>
                    }
                    analysisControlsWidth={CHART_VIEW_SWITCH_W + (maxAiSubscribed ? 4 + CONFIDENCE_CHIPS_W : 0)}
                    // The funding view is laid over the chart, which stays
                    // mounted under it.
                    chartHidden={chartView === "funding"}
                  />
                  {chartView === "funding" && <FundingView coin={coin} frame={fundingFrame} onFrame={setFundingFrame} top={40} />}
                </div>
              </section>
              {/* The selected market's card follows the live mark this
                  <LiveFeed> already holds; no second subscription. */}
              <PositionCards testnet={testnet} coin={coin} liveMark={live.price.mark} />
              </div>
              </div>
              {hasPositionsHeader && <PositionsShortcut scrollerRef={middleRef} />}
              </div>

              {/* ── Right-hand column ──────────────────────────────────── */}
              {/* `relative` makes this scroller the containing block for any
                  absolutely placed child (an sr-only label, a tooltip). Without
                  it such a child is positioned against the page, escapes the
                  clip and makes the whole page scroll.
                  The column's background and cards are the house two-tone
                  surfaces, the same as the first two columns (COLUMN.bg). */}
              {/* The scroller, and inside it the ONE stack of cards. Under
                  `lg` every card keeps its own height and the column is too:
                  it is in the pane's flow and the pane scrolls. From `lg` the column is as
                  tall as its grid row and the stack is BOTTOM-ANCHORED in
                  it: the book card flexes, the ticket keeps its height, the
                  Signals header is last and its bottom edge is the column's.
                  The open Signals body is below that edge and takes no
                  height in the stack, so it is the one thing the column
                  scrolls to, downward, from its top.
                  From `lg` the scroller is 12px wider than its 328px track,
                  into the page's own right padding, and the stack keeps the
                  track's width: a thin scrollbar, where the browser draws
                  one that takes room, is drawn in those 12px, beside the
                  cards and never over them. So the bar that appears when
                  the card opens (with the body cut by the column's bottom
                  edge, it is what says there is more) narrows nothing and
                  re-wraps nothing under the pointer, and the cards' right
                  edge is still the page content's.
                  WHICH BAR: the house one (globals.css: 6px, a thumb that
                  is always drawn) wherever the browser takes its styling.
                  `scrollbar-width` is therefore NOT set there — setting it
                  switches that styling off and hands the column the
                  system's bar, which on a system with overlay scrollbars
                  draws nothing at rest: the card would open with no sign of
                  it but the chevron, its body being under the baseline.
                  Only a browser without that styling gets the thin system
                  bar, so its bar still fits the 12px.
                  `overflow-anchor: none` from `lg`: with the column
                  scrolled, the browser's scroll anchoring would hold the
                  ticket's TOP still when the ticket grows into the book
                  (it scrolls back by the growth), which is Place Order and
                  the chips sliding down under the pointer. Unanchored, the
                  scroll position stays and the growth goes upward, as it
                  does with the column at its top. */}
              {/* The frame around the scroller, as the middle column's: it
                  holds the Signals shortcut, which must not scroll. */}
              <div data-perps-column-frame className="relative flex min-w-0 flex-col lg:min-h-0">
              <div
                ref={rightRef}
                data-perps-column
                className="relative flex min-w-0 flex-col rounded-2xl bg-[#0e100e] p-1.5 lg:-mr-3 lg:min-h-0 lg:flex-1 lg:overflow-x-hidden lg:overflow-y-auto lg:rounded-none lg:p-0 lg:[overflow-anchor:none] lg:supports-[not_selector(::-webkit-scrollbar)]:[scrollbar-width:thin]"
              >
              {/* From `lg` the stack is the column's height exactly (it
                  grows to it, and its own content is less: the book's basis
                  is zero and the Signals body has no height here), so the
                  cards flex against that height and `justify-end` holds
                  them on its bottom edge. Only when the ticket and the
                  Signals header alone are taller than the column (with the
                  ticket's short-window rhythm, PerpsTicket.tsx: a window
                  under about 715px high on Limit, 667px on Market) is the stack its content's height
                  instead: the column then scrolls to all of it, nothing is
                  cut off out of reach, and it rests scrolled to the stack's
                  bottom (useHoldPressedStill), so the Signals header is
                  still on the baseline and a growing ticket still grows
                  upward. `data-perps-stack` is how that hook finds it. */}
              <div data-perps-stack className="flex min-w-0 flex-col gap-1.5 max-lg:shrink-0 max-lg:[&>*]:shrink-0 lg:w-[328px] lg:flex-[1_0_auto] lg:justify-end">
                {market ? (
                  // Keyed by market: a switch remounts the ticket (its sending
                  // state and last result line) and the price / liquidation hooks
                  // together, as it always did.
                  <TicketStack
                    key={market.coin}
                    market={market}
                    bars={confBars}
                    confClosed={confClosed}
                    htfClosed={htfClosed}
                    confidenceTf={confidenceTf}
                    onConfidenceTf={pickConfidenceTf}
                    realOpenInterestUsd={mainnetCtx?.openInterest ?? null}
                    realOpenInterestStale={mainnetStale}
                    realOpenInterestPending={mainnetPending}
                    interval={interval}
                    closedBars={closedBars}
                    detections={detections}
                    patternsChecked={patternsChecked}
                    macro={macro}
                    book={book}
                    live={live}
                    barsLoading={maxAiSubscribed && (confState === "loading" || htfState === "loading")}
                    orderBook={orderBookCard}
                    ticket={ticket}
                    onTicket={setTicket}
                    testnet={testnet}
                    maxAiSubscribed={maxAiSubscribed}
                    tradable={tradable}
                    onLiquidations={setLiquidations}
                  />
                ) : (
                  <>
                    {orderBookCard}
                    {/* No market, so no ticket — and the ticket's title row is
                        where Cancel, the kill switch and Resume are opened
                        from. They must be reachable when the market list
                        cannot be loaded too, so the title row stands alone. */}
                    {testnet.state.flagged && (
                      <section className={cn(COLUMN_CARD, "flex min-w-0 items-center justify-between gap-2 p-3")}>
                        <h2 className={SECTION_TITLE}>Order ticket</h2>
                        <AccountMenu testnet={testnet} className="-my-1" />
                      </section>
                    )}
                    <SignalsCard patternsChecked={patternsChecked} locked={!maxAiSubscribed} />
                  </>
                )}
              </div>
              </div>
              {maxAiSubscribed && <SignalsShortcut scrollerRef={rightRef} />}
              </div>
              </>
        </div>
      </div>
        )}
      </LiveFeed>
    </MaxAiProvider>
  );
}

/** The ticket's result line from `lg`, written on the ticket CARD because
 *  the ticket itself is not to change: out of the flow at the place it would
 *  have had (no `top`, so its static position: 8px under the chips), one
 *  line; in full while the pointer is on it, on the card's own surface so
 *  what it covers does not show through. */
const RESULT_LINE_IN_SLOT = [
  "lg:[&>div>p[role=status]]:absolute lg:[&>div>p[role=status]]:inset-x-3 lg:[&>div>p[role=status]]:z-20",
  "lg:[&>div>p[role=status]]:truncate lg:[&>div>p[role=status]]:rounded-sm lg:[&>div>p[role=status]]:bg-[#151815]",
  "lg:[&>div>p[role=status]:hover]:whitespace-normal",
  "lg:[&>div>p[role=status]:hover]:shadow-[0_0_0_4px_#151815,0_0_0_5px_#232723]",
].join(" ");

/** The room the seven cells have: everything to the right of the lead. From
 *  `lg` it is a size container, so the two cells that give way can be
 *  dropped by this room itself — which is what is left after the lead, whose
 *  width follows the market's name and price — and not by the window's. */
const STRIP_ROOM = "min-w-0 lg:flex-1 lg:[container-type:inline-size]";
/** From `lg`: one line of EQUAL tracks, one per cell that is shown, across
 *  all of STRIP_ROOM, each cell at the left of its track. The two lists
 *  below are `contents` there, so the seven cells are this grid's own items
 *  and a dropped cell takes its track with it.
 *  Below `lg`: the two lists stacked, as two of the strip's three lines. */
const STRIP_CELLS =
  "flex min-w-0 flex-col gap-y-1 lg:grid lg:grid-flow-col lg:auto-cols-[minmax(0,1fr)] lg:gap-x-4";
/** A track has to hold its cell's figure and the gap: Available is money
 *  and is never cut, and a six-figure balance is about 90px. So six tracks
 *  need 6 × 106 of room and five need 5 × 106; with less, Open interest goes,
 *  then Funding. (The P&L is on the chart, not a track.) The position is the one cell
 *  that shortens instead, with an ellipsis. */
const DROP_FIRST = "lg:[@container(max-width:635px)]:hidden";
const DROP_SECOND = "lg:[@container(max-width:529px)]:hidden";
/** The strip's market figures. Below `lg`: one line that scrolls sideways
 *  inside itself when it is too long; the scrollbar is not drawn, so it
 *  cannot add height. The gap is a step tight so the four fit a 390px screen
 *  unscrolled. */
const MARKET_CELLS =
  "flex min-w-0 gap-x-4 gap-y-2 max-lg:overflow-x-auto max-lg:[scrollbar-width:none] max-lg:[&::-webkit-scrollbar]:hidden lg:contents";
/** The account's two: always one line, at every width. */
const ACCOUNT_CELLS = "flex min-w-0 gap-x-5 lg:contents";

/** Shown only where the Funding cell is not: the same room rule as
 *  DROP_SECOND, the other way round. Under `lg` Funding is always there. */
const TAG_WHEN_FUNDING_DROPPED = "hidden lg:[@container(max-width:529px)]:inline";
// (The tag inside carries `max-lg:hidden` itself; this wrapper only decides
// which of the two cells shows it from the breakpoint up.)

/** The strip's one freshness mark: the market figures are the last ones
 *  read, not current. On the label's line, so the strip keeps its height. */
function StaleTag({ className }: { className?: string }) {
  return <span className={cn("font-bold normal-case tracking-normal text-[#eab308]", className)}>Stale</span>;
}

/** One figure of the top strip: its label over its value. */
function StripCell({
  label,
  className,
  valueClassName,
  tag,
  children,
}: {
  label: string;
  className?: string;
  valueClassName?: string;
  /** Printed after the label, on its line. */
  tag?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={cn("shrink-0", className)}>
      <dt className={cn(MICRO, "whitespace-nowrap")}>
        {label}
        {tag}
      </dt>
      <dd className={cn("whitespace-nowrap text-[12px] font-bold tabular-nums", valueClassName)}>{children}</dd>
    </div>
  );
}

/** The chip's figure is green (founder, 2026-11-23) — at zero too. A loss
 *  keeps the loss colour: green on a minus would read as a gain. The sign is
 *  written out either way. Unknown is grey. */
const chipTone = (pnl: number | null) => (!known(pnl) ? "text-[#8b938b]" : pnl < 0 ? "text-[#fb7185]" : "text-[#4ade80]");

/** The width the P&L chip is assumed to take on the chart's corner row, with
 *  the 4px gap before it, until ChartStage has measured the row (it then
 *  keeps clear exactly what is drawn). With a position open on the market
 *  the two position chips add CHART_POSITION_CHIPS_W. */
const CHART_PNL_CHIP_W = 204;

/** The P&L on the chart's corner row, right of Liquidations (founder,
 *  2026-11-23). It is THE PAIR'S OWN (founder, 2026-12-06): it names the
 *  market on screen ("BTC PNL") and gives the P&L of the position there, and
 *  $0.00 on a market with no position; switch the pair and it switches with
 *  it (headerPnl.ts — it used to fall back to the wallet's total). The
 *  row's own chip shape (the triggers' height, border and backdrop) with the
 *  strip's heaviest figure in it. It follows the tab's single live mark
 *  (handed in — nothing here may open a subscription). signedUsd writes the
 *  + or − out, so colour is never the only thing telling a gain from a loss;
 *  unknown is "—". Read-only: not a control, nothing here may ever send. */
function ChartPnlChip({
  account,
  coin,
  liveMark,
}: {
  account: TestnetAccount | null;
  coin: string | null;
  liveMark: number | null;
}) {
  const { open, pnl } = headerPnl(account, coin, liveMark);
  // The market's ticker as the list writes it ("kPEPE"), then PNL. MICRO
  // upper-cases the label; the ticker keeps its own case.
  const ticker = coin ? tickerOf(coin) : "";
  const label = ticker ? `${ticker} PNL` : "PNL";
  // The label is shown WHOLE or not at all (a cut "P…" reads as broken): on
  // a narrow row it is dropped, before paint, the moment it would be cut; it
  // comes back whenever the room can have grown (the chart stage resized) or
  // the label changed. The amount is money and is never cut.
  const chipRef = useRef<HTMLDivElement | null>(null);
  const labelRef = useRef<HTMLSpanElement | null>(null);
  const [labelOn, setLabelOn] = useState(true);
  // The row's own chrome after the chips (the liquidation-label pin) coming
  // or going changes the room as a resize would.
  const room = useChartRowRoom();
  const [seenLabel, setSeenLabel] = useState({ label, room });
  if (label !== seenLabel.label || room !== seenLabel.room) {
    setSeenLabel({ label, room });
    setLabelOn(true);
  }
  useEffect(() => {
    const stage = chipRef.current?.parentElement?.parentElement?.parentElement;
    if (!stage || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setLabelOn(true));
    ro.observe(stage);
    return () => ro.disconnect();
  }, []);
  // After every render (the amount ticks): drop the label if it is cut. It
  // only ever sets false while true, so it cannot loop.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberately after every render
  useLayoutEffect(() => {
    const el = labelRef.current;
    if (labelOn && el && el.scrollWidth > el.clientWidth + 0.5) setLabelOn(false);
  });
  return (
    <div
      ref={chipRef}
      // Not a live region: it ticks with the price, and a screen reader
      // would be read every tick. Its text is there to read on demand.
      data-chart-pnl={open ? "position" : "flat"}
      title={`${label} ${signedUsd(pnl)}`}
      // A grid whose label column is minmax(0, max-content): the chip's
      // smallest size is its amount (plus padding), so on a narrow row the
      // label is what gives way. It shrinks far ahead of the position chips
      // beside it (shrink-[1000]).
      className={cn(
        "pointer-events-none grid h-7 shrink-[1000] items-center whitespace-nowrap rounded-lg border border-[#232723] bg-[#151815]/90 px-2 backdrop-blur-sm",
        labelOn ? "grid-cols-[minmax(0,max-content)_auto] gap-1.5" : "grid-cols-[auto]"
      )}
    >
      {labelOn && (
        <span ref={labelRef} className={cn(MICRO, "min-w-0 overflow-hidden")}>
          {ticker && <span className="normal-case">{ticker}</span>}
          {ticker ? " PNL" : "PNL"}
        </span>
      )}
      <span className={cn("shrink-0 text-[14px] font-extrabold leading-none tabular-nums", chipTone(pnl))}>
        {signedUsd(pnl)}
      </span>
    </div>
  );
}

/** The account's two cells at the end of the top strip: what the test
 *  wallet can still put into a trade and its position in the market on
 *  screen. Account facts, not Max AI output, so a non-subscriber gets them
 *  too. Every figure is the venue's own from the account state the tab
 *  already polls. Unknown is "—", never a made-up number. Read-only: nothing
 *  here is a control, and nothing here may ever send. (The P&L is on the
 *  chart: ChartPnlChip.) */
function AccountCells({
  account,
  coin,
}: {
  /** The test wallet's state; null while it is not known or cannot be read. */
  account: TestnetAccount | null;
  /** The market on screen. */
  coin: string | null;
}) {
  const position = account && coin ? (account.positions.find((p) => p.coin === coin && p.size !== 0) ?? null) : null;
  return (
    <>
      <StripCell label="Available">{usd(account?.withdrawable)}</StripCell>
      <StripCell label="Position" className="min-w-0 shrink" valueClassName="truncate">
        {!account || !coin ? (
          "—"
        ) : !position ? (
          "None"
        ) : (
          <>
            {/* The sign is written out and the side is a word; the colour
                only repeats them. */}
            {position.size > 0 ? "+" : "−"}
            {Math.abs(position.size).toLocaleString("en-US", { maximumFractionDigits: 8 })} {position.coin}{" "}
            <span className={position.size > 0 ? "text-[#4ade80]" : "text-[#fb7185]"}>
              {position.size > 0 ? "Long" : "Short"}
            </span>
          </>
        )}
      </StripCell>
    </>
  );
}

/** The ONE live-price subscription per market (a second mount would open a
 *  second set of subscriptions), as a component of its own so a tick
 *  re-renders what it wraps and not the tab. Elements built by the tab and
 *  only referenced inside (the strip's market figures, the market list, the
 *  order book card) keep their identity and are skipped. */
function LiveFeed({ coin, children }: { coin: Parameters<typeof useLivePrice>[0]; children: (live: LivePriceFeed) => ReactNode }) {
  const live = useLivePrice(coin);
  return <>{children(live)}</>;
}

/** How the market-analysis block is drawn INSIDE the Signals card: a plain
 *  sub-section, never a card frame and no side padding of its own, so there
 *  is no card inside a card. NO rule above it: its heading sits directly
 *  under the checks line, with nothing between the two. It is the
 *  Signals card's last block, so the card's own padding is the space under it. */
const AREA_SUBSECTION = "min-w-0 pt-1";

/** The order ticket card and the Signals card: the blocks that share one
 *  ticket. usePerpsAnalysis runs HERE, once and always — outside the Signals
 *  card's body — so the ticket's Confidence wheel and check button work with
 *  that card closed, read the same analysis object as the blocks inside it,
 *  and the liquidation / volume hooks are mounted once per market (the live
 *  price comes from the tab's single mount).
 *  ORDER IS FIXED: the ticket card (heading, top row with the wheel, controls,
 *  Place Order, size chips — it ends there); the Signals card immediately
 *  after it. The card mounts its body only while open, and the body is not
 *  rendered at all for a non-subscriber or with Max AI off. Everything in
 *  this component is keyed by market, so the body starts over on a switch.
 *  The ticket fields stay in PerpsTab (`ticket` / `onTicket`): anything that
 *  fills them — see withTicketLevels in PerpsTicket.tsx — goes through
 *  `onTicket` and is graded by the same check. */
function TicketStack({
  market,
  bars,
  confClosed,
  htfClosed,
  confidenceTf,
  onConfidenceTf,
  realOpenInterestUsd,
  realOpenInterestStale,
  realOpenInterestPending,
  interval,
  closedBars,
  detections,
  patternsChecked,
  macro,
  book,
  live,
  barsLoading,
  orderBook,
  ticket,
  onTicket,
  testnet,
  maxAiSubscribed,
  tradable,
  onLiquidations,
}: {
  /** From PerpsTab's prop of the same name; only passed on from here. */
  maxAiSubscribed: boolean;
  /** False for a market the test network does not list (PerpsTicket). */
  tradable: boolean;
  /** Told the clusters of this market's ONE liquidation read (the Signals
   *  card's own, same range and exchange) for the chart's Liquidations tool. */
  onLiquidations: (l: ChartLiquidations & { coin: string }) => void;
  /** The order book card (keyed "book"). It is placed HERE, beside the ticket
   *  card, because the two change places in the single column. */
  orderBook: ReactElement;
  market: PerpMarket;
  /** The Confidence timeframe's candles, the forming one included. */
  bars: Bar[];
  /** The same, closed only: the score's signals are read on these. */
  confClosed: Bar[];
  /** The higher timeframe's closed candles (support and resistance). */
  htfClosed: Bar[];
  /** The Confidence timeframe (the master switch) and its setter. */
  confidenceTf: ConfidenceTf;
  onConfidenceTf: (tf: ConfidenceTf) => void;
  /** Mainnet's open interest for this market, USD, or null until read. */
  realOpenInterestUsd: number | null;
  /** Mainnet's read has stopped answering: the figure above is a kept one. */
  realOpenInterestStale: boolean;
  /** Mainnet's first read for this venue has not answered yet. */
  realOpenInterestPending: boolean;
  /** The CHART's timeframe; the analysis box names it. */
  interval: CandleInterval;
  /** The CHART's closed candles; the analysis levels are worked out on these. */
  closedBars: Bar[];
  detections: Detection[];
  patternsChecked: boolean;
  macro: { feed: MacroFeed | null; state: MacroState };
  book: Book | null;
  /** The tab's single live-price feed for this market. */
  live: LivePriceFeed;
  /** True while this market's candles are still loading. */
  barsLoading: boolean;
  ticket: TicketFields;
  onTicket: (t: TicketFields) => void;
  testnet: Testnet;
}) {
  const analysis = usePerpsAnalysis({
    market,
    bars,
    closedBars: confClosed,
    htfBars: htfClosed,
    timeframe: confidenceTf,
    realOpenInterestUsd,
    realOpenInterestStale,
    realOpenInterestPending,
    detections,
    patternsChecked,
    macro,
    book,
    ticket,
    // Size risk reads the test wallet's account value.
    equity: testnet.state.account?.accountValue ?? null,
    live,
    barsLoading,
    maxAi: maxAiSubscribed,
  });
  // Handed up rather than read a second time: a second useLiquidationHeat
  // would double the candle and source requests and could sit on another
  // range. Null while the read is loading or unavailable; a stale read keeps
  // its last clusters, as the Signals card does.
  //
  // WHICH clusters: CoinGlass's when it answers, Sigma's estimate otherwise.
  // The read's `heat` becomes CoinGlass's map the moment it answers, and that
  // map is on real-market prices with its sides decided against the
  // real-market mark (`heat.markPx`, the newest close in CoinGlass's own
  // reply). Laid on this chart's axis as they are, the bands would sit at
  // prices that are not the chart's and a long band could land above price.
  // So each cluster is placed at the SAME PERCENT DISTANCE from the chart's
  // mark (rescaleClustersToChart, which also holds every standing band to its
  // side of the mark). The chart's mark is the one Sigma's estimate is sided
  // against, or the market's own before the estimate has one. When CoinGlass
  // has nothing (no key, a plan without the heatmap, a range it does not
  // serve, a failure) the bands are Sigma's own model for this market
  // (`estimate`, the same on every path of the read) under "(est.)". The
  // sizes then change unit: CoinGlass's are model intensity, printed with no
  // "$", and the popover names CoinGlass with its attribution link.
  const heatRead = analysis.analysis.heat;
  const outsideHeat = heatRead?.source?.kind === "coinglass" ? (heatRead.heat ?? null) : null;
  const outsideNetwork = heatRead?.source?.network;
  const outsideUrl = heatRead?.source?.kind === "coinglass" ? heatRead.source.url : undefined;
  // The market's mark is HELD (holdChartMark: it follows only past the
  // estimate's own drift) — it changes on every poll, and every change would
  // re-place every band.
  const [heldMark, setHeldMark] = useState(market.markPx);
  const fallbackMark = holdChartMark(heldMark, market.markPx);
  if (fallbackMark !== heldMark) setHeldMark(fallbackMark);
  const chartMark = heatRead?.estimate?.heat?.markPx ?? fallbackMark;
  const estimateClusters = heatRead?.estimate?.heat?.clusters ?? null;
  const chosen = useMemo(
    () =>
      chooseChartClusters({
        outside:
          outsideHeat !== null && outsideNetwork !== undefined
            ? { clusters: outsideHeat.clusters, markPx: outsideHeat.markPx, network: outsideNetwork, grid: outsideHeat }
            : null,
        chartNetwork: CHART_NETWORK,
        chartMark,
        estimate: estimateClusters,
      }),
    [outsideHeat, outsideNetwork, chartMark, estimateClusters]
  );
  const liqOutside = chosen.outside;
  const liqClusters = chosen.clusters;
  const liqEstimated = !liqOutside;
  const liqUnit = chosen.unit;
  // The outside map's time × price grid, placed on the chart's price axis
  // like its clusters; null for Sigma's estimate (bands, as before).
  const liqGrid = chosen.grid;
  const liqSource = useMemo(
    () => (liqOutside ? { name: "CoinGlass", url: outsideUrl } : null),
    [liqOutside, outsideUrl]
  );
  // The range goes up with them, and its setter: the chart's Liquidations
  // dropdown sets the SAME range the Signals card's pills set, on this one
  // read. There is no second range to drift from it.
  const liqRange = heatRead?.range;
  const liqOnRange = heatRead?.onRange;
  // What CoinGlass RECORDED as liquidated over the same range (US dollars,
  // past positions): the dropdown's "Liquidated" row. Only a current answer
  // for this very range; the bands above stay whatever they are.
  const rec = (heatRead as { recorded?: LiqTotals | null } | undefined)?.recorded ?? null;
  const recExchange = (heatRead as { exchange?: LiqExchange } | undefined)?.exchange;
  // The page's ONE exchange choice, for the chart chip's cycler: the same
  // stored value and setter the Signals card's selector uses, never a copy.
  const liqOnExchange = heatRead?.onExchange;
  const liqPerExchange = (heatRead as { perExchange?: boolean } | undefined)?.perExchange;
  const recLong = rec !== null && !rec.stale && rec.window === liqRange ? rec.longUsd : null;
  const recShort = rec !== null && !rec.stale && rec.window === liqRange ? rec.shortUsd : null;
  const recUrl = rec?.url;
  const recSource = rec?.source.label;
  const liqRecorded = useMemo(
    () =>
      recLong !== null && recShort !== null && liqRange !== undefined && recSource !== undefined && recExchange !== undefined
        ? { longUsd: recLong, shortUsd: recShort, range: liqRange, exchange: recExchange, source: { name: recSource, url: recUrl } }
        : null,
    [recLong, recShort, liqRange, recExchange, recSource, recUrl]
  );
  const coinOfRead = market.coin;
  useEffect(() => {
    onLiquidations({
      coin: coinOfRead,
      clusters: liqClusters,
      estimated: liqEstimated,
      range: liqRange,
      onRange: liqOnRange,
      unit: liqUnit,
      source: liqSource,
      recorded: liqRecorded,
      exchange: recExchange,
      onExchange: liqOnExchange,
      perExchange: liqPerExchange,
      grid: liqGrid,
    });
  }, [onLiquidations, coinOfRead, liqClusters, liqEstimated, liqRange, liqOnRange, liqUnit, liqSource, liqRecorded, recExchange, liqOnExchange, liqPerExchange, liqGrid]);
  // The analysis box's own choices (dismissed; which side levels were asked
  // for) are held HERE, not in the box: the box lives in the Signals card's body,
  // which is unmounted while the Signals card is closed, and would otherwise
  // forget them on every collapse. Same lifetime as before — this component is keyed by market.
  const [levelsDismissed, setLevelsDismissed] = useState(false);
  const [levelsAskedFor, setLevelsAskedFor] = useState<"buy" | "sell" | null>(null);
  const singleColumn = useSingleColumn();
  const spacerRef = useHoldPressedStill();
  // The book's "Expand order book" door while the book card is hidden (from
  // `lg`, a short window: `data-book-depth="0"`, see `orderBookCard`): in the
  // ticket's title row, so the modal can still be opened where it is most
  // use. Shown by CSS from the stack's state, so it appears and goes with the
  // card in the same frame; the card's own button is the door otherwise.
  const bookDoor = (
    <ExpandBookButton
      book={book}
      coin={market.coin}
      className="hidden lg:[[data-perps-stack]:has([data-book-depth='0'])_&]:flex"
    />
  );
  const ticketCard = (
    // `data-ticket-card`: useHoldPressedStill leaves presses in here alone.
    // From `lg` the card is bottom-anchored, so anything that makes it
    // taller pushes Place Order and the chips UP. The result line arrives on
    // its own, after the reply, with the pointer still on Place Order — so
    // its one line is RESERVED under the chips (26px: the line and its 8px
    // margin) and the line itself is taken OUT of the flow, into that slot:
    // the card's height is the same with it and without it, at any length.
    // It is one line there, cut with an ellipsis (the app's own sentences
    // run to three lines at this width, and each extra line used to move a
    // size chip to where Place Order had been). Under the pointer it opens
    // in full, downward, over the card's edge — an overlay, so still
    // nothing moves. The whole sentence stays in the status region for a
    // screen reader. The selector is PerpsTicket's result line: the one
    // `p[role=status]` that is a child of its root.
    // Under `lg` the card is top-anchored and the line is in flow, as it
    // always was.
    // `data-settling` (useHoldPressedStill): for the moment after the
    // Signals card was closed with the column scrolled, the card takes no
    // pointer input, so a second press cannot land on it as it slides back.
    <section
      key="ticket"
      data-ticket-card
      className={cn(
        COLUMN_CARD,
        "min-w-0 p-3 lg:relative lg:shrink-0 lg:pb-[38px] lg:[@media(max-height:860px)]:pt-2 lg:[@media(max-height:860px)]:pb-[28px] lg:[[data-settling]_&]:pointer-events-none",
        RESULT_LINE_IN_SLOT
      )}
    >
      <PerpsTicket
        market={market}
        ticket={ticket}
        onTicket={onTicket}
        testnet={testnet}
        analysis={analysis}
        maxAiSubscribed={maxAiSubscribed}
        tradable={tradable}
        titleAction={bookDoor}
        onConfidenceTf={onConfidenceTf}
      />
    </section>
  );
  return (
    <>
      {/* Book then ticket; ticket then book in the single column. Rendered in
          that order (not re-sequenced with CSS) so keyboard and screen-reader
          order is the order on screen; the keys make it a move, so neither
          card remounts when the window crosses the breakpoint. */}
      {singleColumn ? [ticketCard, orderBook] : [orderBook, ticketCard]}
      {/* THE ONE MAX AI CARD, at every width, and one instance of its body:
          a single dropdown with the Max AI switch in its header. Its body,
          in the founder's order: the analysis chart, the liquidation
          card at full size, then the dropdown rows — signal metrics,
          patterns (the card's own readout, handed back here to be that
          row's content), prediction markets, scheduled catalysts — and last the
          checks line with the market-analysis block directly under it (the
          seven check rows are in the checks line's panel). The body is handed
          over for a subscriber only; the card draws it only with Max AI on. */}
      <SignalsCard
        patternsChecked={patternsChecked}
        locked={!maxAiSubscribed}
        noteId={MAXAI_SUBSCRIPTION_NOTE_ID}
        // useHoldPressedStill's spacer: the last thing in the column, after
        // the Signals body, zero-height until a press below the ticket
        // would otherwise let the scroller clamp. Rendered for a
        // non-subscriber too: the Signals card collapses for everyone.
        tail={<div ref={spacerRef} aria-hidden />}
        area={
          maxAiSubscribed
            ? (patterns) => (
                <>
                  <MaxAiSections analysis={analysis} symbol={`${tickerOf(market.coin)}-PERP`} patterns={patterns} />
                  <div className="border-t border-[#232723] pt-2.5">
                    <MaxAiChecksLine result={analysis.check} />
                    {MAX_AI_SUGGESTED_LEVELS && (
                      <AnalysisLevelsSlot
                        market={market}
                        interval={interval}
                        closedBars={closedBars}
                        ticket={ticket}
                        onTicket={onTicket}
                        dismissed={levelsDismissed}
                        onDismissed={setLevelsDismissed}
                        askedFor={levelsAskedFor}
                        onAskedFor={setLevelsAskedFor}
                        className={AREA_SUBSECTION}
                      />
                    )}
                  </div>
                </>
              )
            : undefined
        }
      />
    </>
  );
}

/** ANALYSIS LEVELS (behind MAX_AI_SUGGESTED_LEVELS, off until reviewed).
 *  Entry, stop and target worked out by fixed rules for the side the user has
 *  ALREADY chosen — it never picks a direction. "Use these levels" only fills
 *  three ticket fields through the same setter the inputs use. Filling the
 *  fields sends nothing: there is no review step, and the only thing that
 *  sends an order is a click on the ticket's Place Order button. Nothing here can
 *  send an order, and nothing here may ever call testnet.place. */
function AnalysisLevelsSlot({
  market,
  interval,
  closedBars,
  ticket,
  onTicket,
  dismissed,
  onDismissed: setDismissed,
  askedFor,
  onAskedFor: setAskedFor,
  className,
}: {
  market: PerpMarket;
  interval: CandleInterval;
  closedBars: Bar[];
  ticket: TicketFields;
  onTicket: (t: TicketFields) => void;
  /** Held by TicketStack so they survive the Signals card closing. */
  dismissed: boolean;
  onDismissed: (v: boolean) => void;
  /** The box never offers levels for a side the user did not ask about: Long
   *  is only the ticket's default. Levels appear after the user asks for them
   *  for the side now on the ticket, and a side flip asks again. */
  askedFor: "buy" | "sell" | null;
  onAskedFor: (side: "buy" | "sell" | null) => void;
  /** The frame of whichever of its three states is showing. It lives inside
   *  the Signals card, so the caller passes a sub-section, not a card. */
  className: string;
}) {
  const side = ticket.side;
  // Changes only when the live price moves a 0.1% step against the last close,
  // so the levels are re-tested against it without rebuilding on every tick.
  const lastClosedClose = closedBars[closedBars.length - 1]?.close ?? 0;
  const liveStep =
    lastClosedClose > 0 && market.markPx > 0
      ? Math.round(((market.markPx - lastClosedClose) / lastClosedClose) * 1000)
      : 0;
  const levels = useMemo(() => {
    // Worked out from the last COMPLETED candle, so the numbers hold still
    // between candle closes instead of moving with every tick.
    const lastClose = closedBars[closedBars.length - 1]?.close ?? null;
    const raw = computeAnalysisLevels({ side, bars: closedBars, lastPrice: lastClose });
    const snapped = raw && snapAnalysisLevels(raw, (p) => roundPrice(p, market.szDecimals));
    if (!snapped) return null;
    // Out of date once the live price has left the space between the stop and
    // the target: filling them then would hand over a stop already crossed.
    const live = lastClose != null ? lastClose * (1 + liveStep / 1000) : null;
    const lo = Math.min(snapped.stop, snapped.target);
    const hi = Math.max(snapped.stop, snapped.target);
    if (live == null || !(live > lo && live < hi)) return null;
    return {
      ...snapped,
      basis: { ...snapped.basis, entry: `The close of the last completed ${interval} candle.` },
    };
  }, [side, closedBars, market.szDecimals, interval, liveStep]);
  const same = (text: string, level: number) => text.trim() !== "" && Number(text) === level;
  const applied =
    levels != null &&
    ticket.type === "limit" &&
    same(ticket.price, levels.entry) &&
    same(ticket.stop, levels.stop) &&
    same(ticket.target, levels.target);

  if (dismissed)
    return (
      <button
        type="button"
        onClick={() => setDismissed(false)}
        className={cn(
          className,
          "block w-full text-left text-[11.5px] font-semibold text-[#8b938b] transition hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        )}
      >
        Show market analysis · analysis, not advice
      </button>
    );
  if (askedFor !== side)
    return (
      <div className={className}>
        <div className="flex items-center justify-between gap-2">
          <span className={MICRO}>Market analysis</span>
          <span className="rounded border border-[#232723] px-1.5 py-px text-[10px] font-bold uppercase tracking-wide text-[#8b938b]">
            Analysis, not advice
          </span>
        </div>
        {/* NO helper text under the heading (founder, 2026-11-21): the
            heading, the tag and the two buttons are the whole block. */}
        <div className="mt-2.5 flex gap-2">
          <button
            type="button"
            onClick={() => setAskedFor(side)}
            className={cn("h-8 rounded-lg px-3 text-[12px] font-bold", COLUMN_BUTTON, FOCUS_RING)}
          >
            Work out levels for this {side === "buy" ? "long" : "short"}
          </button>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            className="h-8 rounded-lg px-2 text-[12px] font-bold text-[#8b938b] transition hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            Dismiss
          </button>
        </div>
      </div>
    );
  return (
    <AnalysisLevelsBox
      levels={levels}
      side={side}
      applied={applied}
      // A LIMIT ticket at the entry, so the check grades exactly the three
      // numbers shown (a market ticket is graded at the moving last price).
      onUse={(l) =>
        onTicket({
          ...withTicketLevels(ticket, { price: l.entry, stop: l.stop, target: l.target }),
          type: "limit",
        })
      }
      onDismiss={() => setDismissed(true)}
      // Every digit of the venue-rounded level: these are the numbers written
      // to the ticket, and a shortened one would not add up to 2:1.
      format={(p) => `$${p.toLocaleString("en-US", { maximumFractionDigits: 8 })}`}
      className={className}
    />
  );
}
