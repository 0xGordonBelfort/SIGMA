"use client";

// PredictionNewsFeed — source-attributed news feed below the trade
// buttons on binary YES/NO markets in the right rail's detail mode.
// Polymarket-style: logo + source name + relative time + headline,
// one row per item.
//
// Data is mock for now — see mockNews.ts. The headlines are fabricated
// but attributed to real outlets (NYT/CNN/Reuters/…), so they render
// ONLY with the viewer's demo switch on. With it off (the beta/prod
// default) the tab shows its empty line. Real-world plan: an
// admin-curated per-market news table OR a category-keyed RSS pull.
// Pick on a separate slice.

import {
  formatNewsAge,
  newsForCategory,
  newspaperIconForSource,
} from "./mockNews";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { cn } from "@/lib/utils";

export interface PredictionNewsFeedProps {
  /** Drives which mock-news bucket we pull from. Falls back to
   *  GENERAL when the category doesn't have a configured set. */
  category: string;
}

export function PredictionNewsFeed({ category }: PredictionNewsFeedProps) {
  // Fabricated headlines carry real-outlet bylines — never show them as
  // real content. The viewer's demo switch only; the empty line otherwise.
  const demo = useDemoMode();
  const items = newsForCategory(category, demo);
  if (items.length === 0) {
    return (
      <p className="px-2 py-6 text-center text-[11px] text-ink-500">
        No news for this market yet.
      </p>
    );
  }
  return (
    <div className="space-y-1.5">
      {items.map((item, i) => (
        <article
          key={`${item.source}-${i}`}
          className="flex items-start gap-2 px-2 py-1.5 rounded-md hover:bg-white/5 transition cursor-pointer"
        >
          <span
            className={cn(
              "shrink-0 inline-flex items-center justify-center h-4 w-4 rounded-sm text-[8px] font-extrabold leading-none mt-0.5",
              newspaperIconForSource(item.source)
            )}
          >
            {item.source.slice(0, 1)}
          </span>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 text-[10px] text-ink-400">
              <span className="font-bold">{item.source}</span>
              <span>·</span>
              <span>{formatNewsAge(item.ageHours)}</span>
            </div>
            <p className="text-[11px] text-white leading-snug line-clamp-2">
              {item.headline}
            </p>
          </div>
        </article>
      ))}
    </div>
  );
}
