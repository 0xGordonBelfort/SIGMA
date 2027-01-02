"use client";
// Sigma Perps — the body of the Sigma Terminal's Perps tab: live TEST-NETWORK
// markets, candles, order book, funding and open interest, with the Max AI
// core (overlay, signals rail, pre-trade checks) running on the real candles.
// Nothing here touches a wallet or signs; the ticket's trade() is the only
// path to the testnet order route (one click, no review step).
//
// THE PAGE IS THE PERPS MOCKUP'S LAYOUT (sigma-perps-ux, Rounds 1 to 13;
// built 2026-12-06 on the founder's order to put the mockup in beta). Three
// columns under one strip, their bottoms on one line, the page's BASELINE:
//   LEFT    the order book, which takes the height that is spare; Create and
//           the rank bar; the Confidence card; the Max AI Signals card.
//   MIDDLE  the chart; under it, on the baseline, the tab strip (Holders,
//           Thesis, TWAPs, Positions, Orders, History, and Close All).
//   RIGHT   the market search with the list picker; four markets at a time;
//           the order ticket; the Account card.
// Three cards sit on the baseline and have content that opens or hangs
// UNDER it — Max AI Signals, the tab strip's panel, Account. That content
// takes no height in its column, so nothing above the baseline ever moves
// for it; its column alone scrolls down to it, and a round arrow on the
// seam above each scrolls there and back (SeamArrow).
// WHAT THIS LAYOUT REPLACED. Each line is a decision the founder made for
// beta, with its date, and the round of the mockup that reverses it:
//   • 2026-11-21: the left rail shows the market list on Perps (from
//     2026-11-29, every token in one bubble with five markets pinned at its
//     foot). → Round 9: the rail is the page's left column and holds the
//     order book; the market search and list are the top of the right-hand
//     column (Round 13: a list picker, four rows at a time; no pinned rows).
//   • 2026-11-21: the right-hand column reads order book, order ticket,
//     Signals card, with the book its one flexible card. → Rounds 4 to 9:
//     it reads market search and list, order ticket, Account; the list is
//     its flexible block, and the book is the left column's.
//   • 2026-11-21: the ticket's top row is the check button, the Confidence
//     wheel and the market-read badge. → Rounds 2 and 5: Confidence is a
//     card of its own in the left column, under the rank bar.
//   • 2026-11-21: the Signals card is the right-hand column's one dropdown,
//     under the ticket. → Rounds 4 to 6: it is the left column's last card,
//     6px under the Confidence card; it still opens downward.
//   • 2026-11-21: the account menu's trigger is an icon in the ticket's
//     title row. → Round 4: the ticket has no title; Account is a card on
//     the right-hand column's baseline (AccountMenu.tsx).
//   • 2026-11-21: the ticket's rows (Size (USD), the TP / SL pill, the
//     leverage slider always open, "Place Order", 8px gaps). → Rounds 4, 6
//     and 7: PerpsTicket.tsx has the new rows.
//   • 2026-11-21: the strip's lead is the market's name in type, and its
//     cells are equal tracks across the whole strip. → Round 7: the pair
//     (PairLead.tsx), and six 98px cells packed at the strip's right end.
//   • 2026-11-22: Positions is a header under the chart, drawn only while a
//     position is open. → Round 10: the tab strip is always there and
//     Positions is one of its six tabs (ActivityTabs.tsx).
//   • 2026-11-22 / 23: "Show positions" and the Signals shortcut — arrows
//     that also showed while a card was closed, opened it, and hid once its
//     content was in view. → Round 13: an arrow only while there is content
//     under the baseline; it scrolls down, and back up.
// What was NOT changed by it: everything about how an order is made and
// sent, every Max AI rule, and the chart (its Rounds 14 to 16 items were
// built first, in this arrangement's predecessor).
//
// THE TOP STRIP carries the pair, its price and 24h change, then the market
// figures (oracle, 24h volume, open interest, funding) and, after them in
// the same cells, the account's two (founder, 2026-11-21): what is available
// to trade and the position in the market on screen. The position's PNL is
// on the chart's corner row. After the Position label, on its line, sits a
// small diamond tile: where the diamond animation of a fill starts (founder,
// 2026-12-11; FillDiamondFx.tsx).
// THE LEFT COLUMN is the app's left rail while the tab is mounted in the
// shell (perpsSidebar.ts, LeftSidebar.tsx): the rail hands over two slots
// and its frame, and the order book, the Confidence card and the Signals
// card are portalled into them, with the rail's own Create and rank bar
// between. Where there is no rail to take them (the preview, or under the
// grid's breakpoint, where the shell hides the rail) the tab draws the same
// column itself. While the rail shows the Sigma nav instead, the three cards
// are not on screen, as the market list was not.
// THE MIDDLE COLUMN is the chart card, which keeps the column's height less
// the tab strip, and the strip on the baseline. The panel of the tab in use
// hangs under it and is reached by the middle column's own scroll
// (useMiddleColumn).
// THE RIGHT-HAND COLUMN IS BOTTOM-ANCHORED from the grid's breakpoint up
// (founder, 2026-11-21): it is exactly as tall as the other columns, and
// with the Account card closed it has nothing to scroll. The market search
// and list are the one flexible block — they take all the height the ticket
// and the Account header leave — so the Account header's bottom edge is the
// column's. A ticket that gets taller (Limit, a take profit, a stop loss)
// grows UPWARD into the list: the action button, the chips and the Account
// header stay where they are.
// THE ACCOUNT CARD AND THE SIGNALS CARD OPEN DOWNWARD, PAST THE BASELINE
// (founder, 2026-11-21, for the Signals card): the body takes no height in
// its column's stack, so nothing above it moves, and that column alone
// scrolls down to it, with a thin scrollbar beside the cards (it narrows
// nothing). Closing the card puts the column back at its top.
// ON A WINDOW TOO SHORT for the ticket and the Account header together (the
// list has nothing left to give) the right-hand stack is taller than its
// column, and the column is kept scrolled to the stack's BOTTOM: the growth
// still leaves by the column's top, and the action button, the chips and
// the Account header still do not move (useHoldPressedStill).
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
// and handed to the main chart, to the chart's P&L chip, to the tab strip's
// position cards and down to the ticket's analysis: a second mount would
// open a second set of subscriptions. It is a component and not a hook in
// the tab body so a tick does not re-render the whole tab.
// It must compute the pre-trade analysis once (TicketStack) so the wheel, the
// checks line and the Signals card's body cannot disagree. `maxAiSubscribed` is the
// single place the Max AI subscription gate is decided; nothing below reads
// billing itself, and the gate never touches the order button. User-facing
// copy never names the venue; it keeps "testnet" / "test network" so nobody
// takes this for real.
// NOT SUBSCRIBED (the mockup's Round 13, on top of the rule that no Max AI
// output reaches a non-subscriber): the Signals card is greyed out, with no
// switch and no chevron, and cannot open; the chart's Liquidations chip is
// greyed out and takes no input, and no liquidation layer is drawn.
// BELOW THE GRID'S ONE BREAKPOINT (Tailwind `lg`, 1024px) the tab is a single
// column: chart, tab strip and panel, the right-hand column (market search
// and list, ticket, Account), then the left column's cards (order book,
// Confidence, Signals). Phones and tablets do not mount the tab at all
// (LaunchpadPageLayout); that arrangement exists for the development door
// and has not been designed.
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
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
import { ChevronDown } from "lucide-react";
import { createPortal } from "react-dom";
import {
  getPerpsSidebar,
  getPerpsSidebarServer,
  registerPerpsShell,
  setPerpsBaseline,
  subscribePerpsSidebar,
} from "@/components/nav/perpsSidebar";
import { useDemoMode } from "@/components/beta/DemoModeContext";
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
import { ChartStage, STRIP_ROOM as CHART_STRIP_ROOM } from "@/features/max-ai/standalone/ChartStage";
import { createReadoutStore } from "@/features/max-ai/standalone/readoutStore";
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
import { MarketList, type ListMarket } from "./MarketList";
import { demoTraderClusters } from "./traderClustersDemo";
import { ChartLegendStrip, type FundingReadout } from "./ChartLegendStrip";
import { ChartFailureNote } from "./ChartFailureNote";
import type { ChartTraderClusters, TraderCluster } from "@/features/max-ai/standalone/traderClusters";
import { placeTraderClusters } from "./traderClusterData";
import { useTraderClusters } from "./useTraderClusters";
import { CHART_RIGHT_GAP_PX } from "@/features/max-ai/standalone/chartGap";
import { MARKET_BLOCK_MAX_CSS } from "./marketRows";
import { tickerOf } from "./marketNames";
import { takeLinkedPerp } from "./marketLink";
import { OrderBook } from "./OrderBook";
import {
  EMPTY_TICKET,
  PerpsTicket,
  ticketScoreInputs,
  usePerpsAnalysis,
  withTicketLevels,
  type PerpsAnalysis,
  type TicketFields,
} from "./PerpsTicket";
import { AnalysisLevelsBox } from "@/features/max-ai/core/AnalysisLevelsBox";
import { computeAnalysisLevels, snapAnalysisLevels } from "@/features/max-ai/core/analysisLevels";
import { MAX_AI_SUGGESTED_LEVELS } from "@/features/max-ai/flags";
import { roundPrice } from "./hl/rounding";
import { COLUMN_BUTTON, FOCUS_RING, usePersistedOpen } from "./SidebarSection";
import { SIGNALS_OPEN_KEY, SignalsCard } from "./SignalsCard";
import { ACCOUNT_OPEN_KEY, AccountCard } from "./AccountMenu";
import { ActivityTabs } from "./ActivityTabs";
import { PairLead } from "./PairLead";
import { PERPS_SCALE_VAR, PERPS_SCALED_ATTR, PERPS_ZOOM, perpsShellExtra, usePerpsScale } from "./pageScale";
import { known, signedUsd, usd } from "./PositionCards";
import { CHART_POSITION_CHIPS_W, ChartPositionChips } from "./ChartPositionChips";
import { ChartTimeframeBox } from "./ChartTimeframeBox";
import { CHART_VIEW_SWITCH_W, ChartViewSwitch, FundingView, type ChartViewKind } from "./FundingView";
import { fundingFrameFor, type FundingFrame } from "./funding";
import { setPerpsTicker } from "@/components/nav/perpsTicker";
import { change24hText, headerPnl } from "./headerPnl";
import { COLUMN_CARD } from "./columnTheme";
import { visualRect } from "./visualRect";
import { MaxAiChecksLine, MaxAiSections, MaxAiTopRow } from "./MaxAiAdvanced";
import { readQuickBuy } from "./QuickBuy";
import { useLivePrice, type LivePriceFeed } from "./useLivePrice";
import { type Testnet, type TestnetAccount } from "./useTestnet";
import { useActivePerps } from "./useActivePerps";
import { FillDiamondAnchor, FillDiamondFx } from "./FillDiamondFx";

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
 *  scroller (`[data-perps-column]`) holds: the `tail` of the column's
 *  dropdown card.
 *  TWO COLUMNS USE IT since the perps mockup's layout was built (2026-12-06),
 *  each with the card that opens under its own baseline, named by `marks`:
 *  the right-hand column with the ACCOUNT card (`[data-account-header]` /
 *  `[data-account-body]`) — that is the column the paragraphs above describe,
 *  with "the Signals card" read as the Account card: the ticket is in it,
 *  and its action button and chips are what must never slide under a
 *  pointer — and the left column with the MAX AI SIGNALS card. The left
 *  column is the rail's, outside the tab's pane: it has no ticket in it and
 *  no single-column arrangement, so only the spacer and the return to rest
 *  apply there. */
function useHoldPressedStill(marks: { header: string; body: string }) {
  const spacerRef = useRef<HTMLDivElement>(null);
  const { header, body } = marks;

  useEffect(() => {
    const spacer = spacerRef.current;
    // The spacer is the last child of the column's stack; the stack's parent
    // is the column. From `lg` the column is the scroller; under it the
    // right-hand column is in the pane's flow and the PANE (the grid,
    // `data-perps-pane`) scrolls — the spacer is then the last thing the pane
    // holds, since the column is the grid's last box. The rail's column is
    // not in the pane and always scrolls itself.
    const scroller = spacer?.closest<HTMLElement>("[data-perps-column]");
    const pane = spacer?.closest<HTMLElement>("[data-perps-pane]") ?? null;
    const stack = spacer?.closest<HTMLElement>("[data-perps-stack]");
    if (!spacer || !scroller || !stack) return;
    /** True while the pane, not the column, is what scrolls. */
    const inPaneFlow = () => pane !== null && isSingleColumn();
    /** What scrolls right now: the column from `lg`, the pane under it. */
    const scrollerNow = () => (pane !== null && isSingleColumn() ? pane : scroller);
    /** Where presses are listened for: the pane where there is one. */
    const host = pane ?? scroller;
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
      if (inPaneFlow()) return 0;
      // The stack is a zoomed block and the column is not: both as they are
      // on screen (visualRect.ts), or Safari reads the stack 3% taller than
      // it is drawn at 0.97 and calls a column that fits one that overflows.
      const by = visualRect(stack).height - visualRect(scroller).height;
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
      if (delta !== 0 && !inPaneFlow()) scroller.scrollTop += delta;
    };
    const headerTop = () => {
      const head = scroller.querySelector(header);
      return head ? visualRect(head).top : null;
    };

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
      if (!inPaneFlow() && !(e.target instanceof Node && scroller.contains(e.target))) return;
      if (e.target instanceof Element && e.target.closest("[data-ticket-card]")) {
        // Scroll position only: see THE RESTING POSITION above.
        if (inPaneFlow()) return;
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
        !inPaneFlow() &&
        e.target instanceof Element &&
        e.target.closest(header) !== null &&
        scroller.querySelector(body) !== null;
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
        if (closing && scroller.querySelector(body) === null) {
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
    host.addEventListener("click", onPress, true);
    host.addEventListener("change", onPress, true);
    scroller.addEventListener("scroll", giveBack, { passive: true });
    pane?.addEventListener("scroll", giveBack, { passive: true });
    return () => {
      observer.disconnect();
      host.removeEventListener("click", onPress, true);
      host.removeEventListener("change", onPress, true);
      scroller.removeEventListener("scroll", giveBack);
      pane?.removeEventListener("scroll", giveBack);
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      cancelAnimationFrame(holdFrame);
      window.clearTimeout(holdTimer);
      endShield();
      spacer.style.height = "";
    };
  }, [header, body]);

  return spacerRef;
}

/** THE MIDDLE COLUMN'S SCROLLER (`data-perps-middle`), from `lg` up, where it
 *  scrolls to the panel of the tab in use, which hangs under the tab strip
 *  on the column's baseline (ActivityTabs.tsx). Returns its ref.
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
 *     the panel shorter (another tab, closing a TP / SL editor, Cancel, a
 *     Save that closes it) with the column scrolled to its end would let the
 *     browser clamp scrollTop and slide the strip and the panel DOWN under
 *     the pointer — onto Close All or another card's controls. So scrollTop
 *     is read before the press is handled and again before the next paint
 *     (an animation frame or a zero timer, whichever is first), and what was
 *     lost is put back with the trailing spacer (`data-activity-spacer`, the
 *     last thing the column scrolls) grown by exactly what is missing; the
 *     spacer is given back as the reader scrolls up. Above the strip there
 *     is only the chart, which sends nothing.
 *  3. THE WHEEL. With the column at its top the chart has it (a plain wheel
 *     zooms the chart, as it always did), and the panel is reached by the
 *     arrow on the seam, the column's own bar, or a wheel over the strip.
 *     Once the column is scrolled down, a plain vertical wheel anywhere in
 *     it is the column's, so the reader scrolls back up from over the chart
 *     too (see `onWheel`).
 *  The spacer is read from the DOM at each use, and its height IS the state:
 *  nothing here can go stale across a remount. Under `lg` the column does
 *  not scroll and none of this runs. */
/** How long after a wheel that scrolled the column the chart is still kept
 *  from it: a wheel run that reaches the column's top must not turn into a
 *  zoom of the chart mid-gesture. */
const WHEEL_HOLD_MS = 400;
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
    let lastColumnWheel = 0;
    const scrolls = () => !isSingleColumn() && getComputedStyle(scroller).overflowY !== "visible";
    const spacerOf = () => scroller.querySelector<HTMLElement>("[data-activity-spacer]");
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
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      const settle = () => {
        // ONCE, by whichever of the two below comes first.
        cancelAnimationFrame(frame);
        window.clearTimeout(timer);
        const spacer = spacerOf();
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
    // THE WHEEL, once the column is scrolled down: a plain vertical wheel
    // anywhere in the column is the column's, not the chart's (whose own
    // listeners, below this one, would zoom and cancel the scroll). Stopped
    // here in the capture phase, it never reaches them and the browser
    // scrolls the column. Ctrl / ⌘ + wheel (a trackpad pinch) and a sideways
    // wheel still go to the chart; with the column at its top, nothing is
    // taken — except for WHEEL_HOLD_MS after a wheel that was the column's.
    const onWheel = (e: WheelEvent) => {
      if (!scrolls() || e.ctrlKey || e.metaKey) return;
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const now = performance.now();
      if (scroller.scrollTop <= 4 && now - lastColumnWheel > WHEEL_HOLD_MS) return;
      lastColumnWheel = now;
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

/** THE ARROWS ON THE SEAMS (the perps mockup's Round 13, built 2026-12-06).
 *  One round, faint 28px button on the seam above a card whose content hangs
 *  under its column's baseline: between the chart and the tab strip, between
 *  the Confidence card and Max AI Signals, between the order ticket and
 *  Account. It is an optional shortcut; the column's own scroll is unchanged.
 *  WHEN: the middle column's whenever the tab in use has a panel, and never
 *  as a press that does nothing: with nothing left to bring in and the
 *  column at rest it is not drawn. THE TWO CARDS' ARROWS ARE ALWAYS DRAWN,
 *  card open or shut (`card`; founder, 2026-12-07: "The left and right
 *  column collapse arrows ... didn't carry over to beta ... The bubbles in
 *  both columns stay rendered at all times, just grayed out when their
 *  column is collapsed. Clicking the arrow expands that column back to full.
 *  Match the center column's arrow styling for both"; the mockup's Round 13
 *  drew them only while the card was open, and beta followed it). A shut
 *  card is the column collapsed: its bubble is greyed (SignalsCard,
 *  AccountCard), its arrow points down, and a press OPENS it and brings its
 *  content up, in one. With the content's end in view the arrow points up,
 *  and a press takes the column back and SHUTS the card again. From `lg`
 *  only; under it the content is in the pane's flow.
 *  PRESS: with content still under the column's bottom edge it points DOWN
 *  and scrolls down — first until the content's end meets the column's
 *  bottom, never past the top of the card it hangs under; then, once that
 *  card is at the column's top and the content is longer still, about a
 *  screen at a time (CONTINUE_PAGE; the chained arrow of 2026-11-23, now the
 *  same button). With the content's end in view it points UP, and a press
 *  puts the column back where it rests (the mockup: "a second press scrolls
 *  back up"; before, the arrow hid there).
 *  WHERE: it is drawn in the frame around the scroller, not in what scrolls,
 *  and placed ON THE SEAM wherever the seam is: `gap` px over the top of the
 *  card the content hangs under, so it rides up with that card as the column
 *  scrolls, as in the mockup. While the seam is not whole inside the column
 *  (the card is at the column's top or above it) it sits at the column's
 *  bottom edge instead, where the chained arrow sat.
 *  WHAT A PRESS MUST NEVER DO: let a second press, or the tail of a double
 *  click, land on what the scroll brings under the pointer (the arrow has
 *  moved away with the seam, and a Cancel or the halt may be what arrives).
 *  So from the press, for SETTLE_MS, the column takes no pointer input
 *  (`pointer-events: none` on the scroller, which its content inherits); it
 *  ends as soon as the pointer is moved away from where it pressed, so a
 *  deliberate move to the content is not swallowed. The tail of a double
 *  click on the arrow itself is dropped as well. Not a trading control: it
 *  scrolls and nothing else. The wheel over it is the column's. */
const CONTINUE_PAGE = 0.8;
/** How much of `last` is still under the scroller's bottom edge that the
 *  column can scroll to (0 = nothing left to bring in). */
function stillBelow(scroller: HTMLElement, last: Element | null): number {
  if (!last) return 0;
  const room = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
  // `last` is inside a zoomed block and the scroller is not: both as they
  // are on screen (visualRect.ts).
  return Math.max(0, Math.min(visualRect(last).bottom - visualRect(scroller).bottom, room));
}
/** Where a column rests: its top, or — where its stack is taller than the
 *  column (a short window) — scrolled by exactly that overflow
 *  (useHoldPressedStill's resting position). */
function restOf(scroller: HTMLElement): number {
  const stack = scroller.querySelector<HTMLElement>("[data-perps-stack]");
  if (!stack) return 0;
  const by = visualRect(stack).height - visualRect(scroller).height;
  return by > 0.5 ? by : 0;
}

/** Which way the arrow points, and its top in the frame (null: the seam is
 *  not whole inside the column, so it sits at the column's bottom edge). */
interface SeamPlace {
  way: "down" | "up";
  top: number | null;
}

/** Scrolls a column down to the content under `header`: until the content's
 *  end meets the column's bottom, never past the top of the card it hangs
 *  under; once that card is at the column's top, about a screen at a time. */
function bringUp(scroller: HTMLElement, header: string, body: string, behavior: ScrollBehavior) {
  const below = stillBelow(scroller, scroller.querySelector(body));
  if (below < 1) return;
  const head = scroller.querySelector(header);
  const cap = head ? visualRect(head).top - visualRect(scroller).top : 0;
  const by = Math.min(below, cap > 1 ? cap : scroller.clientHeight * CONTINUE_PAGE);
  scroller.scrollTo({ top: scroller.scrollTop + by, behavior });
}

function SeamArrow({
  getScroller,
  shown,
  header,
  body,
  what,
  gap,
  card,
  scale = 1,
}: {
  /** The factor the page is drawn at (pageScale.ts): the button's 28px, its
   *  chevron and the seam's `gap` are the design's times it. The button is
   *  in a frame that is not zoomed, so it takes the factor here. */
  scale?: number;
  /** The card the content hangs under, where it can be shut (the two
   *  dropdown cards): whether it is open, and the call that opens or shuts
   *  it. With it the arrow is drawn while the card is shut as well, a press
   *  then opens the card and brings its content up, and the press that takes
   *  the column back shuts it. Absent (the middle column): the content is
   *  always there. */
  card?: { open: boolean; setOpen: (open: boolean) => void };
  /** The column's scroller. Stable (a useCallback), read when it is needed.
   *  Its parent is the frame this button is drawn in. */
  getScroller: () => HTMLElement | null;
  /** Whether there is content under the baseline at all (a card: whether it
   *  is there and can be opened). */
  shown: boolean;
  /** Selector, inside the scroller, of the card the content hangs under. */
  header: string;
  /** Selector of that content. */
  body: string;
  /** What the content is, for the button's name: "the account figures". */
  what: string;
  /** How far over that card's top the seam's middle is: half the gap
   *  between it and the card above. */
  gap: number;
}) {
  const [place, setPlace] = useState<SeamPlace | null>(null);
  const hasCard = card !== undefined;
  const shut = hasCard && !card.open;
  // A press on a shut card's arrow: the card is opened, and its content is
  // brought up once it is there to measure (the next read after it mounts).
  const expanding = useRef(false);
  useEffect(() => {
    const scroller = shown ? getScroller() : null;
    const frameEl = scroller?.parentElement;
    if (!scroller || !frameEl) {
      setPlace(null);
      return;
    }
    let frame = 0;
    const read = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const content = scroller.querySelector(body);
        if (expanding.current && content) {
          expanding.current = false;
          const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
          bringUp(scroller, header, body, smooth ? "smooth" : "auto");
        }
        const more = stillBelow(scroller, content) > 1;
        // A card's arrow is always there: down while the card is shut or its
        // content is still under the column's edge, up once it is in view.
        const way = shut || more ? "down" : hasCard || scroller.scrollTop > restOf(scroller) + 4 ? "up" : null;
        if (way === null) {
          setPlace(null);
          return;
        }
        // Every box as it is on screen (visualRect.ts): the card is inside a
        // zoomed block, the scroller and the frame are not, and Safari
        // reports the card's in its own units. Read plainly, the arrow sat
        // about 20px under its seam there on a page drawn at 0.97, inside
        // the card below (founder, 2026-12-08, a MacBook 13-inch).
        const s = visualRect(scroller);
        const head = scroller.querySelector(header);
        // Half the button, and the seam's place over the card: at the
        // page's factor, as everything round them is drawn.
        const half = 14 * scale;
        const seam = head ? visualRect(head).top - gap * scale : null;
        const top =
          seam !== null && seam - half >= s.top - 0.5 && seam + half <= s.bottom + 0.5
            ? Math.round(seam - half - visualRect(frameEl).top)
            : null;
        setPlace((cur) => (cur && cur.way === way && cur.top === top ? cur : { way, top }));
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
  }, [shown, getScroller, header, body, gap, hasCard, shut, scale]);

  // The shield: see WHAT A PRESS MUST NEVER DO. One at a time; ended by the
  // timer, by the pointer moving away, or by this button going away.
  const shield = useRef<(() => void) | null>(null);
  useEffect(() => () => shield.current?.(), []);
  const holdColumn = (scroller: HTMLElement, x: number, y: number) => {
    shield.current?.();
    scroller.style.pointerEvents = "none";
    const onMove = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - x, e.clientY - y) > SETTLE_MOVE_PX) end();
    };
    const timer = window.setTimeout(() => end(), SETTLE_MS);
    function end() {
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", onMove, true);
      scroller.style.pointerEvents = "";
      shield.current = null;
    }
    window.addEventListener("pointermove", onMove, true);
    shield.current = end;
  };

  if (!shown || place === null) return null;
  const { way, top } = place;
  return (
    <button
      type="button"
      aria-label={way === "down" ? `Show ${what}` : hasCard ? `Hide ${what}` : "Back up"}
      aria-expanded={hasCard ? card.open : undefined}
      data-seam-arrow={way}
      data-seam-card={hasCard ? (card.open ? "open" : "shut") : undefined}
      onClick={(e) => {
        // One press per click: the tail of a double click is dropped.
        if (e.detail > 1) return;
        const scroller = getScroller();
        if (!scroller) return;
        const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const behavior = smooth ? "smooth" : "auto";
        // A pointer press (a keyboard press reports 0 and moves no pointer).
        if (e.detail === 1) holdColumn(scroller, e.clientX, e.clientY);
        if (way === "up") {
          const rest = restOf(scroller);
          // The middle column goes back and that is all. A card's column
          // goes back and the card is shut: at once where the column is
          // already at rest, else when the scroll back has ended (shutting
          // it first would take its content from under the scroll).
          if (!hasCard) {
            scroller.scrollTo({ top: rest, behavior });
            return;
          }
          const shutCard = () => card.setOpen(false);
          if (!smooth || Math.abs(scroller.scrollTop - rest) < 2) {
            scroller.scrollTo({ top: rest, behavior: "auto" });
            shutCard();
            return;
          }
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            scroller.removeEventListener("scrollend", finish);
            window.clearTimeout(timer);
            shutCard();
          };
          const timer = window.setTimeout(finish, SETTLE_MS);
          scroller.addEventListener("scrollend", finish, { once: true });
          scroller.scrollTo({ top: rest, behavior });
          return;
        }
        // A shut card: opened here, and brought up by the next read, once
        // its content is there.
        if (shut) {
          expanding.current = true;
          card.setOpen(true);
          return;
        }
        // From rest: no further than brings that card to the column's top.
        // Once it is there: a screen at a time.
        bringUp(scroller, header, body, behavior);
      }}
      // The wheel over it is the column's.
      onWheel={(e) => getScroller()?.scrollBy({ top: e.deltaY })}
      // 28px round, its chevron 15px, 12px off the column's foot where the
      // seam is not in view: each times the page's factor.
      style={{ width: 28 * scale, height: 28 * scale, ...(top !== null ? { top } : { bottom: 12 * scale }) }}
      className={cn(
        "absolute left-1/2 z-20 flex -translate-x-1/2 items-center justify-center rounded-full shadow-[0_6px_16px_-6px_rgba(0,0,0,0.8)] max-lg:hidden",
        COLUMN_BUTTON,
        FOCUS_RING
      )}
    >
      <ChevronDown size={15 * scale} aria-hidden className={cn("transition-transform duration-150", way === "up" && "rotate-180")} />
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
  leftColumnInShell = false,
}: {
  maxAiSubscribed?: boolean;
  /** Mounted in the app shell (the Terminal's Perps tab): the page's left
   *  column (the order book, the Confidence card and Max AI Signals) is
   *  shown in the left rail instead of a column here (perpsSidebar.ts), and
   *  the chart and the right-hand column take the width. False (the preview,
   *  which has no shell): the tab draws the column itself. */
  leftColumnInShell?: boolean;
} = {}) {
  // The rail's three hand-over elements, while the rail shows its perps
  // column: the order book's slot, the slot for the Confidence card and Max
  // AI Signals, and the frame that does not scroll. One instance of each
  // card either way: portalled there, or into the tab's own column.
  const railBook = useSyncExternalStore(
    subscribePerpsSidebar,
    () => getPerpsSidebar().bookTarget,
    () => getPerpsSidebarServer().bookTarget
  );
  const railFoot = useSyncExternalStore(
    subscribePerpsSidebar,
    () => getPerpsSidebar().footTarget,
    () => getPerpsSidebarServer().footTarget
  );
  const railFrame = useSyncExternalStore(
    subscribePerpsSidebar,
    () => getPerpsSidebar().frameTarget,
    () => getPerpsSidebarServer().frameTarget
  );
  // Only hand the column over when a rail is actually mounted to take it; a
  // Terminal mounted without the shell keeps it.
  const railMounted = useSyncExternalStore(
    subscribePerpsSidebar,
    () => getPerpsSidebar().railMounted,
    () => getPerpsSidebarServer().railMounted
  );
  const inRail = leftColumnInShell && railMounted;
  useEffect(() => (inRail ? registerPerpsShell() : undefined), [inRail]);
  // Under the grid's breakpoint the rail is not on screen (the shell hides
  // it), so the column is the tab's own there too.
  const singleColumn = useSingleColumn();
  const ownLeft = !inRail || singleColumn;
  const [ownBook, setOwnBook] = useState<HTMLElement | null>(null);
  const [ownFoot, setOwnFoot] = useState<HTMLElement | null>(null);
  const [ownFrame, setOwnFrame] = useState<HTMLElement | null>(null);
  // While the rail is on its Sigma nav (or collapsed) its slots are gone and
  // these are null: the three cards are then not on screen, as the market
  // list was not, and come back with the perps column.
  const leftSlots = useMemo<LeftSlots>(
    () =>
      ownLeft
        ? { book: ownBook, foot: ownFoot, frame: ownFrame }
        : { book: railBook, foot: railFoot, frame: railFrame },
    [ownLeft, ownBook, ownFoot, ownFrame, railBook, railFoot, railFrame]
  );
  // WHERE THE COLUMNS END, for the rail: its column stops on the same line
  // (LeftSidebar), so the Signals card is level with the tab strip and the
  // Account card. Measured from the pane itself, before the first paint and
  // whenever the pane or the window changes size; the page does not scroll
  // on Perps, so the pane's place in the window is its place in the page.
  const paneRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const pane = paneRef.current;
    if (!inRail || !pane) return;
    const measure = () =>
      setPerpsBaseline(Math.max(0, Math.round(document.documentElement.clientHeight - pane.getBoundingClientRect().bottom)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      setPerpsBaseline(null);
    };
  }, [inRail]);
  // WHAT THE SHELL TAKES THAT IS NOT DRAWN AT THE PAGE'S FACTOR, for the
  // factor's height rule (pageScale.ts): the window's height less the pane's
  // and less the bars the page knows, at the factor the pane was measured
  // under (`factorRef`, set with the CSS variable below). The bars and the
  // page's own rows are all drawn at the factor, so this is 0 as the page is
  // built; a banner over the page would be counted here. It does not depend
  // on the factor (what is not scaled stays its size), so the factor cannot
  // feed itself.
  const [shellExtra, setShellExtra] = useState(0);
  const factorRef = useRef(1);
  useLayoutEffect(() => {
    const pane = paneRef.current;
    if (!pane) return;
    const measure = () => setShellExtra(perpsShellExtra(window.innerHeight, pane.clientHeight, factorRef.current));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    return () => observer.disconnect();
    // `inRail`: the pane is mounted again when the tab moves its left column
    // into or out of the rail.
  }, [inRail]);
  // The viewer's demo switch (never the build flag): the Holders tab's
  // sample table is drawn only while it is on.
  const demo = useDemoMode();
  // THE TOKEN METRICS STRIP's two readouts (ChartLegendStrip.tsx): the candle
  // under the pointer, written by the chart, and the funding period under
  // it, written by the funding view. Stores, made once: a pointer move
  // renders the strip and nothing else in this tab.
  const chartHover = useMemo(() => createReadoutStore<number | null>(null), []);
  const fundingReadout = useMemo(() => createReadoutStore<FundingReadout | null>(null), []);
  // The test network's market list: the rail, the chart's market and the
  // ticket's size rules. The strip's figures are NOT read from it (mainnet's,
  // see stripPrice), so its staleness has no tag on the strip.
  const { markets, state: marketsState, retry: retryMarkets, failure: marketsFailure } = usePerpMarkets();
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
  // The middle column's scroller (it scrolls from `lg` only, to the panel
  // under the tab strip on its baseline).
  const middleRef = useMiddleColumn();
  const rightRef = useRef<HTMLDivElement | null>(null);
  const getMiddle = useCallback(() => middleRef.current, [middleRef]);
  const getRight = useCallback(() => rightRef.current, []);
  // The Account card's open / closed choice, read and set here for its seam
  // arrow (which opens and shuts the card: SeamArrow's `card`).
  const [accountOpen, setAccountOpen] = usePersistedOpen(ACCOUNT_OPEN_KEY, false);

  // The market a shared link names, else the remembered one, else BTC, else
  // the most traded. Waits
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
    const linked = takeLinkedPerp();
    const pick =
      listMarkets.find((m) => m.coin === linked) ??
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
  // THE CHART'S TRADER CLUSTERS (the tags on its left edge: where groups of
  // traders entered, set stops or would be liquidated; founder, 2026-12-07:
  // "Restore the side-band entry and stop-loss bubbles from the mockup").
  // TWO SOURCES, in this order:
  //   1. the market's most active traders, read from the venue's public data
  //      through our own route (useTraderClusters; traderClusterData.ts says
  //      whose they are). Asked for only by a viewer who can see the layer.
  //   2. the demo switch's sample (traderClustersDemo.ts), when the first has
  //      nothing and the viewer's switch is on. Marked "Demo data" where it
  //      is switched.
  // With neither, the chart is handed nothing and the Liquidations menu's
  // Trader clusters row cannot be pressed.
  // The real ones are read on the REAL market's prices and this chart may
  // draw the test network's: they are placed by the ratio of the two prices,
  // once for each answer (not on every tick), so the tags stay put while the
  // price moves. The sample is laid out round the price the market had when
  // it came on screen, for the same reason.
  const marketMark = market?.markPx ?? null;
  const tradersRead = useTraderClusters(coin, maxAiSubscribed);
  const [placedClusters, setPlacedClusters] = useState<{ key: string; coin: string; list: TraderCluster[] } | null>(null);
  useEffect(() => {
    if (!coin || !tradersRead || tradersRead.coin !== coin) {
      setPlacedClusters((cur) => (cur === null ? cur : null));
      return;
    }
    const { answer } = tradersRead;
    if (answer.mark == null || marketMark == null || !(marketMark > 0)) return;
    const key = coin + ":" + String(answer.at);
    const realMark = answer.mark;
    setPlacedClusters((cur) => (cur && cur.key === key ? cur : { key, coin, list: placeTraderClusters(answer.clusters, realMark, marketMark) }));
  }, [coin, tradersRead, marketMark]);
  const [clusterAnchor, setClusterAnchor] = useState<{ coin: string; px: number } | null>(null);
  useEffect(() => {
    if (!demo || !coin || marketMark == null || !(marketMark > 0)) return;
    setClusterAnchor((cur) => (cur && cur.coin === coin ? cur : { coin, px: marketMark }));
  }, [demo, coin, marketMark]);
  const traderClusters = useMemo<ChartTraderClusters | null>(() => {
    if (placedClusters && placedClusters.coin === coin && placedClusters.list.length > 0) return { clusters: placedClusters.list, sample: false };
    const sample = demoTraderClusters(demo, clusterAnchor && clusterAnchor.coin === coin ? clusterAnchor.px : null);
    return sample.length > 0 ? { clusters: sample, sample: true } : null;
  }, [demo, coin, clusterAnchor, placedClusters]);
  const { bars, state: candleState, retry: retryCandles, failure: candleFailure } = useCandles(coin, interval, CHART_BARS);
  const { book, failure: bookFailure } = useBook(coin);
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
  // WHY the chart is in its error state, for its card (ChartFailureNote):
  // the market list's first load where that is what failed, else the
  // candles'. The reads keep and log their own reasons (hooks.ts).
  const chartFailure = marketsState === "error" ? marketsFailure : candleState === "error" ? candleFailure : null;
  const retry = useCallback(() => {
    retryMarkets();
    retryCandles();
    // The score's own feeds too, but only one that has failed: a Retry for
    // the chart must not throw away a working score's candles. (They keep
    // retrying on their own as well; see useCandles.)
    if (confFeedFailed) retryConf();
    if (htfFeedFailed) retryHtf();
  }, [retryMarkets, retryCandles, retryConf, retryHtf, confFeedFailed, htfFeedFailed]);

  // THE ORDER BOOK CARD, in the left column (the mockup's Round 9; it was the
  // top of the right-hand column from 2026-11-21). It is that column's ONE
  // flexible card: from under the Navigation button down to Create, with as
  // many whole levels a side as fit (OrderBook.tsx). Portalled into the
  // column's slot below. Under `lg` it has a fixed height: nothing stretches
  // it there.
  const bookCard = (
    <section
      aria-label="Order book"
      // THE BOOK HAS A HEIGHT IT NEVER PASSES (founder, 2026-12-07: "Cap the
      // order book's max height so the profile card, nav toggle, and book
      // all fit"): 923px, which is every level the feed sends — twenty a
      // side at their 20px, the 22px spread row between them — under the
      // card's 101px of head and padding. Up to there it takes the height
      // that is spare and shows more levels; past it the rows would only be
      // stretched, so the card stops and what is spare stays under it, over
      // Create. The profile card over it never gives way to it.
      className={cn(COLUMN_CARD, "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden px-3 py-2 max-lg:h-[340px] max-lg:flex-none lg:max-h-[923px]")}
    >
      <OrderBook book={book} failure={bookFailure} coin={coin ?? ""} className="min-h-0 flex-1" />
    </section>
  );
  // The strip's market figures and the market list are built HERE, outside
  // <LiveFeed>, so each element keeps its identity across price ticks and
  // React skips it: nothing in them reads the tick.
  // The lead line is coin · price · 24h change. Neither figure reads the
  // tick, so they are built here and keep their identity. (The P&L is on the
  // chart's corner row, right of Liquidations: founder, 2026-11-23.)
  // THE PAIR (the mockup's Round 7, item 8; it was "BTC-PERP" in type): the
  // market's tile, its ticker with the top leverage beside it, and its name
  // under them (PairLead.tsx). The name and the logo are the list's own (the
  // universe's); a market with no name shows the ticker alone, and one with
  // no logo a tile with its first letter.
  const pairRow = useMemo(() => listMarkets.find((m) => m.coin === coin) ?? null, [listMarkets, coin]);
  const stripName = (
    <PairLead coin={coin} name={pairRow?.name ?? null} logo={pairRow?.logo ?? null} maxLeverage={market?.maxLeverage ?? null} />
  );
  // THE PAGE'S ONE SCALE FACTOR (pageScale.ts; founder, 2026-12-06: "Dynamic
  // scaling across the whole perps page"), as the CSS variable the zoomed
  // blocks read. On the document's root, because the left column is in the
  // shell's rail and the price strip is the shell's bottom bar; set only
  // while this tab is mounted, so nothing else in the app ever sees it.
  const pageK = usePerpsScale(shellExtra);
  // Where the chart starts in its stage: under the toolbar row (8px in, 28px
  // tall, 4px of air: 40px) and then the token metrics strip (its 16px and
  // the 11px under it: ChartStage's STRIP_ROOM, here CHART_STRIP_ROOM), all
  // of it at the page's factor: the row and the strip are drawn at it
  // (ChartStage's `scale`), so the plot starts where it does at full size.
  // The row's 40px stayed 40 at every size until 2026-12-07.
  const chartTop = Math.round((40 + CHART_STRIP_ROOM) * pageK);
  useLayoutEffect(() => {
    const root = document.documentElement;
    // The factor the pane is laid out under from this commit on: what the
    // shell's extra is measured against (above).
    factorRef.current = pageK;
    if (pageK < 1) {
      root.style.setProperty(PERPS_SCALE_VAR, String(pageK));
      root.setAttribute(PERPS_SCALED_ATTR, "");
    } else {
      root.style.removeProperty(PERPS_SCALE_VAR);
      root.removeAttribute(PERPS_SCALED_ATTR);
    }
    return () => {
      root.style.removeProperty(PERPS_SCALE_VAR);
      root.removeAttribute(PERPS_SCALED_ATTR);
    };
  }, [pageK]);
  // The one factor the strip's row is drawn at, so it is one line at every
  // width (see the strip): the page's, or less where the row needs less.
  const stripFit = useStripFit(pageK);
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
  // THE MARKET SEARCH AND LIST, at the top of the right-hand column (the
  // mockup's Rounds 9 and 13; the list was the rail's from 2026-11-21). It
  // has FIRST CALL on the height the ticket and the Account card leave, up
  // to MARKET_BLOCK_MAX_CSS: its four rows at their most, 60px on screen
  // (marketRows.ts).
  // Past that the height is the ticket's (ticketCard, below). The flex
  // factor is what gives it first call: next to the ticket's 1 it takes all
  // but a hundred-thousandth of the spare height until it stops at its most.
  // A ticket that gets taller (Limit, a take profit, a stop loss) takes its
  // own spare height first and then grows UPWARD into this block. Under
  // `lg` it has a fixed height, under that most.
  const marketPanel = (
    <div
      key="markets"
      className="flex min-w-0 flex-col max-lg:h-[280px] lg:min-h-0 lg:flex-[100000_1_0px] lg:overflow-hidden"
      style={{ maxHeight: MARKET_BLOCK_MAX_CSS }}
    >
      {marketsState === "error" ? (
        <div className={cn(COLUMN_CARD, "p-3")}>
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
        <div className="space-y-1.5">
          <p className="text-[12px] text-[#8b938b]">Loading markets…</p>
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="h-9 animate-pulse rounded-lg bg-[#1e221e]" />
          ))}
        </div>
      ) : (
        <MarketList
          markets={listMarkets}
          onPick={pick}
          hasCaps={hasCaps && universe.length > 0}
          universeState={universeState}
          className="min-h-0 flex-1"
        />
      )}
    </div>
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
      {/* The order book card, in the left column's slot (the rail's, or the
          tab's own). Built above, outside <LiveFeed>, so a price tick does
          not re-render it. */}
      {leftSlots.book && createPortal(bookCard, leftSlots.book)}
      {/* ON A FILL the venue reports for the account (founder, 2026-12-07):
          the app's diamond animation, from the diamond tile after the
          strip's Position label (FillDiamondAnchor, in AccountCells below;
          founder, 2026-12-11) into the rank bar. Create Thesis's own
          popup after a fill (PerpsTicket's trade(), ThesisComposeContext)
          fires whether or not this does, and this whether or not that does;
          the one thing they share is the screen: while that popup is open
          the animation waits and plays when it closes (its layer is under
          every modal). Outside <LiveFeed>: it does not read the price. */}
      <FillDiamondFx account={testnet.state.account} />
      {/* The top strip's P&L, the chart and the right-hand column are
          the readers of the live price, so the one <LiveFeed> wraps the tab's
          body and only what is written inline below re-renders when it
          ticks: the strip's market figures and the market panel are elements
          built above, which keep their identity and are skipped. */}
      <LiveFeed coin={coin}>
        {(live) => (
      // The page's own paddings and the gap under the strip are the
      // design's TIMES the page's factor (pageScale.ts: `--perps-k`, 1
      // without it): 16px at the sides and the foot, 4px at the top, 12px
      // between the strip and the columns. Not zoomed: this box holds the
      // scrollers.
      <div className="flex min-h-0 flex-1 flex-col gap-[calc(0.75rem*var(--perps-k,1))] px-[calc(1rem*var(--perps-k,1))] pb-[calc(1rem*var(--perps-k,1))] pt-[calc(0.25rem*var(--perps-k,1))] text-white">
        {/* ── Market strip ─────────────────────────────────────────── */}
        {/* One line from the grid's breakpoint up, and one fixed height
            there (the pair's tile is the tallest thing in it). Below it,
            three lines at every width and for every value: the lead, the
            market figures, the account's two. The strip's height sets where
            the chart, the ticket and its action button sit, so it may never
            depend on what the figures read — a position opening, or a figure
            ticking, must not add or take a line and slide a control under a
            pointer. */}
        {/* ONE LINE, ALWAYS, from `lg` (founder, 2026-12-06: "Keep price,
            green percentage, dollar change, Oracle, 24h volume, Available,
            and Position on one single line at all times. As the screen
            shrinks, scale all five metrics down proportionally in font size
            and spacing so they still fit on that one line — nothing wraps,
            nothing stacks, nothing moves to a second row. Everything below
            the metrics row stays exactly where it is."). The box keeps the
            strip's 33px whatever the row does. The row inside it is drawn at
            ONE factor (useStripFit): 1 while the lead and the four cells
            that never give way fit side by side, and under that the room
            there is over the room they need, so type, gaps and cells shrink
            together and the row still ends on the page's edge. */}
        <div ref={stripFit.boxRef} data-perps-strip className="flex min-w-0 flex-col lg:h-[calc(33px*var(--perps-k,1))] lg:flex-row lg:items-center">
          <div
            data-perps-strip-row
            // 32px between the 24h change and the first cell, and the cells
            // packed after it (STRIP_CELLS): the strip reads as ONE group,
            // lead and figures, at every width (founder, 2026-12-06: "The
            // gap between Oracle and the green percentage-dollar pair is too
            // wide. Tighten it to match the spacing between the other
            // metrics in that row so it reads as one continuous group"). The
            // figures' own type sits 24 to 51px apart in their 98px tracks.
            className="flex min-w-0 flex-col gap-y-2 lg:h-[33px] lg:flex-1 lg:flex-row lg:items-center lg:gap-x-8"
            style={stripFit.style}
          >
            <div ref={stripFit.leadRef} className="flex shrink-0 items-center gap-3.5">
              {stripName}
              <div className="flex items-baseline gap-2.5">
                {stripPrice}
                {stripChange}
                {stripLeadTag}
              </div>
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
        </div>

        {/* ── The columns ──────────────────────────────────────────── */}
        {/* One row, as tall as the pane: every column is stretched to it, so
            their bottoms are one line whatever each holds — the page's
            BASELINE, which the rail's column ends on too (`paneRef` is where
            it is measured). In the shell the pane holds two columns, the
            chart's and the right-hand one, and the page's left column is the
            rail; without a rail (the preview) the tab draws that column
            itself, as the first of three. The right-hand track is the 328px
            its cards always were; the column has no padding of its own from
            `lg`, so its cards' edges are the page's right edge and the row's
            top and bottom. */}
        {/* Under `lg` the grid itself is the pane's ONE scroller: its rows
            are each box's natural height (the chart's floor, the tab strip
            and its panel, the right-hand column whole, then the left
            column's cards), so nothing is squeezed by anything above it;
            no column scrolls on its own there. */}
        <div
          ref={paneRef}
          data-perps-pane
          className={cn(
            "grid min-h-0 flex-1 grid-cols-1 gap-[calc(0.75rem*var(--perps-k,1))] max-lg:relative max-lg:overflow-y-auto max-lg:overflow-x-hidden max-lg:[overflow-anchor:none] max-lg:[scrollbar-gutter:stable]",
            // The side tracks are the page's factor times their design
            // width (pageScale.ts): the stacks in them are zoomed by it, and
            // the chart's track takes what they give up. The 12px between
            // the tracks is times the factor too.
            ownLeft
              ? "lg:grid-cols-[calc(272px*var(--perps-k,1))_minmax(0,1fr)_calc(328px*var(--perps-k,1))]"
              : "lg:grid-cols-[minmax(0,1fr)_calc(328px*var(--perps-k,1))]"
          )}
        >
          {/* THE TAB'S OWN LEFT COLUMN, where no rail takes it: the rail's
              perps column without its Navigation button, Create and rank
              bar (LeftSidebar.tsx has the arrangement). The frame does not
              scroll and holds the seam's arrow; the scroller is the column;
              the stack is the column's height exactly, with the order book's
              slot flexing and the foot slot last, on the baseline. Under
              `lg` it follows the right-hand column in the pane's flow. */}
          {ownLeft && (
            <div ref={setOwnFrame} data-perps-left-frame className="relative flex min-w-0 flex-col max-lg:order-last lg:min-h-0">
              <div
                data-perps-column
                className="relative flex min-w-0 flex-col lg:min-h-0 lg:flex-1 lg:overflow-x-hidden lg:overflow-y-auto lg:[overflow-anchor:none] lg:supports-[not_selector(::-webkit-scrollbar)]:[scrollbar-width:thin]"
              >
                <div data-perps-stack className={cn("flex min-w-0 flex-col gap-2 lg:w-[272px] lg:flex-[1_0_auto] lg:justify-end", PERPS_ZOOM)}>
                  <div ref={setOwnBook} className="flex min-w-0 flex-col lg:min-h-0 lg:flex-[1_1_0px]" />
                  <div ref={setOwnFoot} className="flex min-w-0 shrink-0 flex-col gap-1.5" />
                </div>
              </div>
            </div>
          )}

              {/* THE MIDDLE COLUMN (the mockup's Round 10; from 2026-11-22 it
                  was the chart and, only while a position was open, a
                  Positions header). The chart card takes the column's whole
                  height less the TAB STRIP (ActivityTabs.tsx), which is the
                  column's last box at every width and for every account, its
                  bottom edge on the shared baseline: Holders, Thesis, TWAPs,
                  Positions, Orders, History, with Close All at its right
                  end. The panel of the tab in use hangs BELOW the baseline,
                  taking no height in the column, and from `lg` the column
                  scrolls down to it on its own (`data-perps-middle`,
                  overflow-y) — the page and the other columns do not move,
                  and neither does anything above the strip. That natural
                  scroll is the whole "parallax": the chart and the strip
                  slide up as one sheet as the panel comes in; no
                  scroll-linked effect is drawn.
                  The scroller is 12px wider than its track, into the gap
                  before the right-hand column, with its gutter reserved
                  (`scrollbar-gutter: stable`), and the stack inside it keeps
                  the track's width (`--perps-middle-bar` is the gutter's
                  measured width, useMiddleColumn): the bar is drawn in the
                  gap, so the chart is exactly as wide as it always was and
                  nothing narrows. `overflow-anchor: none`, as on the right:
                  content changing height while the column is scrolled must
                  not scroll it.
                  SHORT WINDOWS: the chart's floor from `lg` is 304px (360 −
                  the strip's 44 − the 12px gap), so the strip stays on the
                  baseline down to a 360px column.
                  THE WHEEL: with the column at its top the chart has it
                  (zoom, as always); once the column is scrolled down it is
                  the column's wherever the pointer is (useMiddleColumn).
                  Under `lg` none of that applies: the column is in the
                  pane's scrolling flow (the grid scrolls), chart, strip and
                  panel at natural height, then the right-hand column. */}
              {/* The frame: the grid's box for the middle column, holding
                  the scroller and, beside it (so it does not scroll with the
                  chart), the arrow on the seam above the strip. */}
              <div data-perps-middle-frame className="relative flex min-w-0 flex-col lg:min-h-0">
              <div
                ref={middleRef}
                data-perps-middle
                // The 12px it reaches into the gap, the same 12px taken back
                // off its stack's width and the 12px between the chart card
                // and the tab strip are the gap's own: times the page's
                // factor, as the gap is.
                className="relative flex min-w-0 flex-col lg:-mr-[calc(0.75rem*var(--perps-k,1))] lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overflow-x-hidden lg:[overflow-anchor:none] lg:[scrollbar-gutter:stable] lg:supports-[not_selector(::-webkit-scrollbar)]:[scrollbar-width:thin]"
              >
              <div className="flex min-w-0 flex-col gap-[calc(0.75rem*var(--perps-k,1))] lg:w-[calc(100%-12px*var(--perps-k,1)+var(--perps-middle-bar,0px))] lg:flex-[1_0_auto]">
              <section
                className={cn(
                  CARD,
                  // 4px under the chart: its time axis is the card's last
                  // strip (founder, 2026-12-06; a row of timeframe buttons
                  // used to sit under it).
                  // The card's 12px of padding (4px at its foot) is times
                  // the page's factor.
                  "flex min-h-[360px] min-w-0 flex-[1_0_360px] flex-col p-[calc(0.75rem*var(--perps-k,1))] pb-[calc(0.25rem*var(--perps-k,1))] lg:min-h-[304px] lg:basis-[304px]"
                )}
              >
                <div className="relative min-h-0 flex-1 select-none">
                  {/* `tools`: the chart draws its own indicator menu, top left. */}
                  <ChartStage
                    bars={bars}
                    state={chartState}
                    tools
                    onRetry={retry}
                    // The error card says which read failed and how.
                    errorDetail={chartFailure ? <ChartFailureNote failure={chartFailure} /> : null}
                    liveMode={liveMode}
                    livePrice={live.price.mid ?? live.price.mark}
                    fills={chartFills}
                    fillUnit={coin ?? undefined}
                    orders={chartOrders}
                    // NOT SUBSCRIBED (the mockup's Round 13): the
                    // Liquidations chip is greyed out and does not respond,
                    // and no liquidation layer is drawn.
                    liquidations={chartLiquidations}
                    liquidationsLocked={!maxAiSubscribed}
                    // The tags on the plot's left edge: the market's most
                    // active traders, the demo switch's sample, or nothing
                    // (see `traderClusters` above).
                    traderClusters={traderClusters}
                    // The newest candle stops short of the price axis, so
                    // the side bands beside it have room (chartGap.ts).
                    // The 33px between the newest candle and the price axis,
                    // at the page's factor.
                    rightGap={CHART_RIGHT_GAP_PX * pageK}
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
                    chartTop={chartTop}
                    // THE TOKEN METRICS STRIP (the mockup's `.legend`; founder,
                    // 2026-12-07: "restore the per-token metrics strip from
                    // the mockup"), between the toolbar row and the plot.
                    strip={
                      coin && market ? (
                        <ChartLegendStrip
                          ticker={tickerOf(coin)}
                          timeframe={timeframe}
                          bars={bars}
                          szDecimals={market.szDecimals}
                          hover={chartHover}
                          funding={fundingReadout}
                          fundingFrame={fundingFrame}
                          view={chartView}
                          scale={pageK}
                        />
                      ) : null
                    }
                    hover={chartHover}
                    // The mockup's axis: "48800.00", in 66px.
                    plainAxis
                    // THE CONFIDENCE SCORE'S CHART LAYER (founder, 2026-11-28):
                    // once the score has run, its patterns are drawn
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
                    // The chart is never zoomed (pageScale.ts): its type and
                    // its toolbar row follow the page's factor instead.
                    scale={pageK}
                  />
                  {chartView === "funding" && (
                    <FundingView coin={coin} frame={fundingFrame} onFrame={setFundingFrame} top={chartTop} scale={pageK} readout={fundingReadout} />
                  )}
                </div>
              </section>
              {/* The selected market's position card follows the live mark
                  this <LiveFeed> already holds; no second subscription. */}
              <ActivityTabs testnet={testnet} coin={coin} liveMark={live.price.mark} demo={demo} />
              </div>
              </div>
              {/* The seam is 6px over the strip (half the 12px gap). At rest
                  the button's top 8px lie over the chart card's foot: the
                  card's 4px of padding and the last 4px of the time axis,
                  under the axis's labels. */}
              <SeamArrow
                getScroller={getMiddle}
                shown
                header="[data-activity]"
                body="[data-activity-body]"
                what="the panel under the tabs"
                gap={6}
                scale={pageK}
              />
              </div>

              {/* ── Right-hand column ──────────────────────────────────── */}
              {/* `relative` makes this scroller the containing block for any
                  absolutely placed child (an sr-only label, a tooltip). Without
                  it such a child is positioned against the page, escapes the
                  clip and makes the whole page scroll.
                  The column's background and cards are the house two-tone
                  surfaces, the same as the other columns (COLUMN.bg). */}
              {/* The scroller, and inside it the ONE stack of cards. Under
                  `lg` every card keeps its own height and the column is too:
                  it is in the pane's flow and the pane scrolls. From `lg` the column is as
                  tall as its grid row and the stack is BOTTOM-ANCHORED in
                  it: the market search and list flex, the ticket keeps its
                  height, the Account header is last and its bottom edge is
                  the column's. The open Account body is below that edge and
                  takes no height in the stack, so it is the one thing the
                  column scrolls to, downward, from its top.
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
                  ticket's TOP still when the ticket grows into the list
                  (it scrolls back by the growth), which is the action
                  button and the chips sliding down under the pointer.
                  Unanchored, the scroll position stays and the growth goes
                  upward, as it does with the column at its top. */}
              {/* The frame around the scroller, as the middle column's: it
                  holds the Account card's seam arrow, which must not scroll. */}
              <div data-perps-column-frame className="relative flex min-w-0 flex-col lg:min-h-0">
              <div
                ref={rightRef}
                data-perps-column
                className="relative flex min-w-0 flex-col rounded-2xl bg-[#0e100e] p-1.5 lg:-mr-3 lg:min-h-0 lg:flex-1 lg:overflow-x-hidden lg:overflow-y-auto lg:rounded-none lg:p-0 lg:[overflow-anchor:none] lg:supports-[not_selector(::-webkit-scrollbar)]:[scrollbar-width:thin]"
              >
              {/* From `lg` the stack is the column's height exactly (it
                  grows to it, and its own content is less: the market
                  panel's basis is zero and the Account body has no height
                  here), so the cards flex against that height and
                  `justify-end` holds them on its bottom edge. Only when the
                  ticket and the Account header alone are taller than the
                  column (a short window) is the stack its content's height
                  instead: the column then scrolls to all of it, nothing is
                  cut off out of reach, and it rests scrolled to the stack's
                  bottom (useHoldPressedStill), so the Account header is
                  still on the baseline and a growing ticket still grows
                  upward. `data-perps-stack` is how that hook finds it. */}
              <div
                data-perps-stack
                className={cn(
                  "flex min-w-0 flex-col gap-1.5 max-lg:shrink-0 max-lg:[&>*]:shrink-0 lg:w-[328px] lg:flex-[1_0_auto] lg:justify-end",
                  // Drawn at the page's factor (pageScale.ts). The scroller
                  // around it is not: its scroll offsets and the measured
                  // boxes the column's hooks compare stay in one space.
                  PERPS_ZOOM
                )}
              >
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
                    marketPanel={marketPanel}
                    leftSlots={leftSlots}
                    ticket={ticket}
                    onTicket={setTicket}
                    testnet={testnet}
                    maxAiSubscribed={maxAiSubscribed}
                    tradable={tradable}
                    onLiquidations={setLiquidations}
                  />
                ) : (
                  <>
                    {marketPanel}
                    {/* No market, so no ticket. The Account card is where
                        the halt and Resume are, and the tab strip is where
                        open orders are cancelled: both must be reachable
                        when the market list cannot be loaded too, so the
                        card stands without a ticket above it. */}
                    <AccountCard testnet={testnet} />
                    {/* The left column's foot while there is no market yet
                        (the first load): the Confidence card's own frame at
                        its own height, empty, then the Signals card — so
                        the order book above them, Create and the rank bar
                        are already where they will be, and nothing jumps
                        under a pointer when the market arrives. */}
                    {leftSlots.foot &&
                      createPortal(
                        <>
                          <div aria-hidden className={cn(COLUMN_CARD, "h-[124px] min-w-0 shrink-0")} />
                          <SignalsCard patternsChecked={patternsChecked} locked={!maxAiSubscribed} />
                        </>,
                        leftSlots.foot
                      )}
                  </>
                )}
              </div>
              </div>
              {/* The seam is 3px over the Account card (half the stack's 6px
                  gap). Always there while the card is, open or shut. */}
              <SeamArrow
                getScroller={getRight}
                shown={testnet.state.flagged}
                card={{ open: accountOpen, setOpen: setAccountOpen }}
                header="[data-account-card]"
                body="[data-account-body]"
                what="the account figures"
                gap={3}
                scale={pageK}
              />
              </div>
        </div>
      </div>
        )}
      </LiveFeed>
    </MaxAiProvider>
  );
}

/** How the ticket lies in a card taller than it, from `lg` (written on the
 *  ticket CARD, like the result line below, because the ticket itself is not
 *  to change): the ticket fills the card, its groups keep their places and
 *  their 16px from the top down, and the two things that send, the action
 *  button and the chips under it, lie on the card's foot. So the height that
 *  is spare is ONE band above the action button: where a take profit and a
 *  stop loss open, without moving the button. With nothing spare the band
 *  is the 16px every group has (the wrapper's own padding stands in for the
 *  margin it gives up). */
const TICKET_FILLS_CARD = [
  "lg:[&>div]:flex lg:[&>div]:min-h-0 lg:[&>div]:flex-1 lg:[&>div]:flex-col",
  "lg:[&>div>[data-senders]]:mt-auto lg:[&>div>[data-senders]]:pt-4",
].join(" ");

/** The ticket's result line from `lg`, written on the ticket CARD because
 *  the ticket itself is not to change: out of the flow, in the card's own
 *  bottom padding — its top edge on the chips' bottom edge, its one line
 *  exactly as tall as that padding (16px) — so it covers no chip and the
 *  card keeps its height.
 *  In full while the pointer is on it, on the card's own surface so what it
 *  covers does not show through. */
const RESULT_LINE_IN_SLOT = [
  "lg:[&>div>p[role=status]]:absolute lg:[&>div>p[role=status]]:inset-x-4 lg:[&>div>p[role=status]]:top-[calc(100%-16px)] lg:[&>div>p[role=status]]:z-20",
  "lg:[&>div>p[role=status]]:!mt-0 lg:[&>div>p[role=status]]:truncate lg:[&>div>p[role=status]]:rounded-sm lg:[&>div>p[role=status]]:bg-[#151815]",
  "lg:[&>div>p[role=status]]:text-[11.5px] lg:[&>div>p[role=status]]:leading-4",
  "lg:[&>div>p[role=status]:hover]:whitespace-normal",
  "lg:[&>div>p[role=status]:hover]:shadow-[0_0_0_4px_#151815,0_0_0_5px_#232723]",
].join(" ");

/** The room the six cells have: everything to the right of the lead. From
 *  `lg` it is a size container, so the two cells that give way can be
 *  dropped by this room itself — which is what is left after the lead, whose
 *  width follows the market's name and price — and not by the window's. */
const STRIP_ROOM = "min-w-0 lg:flex-1 lg:[container-type:inline-size]";
/** From `lg`: one line of 98px cells, 16px apart, PACKED AFTER THE LEAD, at
 *  the start of STRIP_ROOM, so the price, its change and the figures read as
 *  one group and whatever room is spare lies after the last cell (founder,
 *  2026-12-06). They were packed at the room's right end from the mockup's
 *  Round 7, which left the spare room between the change and Oracle; and
 *  equal tracks across the whole room from 2026-11-21. The two lists below are `contents` there, so the
 *  cells are this row's own items and a dropped cell takes its place with
 *  it.
 *  Below `lg`: the two lists stacked, as two of the strip's three lines. */
const STRIP_CELLS = "flex min-w-0 flex-col gap-y-1 lg:flex-row lg:justify-start lg:gap-x-4";
/** One cell's width from `lg`. Available is money and is never cut: a
 *  six-figure balance is about 90px. The position is the one cell that may
 *  be wider (its own figure), up to twice this, and shortens with an
 *  ellipsis past that. */
const STRIP_CELL_W = "lg:w-[98px]";
/** Six cells need 6 × 98 + 5 × 16 = 668px of room and five need 554; with
 *  less, Open interest goes, then Funding. (The P&L is on the chart, not a
 *  cell.) */
const DROP_FIRST = "lg:[@container(max-width:667px)]:hidden";
const DROP_SECOND = "lg:[@container(max-width:553px)]:hidden";
/** What the strip's row needs besides its lead: the gap after the lead
 *  (`lg:gap-x-8`) and the four cells that never give way (4 × 98 + 3 × 16). */
const STRIP_LEAD_GAP = 32;
const STRIP_MIN_ROOM = 4 * 98 + 3 * 16;
/** The smallest the strip's row is drawn (the app-wide scaling rule's floor). */
const STRIP_FIT_MIN = 0.5;

/** THE STRIP'S FIT (founder, 2026-12-06): the one factor the strip's row is
 *  drawn at, so that the price, its 24h change and the four cells that never
 *  give way are one line at every width — the app-wide rule, the same design
 *  smaller, never a re-flow (as TradeViewV2's `useFitZoom`). 1 while they fit
 *  side by side; under that, the room there is over the room they need, and
 *  the row keeps the width it needs and is zoomed by that factor (CSS zoom
 *  scales the layout box too, so nothing spills). Open interest and Funding
 *  still come and go with the cells' room, which only grows past the four
 *  cells once the factor is back at 1.
 *  `boxRef` goes on the strip's box, which is never zoomed: its width is the
 *  room there is. `leadRef` goes on the lead, whose own width follows the
 *  market's name and price. Both are LAYOUT widths (client / offset), which
 *  the zoom does not change, so the fit cannot feed itself. Under `lg` the
 *  strip is three lines and is never scaled.
 *  THE PAGE'S FACTOR (`pageK`, pageScale.ts) comes first: on a window under
 *  the design width the strip is drawn at it like everything else, and this
 *  fit only takes over where the row would still not fit. */
function useStripFit(pageK: number) {
  // Callback refs held in state: the observer must follow the elements.
  const [box, boxRef] = useState<HTMLDivElement | null>(null);
  const [lead, leadRef] = useState<HTMLDivElement | null>(null);
  const [fit, setFit] = useState<{ k: number; room: number }>({ k: 1, room: 0 });
  useLayoutEffect(() => {
    if (!box || !lead) return;
    const wide = window.matchMedia("(min-width: 1024px)");
    const measure = () => {
      const room = box.clientWidth;
      const need = lead.offsetWidth + STRIP_LEAD_GAP + STRIP_MIN_ROOM;
      const k =
        wide.matches && room > 0 && need > room ? Math.max(STRIP_FIT_MIN, Math.floor((room / need) * 1000) / 1000) : 1;
      setFit((f) => (f.k === k && f.room === room ? f : { k, room }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(lead);
    wide.addEventListener("change", measure);
    return () => {
      observer.disconnect();
      wide.removeEventListener("change", measure);
    };
  }, [box, lead]);
  // The page's own factor (pageScale.ts), or less where the row needs less
  // to fit. The row is laid out as wide as the room is at that factor: with
  // the page's factor alone that is more than the row needs, and the cells
  // take the rest as they would on a wider window.
  const z = Math.min(fit.k, pageK);
  const style: CSSProperties | undefined = z < 1 && fit.room > 0 ? { flex: "none", width: fit.room / z, zoom: z } : undefined;
  return { boxRef, leadRef, style };
}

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
const TAG_WHEN_FUNDING_DROPPED = "hidden lg:[@container(max-width:553px)]:inline";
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
    <div className={cn("shrink-0", STRIP_CELL_W, className)}>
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
 *  screen (and, on the Position label's line, the diamond tile a fill's
 *  animation starts from: FillDiamondFx.tsx). Account facts, not Max AI
 *  output, so a non-subscriber gets them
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
      {/* After the label, on its line: the diamond tile a fill's explosion
          starts from (founder, 2026-12-11: "… a diamond icon with a square
          green border on the right side after Position …";
          FillDiamondFx.tsx).
          It takes no room from the row: from `lg` the label and the tile
          together are under the cell's 98px, whatever the figure reads. */}
      <StripCell
        label="Position"
        tag={<FillDiamondAnchor />}
        className="min-w-0 shrink lg:w-auto lg:min-w-[98px] lg:max-w-[196px]"
        valueClassName="truncate"
      >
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

/** The left column's two hand-over slots and its frame (the rail's, or the
 *  tab's own column where there is no rail). Null while a slot is not on
 *  screen (the rail on its Sigma nav). */
interface LeftSlots {
  book: HTMLElement | null;
  foot: HTMLElement | null;
  frame: HTMLElement | null;
}

/** The blocks that share one ticket: the order ticket card, the Confidence
 *  card and the Max AI Signals card. usePerpsAnalysis runs HERE, once and
 *  always — outside the Signals card's body — so the Confidence wheel and
 *  its check button work with that card closed, read the same analysis
 *  object as the blocks inside it, and the liquidation / volume hooks are
 *  mounted once per market (the live price comes from the tab's single
 *  mount).
 *  WHERE EACH GOES (the perps mockup's layout, built 2026-12-06; until then
 *  all three were this column's): the RIGHT-HAND COLUMN's stack, in a fixed
 *  order, is the market search and list, the ticket card and the Account
 *  card, whose body opens under the baseline. The Confidence card and the
 *  Max AI Signals card are the LEFT column's foot: they are rendered from
 *  here, where the analysis is, through a portal into that column's foot
 *  slot (`leftSlots`), with the seam's arrow in its frame. A portal keeps
 *  the provider and this component's state, so there is still one instance
 *  of each. The Signals card mounts its body only while open, and the body
 *  is not rendered at all for a non-subscriber or with Max AI off.
 *  Everything in this component is keyed by market, so the body starts over
 *  on a switch.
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
  marketPanel,
  leftSlots,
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
  /** The market search and list (keyed "markets"): the stack's first block. */
  marketPanel: ReactElement;
  /** Where the Confidence card, the Signals card and their arrow go. */
  leftSlots: LeftSlots;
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
  // The side bands' levels, one by one: Sigma's own model's, on this chart's
  // prices (useLiquidationHeat).
  const liqRail = heatRead?.estimate?.levels ?? null;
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
      rail: liqRail,
    });
  }, [onLiquidations, coinOfRead, liqClusters, liqEstimated, liqRange, liqOnRange, liqUnit, liqSource, liqRecorded, recExchange, liqOnExchange, liqPerExchange, liqGrid, liqRail]);
  // The analysis box's own choices (dismissed; which side levels were asked
  // for) are held HERE, not in the box: the box lives in the Signals card's body,
  // which is unmounted while the Signals card is closed, and would otherwise
  // forget them on every collapse. Same lifetime as before — this component is keyed by market.
  const [levelsDismissed, setLevelsDismissed] = useState(false);
  const [levelsAskedFor, setLevelsAskedFor] = useState<"buy" | "sell" | null>(null);
  // The right-hand column's scroll-holding spacer: the Account card's tail.
  const spacerRef = useHoldPressedStill(ACCOUNT_MARKS);
  const ticketCard = (
    // `data-ticket-card`: useHoldPressedStill leaves presses in here alone.
    // From `lg` the card is bottom-anchored, so anything that makes it
    // taller pushes the action button and the chips UP. The result line
    // arrives on its own, after the reply, with the pointer still on the
    // button — so it is taken OUT of the flow and laid in the card's own
    // bottom padding (16px: one line of it fits there exactly), and the
    // card's height is the same with it and without it, at any length. It
    // is one line there, cut with an ellipsis (the app's own sentences run
    // to three lines at this width, and each extra line used to move a size
    // chip to where the button had been). Under the pointer it opens in
    // full, downward, over the card's edge — an overlay, so still nothing
    // moves. The whole sentence stays in the status region for a screen
    // reader. The selector is PerpsTicket's result line: the one
    // `p[role=status]` that is a child of its root.
    // Under `lg` the card is top-anchored and the line is in flow, as it
    // always was.
    // `data-settling` (useHoldPressedStill): for the moment after the
    // Account card was closed with the column scrolled, the card takes no
    // pointer input, so a second press cannot land on it as it slides back.
    // 16px of padding (the mockup's Round 6), at every window size.
    // NEVER CRUSHED (founder, 2026-12-07: "the order ticket is compressed
    // against the bottom edge. Give it a fixed minimum height so it doesn't
    // get crushed when the viewport scales"): from `lg` the card is never
    // under the 350px a Market ticket is designed at, and it never shrinks.
    // Until the page scaled by height (pageScale.ts) a window 860px tall or
    // less also put the card on 12px of padding and the ticket's groups 8px
    // apart, so that nothing was cut off at 1280 × 720. The scale now keeps
    // the column as tall as the design needs at every window, and with both
    // the ticket was drawn smaller AND tighter on most laptops: that
    // tightening is gone.
    // IT TAKES THE HEIGHT THAT IS SPARE (founder, 2026-12-07, of a tall
    // window where the list had filled the column with rows: "order ticket
    // crushed at the bottom, eight token rows instead of four"): once the
    // market block is at its most (four rows of 60px on screen) the card
    // grows, so on
    // a tall window it is the ticket that gets the room and never the list
    // (TICKET_FILLS_CARD says how its groups lie in it).
    <section
      key="ticket"
      data-ticket-card
      aria-label="Order ticket"
      className={cn(
        COLUMN_CARD,
        "min-w-0 p-4 lg:relative lg:flex lg:min-h-[350px] lg:flex-[1_0_auto] lg:flex-col lg:[[data-settling]_&]:pointer-events-none",
        TICKET_FILLS_CARD,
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
      />
    </section>
  );
  return (
    <>
      {/* The market search and list, the ticket, the Account card: one
          order at every width. The keys make a re-render a move, so neither
          card remounts. */}
      {marketPanel}
      {ticketCard}
      {/* THE ACCOUNT CARD (the mockup's Round 4, item 15, and Round 6): the
          column's ONE dropdown, on the baseline, its body opening under it.
          `tail` is useHoldPressedStill's spacer: the last thing in the
          column, after the body, zero-height until a press below the ticket
          would otherwise let the scroller clamp. */}
      <AccountCard testnet={testnet} tail={<div ref={spacerRef} aria-hidden />} />
      {/* THE LEFT COLUMN'S FOOT, in its slot: the Confidence card, then
          THE ONE MAX AI CARD, at every width, and one instance of its body:
          a single dropdown with the Max AI switch in its header. Its body,
          in the founder's order: the analysis chart, the liquidation
          card at full size, then the dropdown rows — signal metrics,
          patterns (the card's own readout, handed back here to be that
          row's content), prediction markets, scheduled catalysts — and last the
          checks line with the market-analysis block directly under it (the
          seven check rows are in the checks line's panel). The body is handed
          over for a subscriber only; the card draws it only with Max AI on. */}
      {leftSlots.foot &&
        createPortal(
          <LeftFoot
            market={market}
            ticket={ticket}
            analysis={analysis}
            onConfidenceTf={onConfidenceTf}
            maxAiSubscribed={maxAiSubscribed}
            patternsChecked={patternsChecked}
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
          />,
          leftSlots.foot
        )}
      {leftSlots.frame && createPortal(<SignalsSeamArrow frame={leftSlots.frame} subscribed={maxAiSubscribed} />, leftSlots.frame)}
    </>
  );
}

/** The marks of each column's dropdown card, for useHoldPressedStill. Module
 *  constants, so the hook's effect does not re-run on a render. */
const ACCOUNT_MARKS = { header: "[data-account-header]", body: "[data-account-body]" } as const;
const SIGNALS_MARKS = { header: "[data-signals-header]", body: "[data-signals-body]" } as const;

/** THE LEFT COLUMN'S FOOT (the mockup's Rounds 2, 5 and 6): the Confidence
 *  card and, 6px under it, the Max AI Signals card on the column's baseline.
 *  A component of its own because it is mounted inside the foot slot's
 *  portal: its useHoldPressedStill has to find THAT column's scroller and
 *  stack from the spacer it renders, so it must mount with them.
 *  THE CONFIDENCE CARD is the row that used to open the order ticket (the
 *  check button that runs the score with the market-read badge under it,
 *  the wheel centred, the timeframe stepper at its right, "Confidence"
 *  under the wheel): the same component, its state and its rules unchanged
 *  (MaxAiAdvanced.tsx) — it still scores the ticket on screen, at its entry
 *  and side. Its height is the same in every state. */
function LeftFoot({
  market,
  ticket,
  analysis,
  onConfidenceTf,
  maxAiSubscribed,
  patternsChecked,
  area,
}: {
  market: PerpMarket;
  ticket: TicketFields;
  analysis: PerpsAnalysis;
  onConfidenceTf: (tf: ConfidenceTf) => void;
  maxAiSubscribed: boolean;
  patternsChecked: boolean;
  area: ((patterns: ReactNode) => ReactNode) | undefined;
}) {
  const spacerRef = useHoldPressedStill(SIGNALS_MARKS);
  const score = ticketScoreInputs(market, ticket, analysis);
  return (
    <>
      <section aria-label="Confidence" className={cn(COLUMN_CARD, "min-w-0 shrink-0 px-3 pb-3 pt-[15px]")}>
        <MaxAiTopRow
          hasEntry={score.hasEntry}
          hasSize={score.hasSize}
          side={ticket.side}
          scoreKey={score.scoreKey}
          read={analysis.analysis.read}
          confidenceRead={analysis.confidenceRead}
          coin={market.coin}
          timeframe={analysis.timeframe}
          onTimeframe={onConfidenceTf}
          pending={analysis.readPending}
          subscribed={maxAiSubscribed}
        />
      </section>
      <SignalsCard
        patternsChecked={patternsChecked}
        locked={!maxAiSubscribed}
        // useHoldPressedStill's spacer: the last thing in the column, after
        // the Signals body. Rendered for a non-subscriber too.
        tail={<div ref={spacerRef} aria-hidden />}
        area={area}
      />
    </>
  );
}

/** The arrow on the seam between the Confidence card and Max AI Signals,
 *  in the left column's frame. Always there while the card can be opened,
 *  open or shut: that needs a subscriber with Max AI switched on (a card
 *  with nothing to open has no arrow, which would be a press that does
 *  nothing). The seam is 3px over the card (half the foot's 6px gap). */
function SignalsSeamArrow({ frame, subscribed }: { frame: HTMLElement; subscribed: boolean }) {
  const { enabled } = useMaxAi();
  const [open, setOpen] = usePersistedOpen(SIGNALS_OPEN_KEY, false);
  const getScroller = useCallback(() => frame.querySelector<HTMLElement>("[data-perps-column]"), [frame]);
  // The page's factor, from the window as the tab works it out (this arrow
  // is drawn in the rail's frame, outside the tab's own tree).
  const scale = usePerpsScale();
  return (
    <SeamArrow
      getScroller={getScroller}
      shown={subscribed && enabled}
      card={{ open, setOpen }}
      scale={scale}
      header="[data-signals-card]"
      body="[data-signals-body]"
      what="the Maxx AI signals"
      gap={3}
    />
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
