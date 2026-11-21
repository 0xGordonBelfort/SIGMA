"use client";
// Max AI — the standalone chart view (the hero size of the core). Benchmarked
// on Sigma's expanded trading view (tradeViewV2/TradeViewV2.tsx): the same
// page tone, the same 1fr / 400px grid, the same card, chart options,
// and timeframe buttons. Signals only — the order ticket and the pre-trade
// check live on Sigma's Perps tab (src/features/perps).
import { useCallback, useMemo, useState } from "react";
import { AutomationPanel } from "@/features/automation/AutomationPanel";
import { SIGMA_PERPS } from "@/features/perps/config";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight, ScanLine } from "lucide-react";
import { cn, formatCompactUsd, formatPct } from "../host";
import { COPY, MARKET_LABEL } from "../copy";
import { CARD, MICRO, PILL_OFF, PILL_ON, PILL_TRACK } from "../tokens";
import { fmtPrice } from "../format";
import type { Market, MarketKind, MaxAiStatus } from "../types";
import { MaxAiProvider, useMaxAi } from "../core/MaxAiProvider";
import { Disclaimer, MaxAiMark, MaxAiToggle, MockTag } from "../core/MaxAiToggle";
import { SignalsRail } from "../core/SignalsRail";
import { detect } from "../core/detect";
import { MOCK_EXCHANGE, findMarket, marketsOf } from "../mock/markets";
import { TIMEFRAMES, mockBars, type Timeframe } from "../mock/series";
import { ChartStage } from "./ChartStage";
import { MarketPulse } from "./MarketPulse";
import { INDICATORS, type IndicatorKey } from "./MaxChart";

const KINDS: MarketKind[] = ["perps", "memes", "stocks", "nfts"];

export type ForcedState = "loading" | "empty" | "no-signals" | "error";

export function MaxAiChartView({
  forceState,
  defaultEnabled = true,
  persist = true,
  backHref,
}: {
  /** Design-review only: pin the view in one of its states. */
  forceState?: ForcedState;
  defaultEnabled?: boolean;
  persist?: boolean;
  /** Set when opened from Sigma — shows the way back. */
  backHref?: string;
}) {
  const [kind, setKind] = useState<MarketKind>("perps");
  const [symbol, setSymbol] = useState("BTC-PERP");
  const [tf, setTf] = useState<Timeframe>("1H");
  const [indicators, setIndicators] = useState<IndicatorKey[]>([]);
  const [forced, setForced] = useState(forceState);

  const market = findMarket(symbol);
  const bars = useMemo(
    () => (forced === "empty" ? [] : mockBars(symbol, tf, market.price)),
    [forced, symbol, tf, market.price]
  );
  const detections = useMemo(
    () => (forced === "no-signals" ? [] : detect(bars)),
    [forced, bars]
  );
  const status: MaxAiStatus =
    forced === "loading" ? "loading" : forced === "error" ? "error" : bars.length ? "ready" : "empty";
  const chartState =
    forced === "loading" ? "loading" : forced === "error" ? "error" : bars.length ? "ready" : "empty";

  const pick = useCallback((m: Market) => {
    setKind(m.kind);
    setSymbol(m.symbol);
  }, []);
  const retry = useCallback(() => setForced(undefined), []);

  const lastBar = bars[bars.length - 1];

  return (
    <MaxAiProvider
      detections={detections}
      status={status}
      defaultEnabled={defaultEnabled}
      persist={persist}
      onRetry={retry}
    >
      <div className="min-h-screen bg-[#0e100e] font-sans text-white antialiased">
        {/* ── Header ─────────────────────────────────────────────────── */}
        <header className="sticky top-0 z-40 border-b border-[#232723] bg-[#0e100e]/95 backdrop-blur">
          <div className="mx-auto flex h-[60px] w-full max-w-[1720px] items-center gap-4 px-4 lg:px-6">
            {backHref && (
              <Link
                href={backHref}
                aria-label="Back to Sigma"
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#161916] text-[#c9d1c9] transition hover:bg-[#1e221e]"
              >
                <ArrowLeft size={16} />
              </Link>
            )}
            <MaxAiMark className="text-[17px]" />
            <nav className={cn(PILL_TRACK, "ml-2")} aria-label="Market type">
              {KINDS.map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => pick(marketsOf(k)[0])}
                  className={cn(
                    "h-7 rounded-lg px-3 text-[12px] font-bold transition-colors duration-150",
                    kind === k ? PILL_ON : PILL_OFF
                  )}
                >
                  {MARKET_LABEL[k]}
                </button>
              ))}
            </nav>
            <div className="ml-auto flex items-center gap-4">
              <Disclaimer className="hidden sm:block" />
              <div className="flex items-center gap-2.5 rounded-xl border border-[#232723] bg-[#151815] py-1.5 pl-3 pr-2">
                <span className="hidden text-[12px] font-bold text-[#c9d1c9] sm:inline">
                  Detections
                </span>
                <MaxAiToggle />
              </div>
            </div>
          </div>
        </header>

        <div className="mx-auto w-full max-w-[1720px] px-4 py-5 lg:px-6">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
            {/* ── Left: chart + pulse ─────────────────────────────────── */}
            <div className="min-w-0 space-y-5">
              <section className={cn(CARD, "space-y-3 p-4")}>
                <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h1 className="text-[15px] font-bold text-white">{market.symbol}</h1>
                      <span className="text-[12px] text-[#8b938b]">{market.name}</span>
                    </div>
                    <div className="mt-1.5 flex items-baseline gap-2.5">
                      <span className="text-[34px] font-bold leading-none tracking-tight tabular-nums">
                        {fmtPrice(market.price)}
                      </span>
                      <span
                        className={cn(
                          "text-[13px] font-bold tabular-nums",
                          market.change24h > 0
                            ? "text-[#4ade80]"
                            : market.change24h < 0
                              ? "text-[#f87171]"
                              : "text-[#8b938b]"
                        )}
                      >
                        {formatPct(market.change24h)}
                      </span>
                      <span className="text-[11px] text-[#8b938b]">24h</span>
                    </div>
                  </div>
                  <dl className="flex flex-wrap gap-x-6 gap-y-2">
                    {(
                      [
                        ["24h volume", formatCompactUsd(market.volume24h)],
                        market.openInterest != null && [
                          "Open interest",
                          formatCompactUsd(market.openInterest),
                        ],
                        market.fundingPct != null && [
                          "Funding",
                          `${market.fundingPct >= 0 ? "+" : ""}${market.fundingPct.toFixed(3)}%`,
                        ],
                      ].filter(Boolean) as [string, string][]
                    ).map(([k, v]) => (
                      <div key={k}>
                        <dt className={MICRO}>{k}</dt>
                        <dd className="mt-0.5 text-[13px] font-bold tabular-nums text-white">{v}</dd>
                      </div>
                    ))}
                  </dl>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {marketsOf(kind).map((m) => (
                    <button
                      key={m.symbol}
                      type="button"
                      onClick={() => pick(m)}
                      className={cn(
                        "h-7 rounded-lg px-2.5 text-[11.5px] font-bold transition-colors duration-150",
                        m.symbol === symbol
                          ? "bg-[#1e221e] text-white"
                          : "text-[#8b938b] hover:bg-[#1e221e] hover:text-white"
                      )}
                    >
                      {m.symbol}
                    </button>
                  ))}
                </div>

                <div className="relative h-[clamp(430px,calc(100vh-420px),700px)] select-none">
                  {chartState === "ready" && lastBar && (
                    <div className="pointer-events-none absolute left-1 top-1 z-10 text-[12px]">
                      <div className="flex flex-wrap items-center gap-x-2 text-[#c9d1c9]">
                        <span>
                          {market.symbol} · {tf} · {MOCK_EXCHANGE}
                        </span>
                        <span className="text-[#8b938b]">
                          O<span className="text-[#4ade80]">{fmtPrice(lastBar.open).slice(1)}</span> H
                          <span className="text-[#4ade80]">{fmtPrice(lastBar.high).slice(1)}</span> L
                          <span className="text-[#4ade80]">{fmtPrice(lastBar.low).slice(1)}</span> C
                          <span className="text-[#4ade80]">{fmtPrice(lastBar.close).slice(1)}</span>
                        </span>
                      </div>
                    </div>
                  )}
                  <ChartStage
                    bars={bars}
                    state={chartState}
                    indicators={indicators}
                    onRetry={retry}
                  />
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[12px]">
                  <div className="flex items-center gap-0.5">
                    {TIMEFRAMES.map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setTf(t)}
                        className={cn(
                          "rounded px-2 py-0.5 font-semibold transition",
                          tf === t ? "bg-[#242824] text-white" : "text-[#8b938b] hover:text-white"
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
                  <div className="ml-auto flex items-center gap-3">
                    <Disclaimer />
                    <MockTag />
                  </div>
                </div>
              </section>

              <section className={cn(CARD, "p-4")}>
                <MarketPulse onPick={pick} />
              </section>
            </div>

            {/* ── Right: signals + bot ────────────────────────────────── */}
            <div className="space-y-3.5">
              <SignalsCard />
              {/* Trading lives on Sigma's Perps tab; this view stays signals. */}
              {SIGMA_PERPS && (
                <Link
                  href="/launchpad?tab=perps"
                  className={cn(
                    CARD,
                    "flex items-center gap-3 p-4 transition-colors duration-150 hover:bg-[#1e221e]"
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold text-white">Perps on Sigma</p>
                    <p className="text-[11.5px] text-[#8b938b]">
                      Live markets, the order ticket and the pre-trade check.
                    </p>
                  </div>
                  <ArrowUpRight size={16} className="shrink-0 text-[#c9d1c9]" />
                </Link>
              )}
              <section className={cn(CARD, "p-4")}>
                <AutomationPanel
                  assetClass={kind}
                  symbol={market.symbol}
                  price={market.price}
                  detections={detections}
                />
              </section>
            </div>
          </div>
        </div>
      </div>
    </MaxAiProvider>
  );
}

/** The signals rail card, or the one-line off state when Max AI is toggled off. */
function SignalsCard() {
  const { enabled, setEnabled } = useMaxAi();
  if (!enabled)
    return (
      <section className={cn(CARD, "flex items-center gap-3 p-4")}>
        <ScanLine size={16} className="shrink-0 text-[#646c64]" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold text-white">{COPY.off}</p>
          <p className="text-[11.5px] text-[#8b938b]">{COPY.offHint}</p>
        </div>
        <button
          type="button"
          onClick={() => setEnabled(true)}
          className="h-8 shrink-0 rounded-lg border border-[#232723] bg-[#161916] px-3 text-[12px] font-bold text-[#c9d1c9] transition hover:border-white/20 hover:text-white"
        >
          Turn on
        </button>
      </section>
    );
  return (
    <section className={cn(CARD, "p-4")}>
      <SignalsRail />
    </section>
  );
}
