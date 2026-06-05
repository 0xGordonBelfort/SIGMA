"use client";

// Client wrapper for the /prediction-markets page.
//
//   • Sticky top bar — category tabs (All / Politics / Crypto /
//     Sports / Entertainment / Other) + a "+" suggestion button.
//   • Snap-scrolling vertical feed — one cue card per viewport,
//     TikTok-style. The container handles overflow + snap; each
//     <PredictionMarketCard /> declares `snap-start` on its own
//     wrapper so the snap stops land predictably.
//
// Tab state is local (matches FeedTabs.tsx's pattern). Filtering
// happens client-side over the initial market set the server
// loaded — fine for v1 where we cap the feed at 50 rows. Once we
// add infinite scroll / per-category endpoints, the tab change
// will swap to a server-driven refetch.
//
// The "+" button opens <SuggestMarketDrawer />. Submissions create
// a new PredictionMarket in status=SUGGESTED that an admin moderates
// before it appears in the public feed — so a successful submit
// here does NOT need to push the new market into the local feed
// state. We just close the drawer and let the user keep browsing.

import { useMemo, useState } from "react";
import { Plus, TrendingUp } from "lucide-react";
import {
  PredictionMarketCard,
  type PredictionMarketCardData,
} from "./PredictionMarketCard";
import { CreatePredictionComposer } from "./CreatePredictionComposer";
import { cn } from "@/lib/utils";

type TabId =
  | "all"
  | "politics"
  | "crypto"
  | "sports"
  | "entertainment"
  | "other";

interface Tab {
  id: TabId;
  label: string;
  /** Category enum values that belong to this tab. Empty = all. */
  categories: string[];
}

const TABS: Tab[] = [
  { id: "all", label: "All", categories: [] },
  { id: "politics", label: "Politics", categories: ["POLITICS"] },
  { id: "crypto", label: "Crypto", categories: ["CRYPTO"] },
  { id: "sports", label: "Sports", categories: ["SPORTS"] },
  {
    id: "entertainment",
    label: "Entertainment",
    categories: ["ENTERTAINMENT"],
  },
  // Bucket for everything else on the enum (TECH, CULTURE, GENERAL).
  // Keeps the visible tab count compact while still letting markets
  // with off-spectrum categories surface.
  { id: "other", label: "Other", categories: ["TECH", "CULTURE", "GENERAL"] },
];

export function PredictionMarketsFeed({
  markets,
}: {
  markets: PredictionMarketCardData[];
}) {
  const [active, setActive] = useState<TabId>("all");
  const [suggestOpen, setSuggestOpen] = useState(false);

  const filtered = useMemo(() => {
    const tab = TABS.find((t) => t.id === active) ?? TABS[0];
    if (tab.categories.length === 0) return markets;
    const allow = new Set(tab.categories);
    return markets.filter((m) => allow.has(m.category));
  }, [markets, active]);

  return (
    // Account for AppShell's 56px / 3.5rem topbar — the snap feed
    // needs an exact-height parent so `h-full` cards land on viewport
    // boundaries. Same calc the Clips feed (FeedTabs.tsx) uses.
    <div className="h-[calc(100dvh-3.5rem)] flex flex-col">
      {/* Top bar — tabs (scrollable horizontally on narrow screens)
          + plus button anchored to the right. */}
      <div className="shrink-0 flex items-center gap-2 px-3 py-2 border-b border-ink-700 bg-black/70 backdrop-blur-sm">
        <div
          role="tablist"
          aria-label="Prediction market categories"
          className="flex-1 min-w-0 overflow-x-auto no-scrollbar"
        >
          <div className="inline-flex items-center gap-1">
            {TABS.map((t) => {
              const selected = active === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActive(t.id)}
                  className={cn(
                    "shrink-0 px-3 py-1.5 rounded-full text-[12px] font-bold transition whitespace-nowrap",
                    selected
                      ? "bg-white text-black"
                      : "text-ink-200 hover:bg-ink-800/60"
                  )}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setSuggestOpen(true)}
          aria-label="Suggest a new market"
          title="Suggest a new market"
          className="shrink-0 h-9 w-9 rounded-full inline-flex items-center justify-center bg-green-500/15 border border-green-500/40 text-green-300 hover:bg-green-500/25 transition"
        >
          <Plus size={16} />
        </button>
      </div>

      {/* Snap-scrolling feed */}
      <div className="flex-1 min-h-0 overflow-y-auto snap-y snap-mandatory">
        {filtered.length === 0 ? (
          <EmptyState
            hasAnyMarkets={markets.length > 0}
            onSuggest={() => setSuggestOpen(true)}
          />
        ) : (
          filtered.map((m) => (
            <PredictionMarketCard key={m.id} market={m} />
          ))
        )}
      </div>

      <CreatePredictionComposer
        open={suggestOpen}
        onClose={() => setSuggestOpen(false)}
      />
    </div>
  );
}

function EmptyState({
  hasAnyMarkets,
  onSuggest,
}: {
  hasAnyMarkets: boolean;
  onSuggest: () => void;
}) {
  return (
    <div className="h-full flex items-center justify-center px-8">
      <div className="max-w-sm text-center space-y-3">
        <div className="inline-flex items-center justify-center h-12 w-12 rounded-2xl border border-ink-600 bg-ink-800 text-ink-300">
          <TrendingUp size={20} aria-hidden />
        </div>
        <h3 className="text-lg font-bold text-white">
          {hasAnyMarkets
            ? "Nothing in this category yet"
            : "No open markets yet"}
        </h3>
        <p className="text-sm text-ink-300">
          {hasAnyMarkets
            ? "Try a different tab — or suggest a market for this category."
            : "Be the first to suggest one. Once an admin approves it, it'll show up in this feed."}
        </p>
        <button
          type="button"
          onClick={onSuggest}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-bold bg-green-500/15 border border-green-500/40 text-green-200 hover:bg-green-500/25 transition"
        >
          <Plus size={13} />
          Suggest a market
        </button>
      </div>
    </div>
  );
}
