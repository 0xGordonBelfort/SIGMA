"use client";

// LivePredictionCard — full-bleed snap card used inside the live-
// room PresalePanel's Predictions tab. Visual treatment intentionally
// mirrors PumpMaxCard:
//
//   1. Full-bleed background image (object-cover)
//   2. Two stacked dark gradient overlays for legibility
//   3. Mid-card SVG sparkline (transparent fill, green stroke, soft
//      green area gradient under the line) — same colors + opacity
//      tier as PumpMaxCard's chart
//   4. Bottom content block: question + Yes/No prices + volume +
//      Bet Yes / Bet No buttons
//
// Whole-card tap (excluding the action buttons) fires `onPin`. The
// "pinned" visual state is owned by the parent so the same card
// reads as active across mounts. Bet buttons open
// <PredictionBetModal /> which posts to /api/prediction-markets/
// bet and returns the updated outcomes; the card overrides its
// displayed prices from that response (no refetch needed) and
// flashes a brief success banner.

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Loader2, Pin, TrendingUp } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  PredictionBetModal,
  type BetSuccessOutcome,
} from "./PredictionBetModal";
import {
  firstNewsItem,
  formatNewsAge,
  newspaperIconForSource,
} from "./mockNews";

export type LiveMarketType =
  | "BINARY"
  | "MULTI_OUTCOME"
  | "CRYPTO_MICRO"
  | "SPORTS";

export interface LivePredictionCardOutcome {
  id: string;
  label: string;
  /** Decimal serialized as a string (0..1). */
  currentPrice: string;
  /** Sports-only — null for everything else. Populated by the
   *  server's toCardData mapper for SPORTS markets. */
  sportsTeamName?: string | null;
  sportsTeamLogoUrl?: string | null;
  sportsTeamColorHex?: string | null;
}

export interface CardTraderPreview {
  username: string;
  avatarUrl: string | null;
  side: "YES" | "NO";
  stakeUsdc: string;
  pnlPct: number;
}

export interface CardActivityPreview {
  username: string;
  avatarUrl: string | null;
  side: "YES" | "NO";
  stakeUsdc: string;
  createdAt: string;
}

export interface CardChartPoint {
  /** ISO timestamp. */
  t: string;
  /** Price 0..1 as a decimal string. */
  price: string;
}

export interface CardChartSeries {
  outcomeId: string;
  label: string;
  order: number;
  points: CardChartPoint[];
}

export interface LivePredictionCardData {
  id: string;
  slug: string;
  question: string;
  imageUrl: string | null;
  category: string;
  /** Layout discriminator — see PredictionMarketType in
   *  prisma/schema.prisma. The card switches its outcomes block
   *  based on this value. */
  marketType: LiveMarketType;
  closesAt: string;
  volumeUsdc: string;
  liquidityUsdc: string | null;
  /** For BINARY: exactly two outcomes (Yes, No).
   *  For MULTI_OUTCOME: N outcomes sorted by order.
   *  For SPORTS: exactly two outcomes, each with sports* fields.
   *  For CRYPTO_MICRO: exactly two (Up, Down). */
  outcomes: LivePredictionCardOutcome[];
  /** Top 2 traders by total stake on this market. Bundled into the
   *  /open response so the card renders the mini leaderboard
   *  without a per-card fetch. Empty until first bets land. */
  topTraders?: CardTraderPreview[];
  /** Most-recent 3 bets on this market. Same bundling rationale
   *  as topTraders — drives the card's recent-activity strip. */
  recentActivity?: CardActivityPreview[];
  /** Time-series price snapshots, one entry per outcome (sorted
   *  by outcome order). BINARY/SPORTS/CRYPTO_MICRO render only
   *  the FIRST entry as a single line. MULTI_OUTCOME renders all
   *  entries as color-coded lines (capped at the palette length
   *  in the chart component). When empty, the card falls back to
   *  its procedural sparkline so brand-new markets still render. */
  chartSeries?: CardChartSeries[];
}

export interface LivePredictionCardProps {
  market: LivePredictionCardData;
  /** True when this market is currently pinned to the live room.
   *  Drives the "Pinned" tag in the top-right corner. */
  pinned?: boolean;
  /** Whole-card tap (anywhere except the action buttons). Used by
   *  the parent to toggle the pinned-prediction state in
   *  AudioSpaceLayout. */
  onPin?: (marketId: string) => void;
}

export function LivePredictionCard({
  market,
  pinned,
  onPin,
}: LivePredictionCardProps) {
  // Local outcome state — initialized from props, overridden by the
  // server's response after a successful bet. Reset whenever the
  // parent passes a fresh market id (e.g. the feed swaps in a
  // different card) so we don't pin a stale override on a different
  // market. We compare by id (not reference) since the parent may
  // create new array instances on each refetch.
  const [localOutcomes, setLocalOutcomes] = useState<
    LivePredictionCardOutcome[] | null
  >(null);
  const lastSyncedMarketIdRef = useRef<string>(market.id);
  useEffect(() => {
    if (lastSyncedMarketIdRef.current !== market.id) {
      lastSyncedMarketIdRef.current = market.id;
      setLocalOutcomes(null);
    }
  }, [market.id]);

  const effectiveOutcomes = localOutcomes ?? market.outcomes;
  const [yes, no] = effectiveOutcomes;
  const yesPct = pricePct(yes?.currentPrice);
  const noPct = pricePct(no?.currentPrice);

  // Modal state — which outcome (if any) has its bet sheet open.
  // null = modal closed. We don't conditionally mount the modal
  // itself; it owns its own open prop so animation can smooth in.
  const [betOutcomeId, setBetOutcomeId] = useState<string | null>(null);
  const openOutcome = useMemo(() => {
    if (!betOutcomeId) return null;
    return effectiveOutcomes.find((o) => o.id === betOutcomeId) ?? null;
  }, [betOutcomeId, effectiveOutcomes]);

  // Success banner — transient confirmation rendered above the
  // outcome chips for ~2s after a successful bet. Auto-dismisses
  // via a timer so the user doesn't have to tap anywhere; ref'd
  // so we can clear on unmount and on a follow-up bet.
  const [successBanner, setSuccessBanner] = useState<{
    stake: number;
    shares: number;
    outcomeLabel: string;
  } | null>(null);
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    };
  }, []);

  function applyBetSuccess(updatedOutcomes: BetSuccessOutcome[], extras: {
    stake: number;
    shares: number;
    outcomeLabel: string;
  }) {
    // Server returns full outcome rows — merge by id so a future
    // multi-outcome response doesn't accidentally drop unrelated
    // outcomes from our local view.
    const byId = new Map(updatedOutcomes.map((o) => [o.id, o]));
    setLocalOutcomes(
      effectiveOutcomes.map((o) => {
        const next = byId.get(o.id);
        return next
          ? {
              id: next.id,
              label: next.label,
              currentPrice: next.currentPrice,
            }
          : o;
      })
    );
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    setSuccessBanner(extras);
    bannerTimerRef.current = setTimeout(() => {
      setSuccessBanner(null);
    }, 2400);
  }

  // Deterministic sparkline path so the chart shape stays stable
  // across re-renders for a given market. Same green palette as
  // PumpMaxCard's chart so the two cards read as a family.
  // Real-snapshot sparkline when we have ≥2 chart points; otherwise
  // fall back to the procedural seed so brand-new markets still
  // render a curve. Returns one path per outcome line PLUS the
  // shared projection helpers so the activity markers can
  // re-project onto the same coordinate system.
  const chartProjection = useMemo(
    () =>
      buildCardChartProjection(
        market.id,
        market.marketType,
        market.chartSeries,
        market.recentActivity
      ),
    [
      market.id,
      market.marketType,
      market.chartSeries,
      market.recentActivity,
    ]
  );

  return (
    <article
      // The wrapper is a button-like surface for the tap-to-pin
      // gesture, but we render as <article> + onClick so screen
      // readers don't announce the entire card as a single button
      // (the inner Bet Yes / Bet No buttons are the real
      // interactive nodes).
      onClick={() => onPin?.(market.id)}
      className={cn(
        "snap-start snap-always relative h-full w-full overflow-hidden bg-black cursor-pointer select-none",
        // No focus ring on the article itself — the Bet buttons
        // carry the focus affordance for keyboard users.
        pinned && "ring-2 ring-green-400/55"
      )}
      aria-label={`Prediction market: ${market.question}. Tap to ${
        pinned ? "unpin" : "pin"
      } to the live room.`}
    >
      {/* ─── Hero image — full-bleed ─────────────────────────── */}
      {market.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={market.imageUrl}
          alt=""
          aria-hidden
          className="absolute inset-0 w-full h-full object-cover"
          draggable={false}
        />
      ) : (
        // Fallback: subtle radial wash + icon so cards without
        // images still read as a market and not a blank tile.
        <div
          className="absolute inset-0 flex items-center justify-center text-white/10"
          style={{
            background:
              "radial-gradient(circle at 50% 35%, rgba(74, 222, 128, 0.18), rgba(0,0,0,0.95))",
          }}
          aria-hidden
        >
          <TrendingUp size={96} />
        </div>
      )}

      {/* ─── Dark gradient overlays — match PumpMaxCard exactly */}
      <div className="absolute inset-0 bg-gradient-to-b from-black/15 via-transparent to-transparent pointer-events-none" />
      <div className="absolute inset-x-0 bottom-0 h-[78%] bg-gradient-to-b from-transparent via-black/70 to-black/95 pointer-events-none" />

      {/* ─── Sparkline chart overlay ────────────────────────────
          Same shape, palette, and opacity as PumpMaxCard's chart:
          transparent SVG canvas, soft green area gradient under
          the line, crisp non-scaling 2.5px green stroke on top.
          Activity markers (slice 3C) overlay the chart at full
          opacity — only the line + fill are faded via the inner
          <g opacity=0.55>, so the PFP+stake markers read clearly
          against the hero image regardless of how busy the
          backdrop is. */}
      <div
        className="absolute inset-x-0 top-1/2 -translate-y-1/2 pointer-events-none"
        aria-hidden
      >
        <svg
          viewBox="0 0 1000 240"
          preserveAspectRatio="none"
          className="w-full h-56 lg:h-72"
        >
          <defs>
            <linearGradient
              id={`pred-chart-fill-${market.id}`}
              x1="0"
              x2="0"
              y1="0"
              y2="1"
            >
              <stop offset="0%" stopColor="#22c55e" stopOpacity="0.55" />
              <stop offset="100%" stopColor="#22c55e" stopOpacity="0" />
            </linearGradient>
          </defs>
          {/* Faded chart layer — single line for BINARY/SPORTS/
              CRYPTO_MICRO, multi-line for MULTI_OUTCOME. The
              first path also gets the soft green area fill;
              subsequent lines are drawn line-only so the chart
              area doesn't darken proportionally with the line
              count. Live end-dot on each line so the user sees
              where each outcome currently sits. */}
          <g opacity={0.7}>
            {chartProjection.lines.map((line, i) => {
              const isFirst = i === 0;
              const last = line.points[line.points.length - 1];
              return (
                <g key={line.outcomeId}>
                  {isFirst && (
                    <path
                      d={`${line.path} L 1000 240 L 0 240 Z`}
                      fill={`url(#pred-chart-fill-${market.id})`}
                    />
                  )}
                  <path
                    d={line.path}
                    fill="none"
                    stroke={line.color}
                    strokeWidth={2.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                  {last && (
                    <circle
                      cx={last.x}
                      cy={last.y}
                      r={4}
                      fill={line.color}
                    >
                      <animate
                        attributeName="r"
                        values="4;6;4"
                        dur="1.8s"
                        repeatCount="indefinite"
                      />
                    </circle>
                  )}
                </g>
              );
            })}
          </g>
          {/* Full-opacity activity markers — slice 3C/3E.
              When real chart data is available, markers project
              onto the curve at (createdAt, priceAtBet). When the
              market has no snapshots yet (procedural fallback),
              markers fall back to the index-based positioning
              from 3C. */}
          {(market.recentActivity ?? [])
            .slice(0, 3)
            .map((a, i, arr) => {
              const realPos = chartProjection.markerPositions[i];
              const fallback = computeCardMarkerPositions(arr.length)[i];
              const x = realPos ? realPos.x : fallback.x;
              const fy = realPos
                ? realPos.y
                : fallback.y + hashOffset(a.username);
              const sideColor =
                a.side === "YES" ? "#22c55e" : "#f87171";
              const isNewest = i === 0;
              return (
                <g key={`${a.username}-${a.createdAt}-${i}`}>
                  {/* Outer halo — only on newest, pulses to draw
                      the eye to the most recent action. */}
                  {isNewest && (
                    <circle
                      cx={x}
                      cy={fy}
                      r={16}
                      fill={sideColor}
                      opacity={0.18}
                    >
                      <animate
                        attributeName="r"
                        values="14;22;14"
                        dur="1.8s"
                        repeatCount="indefinite"
                      />
                      <animate
                        attributeName="opacity"
                        values="0.28;0.05;0.28"
                        dur="1.8s"
                        repeatCount="indefinite"
                      />
                    </circle>
                  )}
                  <circle
                    cx={x}
                    cy={fy}
                    r={9}
                    fill="#0f172a"
                    stroke={sideColor}
                    strokeWidth={2}
                  />
                  <text
                    x={x}
                    y={fy + 3}
                    fontSize={8}
                    fontWeight={700}
                    fill="white"
                    textAnchor="middle"
                    fontFamily="system-ui, sans-serif"
                  >
                    {(a.username[0] ?? "?").toUpperCase()}
                  </text>
                  {/* Stake pill — sits to the right of the avatar
                      so it doesn't crowd the curve below. */}
                  <rect
                    x={x + 12}
                    y={fy - 9}
                    width={42}
                    height={14}
                    rx={3}
                    fill="rgba(0,0,0,0.88)"
                    stroke={sideColor}
                    strokeWidth={0.5}
                  />
                  <text
                    x={x + 33}
                    y={fy + 1}
                    fontSize={9}
                    fontWeight={700}
                    fill={sideColor}
                    textAnchor="middle"
                    fontFamily="system-ui, sans-serif"
                  >
                    +{formatStakeShort(a.stakeUsdc)}
                  </text>
                </g>
              );
            })}
        </svg>
      </div>

      {/* ─── Top chrome — category pill + LIVE pulse + pinned marker
          LIVE = the market is OPEN and closesAt is still in the
          future. Mirrors the established X / Twitch / Polymarket
          convention: red dot pulse on active streams. */}
      <div className="absolute z-10 top-3 left-3 right-3 flex items-start justify-between gap-2 pointer-events-none">
        <div className="flex items-center gap-1.5">
          <span
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/60 backdrop-blur-md border border-white/30 text-white text-[11px] font-bold tracking-wider"
            style={{
              textShadow: "0 0 6px rgba(74, 222, 128, 0.5)",
            }}
          >
            {formatCategory(market.category)}
          </span>
          <LivePulseDot closesAt={market.closesAt} />
        </div>
        {pinned && (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-green-500/25 border border-green-400 text-green-100 text-[10px] uppercase font-extrabold tracking-wider">
            <Pin size={10} />
            Pinned
          </span>
        )}
      </div>

      {/* ─── Bottom content block ──────────────────────────────
          Sits inside the dark gradient. `relative z-10` lifts it
          above the chart SVG (which is non-interactive but
          stacks visually). The whole block is wrapped in
          pointer-events-auto so taps on the question / stats
          still trigger the article's onPin gesture, but the Bet
          buttons stopPropagation themselves below. */}
      <div className="absolute z-10 inset-x-0 bottom-0 px-4 pb-4 pt-3 flex flex-col gap-3">
        <h3 className="text-[17px] font-extrabold leading-snug text-white">
          {market.question}
        </h3>

        {/* Outcome block — dispatched on marketType. Each variant
            keeps the same outer shape (gap-3 stack) so the rest
            of the card chrome (question above + stats below)
            stays consistent across types. */}
        {market.marketType === "MULTI_OUTCOME" ? (
          <MultiOutcomeBlock outcomes={effectiveOutcomes} />
        ) : market.marketType === "SPORTS" ? (
          <SportsOutcomesBlock
            outcomes={effectiveOutcomes}
            onBet={(o) => setBetOutcomeId(o.id)}
          />
        ) : market.marketType === "CRYPTO_MICRO" ? (
          <CryptoMicroBlock outcomes={effectiveOutcomes} />
        ) : (
          // BINARY (default) — Yes/No chips + Bet Yes / Bet No
          <>
            <div className="grid grid-cols-2 gap-2">
              <OutcomeChip
                label={yes?.label ?? "Yes"}
                pct={yesPct}
                tone="yes"
              />
              <OutcomeChip
                label={no?.label ?? "No"}
                pct={noPct}
                tone="no"
              />
            </div>
          </>
        )}

        <div className="flex items-center justify-between text-[11px] text-white/80 tabular-nums">
          <span>
            <span className="text-white/55 mr-1.5">Volume</span>
            <span className="font-bold">{formatUsdc(market.volumeUsdc)}</span>
          </span>
          <span>
            <span className="text-white/55 mr-1.5">Closes</span>
            <span className="font-bold">
              {formatTimeRemaining(market.closesAt)}
            </span>
          </span>
        </div>

        {/* Success banner — slides in for ~2.4s after a successful
            bet, then auto-dismisses. Reads as a green chip above
            the action buttons so the user gets confirmation
            without losing the rest of the card. */}
        {successBanner && (
          <div className="rounded-lg border border-green-500/45 bg-green-500/15 px-2.5 py-1.5 text-[11px] text-green-200 inline-flex items-center gap-1.5">
            <Check size={12} />
            <span className="font-bold">
              Bet placed — ${successBanner.stake.toLocaleString()} on{" "}
              {successBanner.outcomeLabel} for{" "}
              {successBanner.shares.toFixed(2)} shares.
            </span>
          </div>
        )}

        {/* Bet buttons — BINARY only. Other types either route to
            the right rail / detail (MULTI_OUTCOME) or have their
            own inline UI (SPORTS handles trade per-team via
            SportsOutcomesBlock above; CRYPTO_MICRO is disabled
            until slice 2F). */}
        {market.marketType === "BINARY" && (
          <div className="grid grid-cols-2 gap-2">
            <BetButton
              tone="yes"
              label={`Bet Yes ${yesPct}%`}
              onClick={(e) => {
                e.stopPropagation();
                if (yes?.id) setBetOutcomeId(yes.id);
              }}
            />
            <BetButton
              tone="no"
              label={`Bet No ${noPct}%`}
              onClick={(e) => {
                e.stopPropagation();
                if (no?.id) setBetOutcomeId(no.id);
              }}
            />
          </div>
        )}

        {/* ─── News snippet — BINARY markets only ─────────────
            Single line of source-attributed news pulled from the
            same mockNews module that powers the right-rail
            detail-mode news feed. Polymarket-style: source chip
            + source name + age + one-line headline.
            Hidden for non-binary types (their dense chrome
            doesn't need news on the card; the right rail handles
            it). */}
        {market.marketType === "BINARY" && (
          <CardNewsSnippet category={market.category} />
        )}

        {/* ─── Density block: top traders + recent activity ────
            Drives the Polymarket-style 'this card is alive' feel
            without a per-card fetch (the /open API bundles both
            previews into the card data). Rendered as a single
            translucent plate so the rows sit on a clean dark
            base even when the image behind the card is bright.
            Hidden when both lists are empty so brand-new markets
            (no bets yet) don't surface an empty block. */}
        {(market.topTraders?.length || market.recentActivity?.length) ? (
          <DensityBlock
            topTraders={market.topTraders ?? []}
            recentActivity={market.recentActivity ?? []}
          />
        ) : null}
      </div>

      {/* Bet modal — portalled to document.body so it escapes the
          live-room frame's containing-block. Only renders something
          when an outcome is selected; the open boolean drives the
          fade/scale animation inside the modal. */}
      {openOutcome && (
        <PredictionBetModal
          open={!!betOutcomeId}
          marketId={market.id}
          question={market.question}
          outcome={openOutcome}
          onClose={() => setBetOutcomeId(null)}
          onSuccess={(result) => {
            applyBetSuccess(result.market.outcomes, {
              stake: result.stakeUsdc,
              shares: result.shares,
              outcomeLabel: openOutcome.label,
            });
          }}
        />
      )}
    </article>
  );
}

/* ── Building blocks ─────────────────────────────────────────── */

function OutcomeChip({
  label,
  pct,
  tone,
}: {
  label: string;
  pct: number;
  tone: "yes" | "no";
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-xl border px-3 py-2",
        tone === "yes"
          ? "bg-green-500/12 border-green-500/40"
          : "bg-red-500/12 border-red-500/40"
      )}
    >
      <span
        className={cn(
          "text-[22px] font-extrabold leading-none tabular-nums",
          tone === "yes" ? "text-green-300" : "text-red-300"
        )}
      >
        {pct}%
      </span>
      <span className="mt-1 text-[10px] uppercase tracking-wider text-white/90 font-bold">
        {label}
      </span>
    </div>
  );
}

/** Single-line news snippet for BINARY cue cards. Source chip +
 *  source name + age + truncated headline. Reads as one tight
 *  row beneath the bet buttons so the card surfaces "what's
 *  driving this market right now" without crowding the density
 *  block below. Mock data per category — slot drops in real
 *  pipeline data when it ships. */
function CardNewsSnippet({ category }: { category: string }) {
  const item = firstNewsItem(category);
  if (!item) return null;
  return (
    <div className="flex items-center gap-2 px-1">
      <span
        className={cn(
          "shrink-0 inline-flex items-center justify-center h-4 w-4 rounded-sm text-[8px] font-extrabold leading-none",
          newspaperIconForSource(item.source)
        )}
      >
        {item.source.slice(0, 1)}
      </span>
      <span className="text-[10px] text-white/70 font-bold shrink-0">
        {item.source}
      </span>
      <span className="text-[10px] text-white/40 shrink-0">·</span>
      <span className="text-[10px] text-white/40 shrink-0">
        {formatNewsAge(item.ageHours)}
      </span>
      <span className="text-[11px] text-white/90 truncate flex-1 min-w-0">
        {item.headline}
      </span>
    </div>
  );
}

/** Top traders mini + recent activity strip — the density block
 *  beneath the action buttons on every cue card. Renders as a
 *  single translucent plate so the rows sit on a clean dark base
 *  even on bright hero images. Each row is intentionally compact
 *  (10-11px font, 14px avatars) to fit two or three lines without
 *  blowing out the card's footer. */
function DensityBlock({
  topTraders,
  recentActivity,
}: {
  topTraders: CardTraderPreview[];
  recentActivity: CardActivityPreview[];
}) {
  return (
    <div className="rounded-lg bg-black/55 backdrop-blur-sm border border-white/8 px-2.5 py-2 space-y-2">
      {topTraders.length > 0 && (
        <div className="space-y-1">
          <div className="text-[9px] uppercase font-extrabold tracking-wider text-white/55">
            Top traders
          </div>
          <div className="space-y-1">
            {topTraders.map((t) => (
              <TraderRow key={t.username} trader={t} />
            ))}
          </div>
        </div>
      )}
      {recentActivity.length > 0 && (
        <div className="space-y-1">
          <div className="text-[9px] uppercase font-extrabold tracking-wider text-white/55">
            Recent
          </div>
          <div className="space-y-1">
            {recentActivity.map((a, i) => (
              <ActivityRow key={`${a.username}-${a.createdAt}-${i}`} item={a} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function TraderRow({ trader }: { trader: CardTraderPreview }) {
  const negative = trader.pnlPct < 0;
  const sign = trader.pnlPct >= 0 ? "+" : "";
  return (
    <div className="flex items-center gap-1.5 text-[10px]">
      <MiniAvatar username={trader.username} avatarUrl={trader.avatarUrl} />
      <span className="font-bold text-white truncate flex-1 min-w-0">
        @{trader.username}
      </span>
      <span
        className={cn(
          "text-[8px] uppercase font-extrabold tracking-wider px-1 py-px rounded",
          trader.side === "YES"
            ? "bg-green-500/25 text-green-300"
            : "bg-red-500/25 text-red-300"
        )}
      >
        {trader.side}
      </span>
      <span className="font-bold text-white tabular-nums w-12 text-right">
        {formatUsdc(trader.stakeUsdc)}
      </span>
      <span
        className={cn(
          "tabular-nums font-bold w-10 text-right",
          negative ? "text-red-300" : "text-green-300"
        )}
      >
        {sign}
        {trader.pnlPct.toFixed(0)}%
      </span>
    </div>
  );
}

function ActivityRow({ item }: { item: CardActivityPreview }) {
  return (
    <div className="flex items-center gap-1.5 text-[10px]">
      <MiniAvatar username={item.username} avatarUrl={item.avatarUrl} />
      <span className="font-bold text-white truncate flex-1 min-w-0">
        @{item.username}
      </span>
      <span
        className={cn(
          "tabular-nums font-bold",
          item.side === "YES" ? "text-green-300" : "text-red-300"
        )}
      >
        {formatUsdc(item.stakeUsdc)} {item.side}
      </span>
      <span className="text-white/45 tabular-nums w-8 text-right">
        {formatRelative(item.createdAt)}
      </span>
    </div>
  );
}

/** 14px avatar — uses the real image when present, falls back to
 *  a side-neutral monogram disc. Tighter than the avatars in the
 *  right-rail activity stream (18px) because card real estate is
 *  scarcer. */
function MiniAvatar({
  username,
  avatarUrl,
}: {
  username: string;
  avatarUrl: string | null;
}) {
  if (avatarUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={avatarUrl}
        alt=""
        aria-hidden
        className="h-3.5 w-3.5 shrink-0 rounded-full object-cover bg-ink-900"
      />
    );
  }
  const initial = (username[0] ?? "?").toUpperCase();
  return (
    <span className="h-3.5 w-3.5 shrink-0 rounded-full bg-ink-700 border border-ink-600 inline-flex items-center justify-center text-[8px] font-bold text-ink-200">
      {initial}
    </span>
  );
}

function formatRelative(iso: string): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "—";
  const diff = Date.now() - t;
  if (diff < 60_000) return "now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  return `${Math.floor(diff / 86_400_000)}d`;
}

// 6-color palette matching the spec's trader-highlight cap. Order
// matters: index 0 (binary YES / multi-outcome leader) gets emerald
// to stay on brand with the rest of the green-themed chrome.
const CARD_LINE_COLORS = [
  "#22c55e",
  "#f87171",
  "#fbbf24",
  "#a78bfa",
  "#22d3ee",
  "#f472b6",
] as const;

interface CardChartLine {
  outcomeId: string;
  label: string;
  color: string;
  path: string;
  points: Array<{ x: number; y: number }>;
}

/** Builds N line paths + projected positions for the activity
 *  markers, all in the shared viewBox 1000×240. BINARY/SPORTS/
 *  CRYPTO_MICRO render only the first line; MULTI_OUTCOME renders
 *  up to CARD_LINE_COLORS.length lines (capped at 6 for visual
 *  clarity). Empty series falls back to a single procedural line. */
function buildCardChartProjection(
  marketId: string,
  marketType: LiveMarketType,
  seriesArr: CardChartSeries[] | undefined,
  activity: CardActivityPreview[] | undefined
): {
  lines: CardChartLine[];
  markerPositions: Array<{ x: number; y: number }>;
} {
  const VIEW_W = 1000;
  const VIEW_H = 240;
  const activityList = (activity ?? []).slice(0, 3);

  // Which series count to draw. Multi-outcome shows all (capped);
  // every other type shows only the first.
  const all = seriesArr ?? [];
  const visible =
    marketType === "MULTI_OUTCOME"
      ? all.slice(0, CARD_LINE_COLORS.length)
      : all.slice(0, 1);

  // Hands-up case: no real points anywhere → procedural fallback.
  const totalPoints = visible.reduce(
    (sum, s) => sum + s.points.length,
    0
  );
  if (totalPoints < 2) {
    return {
      lines: [
        {
          outcomeId: "fallback",
          label: "",
          color: CARD_LINE_COLORS[0],
          path: generateSparkline(marketId, 56, VIEW_W, VIEW_H),
          points: [],
        },
      ],
      markerPositions: [],
    };
  }

  // Shared X domain across all visible series + any activity
  // timestamps that landed past the latest snapshot.
  let minT = Infinity;
  let maxT = -Infinity;
  for (const s of visible) {
    for (const p of s.points) {
      const t = new Date(p.t).getTime();
      if (Number.isFinite(t)) {
        if (t < minT) minT = t;
        if (t > maxT) maxT = t;
      }
    }
  }
  for (const a of activityList) {
    const t = new Date(a.createdAt).getTime();
    if (Number.isFinite(t)) {
      if (t < minT) minT = t;
      if (t > maxT) maxT = t;
    }
  }
  if (!Number.isFinite(minT) || !Number.isFinite(maxT)) {
    return {
      lines: [
        {
          outcomeId: "fallback",
          label: "",
          color: CARD_LINE_COLORS[0],
          path: generateSparkline(marketId, 56, VIEW_W, VIEW_H),
          points: [],
        },
      ],
      markerPositions: [],
    };
  }
  if (minT === maxT) maxT = minT + 1;

  const projectX = (t: number) =>
    ((t - minT) / (maxT - minT)) * VIEW_W;
  const projectY = (p: number) => {
    const clamped = Math.max(0, Math.min(1, p));
    return (1 - clamped) * VIEW_H;
  };

  const lines: CardChartLine[] = visible.map((s, i) => {
    const projectedPoints = s.points.map((pt) => {
      const t = new Date(pt.t).getTime();
      const p = Number(pt.price);
      return {
        x: Number.isFinite(t) ? projectX(t) : 0,
        y: Number.isFinite(p) ? projectY(p) : VIEW_H / 2,
      };
    });
    const path = projectedPoints.length
      ? projectedPoints
          .map(
            (pt, j) =>
              `${j === 0 ? "M" : "L"} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`
          )
          .join(" ")
      : "";
    return {
      outcomeId: s.outcomeId,
      label: s.label,
      color: CARD_LINE_COLORS[i] ?? CARD_LINE_COLORS[0],
      path,
      points: projectedPoints,
    };
  });

  // Marker Y comes from the FIRST line's series at the nearest
  // timestamp (markers sit on the leader's curve). The X comes
  // from projecting their createdAt onto the shared domain. Fresh
  // bets that landed after the latest snapshot get pinned just
  // inside the right edge so they don't fall off the canvas.
  const firstLinePoints = visible[0]?.points ?? [];
  const markerPositions = activityList.map((a) => {
    const t = new Date(a.createdAt).getTime();
    const x = Number.isFinite(t)
      ? Math.max(20, Math.min(VIEW_W - 20, projectX(t)))
      : VIEW_W * 0.85;
    const nearest =
      firstLinePoints.find(
        (pt) => Math.abs(new Date(pt.t).getTime() - t) < 1000
      )?.price ??
      firstLinePoints[firstLinePoints.length - 1]?.price ??
      "0.5";
    const y = projectY(Number(nearest));
    return { x, y };
  });

  return { lines, markerPositions };
}

/** Compact stake label for chart markers — `+$5K` rather than
 *  `+$5000` so the pill stays narrow at small viewBox scale. */
function formatStakeShort(value: string): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return "$0";
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${Math.round(n)}`;
}

/** Marker X positions inside the card's 1000×240 viewBox. Newest
 *  marker (index 0) sits at ~85% width; older markers stack to
 *  the left at evenly-spaced beats. Single-marker case parks at
 *  85% so it doesn't look randomly placed. */
function computeCardMarkerPositions(count: number): Array<{ x: number; y: number }> {
  if (count <= 0) return [];
  if (count === 1) return [{ x: 850, y: 120 }];
  const positions: Array<{ x: number; y: number }> = [];
  // Newest at index 0 → rightmost. Last index → leftmost. Span
  // ~60% of the viewBox width.
  const xStart = 350;
  const xEnd = 870;
  for (let i = 0; i < count; i++) {
    const t = i / Math.max(1, count - 1);
    // Reverse so index 0 (newest) lands at xEnd.
    const x = xEnd - (xEnd - xStart) * t;
    positions.push({ x, y: 120 });
  }
  return positions;
}

/** Tiny username-hash → Y offset so co-located markers don't sit
 *  on a perfect horizontal line. Range: -45..+45 px in the
 *  240-height viewBox. */
function hashOffset(username: string): number {
  let h = 0;
  for (let i = 0; i < username.length; i++) {
    h = (h * 31 + username.charCodeAt(i)) >>> 0;
  }
  return ((h % 90) - 45);
}

/** Vertical outcome list for MULTI_OUTCOME markets. Each row:
 *  small color swatch (matching the chart's per-outcome line color)
 *  + label + horizontal share bar + big percent on the right.
 *  Polymarket-reference: this is the Eurovision-style vertical
 *  list. No inline bet buttons — multi-outcome trade happens in
 *  the right rail or detail modal where there's room. */
function MultiOutcomeBlock({
  outcomes,
}: {
  outcomes: LivePredictionCardOutcome[];
}) {
  const palette = ["#22c55e", "#f87171", "#fbbf24", "#a78bfa", "#22d3ee", "#f472b6"];
  const sorted = [...outcomes].sort(
    (a, b) => Number(b.currentPrice) - Number(a.currentPrice)
  );
  return (
    <div className="space-y-1.5">
      {sorted.slice(0, 5).map((o, i) => {
        const pct = pricePct(o.currentPrice);
        return (
          <div key={o.id} className="flex items-center gap-2">
            <span
              className="inline-block h-1.5 w-3 rounded-sm shrink-0"
              style={{ backgroundColor: palette[i % palette.length] }}
            />
            <span className="flex-1 min-w-0 truncate text-[12px] font-bold text-white">
              {o.label}
            </span>
            <div className="w-16 h-1.5 rounded-full bg-white/10 overflow-hidden shrink-0">
              <div
                className="h-full"
                style={{
                  width: `${pct}%`,
                  backgroundColor: palette[i % palette.length],
                }}
              />
            </div>
            <span className="text-[12px] font-bold text-white tabular-nums w-8 text-right">
              {pct}%
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** Two team-styled buttons for SPORTS markets. Uses the outcome's
 *  sportsTeamColorHex (when present) to tint the button + ring;
 *  falls back to neutral red/blue when missing. Each button is
 *  the trade trigger for that team — same modal path as BINARY.
 *  Sub-markets (Spread + Total) render below the team buttons
 *  as read-only chips for slice 3F — real betting on sub-markets
 *  is a follow-up that needs schema for sub-market outcomes. */
function SportsOutcomesBlock({
  outcomes,
  onBet,
}: {
  outcomes: LivePredictionCardOutcome[];
  onBet: (outcome: LivePredictionCardOutcome) => void;
}) {
  // Sub-market mock values — derived from the team color so each
  // sports card gets a coherent (if deterministic) sub-market
  // display. Real values land when the SportsSubMarket schema
  // ships in a follow-up; for now this lets the card surface the
  // Spread/Total affordance Polymarket-style without dummy hand-
  // wiring per market.
  const subMarkets = useMemo(
    () => deriveMockSportsSubMarkets(outcomes),
    [outcomes]
  );

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        {outcomes.slice(0, 2).map((o) => {
          const pct = pricePct(o.currentPrice);
          const color = o.sportsTeamColorHex ?? "#94a3b8";
          return (
            <button
              key={o.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onBet(o);
              }}
              className="h-14 rounded-xl border-2 text-white font-extrabold uppercase tracking-wider transition flex flex-col items-center justify-center gap-0.5 hover:brightness-125"
              style={{
                borderColor: color,
                backgroundColor: `${color}30`,
              }}
            >
              <span className="text-[12px] truncate max-w-full px-2">
                {o.sportsTeamName ?? o.label}
              </span>
              <span className="text-[10px] tabular-nums opacity-80">
                {pct}%
              </span>
            </button>
          );
        })}
      </div>

      {/* Spread + Total sub-markets — Polymarket-style chip pair.
          Read-only for slice 3F; real per-side betting needs a
          SportsSubMarket schema addition. */}
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-lg bg-black/40 backdrop-blur-sm border border-white/10 px-2 py-1.5">
          <div className="text-[9px] uppercase tracking-wider text-white/55 font-bold">
            Spread
          </div>
          <div className="flex items-center justify-between text-[11px] font-bold text-white mt-0.5 tabular-nums">
            <span className="truncate">{subMarkets.spread.away}</span>
            <span className="truncate text-right">
              {subMarkets.spread.home}
            </span>
          </div>
        </div>
        <div className="rounded-lg bg-black/40 backdrop-blur-sm border border-white/10 px-2 py-1.5">
          <div className="text-[9px] uppercase tracking-wider text-white/55 font-bold">
            Total
          </div>
          <div className="flex items-center justify-between text-[11px] font-bold text-white mt-0.5 tabular-nums">
            <span>O {subMarkets.total}</span>
            <span>U {subMarkets.total}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Deterministic mock spread + total values keyed off the team
 *  short codes. Returns sub-market values that LOOK plausible
 *  (Pistons +3.5 / Cavaliers -3.5, total 201.5) so the chip
 *  pair has content during design review. Real values land when
 *  the SportsSubMarket schema ships. */
function deriveMockSportsSubMarkets(outcomes: LivePredictionCardOutcome[]): {
  spread: { away: string; home: string };
  total: string;
} {
  const a = outcomes[0];
  const b = outcomes[1];
  if (!a || !b) {
    return { spread: { away: "—", home: "—" }, total: "—" };
  }
  // Spread sized off the price gap — wider gap = bigger spread.
  const gap = Math.abs(
    Number(a.currentPrice) - Number(b.currentPrice)
  );
  const spreadPts = Math.max(1.5, Math.round(gap * 30) / 2);
  // Direction: favorite (lower price for the underdog convention
  // is reversed here — higher YES probability = favorite).
  const aIsFavorite = Number(a.currentPrice) >= Number(b.currentPrice);
  const teamA = (a.sportsTeamName ?? a.label).slice(0, 3).toUpperCase();
  const teamB = (b.sportsTeamName ?? b.label).slice(0, 3).toUpperCase();
  return {
    spread: aIsFavorite
      ? { away: `${teamA} -${spreadPts}`, home: `${teamB} +${spreadPts}` }
      : { away: `${teamA} +${spreadPts}`, home: `${teamB} -${spreadPts}` },
    // Total — fixed-ish but with a small per-card variance so
    // every sports card doesn't show 201.5.
    total: (200 + Math.round(gap * 50)).toFixed(1),
  };
}

/** CRYPTO_MICRO outcome block. Shows the asset + "Price to Beat /
 *  Current / Ends in" header strip and the two side buttons in
 *  multiplier style. Trade is disabled here until the price-feed
 *  worker lands in slice 2F — the seed market just exercises the
 *  visual treatment. */
function CryptoMicroBlock({
  outcomes,
}: {
  outcomes: LivePredictionCardOutcome[];
}) {
  const [up, down] = outcomes;
  const upPct = pricePct(up?.currentPrice);
  const downPct = pricePct(down?.currentPrice);
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between rounded-lg bg-black/40 backdrop-blur-sm border border-white/10 px-3 py-2">
        <div className="flex flex-col">
          <span className="text-[9px] uppercase tracking-wider text-white/55 font-bold">
            Price to beat
          </span>
          <span className="text-[14px] font-extrabold text-white tabular-nums">
            $189.40
          </span>
        </div>
        <div className="flex flex-col items-end">
          <span className="text-[9px] uppercase tracking-wider text-white/55 font-bold">
            Closes in
          </span>
          <span className="text-[14px] font-extrabold text-red-300 tabular-nums">
            4:08
          </span>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled
          className="h-12 rounded-xl bg-green-700 text-white font-extrabold uppercase tracking-wider flex flex-col items-center justify-center opacity-60 cursor-not-allowed"
          title="Crypto micro markets — wires up in slice 2F"
        >
          <span className="text-[12px]">{up?.label ?? "Up"}</span>
          <span className="text-[10px] opacity-80">{upPct}%</span>
        </button>
        <button
          type="button"
          disabled
          className="h-12 rounded-xl bg-red-700 text-white font-extrabold uppercase tracking-wider flex flex-col items-center justify-center opacity-60 cursor-not-allowed"
          title="Crypto micro markets — wires up in slice 2F"
        >
          <span className="text-[12px]">{down?.label ?? "Down"}</span>
          <span className="text-[10px] opacity-80">{downPct}%</span>
        </button>
      </div>
    </div>
  );
}

/** Pulsing red dot inside a small "LIVE" pill. Renders only when
 *  the market hasn't closed yet (closesAt > now). Same red-dot
 *  pulse convention live streams + Polymarket-style trading
 *  surfaces use to signal "active right now". Re-evaluates the
 *  open/closed boundary every minute via the same pattern as the
 *  card's closes-in stat. */
function LivePulseDot({ closesAt }: { closesAt: string }) {
  const [isLive, setIsLive] = useState(
    () => new Date(closesAt).getTime() > Date.now()
  );
  useEffect(() => {
    const tick = () => setIsLive(new Date(closesAt).getTime() > Date.now());
    tick();
    const iv = setInterval(tick, 60_000);
    return () => clearInterval(iv);
  }, [closesAt]);
  if (!isLive) return null;
  return (
    <span
      className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-black/60 backdrop-blur-md border border-white/20 text-white text-[10px] uppercase font-extrabold tracking-wider"
      aria-label="Market is live"
    >
      <span className="relative flex h-1.5 w-1.5">
        <span className="absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75 animate-ping" />
        <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-red-500" />
      </span>
      Live
    </span>
  );
}

function BetButton({
  tone,
  label,
  onClick,
}: {
  tone: "yes" | "no";
  label: string;
  onClick: (e: React.MouseEvent) => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        // Solid color blocks with no heavy borders — matches the
        // refined v2 spec. The base is a deeper saturation
        // (-700 family) so the block reads as substantial chrome
        // without competing with the card's hero image; hover
        // brightens to full saturation (-500) for clear feedback.
        // Subtle inner-shadow gives the block depth without an
        // outline border.
        "h-10 rounded-xl text-[12px] font-extrabold uppercase tracking-wider transition shadow-inner",
        tone === "yes"
          ? "bg-green-700 hover:bg-green-500 text-white"
          : "bg-red-700 hover:bg-red-500 text-white"
      )}
    >
      {label}
    </button>
  );
}

/* ── Formatters ──────────────────────────────────────────────── */

function pricePct(price?: string): number {
  if (!price) return 0;
  const n = Number(price);
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.max(0, Math.min(1, n)) * 100);
}

function formatUsdc(value: string): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

function formatTimeRemaining(closesAt: string): string {
  const diff = new Date(closesAt).getTime() - Date.now();
  if (diff <= 0) return "Closed";
  const d = Math.floor(diff / 86_400_000);
  const h = Math.floor((diff % 86_400_000) / 3_600_000);
  const m = Math.floor((diff % 3_600_000) / 60_000);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return "<1m";
}

function formatCategory(c: string): string {
  switch (c) {
    case "POLITICS":
      return "Politics";
    case "CRYPTO":
      return "Crypto";
    case "SPORTS":
      return "Sports";
    case "ENTERTAINMENT":
      return "Entertainment";
    case "TECH":
      return "Tech";
    case "CULTURE":
      return "Culture";
    case "GENERAL":
      return "General";
    default:
      return c;
  }
}

/* ── Deterministic sparkline ─────────────────────────────────── */

/** Generates a stable random-walk path keyed off the market id so
 *  the chart shape never reshuffles between renders. Walks slightly
 *  upward on average so the curve reads as "trending YES" by default.
 *  Lower-fidelity than the real chart that'll ship with live data,
 *  but visually indistinguishable at thumbnail scale. */
function generateSparkline(
  seed: string,
  points: number,
  width: number,
  height: number
): string {
  let s = 0;
  for (let i = 0; i < seed.length; i++) {
    s = (s * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
  let y = height * 0.6;
  const out: string[] = [];
  for (let i = 0; i < points; i++) {
    const x = (i / (points - 1)) * width;
    // Soft upward drift + jitter; clamped well inside the canvas so
    // peaks/troughs don't kiss the edges.
    y += (rand() - 0.48) * (height * 0.08);
    y = Math.max(height * 0.18, Math.min(height * 0.82, y));
    out.push(`${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return out.join(" ");
}

/* ── PredictionsTabContent ─────────────────────────────────────
 * Drop-in body for the PresalePanel's Predictions tab. Owns the
 * fetch lifecycle (initial GET on mount, no pagination yet — capped
 * server-side at 50) and wraps each card in the same snap-page
 * shell the Pump.Max feed uses. The parent passes the pinned-market
 * state + setter so tap-to-pin reflects across mounts.
 */
export function PredictionsTabContent({
  pinnedMarketIds,
  onTogglePin,
}: {
  /** IDs of markets currently pinned to the live room. The card
   *  shows a "Pinned" tag when its id is in this set. */
  pinnedMarketIds: Set<string>;
  /** Whole-card tap handler — toggles pin state in
   *  AudioSpaceLayout. Pass null/undefined to hide the pinning
   *  interaction entirely (e.g. for unauthenticated listeners). */
  onTogglePin?: (market: LivePredictionCardData) => void;
}) {
  const [markets, setMarkets] = useState<LivePredictionCardData[] | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/prediction-markets/open", {
          cache: "no-store",
        });
        if (!res.ok) {
          throw new Error(`Status ${res.status}`);
        }
        const data = (await res.json()) as {
          ok?: boolean;
          markets?: LivePredictionCardData[];
        };
        if (cancelled) return;
        setMarkets(data.markets ?? []);
        setError(null);
      } catch (err) {
        if (cancelled) return;
        // Surface the message inline; the empty state handles the
        // visual. We DON'T retry — the user can reopen the panel
        // to refetch.
        setError(err instanceof Error ? err.message : "Fetch failed");
        setMarkets([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (markets === null) {
    // Initial load — small spinner. Matches the loading feel of
    // the Pump.Max tab's empty-while-fetching state.
    return (
      <div className="flex-1 flex items-center justify-center text-ink-300">
        <Loader2 size={18} className="animate-spin" />
      </div>
    );
  }

  if (markets.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center px-8">
        <div className="max-w-sm text-center space-y-2">
          <h3 className="text-base font-bold text-white">
            No open markets yet
          </h3>
          <p className="text-sm text-ink-300">
            {error
              ? "Couldn't load markets. Reopen this drawer to try again."
              : "Suggested markets appear here once an admin approves them."}
          </p>
        </div>
      </div>
    );
  }

  return (
    // Snap shell mirrors the Pump.Max tab: full-height per card,
    // snap-start + snap-always so flicks always land on a card,
    // px-3 + pb-3 outer padding and mb-3 between cards for a thin
    // breathing band that doesn't fight the snap.
    <div className="flex-1 overflow-y-auto snap-y snap-mandatory px-3 pb-3">
      {markets.map((m) => (
        <div
          key={m.id}
          className="w-full h-full shrink-0 snap-start snap-always rounded-2xl overflow-hidden mb-3 last:mb-0"
        >
          <LivePredictionCard
            market={m}
            pinned={pinnedMarketIds.has(m.id)}
            onPin={onTogglePin ? () => onTogglePin(m) : undefined}
          />
        </div>
      ))}
    </div>
  );
}

