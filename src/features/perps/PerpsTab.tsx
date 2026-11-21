"use client";
// Sigma Perps — the body of the Sigma Terminal's Perps tab: live Hyperliquid
// TESTNET markets, candles, order book, funding and open interest, with the
// Max AI core (overlay, signals rail, pre-trade check) running on the real
// candles. Nothing here touches a wallet or signs; the ticket's Confirm is
// the only path to the testnet order route.
import { VariantSwitcher } from "@/features/max-ai/core/variants/VariantSwitcher";
import { useCallback, useEffect, useMemo, useState } from "react";
import { cn, formatCompactUsd, formatPct } from "@/features/max-ai/host";
import { CARD, MICRO } from "@/features/max-ai/tokens";
import { fmtPrice } from "@/features/max-ai/format";
import type { Detection, MaxAiStatus } from "@/features/max-ai/types";
import { MaxAiProvider, useMaxAi } from "@/features/max-ai/core/MaxAiProvider";
import { detectPatterns } from "@/features/max-ai/core/patterns";
import { useMacro } from "@/features/max-ai/macro/useMacro";
import { INTERVAL_MS } from "./hl/client";
import { Disclaimer, MaxAiMark, MaxAiToggle } from "@/features/max-ai/core/MaxAiToggle";
import { SignalsRail } from "@/features/max-ai/core/SignalsRail";
import { ChartStage } from "@/features/max-ai/standalone/ChartStage";
import { INDICATORS, type IndicatorKey } from "@/features/max-ai/standalone/MaxChart";
import { AutomationPanel } from "@/features/automation/AutomationPanel";
import { PERPS_MAINNET_REFUSED } from "./config";
import { INTERVALS, type Interval } from "./hl/client";
import { useBook, useCandles, usePerpMarkets } from "./hooks";
import { MarketList } from "./MarketList";
import { OrderBook } from "./OrderBook";
import { EMPTY_TICKET, PerpsTicket, type TicketFields } from "./PerpsTicket";
import { TestnetOrders } from "./TestnetOrders";
import { useTestnet } from "./useTestnet";

const COIN_KEY = "sigma:perps:coin";
/** The detector needs this many closed candles before it can run. */
const PATTERN_MIN_BARS = 60;

export function PerpsTab() {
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
  const closedKey = `${coin}:${interval}:${closedCount}:${bars[closedCount - 1]?.time ?? 0}`;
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
    <MaxAiProvider detections={detections} status={status} onRetry={retry}>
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
                <dt className={cn(MICRO, "text-[9px]")}>{k}</dt>
                <dd className="text-[12px] font-bold tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
          <div className="ml-auto flex items-center gap-3">
            <span
              title={
                PERPS_MAINNET_REFUSED
                  ? "Mainnet was requested and refused. This build only talks to Hyperliquid testnet."
                  : "Hyperliquid testnet. Prices here are not real market prices."
              }
              className="rounded border border-[#eab308]/40 bg-[#eab308]/10 px-1.5 py-px text-[9px] font-extrabold uppercase tracking-wide text-[#eab308]"
            >
              {testnet.state.enabled ? "Testnet · execution on" : "Testnet · read only"}
            </span>
            <div className="flex items-center gap-2 rounded-xl border border-[#232723] bg-[#151815] py-1 pl-2.5 pr-1.5">
              <MaxAiMark className="text-[11px]" />
              <MaxAiToggle size="sm" />
            </div>
          </div>
        </div>

        {/* ── Three columns ────────────────────────────────────────── */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[230px_minmax(0,1fr)_340px]">
          <section className={cn(CARD, "hidden min-h-0 p-2.5 lg:flex lg:flex-col")}>
            {marketsState === "error" ? (
              <div className="p-2">
                <p className="text-[12px] font-semibold">Couldn&apos;t reach Hyperliquid testnet.</p>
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

          <div className="min-h-0 space-y-3 overflow-y-auto">
            <section className={cn(CARD, "p-3")}>
              <OrderBook book={book} coin={coin ?? ""} />
            </section>
            <SignalsSection patternsChecked={patternsChecked} />
            {market && (
              <section className={cn(CARD, "p-3")}>
                <PerpsTicket
                  key={market.coin}
                  market={market}
                  bars={bars}
                  detections={detections}
                  patternsChecked={patternsChecked}
                  macro={macro}
                  book={book}
                  ticket={ticket}
                  onTicket={setTicket}
                  testnet={testnet}
                />
              </section>
            )}
            {testnet.state.flagged && (
              <section className={cn(CARD, "p-3")}>
                <TestnetOrders testnet={testnet} />
              </section>
            )}
            {market && (
              <section className={cn(CARD, "p-3")}>
                <AutomationPanel
                  assetClass="perps"
                  symbol={market.coin}
                  price={market.markPx}
                  prices={prices}
                  detections={detections}
                />
              </section>
            )}
          </div>
        </div>
      </div>
    </MaxAiProvider>
  );
}

// NO "Prefill ticket" ON LIVE MARKETS. Prefill writes a side, a price and a
// target into the user's ticket from a detected pattern, which is a proposed
// trade — the opposite of "Detection, not advice." It stays on the mock
// gallery; whether it may exist on live data is the founder's call.
function SignalsSection({ patternsChecked }: { patternsChecked: boolean }) {
  const { enabled, detections } = useMaxAi();
  if (!enabled) return null;
  if (detections.length === 0)
    return (
      <section className={cn(CARD, "p-3")}>
        <div className="flex items-center justify-between gap-2">
          <span className={MICRO}>Signals</span>
          <Disclaimer />
        </div>
        <p className="mt-2 text-[12px] font-semibold text-white">
          {patternsChecked ? "No pattern on this chart right now." : "Not enough closed candles to check for patterns."}
        </p>
        <p className="mt-0.5 text-[11.5px] text-[#8b938b]">
          The detector looks for head and shoulders, double tops and bottoms, and cup and handle
          on closed candles. It reports one only when every rule is met.
        </p>
      </section>
    );
  return (
    <section className={cn(CARD, "p-3")}>
      <SignalsRail />
    </section>
  );
}
