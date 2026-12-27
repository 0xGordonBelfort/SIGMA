"use client";

// SwapChartPanel — the SOL/USDC chart that sits to the right of the Swap box.
//
// Round 27: the chart body is now the TradeView V2 stack — the exact
// `Tv2Chart` (lightweight-charts candles + volume, V2 colors/grid) plus the
// V2 header value treatment (the MarketCapBlock recipe: muted label row,
// 34px bold value, colored change + muted range suffix) and the V2 OHLC
// readout overlay. Data stays the EXISTING simulated feed: the same
// deterministic `generateCandles(pair.seed, …)` walk the old
// LaunchCandleChart rendered, rescaled so the last close sits on the pair's
// anchor price (live SOL/USD via useSolUsd for SOL pairs). `useTv2Series`
// itself is NOT called here on purpose — it fetches the indexer's
// /api/launchpad/[mint]/chart, and these swap pairs have no TokenTrade rows,
// so the hook would only ever render its honest error state; the series is
// built through the same `tv2SeriesFrom` math the hook feeds Tv2Chart with.
//
// Tv2Chart reads token context for its axis supply (marketCapUsd/priceUsd),
// so the panel provides a minimal synthetic Tv2TokenData whose price and
// market cap are BOTH the anchor price → supply = 1 → the axis prints the
// raw pair price in USD (priceMode pinned on).
//
// THE SERIES IS DEMO CONTENT: a seeded walk with no pair feed behind it. It
// renders only with the viewer's demo switch on (useDemoMode); otherwise the
// panel says the pair chart isn't live — never synthetic candles.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  ArrowLeftRight,
  Camera,
  ChevronDown,
  Maximize2,
  Minimize2,
  Settings2,
  TrendingUp,
} from "lucide-react";
import { generateCandles } from "@/lib/charts/generateCandles";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import {
  tv2SeriesFrom,
  type Candle,
  type Series,
} from "./tradeViewV2/tv2ChartMath";
import {
  INDICATORS,
  tv2FmtPrice,
  type ChartType,
  type ChartUi,
  type IndicatorKey,
} from "./tradeViewV2/TradeViewV2";
import {
  Tv2TokenProvider,
  tv2Pct,
  type Tv2TokenData,
} from "./tradeViewV2/tokenContext";
import { cn } from "@/lib/utils";
import { PhoneWords } from "@/components/ui/PhoneWords";

// The V2 chart engine (lightweight-charts) — dynamic ssr:false with the same
// pulsing-orbs loading state the V2 view uses.
const Tv2SwapChart = dynamic(() => import("./tradeViewV2/Tv2Chart"), {
  ssr: false,
  loading: () => (
    <div className="absolute inset-0 flex items-center justify-center gap-1.5">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="h-2 w-2 animate-pulse rounded-full bg-[#4ade80]/70"
          style={{ animationDelay: `${i * 120}ms` }}
        />
      ))}
    </div>
  ),
});

// Tradeable pairs for the picker. The seed just drives the deterministic
// candle walk + the displayed pair label.
const PAIRS: { label: string; base: string; quote: string; seed: string }[] = [
  { label: "SOL / USDC", base: "SOL", quote: "USDC", seed: "So11111111111111111111111111111111111111112" },
  { label: "SOL / USDT", base: "SOL", quote: "USDT", seed: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB" },
  { label: "BTC / USDC", base: "BTC", quote: "USDC", seed: "9n4nbM75f5Ui33ZbPYXn59EwSgE8CGsHtAeTH5YFeJ9" },
  { label: "ETH / USDC", base: "ETH", quote: "USDC", seed: "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxsZ" },
];

// Simulated anchor price per base asset — the walk's last close is pinned
// here so the axis/header read like the real pair. SOL rides the app's live
// SOL/USD feed when it resolves; the rest are static sim anchors (the whole
// panel is the demo seam — no external price feeds exist in-tree for them).
const STATIC_ANCHORS: Record<string, number> = {
  SOL: 171.4,
  BTC: 117450,
  ETH: 4385,
};

type SwapRange = "15m" | "1h" | "4h" | "24h" | "7d";

const TIMEFRAMES: { id: SwapRange; label: string }[] = [
  { id: "15m", label: "15m" },
  { id: "1h", label: "1H" },
  { id: "4h", label: "4H" },
  { id: "24h", label: "1D" },
  { id: "7d", label: "1W" },
];

// Candle count per window — the same densities TradingViewCandles used for
// these ranges, so the sim walk keeps its familiar texture.
const RANGE_CANDLES: Record<SwapRange, number> = {
  "15m": 64,
  "1h": 48,
  "4h": 42,
  "24h": 30,
  "7d": 28,
};

/** The existing sim feed → a V2 Series: deterministic generateCandles walk
 *  (seeded by the pair), volume DERIVED from candle geometry (no extra RNG),
 *  rescaled so the final close lands on the pair's anchor price, then wrapped
 *  by the same tv2SeriesFrom envelope useTv2Series feeds Tv2Chart with. */
function buildSwapSeries(seed: string, range: SwapRange, anchor: number): Series {
  const ohlc = generateCandles(`${seed}-${range}`, RANGE_CANDLES[range], true);
  const lastClose = ohlc[ohlc.length - 1]!.close;
  const k = lastClose > 0 ? anchor / lastClose : 1;
  const raw = ohlc.map((c) => {
    const body = Math.abs(c.close - c.open);
    const wick = Math.max(0, c.high - c.low - body);
    return body * 1.6 + wick * 0.6;
  });
  const maxVol = raw.reduce((m, v) => Math.max(m, v), 1e-9);
  const candles: Candle[] = ohlc.map((c, i) => ({
    open: c.open * k,
    close: c.close * k,
    high: c.high * k,
    low: c.low * k,
    up: c.close >= c.open,
    vol: raw[i]! / maxVol,
  }));
  return tv2SeriesFrom(candles, []);
}

/** Small dropdown shell — toggled by a trigger, closes on outside-click/Esc. */
function useDropdown() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return { open, setOpen, ref };
}

const ICON_BTN =
  "inline-flex h-8 w-8 items-center justify-center rounded-lg border border-ink-700 bg-ink-900/60 text-ink-300 transition-colors hover:border-green-400/45 hover:text-white";

type PairInfo = { base: string; quote: string; seed: string };

type SwapChartPanelProps = {
  height?: number;
  /** Externally-selected pair (e.g. from a pool's Swap button). Overrides the
   *  internal dropdown selection and re-syncs whenever it changes. */
  pair?: PairInfo;
};

export function SwapChartPanel(props: SwapChartPanelProps) {
  // The seeded pair chart is demo content — the viewer's demo switch only.
  const demo = useDemoMode();
  if (!demo) return <SwapChartUnavailable height={props.height ?? 440} />;
  return <SwapChartDemo {...props} />;
}

/** Honest state for the Swap tab's chart: no pair price feed exists, so no
 *  candles are drawn. Same card chrome as the chart it stands in for. */
function SwapChartUnavailable({ height }: { height: number }) {
  return (
    <div
      className="flex flex-col rounded-2xl border border-white/[0.06] bg-ink-800 p-3 shadow-[0_16px_40px_-22px_rgba(0,0,0,0.8)]"
      data-testid="swap-chart-unavailable"
    >
      <div
        className="flex items-center justify-center px-6 text-center"
        style={{ height }}
      >
        <div className="max-w-[18rem]">
          <div className="text-[13px] font-bold text-ink-300">
            <PhoneWords desk="Pair chart isn't live yet" phone="No chart for this pair" />
          </div>
          <div className="mt-1 text-[11.5px] text-ink-500 max-lg:hidden">
            No pair price feed is wired, so there are no trades to chart.
          </div>
        </div>
      </div>
    </div>
  );
}

function SwapChartDemo({ height = 440, pair: pairProp }: SwapChartPanelProps) {
  const [activePair, setActivePair] = useState<PairInfo>(pairProp ?? PAIRS[0]);
  const [range, setRange] = useState<SwapRange>("15m");
  const [fullscreen, setFullscreen] = useState(false);

  // V2 chart UI state (ChartUi) — candles/line, grid, volume, crosshair and
  // the V2 indicator set. Bubbles stay off (no callouts exist for a pair) and
  // the axis is pinned to Price mode (supply = 1 in the synthetic context).
  const [chartType, setChartType] = useState<ChartType>("candles");
  const [showGrid, setShowGrid] = useState(true);
  const [showVolume, setShowVolume] = useState(true);
  const [crosshair, setCrosshair] = useState(true);
  const [indicators, setIndicators] = useState<IndicatorKey[]>([]);
  const toggleIndicator = useCallback(
    (k: IndicatorKey) =>
      setIndicators((prev) =>
        prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]
      ),
    []
  );

  // Re-point the chart when the caller selects a new pair (e.g. clicking Swap
  // on a different pool).
  useEffect(() => {
    if (pairProp) setActivePair(pairProp);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pairProp?.base, pairProp?.quote, pairProp?.seed]);

  const pair = activePair;
  const pairMenu = useDropdown();
  const indMenu = useDropdown();
  const gearMenu = useDropdown();
  const cardRef = useRef<HTMLDivElement>(null);

  const rangeLabel =
    TIMEFRAMES.find((t) => t.id === range)?.label ?? range;

  // ── Simulated series (the existing feed, V2-wrapped) ──
  const { price: solUsd } = useSolUsd();
  const anchor =
    pair.base === "SOL"
      ? (solUsd ?? STATIC_ANCHORS.SOL)
      : (STATIC_ANCHORS[pair.base] ?? 100);
  const series = useMemo(
    () => buildSwapSeries(pair.seed, range, anchor),
    [pair.seed, range, anchor]
  );
  const windowChangePct =
    series.candles[0]!.open > 0
      ? ((series.close - series.candles[0]!.open) / series.candles[0]!.open) * 100
      : 0;

  const ui: ChartUi = {
    chartType,
    setChartType,
    showGrid,
    setShowGrid,
    showVolume,
    setShowVolume,
    crosshair,
    setCrosshair,
    indicators,
    toggleIndicator,
    showBubbles: false,
    setShowBubbles: () => {},
    priceMode: true,
    setPriceMode: () => {},
    scaleMode: "auto",
    setScaleMode: () => {},
    rangeLabel,
  };

  // Minimal synthetic token context for Tv2Chart: priceUsd === marketCapUsd
  // → supply = 1 → the V2 axis prints the pair's raw USD price.
  const tokenData: Tv2TokenData = useMemo(
    () => ({
      launch: {
        mint: pair.seed,
        ticker: pair.base,
        name: `${pair.base} / ${pair.quote}`,
        emoji: "◎",
        imageUrl: null,
        bannerUrl: null,
        tagline: "",
        creator: pair.seed,
        kind: "fair",
        phase: "graduated",
        priceUsd: anchor,
        change24h: windowChangePct,
        marketCapUsd: anchor,
        volumeUsd24h: 0,
        athUsd: null,
        diamondReward: null,
        heartCount: null,
        holders: 0,
        raisedSol: null,
        graduationSol: 85, // Solana GRADUATION_SOL_THRESHOLD; 116 was never either chain's figure
        chartSeries: [],
        launchedAt: new Date(0).toISOString(),
        degen: false,
        degenUntil: null,
        presaleEndsAt: null,
        chain: "solana",
        // A synthetic pair context has no launch row behind it — all false /
        // absent reads as a legacy PLAIN row, no contract glyph (T4); nothing
        // is invented.
        features: { gold: false, bigRed: false, goldenHour: false, tokenizedAgent: false, marketing: false },
        quoteAssetKey: null,
        bigRedBuybackBps: null,
        goldHourUtc: null,
      },
      creator: {
        wallet: pair.seed,
        handle: null,
        displayName: null,
        avatarUrl: null,
        bannerUrl: null,
        followers: 0,
        following: 0,
      },
      description: null,
      communityMembers: null,
      // Synthetic pair context — no curve, no raise, not a Sigma launch.
      raisedRaw: null,
      isSigma: false,
    }),
    [pair, anchor, windowChangePct]
  );

  const activeIndicators = indicators.length;

  // ── Fullscreen ──
  useEffect(() => {
    const onChange = () =>
      setFullscreen(document.fullscreenElement === cardRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else cardRef.current?.requestFullscreen?.();
  }, []);

  // ── Screenshot — grab the largest canvas in the chart area + download. ──
  const screenshot = useCallback(() => {
    const root = cardRef.current;
    if (!root) return;
    const canvases = Array.from(root.querySelectorAll("canvas"));
    if (canvases.length === 0) return;
    const best = canvases.reduce((a, b) =>
      a.width * a.height >= b.width * b.height ? a : b
    );
    try {
      const url = best.toDataURL("image/png");
      const a = document.createElement("a");
      a.href = url;
      a.download = `${pair.base}-${pair.quote}-chart.png`;
      a.click();
    } catch {
      /* canvas export can fail in rare sandboxed contexts — no-op */
    }
  }, [pair]);

  const fmtOhlc = (v: number) => tv2FmtPrice(v);

  return (
    <div
      ref={cardRef}
      className={cn(
        "flex flex-col rounded-2xl border border-white/[0.06] bg-ink-800 p-3 shadow-[0_16px_40px_-22px_rgba(0,0,0,0.8)]",
        fullscreen && "h-screen w-screen justify-center rounded-none p-6"
      )}
    >
      {/* ── Header row 1: pair picker + live chip ── */}
      <div className="mb-2 flex items-center justify-between px-0.5">
        <div ref={pairMenu.ref} className="relative">
          <button
            type="button"
            onClick={() => pairMenu.setOpen((o) => !o)}
            aria-haspopup="listbox"
            aria-expanded={pairMenu.open}
            className="inline-flex items-center gap-1.5 rounded-lg px-1.5 py-1 text-[15px] font-extrabold tracking-tight text-white transition-colors hover:bg-white/[0.06]"
          >
            <span>
              {pair.base} <span className="text-ink-500">/</span> {pair.quote}
            </span>
            <ChevronDown
              size={15}
              className={cn(
                "text-ink-400 transition-transform",
                pairMenu.open && "rotate-180"
              )}
            />
          </button>
          {pairMenu.open && (
            <div
              role="listbox"
              className="absolute left-0 top-full z-30 mt-1 w-44 overflow-hidden rounded-xl border border-ink-700 bg-ink-800 p-1 shadow-[0_20px_50px_-16px_rgba(0,0,0,0.85)]"
            >
              {PAIRS.map((p) => {
                const selected =
                  p.base === pair.base && p.quote === pair.quote;
                return (
                  <button
                    key={p.label}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => {
                      setActivePair(p);
                      pairMenu.setOpen(false);
                    }}
                    className={cn(
                      "flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] font-semibold transition-colors",
                      selected
                        ? "bg-green-500/15 text-green-200"
                        : "text-ink-200 hover:bg-white/[0.06] hover:text-white"
                    )}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-md bg-green-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-green-300">
          <span className="h-1.5 w-1.5 rounded-full bg-green-400 shadow-[0_0_6px_rgba(74,222,128,0.9)]" />
          Live
        </span>
      </div>

      {/* ── V2 value block — the MarketCapBlock treatment from the expanded
          trade view (muted label + ⇄ glyph, 34px bold value, colored change
          with a muted range suffix), fed by the simulated pair series. ── */}
      <div className="mb-2 px-0.5" data-testid="swap-v2-price-block">
        <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#8b938b]">
          {pair.base} / {pair.quote} price <ArrowLeftRight size={12} />
        </div>
        <div className="mt-0.5 flex items-baseline gap-2.5">
          <span className="text-[34px] font-bold leading-none tracking-tight text-white">
            ${tv2FmtPrice(series.close)}
          </span>
          <span
            className={cn(
              "text-[14px] font-semibold",
              windowChangePct >= 0 ? "text-[#4ade80]" : "text-[#f87171]"
            )}
          >
            {tv2Pct(windowChangePct)}{" "}
            <span className="text-[#8b938b]">{rangeLabel}</span>
          </span>
        </div>
      </div>

      {/* ── Header row 2: timeframe (left) + tools (right) ── */}
      <div className="mb-2 flex items-center gap-2 px-0.5">
        {/* Timeframe buttons */}
        <div className="inline-flex items-center gap-0.5 rounded-lg border border-ink-700 bg-ink-900/60 p-0.5">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf.id}
              type="button"
              onClick={() => setRange(tf.id)}
              className={cn(
                "rounded-md px-2 py-1 text-[11px] font-bold transition-colors",
                range === tf.id
                  ? "bg-green-500/20 text-green-200"
                  : "text-ink-400 hover:text-white"
              )}
            >
              {tf.label}
            </button>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-1.5">
          {/* Indicators — the V2 indicator set (EMA/SMA/RSI) */}
          <div ref={indMenu.ref} className="relative">
            <button
              type="button"
              onClick={() => indMenu.setOpen((o) => !o)}
              aria-haspopup="menu"
              aria-expanded={indMenu.open}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-bold transition-colors",
                activeIndicators > 0 || indMenu.open
                  ? "border-green-400/45 bg-green-500/10 text-green-200"
                  : "border-ink-700 bg-ink-900/60 text-ink-300 hover:border-green-400/45 hover:text-white"
              )}
            >
              <TrendingUp size={14} />
              Indicators
              {activeIndicators > 0 && (
                <span className="rounded bg-green-500/25 px-1 text-[10px] text-green-200">
                  {activeIndicators}
                </span>
              )}
            </button>
            {indMenu.open && (
              <div
                role="menu"
                className="absolute right-0 top-full z-30 mt-1 w-48 rounded-xl border border-ink-700 bg-ink-800 p-1.5 shadow-[0_20px_50px_-16px_rgba(0,0,0,0.85)]"
              >
                <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-ink-500">
                  Indicators
                </div>
                {INDICATORS.map((o) => {
                  const on = indicators.includes(o.key);
                  return (
                    <button
                      key={o.key}
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={on}
                      onClick={() => toggleIndicator(o.key)}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-[12px] font-semibold text-ink-200 transition-colors hover:bg-white/[0.06] hover:text-white"
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ background: o.color }}
                      />
                      <span className="flex-1 text-left">{o.label}</span>
                      <span
                        className={cn(
                          "h-3.5 w-3.5 rounded border",
                          on
                            ? "border-green-400 bg-green-500/30"
                            : "border-ink-600"
                        )}
                      />
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Settings / gear — chart type + grid/volume toggles */}
          <div ref={gearMenu.ref} className="relative">
            <button
              type="button"
              onClick={() => gearMenu.setOpen((o) => !o)}
              aria-haspopup="menu"
              aria-expanded={gearMenu.open}
              aria-label="Chart settings"
              title="Chart settings"
              className={cn(ICON_BTN, gearMenu.open && "border-green-400/45 text-white")}
            >
              <Settings2 size={15} />
            </button>
            {gearMenu.open && (
              <div
                role="menu"
                className="absolute right-0 top-full z-30 mt-1 w-44 rounded-xl border border-ink-700 bg-ink-800 p-1.5 shadow-[0_20px_50px_-16px_rgba(0,0,0,0.85)]"
              >
                <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-ink-500">
                  Chart type
                </div>
                {(["candles", "line"] as ChartType[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    role="menuitemradio"
                    aria-checked={chartType === t}
                    onClick={() => {
                      setChartType(t);
                      gearMenu.setOpen(false);
                    }}
                    className={cn(
                      "flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[12px] font-semibold capitalize transition-colors",
                      chartType === t
                        ? "bg-green-500/15 text-green-200"
                        : "text-ink-200 hover:bg-white/[0.06] hover:text-white"
                    )}
                  >
                    {t}
                  </button>
                ))}
                <div className="mt-1 border-t border-ink-700 px-2 pb-0.5 pt-1.5 text-[10px] font-bold uppercase tracking-wide text-ink-500">
                  Display
                </div>
                {(
                  [
                    { label: "Grid", on: showGrid, set: setShowGrid },
                    { label: "Volume", on: showVolume, set: setShowVolume },
                    { label: "Crosshair", on: crosshair, set: setCrosshair },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={opt.on}
                    onClick={() => opt.set(!opt.on)}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[12px] font-semibold text-ink-200 transition-colors hover:bg-white/[0.06] hover:text-white"
                  >
                    {opt.label}
                    <span
                      className={cn(
                        "h-3.5 w-3.5 rounded border",
                        opt.on
                          ? "border-green-400 bg-green-500/30"
                          : "border-ink-600"
                      )}
                    />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Screenshot */}
          <button
            type="button"
            onClick={screenshot}
            aria-label="Screenshot chart"
            title="Screenshot chart"
            className={ICON_BTN}
          >
            <Camera size={15} />
          </button>

          {/* Fullscreen */}
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen"}
            title={fullscreen ? "Exit fullscreen" : "Fullscreen"}
            className={ICON_BTN}
          >
            {fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
        </div>
      </div>

      {/* ── Chart — Tv2Chart + the V2 OHLC readout overlay ── */}
      <div
        className="relative min-h-0 select-none"
        style={{ height: fullscreen ? Math.max(height, 640) : height }}
        data-testid="swap-tv2-chart"
      >
        {/* Candles are a seeded walk pinned to static anchors (no real pair
            feed exists in-tree), so this whole chart renders only behind the
            viewer's demo switch (SwapChartPanel above) — the old 'Simulated'
            chip for the non-demo case has nothing left to label. */}
        <div className="absolute left-1 top-1 z-10 text-[12px]">
          <div className="flex flex-wrap items-center gap-x-2 text-[#c9d1c9]">
            <span>
              {pair.base}/{pair.quote} · Price (USD) · {rangeLabel} · Sigma
            </span>
            <span className="text-[#8b938b]">
              O<span className="text-[#4ade80]">{fmtOhlc(series.ohlc.o)}</span> H
              <span className="text-[#4ade80]">{fmtOhlc(series.ohlc.h)}</span> L
              <span className="text-[#4ade80]">{fmtOhlc(series.ohlc.l)}</span> C
              <span className="text-[#4ade80]">{fmtOhlc(series.ohlc.c)}</span>
            </span>
          </div>
          {indicators.length > 0 && (
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              {INDICATORS.filter((ind) => indicators.includes(ind.key)).map(
                (ind) => (
                  <span
                    key={ind.key}
                    className="flex items-center gap-1 text-[10px] font-semibold"
                    style={{ color: ind.color }}
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ background: ind.color }}
                    />
                    {ind.label}
                  </span>
                )
              )}
            </div>
          )}
        </div>
        <Tv2TokenProvider value={tokenData}>
          <Tv2SwapChart series={series} ui={ui} />
        </Tv2TokenProvider>
      </div>
    </div>
  );
}
