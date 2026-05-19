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
import { Flame, Star, TrendingDown, TrendingUp, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLocalFavorites } from "@/lib/launchpad/useLocalFavorites";
import { resolveDiamondReward } from "@/components/prediction-markets/LivePredictionCard";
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

      {/* Top-left — ticker chip. Always present. Sigma-green outline
          ring on live, green-bright on presales for the PRESALE
          signal. */}
      <div className="absolute top-2.5 left-2.5">
        <span
          className={cn(
            "inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-widest text-white bg-black/55 border border-white/15 backdrop-blur-md ring-1",
            isPresale
              ? "ring-green-400/55"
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

      {/* Diamond reward chip — sits in its own row directly below
          the ticker + status chip cluster. Same chip family the
          prediction cards use (dark glass backing + green ring +
          green-glow text-shadow on the number). Uses the shared
          resolveDiamondReward function from LivePredictionCard so
          the launchpad surface follows the same reward math as
          predictions. Seeds off the mint pubkey for deterministic
          per-token reward values until the admin panel surface
          for per-launch reward overrides ships. */}
      <div className="absolute top-12 left-0 right-0 flex justify-center pointer-events-none">
        <span
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/55 backdrop-blur-md border border-green-400/45 text-green-300 tabular-nums"
          style={{ textShadow: "0 0 4px rgba(74,222,128,0.55)" }}
          title={`Earn ${resolveDiamondReward(launch.mint)} diamonds for trading ${launch.ticker}`}
          aria-label={`Diamond reward: +${resolveDiamondReward(launch.mint)}`}
        >
          <DiamondGlyph size={10} className="text-green-300 shrink-0" />
          <span className="text-[10px] font-extrabold leading-none">
            +{resolveDiamondReward(launch.mint)}
          </span>
        </span>
      </div>

      {/* Mid-card sparkline — live/graduated only. Same green
          stroke + gradient area LivePredictionCard uses. Sits
          across the middle third of the card so the bottom text
          block has its own breathing room. */}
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
                  stopColor={up ? "rgb(74,222,128)" : "rgb(251,113,133)"}
                  stopOpacity="0.42"
                />
                <stop
                  offset="100%"
                  stopColor={up ? "rgb(74,222,128)" : "rgb(251,113,133)"}
                  stopOpacity="0"
                />
              </linearGradient>
            </defs>
            <path d={sparkline.area} fill={`url(#launch-spark-${launch.mint})`} />
            <path
              d={sparkline.line}
              fill="none"
              stroke={up ? "rgb(74,222,128)" : "rgb(251,113,133)"}
              strokeWidth={1.4}
              strokeLinejoin="round"
              strokeLinecap="round"
              style={{
                filter: up
                  ? "drop-shadow(0 0 4px rgba(74,222,128,0.6))"
                  : "drop-shadow(0 0 4px rgba(251,113,133,0.6))",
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

        {/* Financial line — diverges per kind. Presales: curve-fill
            bar with X / 1000 SOL caption. Live/graduated: price +
            market cap stacked. Both render a small holders chip on
            the right edge so the row reads as one financial
            summary. */}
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
          className="text-green-300"
          style={{ textShadow: "0 0 5px rgba(74,222,128,0.55)" }}
        >
          {pct.toFixed(0)}%
        </span>
      </div>
      <div className="h-1.5 rounded-full bg-ink-800/80 overflow-hidden border border-ink-700">
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{
            width: `${pct}%`,
            background:
              "linear-gradient(90deg, rgba(74,222,128,0.9), rgba(74,222,128,0.55))",
            boxShadow: "0 0 12px rgba(74,222,128,0.55)",
          }}
        />
      </div>
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <HoldersChip count={launch.holders} />
        <span className="text-[10px] text-ink-400">
          {formatAge(launch.launchedAt)}
        </span>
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
        <div className="mt-1 text-[10px] text-ink-400 tabular-nums">
          ${formatCompact(launch.marketCapUsd)} mcap · $
          {formatCompact(launch.volumeUsd24h)} vol
        </div>
      </div>
      <HoldersChip count={launch.holders} />
    </div>
  );
}

function HoldersChip({ count }: { count: number }) {
  return (
    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-ink-200 bg-black/45 border border-white/10 rounded-full px-2 py-0.5 backdrop-blur-md tabular-nums shrink-0">
      <Users size={10} className="text-ink-300" />
      {formatCompact(count)}
    </span>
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
