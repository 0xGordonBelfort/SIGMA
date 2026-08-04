"use client";

// TrendingRailCard — the large rectangular graphic card shared by the
// Terminal's two top carousels (Trending Now + Dex Boost). Pump.fun-
// trending proportions (212×132 — shrunk ~17% from the first 256×160
// pass per user review) in the locked Sigma ink language:
//
//   • Full-bleed token art (real image cover, else the token emoji large
//     on an ink radial — the board rows' fallback idiom) that zooms
//     slightly on hover.
//   • ALWAYS visible: $TICKER + the market cap big in the green-glow
//     idiom, pinned bottom-left over a legibility gradient.
//   • Resting overlays: rank numeral top-left + an optional per-rail chip
//     top-right (LIVE / Σ boosts) — these fade OUT on hover while the
//     detail overlay fades IN (the Communities trending-tile reveal
//     pattern): a stat-chip row with the rest of the metrics.
//   • Round 8: a locked-grammar reactions row BELOW the graphic (♥ hearts
//     bottom-left · ◆ diamonds bottom-right since 2026-08-03, the founder's
//     carousel-card order — the real CueCardReactions +
//     lifted useCardEngagement state from the rails, riding the
//     DiamondRewards bus), and a resting-visible ★ watchlist chip in the
//     graphic's bottom-right corner wired to the SAME useLocalFavorites
//     store the DEX table star + board-row "Add to Watchlist" use.
//   • Click / Enter / Space anywhere else → onOpen(entry) — the same
//     ?token= trading view the board rows open. Heart/star clicks stop
//     propagation. All marquee mechanics stay in the rails.

import { useRef, type ReactNode } from "react";
import { Star } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  CueCardReactions,
  type HeartTapRects,
} from "@/components/cuecards/CueCardReactions";
import { useLocalFavorites } from "@/lib/launchpad/useLocalFavorites";
import type { TerminalEntry } from "./terminalData";

function fmtCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return Math.round(n).toString();
}

const MC_GLOW = { textShadow: "0 0 8px rgba(74,222,128,0.45)" } as const;

export interface RailStat {
  label: string;
  value: string;
  tone?: "green" | "rose" | "amber";
}

export function railStatsForEntry(entry: TerminalEntry): RailStat[] {
  const up = entry.launch.change24h >= 0;
  return [
    {
      label: "24h",
      value: `${up ? "+" : ""}${entry.launch.change24h.toFixed(1)}%`,
      tone: up ? "green" : "rose",
    },
    { label: "Volume", value: `$${fmtCompact(entry.launch.volumeUsd24h)}` },
    { label: "Holders", value: fmtCompact(entry.launch.holders) },
  ];
}

export function TrendingRailCard({
  entry,
  rank,
  onOpen,
  rankClass = "text-ink-300",
  hoverBorderClass = "hover:border-white/30",
  focusRingClass = "focus-visible:ring-green-400/70",
  chip,
  stats,
  hearts,
  diamonds,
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
  /** Optional resting chip, top-right (LIVE pill / Σ boosts). */
  chip?: ReactNode;
  /** Hover-revealed metric chips (per rail). */
  stats: RailStat[];
  /** Locked reactions row (◆ left · ♥ right) — counts + cooldown state
   *  are LIFTED to the rail (useCardEngagement) so both marquee copies
   *  of a token update on one tap. */
  hearts: number;
  diamonds: number;
  hearted: boolean;
  onHeart: (id: string, rects: HeartTapRects) => void;
  /** Round 17: star-ADD reward — floating ★ + diamond burst + point
   *  credit on the shared DiamondRewards bus (the rail passes the lifted
   *  engagement's onStar). Only invoked when the toggle ADDS the token;
   *  un-star fires nothing. */
  onStar?: (
    id: string,
    rects: HeartTapRects,
    creatorRect?: DOMRect | null
  ) => void;
}) {
  const { launch } = entry;
  // Watchlist star — the SAME localStorage favorites store the DEX table
  // star column + board-row "Add to Watchlist" use (mint-keyed, synced
  // across mounts via the store's sync event, so both marquee copies and
  // the bottom-bar Watchlist drawer agree).
  const favorites = useLocalFavorites();
  const starred = favorites.has(launch.mint);
  // FX geometry: the burst flies to the reactions row's ◆ chip (shared via
  // this ref) and a diamond flies to the art (the creator stand-in — same
  // role the DEX row's avatar plays).
  const artRef = useRef<HTMLDivElement>(null);
  const diamondChipRef = useRef<HTMLSpanElement>(null);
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
      {/* ── The graphic (212×132) — everything that was the whole card. ── */}
      <div
        ref={artRef}
        className={cn(
          "relative h-[132px] overflow-hidden rounded-xl border border-white/10 bg-ink-900 transition-colors duration-150",
          hoverBorderClass
        )}
      >
      {/* Full-bleed art — zooms slightly on hover (Communities reveal). */}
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

      {/* Resting chrome — rank + chip, fading OUT on hover. */}
      <span
        className={cn(
          "pointer-events-none absolute left-1.5 top-1.5 rounded-md bg-black/60 px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums backdrop-blur-sm transition-opacity duration-200 group-hover/cue:opacity-0",
          rankClass
        )}
        style={{ textShadow: "0 1px 4px rgba(0,0,0,0.9)" }}
      >
        {rank}
      </span>
      {chip && (
        <span className="pointer-events-none absolute right-1.5 top-1.5 transition-opacity duration-200 group-hover/cue:opacity-0">
          {chip}
        </span>
      )}

      {/* Hover-revealed detail — the rest of the metrics fade in above
          the always-visible identity block (Communities tile pattern). */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 flex flex-col justify-start gap-1 p-2 opacity-0 transition-opacity duration-200 group-hover/cue:opacity-100 motion-reduce:opacity-100"
        style={{
          background:
            "linear-gradient(to bottom, rgba(0,0,0,0.72), rgba(0,0,0,0.18) 40%, rgba(0,0,0,0) 62%)",
        }}
        data-testid="rail-card-hover"
      >
        <div className="flex flex-wrap gap-1">
          {stats.map((s) => (
            <span
              key={s.label}
              className="rounded-md bg-black/65 px-1.5 py-0.5 backdrop-blur-sm"
            >
              <span className="block text-[7px] font-bold uppercase tracking-wide text-ink-400">
                {s.label}
              </span>
              <span
                className={cn(
                  "mt-px block text-[10px] font-extrabold tabular-nums",
                  s.tone === "green"
                    ? "text-green-400"
                    : s.tone === "rose"
                      ? "text-rose-400"
                      : s.tone === "amber"
                        ? "text-amber-300"
                        : "text-white"
                )}
              >
                {s.value}
              </span>
            </span>
          ))}
        </div>
      </div>

      {/* ALWAYS visible — $TICKER + big green-glow market cap. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 p-2">
        <span
          className="block truncate text-[11.5px] font-extrabold tracking-tight text-white pr-7"
          style={{ textShadow: "0 1px 5px rgba(0,0,0,0.9)" }}
        >
          ${launch.ticker}
        </span>
        <span className="mt-0.5 flex items-baseline gap-1">
          <span
            className="text-[17px] font-extrabold tabular-nums leading-none text-green-300"
            style={MC_GLOW}
          >
            ${fmtCompact(launch.marketCapUsd)}
          </span>
          <span className="text-[8px] font-bold uppercase tracking-[0.08em] text-ink-400">
            MC
          </span>
        </span>
      </div>

      {/* Watchlist ★ — resting-visible chip, bottom-right OF the graphic.
          Same store + fill/color idiom as the DEX table's star column;
          stopPropagation so toggling never opens the trading view.
          Round 17: ADDING fires the recovered star reward (floating ★ +
          diamond burst + point credit) via onStar — the DEX screener's
          add-only rule; removing stays FX-free. */}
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
                diamondRect:
                  diamondChipRef.current?.getBoundingClientRect() ?? null,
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
        title={starred ? "Remove from Watchlist" : "Watchlist + earn a diamond"}
        data-testid="rail-card-star"
        className={cn(
          "absolute bottom-1.5 right-1.5 z-10 inline-flex h-6 w-6 items-center justify-center rounded-md bg-black/60 backdrop-blur-sm transition-colors",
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
      </div>

      {/* ── Reactions row — CAROUSEL card: ♥ hearts bottom-left · ◆
          diamonds bottom-right (founder, 2026-08-03), OUTSIDE the graphic
          (cue-card grammar). The heart is the REAL engagement tap:
          DiamondRewards FX + 1h sigma:heart:<mint> cooldown via the rail's
          useCardEngagement. ── */}
      <CueCardReactions
        order="heart-first"
        id={launch.mint}
        hearts={hearts}
        diamonds={diamonds}
        hearted={hearted}
        onHeart={onHeart}
        className="mt-1.5 px-1"
        diamondRef={diamondChipRef}
      />
    </div>
  );
}
