"use client";

// DockSemiExpanded — round 35 (item 4): the locked Docking-Station
// design's IN-DOCK ticket views arrive for real. Clicking a cue card on
// the Terminal's Creators / Pre-Sales / Predictions tabs no longer
// navigates straight to the full V2 view — it extends the dock (if
// retracted) and populates it with one of these SEMI-EXPANDED views:
// art/identity header + compact chart + key stats + a WORKING quick-trade
// ticket. The ⤢ Expand control is the second click — it lands on the full
// TradeView V2 / MarketViewV2 exactly where the card click used to go.
//
// Composition is pure REUSE of live components:
//   • token / presale — Tv2TokenProvider wrapping the V2 right column's
//     OWN StatsCard + TradePanel (the r29 rail recipe, relocated into the
//     dock) under a compact identity header + the spark-scale chart
//     (TokenAreaSparkline over the launch's chartSeries).
//   • market — PredictionPriceChart + InlineTrade (the market's REAL bet
//     ticket: AMM buy form, or the wallet-signed parimutuel sheet) under
//     the same header grammar with YES/NO price chips.

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { Maximize2 } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  Tv2TokenProvider,
  type Tv2TokenData,
} from "@/components/launchpad/tradeViewV2/tokenContext";
import {
  TradePanel,
  tv2DemoSeries,
  tv2FmtPrice,
  type ChartUi,
} from "@/components/launchpad/tradeViewV2/TradeViewV2";
import { useTv2Series } from "@/components/launchpad/tradeViewV2/useTv2Series";
import type {
  LivePredictionCardData,
  LivePredictionCardOutcome,
} from "@/components/prediction-markets/LivePredictionCard";
import { PredictionPriceChart } from "@/components/prediction-markets/PredictionPriceChart";
import { InlineTrade } from "@/components/prediction-markets/PredictionPageRightRail";

/** The V2 column's card plate (TradeViewV2's CARD constant, restated —
 *  it isn't exported and importing a string wouldn't survive review
 *  better than matching it). */
const CARD = "rounded-2xl border border-[#232723] bg-[#151815]";

// The REAL expanded-trading-view chart engine (lightweight-charts), in a
// dock-sized mount — dynamic ssr:false, the same guard every other Tv2Chart
// consumer uses (the r27 Swap adaptation precedent).
const DockTv2Chart = dynamic(
  () => import("@/components/launchpad/tradeViewV2/Tv2Chart"),
  { ssr: false, loading: () => null }
);

// Static, control-less ChartUi for the compact mount: V2's default look
// (candles + grid + volume + crosshair, MCap axis), no indicator/callout
// chrome — the ⤢ Expand is where the full controls live.
const DOCK_CHART_UI: ChartUi = {
  chartType: "candles",
  setChartType: () => {},
  showGrid: true,
  setShowGrid: () => {},
  showVolume: true,
  setShowVolume: () => {},
  crosshair: true,
  setCrosshair: () => {},
  indicators: [],
  toggleIndicator: () => {},
  showBubbles: false,
  setShowBubbles: () => {},
  priceMode: false,
  setPriceMode: () => {},
  scaleMode: "auto",
  setScaleMode: () => {},
  rangeLabel: "1D",
};

/** The dock chart's data: the indexer's REAL series first (the exact
 *  useTv2Series chain the full V2 renders), falling back to the V2's own
 *  procedural per-mint demo series so mock/preview entries — which have
 *  no indexed trades — still chart instead of sitting empty. */
function DockSemiTv2Chart({ token }: { token: Tv2TokenData }) {
  const l = token.launch;
  const mcapScale =
    l.priceUsd > 0 && l.marketCapUsd > 0 ? l.marketCapUsd : null;
  const real = useTv2Series(l.mint, "1D", mcapScale, []);
  const series =
    real.series ?? (real.loading ? null : tv2DemoSeries(l.mint)["1D"]);
  return (
    <div
      className={cn(CARD, "overflow-hidden p-1.5")}
      data-testid="dock-semi-tv2-chart"
    >
      <div className="relative h-[240px] w-full select-none">
        {series && <DockTv2Chart series={series} ui={DOCK_CHART_UI} />}
      </div>
    </div>
  );
}

/** One cell of the identity bubble's metrics row. */
function BubbleStat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "up" | "down";
}) {
  return (
    <div className="rounded-xl border border-white/[0.05] bg-ink-900/60 px-2.5 py-1.5">
      <div className="text-[9px] font-bold uppercase tracking-wide text-ink-500">
        {label}
      </div>
      <div
        className={cn(
          "mt-0.5 text-[13px] font-extrabold tabular-nums",
          tone === "up"
            ? "text-green-400"
            : tone === "down"
              ? "text-rose-400"
              : "text-white"
        )}
      >
        {value}
      </div>
    </div>
  );
}

function fmtUsdCompact(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "—";
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

/* ── Shared header ──────────────────────────────────────────────── */

function SemiHeader({
  art,
  kicker,
  title,
  sub,
  onExpand,
}: {
  art: React.ReactNode;
  /** Tiny uppercase context label — "Token" / "Pre-Sale" / the market
   *  category. */
  kicker: string;
  title: string;
  sub?: React.ReactNode;
  onExpand: () => void;
}) {
  return (
    <div className="flex items-center gap-3">
      {art}
      <div className="min-w-0 flex-1">
        <div className="text-[9px] font-extrabold uppercase tracking-wider text-ink-500">
          {kicker}
        </div>
        <div className="truncate text-[15px] font-extrabold leading-tight text-white">
          {title}
        </div>
        {sub && <div className="truncate text-[12px] text-ink-400">{sub}</div>}
      </div>
      {/* ⤢ Expand — the SECOND click: lands on the full V2 view. */}
      <button
        type="button"
        data-testid="dock-semi-expand"
        aria-label="Expand to the full view"
        title="Expand"
        onClick={onExpand}
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-ink-700 bg-ink-900/60 text-ink-300 transition-colors hover:bg-white/10 hover:text-white"
      >
        <Maximize2 className="h-4 w-4" />
      </button>
    </div>
  );
}

/* ── Token / presale ────────────────────────────────────────────── */

export function DockTokenSemiView({
  token,
  presale = false,
  onExpand,
}: {
  /** Prepared by the Terminal via its entryToTv2Token mapper — the same
   *  value the r29 rail fed Tv2TokenProvider. */
  token: Tv2TokenData;
  presale?: boolean;
  /** Navigate to the full TradeView V2 (?v2=<mint>). */
  onExpand: () => void;
}) {
  const l = token.launch;
  const up = l.change24h >= 0;
  return (
    <Tv2TokenProvider value={token}>
      {/* Round 36 (item 3): bubble → REAL chart → swap. The v1 compact
          header + sparkline + StatsCard stack is gone — the identity
          banner carries the metrics now. */}
      <div className="flex flex-col gap-3" data-testid="dock-semi-token">
        {/* ── FULL-WIDTH creator token bubble — identity + metrics ── */}
        <div className={cn(CARD, "p-3")} data-testid="dock-semi-bubble">
          <div className="flex items-center gap-3">
            {l.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={l.imageUrl}
                alt=""
                aria-hidden
                className="h-12 w-12 shrink-0 rounded-xl border border-white/10 bg-ink-900 object-cover"
              />
            ) : (
              <span
                aria-hidden
                className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-ink-900 text-[24px]"
              >
                {l.emoji}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-[9px] font-extrabold uppercase tracking-wider text-ink-500">
                {presale ? "Pre-Sale" : "Creator Token"}
              </div>
              <div className="truncate text-[16px] font-extrabold leading-tight text-white">
                {l.name}
              </div>
              <div className="truncate text-[12px] font-bold text-ink-400">
                ${l.ticker}
                <span className="mx-1.5 text-ink-600">·</span>
                <span className="font-semibold text-ink-500">
                  @{l.creator}
                </span>
              </div>
            </div>
            {/* ⤢ Expand — the SECOND click: the full TradeView V2. */}
            <button
              type="button"
              data-testid="dock-semi-expand"
              aria-label="Expand to the full view"
              title="Expand"
              onClick={onExpand}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-ink-700 bg-ink-900/60 text-ink-300 transition-colors hover:bg-white/10 hover:text-white"
            >
              <Maximize2 className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2">
            <BubbleStat label="Market Cap" value={fmtUsdCompact(l.marketCapUsd)} />
            <BubbleStat label="Price" value={tv2FmtPrice(l.priceUsd)} />
            <BubbleStat
              label="24h"
              value={`${up ? "+" : ""}${l.change24h.toFixed(1)}%`}
              tone={up ? "up" : "down"}
            />
          </div>
        </div>

        {/* ── The REAL expanded-trading-view chart, dock-sized ── */}
        <DockSemiTv2Chart token={token} />

        {/* ── The swap panel — the V2 right column's own ticket ── */}
        <TradePanel />
      </div>
    </Tv2TokenProvider>
  );
}

/* ── Prediction market ──────────────────────────────────────────── */

function outcomePct(o: LivePredictionCardOutcome | undefined): string {
  const p = o ? Number.parseFloat(o.currentPrice) : NaN;
  return Number.isFinite(p) ? `${Math.round(p * 100)}¢` : "—";
}

export function DockMarketSemiView({
  market,
  hidePaper = false,
  onExpand,
}: {
  market: LivePredictionCardData;
  /** Terminal embed reads paper-free (round 18). */
  hidePaper?: boolean;
  /** Take over the embed with the full MarketViewV2. */
  onExpand: () => void;
}) {
  // Local outcome copy so a successful bet's fresh prices render
  // immediately (the same merge MarketViewV2 performs).
  const [localOutcomes, setLocalOutcomes] = useState(market.outcomes);
  useEffect(() => {
    setLocalOutcomes(market.outcomes);
    // Re-seed when the docked market swaps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [market.id]);

  const yes =
    localOutcomes.find((o) => o.label.toUpperCase() === "YES") ??
    localOutcomes[0];
  const no =
    localOutcomes.find((o) => o.label.toUpperCase() === "NO") ??
    localOutcomes[1];

  return (
    <div className="flex flex-col gap-3" data-testid="dock-semi-market">
      <SemiHeader
        art={
          market.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={market.imageUrl}
              alt=""
              aria-hidden
              className="h-11 w-11 shrink-0 rounded-xl border border-white/10 bg-ink-900 object-cover"
            />
          ) : (
            <span
              aria-hidden
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-ink-900 text-[15px] font-extrabold text-blue-300"
            >
              ?
            </span>
          )
        }
        kicker={market.category || "Prediction"}
        title={market.question}
        sub={
          <span className="flex items-center gap-2 tabular-nums">
            <span className="font-bold text-green-300">
              YES {outcomePct(yes)}
            </span>
            <span className="text-ink-500">·</span>
            <span className="font-bold text-rose-300">
              NO {outcomePct(no)}
            </span>
          </span>
        }
        onExpand={onExpand}
      />

      {/* Compact price history — the market's real chart component. */}
      <PredictionPriceChart
        slug={market.slug}
        fallbackOutcomes={localOutcomes}
        activity={[]}
      />

      {/* The REAL bet ticket — AMM buy form / parimutuel sheet. */}
      <div className={cn(CARD, "p-4")} data-testid="dock-semi-market-trade">
        <div className="mb-3 text-[11px] font-bold uppercase tracking-wider text-ink-400">
          Trade
        </div>
        <InlineTrade
          marketId={market.id}
          market={market}
          hidePaper={hidePaper}
          outcomes={localOutcomes}
          onSuccess={(result) =>
            setLocalOutcomes((prev) =>
              prev.map((o) => {
                const updated = result.market.outcomes.find(
                  (u) => u.id === o.id
                );
                return updated
                  ? { ...o, currentPrice: updated.currentPrice }
                  : o;
              })
            )
          }
        />
      </div>
    </div>
  );
}
