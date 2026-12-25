"use client";

// TrendingRailCard — the large rectangular graphic card shared by the
// Terminal's two top carousels (Trending Now + Dex Boost) and every
// PageRailAlternator mount (Communities / Profile / For You).
// Founder-simplified 2026-08-17 ("exact rules"):
//
//   • REST shows ONLY the identity, bottom-left: $TICKER and the market
//     cap — number and "MC" both WHITE at the same size — over the
//     legibility gradient. No rank, no chips, no star, no reactions row.
//   • HOVER (or keyboard focus) reveals: the watchlist ★ top-right, the
//     ♥ heart bottom-right, and top-left the rank numeral in a
//     square-rounded BORDER chip with the token's Σ Dex Boost points
//     directly to its right (gold — the app-wide "boost = gold"
//     language; read from the same useDexBoosts store the Dex Boost rail
//     ranks with).
//   • The heart is the REAL engagement tap — same onHeart bus
//     (useCardEngagement → DiamondRewards) as before, so the flutter +
//     diamond explosion FX are unchanged; only the trigger moved onto
//     the art. diamondRect is null now (there is no ◆ counter on the
//     card) — the bus skips the fly-to-counter leg and keeps the burst.
//   • Click / Enter / Space anywhere else → onOpen(entry). Heart/star
//     clicks stop propagation. All marquee mechanics stay in the rails.

import { useRef } from "react";
import { Heart, Star } from "lucide-react";
import { cn } from "@/lib/utils";
import type { HeartTapRects } from "@/components/cuecards/CueCardReactions";
import { useLocalFavorites } from "@/lib/launchpad/useLocalFavorites";
import { useDexBoosts } from "@/lib/launchpad/useDexBoosts";
import type { TerminalEntry } from "./terminalData";

/** Exported for the phone homepage's banners (feed/home/TrendingBanners),
 *  which print the same market cap in the same grammar. */
export function fmtCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000_000) return `${(n / 1_000_000_000_000).toFixed(1)}T`;
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return Math.round(n).toString();
}

// Hover-only chrome: hidden at rest, revealed on card hover — and on
// keyboard focus within, so the star/heart stay reachable without a mouse.
const HOVER_REVEAL =
  "opacity-0 transition-opacity duration-200 group-hover/cue:opacity-100 group-focus-within/cue:opacity-100 motion-reduce:opacity-100";

export function TrendingRailCard({
  entry,
  rank,
  onOpen,
  rankClass = "text-ink-300",
  hoverBorderClass = "hover:border-white/30",
  focusRingClass = "focus-visible:ring-green-400/70",
  hearts,
  hearted,
  onHeart,
  onStar,
}: {
  entry: TerminalEntry;
  rank: number;
  onOpen: (entry: TerminalEntry) => void;
  /** Rank numeral tint — per-rail accent (e.g. amber for Dex Boost). */
  rankClass?: string;
  hoverBorderClass?: string;
  focusRingClass?: string;
  /** Heart count + cooldown state — LIFTED to the rail
   *  (useCardEngagement) so both marquee copies of a token update on one
   *  tap. */
  hearts: number;
  hearted: boolean;
  onHeart: (id: string, rects: HeartTapRects) => void;
  /** Round 17: star-ADD reward — floating ★ + diamond burst + point
   *  credit on the shared DiamondRewards bus. Only invoked when the
   *  toggle ADDS the token; un-star fires nothing. */
  onStar?: (
    id: string,
    rects: HeartTapRects,
    creatorRect?: DOMRect | null
  ) => void;
}) {
  const { launch } = entry;
  // Watchlist star — the SAME localStorage favorites store the DEX table
  // star column + board-row "Add to Watchlist" use.
  const favorites = useLocalFavorites();
  const starred = favorites.has(launch.mint);
  // Σ Boost Score — same store the Dex Boost rail ranks with, so the
  // hover readout and the gold rail can never disagree.
  const boosts = useDexBoosts();
  const boostScore = boosts.scoreOf(launch.ticker);
  // FX geometry: the star's diamond flies to the art (the creator
  // stand-in — same role the DEX row's avatar plays).
  const artRef = useRef<HTMLDivElement>(null);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(entry)}
      onKeyDown={(e) => {
        // Inner heart/star buttons handle their own Enter/Space — don't
        // ALSO open the trading view when their keydowns bubble here.
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen(entry);
        }
      }}
      data-testid="rail-card"
      className={cn(
        "group/cue relative w-[212px] shrink-0 rounded-xl text-left cursor-pointer focus:outline-none focus-visible:ring-2",
        focusRingClass
      )}
    >
      {/* ── The graphic (212×132) — the whole card since round 8's
            reactions row was founder-retired (2026-08-17). ── */}
      <div
        ref={artRef}
        className={cn(
          "relative h-[132px] overflow-hidden rounded-xl border border-white/10 bg-ink-900 transition-colors duration-150",
          hoverBorderClass
        )}
      >
        {/* Full-bleed art — zooms slightly on hover. */}
        <div className="absolute inset-0 transition-transform duration-300 ease-out group-hover/cue:scale-[1.06]">
          {launch.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={launch.imageUrl}
              alt=""
              aria-hidden
              loading="lazy"
              decoding="async"
              className="absolute inset-0 h-full w-full object-cover"
            />
          ) : (
            <span
              aria-hidden
              className="absolute inset-0 flex items-center justify-center text-[58px] leading-none"
              style={{
                background:
                  "radial-gradient(circle at 50% 42%, rgba(255,255,255,0.08) 0%, rgba(0,0,0,0) 62%)",
              }}
            >
              {launch.emoji}
            </span>
          )}
        </div>

        {/* Legibility gradient — always on so the resting MC/$TICKER read. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[58%] bg-gradient-to-t from-black/85 via-black/35 to-transparent"
        />

        {/* HOVER chrome, top-left — rank in a square-rounded border chip,
            Σ boost points directly to its right. */}
        <span
          className={cn(
            "pointer-events-none absolute left-1.5 top-1.5 z-10 flex items-center gap-1",
            HOVER_REVEAL
          )}
          data-testid="rail-card-rank"
        >
          <span
            className={cn(
              "grid h-7 min-w-[28px] place-items-center rounded-md border border-white/30 bg-black/70 px-1.5 font-mono text-[13px] font-extrabold tabular-nums backdrop-blur-md",
              rankClass
            )}
            style={{ textShadow: "0 1px 4px rgba(0,0,0,0.9)" }}
          >
            {rank}
          </span>
          <span className="inline-flex h-7 items-center gap-1 rounded-md bg-black/70 px-2 backdrop-blur-md">
            <span
              aria-hidden
              className="text-[13px] font-black leading-none text-amber-300"
              style={{ textShadow: "0 1px 4px rgba(0,0,0,0.9)" }}
            >
              Σ
            </span>
            <span
              className="text-[13px] font-extrabold leading-none tabular-nums text-amber-300"
              style={{ textShadow: "0 1px 4px rgba(0,0,0,0.9)" }}
            >
              {fmtCompact(boostScore)}
            </span>
          </span>
        </span>

        {/* REST identity — $TICKER + market cap, bottom-left. Number and
            "MC" share one span: same size, same white (founder rule). */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 p-2">
          <span
            className="block truncate text-[11.5px] font-extrabold tracking-tight text-white"
            style={{ textShadow: "0 1px 5px rgba(0,0,0,0.9)" }}
          >
            ${launch.ticker}
          </span>
          <span
            className="mt-0.5 block text-[17px] font-extrabold tabular-nums leading-none text-white"
            style={{ textShadow: "0 1px 5px rgba(0,0,0,0.9)" }}
          >
            ${fmtCompact(launch.marketCapUsd)} MC
          </span>
        </div>

        {/* HOVER star — top-right. Same favorites store + add-only reward
            rule as before; only the seat and the reveal changed. */}
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const trigger = e.currentTarget as HTMLElement;
            const added = favorites.toggle(launch.mint);
            if (added && onStar) {
              onStar(
                launch.mint,
                {
                  heartRect: trigger.getBoundingClientRect(),
                  diamondRect: null,
                },
                artRef.current?.getBoundingClientRect() ?? null
              );
            }
          }}
          aria-pressed={starred}
          aria-label={
            starred
              ? `Remove $${launch.ticker} from watchlist`
              : `Add $${launch.ticker} to watchlist — earns a diamond`
          }
          title={
            starred ? "Remove from Watchlist" : "Watchlist + earn a diamond"
          }
          data-testid="rail-card-star"
          className={cn(
            "absolute right-1.5 top-1.5 z-10 inline-flex h-6 w-6 items-center justify-center rounded-md bg-black/60 backdrop-blur-sm transition-colors focus-visible:opacity-100",
            HOVER_REVEAL,
            starred
              ? "text-yellow-300 hover:text-yellow-200"
              : "text-white/70 hover:text-white"
          )}
        >
          <Star
            size={13}
            fill={starred ? "currentColor" : "none"}
            strokeWidth={1.8}
          />
        </button>

        {/* HOVER heart — bottom-right. The REAL engagement tap: same
            DiamondRewards flutter + diamond explosion + 1h cooldown as the
            retired reactions row (the rail's lifted onHeart), rose idiom
            from CueCardReactions. */}
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onHeart(launch.mint, {
              heartRect: e.currentTarget.getBoundingClientRect(),
              diamondRect: null,
            });
          }}
          aria-pressed={hearted}
          aria-label={`Heart $${launch.ticker}`}
          data-testid="rail-card-heart"
          className={cn(
            "absolute bottom-1.5 right-1.5 z-10 inline-flex h-6 items-center gap-1 rounded-md bg-black/60 px-1.5 backdrop-blur-sm transition will-change-transform active:scale-90 focus-visible:opacity-100",
            HOVER_REVEAL,
            hearted ? "text-rose-200" : "text-rose-300 hover:text-rose-200"
          )}
        >
          <Heart
            size={12}
            fill={hearted ? "currentColor" : "none"}
            strokeWidth={2}
            className={cn("transition-transform", hearted && "scale-110")}
          />
          <span className="text-[10px] font-extrabold tabular-nums">
            {fmtCompact(hearts)}
          </span>
        </button>
      </div>
    </div>
  );
}
