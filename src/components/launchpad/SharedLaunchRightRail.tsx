"use client";

// SharedLaunchRightRail — right-rail content for /launchpad's
// Live + Presale tabs. Two modes:
//
//   • DETAIL — when `selectedLaunch` is non-null, stack:
//       1. PinnedLaunchSection — emoji + name + ticker + price/
//          curve-fill, plus an Expand (Maximize2) button + Unpin.
//       2. Chart region — bonding-curve bar, then the full
//          TradingView LaunchCandleChart (candles + volume) with a
//          24h chip + cycling timeframe pill overlaid, then the ATH bar.
//       3. SimpleSwapPanel — Pump.fun-style swap (Buy/Sell
//          pill, big $0 display with USD/USDC/SOL toggle,
//          borderless preset chips, drag slider, green CTA).
//          Same component the LaunchDetailModal companion uses.
//       4. TokenChatHoldersPanel — Live Chat / Holders tabs,
//          same component the expanded LaunchDetailModal uses.
//          Holders tab shows the per-mint top-holder cohort
//          (PFP + handle + held % + value + recent delta).
//   • DEFAULT — when no launch is pinned, renders DefaultContent
//     (Fair Launch vs Sigma Presale comparison plate + HowItWorks).
//
// LaunchDetailModal opens from the Expand button + the mini-chart
// click. Same chrome the LaunchCreateModal + ExpandedMarketModal
// use (DesktopLiveRoomModal pattern). Shows a bigger chart +
// roomier action panel + chat in a centered modal frame.
//
// `context` is a subtle copy switch for the DEFAULT mode only —
// "launchpad" vs "presale" flips the headline so the rail reads
// as the active tab's own content. DETAIL is fully data-driven.

import { useState, lazy, Suspense } from "react";
import { ChevronDown, Coins, Flame, Maximize2, Users, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { TokenChatHoldersPanel } from "./TokenChatHoldersPanel";
import { SimpleSwapPanel } from "./SimpleSwapPanel";
import { TIMEFRAME_TABS } from "./LaunchMiniChart";
import { bondingCurvePct } from "./CreatorTokenCard";
import { TRADE_FEE_LABEL } from "@/lib/launchpad/fees";
import type { ChartRange } from "@/lib/launchpad/useTokenChart";
import type { FakeSigmaLaunch } from "./fakeLaunches";

// Code-split the two heaviest pieces of the rail out of the Creator
// Tokens page's INITIAL bundle so the page (and this right rail) paint
// fast on a hard refresh:
//   • LaunchDetailModal — transitively pulls in the entire live-room
//     stack (MobileLiveLayout ~13k lines, AudioSpaceLayout, LiveKit,
//     the post composer, etc.). Only mounted when the modal opens.
//   • LaunchCandleChart — the TradingView candle+volume render
//     (lightweight-charts). Streams in behind a skeleton so the rail's
//     token info / swap / chat show first.
const LaunchDetailModal = lazy(() =>
  import("./LaunchDetailModal").then((m) => ({ default: m.LaunchDetailModal }))
);
const LaunchCandleChart = lazy(() =>
  import("./LaunchCandleChart").then((m) => ({ default: m.LaunchCandleChart }))
);

export type SharedLaunchRailContext = "launchpad" | "presale";

export interface SharedLaunchRightRailProps {
  selectedLaunch: FakeSigmaLaunch | null;
  onClearSelection: () => void;
  /** Drives the DEFAULT-mode headline copy. The DETAIL mode is
   *  identical across both pages. */
  context?: SharedLaunchRailContext;
}

export function SharedLaunchRightRail({
  selectedLaunch,
  onClearSelection,
  context = "launchpad",
}: SharedLaunchRightRailProps) {
  // Expand-modal state — owned here so the rail's Maximize2 button
  // can pop the LaunchDetailModal over the page chrome. Modal
  // shows a bigger version of everything (chart + action panel +
  // chat) in the canonical DesktopLiveRoomModal frame.
  const [detailOpen, setDetailOpen] = useState(false);
  // Single chart timeframe, cycled via the compact pill overlaid on the
  // chart (replaces the old row of 1m/5m/…/1w tabs).
  const [railRange, setRailRange] = useState<ChartRange>("24h");

  if (selectedLaunch) {
    const isPresaleSel =
      selectedLaunch.kind === "max" && selectedLaunch.phase === "presale";
    // Adapter — synthesize a LivePredictionCardData from the
    // TokenChatHoldersPanel handles its own launch →
    // prediction-shape adaptation internally now; no per-render
    // marshalling needed in the rail.
    return (
      <>
        <div className="h-full w-full flex flex-col gap-3">
          <div className="shrink-0 rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden">
            <PinnedLaunchSection
              launch={selectedLaunch}
              onClearSelection={onClearSelection}
              onExpand={() => setDetailOpen(true)}
            />
          </div>
          {/* CHART REGION — reorganized for a cleaner top:
                • Bonding-curve progress ABOVE the chart
                • Full TradingView candles + volume bars, with the 24h
                  Δ% overlaid top-right and a single compact (cycling)
                  timeframe pill overlaid top-left — no more tab row
                • All-Time-High bar BELOW the chart
              Live tokens get the bonding/ATH rows + 24h overlay;
              presales show just the chart + timeframe pill. */}
          <div className="shrink-0 space-y-2">
            {!isPresaleSel && <BondingCurveRow launch={selectedLaunch} />}
            <div className="relative">
              <Suspense
                fallback={
                  <div
                    className="w-full rounded-xl border border-ink-700 bg-ink-950 animate-pulse"
                    style={{ height: 200 }}
                    aria-label="Loading chart"
                  />
                }
              >
                <LaunchCandleChart
                  mint={selectedLaunch.mint}
                  height={200}
                  range={railRange}
                  onRangeChange={setRailRange}
                />
              </Suspense>
              {/* Single compact timeframe selector — cycles on click. */}
              <ChartTimeframeCycle
                value={railRange}
                onChange={setRailRange}
                className="absolute top-2 left-2 z-10"
              />
              {/* 24h change pill moved out of the chart overlay and
                  into the header's MC / ATH eyeline (see
                  LiveFinancialBlock) so it stops covering the
                  candles. */}
            </div>
            {!isPresaleSel && <AthBar launch={selectedLaunch} />}
          </div>
          {/* SOCIAL PANEL (MIDDLE) — Live Chat / Calls sits between the
              chart and the swap, absorbing the remaining vertical space
              (flex-1). Same TokenChatHoldersPanel the expanded
              LaunchDetailModal uses, but here the engagement strip is
              folded into the header (engagementPlacement="header") so
              the panel reads header → messages → composer with no
              trailing band — cleaner now that the swap sits directly
              below it. */}
          <div className="flex-1 min-h-0 rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden flex flex-col">
            <TokenChatHoldersPanel
              launch={selectedLaunch}
              engagementPlacement="header"
            />
          </div>
          {/* SWAP (BOTTOM) — pinned to the very bottom of the rail.
              Same Pump.fun-style SimpleSwapPanel used in the expanded
              LaunchDetailModal's companion side panel (Buy/Sell pill,
              big $0 display with USD/USDC/SOL toggle, borderless preset
              chips, drag/purchase slider, big green CTA, Sigma brand
              mark). */}
          <div className="shrink-0 rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden">
            <SimpleSwapPanel launch={selectedLaunch} compact />
          </div>
        </div>
        {/* Detail modal — portaled via fixed positioning so it
            escapes the rail's narrow column and centers over the
            page. Same chrome the LaunchCreateModal +
            ExpandedMarketModal use. */}
        {/* Mounted only when opened so the heavy modal chunk isn't in
            the page's initial bundle (loads on first expand). */}
        {detailOpen && (
          <Suspense fallback={null}>
            <LaunchDetailModal
              open
              onClose={() => setDetailOpen(false)}
              launch={selectedLaunch}
            />
          </Suspense>
        )}
      </>
    );
  }
  return (
    <div className="h-full w-full flex flex-col gap-3">
      <div className="flex-1 min-h-0 overflow-y-auto rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm">
        <DefaultContent context={context} />
      </div>
    </div>
  );
}

/* ── PINNED — selected launch header ───────────────────────── */

function PinnedLaunchSection({
  launch,
  onClearSelection,
  onExpand,
}: {
  launch: FakeSigmaLaunch;
  onClearSelection: () => void;
  /** Opens the LaunchDetailModal. Rendered as a Maximize2 chip
   *  next to the Unpin button — same affordance shape the
   *  predictions right rail uses (just exposed top-level here
   *  rather than buried in an actions dropdown). */
  onExpand?: () => void;
}) {
  const isPresale = launch.kind === "max" && launch.phase === "presale";
  const up = launch.change24h >= 0;
  return (
    // Tightened from p-4 / space-y-3 → p-3 / space-y-2 to claw
    // back ~12px of vertical room for the chat panel below.
    // MC font size + placement inside LiveFinancialBlock are
    // unchanged per the spec.
    <div className="p-3 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={cn(
              "inline-flex items-center justify-center h-10 w-10 rounded-xl border bg-black/55 backdrop-blur-md shrink-0 text-[22px]",
              isPresale
                ? "border-green-400/55"
                : up
                  ? "border-green-400/45"
                  : "border-rose-400/45"
            )}
            aria-hidden
          >
            {launch.emoji}
          </span>
          <div className="min-w-0">
            <div className="flex items-baseline gap-1.5">
              <h2 className="text-[15px] font-extrabold text-white truncate">
                {launch.name}
              </h2>
              <span className="text-[10px] font-bold uppercase tracking-wider text-ink-300">
                ${launch.ticker}
              </span>
            </div>
            <p className="text-[10px] text-ink-400 leading-tight truncate">
              by @{launch.creator}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {/* Expand — opens the LaunchDetailModal with a bigger
              chart + action panel + chat. Same Maximize2 icon
              the predictions right rail uses for its expand
              affordance, just promoted to top-level here so it's
              one click away. */}
          {onExpand && (
            <button
              type="button"
              onClick={onExpand}
              aria-label="Expand launch detail"
              title="Expand"
              className="h-7 w-7 rounded-full inline-flex items-center justify-center bg-white/5 border border-white/15 text-ink-200 hover:bg-white/10 hover:text-white transition"
            >
              <Maximize2 size={13} />
            </button>
          )}
          <button
            type="button"
            onClick={onClearSelection}
            aria-label="Unpin"
            className="h-7 w-7 rounded-full inline-flex items-center justify-center bg-white/5 border border-white/15 text-ink-200 hover:bg-white/10 hover:text-white transition"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Financial summary block — mirrors the Pump.fun reference
          screenshot exactly. Live tokens: BIG market cap on the
          left with "MC" suffix; ATH on the right with a thin
          green progress bar visualizing current/ATH ratio.
          Presale: BIG raised SOL count on the left; target on
          the right with a blue progress bar. Meta row underneath:
          arrow + 24h percent + holders + age, all inline. */}
      {isPresale ? (
        <PresaleFinancialBlock launch={launch} />
      ) : (
        <LiveFinancialBlock launch={launch} />
      )}

      {/* Tagline row intentionally removed — the line above the
          chart was eating ~25px of vertical room the chat panel
          below needed. The full description still lives in the
          expanded LaunchDetailModal one click away via the
          Maximize2 button at the top of this section. */}
    </div>
  );
}

/* ── Financial blocks — mirror Pump.fun reference screenshot ── */

/** Live tokens: single-row header — BIG market cap on the LEFT
 *  + small "MC" suffix, ATH numeric on the RIGHT on the same text
 *  baseline. The 24h delta now overlays the chart's top-right, holders
 *  + age sit on the ATH bar below the chart, and the ATH progress bar
 *  moved below the chart — so the header stays a clean MC | ATH eyeline. */
function LiveFinancialBlock({ launch }: { launch: FakeSigmaLaunch }) {
  const ath = resolveAth(launch);
  // ATH ratio is surfaced below the chart now (see AthBar); resolveAth()
  // is still needed here to compute the ATH market-cap numeric.
  return (
    // Single-row header — MC on the LEFT, 24h Δ% pill in the GAP,
    // ATH on the RIGHT. All three share `items-baseline` so the
    // pill sits on the same eyeline as the MC + ATH numerics.
    // justify-between distributes the row: MC pins to the start,
    // ATH to the end, the pill rides the slack between them.
    <div className="flex items-baseline justify-between gap-3">
      {/* LEFT — Big Market Cap + "MC" suffix (font + placement
          intentionally unchanged per spec). */}
      <div className="flex items-baseline gap-1.5 min-w-0">
        <span
          className="text-[26px] font-extrabold tabular-nums text-white leading-none"
          style={{ textShadow: "0 0 14px rgba(74,222,128,0.35)" }}
        >
          ${formatCompact(launch.marketCapUsd)}
        </span>
        <span className="text-[10px] uppercase font-extrabold tracking-wider text-ink-500">
          MC
        </span>
      </div>
      {/* MIDDLE — 24h Δ% pill. Moved out of the chart's top-right
          overlay so it no longer covers the candles. */}
      <ChangeChip change24h={launch.change24h} className="shrink-0" />
      {/* RIGHT — ATH on the same eyeline as MC */}
      <div className="flex items-baseline justify-end gap-1.5 shrink-0">
        <span
          className="text-[16px] font-extrabold tabular-nums text-white leading-none"
          style={{ textShadow: "0 0 10px rgba(74,222,128,0.35)" }}
        >
          ${formatCompact(athToMcap(launch, ath))}
        </span>
        <span className="text-[10px] uppercase font-extrabold tracking-wider text-ink-500">
          ATH
        </span>
      </div>
    </div>
  );
}

/** Bonding-curve progress — sits DIRECTLY ABOVE the chart. A label +
 *  thin green fill toward the $69K graduation + a % tag. Shares the
 *  exact value the feed card shows for the token (bondingCurvePct). */
export function BondingCurveRow({ launch }: { launch: FakeSigmaLaunch }) {
  const pct = bondingCurvePct(launch);
  return (
    <div className="flex items-center gap-2">
      <span className="shrink-0 text-[10px] uppercase font-extrabold tracking-wider text-ink-500">
        Bonding curve
      </span>
      <div className="h-1.5 flex-1 rounded-full bg-ink-800 overflow-hidden border border-ink-700/70">
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{
            width: `${pct}%`,
            background:
              "linear-gradient(90deg, rgba(34,197,94,0.9), rgba(134,239,172,0.7))",
            boxShadow: "0 0 6px rgba(74,222,128,0.45)",
          }}
        />
      </div>
      <span
        className="shrink-0 text-[10px] font-extrabold tabular-nums text-green-300 leading-none"
        style={{ textShadow: "0 0 5px rgba(74,222,128,0.55)" }}
      >
        {pct >= 100 ? "100%" : `${Math.round(pct)}%`}
      </span>
    </div>
  );
}

/** All-Time-High bar — sits DIRECTLY BELOW the chart. Holders + age
 *  meta on the left; the current-price ÷ ATH progress bar on the right. */
export function AthBar({ launch }: { launch: FakeSigmaLaunch }) {
  const ath = resolveAth(launch);
  const athPct =
    ath > 0 ? Math.min(100, Math.max(0, (launch.priceUsd / ath) * 100)) : 0;
  return (
    <div className="flex items-center gap-2">
      {/* LEFT — holders · age */}
      <div className="flex items-center gap-1.5 text-[10px] tabular-nums text-ink-400 min-w-0">
        <Users size={10} className="text-ink-500 shrink-0" />
        {formatCompact(launch.holders)}
        <span className="text-ink-600 shrink-0">·</span>
        <span className="truncate">{formatRelativeShort(launch.launchedAt)}</span>
      </div>
      {/* RIGHT — ATH progress bar */}
      <span className="ml-auto shrink-0 text-[10px] uppercase font-extrabold tracking-wider text-ink-500">
        ATH
      </span>
      <div className="w-[88px] h-1.5 rounded-full bg-ink-800 overflow-hidden border border-ink-700/70 shrink-0">
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{
            width: `${athPct}%`,
            background:
              "linear-gradient(90deg, rgba(74,222,128,0.9), rgba(74,222,128,0.55))",
            boxShadow: "0 0 6px rgba(74,222,128,0.55)",
          }}
        />
      </div>
      <span
        className="shrink-0 text-[10px] font-extrabold tabular-nums text-green-300 leading-none"
        style={{ textShadow: "0 0 5px rgba(74,222,128,0.55)" }}
      >
        {athPct.toFixed(0)}%
      </span>
    </div>
  );
}

/** Compact single-pill timeframe selector — overlaid on the chart.
 *  Tapping it CYCLES to the next timeframe (no dropdown / tab row). */
export function ChartTimeframeCycle({
  value,
  onChange,
  className,
}: {
  value: ChartRange;
  onChange: (range: ChartRange) => void;
  className?: string;
}) {
  const idx = Math.max(
    0,
    TIMEFRAME_TABS.findIndex((t) => t.id === value)
  );
  const label = TIMEFRAME_TABS[idx]?.label ?? "1D";
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onChange(TIMEFRAME_TABS[(idx + 1) % TIMEFRAME_TABS.length].id);
      }}
      aria-label={`Timeframe ${label} — tap to cycle`}
      title="Cycle timeframe"
      className={cn(
        "inline-flex items-center gap-1 h-7 pl-2.5 pr-1.5 rounded-full bg-black/70 backdrop-blur border border-ink-600 text-[10px] font-extrabold uppercase tracking-wider tabular-nums text-ink-100 hover:border-green-400/50 hover:text-white transition",
        className
      )}
    >
      {label}
      <ChevronDown size={12} className="text-ink-400" />
    </button>
  );
}

/** 24h change chip — overlaid on the top-right of the chart. */
function ChangeChip({
  change24h,
  className,
}: {
  change24h: number;
  className?: string;
}) {
  const up = change24h >= 0;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 h-7 px-2 rounded-full bg-black/70 backdrop-blur border text-[11px] font-extrabold tabular-nums",
        up ? "border-green-400/45 text-green-300" : "border-rose-400/45 text-rose-300",
        className
      )}
      style={{
        textShadow: up
          ? "0 0 6px rgba(74,222,128,0.5)"
          : "0 0 6px rgba(251,113,133,0.5)",
      }}
    >
      {up ? "↑" : "↓"} {up ? "+" : ""}
      {change24h.toFixed(1)}%
    </span>
  );
}

/** Presales: BIG raised SOL on the left + small "/ target" suffix
 *  + meta row. Right side: graduation percent + thin blue progress
 *  bar (matches the cue card / Create button blue accent). */
function PresaleFinancialBlock({ launch }: { launch: FakeSigmaLaunch }) {
  const raised = launch.raisedSol ?? 0;
  const target = launch.graduationSol;
  const pct = Math.min(100, Math.max(0, (raised / target) * 100));
  return (
    <div className="space-y-2">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-baseline gap-1.5">
            <span
              className="text-[26px] font-extrabold tabular-nums text-white leading-none"
              style={{ textShadow: "0 0 14px rgba(59,130,246,0.35)" }}
            >
              {raised.toFixed(0)}
            </span>
            <span className="text-[10px] uppercase font-extrabold tracking-wider text-blue-300">
              SOL raised
            </span>
          </div>
          <div className="mt-1.5 flex items-center gap-1.5 text-[11px] tabular-nums">
            <span
              className="inline-flex items-center gap-0.5 font-extrabold text-blue-300"
              style={{ textShadow: "0 0 5px rgba(59,130,246,0.55)" }}
            >
              Presale
            </span>
            <span className="text-ink-600">·</span>
            <span className="inline-flex items-center gap-0.5 text-ink-300">
              <span className="inline-block h-1 w-1 rounded-full bg-ink-400" />
              {formatCompact(launch.holders)}
            </span>
            <span className="text-ink-600">·</span>
            <span className="text-ink-300">
              {formatRelativeShort(launch.launchedAt)}
            </span>
          </div>
        </div>
        {/* Circular progress wheel — same pattern as the
            PresaleProgressRing in LaunchDetailModal, sized down
            to fit the rail (80px vs 100px). Per design: the
            percentage text inside the ring reads in WHITE
            (vs the modal's blue) so it pops against the dark
            rail chrome; the arc + caption stay in the presale
            blue color story. */}
        <PresaleRingRail pct={pct} target={target} />
      </div>
    </div>
  );
}

/** Small circular presale-progress ring used by the right
 *  rail's PresaleFinancialBlock. White center percentage so the
 *  number pops against the rail's dark plate; blue arc tracks
 *  the rest of the presale color story. */
function PresaleRingRail({ pct, target }: { pct: number; target: number }) {
  const size = 80;
  const strokeWidth = 7;
  const r = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * r;
  const dashOffset = circumference * (1 - pct / 100);
  return (
    <div className="shrink-0 flex flex-col items-center gap-1">
      <div
        className="relative"
        style={{ width: size, height: size }}
        aria-label={`Presale curve ${pct.toFixed(0)}% filled`}
      >
        <svg
          viewBox={`0 0 ${size} ${size}`}
          className="absolute inset-0 -rotate-90"
        >
          {/* Track */}
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="rgb(26,26,32)"
            strokeWidth={strokeWidth}
          />
          {/* Progress arc */}
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="rgb(59,130,246)"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            style={{
              transition: "stroke-dashoffset 500ms ease-out",
              filter: "drop-shadow(0 0 6px rgba(59,130,246,0.55))",
            }}
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          <span
            className="text-[20px] font-extrabold tabular-nums text-white leading-none"
            style={{ textShadow: "0 0 10px rgba(59,130,246,0.55)" }}
          >
            {pct.toFixed(0)}%
          </span>
        </div>
      </div>
      <span className="text-[9px] uppercase font-extrabold tracking-wider text-ink-500 tabular-nums">
        of {target} SOL
      </span>
    </div>
  );
}

/** Resolve all-time-high price. Same derivation LaunchCueCard
 *  uses: prefer explicit launch.athUsd; otherwise derive from
 *  priceUsd + change24h so the chip never renders blank. */
function resolveAth(launch: FakeSigmaLaunch): number {
  if (launch.athUsd && launch.athUsd > 0) return launch.athUsd;
  if (launch.priceUsd <= 0) return 0;
  if (launch.change24h >= 0) return launch.priceUsd * 1.05;
  const yesterday = launch.priceUsd / (1 + launch.change24h / 100);
  return Math.max(launch.priceUsd, yesterday * 1.15);
}

/** Convert an ATH PRICE to an approximate ATH MARKET CAP using
 *  the current market cap ÷ current price ratio (== circulating
 *  supply, assumed constant since ATH). Lets the header show
 *  "$X ATH" in market-cap terms — matches Pump.fun reference. */
function athToMcap(launch: FakeSigmaLaunch, ath: number): number {
  if (launch.priceUsd <= 0) return launch.marketCapUsd;
  return launch.marketCapUsd * (ath / launch.priceUsd);
}

/* ── DEFAULT MODE — onboarding content ────────────────────── */

function DefaultContent({ context }: { context: SharedLaunchRailContext }) {
  // Headline + subhead differ per context so each page's rail reads
  // as its own surface, not a generic "Launch on Sigma" pitch.
  // Comparison cards + HowItWorks stay identical — both pages want
  // users to know about both products.
  const headline =
    context === "presale" ? "About Sigma Presale" : "About Sigma Launchpad";
  const subhead =
    context === "presale"
      ? "Project-grade raises with locked LP at graduation. Fair launches live on /launchpad."
      : "Casual community fair launches. Project-grade raises live on /presale.";
  return (
    <div className="p-4 space-y-4">
      <header className="space-y-1">
        <h2 className="text-[16px] font-extrabold text-white leading-tight">
          {headline}
        </h2>
        <p className="text-[11px] text-ink-400 leading-snug">{subhead}</p>
      </header>

      <div className="space-y-2">
        <ComparisonCard
          icon={<Coins size={14} className="text-green-300" />}
          title="Fair Launch"
          chips={["No creation fee", `${TRADE_FEE_LABEL} trade fee`, "Grad: ~$69K MC"]}
          blurb="Anyone can launch. Atomic first buy lets the creator lock in their allocation in the same tx."
        />
        <ComparisonCard
          icon={<Flame size={14} className="text-green-300" />}
          title="Sigma Presale"
          chips={["3 SOL creation fee", "1000 SOL graduation", "10 / 21 / 69 split"]}
          blurb="Project-grade raise. Curve fills at 1000 SOL → 10% platform, 21% creator, 69% locked LP."
        />
      </div>
      <HowItWorks />
    </div>
  );
}

function ComparisonCard({
  icon,
  title,
  chips,
  blurb,
}: {
  icon: React.ReactNode;
  title: string;
  chips: string[];
  blurb: string;
}) {
  return (
    <div className="rounded-xl border border-ink-700 bg-ink-950/60 p-3 space-y-1.5">
      <div className="flex items-center gap-2">
        <span className="h-7 w-7 rounded-full inline-flex items-center justify-center bg-green-500/15 border border-green-400/40 shrink-0">
          {icon}
        </span>
        <h3 className="text-[12px] font-extrabold text-white">{title}</h3>
      </div>
      <div className="flex flex-wrap gap-1">
        {chips.map((c) => (
          <span
            key={c}
            className="px-1.5 py-0.5 rounded-md bg-white/5 border border-white/10 text-[9px] uppercase font-extrabold tracking-wider text-ink-200"
          >
            {c}
          </span>
        ))}
      </div>
      <p className="text-[11px] text-ink-300 leading-snug">{blurb}</p>
    </div>
  );
}

function HowItWorks() {
  return (
    <div className="p-3.5 space-y-2">
      <h3 className="text-[10px] uppercase font-extrabold tracking-wider text-white/85">
        How it works
      </h3>
      <ol className="space-y-1.5">
        {[
          {
            n: 1,
            t: "Fill out the launch form",
            d: "Graphic, ticker, description, socials. Mint is grinded to end in “sigma”.",
          },
          {
            n: 2,
            t: "Sign the create tx",
            d: "Wallet signs once. Fair launches support an optional atomic first buy.",
          },
          {
            n: 3,
            t: "Curve trades on the DEX",
            d: "Cue card appears across /dex with live chart + swap interface.",
          },
          {
            n: 4,
            t: "Graduate to LP",
            d: "When the curve fills, liquidity locks automatically. No rug surface.",
          },
        ].map((step) => (
          <li key={step.n} className="flex items-start gap-2.5">
            <span
              className="h-5 w-5 shrink-0 rounded-full inline-flex items-center justify-center bg-green-500/15 border border-green-400/45 text-green-200 text-[10px] font-extrabold tabular-nums"
              style={{ textShadow: "0 0 4px rgba(74,222,128,0.55)" }}
            >
              {step.n}
            </span>
            <div className="min-w-0">
              <div className="text-[11px] font-extrabold text-white leading-tight">
                {step.t}
              </div>
              <div className="text-[10px] text-ink-400 leading-snug">
                {step.d}
              </div>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ── helpers ───────────────────────────────────────────────── */

function formatCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}

function formatRelativeShort(iso: string): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const diffSec = Math.max(0, (Date.now() - t) / 1000);
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}
