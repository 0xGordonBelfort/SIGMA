"use client";

// PresalePageLayout — top-level client component for /presale.
// Mirrors PredictionMarketsPageLayout's three-column pattern
// EXACTLY, the same way LaunchpadPageLayout does:
//
//   [LeftSidebar (AppShell)] [middle: chrome + cue card grid] [right rail (override)]
//
// Visual direction: clean, minimalist, Polymarket-meets-Apple. No
// inline creation form, no featured/trending hero scrollers — the
// middle column is JUST cue cards. The "Create" affordance is a
// rocket chip in the chrome that opens LaunchCreateModal with
// kind="PUMP_MAX".
//
// Sigma Presale (kind=PUMP_MAX on the wire) is a separate product
// from Sigma Launchpad (kind=FAIR_LAUNCH). Graduated presales move
// to /dex once they're tradeable; only PENDING + LIVE presales
// show here.

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Flame, LayoutGrid, Rows, Search, X } from "lucide-react";
import { useRightRailOverride } from "@/components/nav/RightRailOverrideContext";
import { cn } from "@/lib/utils";
import { LaunchCreateModal } from "./LaunchCreateModal";
import { LaunchCueCard } from "./LaunchCueCard";
import { SharedLaunchRightRail } from "./SharedLaunchRightRail";
import type { FakeSigmaLaunch } from "./fakeLaunches";

interface PresalePageLayoutProps {
  presales: FakeSigmaLaunch[];
}

/** Sort tabs surfaced above the presale grid. Presales don't have
 *  price action (no trading until graduation), so the slices are
 *  raise-progress + age based rather than financial. */
const SORT_TABS: Array<{
  id: string;
  label: string;
  compare: (a: FakeSigmaLaunch, b: FakeSigmaLaunch) => number;
}> = [
  {
    id: "graduating",
    label: "Closest to grad",
    compare: (a, b) => {
      const aPct = (a.raisedSol ?? 0) / a.graduationSol;
      const bPct = (b.raisedSol ?? 0) / b.graduationSol;
      return bPct - aPct;
    },
  },
  {
    id: "biggest",
    label: "Biggest raise",
    compare: (a, b) => (b.raisedSol ?? 0) - (a.raisedSol ?? 0),
  },
  {
    id: "new",
    label: "New",
    compare: (a, b) =>
      new Date(b.launchedAt).getTime() - new Date(a.launchedAt).getTime(),
  },
  {
    id: "holders",
    label: "Most holders",
    compare: (a, b) => b.holders - a.holders,
  },
];

export function PresalePageLayout({ presales }: PresalePageLayoutProps) {
  // Default selection — closest to graduation (the highest-energy
  // presale to pin first).
  const defaultSelected = useMemo(
    () =>
      [...presales].sort((a, b) => {
        const aPct = (a.raisedSol ?? 0) / a.graduationSol;
        const bPct = (b.raisedSol ?? 0) / b.graduationSol;
        return bPct - aPct;
      })[0],
    [presales]
  );
  const [selectedMint, setSelectedMint] = useState<string | null>(
    defaultSelected?.mint ?? null
  );

  const [activeTab, setActiveTab] = useState<string>("graduating");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [cardLayout, setCardLayout] = useState<"grid" | "banner">("grid");
  useEffect(() => {
    if (typeof window === "undefined") return;
    const saved = window.localStorage.getItem("presale-layout");
    if (saved === "grid" || saved === "banner") setCardLayout(saved);
  }, []);
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem("presale-layout", cardLayout);
  }, [cardLayout]);

  const [createModalOpen, setCreateModalOpen] = useState(false);

  const filteredPresales = useMemo(() => {
    const tab = SORT_TABS.find((t) => t.id === activeTab) ?? SORT_TABS[0]!;
    let result = [...presales].sort(tab.compare);
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      result = result.filter(
        (p) =>
          p.ticker.toLowerCase().includes(q) ||
          p.name.toLowerCase().includes(q) ||
          p.mint.toLowerCase().includes(q)
      );
    }
    return result;
  }, [presales, activeTab, searchQuery]);

  const selectedPresale =
    presales.find((p) => p.mint === selectedMint) ?? null;

  const { setRightRail } = useRightRailOverride();
  useEffect(() => {
    setRightRail(
      <div className="hidden xl:flex shrink-0 w-[360px] sticky top-0 h-screen p-4 pl-2">
        <SharedLaunchRightRail
          selectedLaunch={selectedPresale}
          onClearSelection={() => setSelectedMint(null)}
          context="presale"
        />
      </div>
    );
    return () => setRightRail(null);
  }, [setRightRail, selectedPresale]);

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

      {/* CUE CARD GRID — every PENDING/LIVE presale, sorted by the
          active tab. LaunchCueCard's PRESALE branch renders the
          curve-fill bar + green pill. */}
      <div
        className={cn(
          "py-3",
          cardLayout === "grid" ? "grid grid-cols-2 gap-3" : "space-y-3"
        )}
      >
        {filteredPresales.length === 0 ? (
          <div
            className={cn(
              cardLayout === "grid" && "col-span-2",
              "py-16 text-center text-sm text-ink-400"
            )}
          >
            {searchQuery
              ? `No presales match "${searchQuery}".`
              : "No active presales. Be the first to start one."}
          </div>
        ) : (
          filteredPresales.map((p) => {
            const selected = p.mint === selectedMint;
            return (
              <button
                key={p.mint}
                type="button"
                onClick={() => setSelectedMint(p.mint)}
                className={cn(
                  "w-full block rounded-2xl overflow-hidden transition-all duration-200",
                  cardLayout === "grid" ? "h-[280px]" : "h-[440px]",
                  "active:scale-[0.99]",
                  selected
                    ? "border border-green-400/55 -translate-y-0.5 shadow-[0_8px_28px_-10px_rgba(74,222,128,0.32)]"
                    : "border border-white/10 hover:border-white/30 hover:-translate-y-0.5 hover:shadow-[0_8px_24px_-12px_rgba(255,255,255,0.18)]"
                )}
              >
                <LaunchCueCard
                  launch={p}
                  pinned={selected}
                  compact={cardLayout === "grid"}
                />
              </button>
            );
          })
        )}
      </div>

      <LaunchCreateModal
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        kind="PUMP_MAX"
        onPresaleSubmit={(payload) => {
          // eslint-disable-next-line no-console
          console.info("[Presale] Sigma Presale confirmed:", payload);
        }}
      />
    </>
  );
}

/* ── Page chrome — mirrors LaunchpadPageLayout chrome with
   presale-specific copy + a Flame creation chip. ────────────── */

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
  onCreate: () => void;
}) {
  const nextLayout = cardLayout === "grid" ? "banner" : "grid";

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
          Sigma Presale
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
          {/* Create chip — Flame pill signals "start a presale"
              specifically (vs Launchpad's Rocket). Same prominent
              treatment so the pair reads as one creation family
              across both pages. */}
          <button
            type="button"
            onClick={onCreate}
            aria-label="Start a Sigma Presale"
            title="Start a presale"
            className="h-9 px-3 rounded-full inline-flex items-center gap-1.5 text-[11px] uppercase font-extrabold tracking-wider bg-green-500/20 border border-green-400/70 text-green-100 hover:bg-green-500/30 hover:border-green-400 hover:text-white transition"
            style={{
              boxShadow:
                "0 0 16px -4px rgba(74,222,128,0.55), inset 0 0 0 1px rgba(74,222,128,0.15)",
              textShadow: "0 0 6px rgba(74,222,128,0.55)",
            }}
          >
            <Flame size={14} />
            <span className="hidden sm:inline">Presale</span>
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2 mb-2 px-2.5 py-1.5 rounded-lg bg-ink-950 border border-ink-700 focus-within:border-green-400/55 transition-colors">
        <Search size={13} className="text-ink-500 shrink-0" />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search presales..."
          className="flex-1 bg-transparent text-[12px] text-white placeholder:text-ink-500 focus:outline-none"
          aria-label="Search presales"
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
          aria-label="Presale categories"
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
