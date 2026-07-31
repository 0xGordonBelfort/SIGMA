"use client";

// DockSemiExpanded — the Docking Station's SEMI-EXPANDED partial trade
// view. Clicking a cue card on the Terminal's Creators / Pre-Sales /
// Predictions tabs doesn't navigate straight to the full V2 view — it
// extends the dock (if retracted) and populates it with one of these
// views via useDockUx().setDockOverride (AppShell CSS-hides the module
// stack while an override is set). The ⤢ Expand control is the second
// click — it lands on the full TradeView V2 / MarketViewV2 exactly
// where the card click used to go.
//
// Composition is pure REUSE of live components — nothing here forks a
// swap surface:
//   • token / presale — Tv2TokenProvider wrapping the V2 right column's
//     OWN TradePanel (the r29 rail recipe, relocated into the dock)
//     under a fused price/chart card built on the REAL Tv2Chart engine.
//   • market — PredictionPriceChart + InlineTrade (the market's REAL bet
//     ticket: AMM buy form, or the wallet-signed parimutuel sheet).
//
// ── Round 40 (item 15) — partial-view redesign ────────────────────────
// The dock shell is a fixed 520px (p-3 → ~496px of content) and only
// mounts at ≥1440px, so this view is a NARROW COLUMN, not a page. The
// v2 stack (identity bubble + 3 bordered stat boxes + control-less
// chart + panel) spent ~140px on chrome before the chart even started
// and gave the user no way to change the window. This pass:
//   1. Splits identity (a slim strip) from the PRICE HEADER, and fuses
//      the price header onto the chart card — the standard trading-UI
//      shape, and ~60px shorter than the old bubble.
//   2. Gives the chart a REAL range control (1D/5D/1M/3M/1Y — the same
//      windows the full V2 offers) driving the same useTv2Series chain.
//   3. Replaces the 3 bordered stat boxes with one hairline stat strip
//      under the candles (price · 24h vol · holders).
//   4. Labels the trade ticket and surfaces the ACTIVE SLIPPAGE next to
//      that label — read-only, from the same tradePresets store the
//      submit path reads via getActivePreset(). Previously the only
//      settings affordance inside the ticket was the gear, which opens
//      the *priority fee* modal, so "what slippage will this send with"
//      was invisible in the dock.
//   5. Pre-sales get their REAL raise progress in place of the chart —
//      a pre-sale has no indexed trades, so the old mount fell through
//      to the procedural demo series and drew invented candles for it.
//
// NOTHING in the trade-submission path is touched: TradePanel and
// InlineTrade are mounted exactly as before, with the same props.

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { Maximize2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTradePresets } from "@/lib/launchpad/tradePresets";
import {
  Tv2TokenProvider,
  type Tv2TokenData,
} from "@/components/launchpad/tradeViewV2/tokenContext";
import {
  tv2DemoSeries,
  tv2FmtPrice,
  TradePanel,
  type ChartUi,
} from "@/components/launchpad/tradeViewV2/TradeViewV2";
import { useTv2Series } from "@/components/launchpad/tradeViewV2/useTv2Series";
import type { Tv2CalloutRow } from "@/components/launchpad/tradeViewV2/useTv2Tables";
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

/** Chart height inside the dock. 200px leaves the trade ticket above the
 *  fold of the 910px shell on a tall viewport — the whole point of the
 *  semi view is that the ticket is reachable without scrolling. */
const DOCK_CHART_H = 200;

/** The windows the full V2 offers (TV2_TF / TV2_RANGE_PARAM keys). The
 *  dock exposes the same set so expanding never changes the window under
 *  the user. */
const DOCK_RANGES = ["1D", "5D", "1M", "3M", "1Y"] as const;
type DockRange = (typeof DOCK_RANGES)[number];

/** Stable empty callouts array — the dock chart doesn't render callout
 *  bubbles, and a fresh [] each render would re-run useTv2Series' layer
 *  memo every time. */
const NO_CALLOUTS: Tv2CalloutRow[] = [];

/* ── Formatting ─────────────────────────────────────────────────── */

function fmtUsdCompact(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "—";
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

function fmtCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

/** "3d" / "14h" / "22m" until an ISO instant, or null once it's past. */
function fmtUntil(iso: string): string | null {
  const ms = new Date(iso).getTime() - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

/* ── Shared dock chrome ─────────────────────────────────────────── */

/** Section label row — the dock's band header. Sits ABOVE a plate (the
 *  V2 tickets bring their own card), so it reads as a divider rather
 *  than a nested box. `right` carries the band's one metadata chip. */
function DockSectionLabel({
  children,
  right,
}: {
  children: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-2 px-0.5">
      <span className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-ink-500">
        {children}
      </span>
      {right}
    </div>
  );
}

/** Read-only slippage readout for the Trade band.
 *
 *  The dock's ticket is TradePanel, whose submit path applies
 *  `getActivePreset().slippagePct` as the on-chain min-out guard — but
 *  the only settings control inside it opens the PRIORITY FEE modal, so
 *  the slippage the trade will send with was invisible here. This chip
 *  subscribes to the SAME store (useTradePresets) and states it, using
 *  the exact grammar SimpleSwapPanel already uses ("20% slip"). It is
 *  display-only: editing stays in ONE place (⚡ Trade Settings) so the
 *  two can't diverge, and nothing about trade submission changes. */
function DockSlipReadout() {
  const presets = useTradePresets();
  const pct = presets.presets[presets.active].slippagePct;
  return (
    <span
      className="rounded-md border border-[#232723] bg-ink-900/70 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-ink-400"
      title={`Slippage ${pct}% — from the active ⚡ Trade Settings preset (${presets.active}). Change it there.`}
    >
      {pct}% slip
    </span>
  );
}

/** ⤢ Expand — the SECOND click: lands on the full V2 view. */
function ExpandButton({ onExpand }: { onExpand: () => void }) {
  return (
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
  );
}

/** Slim identity strip — art + kicker + title + subtitle + ⤢. Replaces
 *  the v2 "identity bubble", whose metrics grid now lives fused to the
 *  chart card below (price header + stat strip). */
function DockIdentityStrip({
  art,
  kicker,
  title,
  sub,
  /** Clamp long titles to two lines instead of truncating (prediction
   *  questions are sentences — a one-line truncate hid the subject). */
  twoLineTitle = false,
  onExpand,
}: {
  art: React.ReactNode;
  kicker: string;
  title: string;
  sub?: React.ReactNode;
  twoLineTitle?: boolean;
  onExpand: () => void;
}) {
  return (
    <div className={cn(CARD, "flex items-center gap-2.5 p-2.5")}>
      {art}
      <div className="min-w-0 flex-1">
        <div className="text-[9px] font-extrabold uppercase tracking-[0.16em] text-ink-500">
          {kicker}
        </div>
        <div
          className={cn(
            "text-[14px] font-extrabold leading-tight text-white",
            twoLineTitle ? "line-clamp-2" : "truncate"
          )}
          title={title}
        >
          {title}
        </div>
        {sub && (
          <div className="mt-0.5 truncate text-[11px] leading-tight text-ink-400">
            {sub}
          </div>
        )}
      </div>
      <ExpandButton onExpand={onExpand} />
    </div>
  );
}

/** One cell of the hairline stat strip under the chart. */
function StripStat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "up" | "down";
}) {
  return (
    <div className="min-w-0 px-2 py-1.5 text-center first:text-left last:text-right">
      <div className="truncate text-[9px] font-bold uppercase tracking-wide text-ink-500">
        {label}
      </div>
      <div
        className={cn(
          "mt-0.5 truncate text-[12px] font-extrabold tabular-nums",
          tone === "up"
            ? "text-[#4ade80]"
            : tone === "down"
              ? "text-[#fb7185]"
              : "text-white"
        )}
      >
        {value}
      </div>
    </div>
  );
}

/** Range pills — the chart card's window control. Small enough to sit on
 *  the price-header row at the dock's ~496px content width. */
function DockRangePills({
  value,
  onChange,
}: {
  value: DockRange;
  onChange: (r: DockRange) => void;
}) {
  return (
    <div
      className="flex shrink-0 items-center gap-0.5 rounded-lg border border-[#232723] bg-ink-950/60 p-0.5"
      role="group"
      aria-label="Chart range"
    >
      {DOCK_RANGES.map((r) => (
        <button
          key={r}
          type="button"
          onClick={() => onChange(r)}
          aria-pressed={value === r}
          className={cn(
            "h-6 rounded-md px-1.5 text-[10px] font-extrabold tabular-nums transition",
            value === r
              ? "bg-[#242824] text-white"
              : "text-ink-500 hover:text-white"
          )}
        >
          {r}
        </button>
      ))}
    </div>
  );
}

/* ── Token / presale ────────────────────────────────────────────── */

/** Fused price header + REAL chart + stat strip.
 *
 *  Data: the indexer's REAL series first (the exact useTv2Series chain
 *  the full V2 renders) for the SELECTED range, falling back to the V2's
 *  own procedural per-mint demo series so mock/preview entries — which
 *  have no indexed trades — still chart instead of sitting empty. That
 *  fallback is unchanged from v2, but it is now LABELLED ("sample") so a
 *  procedural curve is never mistaken for this token's real history. */
function DockTokenChartCard({ token }: { token: Tv2TokenData }) {
  const l = token.launch;
  const [range, setRange] = useState<DockRange>("1D");
  const mcapScale =
    l.priceUsd > 0 && l.marketCapUsd > 0 ? l.marketCapUsd : null;
  const real = useTv2Series(l.mint, range, mcapScale, NO_CALLOUTS);
  const demo = real.series == null && !real.loading;
  const series =
    real.series ??
    (real.loading
      ? null
      : tv2DemoSeries(l.mint)[range] ?? tv2DemoSeries(l.mint)["1D"]);

  // Static, control-less ChartUi for the compact mount: V2's default look
  // (candles + grid + volume + crosshair, MCap axis), no indicator/callout
  // chrome — the ⤢ Expand is where the full controls live. Only the active
  // range label tracks the pills.
  const ui = useMemo<ChartUi>(
    () => ({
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
      rangeLabel: range,
    }),
    [range]
  );

  const up = l.change24h >= 0;
  return (
    <div className={cn(CARD, "overflow-hidden")} data-testid="dock-semi-chart">
      {/* PRICE HEADER — market cap + 24h change on the left, the range
          control on the right. One row, ~40px, replacing the v2 bubble's
          three bordered boxes. */}
      <div className="flex items-center justify-between gap-2 px-3 pt-2.5 pb-2">
        <div className="min-w-0">
          <div className="text-[9px] font-bold uppercase tracking-wide text-ink-500">
            Market Cap
          </div>
          <div className="flex items-baseline gap-2">
            <span className="truncate text-[20px] font-extrabold leading-none tabular-nums text-white">
              {fmtUsdCompact(l.marketCapUsd)}
            </span>
            <span
              className={cn(
                "shrink-0 text-[12px] font-extrabold tabular-nums",
                up ? "text-[#4ade80]" : "text-[#fb7185]"
              )}
            >
              {up ? "+" : ""}
              {l.change24h.toFixed(1)}%
            </span>
          </div>
        </div>
        <DockRangePills value={range} onChange={setRange} />
      </div>

      {/* CHART — the real lightweight-charts engine, dock-sized. */}
      <div className="px-1.5">
        <div
          className="relative w-full select-none"
          style={{ height: DOCK_CHART_H }}
          data-testid="dock-semi-tv2-chart"
        >
          {series ? (
            <DockTv2Chart series={series} ui={ui} />
          ) : (
            <div className="h-full w-full animate-pulse rounded-xl bg-ink-900/60" />
          )}
        </div>
      </div>

      {/* STAT STRIP — hairline row, no nested boxes. */}
      <div className="mt-1.5 grid grid-cols-3 divide-x divide-white/[0.05] border-t border-white/[0.05] px-1">
        <StripStat label="Price" value={tv2FmtPrice(l.priceUsd)} />
        <StripStat label="24h Vol" value={fmtUsdCompact(l.volumeUsd24h)} />
        <StripStat label="Holders" value={fmtCount(l.holders)} />
      </div>

      {/* Honesty tag — the procedural fallback is drawn, not indexed. */}
      {demo && (
        <div className="border-t border-white/[0.05] px-3 py-1 text-[9px] font-bold uppercase tracking-wide text-ink-500">
          Sample shape — not this token&rsquo;s indexed history
        </div>
      )}
    </div>
  );
}

/** Pre-sale raise card — REAL raisedSol / graduationSol. Stands in for
 *  the chart on a pre-sale, which by definition has no trade history:
 *  the v2 mount fell through to the procedural demo series and drew
 *  invented candles for a token that has never traded. */
function DockPresaleRaiseCard({ token }: { token: Tv2TokenData }) {
  const l = token.launch;
  const raised = token.raisedSol ?? l.raisedSol ?? 0;
  const goal = l.graduationSol > 0 ? l.graduationSol : null;
  const pct = goal ? Math.max(0, Math.min(100, (raised / goal) * 100)) : null;
  return (
    <div className={cn(CARD, "p-3")} data-testid="dock-semi-presale-raise">
      <div className="flex items-end justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[9px] font-bold uppercase tracking-wide text-ink-500">
            Raised
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-[24px] font-extrabold leading-none tabular-nums text-white">
              {raised.toFixed(2)}
            </span>
            <span className="text-[12px] font-extrabold uppercase tracking-wider text-ink-400">
              SOL
            </span>
          </div>
        </div>
        <div className="text-right">
          <div className="text-[9px] font-bold uppercase tracking-wide text-ink-500">
            Goal
          </div>
          <div className="text-[13px] font-extrabold tabular-nums text-ink-200">
            {goal ? `${goal.toFixed(0)} SOL` : "—"}
          </div>
        </div>
      </div>
      {pct != null && (
        <>
          <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-ink-950 ring-1 ring-inset ring-white/[0.06]">
            <div
              className="h-full rounded-full"
              style={{
                width: `${pct}%`,
                background:
                  "linear-gradient(90deg, rgba(34,197,94,0.95), rgba(110,242,157,0.9))",
                boxShadow: "0 0 8px rgba(74,222,128,0.45)",
              }}
            />
          </div>
          <div className="mt-1.5 text-[10px] font-bold tabular-nums text-ink-400">
            {pct.toFixed(0)}% of the pre-sale goal
          </div>
        </>
      )}
    </div>
  );
}

/** Slim bonding-curve strip for LIVE (pre-graduation) tokens — real
 *  raisedSol against the graduation target. Hidden when the row carries
 *  no raise figure (the serializer's honesty contract) or once the token
 *  has graduated to the AMM. */
function DockCurveStrip({ token }: { token: Tv2TokenData }) {
  const l = token.launch;
  const raised = token.raisedSol ?? l.raisedSol;
  if (l.phase !== "live" || raised == null || l.graduationSol <= 0) return null;
  const pct = Math.max(0, Math.min(100, (raised / l.graduationSol) * 100));
  return (
    <div className={cn(CARD, "px-3 py-2")} data-testid="dock-semi-curve">
      <div className="flex items-baseline justify-between gap-2 text-[10px] font-bold tabular-nums">
        <span className="uppercase tracking-wide text-ink-500">
          Bonding curve
        </span>
        <span className="text-ink-300">
          {raised.toFixed(2)} / {l.graduationSol.toFixed(0)} SOL ·{" "}
          {pct.toFixed(0)}%
        </span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-ink-950 ring-1 ring-inset ring-white/[0.06]">
        <div
          className="h-full rounded-full"
          style={{
            width: `${pct}%`,
            background:
              "linear-gradient(90deg, rgba(34,197,94,0.95), rgba(110,242,157,0.9))",
          }}
        />
      </div>
    </div>
  );
}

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
  // A pre-sale has no trade history to chart — treat the tab's flag and
  // the row's own phase as equivalent signals.
  const isPresale = presale || l.phase === "presale";
  return (
    <Tv2TokenProvider value={token}>
      {/* identity strip → price/chart card → trade band → the V2 ticket */}
      <div className="flex flex-col gap-2.5" data-testid="dock-semi-token">
        <DockIdentityStrip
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
          kicker={isPresale ? "Pre-Sale" : "Creator Token"}
          title={l.name}
          sub={
            <>
              ${l.ticker}
              <span className="mx-1.5 text-ink-600">·</span>
              <span className="text-ink-500">@{l.creator}</span>
            </>
          }
          onExpand={onExpand}
        />

        {isPresale ? (
          <DockPresaleRaiseCard token={token} />
        ) : (
          <>
            <DockTokenChartCard token={token} />
            <DockCurveStrip token={token} />
          </>
        )}

        {/* ── The swap — the V2 right column's OWN ticket, mounted
            unchanged. The band above it names it and states the
            slippage its submit path will apply. ── */}
        <DockSectionLabel right={<DockSlipReadout />}>
          {isPresale ? "Contribute" : "Trade"}
        </DockSectionLabel>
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

/** YES / NO price pair — the market's equivalent of the token card's
 *  price header. Two large, colour-coded chips instead of the v2's
 *  8px-tall subtitle text. Display only: betting happens in the
 *  InlineTrade ticket below, which owns the side selection. */
function DockOutcomePair({
  yes,
  no,
}: {
  yes: LivePredictionCardOutcome | undefined;
  no: LivePredictionCardOutcome | undefined;
}) {
  return (
    <div className="grid grid-cols-2 gap-2" data-testid="dock-semi-odds">
      <div className="rounded-xl border border-[#4ade80]/25 bg-[#4ade80]/[0.07] px-3 py-2">
        <div className="text-[9px] font-extrabold uppercase tracking-[0.16em] text-[#4ade80]/80">
          Yes
        </div>
        <div className="text-[20px] font-extrabold leading-tight tabular-nums text-[#86efac]">
          {outcomePct(yes)}
        </div>
      </div>
      <div className="rounded-xl border border-[#fb7185]/25 bg-[#fb7185]/[0.07] px-3 py-2 text-right">
        <div className="text-[9px] font-extrabold uppercase tracking-[0.16em] text-[#fb7185]/80">
          No
        </div>
        <div className="text-[20px] font-extrabold leading-tight tabular-nums text-[#fda4af]">
          {outcomePct(no)}
        </div>
      </div>
    </div>
  );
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

  const volume = Number.parseFloat(market.volumeUsdc);
  const closesIn = fmtUntil(market.closesAt);

  return (
    <div className="flex flex-col gap-2.5" data-testid="dock-semi-market">
      <DockIdentityStrip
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
        twoLineTitle
        sub={
          <span className="tabular-nums">
            {Number.isFinite(volume) && volume > 0
              ? `${fmtUsdCompact(volume)} volume`
              : "No volume yet"}
          </span>
        }
        onExpand={onExpand}
      />

      {/* Odds header — the market's price readout. */}
      <DockOutcomePair yes={yes} no={no} />

      {/* Compact price history — the market's real chart component. */}
      <PredictionPriceChart
        slug={market.slug}
        fallbackOutcomes={localOutcomes}
        activity={[]}
      />

      {/* ── The REAL bet ticket — AMM buy form / parimutuel sheet,
          mounted unchanged. ── */}
      {/* The deadline sits on the ticket's band, not in the identity
          line — it's the constraint on the bet, not on the market. */}
      <DockSectionLabel
        right={
          <span className="rounded-md border border-[#232723] bg-ink-900/70 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-ink-400">
            {closesIn ? `closes in ${closesIn}` : "closed"}
          </span>
        }
      >
        Trade
      </DockSectionLabel>
      <div className={cn(CARD, "p-3")} data-testid="dock-semi-market-trade">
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
