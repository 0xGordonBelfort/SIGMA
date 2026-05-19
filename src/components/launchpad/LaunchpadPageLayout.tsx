"use client";

// LaunchpadPageLayout — top-level client component for /launchpad.
// Mirrors PredictionMarketsPageLayout's three-column pattern EXACTLY:
//
//   [LeftSidebar (AppShell)] [middle: chrome + cue card grid] [right rail (override)]
//
// Visual direction (per design brief): clean, minimalist,
// Polymarket-meets-Apple. The middle column is JUST cue cards — no
// inline creation form, no featured/trending hero scrollers. The
// "Create" affordance is a rocket button in PageChrome's right
// cluster that opens LaunchCreateModal, mirroring the "Suggest a
// market" Plus chip on /prediction-markets.
//
// Right rail (SharedLaunchRightRail) stays — clicking a cue card
// pins it to the rail with detail + buy/sell. Same model as
// LivePredictionCard → PredictionPageRightRail.
//
// Sigma Presales live on /presale; this page is fair-launch only.

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, LayoutGrid, Rocket, Rows, Search, X } from "lucide-react";
import { useRightRailOverride } from "@/components/nav/RightRailOverrideContext";
import { cn } from "@/lib/utils";
import { LaunchCreateModal } from "./LaunchCreateModal";
import { LaunchCueCard } from "./LaunchCueCard";
import { SharedLaunchRightRail } from "./SharedLaunchRightRail";
import type { FakeSigmaLaunch } from "./fakeLaunches";

interface LaunchpadPageLayoutProps {
  fairLaunches: FakeSigmaLaunch[];
}

/** Sort tabs surfaced above the cue-card grid. Mirrors the
 *  CATEGORY_TABS shape on /prediction-markets so the chrome reads
 *  as a sibling. For launchpad we slice by financial signal rather
 *  than topical category. */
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
    id: "top-mc",
    label: "Top MC",
    compare: (a, b) => b.marketCapUsd - a.marketCapUsd,
  },
  {
    id: "movers",
    label: "Movers",
    compare: (a, b) => Math.abs(b.change24h) - Math.abs(a.change24h),
  },
  {
    id: "new",
    label: "New",
    compare: (a, b) =>
      new Date(b.launchedAt).getTime() - new Date(a.launchedAt).getTime(),
  },
];

export function LaunchpadPageLayout({
  fairLaunches,
}: LaunchpadPageLayoutProps) {
  // Default selection — first launch in the default sort order
  // (trending). Lands the right rail populated on first paint.
  const defaultSelected = useMemo(
    () => [...fairLaunches].sort((a, b) => b.volumeUsd24h - a.volumeUsd24h)[0],
    [fairLaunches]
  );
  const [selectedMint, setSelectedMint] = useState<string | null>(
    defaultSelected?.mint ?? null
  );

  const [activeTab, setActiveTab] = useState<string>("trending");
  const [searchQuery, setSearchQuery] = useState<string>("");
  // Layout — grid (2-up) vs banner (1-up). Persisted across loads.
  const [cardLayout, setCardLayout] = useState<"grid" | "banner">("grid");
  useEffect(() => {
    if (typeof window === "undefined") return;
    const saved = window.localStorage.getItem("launchpad-layout");
    if (saved === "grid" || saved === "banner") setCardLayout(saved);
  }, []);
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem("launchpad-layout", cardLayout);
  }, [cardLayout]);

  // Create modal state — opened from the rocket chip in the chrome.
  const [createModalOpen, setCreateModalOpen] = useState(false);

  const filteredLaunches = useMemo(() => {
    const tab = SORT_TABS.find((t) => t.id === activeTab) ?? SORT_TABS[0]!;
    let result = [...fairLaunches].sort(tab.compare);
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      result = result.filter(
        (l) =>
          l.ticker.toLowerCase().includes(q) ||
          l.name.toLowerCase().includes(q) ||
          l.mint.toLowerCase().includes(q)
      );
    }
    return result;
  }, [fairLaunches, activeTab, searchQuery]);

  const selectedLaunch =
    fairLaunches.find((l) => l.mint === selectedMint) ?? null;

  // Right-rail override — same SharedLaunchRightRail /presale uses,
  // with the "launchpad" context flipping the DEFAULT-mode headline.
  const { setRightRail } = useRightRailOverride();
  useEffect(() => {
    setRightRail(
      <div className="hidden xl:flex shrink-0 w-[360px] sticky top-0 h-screen p-4 pl-2">
        <SharedLaunchRightRail
          selectedLaunch={selectedLaunch}
          onClearSelection={() => setSelectedMint(null)}
          context="launchpad"
        />
      </div>
    );
    return () => setRightRail(null);
  }, [setRightRail, selectedLaunch]);

  return (
    <>
      <PageChrome
        activeTab={activeTab}
        onTabChange={setActiveTab}
        cardLayout={cardLayout}
        onLayoutChange={setCardLayout}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onCreate={() => setCreateModalOpen(true)}
      />

      {/* CUE CARD GRID — only surface in the middle column besides
          the chrome above. Grid mode renders 2-up at ~280px tall so
          ~6 tiles land above the fold inside main's max-w-640px.
          Banner mode (440px tall, 1-up) is the deep-browse mode. */}
      <div
        className={cn(
          "py-3",
          cardLayout === "grid" ? "grid grid-cols-2 gap-3" : "space-y-3"
        )}
      >
        {filteredLaunches.length === 0 ? (
          <div
            className={cn(
              cardLayout === "grid" && "col-span-2",
              "py-16 text-center text-sm text-ink-400"
            )}
          >
            {searchQuery
              ? `No launches match "${searchQuery}".`
              : "No launches yet. Be the first to launch one."}
          </div>
        ) : (
          filteredLaunches.map((l) => {
            const selected = l.mint === selectedMint;
            return (
              <button
                key={l.mint}
                type="button"
                onClick={() => setSelectedMint(l.mint)}
                className={cn(
                  "w-full block rounded-2xl overflow-hidden transition-all duration-200",
                  cardLayout === "grid" ? "h-[280px]" : "h-[440px]",
                  "active:scale-[0.99]",
                  selected
                    ? "border border-white/45 -translate-y-0.5 shadow-[0_8px_28px_-10px_rgba(255,255,255,0.22)]"
                    : "border border-white/10 hover:border-white/30 hover:-translate-y-0.5 hover:shadow-[0_8px_24px_-12px_rgba(255,255,255,0.18)]"
                )}
              >
                <LaunchCueCard
                  launch={l}
                  pinned={selected}
                  compact={cardLayout === "grid"}
                />
              </button>
            );
          })
        )}
      </div>

      {/* Create modal — opened from the rocket chip. Same modal
          surface /presale uses; kind dispatches to the right form. */}
      <LaunchCreateModal
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        kind="FAIR_LAUNCH"
        onFairLaunchSubmit={(payload) => {
          // The form drives the full on-chain pipeline; this callback
          // fires post-confirmation. Indexer materializes the row;
          // we log so devs see the round trip.
          // eslint-disable-next-line no-console
          console.info("[Launchpad] Fair Launch confirmed:", payload);
        }}
      />
    </>
  );
}

/* ── Page chrome — mirrors PredictionMarketsPageLayout chrome ── */

function PageChrome({
  activeTab,
  onTabChange,
  cardLayout,
  onLayoutChange,
  searchQuery,
  onSearchChange,
  onCreate,
}: {
  activeTab: string;
  onTabChange: (id: string) => void;
  cardLayout: "grid" | "banner";
  onLayoutChange: (layout: "grid" | "banner") => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  /** Opens the LaunchCreateModal. */
  onCreate: () => void;
}) {
  const nextLayout = cardLayout === "grid" ? "banner" : "grid";

  // Tab strip scroller — same chevron + fade affordance the
  // predictions chrome uses so the two pages feel like siblings.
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
    tabsScrollRef.current?.scrollBy({ left: 140, behavior: "smooth" });
  }

  return (
    <div className="sticky top-0 z-20 -mx-4 px-4 pt-2 pb-2 bg-black border-b border-ink-700/60">
      <div className="flex items-center justify-between mb-2">
        <h1 className="text-[15px] font-extrabold text-white tracking-tight">
          Sigma Launchpad
        </h1>
        <div className="flex items-center gap-1.5">
          {/* Layout toggle — grid ↔ banner. Same icon swap the
              predictions chrome uses. */}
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
          {/* Create chip — sigma-green Rocket pill, prominent.
              Always shows the "Launch" label alongside the icon
              so the purpose is unambiguous (per design brief:
              "Ensure the Rocket and Flame buttons are prominent
              and clearly indicate their purpose"). Sigma-green
              boxShadow halo + bright text-shadow on the icon so
              the chip reads as the primary action in the chrome.
              On sm- the label collapses but the larger size keeps
              the affordance tappable. */}
          <button
            type="button"
            onClick={onCreate}
            aria-label="Launch a new token"
            title="Launch a token"
            className="h-9 px-3 rounded-full inline-flex items-center gap-1.5 text-[11px] uppercase font-extrabold tracking-wider bg-green-500/20 border border-green-400/70 text-green-100 hover:bg-green-500/30 hover:border-green-400 hover:text-white transition"
            style={{
              boxShadow:
                "0 0 16px -4px rgba(74,222,128,0.55), inset 0 0 0 1px rgba(74,222,128,0.15)",
              textShadow: "0 0 6px rgba(74,222,128,0.55)",
            }}
          >
            <Rocket size={14} />
            <span className="hidden sm:inline">Launch</span>
          </button>
        </div>
      </div>

      {/* Search — case-insensitive substring match over the loaded
          set. Composes with the active tab filter. */}
      <div className="flex items-center gap-2 mb-2 px-2.5 py-1.5 rounded-lg bg-ink-950 border border-ink-700 focus-within:border-green-400/55 transition-colors">
        <Search size={13} className="text-ink-500 shrink-0" />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search launches..."
          className="flex-1 bg-transparent text-[12px] text-white placeholder:text-ink-500 focus:outline-none"
          aria-label="Search launches"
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

      {/* Tab strip — same horizontal-scroll + right-edge fade +
          chevron nudge affordance the predictions chrome uses. */}
      <div className="relative">
        <div
          ref={tabsScrollRef}
          role="tablist"
          aria-label="Launch categories"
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
          aria-label="Scroll categories right"
          title="More categories"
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
