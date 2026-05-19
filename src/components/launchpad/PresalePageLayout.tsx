"use client";

// PresalePageLayout — top-level client component for the /presale
// page. Standalone product surface for Sigma Presales — separate
// from /launchpad (fair launches) and /dex (live trading).
//
// Visual rhythm:
//   1. Page chrome — title + "trade graduated presales on /dex"
//      subhead + search.
//   2. Featured presales scroller — top 5 by raise progress %
//      (closest to graduation). Same FeaturedLaunchScroller shape
//      the launchpad uses, just filtered to presales.
//   3. Inline CreateSigmaPresaleForm — the dominant creation
//      surface. Form on the left, LaunchPreview sticky on the
//      right (lg+).
//   4. "Active presales" grid — every PENDING + LIVE presale
//      sorted by curve fill % desc. PresaleCueCard for each row
//      so the curve-fill bar + PRESALE pill read consistently.
//
// Right rail uses the same SharedLaunchRightRail the launchpad
// uses (selectedLaunch → detail header + action panel). Keeps
// the experience consistent between the two creation pages.

import { useEffect, useMemo, useState } from "react";
import { Flame, Search, X } from "lucide-react";
import { useRightRailOverride } from "@/components/nav/RightRailOverrideContext";
import { cn } from "@/lib/utils";
import {
  CreateSigmaPresaleForm,
  type SigmaPresaleSubmitPayload,
} from "./CreateSigmaPresaleForm";
import { FeaturedLaunchScroller } from "./FeaturedLaunchScroller";
import { PresaleCueCard } from "./PresaleCueCard";
import { SharedLaunchRightRail } from "./SharedLaunchRightRail";
import type { FakeSigmaLaunch } from "./fakeLaunches";

interface PresalePageLayoutProps {
  presales: FakeSigmaLaunch[];
}

export function PresalePageLayout({ presales }: PresalePageLayoutProps) {
  // Default selection — first presale (closest to graduation by
  // sort order), so the right rail lands populated.
  const [selectedMint, setSelectedMint] = useState<string | null>(
    presales[0]?.mint ?? null
  );
  const [searchQuery, setSearchQuery] = useState<string>("");

  // Sorted by curve-fill % desc — the closest-to-graduation
  // presales are the most interesting visual hook. Same data
  // ordering used by activePresales() in fakeLaunches but applied
  // here so a server-side prisma query can swap in unchanged.
  const sortedPresales = useMemo(
    () =>
      [...presales].sort((a, b) => {
        const aPct = (a.raisedSol ?? 0) / a.graduationSol;
        const bPct = (b.raisedSol ?? 0) / b.graduationSol;
        return bPct - aPct;
      }),
    [presales]
  );

  // Featured strip — top 5 by raise progress. We also use this set
  // as the hero scroller's content; matches the launchpad's
  // "Featured launches" pattern.
  const featuredPresales = useMemo(
    () => sortedPresales.slice(0, 5),
    [sortedPresales]
  );

  const filteredPresales = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sortedPresales;
    return sortedPresales.filter(
      (p) =>
        p.ticker.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.mint.toLowerCase().includes(q)
    );
  }, [sortedPresales, searchQuery]);

  const selectedPresale =
    presales.find((p) => p.mint === selectedMint) ?? null;

  // Right-rail override — same pattern as /launchpad + /dex.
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

  function handleSubmit(payload: SigmaPresaleSubmitPayload) {
    // eslint-disable-next-line no-console
    console.info("[Presale] Sigma Presale confirmed:", payload);
  }

  return (
    <>
      <PageChrome
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        presaleCount={presales.length}
      />

      {/* FEATURED PRESALES — only renders when there's at least one
          active presale to surface. Same hero treatment the
          launchpad uses for fair launches. */}
      {featuredPresales.length > 0 && (
        <div className="pt-3">
          <FeaturedLaunchScroller
            tokens={featuredPresales}
            selectedMint={selectedMint}
            onSelect={(mint) => setSelectedMint(mint)}
            title="Closest to graduation"
          />
        </div>
      )}

      {/* CREATION FORM — the dominant action on this page. Renders
          as a sibling-grid layout (form + LaunchPreview) inside
          the CreateSigmaPresaleForm component itself. */}
      <div className="pt-4">
        <CreateSigmaPresaleForm onSubmit={handleSubmit} />
      </div>

      {/* ACTIVE PRESALES GRID — every PENDING/LIVE presale. Sorted
          by curve-fill % desc above; further filtered by search
          here. */}
      <section className="pt-4">
        <header className="mb-2 flex items-baseline justify-between gap-2">
          <h2 className="text-[13px] font-extrabold text-white">
            {searchQuery ? "Search results" : "Active presales"}
          </h2>
          <span className="text-[10px] text-ink-400 tabular-nums">
            {filteredPresales.length}{" "}
            {filteredPresales.length === 1 ? "presale" : "presales"}
          </span>
        </header>
        {filteredPresales.length === 0 ? (
          <div className="py-12 text-center text-sm text-ink-400 rounded-2xl border border-ink-700 bg-ink-900/40">
            {searchQuery
              ? `No presales match "${searchQuery}".`
              : "No active presales. Start one above."}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {filteredPresales.map((p) => {
              const selected = p.mint === selectedMint;
              return (
                <button
                  key={p.mint}
                  type="button"
                  onClick={() => setSelectedMint(p.mint)}
                  className={cn(
                    "w-full block rounded-2xl overflow-hidden transition-all duration-200 h-[280px] active:scale-[0.99]",
                    selected
                      ? "border border-green-400/55 -translate-y-0.5 shadow-[0_8px_28px_-10px_rgba(74,222,128,0.32)]"
                      : "border border-white/10 hover:border-white/30 hover:-translate-y-0.5 hover:shadow-[0_8px_24px_-12px_rgba(255,255,255,0.18)]"
                  )}
                >
                  <PresaleCueCard
                    launch={p}
                    pinned={selected}
                    compact
                  />
                </button>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
}

/* ── Page chrome ─────────────────────────────────────────── */

function PageChrome({
  searchQuery,
  onSearchChange,
  presaleCount,
}: {
  searchQuery: string;
  onSearchChange: (q: string) => void;
  presaleCount: number;
}) {
  return (
    <div className="sticky top-0 z-20 -mx-4 px-4 pt-2 pb-2 bg-black border-b border-ink-700/60">
      <div className="flex items-center justify-between mb-2 gap-2">
        <div className="min-w-0">
          <h1 className="inline-flex items-center gap-1.5 text-[15px] font-extrabold text-white tracking-tight">
            <span
              aria-hidden
              className="inline-flex items-center justify-center h-5 w-5 rounded-md bg-green-500/15 border border-green-400/55"
            >
              <Flame
                size={11}
                className="text-green-300"
                strokeWidth={2.4}
                style={{
                  filter: "drop-shadow(0 0 4px rgba(74,222,128,0.6))",
                }}
              />
            </span>
            Sigma Presale
          </h1>
          <p className="text-[10px] text-ink-400 leading-tight">
            3 SOL fee · 1000 SOL graduation · graduated presales trade on{" "}
            <span className="text-white/85 font-semibold">/dex</span>
            {presaleCount > 0 && (
              <>
                {" · "}
                <span className="tabular-nums">{presaleCount}</span> active
              </>
            )}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-ink-950 border border-ink-700 focus-within:border-green-400/55 transition-colors">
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
    </div>
  );
}
