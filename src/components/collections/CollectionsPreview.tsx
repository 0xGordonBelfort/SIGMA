"use client";

// Collections — the :3030 preview shell. Mock /diamonds chrome (wordmark +
// tab bar with Collections first/active, using the exact DiamondMarketTabs
// classes), the board toolbar (search + status pills + Create Collection),
// and the CollectionCard grid over demo rows. Wrapped in the REAL
// DiamondRewardsProvider with a stand-in footer PTS counter (bottom-left)
// that registers with the bus — heart a card and one diamond flies to it,
// exactly like the left-nav counter in the app. An ambient ticker nudges
// LIVE collections' minted counts so the progress bars read alive.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Search, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { DiamondRewardsProvider, useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { demoCollections } from "@/lib/collections/demo";
import type { CollectionVM } from "@/lib/collections/types";
import { CollectionCard } from "./CollectionCard";

type Filter = "all" | "live" | "upcoming" | "soldout";

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "live", label: "Minting" },
  { key: "upcoming", label: "Upcoming" },
  { key: "soldout", label: "Sold out" },
];

// The exact DiamondMarketTabs grammar, statically mocked with Collections
// first — the real tab wiring lands with the main-app integration.
const MOCK_TABS = ["Collections", "Marketplace", "Auctions", "The Vault"];

/** Stand-in for the left-nav PTS counter: registers with the rewards bus so
 *  flown diamonds land here, and adds the session bonus like the real footer. */
function PreviewPtsCounter() {
  const rewards = useDiamondRewards();
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!ref.current || !rewards) return;
    return rewards.registerCounter(ref.current);
  }, [rewards]);
  const total = 12_480 + (rewards?.bonus ?? 0);
  return (
    <div className="fixed bottom-5 left-5 z-50 flex items-center gap-2 rounded-2xl border border-ink-700 bg-ink-900/95 px-4 py-2.5 shadow-2xl backdrop-blur-sm">
      <span className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-ink-500">PTS</span>
      <span
        ref={ref}
        className="inline-flex items-center gap-1.5 font-mono text-[15px] font-extrabold tabular-nums text-green-300"
        style={{ textShadow: "0 0 10px rgba(74,222,128,0.45)" }}
      >
        <DiamondGlyph size={15} className="shrink-0" />
        <span key={total} className="sigma-count-pop inline-block">{total.toLocaleString()}</span>
      </span>
      <span className="text-[9.5px] font-semibold text-ink-500">stand-in nav counter</span>
    </div>
  );
}

function Board() {
  const [rows, setRows] = useState<CollectionVM[]>(() => demoCollections());
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");

  // Ambient mints: every few seconds a random LIVE collection mints 1-3
  // pieces, so the progress bars + counts demonstrate the live board feel.
  useEffect(() => {
    const t = window.setInterval(() => {
      setRows((rs) => {
        const live = rs.filter((r) => r.status === "LIVE" && r.minted < r.supply);
        if (!live.length) return rs;
        const pick = live[Math.floor(Math.random() * live.length)];
        return rs.map((r) =>
          r.id === pick.id
            ? {
                ...r,
                minted: Math.min(r.supply, r.minted + 1 + Math.floor(Math.random() * 3)),
                ...(r.minted + 1 >= r.supply ? { status: "SOLD_OUT" as const, clockIso: null } : {}),
              }
            : r
        );
      });
    }, 3500);
    return () => window.clearInterval(t);
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (filter === "live" && r.status !== "LIVE") return false;
      if (filter === "upcoming" && r.status !== "UPCOMING") return false;
      if (filter === "soldout" && r.status !== "SOLD_OUT") return false;
      if (q && !`${r.name} ${r.creator.username}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rows, filter, search]);

  const onMint = useCallback((c: CollectionVM) => {
    // Preview stub — the mint page ships with the main-app integration.
    setRows((rs) =>
      rs.map((r) =>
        r.id === c.id && r.status === "LIVE" && r.minted < r.supply
          ? { ...r, minted: r.minted + 1 }
          : r
      )
    );
  }, []);

  return (
    <div className="mx-auto w-full max-w-[1180px] px-5 pb-24 pt-8">
      {/* chrome: wordmark + tabs (mock, Collections first + active) */}
      <div className="flex flex-wrap items-center gap-4">
        <h1 className="flex items-center gap-2 text-[17px] font-extrabold text-white">
          <span className="text-green-300" style={{ textShadow: "0 0 12px rgba(74,222,128,0.45)" }}>◆</span>
          Diamond Market
          <span className="ml-1 rounded-md bg-ink-800 px-1.5 py-0.5 font-mono text-[9.5px] font-bold uppercase tracking-widest text-ink-400 ring-1 ring-inset ring-white/5">
            :3030 preview
          </span>
        </h1>
        <div role="tablist" className="inline-flex items-center gap-1 rounded-2xl border border-ink-700 bg-ink-850 p-1">
          {MOCK_TABS.map((label, i) => (
            <button
              key={label}
              role="tab"
              aria-selected={i === 0}
              type="button"
              title={i === 0 ? undefined : "Preview — only Collections is live here"}
              className={cn(
                "h-9 rounded-xl px-4 text-sm font-bold transition-all duration-150 ease-out will-change-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                i === 0
                  ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]"
                  : "cursor-not-allowed text-ink-600 opacity-60"
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* toolbar: search + status pills + create */}
      <div className="mt-5 flex flex-wrap items-center gap-2.5">
        <label className="flex h-10 min-w-[200px] flex-1 items-center gap-2 rounded-xl border border-ink-700 bg-ink-850 px-3.5">
          <Search size={14} className="shrink-0 text-ink-500" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search collections…"
            className="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-ink-500 focus:outline-none"
          />
        </label>
        <div className="inline-flex items-center gap-1 rounded-xl border border-ink-700 bg-ink-850 p-1">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              className={cn(
                "h-8 rounded-lg px-3 text-[12px] font-bold transition",
                filter === f.key ? "bg-ink-700 text-white" : "text-ink-400 hover:text-white"
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          title="Preview — the 4-step create flow ships with the main-app integration"
          className="inline-flex h-10 cursor-not-allowed items-center gap-1.5 rounded-xl bg-green-500/50 px-4 text-[13px] font-extrabold text-black/70"
        >
          <Plus size={15} strokeWidth={3} /> Create Collection
        </button>
      </div>

      {/* the grid */}
      <div className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {filtered.map((c) => (
          <CollectionCard key={c.id} collection={c} onMint={onMint} />
        ))}
      </div>
      {filtered.length === 0 ? (
        <p className="mt-16 text-center text-sm text-ink-500">Nothing matches — clear the search or filters.</p>
      ) : null}

      <p className="mt-10 text-center text-[11px] leading-relaxed text-ink-600">
        Demo rows · hearts fire the real DiamondRewards bus (1/hour cooldown per card) · LIVE collections mint ambiently ·
        kebab menu is the standard five actions (Post-to-feed calls need auth, so they flash their error state here)
      </p>
    </div>
  );
}

export function CollectionsPreview() {
  return (
    <DiamondRewardsProvider>
      <div className="min-h-screen bg-ink-950 text-white">
        <Board />
        <PreviewPtsCounter />
      </div>
    </DiamondRewardsProvider>
  );
}
