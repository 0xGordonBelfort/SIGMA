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

/**
 * Find the ◆ counter that belongs to THIS star's item when the card itself
 * doesn't own one.
 *
 * Why this exists: since the point-of-action inversion (founder 2026-08-04)
 * `diamondRect` is the DESTINATION of the star's first flying diamond, not
 * the burst origin — so a missing rect no longer just relocates the burst,
 * it silently DELETES a flight the founder asked for. Most hosts hand us a
 * real `diamondRef`, but the TIMELINE layout of the cue cards deliberately
 * renders no in-card ♥/◆ pair (the d49be19 de-dup convention: on timeline
 * surfaces the metrics live ONLY in the engagement row underneath). On those
 * surfaces the item's diamond counter is that row's ◆ — which is exactly the
 * counter the founder means by "the token's diamond counter".
 *
 * The lookup reuses the house scoped-querySelector idiom (DecksDrawer already
 * resolves a row's ◆ this way) against the engagement row's existing stable
 * hook. It climbs from the star outward and takes the FIRST ancestor that
 * contains a counter; if that ancestor contains MORE than one we have climbed
 * past the item boundary into the feed list, so we abort rather than fly a
 * diamond to a neighbouring post. No match → null → the flight is skipped,
 * exactly as before.
 *
 * DEPTH (measured 2026-08-04, /preview?view=foryou "Creators" tab at
 * 1680×1000): the "more than one → bail" rule is what actually finds the item
 * boundary; MAX_CLIMB is only how far we are willing to look before giving up,
 * and 8 was too short for real markup. On the Creators tab the star sits 9
 * ancestors below its item wrapper — button › title row › text column › content
 * row › card row › article › grid cell › grid › role=link card › ITEM — so the
 * climb gave up one level early and returned null, dropping the flight to the
 * token's ◆ that the founder asked for. 10 clears the deepest item shape in the
 * app; the next level up (the list) always holds many counters, so the bail
 * still stops it there. Raising the cap can only ADD resolutions — the loop
 * returns at the FIRST ancestor that has a hit, so every surface that already
 * resolved resolves identically.
 */
const MAX_CLIMB = 10;

function findItemDiamondRect(trigger: HTMLElement): DOMRect | null {
  let node: HTMLElement | null = trigger;
  for (let depth = 0; node && depth < MAX_CLIMB; depth++) {
    const hits = node.querySelectorAll<HTMLElement>(
      '[data-testid="engagement-diamonds"]'
    );
    if (hits.length === 1) return hits[0].getBoundingClientRect();
    if (hits.length > 1) return null; // climbed past the item — bail
    node = node.parentElement;
  }
  return null;
}

export function CueCardStar({
  id,
  label,
  corner = "top-right",
  positionClass,
  appearOnHover = false,
  inline = false,
  onStar,
  diamondRef,
  artRef,
  creatorRef,
}: {
  /** Favorites key — token MINT for launches; MARKET ID for markets. */
  id: string;
  /** Accessible name fragment, e.g. "$TICKER" or the market question. */
  label: string;
  /** Locked corners (round 19): creator tokens + markets top-right,
   *  pre-sales bottom-right. Ignored in `inline` mode (the chip is not
   *  positioned there), which is why it defaults. */
  corner?: "top-right" | "bottom-right";
  /** Round 22: override the corner position classes entirely (e.g. the
   *  creator card slides the star LEFT of a live LIVE pill). */
  positionClass?: string;
  /** Round 22 (creator cards): chip is hidden at rest and appears on
   *  card hover — and on keyboard focus, so tab users still reach it. */
  appearOnHover?: boolean;
  /** INLINE mode (2026-08-03, founder): the star is not a positioned
   *  corner chip on the art but a normal flow child sitting immediately
   *  AFTER the card title, on the title's own eyeline. It wears the house
   *  ⋮-trigger chrome (CueCardMenu's TRIGGER_CLASS recipe — 24px square,
   *  inset hairline, ink-400 → white on hover) so the title row reads as
   *  one control pair. Always visible at rest: `positionClass` /
   *  `appearOnHover` are corner-mode concerns and are ignored here. */
  inline?: boolean;
  /** The r17 star reward (useCardEngagement.onStar). Omitted → the
   *  chip still toggles the store, just without FX. */
  onStar?: (
    id: string,
    rects: HeartTapRects,
    creatorRect?: DOMRect | null
  ) => void;
  /** The card's own ◆ counter — the DESTINATION of the star's first flying
   *  diamond. When the host layout has no in-card counter (the timeline
   *  cue cards), findItemDiamondRect falls back to the item's engagement-row
   *  ◆ so the flight still lands somewhere real. */
  diamondRef?: React.RefObject<HTMLSpanElement | null>;
  /** The card art (creator-diamond flight target) — the corner-chip
   *  fallback kept for the surfaces that have no handle to aim at. */
  artRef?: React.RefObject<HTMLElement | null>;
  /** The creator's @HANDLE (founder 2026-08-03: the creator diamond flies
   *  to the handle, not to the card art). Takes precedence over artRef;
   *  when it is empty (hidden creator row) artRef stands in. */
  creatorRef?: React.RefObject<HTMLElement | null>;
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
              // DESTINATION of the star's first diamond (see
              // findItemDiamondRect for why the fallback exists).
              diamondRect:
                diamondRef?.current?.getBoundingClientRect() ??
                findItemDiamondRect(trigger),
            },
            (creatorRef?.current ?? artRef?.current)?.getBoundingClientRect() ??
              null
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
        "inline-flex h-6 w-6 items-center justify-center transition-colors",
        inline
          ? // House title-row chip — the SAME recipe CueCardMenu's ⋮
            // trigger wears, so title + ★ read as one control pair.
            "shrink-0 rounded-[7px] bg-white/[0.03] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1)] transition hover:-translate-y-px hover:bg-white/10 hover:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.25)] active:scale-90"
          : cn(
              "absolute z-10 rounded-md bg-black/60 backdrop-blur-sm",
              positionClass ??
                (corner === "top-right"
                  ? "right-1.5 top-1.5"
                  : "bottom-1.5 right-1.5"),
              appearOnHover &&
                // pointer-events must track opacity: with none, this
                // invisible 24px button still hit-tests over the card art's
                // top-right corner on touch, so tapping the art silently
                // toggles the watchlist instead of opening the token/market.
                // max-md keeps it visible AND tappable on phones, where
                // there is no hover to reveal it.
                "opacity-0 pointer-events-none transition-[opacity,color] duration-200 focus-visible:opacity-100 focus-visible:pointer-events-auto group-hover:opacity-100 group-hover:pointer-events-auto max-md:opacity-100 max-md:pointer-events-auto"
            ),
        starred
          ? "text-yellow-300 hover:text-yellow-200"
          : inline
            ? "text-ink-400 hover:text-white"
            : "text-white/70 hover:text-white"
      )}
    >
      <Star size={13} fill={starred ? "currentColor" : "none"} strokeWidth={1.8} />
    </button>
  );
}
