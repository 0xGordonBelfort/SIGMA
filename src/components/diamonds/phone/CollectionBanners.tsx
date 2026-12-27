"use client";

// The carousel over the Collections tab: the front page's own (TrendingBanners), with
// collections in it. Founder, 2026-12-27: "The collections tab should have a carousel above
// it"; "that carousel in particular will be trending and upcoming collections".
//
// Trending ones by what was traded in a day, the most first, and one that is coming after
// each of them while there are any. A tap opens the collection. The samples', as the floors
// are (floorSamples).

import { useMemo, useState } from "react";
import s from "@/components/feed/home/home.module.css";
import { useBannerTrack } from "@/components/feed/home/useBannerTrack";
import { TRENDING_CATEGORIES } from "@/components/launchpad/TrendingCueRail";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { cn } from "@/lib/utils";
import { floorOf, type Floor } from "./floorSamples";
import m from "./market.module.css";
import { Art, untilText } from "./parts";
import { sampleCollections } from "./samples";
import type { Collection } from "./types";

const HOT = 6;

interface Banner {
  one: Collection;
  /** Null for one that has not opened. */
  floor: Floor | null;
}

export function CollectionBanners({ now, onOpen }: { now: number; onOpen: (slug: string) => void }) {
  const [start] = useState(() => Date.now());
  const banners = useMemo<Banner[]>(() => {
    const all = sampleCollections(start);
    const soon = all.filter((one) => one.opens !== null).map((one) => ({ one, floor: null }));
    return all
      .flatMap((one) => {
        const floor = floorOf(one);
        return floor ? [{ one, floor }] : [];
      })
      .sort((a, b) => b.floor.volumeUsd - a.floor.volumeUsd)
      .slice(0, HOT)
      .flatMap((hot, i): Banner[] => (soon[i] ? [hot, soon[i]] : [hot]));
  }, [start]);
  const { ref, hold, handlers } = useBannerTrack(banners.length);
  return (
    <section aria-label="Trending and upcoming collections" className={s.banners}>
      <div ref={ref} className={cn(s.track, "select-none")} onPointerDownCapture={hold} onWheel={hold} {...handlers}>
        {banners.map(({ one, floor }) => {
          const label = floor ? "Trending" : "Upcoming";
          const says = floor ? `${usdFull(floor.usd)} floor` : `Opens in ${untilText(one.opens ?? 0, now)}`;
          return (
            <div key={one.slug} className={s.slide}>
              <button type="button" className={s.card} aria-label={`${label}: ${one.name}, ${says}`} onClick={() => onOpen(one.slug)}>
                <span className={m.bannerGround} style={{ background: `linear-gradient(90deg, ${one.face.wash[1]}, ${one.face.wash[0]} 46%, ${one.face.ground})` }}>
                  <span className={m.bannerArt}>
                    <Art face={one.face} imageUrl={one.imageUrl} />
                  </span>
                </span>
                <span className={s.shadeSoft} />
                <span className={s.chip}>
                  <span className={cn(s.chipDot, floor ? TRENDING_CATEGORIES[0].accent.text : "text-amber-300")} />
                  {label}
                </span>
                <span className={s.identity}>
                  <span className={s.ticker}>{one.name}</span>
                  <span className={s.cap}>{says}</span>
                </span>
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
