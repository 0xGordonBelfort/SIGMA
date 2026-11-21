"use client";
// Sigma Perps — the body of the Sigma Terminal's Perps tab: live TEST-NETWORK
// markets, candles, order book, funding and open interest, with the Max AI
// core (overlay, signals rail, pre-trade checks) running on the real candles.
// Nothing here touches a wallet or signs; the ticket's trade() is the only
// path to the testnet order route (one click, no review step).
// The top strip carries the market figures, the Testnet badge (which reads
// "halted" while trading is halted) and the test wallet's balance, which opens
// the account menu: positions, open orders with their Cancel, fills and the
// kill switch. Those controls used to be a card in the right-hand column; they
// were MOVED to the menu, not removed, because without them a resting order
// could not be cancelled from the app.
// The right-hand column reads, top to bottom: order book, order ticket (the
// controls; the risk emblem, confluence wheel, market-read badge and Max AI
// switch; Trade with the quick-buy bolt; size chips; then the Max AI area the
// switch opens — the checks line, the market-analysis block, then liquidation
// levels, confluences, prediction markets, scheduled catalysts), Signals,
// automated orders. Its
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
// emblem and the advanced section cannot disagree. `maxAiSubscribed` is the
// single place the Max AI subscription gate is decided; nothing below reads
// billing itself, and the gate never touches Trade. User-facing copy never
// names the venue; it keeps "testnet" / "test network" so nobody takes this
// for real.
// BELOW THE GRID'S ONE BREAKPOINT (Tailwind `lg`, 1024px) the tab is a single
// column and the sequence changes (founder, 2026-11-21): chart, order ticket,
// order book, then the Max AI advanced area as a card of its own, then Signals
// and automated orders. The market list is not in the flow there (it is hidden
// under `lg`, as it always was). Only the SEQUENCE changes: the desktop DOM
// order and desktop classes are untouched — the ticket and the book are two
// keyed elements rendered in the other order there (so focus order follows the
// screen, and neither remounts), and the advanced area is drawn by the ticket
// into a host card placed after them (one instance, never two; see
// useSingleColumn).
import { VariantSwitcher } from "@/features/max-ai/core/variants/VariantSwitcher";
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
import { PERPS_MAINNET_REFUSED } from "./config";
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
import { COLUMN_BUTTON, FOCUS_RING, SidebarSection } from "./SidebarSection";
import { SignalsCard } from "./SignalsCard";
import { AccountMenu } from "./AccountMenu";
import { COLUMN_CARD } from "./columnTheme";
import { MaxAiAdvancedSections } from "./MaxAiAdvanced";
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

/** ORDER SAFETY, at every width. The Max AI area flows at natural height
 *  below Trade and the chips (at the foot of the ticket card on desktop, in a
 *  card of its own in the single column), so a press that makes it shorter
 *  (closing a long section, dismissing the levels box, the "Advanced"
 *  chevron) can leave the column's scroller with less to scroll than it is
 *  scrolled: the browser clamps scrollTop and everything above slides DOWN —
 *  on a tall window far enough to put Trade or a size chip under the pointer
 *  that just pressed, where a second tap would send. So whatever was pressed
 *  inside `host` is held at the
 *  same place on screen: its position is read before the press is handled and
 *  again after React has committed (before paint), and if it moved down the
 *  scroller is scrolled by that much, with the trailing spacer grown by
 *  exactly what the scroller lacks. The spacer is given back as the reader
 *  scrolls up (or as content grows again), so it is never a standing gap.
 *  Returns the ref for that spacer, which must be the scroller's LAST child. */
function useHoldPressedStill(host: HTMLElement | null) {
  const spacerRef = useRef<HTMLDivElement>(null);
  const pad = useRef(0);
  const pressed = useRef<{ el: Element; top: number; hostTop: number } | null>(null);
  // Bumped by the press so THIS component commits together with whatever the
  // press changes, and the layout effect below runs in that same commit.
  const [, setPressTick] = useState(0);

  /** Give back as much of the spacer as can go without moving anything. */
  const giveBack = useCallback(() => {
    const spacer = spacerRef.current;
    const scroller = spacer?.parentElement;
    if (!spacer || !scroller || pad.current <= 0) return;
    const room = Math.floor(scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop);
    if (room <= 0) return;
    pad.current = Math.max(0, pad.current - room);
    spacer.style.height = `${pad.current}px`;
  }, []);

  useEffect(() => {
    if (!host) return;
    // The spacer is a child of the scroller at every width; the host is one
    // only in the single column.
    const spacer = spacerRef.current;
    const scroller = spacer?.parentElement;
    // Capture phase on the host itself: this runs before React's own handler
    // for the same click (React listens at the root, in the bubble phase), so
    // the position read here is the one before anything changed. A keyboard
    // press on a button arrives as a click too.
    const onPress = (e: MouseEvent) => {
      const target = e.target instanceof Element ? (e.target.closest("button") ?? e.target) : host;
      pressed.current = {
        el: target,
        top: target.getBoundingClientRect().top,
        hostTop: host.getBoundingClientRect().top,
      };
      setPressTick((n) => n + 1);
    };
    host.addEventListener("click", onPress, true);
    scroller?.addEventListener("scroll", giveBack, { passive: true });
    return () => {
      host.removeEventListener("click", onPress, true);
      scroller?.removeEventListener("scroll", giveBack);
      // The host changed (the window crossed the breakpoint): start clean.
      pad.current = 0;
      if (spacer) spacer.style.height = "";
      pressed.current = null;
    };
  }, [host, giveBack]);

  // No dependency list on purpose: it must run in the commit the press caused,
  // whichever state that was. It does nothing unless a press is waiting.
  useLayoutEffect(() => {
    const press = pressed.current;
    if (!press) return;
    pressed.current = null;
    const spacer = spacerRef.current;
    const scroller = spacer?.parentElement;
    if (!host || !spacer || !scroller) return;
    // The pressed control may have removed itself (Dismiss): the card's own
    // top edge then stands in for it — it only moves when the scroller clamps.
    const moved = press.el.isConnected
      ? press.el.getBoundingClientRect().top - press.top
      : host.getBoundingClientRect().top - press.hostTop;
    if (moved <= 0.5) {
      giveBack();
      return;
    }
    const room = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
    if (moved > room) {
      pad.current += Math.ceil(moved - room);
      spacer.style.height = `${pad.current}px`;
    }
    scroller.scrollTop += moved;
  });

  return spacerRef;
}

// THE SUBSCRIPTION GATE IS DECIDED HERE, AND ONLY HERE: `maxAiSubscribed`.
// Perps trading stays free; Max AI (the confidence percentage, the risk
// emblem, the advanced section, Signals) needs the Sigma subscription. No
// subscription or billing code is wired yet, so the prop defaults to true:
// when the entitlement exists, the caller passes it in and nothing else in the
// column has to change. False must never lock the ticket controls, Trade, the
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
        .map((o) => ({ id: o.oid, time: Math.floor(o.at / 1000), side: o.side, price: o.price, size: o.size })),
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
      <VariantSwitcher />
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
          <div className="ml-auto flex items-center gap-3">
            {/* A halt is shown HERE, without opening the account menu: the
                badge changes its words and its glyph and fills in, so the
                state is not carried by colour alone. */}
            {testnet.state.halted ? (
              <span
                role="status"
                title="Trading is halted on the test network. No order can be sent until it is resumed from the testnet balance menu."
                className="inline-flex items-center gap-1 rounded border border-[#eab308] bg-[#eab308] px-1.5 py-px text-[10px] font-extrabold uppercase tracking-wide text-black"
              >
                <OctagonX size={11} aria-hidden /> Testnet · halted
              </span>
            ) : (
              <span
                title={
                  PERPS_MAINNET_REFUSED
                    ? "Mainnet was requested and refused. This build only talks to the test network."
                    : "Test network. Prices here are not real market prices."
                }
                className="rounded border border-[#eab308]/40 bg-[#eab308]/10 px-1.5 py-px text-[10px] font-extrabold uppercase tracking-wide text-[#eab308]"
              >
                {testnet.state.enabled ? "Testnet · execution on" : "Testnet · read only"}
              </span>
            )}
            {/* The test wallet's balance; opens the account menu (orders with
                their Cancel, fills, the kill switch). Renders nothing when
                execution is not flagged. The Max AI switch that used to sit
                here is in the ticket's top row now. */}
            <AccountMenu testnet={testnet} />
          </div>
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
              <section className={cn(CARD, "flex min-h-[360px] min-w-0 flex-col gap-2 p-3")}>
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
                  DOM order. `shrink-0` keeps a card at its own height.
                  `data-settling` is set by the ticket for the moment its
                  "Advanced" chevron scrolls this column in the single-column
                  layout: the cards take no pointer input while they are moving
                  under a finger (the scroller itself still does, so a touch
                  can still scroll). */}
              <div className="relative flex min-h-0 min-w-0 flex-col gap-1.5 overflow-x-hidden overflow-y-auto rounded-2xl bg-[#0e100e] p-1.5 [&>*]:shrink-0 max-lg:[&[data-settling]>*]:pointer-events-none">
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
                    {orderBookCard}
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
 *  under the area's checks line, with nothing between the two. */
const ADVANCED_SUBSECTION = "min-w-0 pb-3 pt-1";

/** The order ticket card and the Signals card: the blocks that share one
 *  ticket. usePerpsAnalysis runs HERE, once and always — outside the advanced
 *  section — so the ticket's confluence wheel and risk emblem work with that
 *  section closed, read the same analysis object as the sections inside it,
 *  and the liquidation / volume hooks are mounted once per market (the live
 *  price comes from the tab's single mount).
 *  ORDER IS FIXED: the ticket card (heading, top row with the wheel, controls,
 *  Trade, size chips, the Max AI area); the Signals card comes immediately after it;
 *  nothing goes between them. The advanced section is built here and handed to
 *  the ticket, which mounts it only while open — and it is not even built for
 *  a non-subscriber.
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
   *  card, because the two change places in the single column. */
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
  // for) are held HERE, not in the box: the box lives in the advanced section,
  // which is unmounted while closed, and would otherwise forget them on every
  // collapse. Same lifetime as before — this component is keyed by market.
  const [levelsDismissed, setLevelsDismissed] = useState(false);
  const [levelsAskedFor, setLevelsAskedFor] = useState<"buy" | "sell" | null>(null);
  // SINGLE COLUMN: the advanced area is not drawn inside the ticket but in a
  // card of its own after the order book. It is still ONE instance, owned by
  // the ticket (its open state, its id, its Max AI gate): the ticket portals
  // it into the host element below instead of mounting it at its own foot.
  // A second mounted copy would double the analysis chart and its hooks.
  // The host is held in state (a callback ref) so the ticket re-renders once
  // the element exists.
  const singleColumn = useSingleColumn();
  const [advancedHost, setAdvancedHost] = useState<HTMLElement | null>(null);
  const detached = singleColumn && maxAiSubscribed;
  // DESKTOP: the area is at the foot of the ticket card, under Trade and the
  // chips. The ticket hands over the frame around its chevron and the area,
  // which is what is watched there.
  const [advancedFrame, setAdvancedFrame] = useState<HTMLElement | null>(null);
  const spacerRef = useHoldPressedStill(detached ? advancedHost : advancedFrame);
  const ticketCard = (
    <section key="ticket" className={cn(COLUMN_CARD, "min-w-0 p-3")}>
      <PerpsTicket
        market={market}
        ticket={ticket}
        onTicket={onTicket}
        testnet={testnet}
        analysis={analysis}
        maxAiSubscribed={maxAiSubscribed}
        // undefined: at the foot of the ticket card (desktop). An element, or
        // null while the host is not in the DOM yet: drawn there and never
        // inline.
        advancedHost={detached ? advancedHost : undefined}
        advancedFrameRef={setAdvancedFrame}
        advanced={
          maxAiSubscribed ? (
            <>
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
                  className={ADVANCED_SUBSECTION}
                />
              )}
              {/* Four closed sections, in a fixed order: liquidation levels,
                  confluences, prediction markets, scheduled catalysts. The
                  seven check rows are in the risk emblem's panel instead. */}
              <MaxAiAdvancedSections analysis={analysis} symbol={`${market.coin}-PERP`} />
            </>
          ) : undefined
        }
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
      {/* The single-column home of the advanced area: after the ticket and
          the order book, directly before Signals. Not rendered at desktop widths or for
          a non-subscriber. It is a card only while the ticket has put the
          area in it: empty (Max AI off, or collapsed) it takes no space. */}
      {detached && (
        <section
          ref={setAdvancedHost}
          className={cn(COLUMN_CARD, "min-w-0 scroll-mt-2 px-3 pb-1 pt-3 empty:hidden")}
        />
      )}
      <SignalsCard patternsChecked={patternsChecked} locked={!maxAiSubscribed} />
      {/* useHoldPressedStill's spacer: last in the column (the automation card
          follows it in the DOM, hence `order`), zero-height until a press in
          the Max AI area would otherwise let the scroller clamp. The negative
          margin cancels the flex gap, so at rest it adds nothing. Only a
          subscriber has a Max AI area to press. */}
      {maxAiSubscribed && <div ref={spacerRef} aria-hidden className="order-last -mt-1.5" />}
    </>
  );
}

/** ANALYSIS LEVELS (behind MAX_AI_SUGGESTED_LEVELS, off until reviewed).
 *  Entry, stop and target worked out by fixed rules for the side the user has
 *  ALREADY chosen — it never picks a direction. "Use these levels" only fills
 *  three ticket fields through the same setter the inputs use. Filling the
 *  fields sends nothing: there is no review step, and the only thing that
 *  sends an order is a click on the ticket's Trade button. Nothing here can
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
  /** Held by TicketStack so they survive the advanced section closing. */
  dismissed: boolean;
  onDismissed: (v: boolean) => void;
  /** The box never offers levels for a side the user did not ask about: Buy
   *  is only the ticket's default. Levels appear after the user asks for them
   *  for the side now on the ticket, and a side flip asks again. */
  askedFor: "buy" | "sell" | null;
  onAskedFor: (side: "buy" | "sell" | null) => void;
  /** The frame of whichever of its three states is showing. It lives inside
   *  the ticket card, so the caller passes a sub-section, not a card. */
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
            Work out levels for this {side}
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
