"use client";

// TerminalRailAlternator — ONE rail slot that the Trending and Dex Boost
// carousels take turns occupying (round-6 review: the two stacked strips
// became one alternating line, so the board sits one rail higher).
//
// Cycle: the active rail runs ONE FULL ROTATION of its marquee loop, then the
// slot crossfades (~250ms) to the other rail, forever. "One full rotation" is
// detected via the `animationiteration` event on the marquee track — the
// marquees are infinite CSS keyframe loops, so each iteration IS one rotation
// (each rail reports it through its `onLoopComplete` prop). Pause-on-hover
// pauses the animation clock, so hovering naturally delays the handover.
//
// Both rails stay MOUNTED the whole time, stacked in the same grid cell (no
// absolute positioning → no layout shift; both cells size the slot, and the
// two rails share the exact same header + 132px-card geometry). The inactive
// rail is opacity-0 + pointer-events-none + aria-hidden, and its marquee
// animation is REMOVED (via `active={false}`), not merely paused, so each
// turn restarts from the loop seam and always lasts a full rotation. The
// title tile travels with its rail — each rail owns its header (the Trending
// header re-themes to the dropdown category; Dex Boost keeps its gold Σ), so
// crossfading the whole rail swaps the title in the same move.
//
// Category changes from the dropdown snap the slot BACK TO TRENDING
// immediately (instant feedback beats waiting out up to a full Boost
// rotation); Boost re-earns the line at the end of that trending rotation.

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { TrendingCueRail, type TrendingCategory } from "./TrendingCueRail";
import { DexBoostRail } from "./DexBoostRail";
import { type TerminalEntry } from "./terminalData";
import { type TerminalColumns } from "@/lib/terminal/useTerminalColumns";
import { useRegisterRailMount } from "@/lib/launchpad/useTrendingCategory";

type ActiveRail = "trending" | "boost";

/** What the slot says when nothing ranks on either side. Honest copy only,
 *  no fixtures. One string, shared with the phone homepage's banner carousel
 *  (feed/home/TrendingBanners), which stands in this slot under `lg`. */
export const RAIL_EMPTY_COPY =
  "Nothing trending yet — tokens appear here as launches gain volume.";

/** A rail renders `null` when its ranking comes up empty (e.g. a category
 *  with no qualifying tokens) — its wrapper then has no children. */
function hasRail(ref: React.RefObject<HTMLDivElement | null>): boolean {
  return (ref.current?.childElementCount ?? 0) > 0;
}

export function TerminalRailAlternator({
  onOpen,
  category,
  presaleEntries,
  columns,
}: {
  onOpen: (entry: TerminalEntry) => void;
  category: TrendingCategory;
  presaleEntries: TerminalEntry[];
  /** Forwarded verbatim to the Trending rail — see its `columns` doc. Only
   *  the non-Terminal page mounts (PageRailAlternator) supply it. */
  columns?: TerminalColumns;
}) {
  // Round 32 (item 7): count this carousel in the app-wide store so the
  // shell bar's default trending dropdown knows whether the current page
  // has a rail to re-theme (no rail → the pick navigates to the Terminal).
  useRegisterRailMount();
  const [active, setActive] = useState<ActiveRail>("trending");
  /** Both rails ranked empty → render one honest strip in the rail's grid
   *  area so the slot keeps its place instead of collapsing to nothing. */
  const [bothEmpty, setBothEmpty] = useState(false);
  const trendingWrapRef = useRef<HTMLDivElement>(null);
  const boostWrapRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  // Round 28 perf: the alternator now mounts on every Terminal tab PLUS
  // Profile + For You — pause every animation inside the slot while it is
  // scrolled offscreen (compositor work for pixels nobody sees). Play-state
  // pause also freezes the marquee's animationiteration clock, so the
  // trending⇄boost handover simply resumes where it left off on scroll-in.
  const [offscreen, setOffscreen] = useState(false);
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([entry]) => setOffscreen(!entry.isIntersecting),
      // No margin: pause the instant the slot fully leaves the viewport.
      // (With a positive margin, shallow-scroll pages — the board only
      // scrolls ~324px — could never disengage the slot at all.)
      { rootMargin: "0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Dropdown category change → snap back to Trending so the re-theme/re-rank
  // is visible immediately (unless the new category ranks empty).
  useEffect(() => {
    setActive(hasRail(trendingWrapRef) ? "trending" : "boost");
  }, [category]);

  // Empty-rail guard: never leave the slot parked on a rail that rendered
  // nothing (no marquee → no iterations → no handover). Runs after every
  // alternator render; the loop-complete callbacks below do the same check
  // before handing over, so an empty side is simply skipped.
  useEffect(() => {
    if (active === "trending" && !hasRail(trendingWrapRef) && hasRail(boostWrapRef)) {
      setActive("boost");
    } else if (active === "boost" && !hasRail(boostWrapRef) && hasRail(trendingWrapRef)) {
      setActive("trending");
    }
    // Honest empty state: when BOTH rails rank empty the grid used to
    // collapse to 0px, so the whole carousel silently vanished (that is why
    // /preview?view=rail rendered only its heading). Track it here — in the same
    // post-render pass that already measures the wrappers — rather than
    // inside the rails, because `hasRail` counts child elements: a
    // placeholder rendered INSIDE a rail would read as "this rail has
    // content" and the slot would park on an empty side forever.
    setBothEmpty(!hasRail(trendingWrapRef) && !hasRail(boostWrapRef));
  });

  return (
    <div
      ref={rootRef}
      data-active-rail={active}
      data-offscreen={offscreen ? "true" : undefined}
      // Round 28 containment fix: the single grid track must be pinned to
      // the CONTAINER width — minmax(0,1fr) — or it auto-sizes to the
      // marquees' w-max tracks (thousands of px), which blew the rails'
      // overflow-x-clip hosts wide open: the page-level horizontal scroll
      // on the Terminal, and the carousel bleeding under the Docking
      // Station column on For You/Profile. min-w-0 guards the flex side.
      className={cn(
        "relative z-30 grid min-w-0 shrink-0 [grid-template-areas:'rail'] [grid-template-columns:minmax(0,1fr)]",
        // Offscreen → every animation inside the slot holds (see the
        // IntersectionObserver above).
        offscreen && "[&_*]:[animation-play-state:paused]"
      )}
    >
      <div
        ref={trendingWrapRef}
        aria-hidden={active !== "trending"}
        className={cn(
          "[grid-area:rail] transition-opacity duration-[250ms] ease-out",
          // Round 30 perf: the hidden side's CARD animations (LIVE dots,
          // sparks, tickers) also hold — r6 removed only the marquee.
          active !== "trending" &&
            "pointer-events-none opacity-0 [&_*]:[animation-play-state:paused]"
        )}
      >
        <TrendingCueRail
          onOpen={onOpen}
          category={category}
          presaleEntries={presaleEntries}
          columns={columns}
          active={active === "trending"}
          onLoopComplete={() => {
            if (hasRail(boostWrapRef)) setActive("boost");
          }}
        />
      </div>
      <div
        ref={boostWrapRef}
        aria-hidden={active !== "boost"}
        className={cn(
          "[grid-area:rail] transition-opacity duration-[250ms] ease-out",
          active !== "boost" &&
            "pointer-events-none opacity-0 [&_*]:[animation-play-state:paused]"
        )}
      >
        <DexBoostRail
          onOpen={onOpen}
          active={active === "boost"}
          onLoopComplete={() => {
            if (hasRail(trendingWrapRef)) setActive("trending");
          }}
        />
      </div>
      {bothEmpty && (
        // Shares [grid-area:rail] with the two (0-height) wrappers, so the
        // slot keeps the carousel's place in the layout and disappears the
        // instant either side ranks a token. Honest copy only — no fixtures.
        <div className="[grid-area:rail] flex items-center justify-center py-6">
          <p className="text-[12px] text-ink-500">{RAIL_EMPTY_COPY}</p>
        </div>
      )}
    </div>
  );
}
