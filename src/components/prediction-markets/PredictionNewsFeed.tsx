"use client";

// PredictionNewsFeed — source-attributed news feed below the trade
// buttons on binary YES/NO markets. Polymarket-style: logo + source
// name + relative time + headline, one row per item.
//
// Data is MOCK for now. Real-world plan: either an admin-curated
// per-market news table OR a category-keyed RSS pull (CoinDesk for
// CRYPTO, ESPN for SPORTS, Politico for POLITICS, etc.). Picking
// between them is a separate decision per the spec §9.
//
// Mock items are picked by category so the visual reads correctly
// per market type even before the data layer ships.

import { newspaperIconForSource, type MockNewsSource } from "./mockNews";
import { cn } from "@/lib/utils";

interface MockNewsItem {
  source: MockNewsSource;
  ageHours: number;
  headline: string;
}

const MOCK_BY_CATEGORY: Record<string, MockNewsItem[]> = {
  POLITICS: [
    {
      source: "NYT",
      ageHours: 4,
      headline: "State elections officials brace for record turnout.",
    },
    {
      source: "CNN",
      ageHours: 14,
      headline: "Early-ballot mailings outpace last cycle by 18%.",
    },
    {
      source: "Reuters",
      ageHours: 32,
      headline:
        "Polling shows enthusiasm gap narrowing in three swing districts.",
    },
  ],
  CRYPTO: [
    {
      source: "CoinDesk",
      ageHours: 2,
      headline: "$DOGE2 liquidity pool deepens as launch crosses 80% raise.",
    },
    {
      source: "The Block",
      ageHours: 8,
      headline:
        "Solana DEX volume hits monthly high; meme tickers lead the tape.",
    },
    {
      source: "Decrypt",
      ageHours: 26,
      headline:
        "Pump.Max sets new presale cadence with weekly graduation criteria.",
    },
  ],
  SPORTS: [
    {
      source: "ESPN",
      ageHours: 5,
      headline:
        "Series tied at 2-2 — Game 5 expected to be a defensive grind.",
    },
    {
      source: "The Athletic",
      ageHours: 20,
      headline:
        "Coach's rotation tweaks signaling a longer-series strategy.",
    },
  ],
  ENTERTAINMENT: [
    {
      source: "Variety",
      ageHours: 6,
      headline:
        "Streaming numbers point to a sleeper-hit pattern for Q3 releases.",
    },
    {
      source: "Deadline",
      ageHours: 22,
      headline: "Indie distributors picking up tokens-as-tickets pilots.",
    },
  ],
  TECH: [
    {
      source: "TechCrunch",
      ageHours: 3,
      headline: "Solana-native crypto-micro markets see 4x volume week-over-week.",
    },
  ],
  GENERAL: [
    {
      source: "Reuters",
      ageHours: 9,
      headline: "Market observers flag the prediction-market sector as the year's surprise.",
    },
  ],
};

export interface PredictionNewsFeedProps {
  /** Drives which mock-news bucket we pull from. Falls back to
   *  GENERAL when the category doesn't have a configured set. */
  category: string;
}

export function PredictionNewsFeed({ category }: PredictionNewsFeedProps) {
  const items =
    MOCK_BY_CATEGORY[category] ?? MOCK_BY_CATEGORY.GENERAL;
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
              <span>{formatAgeHours(item.ageHours)}</span>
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

function formatAgeHours(hours: number): string {
  if (hours < 1) return "just now";
  if (hours < 24) return `${Math.round(hours)}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}
