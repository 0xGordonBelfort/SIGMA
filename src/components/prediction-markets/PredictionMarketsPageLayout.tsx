"use client";

// PredictionMarketsPageLayout — top-level client component for the
// /prediction-markets page. Owns:
//
//   • Selected-market state. Defaults to the first market in the
//     feed; clicking another card swaps it.
//   • Middle-column rendering of the vertical parallax stack of cue
//     cards (SAME <LivePredictionCard /> used in the live-room
//     drawer — pixel-identical, gesture-overridden).
//   • Registration of the right-rail content via useRightRailOverride
//     so AppShell's default <RightSidebar /> is replaced with the
//     dynamic trade + stats rail while this page is mounted.
//
// On lg+ the standard AppShell layout already gives us:
//   [LeftSidebar 256px] [main flex-1 max-w-[640px]] [Right (override)]
//
// The middle column rendered HERE lives inside main. Right rail is
// portalled through the override context to AppShell's right slot.
//
// Mobile: AppShell's right slot is xl+ only, so on phones the right
// rail simply doesn't render. The middle column takes the full width
// of main with snap-scrolling parallax. A bottom-anchored sticky
// trade sheet lands in a follow-up slice.

import { useEffect, useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { useRightRailOverride } from "@/components/nav/RightRailOverrideContext";
import {
  LivePredictionCard,
  type LivePredictionCardData,
} from "./LivePredictionCard";
import { PredictionPageRightRail } from "./PredictionPageRightRail";
import { SuggestMarketDrawer } from "./SuggestMarketDrawer";
import { PredictionSimulator } from "./PredictionSimulator";
import { cn } from "@/lib/utils";

/** Categories surfaced as filter tabs above the cue card stack.
 *  Each tab maps to a set of PredictionCategory enum values (or
 *  empty for "All"). 'Other' folds the long-tail categories
 *  (Tech / Culture / General) into one bucket so the visible
 *  tab count stays compact. */
const CATEGORY_TABS: Array<{
  id: string;
  label: string;
  /** Match if market.category ∈ these values, or empty = all. */
  categories: string[];
}> = [
  { id: "all", label: "All", categories: [] },
  { id: "politics", label: "Politics", categories: ["POLITICS"] },
  { id: "crypto", label: "Crypto", categories: ["CRYPTO"] },
  { id: "finance", label: "Finance", categories: ["FINANCE"] },
  { id: "sports", label: "Sports", categories: ["SPORTS"] },
  { id: "ent", label: "Entertainment", categories: ["ENTERTAINMENT"] },
  { id: "tech", label: "Tech", categories: ["TECH"] },
  { id: "other", label: "Other", categories: ["CULTURE", "GENERAL"] },
];

export function PredictionMarketsPageLayout({
  markets,
  isAdmin = false,
}: {
  markets: LivePredictionCardData[];
  /** Admin gate for the floating PredictionSimulator. Server-side
   *  derived from isAdminUser(getCurrentUser()); the sim endpoint
   *  itself also gates server-side so this is purely visual. */
  isAdmin?: boolean;
}) {
  // Selected-market state. First card wins by default so users see
  // a real DETAIL right rail on page load, not the bare DEFAULT
  // state (which they'd reach by clicking "Clear" — useful but not
  // the intended landing experience).
  const [selectedId, setSelectedId] = useState<string | null>(
    markets[0]?.id ?? null
  );
  // Suggest market drawer — same component that ships in the old
  // feed, just re-mounted in this layout's chrome.
  const [suggestOpen, setSuggestOpen] = useState(false);
  // Category tab state. Filtering is client-side over the loaded
  // set — fine while the feed cap stays at 50. Once we add infinite
  // scroll / per-category endpoints, this becomes a server-driven
  // refetch keyed on the tab id.
  const [activeTab, setActiveTab] = useState<string>("all");
  const filteredMarkets = useMemo(() => {
    const tab = CATEGORY_TABS.find((t) => t.id === activeTab);
    if (!tab || tab.categories.length === 0) return markets;
    const allow = new Set(tab.categories);
    return markets.filter((m) => allow.has(m.category));
  }, [markets, activeTab]);
  const selectedMarket =
    filteredMarkets.find((m) => m.id === selectedId) ??
    markets.find((m) => m.id === selectedId) ??
    null;

  // Register the right-rail content with AppShell's override context.
  // Re-registers whenever selectedId or markets change so the rail
  // always reflects current state. Clears on unmount so navigating
  // away restores the default <RightSidebar />.
  const { setRightRail } = useRightRailOverride();
  useEffect(() => {
    setRightRail(
      <div
        // Mirror the standard RightSidebar's slot dimensions + position
        // so the override lands in the same place. AppShell renders
        // the right-rail slot above xl breakpoint only.
        className="hidden xl:flex shrink-0 w-[360px] sticky top-0 h-screen p-4 pl-2"
      >
        <PredictionPageRightRail
          selectedMarket={selectedMarket}
          onClearSelection={() => setSelectedId(null)}
        />
      </div>
    );
    return () => setRightRail(null);
  }, [setRightRail, selectedMarket]);

  if (markets.length === 0) {
    return (
      <>
        <PageChrome
          onSuggest={() => setSuggestOpen(true)}
          activeTab={activeTab}
          onTabChange={setActiveTab}
        />
        <div className="py-20 text-center space-y-3">
          <p className="text-base font-bold text-white">No open markets yet</p>
          <p className="text-sm text-ink-300">
            Suggested markets appear here once an admin approves them.
          </p>
          <button
            type="button"
            onClick={() => setSuggestOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-bold bg-green-500/15 border border-green-500/40 text-green-200 hover:bg-green-500/25 transition"
          >
            <Plus size={13} />
            Suggest a market
          </button>
        </div>
        <SuggestMarketDrawer
          open={suggestOpen}
          onClose={() => setSuggestOpen(false)}
        />
      </>
    );
  }

  return (
    // Middle column — lives inside AppShell's <main> (max-w-[640px]).
    // Each card sits in its own vertically-stacked container so the
    // parallax scroll feels weighty without snapping. We DON'T use
    // snap-mandatory here (unlike the live-room drawer) because the
    // page is meant to be browsed top-to-bottom; the drawer is the
    // one-card-at-a-time surface.
    <>
      <PageChrome
        onSuggest={() => setSuggestOpen(true)}
        activeTab={activeTab}
        onTabChange={setActiveTab}
      />
      <div className="py-3 space-y-3">
      {filteredMarkets.length === 0 ? (
        <div className="py-12 text-center text-sm text-ink-400">
          No markets in this category yet.
        </div>
      ) : null}
      {filteredMarkets.map((m) => {
        const selected = m.id === selectedId;
        return (
          <button
            key={m.id}
            type="button"
            onClick={() => setSelectedId(m.id)}
            className={cn(
              // Banner-tall card target. Aspect roughly 16:10 — same
              // proportion as the cue card's hero image. Height grew
              // (420 -> 540) in slice 3B to make room for the
              // top-traders + recent-activity density block under
              // the action buttons.
              // Selected: subtle white border + tiny lift (translateY)
              // + soft glow shadow. Keeps the card on-brand with the
              // dark Sigma palette — the prior amber/orange ring read
              // too hot against the rest of the chrome.
              "w-full block rounded-2xl overflow-hidden transition-all duration-200",
              "h-[540px]",
              selected
                ? "border border-white/35 -translate-y-0.5 shadow-[0_6px_24px_-8px_rgba(255,255,255,0.18)]"
                : "border border-transparent hover:border-white/15"
            )}
          >
            {/* The card itself is the same component the drawer uses
                — no fork. We pass an empty onPin so the in-card
                tap-to-pin gesture is suppressed (no live room to
                pin to from here), and the wrapper's onClick handles
                selection instead. */}
            <LivePredictionCard market={m} pinned={selected} />
          </button>
        );
      })}
      </div>
      <SuggestMarketDrawer
        open={suggestOpen}
        onClose={() => setSuggestOpen(false)}
      />
      {isAdmin && <PredictionSimulator />}
    </>
  );
}

/** Top chrome for the page — title + category tabs + Suggest
 *  Market button. Sticks to the top of main as the user scrolls so
 *  the filter and suggest affordances stay reachable. Two-row
 *  layout: title + plus on top, scrollable tab strip below.
 *  Sized to be compact (~88px total) so the cue card stack still
 *  dominates above the fold. */
function PageChrome({
  onSuggest,
  activeTab,
  onTabChange,
}: {
  onSuggest: () => void;
  activeTab: string;
  onTabChange: (id: string) => void;
}) {
  return (
    <div className="sticky top-0 z-10 -mx-4 px-4 pt-2 pb-1.5 bg-black/85 backdrop-blur-sm border-b border-ink-700/60">
      <div className="flex items-center justify-between mb-1.5">
        <h1 className="text-[15px] font-extrabold text-white tracking-tight">
          Prediction Markets
        </h1>
        <button
          type="button"
          onClick={onSuggest}
          aria-label="Suggest a new market"
          title="Suggest a new market"
          className="h-8 w-8 rounded-full inline-flex items-center justify-center bg-green-500/15 border border-green-500/40 text-green-300 hover:bg-green-500/25 transition"
        >
          <Plus size={14} />
        </button>
      </div>
      {/* Tab strip — overflow-x-auto with hidden scrollbar so the
          tabs scroll horizontally on narrow viewports without
          adding visual chrome. */}
      <div
        role="tablist"
        aria-label="Market categories"
        className="overflow-x-auto no-scrollbar"
      >
        <div className="inline-flex items-center gap-1">
          {CATEGORY_TABS.map((t) => {
            const selected = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onTabChange(t.id)}
                className={cn(
                  "shrink-0 px-3 py-1 rounded-full text-[11px] font-bold transition whitespace-nowrap",
                  selected
                    ? "bg-white text-black"
                    : "text-ink-300 hover:bg-ink-800/60 hover:text-white"
                )}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
