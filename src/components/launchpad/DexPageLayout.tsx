"use client";

// DexPageLayout — Birdeye-inspired trading surface for /dex.
//
// Visual reference: Birdeye's Trending tab (reference image 5):
//   • Primary view is a dense sortable token table — NOT cue cards.
//     Each row carries logo + ticker/name + price/Δ% + market cap
//     + 24h volume + holders + age, with green/red deltas and a
//     left-edge favorite star.
//   • Top chrome holds a search box + chain selector (we render a
//     fixed "Solana" pill since the sigma program is Solana-only)
//     + a view-toggle button (Table ↔ Bubble map).
//   • A horizontal sub-tab strip drives the filter:
//       Top MC · Trending · Movers (gainers) · New listings ·
//       Favorites
//     plus a "Bubbles" radio that flips the primary view from the
//     table to the BubbleMapPanel.
//
// The bubble map is intentionally demoted to a secondary view —
// Birdeye's trending page is table-first. Users who want the
// spatial "token universe" overview hit the Bubbles toggle.
//
// Wallet + program env gating happens INSIDE DexPageRightRail's
// swap section; this layout doesn't need to know about either,
// it just routes the selection.

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Globe2, LayoutGrid, Search, Star, X } from "lucide-react";
import { useRightRailOverride } from "@/components/nav/RightRailOverrideContext";
import { cn } from "@/lib/utils";
import { BubbleMapPanel } from "./BubbleMapPanel";
import { DexPageRightRail } from "./DexPageRightRail";
import { DexTokenTable } from "./DexTokenTable";
import type { FakeSigmaLaunch } from "./fakeLaunches";

interface DexPageLayoutProps {
  tokens: FakeSigmaLaunch[];
}

/** Sub-tabs that filter / sort the table. Each tab is a (filter,
 *  sort) pair applied on top of the raw token list. The active
 *  tab also drives the DexTokenTable's initial sort column via
 *  the `defaultSort` prop — wait, actually we let the table own
 *  its own sort state and only the FILTER is tab-driven here.
 *  Keeps the table's column-header click behaviour clean. */
type DexTab =
  | "top-mc"
  | "trending"
  | "movers"
  | "new"
  | "favorites";

const DEX_TABS: Array<{ id: DexTab; label: string }> = [
  { id: "top-mc", label: "Top MC" },
  { id: "trending", label: "Trending" },
  { id: "movers", label: "Movers" },
  { id: "new", label: "New listings" },
  { id: "favorites", label: "Favorites" },
];

type DexView = "table" | "bubbles";

export function DexPageLayout({ tokens }: DexPageLayoutProps) {
  // Default selection — biggest 24h volume token, so the right rail
  // lands populated on first paint instead of the bare DEFAULT
  // state.
  const defaultSelected = useMemo(
    () => [...tokens].sort((a, b) => b.volumeUsd24h - a.volumeUsd24h)[0],
    [tokens]
  );
  const [selectedMint, setSelectedMint] = useState<string | null>(
    defaultSelected?.mint ?? null
  );

  // The swap rail is mounted `xl:` only (below 1280 px the shell has no
  // right column). There, picking a token opens its full trade view instead
  // of only moving the row highlight — the user reaches a trade UI at every
  // width. At xl and up the pick pins the rail, as before.
  const router = useRouter();
  const selectToken = useCallback(
    (mint: string) => {
      setSelectedMint(mint);
      if (
        typeof window !== "undefined" &&
        !window.matchMedia("(min-width: 1280px)").matches
      ) {
        router.push(`/trade-view-v2/${encodeURIComponent(mint)}`);
      }
    },
    [router]
  );

  const [activeTab, setActiveTab] = useState<DexTab>("trending");
  const [searchQuery, setSearchQuery] = useState<string>("");
  // Primary view toggle — Table (Birdeye default) vs Bubbles
  // (the prior bubble-map view, kept as a secondary surface).
  // Persisted across page loads.
  const [view, setView] = useState<DexView>("table");
  useEffect(() => {
    if (typeof window === "undefined") return;
    const saved = window.localStorage.getItem("dex-view");
    if (saved === "table" || saved === "bubbles") setView(saved);
  }, []);
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem("dex-view", view);
  }, [view]);

  // Apply tab filter + search. Sorting on the table view lives
  // inside DexTokenTable so users can re-sort by column header
  // independent of the active tab. Sorting on the bubble view
  // is irrelevant (the bubble layout is by market cap regardless).
  const tabbedTokens = useMemo(() => {
    let result = [...tokens];
    if (activeTab === "movers") {
      // Movers tab = top |Δ%| moves, both up and down. We sort
      // here so the bubble view also reads "biggest movers first";
      // the table will re-sort by its own header anyway.
      result = result.sort(
        (a, b) => Math.abs(b.change24h) - Math.abs(a.change24h)
      );
    } else if (activeTab === "new") {
      result = result.sort(
        (a, b) =>
          new Date(b.launchedAt).getTime() -
          new Date(a.launchedAt).getTime()
      );
    } else if (activeTab === "trending") {
      result = result.sort((a, b) => b.volumeUsd24h - a.volumeUsd24h);
    } else if (activeTab === "top-mc") {
      result = result.sort((a, b) => b.marketCapUsd - a.marketCapUsd);
    }
    // Favorites tab — the table component itself filters by the
    // localStorage favorite set, so we just pass through unfiltered
    // here and signal via the `favoritesOnly` prop downstream.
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

  // Right-rail override. Mirrors the previous DEX layout — the rail
  // owns the swap UI + detail header; the table just drives selection.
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
        view={view}
        onViewChange={setView}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        tokenCount={tabbedTokens.length}
      />

      {/* Primary view — Table by default, BubbleMap when toggled. */}
      <div className="pt-3">
        {view === "table" ? (
          <DexTokenTable
            tokens={tabbedTokens}
            selectedMint={selectedMint}
            onSelect={selectToken}
            favoritesOnly={activeTab === "favorites"}
          />
        ) : (
          <BubbleMapPanel
            tokens={tabbedTokens}
            selectedMint={selectedMint}
            onSelect={selectToken}
            height={420}
          />
        )}
      </div>
    </>
  );
}

/* ── Chrome — header + tabs + search + view toggle ─────────── */

function PageChrome({
  activeTab,
  onTabChange,
  view,
  onViewChange,
  searchQuery,
  onSearchChange,
  tokenCount,
}: {
  activeTab: DexTab;
  onTabChange: (id: DexTab) => void;
  view: DexView;
  onViewChange: (v: DexView) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  tokenCount: number;
}) {
  return (
    <div className="sticky top-0 z-20 -mx-4 px-4 pt-2 pb-2 bg-ink-800 border-b border-ink-700/60">
      {/* Row 1 — title + chain pill + view toggle. */}
      <div className="flex items-center justify-between mb-2 gap-2">
        <div className="min-w-0">
          <h1 className="text-[15px] font-extrabold text-white tracking-tight">
            Sigma DEX
          </h1>
          <p className="text-[10px] text-ink-400 leading-tight">
            Trade live launches · {tokenCount} tokens
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Chain pill — Solana-only for now. Birdeye's reference
              has a dropdown; we render a fixed pill since the sigma
              program is Solana-native. Drop in a dropdown if we
              ever multi-chain. */}
          <span className="hidden sm:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full bg-ink-800 border border-ink-700 text-[10px] uppercase font-extrabold tracking-wider text-ink-200">
            <span
              aria-hidden
              className="h-1.5 w-1.5 rounded-full bg-green-400"
              style={{ boxShadow: "0 0 6px rgba(74,222,128,0.7)" }}
            />
            Solana
          </span>
          {/* View toggle — Table ↔ Bubbles. Sigma-green for the
              active state matches the Birdeye reference's "Trending"
              orange accent but in our palette. */}
          <div className="inline-flex p-0.5 rounded-full bg-ink-950 border border-ink-700">
            <button
              type="button"
              onClick={() => onViewChange("table")}
              aria-pressed={view === "table"}
              title="Table view"
              className={cn(
                "h-7 px-2.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider inline-flex items-center gap-1 transition",
                view === "table"
                  ? "bg-white text-black"
                  : "text-ink-300 hover:text-white"
              )}
            >
              <LayoutGrid size={11} />
              Table
            </button>
            <button
              type="button"
              onClick={() => onViewChange("bubbles")}
              aria-pressed={view === "bubbles"}
              title="Bubble map"
              className={cn(
                "h-7 px-2.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider inline-flex items-center gap-1 transition",
                view === "bubbles"
                  ? "bg-white text-black"
                  : "text-ink-300 hover:text-white"
              )}
            >
              <Globe2 size={11} />
              Bubbles
            </button>
          </div>
        </div>
      </div>

      {/* Row 2 — search input. Same dark-on-dark Birdeye treatment. */}
      <div className="flex items-center gap-2 mb-2 px-2.5 py-1.5 rounded-lg bg-ink-950 border border-ink-700 focus-within:border-green-400/55 transition-colors">
        <Search size={13} className="text-ink-500 shrink-0" />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search tokens, traders…"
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

      {/* Row 3 — sub-tab strip. Birdeye style: text-only with an
          underline on the active tab + orange (for Birdeye) accent
          color. We use sigma green to stay on-brand. */}
      <div
        role="tablist"
        aria-label="DEX category"
        className="overflow-x-auto no-scrollbar -mx-1 px-1"
      >
        <div className="inline-flex items-center gap-4 pr-4 border-b border-transparent">
          {DEX_TABS.map((t) => {
            const selected = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onTabChange(t.id)}
                className={cn(
                  "shrink-0 -mb-px py-1.5 text-[12px] font-extrabold transition-colors inline-flex items-center gap-1 border-b-2",
                  selected
                    ? "text-green-300 border-green-400/80"
                    : "text-ink-300 border-transparent hover:text-white"
                )}
                style={
                  selected
                    ? { textShadow: "0 0 6px rgba(74,222,128,0.45)" }
                    : undefined
                }
              >
                {t.id === "favorites" && (
                  <Star size={11} className="-mb-px" />
                )}
                {t.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
