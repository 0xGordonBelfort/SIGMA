"use client";

// CueCardStar — the resting-visible watchlist ★ chip on cue-card art
// (round 19; the rail cards' r17 idiom, shared instead of triplicated).
// The toggle always writes the SAME useLocalFavorites store the rails /
// DEX table / header ⭐ dropdown read (key = token MINT for launches,
// MARKET ID for prediction markets — markets have no mint; they persist
// + fire FX but don't surface in the token-universe watchlist lists).
// ADDING fires the recovered star reward through the caller's onStar
// (useCardEngagement.onStar — floating ★ + diamond burst + point credit
// on the real DiamondRewards bus, add-only, 1h sigma:star:<id> stamp).
// Un-star fires nothing. stopPropagation on click AND keydown so the
// card click-through / wrapper role=buttons never fire.

import { Star } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLocalFavorites } from "@/lib/launchpad/useLocalFavorites";
import type { HeartTapRects } from "./CueCardReactions";

export function CueCardStar({
  id,
  label,
  corner,
  positionClass,
  appearOnHover = false,
  onStar,
  diamondRef,
  artRef,
}: {
  /** Favorites key — token MINT for launches; MARKET ID for markets. */
  id: string;
  /** Accessible name fragment, e.g. "$TICKER" or the market question. */
  label: string;
  /** Locked corners (round 19): creator tokens + markets top-right,
   *  pre-sales bottom-right. */
  corner: "top-right" | "bottom-right";
  /** Round 22: override the corner position classes entirely (e.g. the
   *  creator card slides the star LEFT of a live LIVE pill). */
  positionClass?: string;
  /** Round 22 (creator cards): chip is hidden at rest and appears on
   *  card hover — and on keyboard focus, so tab users still reach it. */
  appearOnHover?: boolean;
  /** The r17 star reward (useCardEngagement.onStar). Omitted → the
   *  chip still toggles the store, just without FX. */
  onStar?: (
    id: string,
    rects: HeartTapRects,
    creatorRect?: DOMRect | null
  ) => void;
  /** The card's ◆ counter (burst flight target). */
  diamondRef?: React.RefObject<HTMLSpanElement | null>;
  /** The card art (creator-diamond flight target). */
  artRef?: React.RefObject<HTMLElement | null>;
}) {
  const favorites = useLocalFavorites();
  const starred = favorites.has(id);
  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const trigger = e.currentTarget as HTMLElement;
        const added = favorites.toggle(id);
        if (added && onStar) {
          onStar(
            id,
            {
              heartRect: trigger.getBoundingClientRect(),
              diamondRect: diamondRef?.current?.getBoundingClientRect() ?? null,
            },
            artRef?.current?.getBoundingClientRect() ?? null
          );
        }
      }}
      onKeyDown={(e) => e.stopPropagation()}
      aria-pressed={starred}
      aria-label={
        starred
          ? `Remove ${label} from watchlist`
          : `Add ${label} to watchlist — earns a diamond`
      }
      title={starred ? "Remove from Watchlist" : "Watchlist + earn a diamond"}
      data-testid="cue-card-star"
      className={cn(
        "absolute z-10 inline-flex h-6 w-6 items-center justify-center rounded-md bg-black/60 backdrop-blur-sm transition-colors",
        positionClass ??
          (corner === "top-right" ? "right-1.5 top-1.5" : "bottom-1.5 right-1.5"),
        appearOnHover &&
          "opacity-0 transition-[opacity,color] duration-200 focus-visible:opacity-100 group-hover:opacity-100",
        starred
          ? "text-yellow-300 hover:text-yellow-200"
          : "text-white/70 hover:text-white"
      )}
    >
      <Star size={13} fill={starred ? "currentColor" : "none"} strokeWidth={1.8} />
    </button>
  );
}
