"use client";

// LaunchTokenCard — the DEX-side analogue of LivePredictionCard. One
// full-bleed snap card per live token. Visual treatment mirrors the
// LivePredictionCard family so the brand reads as ONE app across
// /prediction-markets, /dex, and /launchpad:
//
//   1. Full-bleed background (token artwork OR emoji-on-radial fallback)
//   2. Two stacked dark gradient overlays for legibility
//   3. Mid-card SVG sparkline (Sigma-green stroke + soft area gradient)
//   4. Bottom content block: emoji + ticker + name + tagline,
//      price + 24h chip, market cap + volume + holders chips,
//      single primary "Trade" CTA
//
// Whole-card tap fires `onSelect(mint)`. The "pinned" visual state is
// owned by the parent — same gesture model the prediction cards use
// (selected → brighter border + lift + halo).
//
// `compact` shrinks the chart + collapses the tagline so two of
// these tiles fit in a 2-up grid inside the standard 640px main
// column. Banner mode keeps the full single-column treatment.

import { useMemo } from "react";
import { TrendingDown, TrendingUp, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import type { FakeSigmaLaunch } from "./fakeLaunches";

interface LaunchTokenCardProps {
  token: FakeSigmaLaunch;
  /** Whether this card is currently the pinned one in the parent's
   *  selection state. Drives stroke highlight + halo. */
  pinned?: boolean;
  /** Compact layout — half-width grid tile vs full banner. */
  compact?: boolean;
}

export function LaunchTokenCard({
  token,
  pinned = false,
  compact = false,
}: LaunchTokenCardProps) {
  // Sparkline path. Pre-computed once per render so we don't redo
  // the layout math on hover. `compact` shrinks the chart height so
  // the bottom info block stays legible inside a 280px tile.
  const sparkline = useMemo(() => {
    if (!token.chartSeries || token.chartSeries.length < 2) return null;
    const w = 100;
    const h = 30;
    const pts = token.chartSeries;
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
  }, [token.chartSeries]);

  const up = token.change24h >= 0;
  const toneText = up ? "text-green-300" : "text-rose-300";
  const toneRing = up ? "ring-green-400/40" : "ring-rose-400/40";
  const tonePill = up
    ? "bg-green-500/15 border-green-400/45 text-green-200"
    : "bg-rose-500/15 border-rose-400/45 text-rose-200";

  return (
    <article
      className={cn(
        "relative h-full w-full overflow-hidden rounded-2xl text-left",
        // Two-layer background:
        //  • If the creator uploaded artwork, full-bleed it.
        //  • Otherwise, a radial sigma-green-tinted ink wash carries
        //    the emoji glyph at the center. Either way the gradient
        //    overlays below land on a dark surface so text reads.
        token.imageUrl ? "bg-ink-900" : "bg-gradient-to-br from-ink-900 to-ink-950"
      )}
    >
      {/* Background — either an <img> object-cover or a giant emoji
          ghosted into the canvas. Decorative; aria-hidden. */}
      {token.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={token.imageUrl}
          alt=""
          aria-hidden
          className="absolute inset-0 w-full h-full object-cover opacity-90"
        />
      ) : (
        <div
          aria-hidden
          className="absolute inset-0 flex items-center justify-center"
          style={{
            background:
              "radial-gradient(circle at 50% 38%, rgba(74,222,128,0.18) 0%, rgba(0,0,0,0) 60%)",
          }}
        >
          <span
            className="select-none leading-none"
            style={{
              fontSize: compact ? 96 : 144,
              filter: "drop-shadow(0 4px 24px rgba(0,0,0,0.55))",
              opacity: 0.92,
            }}
          >
            {token.emoji}
          </span>
        </div>
      )}
      {/* Top vignette + bottom legibility scrim — same two-layer
          approach the prediction cue card uses. */}
      <div
        aria-hidden
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(180deg, rgba(0,0,0,0.45) 0%, rgba(0,0,0,0) 30%, rgba(0,0,0,0) 60%, rgba(0,0,0,0.78) 100%)",
        }}
      />
      <div
        aria-hidden
        className="absolute inset-x-0 bottom-0 h-1/2"
        style={{
          background:
            "linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.88) 100%)",
        }}
      />

      {/* Top-right corner — 24h change pill. Glows the matching tone
          so a quick glance reads green/red without needing the chart. */}
      <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
        <span
          className={cn(
            "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider border tabular-nums backdrop-blur-md",
            tonePill
          )}
          style={{
            textShadow: up
              ? "0 0 6px rgba(74,222,128,0.6)"
              : "0 0 6px rgba(251,113,133,0.6)",
          }}
        >
          {up ? <TrendingUp size={10} /> : <TrendingDown size={10} />}
          {up ? "+" : ""}
          {token.change24h.toFixed(1)}%
        </span>
      </div>

      {/* Top-left corner — ticker chip (gives the user something to
          read immediately even before they parse the bottom block). */}
      <div className="absolute top-2.5 left-2.5">
        <span
          className={cn(
            "inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-widest text-white bg-black/55 border border-white/15 backdrop-blur-md ring-1",
            toneRing
          )}
        >
          <span className="text-[12px] leading-none">{token.emoji}</span>
          {token.ticker}
        </span>
      </div>

      {/* Sparkline overlay — sits mid-card so it reads as the
          "background" trend without competing with the text block.
          Width 100% of the card; height tuned per layout mode. */}
      {sparkline && (
        <div
          aria-hidden
          className={cn(
            "absolute inset-x-0 pointer-events-none",
            compact ? "top-[42%] h-[28%]" : "top-[40%] h-[32%]"
          )}
        >
          <svg
            viewBox={`0 0 ${sparkline.w} ${sparkline.h}`}
            preserveAspectRatio="none"
            className="w-full h-full"
          >
            <defs>
              <linearGradient
                id={`spark-${token.mint}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop
                  offset="0%"
                  stopColor={up ? "rgb(74,222,128)" : "rgb(251,113,133)"}
                  stopOpacity="0.45"
                />
                <stop
                  offset="100%"
                  stopColor={up ? "rgb(74,222,128)" : "rgb(251,113,133)"}
                  stopOpacity="0"
                />
              </linearGradient>
            </defs>
            <path d={sparkline.area} fill={`url(#spark-${token.mint})`} />
            <path
              d={sparkline.line}
              fill="none"
              stroke={up ? "rgb(74,222,128)" : "rgb(251,113,133)"}
              strokeWidth={1.4}
              strokeLinejoin="round"
              strokeLinecap="round"
              style={{
                filter: up
                  ? "drop-shadow(0 0 4px rgba(74,222,128,0.7))"
                  : "drop-shadow(0 0 4px rgba(251,113,133,0.7))",
              }}
            />
          </svg>
        </div>
      )}

      {/* Bottom content block — name + tagline + price/cap + CTA. */}
      <div
        className={cn(
          "absolute inset-x-0 bottom-0 p-3 flex flex-col gap-2",
          compact ? "" : "p-4 gap-2.5"
        )}
      >
        <div className="space-y-0.5">
          <h3
            className={cn(
              "font-extrabold text-white leading-tight",
              compact ? "text-[14px]" : "text-[16px]"
            )}
          >
            {token.name}
          </h3>
          {!compact && (
            <p className="text-[11px] text-ink-300 leading-snug line-clamp-2">
              {token.tagline}
            </p>
          )}
        </div>

        {/* Price + market cap line — big, tabular. Holder count sits
            inline as a chip so the row reads as one financial summary. */}
        <div className="flex items-end justify-between gap-2">
          <div className="min-w-0">
            <div
              className={cn(
                "font-extrabold tabular-nums text-white leading-none",
                compact ? "text-[18px]" : "text-[22px]"
              )}
              style={{
                textShadow: up
                  ? "0 0 10px rgba(74,222,128,0.4)"
                  : "0 0 10px rgba(251,113,133,0.4)",
              }}
            >
              {formatPrice(token.priceUsd)}
            </div>
            <div className="mt-1 text-[10px] text-ink-400 tabular-nums">
              ${formatCompact(token.marketCapUsd)} mcap · $
              {formatCompact(token.volumeUsd24h)} vol
            </div>
          </div>
          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-ink-200 bg-black/55 border border-white/10 rounded-full px-2 py-0.5 backdrop-blur-md tabular-nums shrink-0">
            <Users size={10} className="text-ink-300" />
            {formatCompact(token.holders)}
          </span>
        </div>

        {/* Single primary CTA — "Trade" pushes selection to the right
            rail (the card's onClick handler already does the same
            thing, but a dedicated CTA gives users a clearer
            interactive target than tap-anywhere on the bigger
            banner). Polymarket-style outline plate so the chrome
            stays consistent with the Buy YES / Buy NO buttons on
            the prediction cards. */}
        {!compact && (
          <button
            type="button"
            // Bubble up — the parent card button handles selection;
            // stopPropagation would block it. We DO stop here only
            // to feel like a "real" button, then re-fire selection
            // via the outer container's click handler.
            className="mt-1 h-10 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/45 hover:border-emerald-400/70 text-emerald-200 hover:text-emerald-100 text-[12px] font-extrabold uppercase tracking-wider transition-all duration-150 hover:-translate-y-px hover:shadow-lg active:scale-[0.97]"
          >
            Trade {token.ticker}
          </button>
        )}
      </div>

      {/* Selection halo — only renders when pinned. Same soft green
          glow PredictionMarketsPageLayout applies via outer-ring
          but inside the card so it stays attached to the artwork. */}
      {pinned && (
        <div
          aria-hidden
          className="absolute inset-0 rounded-2xl pointer-events-none"
          style={{
            boxShadow:
              "inset 0 0 0 1.5px rgba(74,222,128,0.55), 0 0 24px -6px rgba(74,222,128,0.45)",
          }}
        />
      )}
    </article>
  );
}

/** Format a USD price — handles sub-cent micros (BONK-style) by
 *  rendering with significant-digit precision rather than fixed
 *  decimals. */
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
