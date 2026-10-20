// Shared mock news data — keys the news cards in BOTH the right-
// rail PredictionNewsFeed AND the per-card snippet on each binary
// cue card. Real news pipeline (RSS pull, admin-curated, or
// category-keyed) replaces these constants without changing either
// consumer.
//
// The headlines are fabricated but bylined to real outlets, so they are read
// ONLY through the accessors below, which take the viewer's demo switch as a
// REQUIRED `demo` and return nothing when it is off.

export type MockNewsSource =
  | "NYT"
  | "CNN"
  | "Reuters"
  | "CoinDesk"
  | "The Block"
  | "Decrypt"
  | "ESPN"
  | "The Athletic"
  | "Variety"
  | "Deadline"
  | "TechCrunch"
  | "Bloomberg"
  | "WSJ"
  | "FT";

export interface MockNewsItem {
  source: MockNewsSource;
  ageHours: number;
  headline: string;
}

const MOCK_NEWS_BY_CATEGORY: Record<string, MockNewsItem[]> = {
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
      headline:
        "Solana-native crypto-micro markets see 4x volume week-over-week.",
    },
  ],
  FINANCE: [
    {
      source: "Bloomberg",
      ageHours: 2,
      headline:
        "Treasury 10y yields drift higher as data prints inflation steady.",
    },
    {
      source: "WSJ",
      ageHours: 11,
      headline:
        "Fund flows into prediction-market ETFs accelerate ahead of cycle.",
    },
    {
      source: "FT",
      ageHours: 28,
      headline:
        "Regulators eye US$-settled prediction venues as on-chain tradables expand.",
    },
  ],
  GENERAL: [
    {
      source: "Reuters",
      ageHours: 9,
      headline:
        "Market observers flag the prediction-market sector as the year's surprise.",
    },
  ],
};

/** The mock-news list for a category, falling back to GENERAL when the
 *  category has no entry. Empty unless the viewer's demo switch is on. Used
 *  by the right rail's PredictionNewsFeed. */
export function newsForCategory(category: string, demo: boolean): MockNewsItem[] {
  if (!demo) return [];
  return MOCK_NEWS_BY_CATEGORY[category] ?? MOCK_NEWS_BY_CATEGORY.GENERAL;
}

/** Returns the first (most recent) mock-news item for a category,
 *  falling back to GENERAL when the category has no entry. Null unless the
 *  viewer's demo switch is on. Used by the cue card's single-line news
 *  snippet. */
export function firstNewsItem(category: string, demo: boolean): MockNewsItem | null {
  return newsForCategory(category, demo)[0] ?? null;
}

const SOURCE_CHIP_CLASSES: Record<MockNewsSource, string> = {
  NYT: "bg-white text-black",
  CNN: "bg-red-600 text-white",
  Reuters: "bg-orange-500 text-white",
  CoinDesk: "bg-amber-400 text-black",
  "The Block": "bg-blue-500 text-white",
  Decrypt: "bg-cyan-400 text-black",
  ESPN: "bg-red-700 text-white",
  "The Athletic": "bg-black text-red-400 border border-red-400/40",
  Variety: "bg-yellow-400 text-black",
  Deadline: "bg-rose-500 text-white",
  TechCrunch: "bg-emerald-500 text-black",
  Bloomberg: "bg-orange-600 text-white",
  WSJ: "bg-black text-white border border-white/40",
  FT: "bg-pink-200 text-black",
};

export function newspaperIconForSource(source: MockNewsSource): string {
  return SOURCE_CHIP_CLASSES[source] ?? "bg-ink-700 text-white";
}

export function formatNewsAge(hours: number): string {
  if (hours < 1) return "just now";
  if (hours < 24) return `${Math.round(hours)}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}
