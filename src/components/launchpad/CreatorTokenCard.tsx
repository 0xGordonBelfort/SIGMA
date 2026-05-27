"use client";

// CreatorTokenCard — the Pump.fun-style token card for the Creator
// Tokens / Sigma Creators main feed grid ONLY. Distinct from
// LaunchCueCard (the full-bleed overlay card still used when a token is
// quote-posted to the timeline) — that one is intentionally left
// unchanged.
//
// Pump.fun desktop card idiom: the token image is an INSET rounded
// square sitting on the card surface (it stands on its own but is
// clearly part of the card), with a sparkline blended into its lower
// edge. Below it, a clean left-aligned text block — NO chips/bubbles:
//   Name                                   (extrabold)
//   $TICKER                                 (dim)
//   $Market Cap  MC               +24h%     (bare text; Δ% colored)
//   ◦ by @creator • 2m ago                  (tiny avatar + dim text)
//   ◆ diamonds   ♥ hearts                   (bare text + small icons)
//   ▁▁▁▁ bonding curve ▁▁▁▁  42%            (thin flat bar)
//
// The interactive hover lift/border lives on the GRID WRAPPER (see
// LaunchpadPageLayout); this card adds a subtle image zoom on hover.

import { useMemo } from "react";
import { Headphones, Heart, Star } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLocalFavorites } from "@/lib/launchpad/useLocalFavorites";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { seedDiamonds, seedHearts } from "./EngagementCounters";
import type { FakeSigmaLaunch } from "./fakeLaunches";

export function CreatorTokenCard({ launch }: { launch: FakeSigmaLaunch }) {
  const favorites = useLocalFavorites();
  const starred = favorites.has(launch.mint);
  const isPresale = launch.kind === "max" && launch.phase === "presale";
  const up = launch.change24h >= 0;

  // Diamond + heart counts — the SAME seeds the live modal's counters
  // use, so a token's feed card and its trading modal agree.
  const diamonds = useMemo(() => seedDiamonds(launch.mint), [launch.mint]);
  const hearts = useMemo(() => seedHearts(launch.mint), [launch.mint]);

  // Bonding-curve progress toward the $69K graduation (shared with the
  // page right rail via the exported helper so a token reads the same
  // everywhere).
  const bondingPct = useMemo(() => bondingCurvePct(launch), [launch]);

  // Sparkline blended into the image's lower edge (live/graduated only).
  const sparkline = useMemo(() => {
    if (isPresale) return null;
    const pts = launch.chartSeries;
    if (!pts || pts.length < 2) return null;
    const w = 100;
    const h = 28;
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
    return { line, area: `${line} L ${w} ${h} L 0 ${h} Z`, w, h };
  }, [isPresale, launch.chartSeries]);

  const creatorAvatar = launch.mockHost?.avatarUrl ?? launch.imageUrl ?? null;

  return (
    <article className="group flex h-full w-full flex-col gap-2.5 bg-ink-900 p-2.5">
      {/* IMAGE — inset rounded square. Stands on its own, yet clearly
          part of the card (sits on the card surface with even padding). */}
      <div className="relative w-full shrink-0 aspect-square overflow-hidden rounded-xl bg-ink-950 ring-1 ring-inset ring-white/5">
        {launch.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={launch.imageUrl}
            alt=""
            aria-hidden
            className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
          />
        ) : (
          <div
            aria-hidden
            className="absolute inset-0 flex items-center justify-center transition-transform duration-300 group-hover:scale-[1.04]"
            style={{
              background: isPresale
                ? "radial-gradient(circle at 50% 42%, rgba(74,222,128,0.20) 0%, rgba(0,0,0,0) 60%)"
                : "radial-gradient(circle at 50% 42%, rgba(255,255,255,0.10) 0%, rgba(0,0,0,0) 60%)",
            }}
          >
            <span
              className="select-none leading-none"
              style={{ fontSize: 96, filter: "drop-shadow(0 4px 24px rgba(0,0,0,0.55))" }}
            >
              {launch.emoji}
            </span>
          </div>
        )}

        {/* LIVE pill — top-left, only when broadcasting. */}
        {launch.isLive && (
          <span
            className="absolute top-1.5 left-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-black/65 backdrop-blur-sm text-white text-[8px] font-extrabold tracking-wider"
            style={{ boxShadow: "0 0 10px rgba(74, 222, 128, 0.4)" }}
          >
            {launch.liveMode === "audio" ? (
              <>
                <Headphones size={8} className="text-green-300" />
                LIVE VOICE
              </>
            ) : (
              <>
                <span
                  className="h-1 w-1 rounded-full bg-green-400 animate-pulse"
                  style={{ boxShadow: "0 0 6px rgba(74,222,128,1)" }}
                />
                LIVE
              </>
            )}
          </span>
        )}

        {/* Favorites star — top-right, revealed on hover (or persistent
            when starred) so the resting card stays clean. */}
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
            "absolute top-1.5 right-1.5 h-6 w-6 inline-flex items-center justify-center rounded-full backdrop-blur-md border transition",
            starred
              ? "opacity-100 bg-yellow-500/20 border-yellow-400/55 text-yellow-300"
              : "opacity-0 group-hover:opacity-100 bg-black/45 border-white/15 text-ink-100 hover:bg-black/65"
          )}
        >
          <Star size={11} fill={starred ? "currentColor" : "none"} strokeWidth={1.8} />
        </button>

        {/* Sparkline blended into the image's lower edge. */}
        {sparkline && (
          <>
            <div
              aria-hidden
              className="absolute inset-x-0 bottom-0 h-12 pointer-events-none"
              style={{
                background:
                  "linear-gradient(0deg, rgba(9,9,11,0.85) 0%, rgba(0,0,0,0) 100%)",
              }}
            />
            <svg
              aria-hidden
              viewBox={`0 0 ${sparkline.w} ${sparkline.h}`}
              preserveAspectRatio="none"
              className="absolute inset-x-0 bottom-0 h-9 w-full pointer-events-none"
            >
              <defs>
                <linearGradient id={`ctc-spark-${launch.mint}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="rgb(74,222,128)" stopOpacity="0.35" />
                  <stop offset="100%" stopColor="rgb(74,222,128)" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path d={sparkline.area} fill={`url(#ctc-spark-${launch.mint})`} />
              <path
                d={sparkline.line}
                fill="none"
                stroke="rgb(74,222,128)"
                strokeWidth={1.4}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </svg>
          </>
        )}
      </div>

      {/* CONTENT — clean left-aligned text, no chips. */}
      <div className="flex flex-1 min-h-0 flex-col">
        {/* TOP ROW — name on the left, hearts + diamonds on the right,
            on the same eyeline (sized ~the name) with clean space between. */}
        <div className="flex items-center justify-between gap-3">
          <h3 className="min-w-0 flex-1 truncate text-[15px] font-extrabold text-white leading-tight">
            {launch.name}
          </h3>
          <div className="shrink-0 flex items-center gap-3 text-[15px] font-extrabold tabular-nums leading-none">
            <span
              className="inline-flex items-center gap-1 text-rose-300"
              title={`${hearts.toLocaleString()} hearts`}
            >
              <Heart size={14} className="shrink-0" fill="currentColor" strokeWidth={0} />
              {formatCompact(hearts)}
            </span>
            <span
              className="inline-flex items-center gap-1 text-green-300"
              title={`${diamonds.toLocaleString()} diamonds`}
            >
              <DiamondGlyph size={14} className="shrink-0" />
              {formatCompact(diamonds)}
            </span>
          </div>
        </div>
        <p className="truncate text-[12px] font-medium text-ink-400 leading-tight">
          ${launch.ticker}
        </p>

        {/* Market cap + 24h change — bigger now that the engagement
            metrics moved up; extra top margin gives them room to breathe. */}
        <div className="mt-3 flex items-baseline gap-1.5">
          <span className="text-[20px] font-extrabold tabular-nums text-white leading-none">
            ${formatCompact(launch.marketCapUsd)}
          </span>
          <span className="text-[11px] font-bold uppercase tracking-wide text-ink-500">
            MC
          </span>
          <span
            className={cn(
              "ml-auto text-[16px] font-bold tabular-nums leading-none",
              up ? "text-green-400" : "text-rose-400"
            )}
          >
            {up ? "+" : ""}
            {launch.change24h.toFixed(1)}%
          </span>
        </div>

        {/* Creator + age — bare text with a tiny avatar. */}
        <div className="mt-1.5 flex items-center gap-1.5 min-w-0 text-[11px] text-ink-400">
          {creatorAvatar ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={creatorAvatar}
              alt=""
              aria-hidden
              className="h-8 w-8 shrink-0 rounded-md object-cover"
            />
          ) : (
            <span className="h-8 w-8 shrink-0 rounded-md bg-ink-700" aria-hidden />
          )}
          <span className="truncate">by @{launch.creator}</span>
          <span className="text-ink-600 shrink-0">•</span>
          <span className="shrink-0 tabular-nums">{formatAge(launch.launchedAt)}</span>
        </div>

        {/* Bonding curve — thin flat bar pinned to the bottom. */}
        <div className="mt-auto pt-2.5 flex items-center gap-2">
          <div className="h-1 flex-1 rounded-full bg-ink-800 overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${bondingPct}%`,
                background: isPresale
                  ? "linear-gradient(90deg, rgba(59,130,246,0.9), rgba(96,165,250,0.7))"
                  : "linear-gradient(90deg, rgba(34,197,94,0.9), rgba(134,239,172,0.7))",
              }}
            />
          </div>
          <span className="shrink-0 text-[10px] font-bold tabular-nums text-ink-500">
            {bondingPct >= 100 ? "100%" : `${Math.round(bondingPct)}%`}
          </span>
        </div>
      </div>
    </article>
  );
}

/* ── Helpers ───────────────────────────────────────────────── */

/** Bonding-curve progress (0-100) toward the $69K graduation. Presales
 *  use their real SOL raise; live/fair tokens use a deterministic seeded
 *  climb (the app models the bonding curve as a mock progress separate
 *  from market cap — same as the live modal's BondingCurveBar). Exported
 *  so the page right rail shows the SAME value for a given token. */
export function bondingCurvePct(launch: FakeSigmaLaunch): number {
  const isPresale = launch.kind === "max" && launch.phase === "presale";
  if (isPresale) {
    const target = launch.graduationSol || 1;
    return clampPct(((launch.raisedSol ?? 0) / target) * 100);
  }
  return seededBondingPct(launch.mint);
}

function clampPct(n: number): number {
  return Math.min(100, Math.max(0, n));
}

/** Deterministic mock bonding-curve % per seed (mint or market id) for
 *  live/fair tokens AND prediction markets — the real on-chain curve
 *  fills toward the $69K graduation; our fake dataset sits past it, so
 *  the feed/rail show a seeded climb for the Pump.fun look. Range
 *  ~22-97%. Shared by the Predictions surfaces so a market reads the
 *  same everywhere, exactly like a token. */
export function seededBondingPct(mint: string): number {
  let h = 2166136261;
  for (let i = 0; i < mint.length; i++) {
    h ^= mint.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const u = (h >>> 0) / 0xffffffff;
  return Math.round(22 + u * 75);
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
