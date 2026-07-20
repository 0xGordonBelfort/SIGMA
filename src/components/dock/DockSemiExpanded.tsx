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
import { Maximize2 } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  Tv2TokenProvider,
  type Tv2TokenData,
} from "@/components/launchpad/tradeViewV2/tokenContext";
import {
  StatsCard,
  TradePanel,
  tv2FmtPrice,
} from "@/components/launchpad/tradeViewV2/TradeViewV2";
import { TokenAreaSparkline } from "@/components/launchpad/TokenAreaSparkline";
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
  spark,
  presale = false,
  onExpand,
}: {
  /** Prepared by the Terminal via its entryToTv2Token mapper — the same
   *  value the r29 rail fed Tv2TokenProvider. */
  token: Tv2TokenData;
  /** Price series for the compact chart — the Terminal passes the
   *  entry's always-populated normalized priceSeries (the bonding-curve
   *  hover sparkline data); launch.chartSeries is often empty on
   *  terminal-derived entries. */
  spark?: number[];
  presale?: boolean;
  /** Navigate to the full TradeView V2 (?v2=<mint>). */
  onExpand: () => void;
}) {
  const l = token.launch;
  const up = l.change24h >= 0;
  return (
    <Tv2TokenProvider value={token}>
      <div className="flex flex-col gap-3" data-testid="dock-semi-token">
        <SemiHeader
          art={
            l.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={l.imageUrl}
                alt=""
                aria-hidden
                className="h-11 w-11 shrink-0 rounded-xl border border-white/10 bg-ink-900 object-cover"
              />
            ) : (
              <span
                aria-hidden
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-ink-900 text-[22px]"
              >
                {l.emoji}
              </span>
            )
          }
          kicker={presale ? "Pre-Sale" : "Token"}
          title={l.name}
          sub={
            <span className="flex items-center gap-2 tabular-nums">
              <span className="font-bold text-ink-300">${l.ticker}</span>
              <span className="text-ink-500">·</span>
              <span className="font-bold text-white">
                {tv2FmtPrice(l.priceUsd)}
              </span>
              <span
                className={cn(
                  "font-bold",
                  up ? "text-green-400" : "text-rose-400"
                )}
              >
                {up ? "+" : ""}
                {l.change24h.toFixed(1)}%
              </span>
            </span>
          }
          onExpand={onExpand}
        />

        {/* Compact chart — the spark-scale area chart over the same
            series the cue cards / hover mini-charts draw. */}
        {(() => {
          const points =
            spark && spark.length >= 2
              ? spark
              : l.chartSeries && l.chartSeries.length >= 2
                ? l.chartSeries
                : null;
          return points ? (
            <div className={cn(CARD, "p-3")} data-testid="dock-semi-chart">
              <TokenAreaSparkline
                points={points}
                height={90}
                className="block h-[110px] w-full"
              />
            </div>
          ) : null;
        })()}

        {/* Key stats + the WORKING quick-trade ticket — the V2 right
            column's own components, reused verbatim (r29 rail recipe). */}
        <StatsCard />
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
