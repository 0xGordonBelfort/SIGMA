"use client";

// PredictionNewsFeed — source-attributed news feed below the trade
// buttons on binary YES/NO markets in the right rail's detail mode.
// Polymarket-style: logo + source name + relative time + headline,
// one row per item.
//
// Data is mock for now — see mockNews.ts. The headlines are fabricated
// but attributed to real outlets (NYT/CNN/Reuters/…), so they render
// ONLY under DEMO_MODE. With demo off (the beta/prod default) this
// component is empty. Real-world plan: an admin-curated per-market news
// table OR a category-keyed RSS pull. Pick on a separate slice.

import {
  MOCK_NEWS_BY_CATEGORY,
  formatNewsAge,
  newspaperIconForSource,
} from "./mockNews";
import { DEMO_MODE } from "@/lib/demoMode";
import { cn } from "@/lib/utils";

export interface PredictionNewsFeedProps {
  /** Drives which mock-news bucket we pull from. Falls back to
   *  GENERAL when the category doesn't have a configured set. */
  category: string;
}

export function PredictionNewsFeed({ category }: PredictionNewsFeedProps) {
  // Fabricated headlines carry real-outlet bylines — never show them as
  // real content. Demo mode only; empty (component hides) otherwise.
  const items = DEMO_MODE
    ? MOCK_NEWS_BY_CATEGORY[category] ?? MOCK_NEWS_BY_CATEGORY.GENERAL
    : [];
  if (items.length === 0) return null;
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
