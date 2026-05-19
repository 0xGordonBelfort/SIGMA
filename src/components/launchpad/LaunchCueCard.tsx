"use client";

// LaunchCueCard — unified cue card for both Sigma Launchpad (fair
// launches) and Sigma Presale rows. Replaces the prior
// LaunchTokenCard + PresaleCueCard fork; both surfaces now render
// the same component with kind-aware variations.
//
// Visual idiom (Polymarket-meets-Apple per design direction):
//   1. Full-bleed background image at opacity-25 (or emoji-on-
//      radial wash fallback at the same restrained opacity).
//      Hover bumps to opacity-35. Mirrors the LivePredictionCard
//      treatment exactly.
//   2. Two stacked dark gradient scrims — top vignette (35% from
//      black down) + bottom scrim (linear 0 → 0.85) — so the text
//      block always reads regardless of artwork.
//   3. Mid-card SVG sparkline ONLY for live/graduated tokens —
//      same Sigma-green stroke + soft gradient area used in
//      LivePredictionCard. Presales (no trading yet) hide the
//      sparkline.
//   4. Top-left ticker chip + emoji. Top-right star (favorites)
//      and EITHER a "PRESALE" pill (presales) OR a 24h Δ% chip
//      (live/graduated). Mirrors the chip family across cards.
//   5. Bottom content block: name + tagline + financial line.
//      Presales render a curve-fill progress bar; live/graduated
//      render price + market cap.
//
// Whole-card click fires `onSelect(mint)` — the star cell stops
// propagation so favoriting doesn't double-fire selection. Same
// pinned visual state the predictions card uses.

import { useMemo } from "react";
import {
  Flame,
  Heart,
  Star,
  TrendingDown,
  TrendingUp,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useLocalFavorites } from "@/lib/launchpad/useLocalFavorites";
import {
  resolveDiamondReward,
  resolveHeartCount,
} from "@/components/prediction-markets/LivePredictionCard";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import type { FakeSigmaLaunch } from "./fakeLaunches";

interface LaunchCueCardProps {
  launch: FakeSigmaLaunch;
  pinned?: boolean;
  /** Grid mode (2-up) vs banner mode (1-up tall). Banner shows
   *  more tagline + a bigger price block; grid trims to fit half-
   *  width tiles ~280px tall. */
  compact?: boolean;
}

export function LaunchCueCard({
  launch,
  pinned = false,
  compact = false,
}: LaunchCueCardProps) {
  const favorites = useLocalFavorites();
  const starred = favorites.has(launch.mint);

  // Discriminator the card uses to switch between the presale
  // chrome (curve-fill bar, green PRESALE pill) and the trading
  // chrome (sparkline, 24h Δ% chip). `kind === "max"` is the
  // legacy wire-format string for Sigma Presale; `phase` further
  // disambiguates between active presale and post-graduation
  // (graduated presales still trade so they get the live chrome).
  const isPresale = launch.kind === "max" && launch.phase === "presale";
  const up = launch.change24h >= 0;

  // Sparkline path — pre-computed once per render. We hide the
  // sparkline entirely for presales (they have no chartSeries
  // until they graduate) so the card surface stays focused on
  // the curve-fill bar instead.
  const sparkline = useMemo(() => {
    if (isPresale) return null;
    if (!launch.chartSeries || launch.chartSeries.length < 2) return null;
    const w = 100;
    const h = 28;
    const pts = launch.chartSeries;
    const min = Math.min(...pts);
    const max = Math.max(...pts);
    const range = Math.max(0.0001, max - min);
    const stepX = w / (pts.length - 1);
    const coords = pts.map((p, i) => {
      const x = i * stepX;
      const y = h - ((p - min) / range) * h;
      return [x, y] as const;
    });
    const line = coords
      .map(([x, y], i) => (i === 0 ? `M ${x} ${y}` : `L ${x} ${y}`))
      .join(" ");
    const area = `${line} L ${w} ${h} L 0 ${h} Z`;
    return { line, area, w, h };
  }, [isPresale, launch.chartSeries]);

  return (
    <article
      className={cn(
        "group relative h-full w-full overflow-hidden rounded-2xl text-left",
        // Base canvas — same dark gradient the predictions cards use
        // so brand-new tokens without artwork still ground in a
        // brand-consistent surface.
        "bg-gradient-to-br from-ink-900 to-ink-950"
      )}
    >
      {/* Background — token image at opacity-25 (per design
          direction: full-bleed image at 25-30%). Bumps to 35% on
          hover so users get a "this card is alive" cue without the
          image dominating the text. Emoji fallback at the same
          restrained intensity when no artwork uploaded. */}
      {launch.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={launch.imageUrl}
          alt=""
          aria-hidden
          className="absolute inset-0 w-full h-full object-cover opacity-25 transition-opacity duration-200 group-hover:opacity-35"
        />
      ) : (
        <div
          aria-hidden
          className="absolute inset-0 flex items-center justify-center opacity-30 transition-opacity duration-200 group-hover:opacity-40"
          style={{
            background: isPresale
              ? "radial-gradient(circle at 50% 38%, rgba(74,222,128,0.22) 0%, rgba(0,0,0,0) 60%)"
              : "radial-gradient(circle at 50% 42%, rgba(255,255,255,0.10) 0%, rgba(0,0,0,0) 60%)",
          }}
        >
          <span
            className="select-none leading-none"
            style={{
              fontSize: compact ? 88 : 132,
              filter: "drop-shadow(0 4px 24px rgba(0,0,0,0.55))",
            }}
          >
            {launch.emoji}
          </span>
        </div>
      )}

      {/* Top vignette + bottom legibility scrim — exact two-layer
          treatment LivePredictionCard uses. Keeps the text block
          readable against any artwork at any opacity. */}
      <div
        aria-hidden
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(180deg, rgba(0,0,0,0.55) 0%, rgba(0,0,0,0.15) 35%, rgba(0,0,0,0.15) 55%, rgba(0,0,0,0.85) 100%)",
        }}
      />

      {/* Top-left — ticker chip. Diamond chip moved to the bottom-
          right corner (next to hearts) so the engagement signals
          (diamond rewards + likes) read as a balanced pair in one
          spatial cluster. Presales get a blue ring; live tokens
          get sigma-green (up) or rose (down). */}
      <div className="absolute top-2.5 left-2.5">
        <span
          className={cn(
            "inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-widest text-white bg-black/55 border border-white/15 backdrop-blur-md ring-1",
            isPresale
              ? "ring-blue-400/55"
              : up
                ? "ring-green-400/40"
                : "ring-rose-400/40"
          )}
        >
          <span className="text-[12px] leading-none">{launch.emoji}</span>
          {launch.ticker}
        </span>
      </div>

      {/* Top-right — star button + status chip. The two chips are
          a paired set sharing the same chip family so the corner
          reads as one control cluster. Star toggle stopPropagations
          to avoid double-firing the card's onSelect. */}
      <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            favorites.toggle(launch.mint);
          }}
          aria-label={
            starred
              ? `Remove ${launch.ticker} from favorites`
              : `Add ${launch.ticker} to favorites`
          }
          title={starred ? "Unfavorite" : "Favorite"}
          className={cn(
            "h-6 w-6 inline-flex items-center justify-center rounded-full backdrop-blur-md border transition-colors",
            starred
              ? "bg-yellow-500/20 border-yellow-400/55 text-yellow-300 hover:bg-yellow-500/30"
              : "bg-black/45 border-white/15 text-ink-300 hover:bg-black/65 hover:text-white"
          )}
        >
          <Star
            size={11}
            fill={starred ? "currentColor" : "none"}
            strokeWidth={1.8}
          />
        </button>
        {isPresale ? (
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider text-green-200 bg-green-500/15 border border-green-400/45 backdrop-blur-md"
            style={{ textShadow: "0 0 6px rgba(74,222,128,0.55)" }}
          >
            <Flame size={10} />
            Presale
          </span>
        ) : (
          <span
            className={cn(
              "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider tabular-nums backdrop-blur-md border",
              up
                ? "bg-green-500/15 border-green-400/45 text-green-200"
                : "bg-rose-500/15 border-rose-400/45 text-rose-200"
            )}
            style={{
              textShadow: up
                ? "0 0 6px rgba(74,222,128,0.55)"
                : "0 0 6px rgba(251,113,133,0.55)",
            }}
          >
            {up ? <TrendingUp size={10} /> : <TrendingDown size={10} />}
            {up ? "+" : ""}
            {launch.change24h.toFixed(1)}%
          </span>
        )}
      </div>

      {/* Mid-card sparkline — live/graduated only. ALWAYS sigma
          green stroke + gradient area regardless of direction —
          per design direction the sparkline communicates "this
          token is alive and trading", and the green-on-loss case
          felt wrong because it implied an action. Direction info
          lives in the 24h Δ% chip (red/green) where it belongs.
          Same sparkline math LivePredictionCard uses. */}
      {sparkline && (
        <div
          aria-hidden
          className={cn(
            "absolute inset-x-0 pointer-events-none",
            compact ? "top-[42%] h-[26%]" : "top-[40%] h-[30%]"
          )}
        >
          <svg
            viewBox={`0 0 ${sparkline.w} ${sparkline.h}`}
            preserveAspectRatio="none"
            className="w-full h-full"
          >
            <defs>
              <linearGradient
                id={`launch-spark-${launch.mint}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop
                  offset="0%"
                  stopColor="rgb(74,222,128)"
                  stopOpacity="0.42"
                />
                <stop
                  offset="100%"
                  stopColor="rgb(74,222,128)"
                  stopOpacity="0"
                />
              </linearGradient>
            </defs>
            <path d={sparkline.area} fill={`url(#launch-spark-${launch.mint})`} />
            <path
              d={sparkline.line}
              fill="none"
              stroke="rgb(74,222,128)"
              strokeWidth={1.4}
              strokeLinejoin="round"
              strokeLinecap="round"
              style={{
                filter: "drop-shadow(0 0 4px rgba(74,222,128,0.6))",
              }}
            />
          </svg>
        </div>
      )}

      {/* Bottom content block — name + tagline + financial line.
          Padding scales with mode so banner cards breathe more. */}
      <div
        className={cn(
          "absolute inset-x-0 bottom-0 flex flex-col gap-2",
          compact ? "p-3" : "p-4 gap-2.5"
        )}
      >
        <div className="space-y-0.5">
          <h3
            className={cn(
              "font-extrabold text-white leading-tight tracking-tight",
              compact ? "text-[14px]" : "text-[16px]"
            )}
          >
            {launch.name}
          </h3>
          {!compact && (
            <p className="text-[11px] text-ink-300 leading-snug line-clamp-2">
              {launch.tagline}
            </p>
          )}
        </div>

        {/* Financial line — diverges per kind. Presales: blue
            curve-fill bar + raised/target caption. Live/graduated:
            price + market cap stacked. Both surface a balanced
            engagement pair [💎][♥] in the bottom-right so the
            reward + social signals read as one cluster regardless
            of kind. Holders count folds into the meta text line
            (no separate chip) so the card stays uncluttered. */}
        {isPresale ? (
          <PresaleFinancialLine launch={launch} />
        ) : (
          <LiveFinancialLine launch={launch} compact={compact} />
        )}
      </div>

      {/* Pinned halo — sigma-green for presales, neutral white for
          live so the selection state stays kind-coherent. Subtle —
          the lift + border on the parent container is the primary
          selection cue. */}
      {pinned && (
        <div
          aria-hidden
          className="absolute inset-0 rounded-2xl pointer-events-none"
          style={{
            boxShadow: isPresale
              ? "inset 0 0 0 1.5px rgba(74,222,128,0.55), 0 0 24px -6px rgba(74,222,128,0.45)"
              : "inset 0 0 0 1.5px rgba(255,255,255,0.45), 0 0 24px -6px rgba(255,255,255,0.30)",
          }}
        />
      )}
    </article>
  );
}

/* ── Financial line variants ─────────────────────────────────── */

function PresaleFinancialLine({ launch }: { launch: FakeSigmaLaunch }) {
  const raised = launch.raisedSol ?? 0;
  const target = launch.graduationSol;
  const pct = Math.min(100, Math.max(0, (raised / target) * 100));
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[10px] font-extrabold tabular-nums">
        <span className="text-white">
          {raised.toFixed(0)} / {target} SOL
        </span>
        <span
          className="text-blue-300"
          style={{ textShadow: "0 0 5px rgba(59,130,246,0.55)" }}
        >
          {pct.toFixed(0)}%
        </span>
      </div>
      {/* Curve-fill progress — blue, matches the presale color
          story (Create button + selection ring + toggle accent). */}
      <div className="h-1.5 rounded-full bg-ink-800/80 overflow-hidden border border-ink-700">
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{
            width: `${pct}%`,
            background:
              "linear-gradient(90deg, rgba(59,130,246,0.95), rgba(59,130,246,0.55))",
            boxShadow: "0 0 12px rgba(59,130,246,0.55)",
          }}
        />
      </div>
      {/* Bottom row — left: holders count + age folded into a
          single meta text line so the bottom row reads cleanly.
          Right: [💎] [♥] balanced engagement pair per design
          direction. Contribute button removed — the right-rail
          action panel is the primary trade surface. */}
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <span className="inline-flex items-center gap-1.5 text-[10px] text-ink-400 tabular-nums">
          <Users size={10} className="text-ink-500" />
          {formatCompact(launch.holders)}
          <span className="text-ink-600">·</span>
          {formatAge(launch.launchedAt)}
        </span>
        <EngagementCluster mint={launch.mint} ticker={launch.ticker} />
      </div>
    </div>
  );
}

function LiveFinancialLine({
  launch,
  compact,
}: {
  launch: FakeSigmaLaunch;
  compact: boolean;
}) {
  const up = launch.change24h >= 0;
  return (
    <div className="flex items-end justify-between gap-2">
      <div className="min-w-0">
        <div
          className={cn(
            "font-extrabold tabular-nums text-white leading-none",
            compact ? "text-[18px]" : "text-[22px]"
          )}
          style={{
            textShadow: up
              ? "0 0 10px rgba(74,222,128,0.35)"
              : "0 0 10px rgba(251,113,133,0.35)",
          }}
        >
          {formatPrice(launch.priceUsd)}
        </div>
        {/* Meta line — mcap, volume, AND holders count folded in
            so we don't need a separate holders chip cluttering
            the bottom-right. The middle-dot separators read as
            one continuous "secondary data" line at a glance. */}
        <div className="mt-1 text-[10px] text-ink-400 tabular-nums inline-flex items-center gap-1">
          <span>${formatCompact(launch.marketCapUsd)} mcap</span>
          <span className="text-ink-600">·</span>
          <span>${formatCompact(launch.volumeUsd24h)} vol</span>
          <span className="text-ink-600">·</span>
          <Users size={10} className="text-ink-500 inline" />
          <span>{formatCompact(launch.holders)}</span>
        </div>
      </div>
      {/* Bottom-right engagement cluster — [💎 +200] [♥ 248]
          balanced pair per design direction. */}
      <EngagementCluster mint={launch.mint} ticker={launch.ticker} />
    </div>
  );
}

/** Engagement cluster — diamond reward chip + hearts chip
 *  side-by-side, anchored to the bottom-right corner of every
 *  cue card (both Live and Presale). Reads as one balanced
 *  "social + reward" signal pair. Click targets stay passive
 *  (pointer-events-none on the wrapper) so the parent card's
 *  select handler captures the click. */
function EngagementCluster({
  mint,
  ticker,
}: {
  mint: string;
  ticker: string;
}) {
  const diamonds = resolveDiamondReward(mint);
  const hearts = resolveHeartCount(mint);
  return (
    <div className="pointer-events-none flex items-center gap-1.5 shrink-0">
      {/* Diamond chip — uses shared resolveDiamondReward math so
          the launchpad surface stays in sync with the predictions
          page's reward signaling. */}
      <span
        className="inline-flex items-center gap-1 px-2 h-7 rounded-full bg-black/60 backdrop-blur-md border border-green-400/55 text-green-300 tabular-nums"
        style={{ textShadow: "0 0 5px rgba(74,222,128,0.6)" }}
        title={`Earn ${diamonds} diamonds for trading ${ticker}`}
        aria-label={`Diamond reward: +${diamonds}`}
      >
        <DiamondGlyph size={11} className="text-green-300 shrink-0" />
        <span className="text-[11px] font-extrabold leading-none">
          +{diamonds}
        </span>
      </span>
      {/* Hearts chip — same dark-glass backing with a rose ring
          so the engagement pair reads as one chip family. Heart
          icon filled (not outlined) so the social signal pops at
          card-glance reading distance. */}
      <span
        className="inline-flex items-center gap-1 px-2 h-7 rounded-full bg-black/60 backdrop-blur-md border border-rose-400/40 text-rose-200 tabular-nums"
        title={`${hearts} likes`}
        aria-label={`${hearts} likes`}
      >
        <Heart
          size={11}
          className="text-rose-300 shrink-0"
          fill="currentColor"
          strokeWidth={0}
        />
        <span className="text-[11px] font-extrabold leading-none">
          {formatCompact(hearts)}
        </span>
      </span>
    </div>
  );
}

/* ── Helpers ───────────────────────────────────────────────── */

function formatPrice(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "$0";
  if (n < 0.0001) return `$${n.toExponential(2)}`;
  if (n < 0.01) return `$${n.toFixed(6)}`;
  if (n < 1) return `$${n.toFixed(4)}`;
  if (n < 100) return `$${n.toFixed(2)}`;
  return `$${formatCompact(n)}`;
}

function formatCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}

function formatAge(iso: string): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const diffSec = Math.max(0, (Date.now() - t) / 1000);
  if (diffSec < 60) return `${Math.floor(diffSec)}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}
