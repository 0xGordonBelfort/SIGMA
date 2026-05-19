"use client";

// LaunchpadPageLayout — unified /launchpad page hosting both Fair
// Launch and Sigma Presale surfaces via a tab toggle. Replaces the
// prior /launchpad + /presale split; one canonical destination, two
// modes, deep-linkable via ?tab=fair|presale.
//
// Why one page with tabs (vs two routes):
//   • Cleaner information architecture — Fair Launch and Sigma
//     Presale are sibling launch products that ride the same
//     bonding-curve engine. Putting them under one /launchpad
//     destination signals that relationship clearly in the nav.
//   • Tab switches are fast (no full route load, just a state
//     change). URL still updates via router.replace() so deep
//     links and back/forward work.
//   • The whole-page chrome is shared — title, search, create
//     button — so users learn the surface once.
//
// Three-column layout (mirrors PredictionMarketsPageLayout):
//   [LeftSidebar] [middle: chrome + tabs + cue card grid] [right rail]
//
// Per-tab variations:
//   • Active tab data: fairLaunches[] vs presales[]
//   • Default sort: trending (volume) vs closest-to-graduation
//   • Create chip: Rocket "Launch" (green) vs Flame "Presale" (green)
//   • Create modal kind: FAIR_LAUNCH vs PUMP_MAX
//   • Right rail context: "launchpad" vs "presale" (only flips
//     the DEFAULT-mode headline copy)

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Coins, Flame, Rocket, Search, X } from "lucide-react";
import { useRightRailOverride } from "@/components/nav/RightRailOverrideContext";
import { cn } from "@/lib/utils";
import { LaunchCreateModal } from "./LaunchCreateModal";
import { LaunchCueCard } from "./LaunchCueCard";
import { SharedLaunchRightRail } from "./SharedLaunchRightRail";
import type { FakeSigmaLaunch } from "./fakeLaunches";

export type LaunchpadTab = "fair" | "presale";

interface LaunchpadPageLayoutProps {
  fairLaunches: FakeSigmaLaunch[];
  presales: FakeSigmaLaunch[];
  /** Hydrated from the server's ?tab=fair|presale searchParam. The
   *  client takes ownership after first render and updates the URL
   *  on tab switch via router.replace(). */
  initialTab?: LaunchpadTab;
}

export function LaunchpadPageLayout({
  fairLaunches,
  presales,
  initialTab = "fair",
}: LaunchpadPageLayoutProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<LaunchpadTab>(initialTab);

  // Selected mint is per-tab so switching tabs doesn't try to pin a
  // mint that doesn't exist in the new tab's data. Map<tab, mint>.
  const [selectedByTab, setSelectedByTab] = useState<
    Record<LaunchpadTab, string | null>
  >(() => ({
    fair: fairLaunches[0]?.mint ?? null,
    presale: presales[0]?.mint ?? null,
  }));
  const selectedMint = selectedByTab[activeTab];

  const [searchQuery, setSearchQuery] = useState<string>("");
  const [createModalOpen, setCreateModalOpen] = useState(false);

  /** Update the URL + state when the user switches tabs. We use
   *  router.replace (not push) so tab switches don't bloat history
   *  with one entry per click — back-button from /launchpad still
   *  goes wherever the user came from, not through every tab they
   *  flipped. Also clear the search on switch so a presale-only
   *  query doesn't bleed into fair-launch results (or vice versa). */
  const handleTabChange = useCallback(
    (next: LaunchpadTab) => {
      if (next === activeTab) return;
      setActiveTab(next);
      setSearchQuery("");
      router.replace(`/launchpad?tab=${next}`, { scroll: false });
    },
    [activeTab, router]
  );

  // Filter + sort per active tab. Fair launches sort by 24h volume
  // (trending); presales sort by curve-fill % (closest to grad first
  // — the most active raises bubble up). Search composes on top.
  const visibleLaunches = useMemo(() => {
    const source = activeTab === "fair" ? fairLaunches : presales;
    const sorted = [...source].sort((a, b) => {
      if (activeTab === "fair") {
        return b.volumeUsd24h - a.volumeUsd24h;
      }
      const aPct = (a.raisedSol ?? 0) / a.graduationSol;
      const bPct = (b.raisedSol ?? 0) / b.graduationSol;
      return bPct - aPct;
    });
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter(
      (l) =>
        l.ticker.toLowerCase().includes(q) ||
        l.name.toLowerCase().includes(q) ||
        l.mint.toLowerCase().includes(q)
    );
  }, [activeTab, fairLaunches, presales, searchQuery]);

  const selectedLaunch = useMemo(() => {
    const source = activeTab === "fair" ? fairLaunches : presales;
    return source.find((l) => l.mint === selectedMint) ?? null;
  }, [activeTab, fairLaunches, presales, selectedMint]);

  // Right rail registration — same SharedLaunchRightRail both
  // surfaces used before the consolidation; the context prop just
  // flips the DEFAULT-mode headline copy ("About Sigma Launchpad"
  // vs "About Sigma Presale").
  const { setRightRail } = useRightRailOverride();
  useEffect(() => {
    setRightRail(
      <div className="hidden xl:flex shrink-0 w-[360px] sticky top-0 h-screen p-4 pl-2">
        <SharedLaunchRightRail
          selectedLaunch={selectedLaunch}
          onClearSelection={() =>
            setSelectedByTab((prev) => ({ ...prev, [activeTab]: null }))
          }
          context={activeTab === "presale" ? "presale" : "launchpad"}
        />
      </div>
    );
    return () => setRightRail(null);
  }, [setRightRail, selectedLaunch, activeTab]);

  return (
    <>
      <PageChrome
        activeTab={activeTab}
        onTabChange={handleTabChange}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onCreate={() => setCreateModalOpen(true)}
        fairCount={fairLaunches.length}
        presaleCount={presales.length}
      />

      {/* CUE CARD GRID — fair or presale depending on active tab.
          LaunchCueCard already disambiguates kind visually (live
          gets sparkline + 24h chip; presale gets curve-fill bar +
          green PRESALE pill). */}
      <div className="py-3 grid grid-cols-2 gap-3">
        {visibleLaunches.length === 0 ? (
          <div className="col-span-2 py-16 text-center text-sm text-ink-400">
            {searchQuery
              ? `No ${activeTab === "fair" ? "launches" : "presales"} match "${searchQuery}".`
              : activeTab === "fair"
                ? "No launches yet. Be the first to launch one."
                : "No active presales. Be the first to start one."}
          </div>
        ) : (
          visibleLaunches.map((l) => {
            const isSelected = l.mint === selectedMint;
            const isPresaleCard =
              l.kind === "max" && l.phase === "presale";
            const handleSelect = () =>
              setSelectedByTab((prev) => ({ ...prev, [activeTab]: l.mint }));
            // Wrapper is a div with role=button (NOT an actual
            // <button>) because LaunchCueCard contains a nested
            // ★ favorite button. <button> can't nest <button>;
            // the role=button + keyboard handlers preserve a11y
            // without breaking HTML validity. Selection ring
            // tone follows the kind: blue on presales (tracks
            // the rest of the presale color story); neutral
            // white on live tokens.
            return (
              <div
                key={l.mint}
                role="button"
                tabIndex={0}
                onClick={handleSelect}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    handleSelect();
                  }
                }}
                className={cn(
                  "w-full block rounded-2xl overflow-hidden transition-all duration-200 h-[280px] active:scale-[0.99] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/70",
                  isSelected
                    ? isPresaleCard
                      ? "border border-blue-400/55 -translate-y-0.5 shadow-[0_8px_28px_-10px_rgba(59,130,246,0.35)]"
                      : "border border-white/45 -translate-y-0.5 shadow-[0_8px_28px_-10px_rgba(255,255,255,0.22)]"
                    : "border border-white/10 hover:border-white/30 hover:-translate-y-0.5 hover:shadow-[0_8px_24px_-12px_rgba(255,255,255,0.18)]"
                )}
              >
                <LaunchCueCard launch={l} pinned={isSelected} compact />
              </div>
            );
          })
        )}
      </div>

      {/* Creation modal — kind dispatches based on active tab. The
          rocket chip on Fair Launch opens kind=FAIR_LAUNCH; the
          flame chip on Presale opens kind=PUMP_MAX. */}
      <LaunchCreateModal
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        kind={activeTab === "presale" ? "PUMP_MAX" : "FAIR_LAUNCH"}
        onFairLaunchSubmit={(payload) => {
          // eslint-disable-next-line no-console
          console.info("[Launchpad] Fair Launch confirmed:", payload);
        }}
        onPresaleSubmit={(payload) => {
          // eslint-disable-next-line no-console
          console.info("[Launchpad] Sigma Presale confirmed:", payload);
        }}
      />
    </>
  );
}

/* ── Page chrome — title + mode tabs + search + create chip ── */

function PageChrome({
  activeTab,
  onTabChange,
  searchQuery,
  onSearchChange,
  onCreate,
  fairCount,
  presaleCount,
}: {
  activeTab: LaunchpadTab;
  onTabChange: (next: LaunchpadTab) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onCreate: () => void;
  fairCount: number;
  presaleCount: number;
}) {
  const isPresale = activeTab === "presale";
  return (
    <div className="sticky top-0 z-20 -mx-4 px-4 pt-2 pb-2 bg-black border-b border-ink-700/60">
      <div className="flex items-center justify-between mb-2 gap-2">
        <div className="min-w-0">
          <h1 className="text-[15px] font-extrabold text-white tracking-tight">
            Sigma Launchpad
          </h1>
          <p className="text-[10px] text-ink-400 leading-tight">
            {isPresale
              ? "Project-grade raises · 3 SOL fee · 1000 SOL graduation"
              : "Fair launches · no creation fee · trade on /dex post-grad"}
          </p>
        </div>
        {/* Create chip — universal "Create" label across both
            tabs. Tone follows the active mode: sigma-green for
            Live (matches the brand's primary launch color), blue
            for Presale (signals the "different product" distinction
            cleanly without rewriting the verb). Icon also swaps
            (Rocket on Live, Flame on Presale) so users see the
            kind they're about to create. */}
        <button
          type="button"
          onClick={onCreate}
          aria-label={
            isPresale ? "Create a Sigma Presale" : "Create a new launch"
          }
          title={isPresale ? "Create a presale" : "Create a launch"}
          className={cn(
            "shrink-0 h-9 px-3 rounded-full inline-flex items-center gap-1.5 text-[11px] uppercase font-extrabold tracking-wider transition border",
            isPresale
              ? "bg-blue-500/20 border-blue-400/70 text-blue-100 hover:bg-blue-500/30 hover:border-blue-400 hover:text-white"
              : "bg-green-500/20 border-green-400/70 text-green-100 hover:bg-green-500/30 hover:border-green-400 hover:text-white"
          )}
          style={{
            boxShadow: isPresale
              ? "0 0 16px -4px rgba(59,130,246,0.55), inset 0 0 0 1px rgba(59,130,246,0.15)"
              : "0 0 16px -4px rgba(74,222,128,0.55), inset 0 0 0 1px rgba(74,222,128,0.15)",
            textShadow: isPresale
              ? "0 0 6px rgba(59,130,246,0.55)"
              : "0 0 6px rgba(74,222,128,0.55)",
          }}
        >
          {isPresale ? <Flame size={14} /> : <Rocket size={14} />}
          <span className="hidden sm:inline">Create</span>
        </button>
      </div>

      {/* Search — placeholder updates per-tab so users see what's
          being searched. */}
      <div className="flex items-center gap-2 mb-2 px-2.5 py-1.5 rounded-lg bg-ink-950 border border-ink-700 focus-within:border-green-400/55 transition-colors">
        <Search size={13} className="text-ink-500 shrink-0" />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={
            isPresale ? "Search presales..." : "Search launches..."
          }
          className="flex-1 bg-transparent text-[12px] text-white placeholder:text-ink-500 focus:outline-none"
          aria-label={
            isPresale ? "Search presales" : "Search launches"
          }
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

      {/* Mode toggle — premium pill switch matching the Create
          button chrome. Each option in its active state takes on
          the same accent treatment as the Create button (green
          for Live, blue for Presale): tinted background, bright
          tone border, accent box-shadow halo, glow text-shadow.
          Inactive options stay muted so the active state reads
          as the obvious primary affordance, not just "selected
          tab". The two ends of the toggle visually mirror the
          Create button immediately to its right so users see
          the trio of green-or-blue chrome as a coherent set. */}
      <div
        role="tablist"
        aria-label="Launchpad mode"
        className="inline-flex p-1 rounded-full bg-ink-950 border border-ink-700"
      >
        <ToggleOption
          id="fair"
          label="Live"
          icon={<Coins size={13} />}
          count={fairCount}
          active={activeTab === "fair"}
          tone="green"
          onClick={() => onTabChange("fair")}
        />
        <ToggleOption
          id="presale"
          label="Presale"
          icon={<Flame size={13} />}
          count={presaleCount}
          active={activeTab === "presale"}
          tone="blue"
          onClick={() => onTabChange("presale")}
        />
      </div>
    </div>
  );
}

function ToggleOption({
  label,
  icon,
  count,
  active,
  tone,
  onClick,
}: {
  id: LaunchpadTab;
  label: string;
  icon: React.ReactNode;
  count: number;
  active: boolean;
  /** Tone of the active state. Live = sigma-green; Presale =
   *  blue. Drives BG, border, box-shadow halo, and text-shadow
   *  glow so each active option mirrors the Create button's
   *  accent treatment exactly. */
  tone: "green" | "blue";
  onClick: () => void;
}) {
  // Active state mirrors the Create button chrome: tinted bg
  // (X-500/20) + bright tone border (X-400/70) + accent glow
  // (box-shadow + inset 1px ring + text-shadow). Inactive
  // options stay subtle ink-300 with a hover bump so the active
  // option is unambiguously the primary affordance. The count
  // chip embedded inside the option tints to match the active
  // tone (or stays muted ink-800 on inactive).
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "px-3 h-8 rounded-full text-[11px] uppercase font-extrabold tracking-wider transition-all duration-150 inline-flex items-center gap-1.5 border",
        active
          ? tone === "blue"
            ? "bg-blue-500/20 border-blue-400/70 text-blue-100"
            : "bg-green-500/20 border-green-400/70 text-green-100"
          : "border-transparent text-ink-300 hover:text-white hover:bg-white/[0.04]"
      )}
      style={
        active
          ? {
              boxShadow:
                tone === "blue"
                  ? "0 0 14px -4px rgba(59,130,246,0.55), inset 0 0 0 1px rgba(59,130,246,0.15)"
                  : "0 0 14px -4px rgba(74,222,128,0.55), inset 0 0 0 1px rgba(74,222,128,0.15)",
              textShadow:
                tone === "blue"
                  ? "0 0 6px rgba(59,130,246,0.55)"
                  : "0 0 6px rgba(74,222,128,0.55)",
            }
          : undefined
      }
    >
      {icon}
      {label}
      <span
        className={cn(
          "px-1.5 py-0.5 rounded text-[9px] font-extrabold tabular-nums",
          active
            ? tone === "blue"
              ? "bg-blue-500/30 text-blue-100"
              : "bg-green-500/30 text-green-100"
            : "bg-ink-800 text-ink-400"
        )}
      >
        {count}
      </span>
    </button>
  );
}
