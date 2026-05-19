"use client";

// LaunchpadPageLayout — top-level client component for the
// /launchpad page. FAIR LAUNCH product surface only. Sigma Presales
// live on /presale (separate route, separate creation form,
// separate discovery feed). Trading lives on /dex.
//
// Pump.fun-inspired three-tier rhythm:
//   1. Page chrome — title, search.
//   2. FeaturedLaunchScroller — top fair launches by market cap.
//   3. TrendingLaunchHero — top 5 by 24h volume, image-forward.
//   4. Inline Fair Launch creation form + LaunchPreview sticky
//      side panel (lg+).
//   5. "Recently launched" cue-card grid below.
//
// The right rail (registered via useRightRailOverride) is the
// SharedLaunchRightRail — same component /presale uses, so the
// detail-mode UX is consistent across both creation pages.

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, LayoutGrid, Rocket, Rows, Search, X } from "lucide-react";
import { useRightRailOverride } from "@/components/nav/RightRailOverrideContext";
import { cn } from "@/lib/utils";
import {
  FairLaunchCreateForm,
  type FairLaunchSubmitPayload,
} from "./FairLaunchCreateForm";
import { FeaturedLaunchScroller } from "./FeaturedLaunchScroller";
import { LaunchTokenCard } from "./LaunchTokenCard";
import { SharedLaunchRightRail } from "./SharedLaunchRightRail";
import { TrendingLaunchHero } from "./TrendingLaunchHero";
import type { FakeSigmaLaunch } from "./fakeLaunches";

interface LaunchpadPageLayoutProps {
  fairLaunches: FakeSigmaLaunch[];
}

export function LaunchpadPageLayout({
  fairLaunches,
}: LaunchpadPageLayoutProps) {
  // Default selection — first fair launch by display order. Lands
  // the right rail populated on first paint instead of the bare
  // DEFAULT onboarding plate.
  const [selectedMint, setSelectedMint] = useState<string | null>(
    fairLaunches[0]?.mint ?? null
  );
  const [searchQuery, setSearchQuery] = useState<string>("");
  // Create-form collapsed state, persisted so a returning user
  // doesn't have to re-collapse the (large) form on every page load.
  const [createCollapsed, setCreateCollapsed] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const saved = window.localStorage.getItem("launchpad-create-collapsed");
    if (saved === "1") setCreateCollapsed(true);
  }, []);
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(
      "launchpad-create-collapsed",
      createCollapsed ? "1" : "0"
    );
  }, [createCollapsed]);
  const [cardLayout, setCardLayout] = useState<"grid" | "banner">("grid");

  const selectedLaunch =
    fairLaunches.find((l) => l.mint === selectedMint) ?? null;

  // Newest-first stream of fair launches. The cue-card grid below
  // renders this filtered by search; the discovery hero sections
  // up top read from sorted slices of this same set.
  const allLaunchesSorted = useMemo(
    () =>
      [...fairLaunches].sort(
        (a, b) =>
          new Date(b.launchedAt).getTime() -
          new Date(a.launchedAt).getTime()
      ),
    [fairLaunches]
  );

  // Featured strip — top 7 fair launches by market cap. Mirrors
  // Pump.fun's "Charity coins" row.
  const featuredTokens = useMemo(
    () =>
      [...fairLaunches]
        .sort((a, b) => b.marketCapUsd - a.marketCapUsd)
        .slice(0, 7),
    [fairLaunches]
  );

  // Trending hero — top 5 by 24h volume.
  const trendingHero = useMemo(
    () =>
      [...fairLaunches]
        .sort((a, b) => b.volumeUsd24h - a.volumeUsd24h)
        .slice(0, 5),
    [fairLaunches]
  );

  const filteredLaunches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allLaunchesSorted;
    return allLaunchesSorted.filter(
      (l) =>
        l.ticker.toLowerCase().includes(q) ||
        l.name.toLowerCase().includes(q) ||
        l.mint.toLowerCase().includes(q)
    );
  }, [allLaunchesSorted, searchQuery]);

  // Right rail override — SharedLaunchRightRail with the
  // "launchpad" context so the DEFAULT-mode headline reads as
  // "About Sigma Launchpad" rather than the presale variant. Same
  // rail component /presale uses; DETAIL mode is identical.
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

  function handleCreateSubmit(payload: FairLaunchSubmitPayload) {
    // The form drives the full pipeline; this callback fires after
    // a successful on-chain create. Parent-side: nothing to do
    // immediately (the indexer will materialize the row), but we
    // log so devs see the round trip during testing.
    // eslint-disable-next-line no-console
    console.info("[Launchpad] Fair Launch confirmed:", payload);
  }

  return (
    <>
      <PageChrome
        cardLayout={cardLayout}
        onLayoutChange={setCardLayout}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        createCollapsed={createCollapsed}
        onToggleCreate={() => setCreateCollapsed((c) => !c)}
      />

      {/* DISCOVERY HEROES — Pump.fun's home-page rhythm: a small
          numbered "Charity coins" strip on top, then a row of 5
          large image-forward "Trending now" hero cards. Both
          surfaces hide automatically when there are no launches.
          They sit ABOVE the creation form so first-time visitors
          see "what just got launched" before the create CTA — same
          casino-floor energy Pump.fun broadcasts. */}
      {featuredTokens.length > 0 && (
        <div className="pt-3">
          <FeaturedLaunchScroller
            tokens={featuredTokens}
            selectedMint={selectedMint}
            onSelect={(mint) => setSelectedMint(mint)}
            title="Featured launches"
          />
        </div>
      )}
      {trendingHero.length > 0 && (
        <div className="pt-3">
          <TrendingLaunchHero
            tokens={trendingHero}
            selectedMint={selectedMint}
            onSelect={(mint) => setSelectedMint(mint)}
            title="Trending now"
          />
        </div>
      )}

      {/* CREATE FORM — collapsible. Always mounted (so users can
          re-expand without losing state) but visually collapsed
          via max-height + opacity transitions. */}
      <section
        className={cn(
          "pt-3 transition-all duration-300 overflow-hidden",
          createCollapsed
            ? "max-h-0 opacity-0 pointer-events-none -mb-3"
            : "max-h-[1400px] opacity-100"
        )}
        aria-hidden={createCollapsed}
      >
        <FairLaunchCreateForm onSubmit={handleCreateSubmit} />
      </section>

      {/* CUE CARD GRID — recently-launched fair launches, sorted
          newest-first. Presales live on /presale, not here. */}
      <section className="pt-4">
        <header className="mb-2 flex items-baseline justify-between gap-2">
          <h2 className="text-[13px] font-extrabold text-white">
            {searchQuery ? "Search results" : "Recently launched"}
          </h2>
          <span className="text-[10px] text-ink-400 tabular-nums">
            {filteredLaunches.length}{" "}
            {filteredLaunches.length === 1 ? "launch" : "launches"}
          </span>
        </header>
      <div
        className={cn(
          cardLayout === "grid" ? "grid grid-cols-2 gap-3" : "space-y-3"
        )}
      >
        {filteredLaunches.length === 0 ? (
          <div
            className={cn(
              cardLayout === "grid" && "col-span-2",
              "py-12 text-center text-sm text-ink-400"
            )}
          >
            {searchQuery
              ? `No launches match "${searchQuery}".`
              : "No launches yet. Be the first."}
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
                    ? "border border-green-400/55 -translate-y-0.5 shadow-[0_8px_28px_-10px_rgba(74,222,128,0.32)]"
                    : "border border-white/10 hover:border-white/30 hover:-translate-y-0.5 hover:shadow-[0_8px_24px_-12px_rgba(255,255,255,0.18)]"
                )}
              >
                <LaunchTokenCard
                  token={l}
                  pinned={selected}
                  compact={cardLayout === "grid"}
                />
              </button>
            );
          })
        )}
      </div>
      </section>
    </>
  );
}

/* ── Page chrome (header + creation chips + search) ───────── */

function PageChrome({
  cardLayout,
  onLayoutChange,
  searchQuery,
  onSearchChange,
  createCollapsed,
  onToggleCreate,
}: {
  cardLayout: "grid" | "banner";
  onLayoutChange: (layout: "grid" | "banner") => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  createCollapsed: boolean;
  onToggleCreate: () => void;
}) {
  const nextLayout = cardLayout === "grid" ? "banner" : "grid";
  return (
    <div className="sticky top-0 z-20 -mx-4 px-4 pt-2 pb-2 bg-black border-b border-ink-700/60">
      <div className="flex items-center justify-between mb-2">
        <div className="min-w-0">
          <h1 className="text-[15px] font-extrabold text-white tracking-tight">
            Sigma Launchpad
          </h1>
          <p className="text-[10px] text-ink-400 leading-tight">
            Fair launches · project-grade raises on{" "}
            <span className="text-white/85 font-semibold">/presale</span> ·
            trade on{" "}
            <span className="text-white/85 font-semibold">/dex</span>
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {/* Fair Launch chip — toggles the inline creation form
              open/closed. ChevronDown rotates 180° when the form
              is hidden so the chip reads as "expand to launch".
              Sigma Presale creation lives on the /presale page now,
              not behind a chip here. */}
          <button
            type="button"
            onClick={onToggleCreate}
            aria-label={
              createCollapsed ? "Show Fair Launch form" : "Hide Fair Launch form"
            }
            title={
              createCollapsed ? "Show Fair Launch form" : "Hide Fair Launch form"
            }
            className={cn(
              "h-8 px-2.5 rounded-full inline-flex items-center gap-1 text-[10px] uppercase font-extrabold tracking-wider transition-all duration-150",
              createCollapsed
                ? "bg-green-500/15 border border-green-400/45 text-green-200 hover:bg-green-500/25"
                : "bg-white/5 border border-white/15 text-ink-200 hover:bg-white/10 hover:text-white"
            )}
          >
            <Rocket size={12} />
            {createCollapsed ? "Fair Launch" : "Hide"}
            <ChevronDown
              size={11}
              className={cn(
                "transition-transform duration-200",
                createCollapsed && "-rotate-180"
              )}
            />
          </button>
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
      <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-ink-950 border border-ink-700 focus-within:border-green-400/55 transition-colors">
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
    </div>
  );
}

