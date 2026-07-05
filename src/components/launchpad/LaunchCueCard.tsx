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
import { Flame, Headphones, Heart, Star, Users } from "lucide-react";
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
      {/* Background — token image. Every card (live or not)
          renders the image at FULL opacity so the artwork is
          the dominant visual layer; the legibility scrim below
          carries the metric shadows (matches the live-video
          card treatment). */}
      {launch.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={launch.imageUrl}
          alt=""
          aria-hidden
          className="absolute inset-0 w-full h-full object-cover"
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

      {/* Legibility scrim — two-layer gradient that sits BEHIND
          every chip / text element so they read cleanly over
          the 100%-opacity image underneath. Same stronger top +
          bottom dark wash the live-video cards use (85% at the
          very top to anchor the ticker / LIVE pill / Δ% pill
          cluster, 92% at the very bottom to anchor the name +
          financial line) — applied to EVERY card now so the
          metrics have the same gradient shadows regardless of
          live status. */}
      <div
        aria-hidden
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(180deg, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0.40) 18%, rgba(0,0,0,0.10) 40%, rgba(0,0,0,0.10) 55%, rgba(0,0,0,0.55) 78%, rgba(0,0,0,0.92) 100%)",
        }}
      />

      {/* Top-LEFT — ticker chip + star, stacked vertically. The
          star sits directly under the ticker so a long ticker
          (GOAT, BONK, MOODENG, ...) never collides with the
          right-side stack. The Δ% pill lives on the right. */}
      <div className="absolute top-2.5 left-2.5 flex flex-col items-start gap-1.5">
        {/* Top row — ticker chip + (optional) premium LIVE pill
            sitting flush against it on the same baseline. The
            LIVE pill renders only when the token has an active
            Sigma live space; bold white text on a solid sigma-
            green background with a faint pulse + glow so it
            reads as "broadcasting right now" at a glance. */}
        <div className="flex items-center gap-1.5">
          <span
            className={cn(
              "inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-widest text-white bg-black/55 border border-white/15 backdrop-blur-md ring-1",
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
          {launch.isLive && launch.liveMode !== "audio" && (
            // VIDEO LIVE pill — exact match to the canonical live
            // spaces modal pill (see AudioSpaceLayout's top-bar):
            // gray `bg-ink-600` chip + green pulsing dot + green
            // glow shadow. Only renders when the creator is
            // actually broadcasting VIDEO. Audio-only sessions
            // get the alternate "Live Voice" pill below.
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-ink-600 text-white text-[8px] font-extrabold tracking-wider shrink-0"
              style={{
                boxShadow:
                  "0 0 8px rgba(74, 222, 128, 0.6), 0 0 14px rgba(74, 222, 128, 0.35)",
              }}
              title={`${launch.ticker} has a live space active`}
              aria-label={`${launch.ticker} live`}
            >
              <span
                className="h-1 w-1 rounded-full bg-green-400 animate-pulse"
                style={{
                  boxShadow:
                    "0 0 6px rgba(74, 222, 128, 1), 0 0 10px rgba(74, 222, 128, 0.7)",
                }}
              />
              LIVE
            </span>
          )}
          {launch.isLive && launch.liveMode === "audio" && (
            // AUDIO-ONLY pill — Headphones icon + "LIVE VOICE"
            // label. Same chrome dimensions as the video LIVE
            // pill so the cue-card layout doesn't shift; the
            // icon + altered text make it clear the creator is
            // broadcasting audio, not video.
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-ink-600 text-white text-[8px] font-extrabold tracking-wider shrink-0"
              style={{
                boxShadow:
                  "0 0 8px rgba(74, 222, 128, 0.6), 0 0 14px rgba(74, 222, 128, 0.35)",
              }}
              title={`${launch.ticker} is broadcasting audio only`}
              aria-label={`${launch.ticker} live voice chat`}
            >
              <Headphones
                size={8}
                className="text-green-300"
                style={{
                  filter:
                    "drop-shadow(0 0 4px rgba(74,222,128,0.9))",
                }}
              />
              LIVE VOICE
            </span>
          )}
        </div>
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
      </div>

      {/* Top-RIGHT — Δ% pill on top, holders chip cascading below
          it. `flex-col items-end gap-1.5` is intentional: when
          the green-positive pill grows to h-9 (vs the compact
          h-6 negative / presale variants), the holders chip
          slides down naturally — no manual offset math, no
          overlap when the chip family swells. Asymmetric sizing
          keeps green dominant (it's the action signal) while red
          and presale stay restrained. */}
      <div className="absolute top-2.5 right-2.5 flex flex-col items-end gap-1.5">
        {isPresale ? (
          <span
            className="inline-flex items-center gap-1 px-2 h-6 rounded-md text-[10px] font-extrabold uppercase tracking-wider text-blue-200 bg-blue-500/15 border border-blue-400/45 backdrop-blur-md"
            style={{ textShadow: "0 0 6px rgba(59,130,246,0.55)" }}
          >
            <Flame size={10} />
            Presale
          </span>
        ) : up ? (
          <span
            className="inline-flex items-center px-2.5 h-9 rounded-md text-[18px] font-extrabold tabular-nums backdrop-blur-md border bg-green-500/20 border-green-400/55 text-green-200"
            style={{
              textShadow: "0 0 10px rgba(74,222,128,0.65)",
              boxShadow: "0 0 14px -4px rgba(74,222,128,0.45)",
            }}
          >
            +{launch.change24h.toFixed(1)}%
          </span>
        ) : (
          <span
            className="inline-flex items-center px-2 h-6 rounded-md text-[10px] font-extrabold tabular-nums backdrop-blur-md border bg-rose-500/15 border-rose-400/45 text-rose-200"
            style={{ textShadow: "0 0 6px rgba(251,113,133,0.55)" }}
          >
            {launch.change24h.toFixed(1)}%
          </span>
        )}
        {/* Holders chip — sits directly under the Δ% pill. Live
            tokens only — presale holders aren't meaningful yet.
            The flex-column gap above auto-spaces this so it
            stays below the percentage at any pill height. */}
        {!isPresale && (
          <span className="inline-flex items-center gap-1 px-2 h-6 rounded-md text-[10px] font-bold text-ink-200 bg-black/55 border border-white/15 backdrop-blur-md tabular-nums">
            <Users size={10} className="text-ink-300" />
            {formatCompact(launch.holders)}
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
          {/* Token name — promoted slightly (~17% larger) so it
              reads as the card's headline before the hero
              market-cap number below. */}
          <h3
            className={cn(
              "font-extrabold text-white leading-tight tracking-tight",
              compact ? "text-[16px]" : "text-[19px]"
            )}
          >
            {launch.name}
          </h3>
          {!compact && (
            <p className="text-[11px] text-ink-300 leading-snug line-clamp-1">
              {launch.tagline}
            </p>
          )}
        </div>

        {/* Financial line — diverges per kind.
              Live/graduated: HERO Market Cap big number + small
              "Vol $X · ATH $X" caption underneath (ATH glows
              green). Price intentionally NOT shown — market cap
              is the headline number; tap to expand for price.
              Presale: raised/target hero + blue progress bar.
            Both surface a balanced [💎][♥] cluster in the bottom-
            right so the reward + social signals read as one. */}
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
      {/* Hero raised number — symmetrical to the live card's
          Market Cap hero (big bold tabular). The "/ target SOL"
          is rendered smaller alongside so the row reads as one
          financial summary at a glance. */}
      <div className="flex items-baseline gap-2">
        <span
          className="text-[26px] font-extrabold tabular-nums text-white leading-none"
          style={{ textShadow: "0 0 10px rgba(59,130,246,0.3)" }}
        >
          {raised.toFixed(0)}
        </span>
        <span className="text-[11px] font-bold text-ink-400 tabular-nums">
          / {target} SOL
        </span>
        <span
          className="ml-auto text-[11px] font-extrabold tabular-nums text-blue-300"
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
      {/* Bottom row — left: holders + age meta. Right: [💎][♥]
          balanced engagement pair. */}
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <span className="inline-flex items-center gap-1.5 text-[10px] text-ink-400 tabular-nums">
          <Users size={10} className="text-ink-500" />
          {formatCompact(launch.holders)}
          <span className="text-ink-600">·</span>
          {formatAge(launch.launchedAt)}
        </span>
        <EngagementCluster
          mint={launch.mint}
          ticker={launch.ticker}
          diamondReward={launch.diamondReward}
          heartCount={launch.heartCount}
        />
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
  // Resolve ATH — tri-state per FakeSigmaLaunch.athUsd:
  //   • athUsd === null (REAL TokenLaunch rows via serializeForCard)
  //     → the indexer has no ATH source yet, so we HIDE the ATH
  //     readout entirely rather than fabricate a number.
  //   • athUsd number / undefined (fixtures) → legacy behavior:
  //     explicit value, or a deterministic placeholder derived from
  //     priceUsd + change24h so demo cards never render blank.
  const ath = launch.athUsd === null ? null : resolveAth(launch);
  const athAtCurrent = ath !== null && launch.priceUsd >= ath * 0.99;
  // ATH market cap — translate the ATH PRICE into a market-cap
  // figure by scaling current marketCap by (ath / current price).
  // Mirrors the right-rail header treatment so the same number
  // appears across all surfaces, just bigger here. Falls back to
  // the current market cap when current price is zero/unknown.
  const athMcap =
    ath === null
      ? null
      : launch.priceUsd > 0
        ? launch.marketCapUsd * (ath / launch.priceUsd)
        : launch.marketCapUsd;
  return (
    <div className="flex items-end justify-between gap-2">
      <div className="min-w-0">
        {/* HERO — Market Cap is the headline number on every live
            card per design direction. Bigger than the prior price
            display; sigma-green glow text-shadow on positive
            momentum to push the eye toward it. */}
        <div
          className={cn(
            "font-extrabold tabular-nums text-white leading-none",
            compact ? "text-[24px]" : "text-[30px]"
          )}
          style={{
            textShadow: "0 0 12px rgba(74,222,128,0.35)",
          }}
        >
          ${formatCompact(launch.marketCapUsd)}
        </div>
        <div className="mt-0.5 text-[9px] uppercase font-extrabold tracking-wider text-ink-500">
          Market Cap
        </div>
        {/* Secondary metrics — Volume + All-Time High. ATH gets
            the sigma-green glow regardless of whether current
            price has retraced from it (per design direction
            "make ATH glow green"). Text sized at 14px — the
            sweet spot that's ~40% larger than the original 10px
            (clearly more readable) while still keeping "Vol $X
            · ATH $X" on a single line across the typical cue-
            card widths. 16px wrapped to two lines; 13px wasn't
            prominent enough. Everything else on the card
            untouched. */}
        <div className="mt-1.5 text-[14px] tabular-nums inline-flex items-center gap-1.5 flex-wrap">
          <span className="text-ink-400">
            Vol <span className="text-ink-200">${formatCompact(launch.volumeUsd24h)}</span>
          </span>
          {/* ATH — only when we actually have (or may derive) one.
              Real TokenLaunch rows carry athUsd === null (no indexer
              ATH source yet) → the whole segment is omitted so we
              never print an invented figure. */}
          {athMcap !== null && (
            <>
              <span className="text-ink-600">·</span>
              <span className="text-ink-400">
                ATH{" "}
                <span
                  className="text-green-300 font-bold"
                  style={{ textShadow: "0 0 6px rgba(74,222,128,0.6)" }}
                >
                  ${formatCompact(athMcap)}
                </span>
                {athAtCurrent && (
                  <span
                    className="ml-1 text-green-300"
                    title="At all-time high"
                    aria-label="At all-time high"
                  >
                    ↑
                  </span>
                )}
              </span>
            </>
          )}
        </div>
      </div>
      {/* Bottom-right engagement cluster — [💎 +200] [♥ 248].
          Hidden entirely for real TokenLaunch rows (null/null). */}
      <EngagementCluster
        mint={launch.mint}
        ticker={launch.ticker}
        diamondReward={launch.diamondReward}
        heartCount={launch.heartCount}
      />
    </div>
  );
}

/** Resolve all-time-high price for the card chrome. Prefer the
 *  explicit launch.athUsd when set; otherwise derive a plausible
 *  placeholder so cards never render a blank ATH. Derivation:
 *  when the token is up 24h we assume current is near ATH (1.05x);
 *  when down, we assume ATH was the recent peak before the drop
 *  (current / (1 + change24h/100) * 1.3). */
function resolveAth(launch: FakeSigmaLaunch): number {
  if (launch.athUsd && launch.athUsd > 0) return launch.athUsd;
  if (launch.priceUsd <= 0) return 0;
  if (launch.change24h >= 0) {
    return launch.priceUsd * 1.05;
  }
  // change24h is negative → reconstruct yesterday's price + add
  // a small margin so ATH reads as "above where we are now".
  const yesterday = launch.priceUsd / (1 + launch.change24h / 100);
  return Math.max(launch.priceUsd, yesterday * 1.15);
}

/** Engagement cluster — diamond reward chip + hearts chip
 *  side-by-side, anchored to the bottom-right corner of every
 *  cue card (both Live and Presale). Reads as one balanced
 *  "social + reward" signal pair. Click targets stay passive
 *  (pointer-events-none on the wrapper) so the parent card's
 *  select handler captures the click.
 *
 *  Chip values follow the launch's tri-state contract (see
 *  FakeSigmaLaunch.diamondReward / heartCount — same pattern as
 *  athUsd): explicit number renders as-is, undefined (fixture
 *  rows) falls back to the deterministic resolve* seeds, and null
 *  (REAL TokenLaunch rows via serializeForCard) HIDES the chip —
 *  we never present a hash-fabricated reward/like count as real. */
function EngagementCluster({
  mint,
  ticker,
  diamondReward,
  heartCount,
}: {
  mint: string;
  ticker: string;
  diamondReward?: number | null;
  heartCount?: number | null;
}) {
  const diamonds =
    diamondReward === null ? null : diamondReward ?? resolveDiamondReward(mint);
  const hearts =
    heartCount === null ? null : heartCount ?? resolveHeartCount(mint);
  // Real rows carry null for both — no cluster at all, honest empty.
  if (diamonds === null && hearts === null) return null;
  return (
    <div className="pointer-events-none flex items-center gap-1.5 shrink-0">
      {/* Diamond chip — uses shared resolveDiamondReward math so
          the launchpad surface stays in sync with the predictions
          page's reward signaling. */}
      {diamonds !== null && (
        <span
          className="inline-flex items-center gap-1 px-2 h-7 rounded-md bg-black/60 backdrop-blur-md border border-green-400/55 text-green-300 tabular-nums"
          style={{ textShadow: "0 0 5px rgba(74,222,128,0.6)" }}
          title={`Earn ${diamonds} diamonds for trading ${ticker}`}
          aria-label={`Diamond reward: +${diamonds}`}
        >
          <DiamondGlyph size={11} className="text-green-300 shrink-0" />
          <span className="text-[11px] font-extrabold leading-none">
            +{diamonds}
          </span>
        </span>
      )}
      {/* Hearts chip — same dark-glass backing with a rose ring
          so the engagement pair reads as one chip family. Heart
          icon filled (not outlined) so the social signal pops at
          card-glance reading distance. */}
      {hearts !== null && (
        <span
          className="inline-flex items-center gap-1 px-2 h-7 rounded-md bg-black/60 backdrop-blur-md border border-rose-400/40 text-rose-200 tabular-nums"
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
      )}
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
