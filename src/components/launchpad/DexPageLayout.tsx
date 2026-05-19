"use client";

// DexPageLayout — top-level client component for the /dex page.
// Mirrors PredictionMarketsPageLayout's contract so the two surfaces
// behave the same way for users:
//
//   • Owns selectedMint state. Defaults to the highest-volume token
//     so the right rail lands populated on first paint.
//   • Renders BubbleMapPanel at the top of the middle column.
//     Clicking a bubble updates selectedMint.
//   • Renders the cue-card grid below the bubble map. Same click =
//     pin semantics the predictions cards use.
//   • Registers the right-rail content via useRightRailOverride so
//     AppShell's default <RightSidebar /> swaps for the DEX swap
//     interface while this page is mounted.
//
// Search + layout toggle + sort tabs sit in a sticky header chrome
// at the top of main, identical chrome rhythm to the predictions
// page so the brand feels consistent.

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  LayoutGrid,
  Rows,
  Search,
  X,
} from "lucide-react";
import { useRightRailOverride } from "@/components/nav/RightRailOverrideContext";
import { cn } from "@/lib/utils";
import { BubbleMapPanel } from "./BubbleMapPanel";
import { LaunchTokenCard } from "./LaunchTokenCard";
import { DexPageRightRail } from "./DexPageRightRail";
import type { FakeSigmaLaunch } from "./fakeLaunches";

interface DexPageLayoutProps {
  tokens: FakeSigmaLaunch[];
}

/** Sort tabs surfaced above the cue-card grid. Each maps to a
 *  comparator over FakeSigmaLaunch. Same shape as the prediction
 *  page's category tabs so the strip reads as a sibling — except
 *  here we're slicing by activity, not category. */
const SORT_TABS: Array<{
  id: string;
  label: string;
  compare: (a: FakeSigmaLaunch, b: FakeSigmaLaunch) => number;
}> = [
  {
    id: "trending",
    label: "Trending",
    compare: (a, b) => b.volumeUsd24h - a.volumeUsd24h,
  },
  {
    id: "gainers",
    label: "Top gainers",
    compare: (a, b) => b.change24h - a.change24h,
  },
  {
    id: "losers",
    label: "Top losers",
    compare: (a, b) => a.change24h - b.change24h,
  },
  {
    id: "new",
    label: "Newly launched",
    compare: (a, b) =>
      new Date(b.launchedAt).getTime() - new Date(a.launchedAt).getTime(),
  },
  {
    id: "mcap",
    label: "Market cap",
    compare: (a, b) => b.marketCapUsd - a.marketCapUsd,
  },
];

export function DexPageLayout({ tokens }: DexPageLayoutProps) {
  // Default selection — biggest 24h volume token. Same rationale as
  // the predictions page (land in DETAIL mode so the rail is not
  // empty on first paint).
  const defaultSelected = useMemo(
    () => [...tokens].sort((a, b) => b.volumeUsd24h - a.volumeUsd24h)[0],
    [tokens]
  );
  const [selectedMint, setSelectedMint] = useState<string | null>(
    defaultSelected?.mint ?? null
  );

  const [activeTab, setActiveTab] = useState<string>("trending");
  const [searchQuery, setSearchQuery] = useState<string>("");
  // Layout — grid (2-up) vs banner (single column). Persisted across
  // page loads, default grid (denser overview).
  const [cardLayout, setCardLayout] = useState<"grid" | "banner">("grid");
  useEffect(() => {
    if (typeof window === "undefined") return;
    const saved = window.localStorage.getItem("dex-layout");
    if (saved === "grid" || saved === "banner") setCardLayout(saved);
  }, []);
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem("dex-layout", cardLayout);
  }, [cardLayout]);

  const filteredTokens = useMemo(() => {
    const tab = SORT_TABS.find((t) => t.id === activeTab) ?? SORT_TABS[0]!;
    let result = [...tokens].sort(tab.compare);
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      result = result.filter(
        (t) =>
          t.ticker.toLowerCase().includes(q) ||
          t.name.toLowerCase().includes(q) ||
          t.mint.toLowerCase().includes(q)
      );
    }
    return result;
  }, [tokens, activeTab, searchQuery]);

  const selectedToken =
    tokens.find((t) => t.mint === selectedMint) ?? null;

  // Register right-rail override. Re-fires whenever the selection
  // or token list changes so the rail stays in lockstep.
  const { setRightRail } = useRightRailOverride();
  useEffect(() => {
    setRightRail(
      <div className="hidden xl:flex shrink-0 w-[360px] sticky top-0 h-screen p-4 pl-2">
        <DexPageRightRail
          selectedToken={selectedToken}
          allTokens={tokens}
          onClearSelection={() => setSelectedMint(null)}
          onSelectToken={(mint) => setSelectedMint(mint)}
        />
      </div>
    );
    return () => setRightRail(null);
  }, [setRightRail, selectedToken, tokens]);

  return (
    <>
      <PageChrome
        activeTab={activeTab}
        onTabChange={setActiveTab}
        cardLayout={cardLayout}
        onLayoutChange={setCardLayout}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
      />

      {/* Bubble map — sits at the top of the middle column. Mirrors
          how the geopolitics tab on /prediction-markets renders the
          world map above the cue cards, so users get a "spatial
          first, then list" reading order on both surfaces. */}
      <div className="pt-3">
        <BubbleMapPanel
          tokens={tokens}
          selectedMint={selectedMint}
          onSelect={(mint) => setSelectedMint(mint)}
        />
      </div>

      {/* Cue card grid — same rounded-2xl + border-on-hover/select
          treatment as the predictions cue cards. */}
      <div
        className={cn(
          "py-3",
          cardLayout === "grid" ? "grid grid-cols-2 gap-3" : "space-y-3"
        )}
      >
        {filteredTokens.length === 0 ? (
          <div
            className={cn(
              cardLayout === "grid" && "col-span-2",
              "py-12 text-center text-sm text-ink-400"
            )}
          >
            No tokens match this filter.
          </div>
        ) : (
          filteredTokens.map((t) => {
            const selected = t.mint === selectedMint;
            return (
              <button
                key={t.mint}
                type="button"
                onClick={() => setSelectedMint(t.mint)}
                className={cn(
                  "w-full block rounded-2xl overflow-hidden transition-all duration-200",
                  cardLayout === "grid" ? "h-[280px]" : "h-[440px]",
                  "active:scale-[0.99]",
                  selected
                    ? "border border-green-400/55 -translate-y-0.5 shadow-[0_8px_28px_-10px_rgba(74,222,128,0.32)]"
                    : "border border-white/10 hover:border-white/30 hover:-translate-y-0.5 hover:shadow-[0_8px_24px_-12px_rgba(255,255,255,0.18)]"
                )}
              >
                <LaunchTokenCard
                  token={t}
                  pinned={selected}
                  compact={cardLayout === "grid"}
                />
              </button>
            );
          })
        )}
      </div>
    </>
  );
}

/* ── Sticky chrome — title + search + sort tabs + layout toggle ─ */

function PageChrome({
  activeTab,
  onTabChange,
  cardLayout,
  onLayoutChange,
  searchQuery,
  onSearchChange,
}: {
  activeTab: string;
  onTabChange: (id: string) => void;
  cardLayout: "grid" | "banner";
  onLayoutChange: (layout: "grid" | "banner") => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
}) {
  const nextLayout = cardLayout === "grid" ? "banner" : "grid";

  // Horizontal-scroll tab strip — same chevron + fade affordance
  // as the predictions chrome.
  const tabsScrollRef = useRef<HTMLDivElement>(null);
  const [tabsAtEnd, setTabsAtEnd] = useState(false);
  useEffect(() => {
    const el = tabsScrollRef.current;
    if (!el) return;
    const update = () => {
      const max = el.scrollWidth - el.clientWidth;
      setTabsAtEnd(max <= 0 || el.scrollLeft >= max - 2);
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      el.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);
  function nudgeTabsRight() {
    const el = tabsScrollRef.current;
    if (!el) return;
    el.scrollBy({ left: 140, behavior: "smooth" });
  }

  return (
    <div className="sticky top-0 z-20 -mx-4 px-4 pt-2 pb-2 bg-black border-b border-ink-700/60">
      <div className="flex items-center justify-between mb-2">
        <h1 className="text-[15px] font-extrabold text-white tracking-tight">
          Sigma DEX
        </h1>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onLayoutChange(nextLayout)}
            aria-label={
              cardLayout === "grid"
                ? "Switch to banner layout"
                : "Switch to grid layout"
            }
            title={
              cardLayout === "grid"
                ? "Switch to banner layout"
                : "Switch to grid layout"
            }
            className="h-8 w-8 rounded-full inline-flex items-center justify-center bg-white/5 border border-white/15 text-ink-200 hover:bg-white/10 hover:text-white transition"
          >
            {cardLayout === "grid" ? (
              <Rows size={14} />
            ) : (
              <LayoutGrid size={14} />
            )}
          </button>
        </div>
      </div>
      <div className="flex items-center gap-2 mb-2 px-2.5 py-1.5 rounded-lg bg-ink-950 border border-ink-700 focus-within:border-green-400/55 transition-colors">
        <Search size={13} className="text-ink-500 shrink-0" />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search tokens or paste mint..."
          className="flex-1 bg-transparent text-[12px] text-white placeholder:text-ink-500 focus:outline-none"
          aria-label="Search tokens"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => onSearchChange("")}
            aria-label="Clear search"
            className="shrink-0 text-ink-500 hover:text-white transition"
          >
            <X size={12} />
          </button>
        )}
      </div>
      <div className="relative">
        <div
          ref={tabsScrollRef}
          role="tablist"
          aria-label="Sort tokens"
          className="overflow-x-auto no-scrollbar scroll-smooth"
        >
          <div className="inline-flex items-center gap-1 pr-10">
            {SORT_TABS.map((t) => {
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
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute top-0 right-0 h-full w-12 bg-gradient-to-l from-black to-transparent transition-opacity duration-200",
            tabsAtEnd ? "opacity-0" : "opacity-100"
          )}
        />
        <button
          type="button"
          onClick={nudgeTabsRight}
          aria-label="Scroll sort tabs right"
          title="More sorts"
          className={cn(
            "absolute top-1/2 -translate-y-1/2 right-0 h-6 w-6 rounded-full inline-flex items-center justify-center bg-ink-900/85 border border-white/15 text-white shadow-md hover:bg-ink-800 hover:border-white/30 transition-all",
            tabsAtEnd && "opacity-0 pointer-events-none"
          )}
        >
          <ChevronRight size={13} />
        </button>
      </div>
    </div>
  );
}
