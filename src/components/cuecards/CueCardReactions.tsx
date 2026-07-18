"use client";

// CueCardReactions — the locked metrics row on a cue card:
// ◆ diamonds far LEFT · ♥ hearts far RIGHT (V15 grammar).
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

  return (
    <div className={cn("flex items-center justify-between gap-2", className)}>
      {/* Diamonds — far left */}
      <span
        ref={diamondChipRef}
        className="inline-flex items-center gap-[5px] text-[12px] font-bold tabular-nums text-green-300"
        title={`${diamonds.toLocaleString()} diamonds`}
      >
        <DiamondGlyph size={13} className="shrink-0" />
        <span key={diamonds} className="sigma-count-pop">
          {formatCount(diamonds)}
        </span>
      </span>

      {/* Hearts — far right */}
      <button
        type="button"
        ref={heartBtnRef}
        onClick={tap}
        aria-pressed={hearted}
        aria-label="Heart to earn a diamond"
        title={`${hearts.toLocaleString()} hearts · tap to earn a diamond`}
        className={cn(
          "pointer-events-auto inline-flex items-center gap-[5px] rounded p-0.5 text-[12px] font-bold tabular-nums transition-transform duration-150 hover:scale-105 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300/70",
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
    </div>
  );
}
