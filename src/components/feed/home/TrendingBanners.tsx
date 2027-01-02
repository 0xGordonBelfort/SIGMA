"use client";

// TrendingBanners — the trending carousel on a phone: one wide banner a page.
//
// Founder 2026-12-22: "Redesign the Trenches trending carousel to match
// Morphi's wider banner treatment — same size, same placement, full-width
// cards instead of the current narrow tiles." Under `lg` this stands in the
// slot the alternating rail (TerminalRailAlternator) holds on a desktop.
//
// ── WHAT IT SHOWS: THE RAIL'S OWN TWO LISTS, IN THE RAIL'S ORDER ──
// The desktop slot runs the Trending rail for one rotation, then the DEX
// Trending (boost) rail for one, forever. A paged carousel says the same thing
// as a sequence: the trending ten, then the boosted ten, then round again.
// Both lists come from the rails' own rankers (computeRail, computeBoosted)
// over the rails' own sources, so a banner can never disagree with the tile
// it replaces about what is hot. Nothing is ranked here. Coins that nobody has
// a price for are left out, and the most traded take their places
// (bannerCoins.ts).
//
// ── WHAT A BANNER SAYS ──
// The tile's resting face, bigger (founder 2026-08-17, "exact rules": at rest
// only the identity, bottom-left — $TICKER and the market cap, number and
// "MC" both white at one size). The rail's title, which sat on a line above
// the tiles, rides inside the banner as its top-left chip, where Morphi's
// status chip sits, because a banner in Morphi's placement has no line above
// it. The tile's hover-only extras (star, heart, rank, boost points) have no
// hover to appear on here and are not drawn.
//
// ── HOW IT MOVES ──
// Native scroll-snap: a swipe moves one banner. It also steps on by itself
// every few seconds, as the rail always moved by itself — held while a finger
// or pointer is on it and for a while after, while the tab is hidden, while
// the banner is scrolled off the page, and never for a reader who asked for
// reduced motion.
//
// A tap opens the token where a rail tile does: the DEX tab's trading view.

import { useCallback, useEffect, useMemo, useRef } from "react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { useOpenTokenSemi } from "@/components/dock/useOpenTokenSemi";
import { computeBoosted } from "@/components/launchpad/DexBoostRail";
import { activePresales } from "@/components/launchpad/fakeLaunches";
import { RAIL_EMPTY_COPY } from "@/components/launchpad/TerminalRailAlternator";
import {
  terminalEntryFromLaunch,
  type TerminalEntry,
} from "@/components/launchpad/terminalData";
import { TRENDING_CATEGORIES, computeRail } from "@/components/launchpad/TrendingCueRail";
import { fmtCompact } from "@/components/launchpad/TrendingRailCard";
import { useDexRows } from "@/components/launchpad/useDexRows";
import { useDexBoosts } from "@/lib/launchpad/useDexBoosts";
import {
  useRegisterRailMount,
  useTrendingCategory,
} from "@/lib/launchpad/useTrendingCategory";
import { getMockTerminalColumns } from "@/lib/terminal/source";
import {
  useTerminalColumns,
  type TerminalColumns,
} from "@/lib/terminal/useTerminalColumns";
import { ArtImg } from "@/components/ui/ArtImg";
import { cn } from "@/lib/utils";
import s from "./home.module.css";
import { useMouseDragScroll } from "./useMouseDragScroll";
import { useOwnSwipes } from "./useOwnSwipes";
import { bannerCoins, isPriced } from "./bannerCoins";

/** A banner stays this long before the carousel steps on. */
const ADVANCE_MS = 5_000;
/** After a touch, a drag or a wheel, the carousel waits this long. */
const HOLD_MS = 8_000;
/** How long a smooth step takes to settle, with room to spare. */
const SETTLE_MS = 500;

type Slide = {
  entry: TerminalEntry;
  /** The rail the banner comes from, as its chip reads. */
  label: string;
  /** The chip dot's colour class (the rail title's own accent). */
  accent: string;
  key: string;
};

/** A banner's market cap line. The launch board sends an unpriced launch's
 *  cap as 0 (lib/filters/predicate, fromTerminalEntry: "a cap of 0 only means
 *  the launch has no price"), and a banner this size must not print a zero as
 *  if it were a measurement: unknown is an em dash, as on the rows below. */
function capLine(cap: number): string {
  return Number.isFinite(cap) && cap > 0 ? "$" + fmtCompact(cap) + " MC" : "— MC";
}

/** What a screen reader hears for a banner. */
function bannerLabel(label: string, ticker: string, cap: number): string {
  const name = label + ": $" + ticker;
  return Number.isFinite(cap) && cap > 0 ? name + ", $" + fmtCompact(cap) + " market cap" : name;
}

/** The distance from one banner's left edge to the next one's. */
function stepOf(track: HTMLElement): number {
  const first = track.firstElementChild as HTMLElement | null;
  if (!first) return 0;
  const gap = Number.parseFloat(getComputedStyle(track).columnGap) || 0;
  return first.offsetWidth + gap;
}

export function TrendingBanners({
  columns: columnsOverride,
}: {
  /** Host-supplied board columns — the dev /preview route's fixture, exactly
   *  as PageRailAlternator takes it. Absent everywhere else. */
  columns?: TerminalColumns;
}) {
  const { openTokenSemi, portal } = useOpenTokenSemi();
  // Counted with the alternators, so the shell's trending dropdown knows this
  // page has a carousel to re-theme.
  useRegisterRailMount();
  const [category] = useTrendingCategory();
  // The viewer's demo switch: fixtures reach this carousel only with it on,
  // by the same rule PageRailAlternator states.
  const demo = useDemoMode();

  const { columns: feedColumns, loading } = useTerminalColumns("trending", {
    seedFromLastGood: true,
  });
  const mockColumns = useMemo(
    () => (demo ? getMockTerminalColumns("trending") : undefined),
    [demo]
  );
  const columns = columnsOverride ?? mockColumns ?? feedColumns;
  const presaleEntries = useMemo(
    () => activePresales(demo).map((l) => terminalEntryFromLaunch(l, demo, "new")),
    [demo]
  );
  const { rows: dexRows, loaded: marketIsIn, failed: noMarket } = useDexRows();
  const trending = useMemo(
    () =>
      bannerCoins(computeRail(columns, category, demo, presaleEntries), category, dexRows, (r) =>
        terminalEntryFromLaunch(r.launch, demo, r.bucket)
      ),
    [columns, category, demo, presaleEntries, dexRows]
  );

  const boosts = useDexBoosts();
  const boosted = useMemo(
    () =>
      computeBoosted(
        dexRows.map((r) => terminalEntryFromLaunch(r.launch, demo, r.bucket)),
        boosts
      ).filter(isPriced),
    [dexRows, demo, boosts]
  );

  const slides = useMemo<Slide[]>(() => {
    const meta =
      TRENDING_CATEGORIES.find((c) => c.id === category) ?? TRENDING_CATEGORIES[0];
    return [
      ...trending.map((entry) => ({
        entry,
        label: meta.label,
        accent: meta.accent.text,
        key: `t:${entry.launch.mint}`,
      })),
      ...boosted.map((entry) => ({
        entry,
        // The boost rail's own title.
        label: "DEX Trending",
        accent: "text-amber-300",
        key: `b:${entry.launch.mint}`,
      })),
    ];
  }, [trending, boosted, category]);

  const holdUntil = useRef(0);
  const hold = useCallback(() => {
    holdUntil.current = Date.now() + HOLD_MS;
  }, []);

  // A mouse drag turns snapping off while it lasts (snapping would pull the
  // strip back on every move) and settles on the nearest banner at the end.
  const { ref: trackRef, handlers } = useMouseDragScroll<HTMLDivElement>({
    onGrab: (el) => {
      el.style.scrollSnapType = "none";
    },
    onRelease: (el) => {
      const step = stepOf(el);
      if (step > 0) {
        el.scrollTo({ left: Math.round(el.scrollLeft / step) * step, behavior: "smooth" });
      }
      window.setTimeout(() => {
        el.style.scrollSnapType = "";
      }, SETTLE_MS);
    },
  });

  const count = slides.length;
  // A swipe on a banner moves the carousel and nothing else: the page's own
  // sideways swipe (it switches Trenches, Feed and Thesis) never hears it.
  useOwnSwipes(trackRef, count > 0);
  useEffect(() => {
    const el = trackRef.current;
    if (!el || count < 2) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let onScreen = true;
    const io =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(([entry]) => {
            onScreen = entry.isIntersecting;
          });
    io?.observe(el);
    const id = window.setInterval(() => {
      if (!onScreen || document.hidden || Date.now() < holdUntil.current) return;
      const step = stepOf(el);
      if (step <= 0) return;
      const next = Math.round(el.scrollLeft / step) + 1;
      el.scrollTo({ left: next >= count ? 0 : next * step, behavior: "smooth" });
    }, ADVANCE_MS);
    return () => {
      window.clearInterval(id);
      io?.disconnect();
    };
  }, [count, trackRef]);

  // A BANNER OPENS ITS TOKEN, the same page a token row opens (founder
  // 2026-12-22: "Yes a banner leads directly to a token as well"). It used to
  // push the desktop DEX page with the token in its dock, which has no phone
  // layout. A boosted outside pair is keyed `chain:address` (dexScreenerData):
  // that composite is its watchlist key, and it is not a Sigma launch.
  const open = useCallback(
    (entry: TerminalEntry) => {
      const outside = entry.launch.mint.includes(":");
      openTokenSemi(
        entry.launch,
        outside ? { favoriteKey: entry.launch.mint, aggregated: true } : undefined
      );
    },
    [openTokenSemi]
  );

  if (count === 0) {
    // The rail's own empty line, in the rail's own place. No fixtures. It is only said
    // once the board has answered: until then nobody knows that nothing is trending.
    const asking = (loading && !columnsOverride) || !(marketIsIn || noMarket);
    return (
      <div className="flex items-center justify-center py-6">
        <p className="text-[12px] text-ink-500">{asking ? "\u00a0" : RAIL_EMPTY_COPY}</p>
      </div>
    );
  }

  return (
    <section aria-label="Trending" className={s.banners}>
      <div
        ref={trackRef}
        className={cn(s.track, "select-none")}
        onPointerDownCapture={hold}
        onWheel={hold}
        {...handlers}
      >
        {slides.map(({ entry, label, accent, key }, i) => {
          const { launch } = entry;
          // A market coin's picture comes in the second of the two.
          const art = launch.imageUrl || launch.logoUrl;
          return (
            <div key={key} className={s.slide}>
              <button
                type="button"
                className={s.card}
                onClick={() => open(entry)}
                aria-label={bannerLabel(label, launch.ticker, launch.marketCapUsd)}
              >
                {art ? (
                  // The art is the token's own, from wherever it is hosted. A
                  // round logo is made to cover the card (ui/ArtImg); a bare
                  // mark stands on the card's own ground.
                  <ArtImg
                    src={art}
                    ownGround
                    aria-hidden="true"
                    draggable={false}
                    loading={i === 0 ? "eager" : "lazy"}
                    decoding="async"
                    className={s.art}
                  />
                ) : (
                  <span aria-hidden="true" className={s.artFallback}>
                    {launch.emoji}
                  </span>
                )}
                <span
                  aria-hidden="true"
                  className={art ? s.shade : s.shadeSoft}
                />
                <span aria-hidden="true" className={s.chip}>
                  <span className={cn(s.chipDot, accent)} />
                  {label}
                </span>
                <span aria-hidden="true" className={s.identity}>
                  <span className={s.ticker}>${launch.ticker}</span>
                  <span className={s.cap}>{capLine(launch.marketCapUsd)}</span>
                </span>
              </button>
            </div>
          );
        })}
      </div>
      {/* Where the opener draws the token page (it portals to the body). */}
      {portal}
    </section>
  );
}
