"use client";
// Sigma Perps — the body of the Sigma Terminal's Perps tab: live Hyperliquid
// TESTNET markets, candles, order book, funding and open interest, with the
// Max AI core (overlay, signals rail, pre-trade check) running on the real
// candles. Nothing here touches a wallet or signs; the ticket's Trade button
// is the only path to the testnet order route (one click, no review step).
// The right-hand column reads, top to bottom: order book, order ticket
// (confidence wheel and Max AI bubble, the advanced section the bubble opens —
// analysis box, pre-trade check, liquidation estimate — then the controls,
// Trade with its risk emblem, size chips), Signals, testnet account, automated
// orders. It must never put a kill switch behind a toggle, and it must compute
// the pre-trade analysis once (TicketStack) so the wheel, the emblem and the
// advanced section cannot disagree. `maxAiSubscribed` is the single place the
// Max AI subscription gate is decided; nothing below reads billing itself,
// and the gate never touches Trade. User-facing copy never names the
// venue; it keeps "testnet" / "test network" so nobody takes this for real.
import { VariantSwitcher } from "@/features/max-ai/core/variants/VariantSwitcher";
import { useCallback, useEffect, useMemo, useState } from "react";
import { cn, formatCompactUsd, formatPct } from "@/features/max-ai/host";
import { CARD, MICRO } from "@/features/max-ai/tokens";
import { fmtPrice } from "@/features/max-ai/format";
import type { Detection, MaxAiStatus } from "@/features/max-ai/types";
import { MaxAiProvider } from "@/features/max-ai/core/MaxAiProvider";
import { detectPatterns } from "@/features/max-ai/core/patterns";
import { useMacro } from "@/features/max-ai/macro/useMacro";
import { INTERVAL_MS } from "./hl/client";
import { Disclaimer, MaxAiMark, MaxAiToggle } from "@/features/max-ai/core/MaxAiToggle";
import { PreTradeCheck } from "@/features/max-ai/core/PreTradeCheck";
import type { MacroFeed } from "@/features/max-ai/core/analysisTypes";
import type { MacroState } from "@/features/max-ai/macro/useMacro";
import type { Bar } from "@/features/max-ai/types";
import { ChartStage } from "@/features/max-ai/standalone/ChartStage";
import { INDICATORS, type IndicatorKey } from "@/features/max-ai/standalone/MaxChart";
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
import { FOCUS_RING, SidebarSection } from "./SidebarSection";
import { SignalsCard } from "./SignalsCard";
import { TestnetOrders } from "./TestnetOrders";
import { useTestnet, type Testnet } from "./useTestnet";

const COIN_KEY = "sigma:perps:coin";
/** The detector needs this many closed candles before it can run. */
const PATTERN_MIN_BARS = 60;
/** What a non-subscriber's Max AI provider is given. One stable array, so the
 *  provider's memo does not see a new list on every render. */
const NO_DETECTIONS: Detection[] = [];

// THE SUBSCRIPTION GATE IS DECIDED HERE, AND ONLY HERE: `maxAiSubscribed`.
// Perps trading stays free; Max AI (the confidence percentage, the risk
// emblem, the advanced section, Signals) needs the Sigma subscription. No
// subscription or billing code is wired yet, so the prop defaults to true:
// when the entitlement exists, the caller passes it in and nothing else in the
// column has to change. False must never lock the ticket controls, Trade, the
// size chips or a kill switch — and must leave no Max AI output in the DOM.
// That covers the whole tab, not only the right-hand column: a non-subscriber's
// provider is given NO detections (so the chart overlay has nothing to draw)
// and the header's Max AI switch is not rendered.
export function PerpsTab({ maxAiSubscribed = true }: { maxAiSubscribed?: boolean } = {}) {
  const { markets, state: marketsState, retry: retryMarkets } = usePerpMarkets();
  const [coin, setCoin] = useState<string | null>(null);
  const [interval, setInterval_] = useState<Interval>("1h");
  const [indicators, setIndicators] = useState<IndicatorKey[]>([]);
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
  }, [coin, markets]);

  const pick = useCallback((c: string) => {
    setCoin(c);
    setTicket(EMPTY_TICKET);
    try {
      window.localStorage.setItem(COIN_KEY, c);
    } catch {
      /* storage blocked */
    }
  }, []);

  const market = markets.find((m) => m.coin === coin) ?? null;
  const { bars, state: candleState, retry: retryCandles } = useCandles(coin, interval);
  const book = useBook(coin);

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
            {/* The overlay switch is Max AI's: not rendered for a
                non-subscriber, who has no overlay to switch. */}
            {maxAiSubscribed && (
              <div className="flex items-center gap-2 rounded-xl border border-[#232723] bg-[#151815] py-1 pl-2.5 pr-1.5">
                <MaxAiMark className="text-[11px]" />
                <MaxAiToggle size="sm" />
              </div>
            )}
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

          <section className={cn(CARD, "flex min-h-[360px] min-w-0 flex-col gap-2 p-3")}>
            <div className="relative min-h-0 flex-1 select-none">
              <ChartStage bars={bars} state={chartState} indicators={indicators} onRetry={retry} />
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px]">
              <div className="flex items-center gap-0.5">
                {INTERVALS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setInterval_(t)}
                    className={cn(
                      "rounded px-2 py-0.5 font-semibold uppercase transition",
                      interval === t ? "bg-[#242824] text-white" : "text-[#8b938b] hover:text-white"
                    )}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1">
                <span className="text-[#646c64]">Indicators</span>
                {INDICATORS.map((ind) => {
                  const on = indicators.includes(ind.key);
                  return (
                    <button
                      key={ind.key}
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        setIndicators((cur) =>
                          on ? cur.filter((k) => k !== ind.key) : [...cur, ind.key]
                        )
                      }
                      className={cn(
                        "flex items-center gap-1 rounded px-2 py-0.5 font-semibold transition",
                        on ? "bg-[#242824] text-white" : "text-[#8b938b] hover:text-white"
                      )}
                    >
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ background: ind.color, opacity: on ? 1 : 0.5 }}
                      />
                      {ind.label}
                    </button>
                  );
                })}
              </div>
              <Disclaimer className="ml-auto" />
            </div>
          </section>

          {/* ── Right-hand column ──────────────────────────────────── */}
          {/* `relative` makes this scroller the containing block for any
              absolutely placed child (an sr-only label, a tooltip). Without
              it such a child is positioned against the page, escapes the
              clip and makes the whole page scroll. */}
          <div className="relative min-h-0 min-w-0 space-y-3 overflow-x-hidden overflow-y-auto">
            <section className={cn(CARD, "min-w-0 p-3")}>
              <OrderBook book={book} coin={coin ?? ""} />
            </section>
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
                ticket={ticket}
                onTicket={setTicket}
                testnet={testnet}
                maxAiSubscribed={maxAiSubscribed}
              />
            ) : (
              <SignalsCard patternsChecked={patternsChecked} locked={!maxAiSubscribed} />
            )}
            {testnet.state.flagged && <TestnetOrders testnet={testnet} />}
            {market && (
              <AutomationSection
                symbol={market.coin}
                price={market.markPx}
                prices={prices}
                detections={detections}
              />
            )}
          </div>
        </div>
      </div>
    </MaxAiProvider>
  );
}

/** How a block is drawn INSIDE the ticket card's advanced section: a plain
 *  sub-section (a rule above, room above and below), never a card frame and
 *  no side padding of its own, so there is no card inside a card. */
const ADVANCED_SUBSECTION = cn(
  "min-w-0 border-t border-[#232723] py-3",
  // A GUARD, not the fix: the Scheduled catalysts panel (MacroPanel, reached
  // through AnalysisSections) draws its own full card frame, capped at 300px,
  // unless its caller passes a flattening className — and AnalysisSections
  // passes none. Until it does, any card-framed <section> nested in here is
  // drawn flat and full width. Remove this once AnalysisSections flattens it.
  "[&_section.rounded-2xl]:max-w-none [&_section.rounded-2xl]:rounded-none [&_section.rounded-2xl]:border-0 [&_section.rounded-2xl]:bg-transparent [&_section.rounded-2xl]:p-0"
);

/** The order ticket card and the Signals card: the blocks that share one
 *  ticket. usePerpsAnalysis runs HERE, once and always — outside the advanced
 *  section — so the ticket's confidence wheel and risk emblem work with that
 *  section closed, read the same result object as the pre-trade check inside
 *  it, and the live price / liquidation / volume hooks are mounted once per
 *  market.
 *  ORDER IS FIXED: the ticket card (wheel and Max AI bubble, advanced section,
 *  controls, Trade, size chips); the Signals card comes immediately after it;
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
  ticket,
  onTicket,
  testnet,
  maxAiSubscribed,
}: {
  /** From PerpsTab's prop of the same name; only passed on from here. */
  maxAiSubscribed: boolean;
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
  });
  // The analysis box's own choices (dismissed; which side levels were asked
  // for) are held HERE, not in the box: the box lives in the advanced section,
  // which is unmounted while closed, and would otherwise forget them on every
  // collapse. Same lifetime as before — this component is keyed by market.
  const [levelsDismissed, setLevelsDismissed] = useState(false);
  const [levelsAskedFor, setLevelsAskedFor] = useState<"buy" | "sell" | null>(null);
  return (
    <>
      <section className={cn(CARD, "min-w-0 p-3")}>
        <PerpsTicket
          market={market}
          ticket={ticket}
          onTicket={onTicket}
          testnet={testnet}
          analysis={analysis}
          maxAiSubscribed={maxAiSubscribed}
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
                {/* PreTradeCheck draws two sibling blocks (the check, then the
                    liquidation estimate) and gives both this className. */}
                <PreTradeCheck
                  result={analysis.check}
                  chart={analysis.chart}
                  analysis={analysis.analysis}
                  className={ADVANCED_SUBSECTION}
                />
              </>
            ) : undefined
          }
        />
      </section>
      <SignalsCard patternsChecked={patternsChecked} locked={!maxAiSubscribed} />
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
          <span className="rounded border border-[#2c322c] px-1.5 py-px text-[10px] font-bold uppercase tracking-wide text-[#8b938b]">
            Analysis, not advice
          </span>
        </div>
        <p className="mt-2 text-[11.5px] leading-snug text-[#8b938b]">
          Entry, stop and target levels can be worked out by fixed rules for the side on your
          ticket. They are not a recommendation to trade.
        </p>
        <div className="mt-2.5 flex gap-2">
          <button
            type="button"
            onClick={() => setAskedFor(side)}
            className="h-8 rounded-lg border border-[#232723] bg-[#161916] px-3 text-[12px] font-bold text-[#c9d1c9] transition hover:border-white/20 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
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
