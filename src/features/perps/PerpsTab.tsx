"use client";
// Sigma Perps — the body of the Sigma Terminal's Perps tab. READ-ONLY in this
// pass: live Hyperliquid TESTNET markets, candles, order book, funding and
// open interest, with the Max AI core (overlay, signals rail, pre-trade check)
// running on the real candles. No wallet is touched and nothing is signed.
import { VariantSwitcher } from "@/features/max-ai/core/variants/VariantSwitcher";
import { useCallback, useEffect, useMemo, useState } from "react";
import { cn, formatCompactUsd, formatPct } from "@/features/max-ai/host";
import { CARD, MICRO } from "@/features/max-ai/tokens";
import { fmtPrice } from "@/features/max-ai/format";
import type { Detection, MaxAiStatus } from "@/features/max-ai/types";
import { MaxAiProvider, useMaxAi } from "@/features/max-ai/core/MaxAiProvider";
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
const LIVE_DETECTIONS: Detection[] = [];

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

  // NO DETECTIONS ON LIVE CANDLES (founder 2026-11-18). The only matcher in
  // the repo is the placeholder in max-ai/core/detect.ts, which places its
  // templates on the best-scoring window whether or not the pattern is there
  // — it drew a bull flag inside a downtrend. Until the real Max AI matcher
  // lands, live markets carry none: no overlay, no rail rows, no pattern
  // triggers. LIVE_DETECTIONS is the single switch to flip when it does.
  const detections = LIVE_DETECTIONS;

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

  const prefill = useCallback((d: Detection) => {
    const entry = d.zones.find((z) => z.role === "entry");
    const exit = d.zones.find((z) => z.role === "exit");
    if (!entry) return;
    const mid = (z: { low: number; high: number }) => String(+((z.low + z.high) / 2).toPrecision(5));
    setTicket((t) => ({
      ...t,
      side: d.bias === "bullish" ? "buy" : "sell",
      type: "limit",
      price: mid(entry),
      target: exit ? mid(exit) : t.target,
    }));
  }, []);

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
            <SignalsSection onPrefill={prefill} />
            {market && (
              <section className={cn(CARD, "p-3")}>
                <PerpsTicket
                  key={market.coin}
                  market={market}
                  bars={bars}
                  detections={detections}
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

function SignalsSection({ onPrefill }: { onPrefill: (d: Detection) => void }) {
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
          Detections are off on live markets.
        </p>
        <p className="mt-0.5 text-[11.5px] text-[#8b938b]">
          They switch on here when the Max AI pattern matcher is ready. Demo detections stay on
          the mock charts only.
        </p>
      </section>
    );
  return (
    <section className={cn(CARD, "p-3")}>
      <SignalsRail onPrefill={onPrefill} />
    </section>
  );
}
