"use client";

// DiamondBrowseToolbar — the "shop the grid" controls for the Diamond Marketplace's
// Browse collectibles section: a tier filter (All / Gold / Blue / Green), a seller
// search, and a sort menu. Controlled + presentational (value + onChange per control);
// DiamondsView owns the actual filter/sort/search state and the derived listing memo.
//
// Visual grammar is borrowed from the app, not invented: the tier pills echo
// DiamondMarketTabs (ink-850 track, h-9 rounded-xl pills, the "hyper" hover raise),
// the search box echoes the compact MessagesSidebar field, and the sort dropdown
// re-implements the Sigma Terminal's HeaderDropdown menu locally (study-only on that
// code — never edited). FRONT-END ONLY.
import { useEffect, useRef, useState } from "react";
import { ArrowUpDown, Check, ChevronDown, Gem, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { TIERS, type DiamondTier } from "@/lib/diamonds/tiers";

export type TierFilter = "all" | DiamondTier;
export type DiamondSort = "rarity" | "price-asc" | "price-desc" | "newest";

const TIER_FILTERS: { key: TierFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "gold", label: "Gold" },
  { key: "blue", label: "Blue" },
  { key: "green", label: "Green" },
];

const SORT_OPTIONS: { key: DiamondSort; label: string; short: string }[] = [
  { key: "rarity", label: "Rarity · rarest first", short: "Rarity" },
  { key: "price-asc", label: "Price · low to high", short: "Price ↑" },
  { key: "price-desc", label: "Price · high to low", short: "Price ↓" },
  { key: "newest", label: "Newest", short: "Newest" },
];

// The tier pill track's design width (All/Gold/Blue/Green at h-9, px-3.5,
// text-sm, gap-1, p-1, 1px border ≈ 297px, rounded up). Below it the track
// takes ONE scale factor k from the toolbar's own measured width and every
// dimension becomes design*k — the same pills smaller, never a wrap or a
// different layout (app-wide responsive rule). Hairlines stay 1px.
const TIER_TRACK_DESIGN_W = 300;

function useToolbarScale() {
  const ref = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(1);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const w = el.clientWidth;
      if (w > 0) setK(Math.min(1, Math.max(0.5, w / TIER_TRACK_DESIGN_W)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, k] as const;
}

export function DiamondBrowseToolbar({
  tier,
  onTierChange,
  query,
  onQueryChange,
  sort,
  onSortChange,
}: {
  tier: TierFilter;
  onTierChange: (t: TierFilter) => void;
  query: string;
  onQueryChange: (q: string) => void;
  sort: DiamondSort;
  onSortChange: (s: DiamondSort) => void;
}) {
  const [toolbarRef, k] = useToolbarScale();
  // At k == 1 no inline sizing is emitted, so desktop renders off the classes alone.
  const scaled = k < 1;
  const px = (design: number) => `${design * k}px`;
  return (
    <div ref={toolbarRef} className="flex flex-wrap items-center gap-3">
      {/* ── Tier filter — DiamondMarketTabs pill grammar, tier-tinted active states ── */}
      <div
        role="group"
        aria-label="Filter by tier"
        className="inline-flex items-center gap-1 rounded-2xl border border-ink-700 bg-ink-850 p-1"
        style={scaled ? { gap: px(4), padding: px(4), borderRadius: px(10) } : undefined}
      >
        {TIER_FILTERS.map((f) => {
          const active = f.key === tier;
          const rgb = f.key === "all" ? null : TIERS[f.key].rgb;
          return (
            <button
              key={f.key}
              type="button"
              aria-pressed={active}
              onClick={() => onTierChange(f.key)}
              className={cn(
                "inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-sm font-bold transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                // neutral "All" active uses the surface contrast; tier pills get a colour tint (inline)
                active
                  ? rgb
                    ? "text-white"
                    : "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]"
                  : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
              )}
              style={{
                ...(active && rgb
                  ? { background: `rgba(${rgb},0.16)`, boxShadow: `inset 0 0 0 1px rgba(${rgb},0.45)` }
                  : null),
                ...(scaled
                  ? {
                      height: px(36),
                      paddingLeft: px(14),
                      paddingRight: px(14),
                      gap: px(6),
                      fontSize: px(14),
                      lineHeight: px(20),
                      borderRadius: px(8),
                    }
                  : null),
              }}
            >
              {rgb ? (
                <Gem size={13 * k} style={{ color: `rgb(${rgb})` }} aria-hidden />
              ) : null}
              {f.label}
            </button>
          );
        })}
      </div>

      {/* ── Right cluster: seller search + sort ── */}
      <div className="ml-auto flex min-w-0 max-w-full items-center gap-3">
        {/* Seller search — compact MessagesSidebar field, clearable */}
        <div className="flex h-11 w-48 min-w-0 items-center gap-2 rounded-2xl border border-ink-700 bg-ink-800 px-3.5 transition-colors focus-within:border-white/25 sm:w-56">
          <Search size={15} className="shrink-0 text-ink-500" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Search by seller…"
            aria-label="Search listings by seller"
            className="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-ink-500 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          {query ? (
            <button
              type="button"
              onClick={() => onQueryChange("")}
              aria-label="Clear search"
              className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white"
            >
              <X size={13} />
            </button>
          ) : null}
        </div>

        {/* Sort menu */}
        <SortMenu value={sort} onChange={onSortChange} />
      </div>
    </div>
  );
}

// Local sort dropdown — re-implements the Sigma Terminal HeaderDropdown menu vocabulary
// (rounded border-ink-700 bg-ink-900 menu, outside-click + Escape close) at toolbar scale.
function SortMenu({ value, onChange }: { value: DiamondSort; onChange: (s: DiamondSort) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const current = SORT_OPTIONS.find((o) => o.key === value) ?? SORT_OPTIONS[0];

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-11 items-center gap-1.5 whitespace-nowrap rounded-2xl border border-ink-700 bg-ink-800 px-3.5 text-sm font-bold text-white transition hover:bg-ink-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
      >
        <ArrowUpDown size={15} className="text-ink-400" aria-hidden />
        <span className="font-semibold text-ink-400">Sort</span>
        {current.short}
        <ChevronDown
          size={14}
          className={cn("text-ink-400 transition-transform", open && "rotate-180")}
          aria-hidden
        />
      </button>
      {open ? (
        <div
          role="menu"
          className="absolute right-0 top-full z-30 mt-1.5 min-w-[200px] overflow-hidden rounded-xl border border-ink-700 bg-ink-900 p-1 shadow-2xl"
        >
          {SORT_OPTIONS.map((o) => {
            const active = o.key === value;
            return (
              <button
                key={o.key}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => {
                  onChange(o.key);
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-[13px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40",
                  active ? "bg-white/5 text-white" : "text-ink-300 hover:bg-ink-800 hover:text-white"
                )}
              >
                {o.label}
                {active ? <Check size={14} className="shrink-0 text-white" aria-hidden /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
