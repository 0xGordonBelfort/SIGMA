"use client";

// CueCardReactions — the locked metrics row on a cue card.
//
// ORDER (2026-08-03, founder): SQUARE cue cards and CAROUSEL/rail cards now
// read ♥ hearts bottom-LEFT · ◆ diamonds bottom-RIGHT — a deliberate change
// to the original V15 ◆-left/♥-right grammar, made for those two surfaces
// ONLY. Every other host keeps ◆ left · ♥ right, which is why this is an
// explicit `order` prop defaulting to "diamond-first" rather than a global
// flip: the timeline conveyor row (CreatorTokenTimelineList, where the row
// sits in a strip beside the 📣 Call button) is NOT a square card and was
// left alone. Quick-Trade surfaces don't mount this row at all — their
// heart lives in TerminalTokenRow — so nothing there is repainted.
//
// Counts + cooldown state are LIFTED to the page view (one tap updates
// every card showing the same asset). The FX rides the app-wide
// DiamondRewards bus via the parent's onHeart handler — this component
// only reports the trigger rects. Same pattern as the communities
// redesign's CommunityReactions (minus the members middle chip).

import { useRef, type MouseEvent } from "react";
import { Heart } from "lucide-react";
import { cn } from "@/lib/utils";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { formatCount } from "@/lib/streams/format";

export interface HeartTapRects {
  heartRect: DOMRect | null;
  diamondRect: DOMRect | null;
}

export function CueCardReactions({
  id,
  hearts,
  diamonds,
  hearted,
  onHeart,
  className,
  diamondRef,
  order = "diamond-first",
}: {
  /** Asset id for the cooldown convention (mint / market id). */
  id: string;
  hearts: number;
  diamonds: number;
  hearted: boolean;
  onHeart: (id: string, rects: HeartTapRects) => void;
  className?: string;
  /** Optional external ref for the ◆ chip so a sibling trigger (e.g. the
   *  rail card's ★ chip, round 17) can aim its burst at the SAME diamond
   *  counter. Omitted → internal ref, behavior unchanged. */
  diamondRef?: React.RefObject<HTMLSpanElement | null>;
  /** Which chip owns the LEFT edge of the `justify-between` row.
   *   • "diamond-first" (DEFAULT) — ◆ left · ♥ right. The original V15
   *     grammar; every host that is not a square cue card or a carousel
   *     card keeps this, unchanged.
   *   • "heart-first" — ♥ bottom-left · ◆ bottom-right. Opt-in, passed by
   *     the square cue cards (CreatorTokenCueCard / PreSaleCueCard /
   *     PredictionMarketCueCard, grid layout) and the rail/carousel card
   *     (TrendingRailCard). Spacing, sizes, colours, refs and behaviour
   *     are identical either way — only the DOM order changes, so the
   *     HeartTapRects the reward bus aims with stay attached to the same
   *     nodes. */
  order?: "diamond-first" | "heart-first";
}) {
  const heartBtnRef = useRef<HTMLButtonElement>(null);
  const internalDiamondRef = useRef<HTMLSpanElement>(null);
  const diamondChipRef = diamondRef ?? internalDiamondRef;

  const tap = (e: MouseEvent) => {
    // Cards sit under stretched links — never bubble into navigation.
    e.preventDefault();
    e.stopPropagation();
    onHeart(id, {
      heartRect: heartBtnRef.current?.getBoundingClientRect() ?? null,
      diamondRect: diamondChipRef.current?.getBoundingClientRect() ?? null,
    });
  };

  // Both chips are built ONCE and only their order in the row changes, so
  // the refs (and therefore the rects the DiamondRewards bus flies to and
  // from) always point at the same live nodes.
  const diamondChip = (
    <span
      ref={diamondChipRef}
      // The app-wide "this item's ◆ counter" hook. CueCardStar's
      // findItemDiamondRect resolves the star's diamond-flight DESTINATION by
      // climbing to the nearest ancestor containing exactly one of these, and
      // it is the ONLY consumer — so this is an attribute, not a style: zero
      // visual change, same nodes, same refs. Without it a star on any surface
      // whose card has no in-card ◆ (the timeline cue cards, whose ◆ is
      // supplied by the HOST beside the card — the For You "Creators" tab) had
      // no rect to fly to and silently dropped the token-counter diamond,
      // delivering one flight where the founder asked for two. Same fix, same
      // reason, as PostCard's and MarketEngagementRow's ◆.
      data-testid="engagement-diamonds"
      className="inline-flex items-center gap-[5px] text-[12px] font-bold tabular-nums text-green-300"
      title={`${diamonds.toLocaleString()} diamonds`}
    >
      <DiamondGlyph size={13} className="shrink-0" />
      <span key={diamonds} className="sigma-count-pop">
        {formatCount(diamonds)}
      </span>
    </span>
  );

  const heartButton = (
    <button
      type="button"
      ref={heartBtnRef}
      onClick={tap}
      aria-pressed={hearted}
      aria-label="Heart to earn a diamond"
      title={`${hearts.toLocaleString()} hearts · tap to earn a diamond`}
      className={cn(
        "pointer-events-auto inline-flex items-center gap-[5px] rounded p-0.5 text-[12px] font-bold tabular-nums transition-transform duration-150 hover:scale-105 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300/70",
        // Hit area only. p-0.5 around a 12px icon is a ~18px target, and
        // this is the diamond-earning tap on every square cue card.
        // A pseudo-element, NOT padding + negative margin: Tailwind emits
        // p-0.5 before px-*/py-*, so padding utilities here would REPLACE
        // the 2px rather than add to it and the negative margins would then
        // over-cancel, shrinking this locked card's row box by 2px a side.
        // before:-inset costs zero layout at every width.
        "relative before:absolute before:-inset-x-2 before:-inset-y-2.5 before:content-['']",
        hearted ? "text-rose-200" : "text-rose-300 hover:text-rose-200"
      )}
    >
      <Heart
        size={12}
        fill="currentColor"
        strokeWidth={0}
        className={cn(
          "shrink-0 transition-transform duration-150",
          hearted && "scale-110"
        )}
      />
      <span key={hearts} className="sigma-count-pop">
        {formatCount(hearts)}
      </span>
    </button>
  );

  const heartFirst = order === "heart-first";

  return (
    <div
      className={cn("flex items-center justify-between gap-2", className)}
      data-cue-reactions-order={order}
    >
      {/* heart-first → ♥ bottom-left · ◆ bottom-right (square cue cards +
          carousel/rail cards). Otherwise the original ◆ left · ♥ right. */}
      {heartFirst ? heartButton : diamondChip}
      {heartFirst ? diamondChip : heartButton}
    </div>
  );
}
