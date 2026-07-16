"use client";

// CommunityReactions — the locked v9 metrics row on a community card:
// ◆ diamonds far LEFT · members (users icon) CENTER · ♥ hearts far RIGHT.
// Counts + cooldown state are LIFTED to CommunitiesView so a heart tapped
// on a trending tile also pops the same community's grid card and the Top
// Earners rail (the mockup updates every [data-dia]/[data-hcount] span).
// The FX itself rides the app-wide DiamondRewards bus via the parent's
// onHeart handler — this component only reports the trigger rects.

import { useRef, type MouseEvent } from "react";
import { Heart, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { formatCount } from "@/lib/streams/format";

export interface HeartTapRects {
  heartRect: DOMRect | null;
  diamondRect: DOMRect | null;
}

export function CommunityReactions({
  mint,
  hearts,
  diamonds,
  members,
  hearted,
  onHeart,
  variant,
  ghost = false,
  className,
}: {
  mint: string;
  hearts: number;
  diamonds: number;
  /** null → hide the members middle chip (trending-tile variant). */
  members: number | null;
  hearted: boolean;
  onHeart: (mint: string, rects: HeartTapRects) => void;
  /** "grid" = card metrics row · "tile" = compact trending-reveal row. */
  variant: "grid" | "tile";
  /** Marquee duplicate copy — heart stays clickable but leaves the tab
   *  order (the copy's container is aria-hidden). */
  ghost?: boolean;
  className?: string;
}) {
  const heartBtnRef = useRef<HTMLButtonElement>(null);
  const diamondChipRef = useRef<HTMLSpanElement>(null);
  const tile = variant === "tile";

  const tap = (e: MouseEvent) => {
    // Cards/tiles sit under stretched links — never bubble into navigation.
    e.preventDefault();
    e.stopPropagation();
    onHeart(mint, {
      heartRect: heartBtnRef.current?.getBoundingClientRect() ?? null,
      diamondRect: diamondChipRef.current?.getBoundingClientRect() ?? null,
    });
  };

  return (
    <div
      className={cn("flex items-center justify-between gap-2", className)}
    >
      {/* Diamonds — far left */}
      <span
        ref={diamondChipRef}
        className={cn(
          "inline-flex items-center gap-1 font-extrabold tabular-nums text-green-300",
          tile ? "text-[12px]" : "text-[13px]"
        )}
        style={{ textShadow: "0 0 8px rgba(74,222,128,0.4)" }}
        title={`${diamonds.toLocaleString()} diamonds`}
      >
        <DiamondGlyph size={tile ? 13 : 14} className="shrink-0" />
        <span key={diamonds} className="sigma-count-pop">
          {formatCount(diamonds)}
        </span>
      </span>

      {/* Members — center (grid variant only) */}
      {members != null && (
        <span
          className="inline-flex items-center gap-1 text-[11.5px] font-bold tabular-nums text-ink-400"
          title={`${members.toLocaleString()} members`}
        >
          <Users size={12} className="shrink-0 text-green-300" />
          <span>{formatCount(members)}</span>
        </span>
      )}

      {/* Hearts — far right */}
      <button
        type="button"
        ref={heartBtnRef}
        onClick={tap}
        tabIndex={ghost ? -1 : undefined}
        aria-pressed={hearted}
        aria-label="Heart this community to earn a diamond"
        title={`${hearts.toLocaleString()} hearts · tap to earn a diamond`}
        className={cn(
          "pointer-events-auto inline-flex items-center gap-1 rounded p-0.5 font-extrabold tabular-nums transition-transform duration-150 hover:-translate-y-px hover:scale-105 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300/70",
          tile ? "text-[12px]" : "text-[13px]",
          hearted ? "text-rose-200" : "text-rose-300 hover:text-rose-200"
        )}
      >
        <Heart
          size={tile ? 12 : 13}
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
