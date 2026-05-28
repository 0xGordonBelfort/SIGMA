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
import { Coins, Flame, LayoutGrid, Rocket, Search, X } from "lucide-react";
import { useRightRailOverride } from "@/components/nav/RightRailOverrideContext";
import { useSigma } from "@/lib/solana/useSigma";
import { cn } from "@/lib/utils";
import { LaunchCreateModal } from "./LaunchCreateModal";
import { CreatorTokenCard } from "./CreatorTokenCard";
import { SharedLaunchRightRail } from "./SharedLaunchRightRail";
import type { FakeSigmaLaunch } from "./fakeLaunches";

export type LaunchpadTab = "fair" | "presale" | "dashboard";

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
  const sigma = useSigma();
  const [activeTab, setActiveTab] = useState<LaunchpadTab>(initialTab);

  // Dashboard ownership — true when the connected Privy wallet
  // matches any launch's creatorWallet. The Dashboard tab is
  // hidden when this is false so non-creator viewers never see
  // it. Computed against BOTH fair launches and presales since a
  // creator may have launched in either flow.
  const ownedLaunches = useMemo(() => {
    const wallet = sigma.walletAddress;
    if (!wallet) return [] as FakeSigmaLaunch[];
    return [...fairLaunches, ...presales].filter(
      (l) => l.creatorWallet === wallet
    );
  }, [sigma.walletAddress, fairLaunches, presales]);
  const showDashboard = ownedLaunches.length > 0;

  // If the URL points at the dashboard but the viewer isn't a
  // creator (or signed out), bounce them to the fair tab so they
  // don't see an empty grid with no toggle to escape.
  useEffect(() => {
    if (activeTab === "dashboard" && !showDashboard) {
      setActiveTab("fair");
    }
  }, [activeTab, showDashboard]);

  // Prefetch the modal + chart chunks during browser idle so the
  // first launch-card click opens with chunks already cached.
  // SharedLaunchRightRail lazy-loads LaunchDetailModal + the chart
  // via the same module paths, so webpack shares chunks across the
  // call sites — these idle imports warm the same chunks the
  // lazy() proxies will eventually request, turning the first
  // open from "fetch + parse on click" into "render on click."
  // requestIdleCallback runs after the page is interactive so the
  // prefetch doesn't compete with first paint; falls back to a
  // 1.5s setTimeout on Safari where requestIdleCallback isn't
  // implemented.
  useEffect(() => {
    if (typeof window === "undefined") return;

    const prefetch = () => {
      void import("./LaunchDetailModal");
      void import("./LaunchCandleChart");
      void import("@/components/charts/TradingViewCandles");
    };

    if (typeof window.requestIdleCallback === "function") {
      const handle = window.requestIdleCallback(prefetch, { timeout: 2500 });
      return () => window.cancelIdleCallback(handle);
    }
    const handle = window.setTimeout(prefetch, 1500);
    return () => window.clearTimeout(handle);
  }, []);

  // Selected mint is per-tab so switching tabs doesn't try to pin a
  // mint that doesn't exist in the new tab's data. Map<tab, mint>.
  const [selectedByTab, setSelectedByTab] = useState<
    Record<LaunchpadTab, string | null>
  >(() => ({
    fair: fairLaunches[0]?.mint ?? null,
    presale: presales[0]?.mint ?? null,
    dashboard: null,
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
  // — the most active raises bubble up). Dashboard surfaces the
  // viewer's own launches in newest-first order. Search composes on
  // top of any source.
  const visibleLaunches = useMemo(() => {
    let source: FakeSigmaLaunch[];
    if (activeTab === "dashboard") {
      source = ownedLaunches;
    } else if (activeTab === "fair") {
      source = fairLaunches;
    } else {
      source = presales;
    }
    const sorted = [...source].sort((a, b) => {
      if (activeTab === "dashboard") {
        return (
          new Date(b.launchedAt).getTime() - new Date(a.launchedAt).getTime()
        );
      }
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
  }, [activeTab, fairLaunches, presales, ownedLaunches, searchQuery]);

  const selectedLaunch = useMemo(() => {
    if (activeTab === "dashboard") {
      return ownedLaunches.find((l) => l.mint === selectedMint) ?? null;
    }
    const source = activeTab === "fair" ? fairLaunches : presales;
    return source.find((l) => l.mint === selectedMint) ?? null;
  }, [activeTab, fairLaunches, presales, ownedLaunches, selectedMint]);

  // Right rail registration — same SharedLaunchRightRail both
  // surfaces used before the consolidation; the context prop just
  // flips the DEFAULT-mode headline copy ("About Sigma Launchpad"
  // vs "About Sigma Presale").
  const { setRightRail } = useRightRailOverride();
  // Stable callback for the rail's "unpin" affordance so the
  // memoized JSX below doesn't re-construct on every parent tick.
  const clearSelection = useCallback(() => {
    setSelectedByTab((prev) => ({ ...prev, [activeTab]: null }));
  }, [activeTab]);
  // Memoize the rail JSX so the override only churns when the
  // inputs the rail actually cares about change. Without this,
  // the JSX is re-created every parent render, which (a) thrashes
  // the context's stored node and (b) can cause SharedLaunchRightRail
  // to remount + drop its internal state.
  const railContent = useMemo(
    () => (
      <div className="hidden xl:flex shrink-0 w-[360px] sticky top-0 h-screen p-4 pl-2">
        <SharedLaunchRightRail
          selectedLaunch={selectedLaunch}
          onClearSelection={clearSelection}
          context={activeTab === "presale" ? "presale" : "launchpad"}
        />
      </div>
    ),
    [selectedLaunch, activeTab, clearSelection]
  );
  useEffect(() => {
    setRightRail(railContent);
    return () => setRightRail(null);
  }, [setRightRail, railContent]);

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
        showDashboard={showDashboard}
        dashboardCount={ownedLaunches.length}
      />

      {/* TOKEN CARD GRID — fair or presale depending on active tab.
          CreatorTokenCard (Pump.fun-style: image on top, metrics
          below) disambiguates kind visually (live gets a sparkline +
          green bonding bar; presale gets a blue presale-curve bar). */}
      <div className="py-3 grid grid-cols-2 gap-3">
        {visibleLaunches.length === 0 ? (
          <div className="col-span-2 py-16 text-center text-sm text-ink-400">
            {searchQuery
              ? `No ${activeTab === "fair" ? "launches" : activeTab === "presale" ? "presales" : "owned launches"} match "${searchQuery}".`
              : activeTab === "fair"
                ? "No launches yet. Be the first to launch one."
                : activeTab === "presale"
                  ? "No active presales. Be the first to start one."
                  : "You haven't launched any tokens yet."}
          </div>
        ) : (
          visibleLaunches.map((l) => {
            const isSelected = l.mint === selectedMint;
            const handleSelect = () =>
              setSelectedByTab((prev) => ({ ...prev, [activeTab]: l.mint }));
            // Wrapper is a div with role=button (NOT an actual
            // <button>) because the card contains a nested ★ favorite
            // button. <button> can't nest <button>;
            // the role=button + keyboard handlers preserve a11y
            // without breaking HTML validity.
            //
            // Selection state = the same `border-white/30 + lift
            // + soft shadow` chrome the hover state shows, just
            // made permanent. Previously the selected state used
            // a thicker tinted border (white/45 or blue/55) AND
            // the cue card's inner `pinned` halo painted an
            // additional inset ring on top — the two layered
            // into an ugly double border. Now we drop the inner
            // halo (`pinned` no longer passed) and reuse the
            // hover treatment exactly so a clicked card just
            // "sticks" to its hover look.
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
                  "w-full block rounded-2xl overflow-hidden transition-all duration-200 active:scale-[0.99] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/70 border",
                  isSelected
                    ? "border-white/30 -translate-y-0.5 shadow-[0_8px_24px_-12px_rgba(255,255,255,0.18)]"
                    : "border-white/10 hover:border-white/30 hover:-translate-y-0.5 hover:shadow-[0_8px_24px_-12px_rgba(255,255,255,0.18)]"
                )}
              >
                {/* Pump.fun-style card — Creator Tokens feed only. The
                    timeline quote-post path keeps LaunchCueCard. */}
                <CreatorTokenCard launch={l} />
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
  showDashboard,
  dashboardCount,
}: {
  activeTab: LaunchpadTab;
  onTabChange: (next: LaunchpadTab) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onCreate: () => void;
  fairCount: number;
  presaleCount: number;
  /** True when the connected Privy wallet is the creator of at
   *  least one token in the feed. The Dashboard tab only renders
   *  when this is true. */
  showDashboard: boolean;
  /** Count of owned launches displayed inside the Dashboard tab
   *  chip. Only meaningful when `showDashboard` is true. */
  dashboardCount: number;
}) {
  const isPresale = activeTab === "presale";
  return (
    <div className="sticky top-0 z-20 -mx-4 px-4 pt-2 pb-2 bg-black border-b border-ink-700/60">
      <div className="flex items-center justify-between mb-2 gap-2">
        <div className="min-w-0">
          <h1 className="text-[15px] font-extrabold text-white tracking-tight">
            Sigma Creators
          </h1>
          <p className="text-[10px] text-ink-400 leading-tight">
            {isPresale
              ? "Project-grade raises · 3 SOL fee · 1000 SOL graduation"
              : "Fair launches · no creation fee · trade on /dex post-grad"}
          </p>
        </div>
        {/* Create chip — solid swap-style pill that mirrors the
            SimpleSwapPanel CTA exactly. Tone flips with the
            active tab while keeping the same shape + halo:
              • Live tab    → bg-green-500 / text-black / green halo
              • Presale tab → bg-blue-500  / text-white / blue halo
            Icon swaps Rocket ↔ Flame so users see the kind they're
            about to create. */}
        <button
          type="button"
          onClick={onCreate}
          aria-label={
            isPresale ? "Create a Sigma Presale" : "Create a new launch"
          }
          title={isPresale ? "Create a presale" : "Create a launch"}
          className={cn(
            "shrink-0 h-9 px-3.5 rounded-full inline-flex items-center gap-1.5 text-[11px] uppercase font-extrabold tracking-wider transition-all duration-150 active:scale-[0.98] hover:-translate-y-px",
            isPresale
              ? "bg-blue-500 hover:bg-blue-400 text-white shadow-[0_10px_28px_-10px_rgba(59,130,246,0.65)]"
              : "bg-green-500 hover:bg-green-400 text-black shadow-[0_10px_28px_-10px_rgba(74,222,128,0.65)]"
          )}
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
        {/* Dashboard — only renders when the viewer is the
            creator of at least one launch in the feed. Surfaces
            their own tokens so they can manage what they've
            shipped. Amber tone so it reads as a distinct
            personal-space affordance vs the green/blue product
            tabs. */}
        {showDashboard && (
          <ToggleOption
            id="dashboard"
            label="Dashboard"
            icon={<LayoutGrid size={13} />}
            count={dashboardCount}
            active={activeTab === "dashboard"}
            tone="amber"
            onClick={() => onTabChange("dashboard")}
          />
        )}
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
   *  blue; Dashboard = amber (personal-space affordance,
   *  distinct from the green/blue product tabs). Drives BG,
   *  border, box-shadow halo, and text-shadow glow so each
   *  active option mirrors its product's accent treatment. */
  tone: "green" | "blue" | "amber";
  onClick: () => void;
}) {
  // Tone → tailwind class + rgba tuple lookup.
  //   • GREEN — Live tokens. Solid sigma-green, dark text, soft
  //             green halo. Canonical "primary action" treatment
  //             shared with the SimpleSwapPanel CTA + Create.
  //   • BLUE  — Presale. Same solid CTA treatment but in the
  //             presale blue theme (bg-blue-500, white text,
  //             blue halo). Mirrors how the Create button on the
  //             presale tab paints in blue.
  //   • AMBER — Dashboard. Keeps the older tinted-chip look so
  //             the personal-space tab stays visually distinct
  //             from the two product CTAs.
  const isSolid = tone === "green" || tone === "blue";
  const toneActiveBg =
    tone === "green"
      ? "bg-green-500 border-transparent text-black"
      : tone === "blue"
        ? "bg-blue-500 border-transparent text-white"
        : "bg-amber-500/20 border-amber-400/70 text-amber-100";
  const toneRgba =
    tone === "blue"
      ? "59,130,246"
      : tone === "amber"
        ? "251,191,36"
        : "74,222,128";
  const toneCountBg =
    tone === "green"
      ? "bg-black/25 text-black"
      : tone === "blue"
        ? "bg-white/20 text-white"
        : "bg-amber-500/30 text-amber-100";
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "px-3 h-8 rounded-full text-[11px] uppercase font-extrabold tracking-wider transition-all duration-150 inline-flex items-center gap-1.5 border",
        active
          ? toneActiveBg
          : "border-transparent text-ink-300 hover:text-white hover:bg-white/[0.04]"
      )}
      style={
        active
          ? isSolid
            ? {
                // Match the SimpleSwapPanel CTA's drop-shadow halo
                // (tone-coloured: green for Live, blue for Presale).
                boxShadow: `0 10px 28px -10px rgba(${toneRgba},0.65)`,
              }
            : {
                boxShadow: `0 0 14px -4px rgba(${toneRgba},0.55), inset 0 0 0 1px rgba(${toneRgba},0.15)`,
                textShadow: `0 0 6px rgba(${toneRgba},0.55)`,
              }
          : undefined
      }
    >
      {icon}
      {label}
      <span
        className={cn(
          "px-1.5 py-0.5 rounded text-[9px] font-extrabold tabular-nums",
          active ? toneCountBg : "bg-ink-800 text-ink-400"
        )}
      >
        {count}
      </span>
    </button>
  );
}
