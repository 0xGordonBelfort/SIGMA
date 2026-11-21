"use client";
// Sigma Perps — the body of the Sigma Terminal's Perps tab: live TEST-NETWORK
// markets, candles, order book, funding and open interest, with the Max AI
// core (overlay, signals rail, pre-trade checks) running on the real candles.
// Nothing here touches a wallet or signs; the ticket's trade() is the only
// path to the testnet order route (one click, no review step).
// The top strip carries the market figures and nothing else: the Testnet
// badge and the test wallet's balance were removed from it (founder,
// 2026-11-21 — the wallet balance already lives in the header). The balance
// button was also the door to the account menu (open orders with their
// Cancel, fills, the kill switch and Resume); that menu was MOVED, not
// removed — its trigger is an icon button in the order ticket's title row
// (AccountMenu.tsx), and it shows a halt on itself.
// THE MIDDLE COLUMN is the chart card and, directly under it, the position
// strip (PositionStrip.tsx): one line per open position with Close All,
// rendered only while a position is open, so a flat wallet's chart keeps the
// whole column.
// The right-hand column reads, top to bottom: the account lines (available to
// trade, the selected market's position and its PNL — AccountLines.tsx);
// order book; order ticket (the
// check button that runs the score, confluence wheel, market-read badge and
// Max AI switch; the controls; Place Order with the quick-buy bolt; size
// chips — and the card ends
// there); the Signals card, which holds the pattern readout and then the Max
// AI area (founder, 2026-11-21: all of Max AI in this column belongs under
// the one Signals heading) — liquidation levels, confluences, prediction
// markets, scheduled catalysts, then the checks line directly above the
// market-analysis block; automated orders. Its
// surfaces are the SAME house two-tone ones as the first two columns (a warm
// charcoal was tried and reverted; columnTheme.ts).
// THE TIMEFRAME ROW ends with LIVE, after 1W: one-minute candles with the
// chart in its live mode. Everything keyed on the candle interval (pattern
// detection, the analysis levels) treats LIVE as 1m.
// The live price is mounted ONCE per market, in <LiveFeed> (useLivePrice),
// and handed both to the main chart and down to the ticket's analysis: a
// second mount would open a second set of subscriptions. It is a component
// and not a hook in the tab body so a tick does not re-render the whole tab.
// It must compute the pre-trade analysis once (TicketStack) so the wheel, the
// checks line and the Max AI area cannot disagree. `maxAiSubscribed` is the
// single place the Max AI subscription gate is decided; nothing below reads
// billing itself, and the gate never touches Place Order. User-facing copy never
// names the venue; it keeps "testnet" / "test network" so nobody takes this
// for real.
// BELOW THE GRID'S ONE BREAKPOINT (Tailwind `lg`, 1024px) the tab is a single
// column and the sequence changes (founder, 2026-11-21): chart, order ticket,
// order book (the account lines stay directly above it), then Signals (with the Max AI area inside it) and automated
// orders as on desktop. The market list is not in the flow there (it is hidden under `lg`,
// as it always was). Only the SEQUENCE of the ticket and the book changes:
// they are two keyed elements rendered in the other order there (so focus
// order follows the screen, and neither remounts; see useSingleColumn). The
// Max AI area is one element at one place in the Signals card at every
// width, so there is never a second instance of its charts and hooks.
// NO DESIGN SWITCHER is mounted here (founder, 2026-11-21): the layout is
// locked to the Dial, and nothing in this tab reads the `?maxv` choice. The
// switcher and the other layouts live on under /max-ai-preview only.
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from "react";
import { cn, formatCompactUsd, formatPct } from "@/features/max-ai/host";
import { CARD, MICRO } from "@/features/max-ai/tokens";
import { fmtPrice } from "@/features/max-ai/format";
import type { Detection, MaxAiStatus } from "@/features/max-ai/types";
import { MaxAiProvider } from "@/features/max-ai/core/MaxAiProvider";
import { detectPatterns } from "@/features/max-ai/core/patterns";
import { useMacro } from "@/features/max-ai/macro/useMacro";
import { INTERVAL_MS } from "./hl/client";
import { Disclaimer } from "@/features/max-ai/core/MaxAiToggle";
import type { MacroFeed } from "@/features/max-ai/core/analysisTypes";
import type { MacroState } from "@/features/max-ai/macro/useMacro";
import type { Bar } from "@/features/max-ai/types";
import { ChartStage } from "@/features/max-ai/standalone/ChartStage";
import { AutomationPanel } from "@/features/automation/AutomationPanel";
import { useAutomation } from "@/features/automation/useAutomation";
import { OctagonX } from "lucide-react";
import { INTERVALS, type Book, type Interval, type PerpMarket } from "./hl/client";
import { useBook, useCandles, usePerpMarkets } from "./hooks";
import { MarketList } from "./MarketList";
import { OrderBook } from "./OrderBook";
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
import { COLUMN_BUTTON, FOCUS_RING, SECTION_TITLE, SidebarSection } from "./SidebarSection";
import { SignalsCard } from "./SignalsCard";
import { AccountMenu } from "./AccountMenu";
import { PositionStrip } from "./PositionStrip";
import { AccountLines } from "./AccountLines";
import { COLUMN_CARD } from "./columnTheme";
import { MaxAiChecksLine, MaxAiSections } from "./MaxAiAdvanced";
import { readQuickBuy } from "./QuickBuy";
import { useLivePrice, type LivePriceFeed } from "./useLivePrice";
import { useTestnet, type Testnet } from "./useTestnet";

const COIN_KEY = "sigma:perps:coin";
/** The timeframe row: the venue's candle intervals, then LIVE. LIVE is not a
 *  candle interval of its own — it is one-minute candles drawn in the chart's
 *  live mode. */
type Timeframe = Interval | "LIVE";
const TIMEFRAMES: readonly Timeframe[] = [...INTERVALS, "LIVE"];
const LIVE_INTERVAL: Interval = "1m";
/** The detector needs this many closed candles before it can run. */
const PATTERN_MIN_BARS = 60;
/** What a non-subscriber's Max AI provider is given. One stable array, so the
 *  provider's memo does not see a new list on every render. */
const NO_DETECTIONS: Detection[] = [];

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

/** ORDER SAFETY, at every width. The Signals card (the Max AI area is inside
 *  it) and the automated orders card flow at natural height further down the column than Place Order and
 *  the chips, so a press that makes one of them shorter (collapsing a card,
 *  closing a long section, dismissing the levels box) can leave the column's
 *  scroller with less to scroll than it is scrolled: the browser clamps
 *  scrollTop and everything above slides DOWN — on a tall window far enough
 *  to put Place Order or a size chip under the pointer that just pressed, where a
 *  second tap would send. So a press may never cost the column scroll
 *  position: scrollTop is read before the press is handled and again before
 *  the next paint, and if the browser took some away it is put back, with the
 *  trailing spacer grown by exactly what the scroller lacks. The spacer is
 *  given back as the reader scrolls up (or as content grows again), so it is
 *  never a standing gap.
 *  The second read is in an animation frame, NOT in a React commit of this
 *  component: for a real click the browser runs microtasks between listeners,
 *  so anything this hook rendered from its own listener committed BEFORE
 *  React had handled the press, saw nothing moved and stood down (only
 *  script-driven clicks passed). A frame callback runs after every commit the
 *  press causes, in whichever component, and before anything is painted.
 *  Presses inside the order ticket card are left alone: nothing about Place Order's
 *  own surroundings is changed from here.
 *  Returns the ref for that spacer, which must be the scroller's LAST child. */
function useHoldPressedStill() {
  const spacerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const spacer = spacerRef.current;
    const scroller = spacer?.parentElement;
    if (!spacer || !scroller) return;
    let pad = 0;
    let frame = 0;

    /** Give back as much of the spacer as can go without moving anything. */
    const giveBack = () => {
      if (pad <= 0) return;
      const room = Math.floor(scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop);
      if (room <= 0) return;
      pad = Math.max(0, pad - room);
      spacer.style.height = `${pad}px`;
    };

    // Capture phase on the scroller: this runs before React's own handler for
    // the same click, so the scrollTop read here is the one before anything
    // changed. A keyboard press on a button arrives as a click too.
    const onPress = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest("[data-ticket-card]")) return;
      const before = scroller.scrollTop;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // Reading scrollTop lays the column out, so a clamp has happened by now.
        const lost = before - scroller.scrollTop;
        if (lost <= 0.5) {
          giveBack();
          return;
        }
        const short = before - (scroller.scrollHeight - scroller.clientHeight);
        if (short > 0) {
          pad += Math.ceil(short);
          spacer.style.height = `${pad}px`;
        }
        scroller.scrollTop = before;
      });
    };
    scroller.addEventListener("click", onPress, true);
    scroller.addEventListener("scroll", giveBack, { passive: true });
    return () => {
      scroller.removeEventListener("click", onPress, true);
      scroller.removeEventListener("scroll", giveBack);
      cancelAnimationFrame(frame);
      spacer.style.height = "";
    };
  }, []);

  return spacerRef;
}

// THE SUBSCRIPTION GATE IS DECIDED HERE, AND ONLY HERE: `maxAiSubscribed`.
// Perps trading stays free; Max AI (the confluence percentage, its check
// button, the Max AI area, Signals) needs the Sigma subscription. No
// subscription or billing code is wired yet, so the prop defaults to true:
// when the entitlement exists, the caller passes it in and nothing else in the
// column has to change. False must never lock the ticket controls, Place Order, the
// size chips or a kill switch — and must leave no Max AI output in the DOM.
// That covers the whole tab, not only the right-hand column: a non-subscriber's
// provider is given NO detections (so the chart overlay has nothing to draw)
// and the ticket's Max AI switch is drawn locked.
export function PerpsTab({ maxAiSubscribed = true }: { maxAiSubscribed?: boolean } = {}) {
  const { markets, state: marketsState, retry: retryMarkets } = usePerpMarkets();
  const [coin, setCoin] = useState<string | null>(null);
  // The selected timeframe is not stored (it never was): a reload starts on
  // 1h, LIVE included.
  const [timeframe, setTimeframe] = useState<Timeframe>("1h");
  const liveMode = timeframe === "LIVE";
  // The candle interval everything below is keyed on. LIVE is 1m.
  const interval: Interval = liveMode ? LIVE_INTERVAL : timeframe;
  const [ticket, setTicket] = useState<TicketFields>(EMPTY_TICKET);
  const testnet = useTestnet();
  // The position strip under the chart is on screen exactly when this is
  // true (PositionStrip.tsx); the chart's floor below `lg` depends on it.
  const hasOpenPosition = (testnet.state.account?.positions.length ?? 0) > 0;

  // Default to the remembered market, else BTC, else the most traded.
  useEffect(() => {
    if (coin || markets.length === 0) return;
    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem(COIN_KEY);
    } catch {
      /* storage blocked */
    }
    const pick =
      markets.find((m) => m.coin === saved) ?? markets.find((m) => m.coin === "BTC") ?? markets[0];
    setCoin(pick.coin);
    // The first market is a fresh ticket too: it takes the quick-buy default
    // order type — unless the user has already touched the ticket.
    setTicket((t) => (t === EMPTY_TICKET ? { ...EMPTY_TICKET, type: readQuickBuy().orderType } : t));
  }, [coin, markets]);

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

  const market = markets.find((m) => m.coin === coin) ?? null;
  const { bars, state: candleState, retry: retryCandles } = useCandles(coin, interval);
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

  // PATTERNS ON LIVE CANDLES come from the rule-based detector in
  // max-ai/core/patterns.ts, which returns nothing unless a full rule set is
  // met (the old placeholder in detect.ts force-fitted templates and stays on
  // the mock gallery only). It reads CLOSED candles: the forming one is
  // dropped so a pattern cannot flicker with every tick, and the memo key
  // changes only when a candle closes.
  // The venue sends no candle for an interval with no trade yet, so on a quiet
  // market the last bar is already closed — it is dropped only while its
  // interval is still running.
  const lastBar = bars[bars.length - 1];
  const lastIsForming =
    lastBar != null && Date.now() / 1000 < lastBar.time + INTERVAL_MS[interval] / 1000;
  const closedCount = bars.length - (lastIsForming ? 1 : 0);
  // The last closed bar's own values are in the key: its final update can land
  // just after it is first treated as closed, and must not be frozen out.
  const lastClosed = bars[closedCount - 1];
  const closedKey = `${coin}:${interval}:${closedCount}:${lastClosed?.time ?? 0}:${lastClosed?.close ?? 0}:${lastClosed?.high ?? 0}:${lastClosed?.low ?? 0}`;
  // Closed candles, with an identity that changes only when a candle closes.
  const closedBars = useMemo(
    () => bars.slice(0, closedCount),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on closed candles, not on every tick
    [closedKey]
  );
  const detections: Detection[] = useMemo(
    () => detectPatterns(bars.slice(0, closedCount)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on closed candles, not on every tick
    [closedKey]
  );
  /** False when there are too few closed candles for the detector to run, so
   *  "no pattern" is never shown for a chart that was not analysed. */
  const patternsChecked = closedCount >= PATTERN_MIN_BARS;
  // One macro feed for the tab. The ticket remounts on every market switch;
  // held here, the Fed calendar is not refetched and the news check does not
  // drop to "not checked" each time.
  const macro = useMacro();

  const prices = useMemo(
    () => Object.fromEntries(markets.map((m) => [m.coin, m.markPx])),
    [markets]
  );
  // Built here, outside <LiveFeed>, so its element keeps its identity across
  // price ticks and React skips it: nothing in it reads the tick.
  const automationCard = market ? (
    <AutomationSection symbol={market.coin} price={market.markPx} prices={prices} detections={detections} />
  ) : null;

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
  }, [retryMarkets, retryCandles]);

  // Handed to TicketStack when there is a market (see `orderBook` there).
  const orderBookCard = (
    <section key="book" className={cn(COLUMN_CARD, "min-w-0 p-3")}>
      <OrderBook book={book} coin={coin ?? ""} />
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
      <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 pb-4 pt-1 text-white">
        {/* ── Market strip ─────────────────────────────────────────── */}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <div className="flex items-baseline gap-2.5">
            <span className="text-[15px] font-bold">{coin ? `${coin}-PERP` : "Perps"}</span>
            <span className="text-[22px] font-bold leading-none tracking-tight tabular-nums">
              {fmtPrice(market?.markPx)}
            </span>
            <span
              className={cn(
                "text-[12px] font-bold tabular-nums",
                !market?.change24h
                  ? "text-[#8b938b]"
                  : market.change24h > 0
                    ? "text-[#4ade80]"
                    : "text-[#f87171]"
              )}
            >
              {formatPct(market?.change24h)}
            </span>
          </div>
          <dl className="flex flex-wrap gap-x-5 gap-y-1">
            {(
              [
                ["Oracle", fmtPrice(market?.oraclePx)],
                ["24h volume", formatCompactUsd(market?.volume24h)],
                ["Open interest", formatCompactUsd(market?.openInterest)],
                [
                  "Funding / h",
                  market ? `${market.funding >= 0 ? "+" : ""}${(market.funding * 100).toFixed(4)}%` : "—",
                ],
              ] as [string, string][]
            ).map(([k, v]) => (
              <div key={k}>
                <dt className={MICRO}>{k}</dt>
                <dd className="text-[12px] font-bold tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
        </div>

        {/* ── Three columns ────────────────────────────────────────── */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[230px_minmax(0,1fr)_340px]">
          <section className={cn(CARD, "hidden min-h-0 p-2.5 lg:flex lg:flex-col")}>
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
              <MarketList markets={markets} active={coin} onPick={pick} className="flex-1" />
            )}
          </section>

          {/* The chart and the right-hand column are the two readers of the
              live price. They stay direct children of the grid (a fragment),
              and only they re-render when it ticks. */}
          <LiveFeed coin={coin}>
            {(live) => (
              <>
              {/* The middle column: the chart takes all the height the strip
                  under it does not use, and the strip is not there at all
                  while the wallet is flat.
                  The chart's flex BASIS is its 360px floor (not its content),
                  and this wrapper has no min-height of its own: its smallest
                  height is then exactly chart floor + strip, which is what
                  the single-column grid gives its row. With `min-h-0` here
                  that row was sized as if the strip were not there and the
                  strip was drawn under the order ticket. */}
              <div className="flex min-w-0 flex-col gap-3">
              {/* Below `lg` the columns are stacked in a fixed pane, so any
                  height added here comes straight out of the order ticket's
                  scroll window. While a position is open the chart therefore
                  gives up one strip line and the gap (about 50 + 12, plus a scrollbar
                  where the browser draws one): the middle
                  column keeps its 360px and the ticket keeps its height. */}
              <section
                className={cn(
                  CARD,
                  "flex min-w-0 flex-col gap-2 p-3",
                  hasOpenPosition
                    ? "min-h-[287px] flex-[1_0_287px] lg:min-h-[360px] lg:flex-[1_0_360px]"
                    : "min-h-[360px] flex-[1_0_360px]"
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
                  />
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px]">
                  <div className="flex items-center gap-0.5" role="group" aria-label="Chart timeframe">
                    {TIMEFRAMES.map((t) => (
                      <button
                        key={t}
                        type="button"
                        aria-pressed={timeframe === t}
                        onClick={() => setTimeframe(t)}
                        className={cn(
                          "rounded px-2 py-0.5 font-semibold uppercase transition",
                          FOCUS_RING,
                          timeframe === t ? "bg-[#242824] text-white" : "text-[#8b938b] hover:text-white"
                        )}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                  <Disclaimer className="ml-auto" />
                </div>
              </section>
              {/* The selected market's line follows the live mark this
                  <LiveFeed> already holds; no second subscription. */}
              <PositionStrip
                testnet={testnet}
                coin={coin}
                liveMark={live.price.mark}
                className="shrink-0"
              />
              </div>

              {/* ── Right-hand column ──────────────────────────────────── */}
              {/* `relative` makes this scroller the containing block for any
                  absolutely placed child (an sr-only label, a tooltip). Without
                  it such a child is positioned against the page, escapes the
                  clip and makes the whole page scroll.
                  The column's background and cards are the house two-tone
                  surfaces, the same as the first two columns (COLUMN.bg). */}
              {/* A flex column so one child — the trailing spacer TicketStack
                  keeps for useHoldPressedStill — can be placed last with
                  `order` although the automation card follows it in the DOM:
                  `gap` spaces the cards, where sibling margins would follow
                  DOM order. `shrink-0` keeps a card at its own height. */}
              <div className="relative flex min-h-0 min-w-0 flex-col gap-1.5 overflow-x-hidden overflow-y-auto rounded-2xl bg-[#0e100e] p-1.5 [scrollbar-gutter:stable] [&>*]:shrink-0">
                {market ? (
                  // Keyed by market: a switch remounts the ticket (its sending
                  // state and last result line) and the price / liquidation hooks
                  // together, as it always did.
                  <TicketStack
                    key={market.coin}
                    market={market}
                    bars={bars}
                    interval={interval}
                    closedBars={closedBars}
                    detections={detections}
                    patternsChecked={patternsChecked}
                    macro={macro}
                    book={book}
                    live={live}
                    barsLoading={candleState === "loading"}
                    orderBook={orderBookCard}
                    ticket={ticket}
                    onTicket={setTicket}
                    testnet={testnet}
                    maxAiSubscribed={maxAiSubscribed}
                  />
                ) : (
                  <>
                    {/* No market selected, so only the balance can be told. */}
                    <AccountLines account={testnet.state.account} coin={null} liveMark={null} />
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
                {automationCard}
              </div>
              </>
            )}
          </LiveFeed>
        </div>
      </div>
    </MaxAiProvider>
  );
}

/** The ONE live-price subscription per market (a second mount would open a
 *  second set of subscriptions), as a component of its own so a tick
 *  re-renders what it wraps and not the tab. Elements built by the tab and
 *  only referenced inside (the order book card, the automation card) keep
 *  their identity and are skipped. */
function LiveFeed({ coin, children }: { coin: Parameters<typeof useLivePrice>[0]; children: (live: LivePriceFeed) => ReactNode }) {
  const live = useLivePrice(coin);
  return <>{children(live)}</>;
}

/** How the market-analysis block is drawn INSIDE the Max AI area: a plain
 *  sub-section, never a card frame and no side padding of its own, so there
 *  is no card inside a card. NO rule above it: its heading sits directly
 *  under the area's checks line, with nothing between the two. It is the
 *  Signals card's last block, so the card's own padding is the space under it. */
const AREA_SUBSECTION = "min-w-0 pt-1";

/** The order ticket card and the Signals card with its Max AI area: the blocks
 *  that share one ticket. usePerpsAnalysis runs HERE, once and always —
 *  outside the Max AI area — so the ticket's confluence wheel and check button
 *  work with that area closed, read the same analysis object as the sections
 *  inside it, and the liquidation / volume hooks are mounted once per market
 *  (the live price comes from the tab's single mount).
 *  ORDER IS FIXED: the ticket card (heading, top row with the wheel, controls,
 *  Place Order, size chips — it ends there); the Signals card immediately after it,
 *  with the Max AI area as its lower part. The card mounts its body only
 *  while open, and the area is not rendered at all for a non-subscriber or
 *  with Max AI off. Everything in
 *  this component is keyed by market, so the area starts over on a switch.
 *  The ticket fields stay in PerpsTab (`ticket` / `onTicket`): anything that
 *  fills them — see withTicketLevels in PerpsTicket.tsx — goes through
 *  `onTicket` and is graded by the same check. */
function TicketStack({
  market,
  bars,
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
}: {
  /** From PerpsTab's prop of the same name; only passed on from here. */
  maxAiSubscribed: boolean;
  /** The order book card (keyed "book"). It is placed HERE, beside the ticket
   *  card, because the two change places in the single column. The account
   *  lines travel with it, directly above. */
  orderBook: ReactElement;
  market: PerpMarket;
  bars: Bar[];
  /** The chart timeframe the candles are on; the analysis box names it. */
  interval: Interval;
  /** Closed candles only; the analysis levels are worked out on these. */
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
    detections,
    patternsChecked,
    macro,
    book,
    ticket,
    // Size risk reads the test wallet's account value.
    equity: testnet.state.account?.accountValue ?? null,
    live,
    barsLoading,
  });
  // The analysis box's own choices (dismissed; which side levels were asked
  // for) are held HERE, not in the box: the box lives in the Max AI area,
  // which is unmounted while the Signals card is closed, and would otherwise
  // forget them on every collapse. Same lifetime as before — this component is keyed by market.
  const [levelsDismissed, setLevelsDismissed] = useState(false);
  const [levelsAskedFor, setLevelsAskedFor] = useState<"buy" | "sell" | null>(null);
  const singleColumn = useSingleColumn();
  const spacerRef = useHoldPressedStill();
  const ticketCard = (
    // `data-ticket-card`: useHoldPressedStill leaves presses in here alone.
    <section key="ticket" data-ticket-card className={cn(COLUMN_CARD, "min-w-0 p-3")}>
      <PerpsTicket
        market={market}
        ticket={ticket}
        onTicket={onTicket}
        testnet={testnet}
        analysis={analysis}
        maxAiSubscribed={maxAiSubscribed}
      />
    </section>
  );
  // Account facts, not Max AI output: drawn for a non-subscriber too. The PNL
  // follows the live mark this stack is already handed — no subscription of
  // its own.
  const accountLines = (
    <AccountLines
      key="account"
      account={testnet.state.account}
      coin={market.coin}
      liveMark={live.price.mark}
    />
  );
  return (
    <>
      {/* Book then ticket; ticket then book in the single column. Rendered in
          that order (not re-sequenced with CSS) so keyboard and screen-reader
          order is the order on screen; the keys make it a move, so neither
          card remounts when the window crosses the breakpoint. */}
      {singleColumn ? [ticketCard, accountLines, orderBook] : [accountLines, orderBook, ticketCard]}
      {/* THE ONE MAX AI CARD, at every width: Signals, and inside it — under
          the pattern readout — the Max AI area, one instance. In the
          founder's order: liquidation levels, confluences, prediction
          markets, scheduled catalysts (the seven check rows are in the
          checks line's panel instead), and last the checks line with the
          market-analysis block directly under it. The area is handed over
          for a subscriber only; the card draws it only with Max AI on. */}
      <SignalsCard
        patternsChecked={patternsChecked}
        locked={!maxAiSubscribed}
        area={
          maxAiSubscribed ? (
            <>
              <MaxAiSections analysis={analysis} symbol={`${market.coin}-PERP`} />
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
          ) : undefined
        }
      />
      {/* useHoldPressedStill's spacer: last in the column (the automation card
          follows it in the DOM, hence `order`), zero-height until a press
          below the ticket would otherwise let the scroller clamp. The negative
          margin cancels the flex gap, so at rest it adds nothing. Rendered
          for a non-subscriber too: Signals and the automation card collapse
          for everyone. */}
      <div ref={spacerRef} aria-hidden className="order-last -mt-1.5" />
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
  interval: Interval;
  closedBars: Bar[];
  ticket: TicketFields;
  onTicket: (t: TicketFields) => void;
  /** Held by TicketStack so they survive the Max AI area closing. */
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

/** Automated orders, closed behind a one-line header. The panel stays MOUNTED
 *  while closed (hidden), because it evaluates the rules in its own effect and
 *  unmounting it would silently stop them. Its stop control is drawn in the
 *  header area while the card is closed, so "Stop all automation" is one press
 *  whether or not the card is open. */
function AutomationSection({
  symbol,
  price,
  prices,
  detections,
}: {
  symbol: string;
  price: number | null;
  prices: Record<string, number>;
  detections: Detection[];
}) {
  const [open, setOpen] = useState(false);
  // A second reader of the same shared automation store (it syncs through
  // storage events), used only for the summary and the pinned stop button.
  const auto = useAutomation();
  const { optedIn, killed, rules } = auto.state;
  const armed = rules.filter((r) => r.armed).length;
  return (
    <SidebarSection
      title="Automated orders"
      summary={
        !optedIn
          ? "Off · dry run"
          : killed
            ? "Stopped · dry run"
            : `${armed} armed · dry run`
      }
      open={open}
      onToggle={() => setOpen((v) => !v)}
      keepMounted
      pinned={
        !open && optedIn && !killed ? (
          <button
            type="button"
            onClick={auto.kill}
            className={cn(
              "mt-2.5 flex h-9 w-full items-center justify-center gap-2 rounded-xl bg-[#fb7185] text-[12.5px] font-extrabold uppercase tracking-wide text-[#450a12] transition hover:bg-[#fda4af]",
              FOCUS_RING
            )}
          >
            <OctagonX size={15} aria-hidden /> Stop all automation
          </button>
        ) : null
      }
    >
      {/* The panel's own heading row repeats this card's header, so it is
          hidden; everything under it is the panel, untouched. */}
      <AutomationPanel
        assetClass="perps"
        symbol={symbol}
        price={price}
        prices={prices}
        detections={detections}
        className="[&>*:nth-child(2)]:mt-0 [&>div:first-child]:hidden"
      />
    </SidebarSection>
  );
}
