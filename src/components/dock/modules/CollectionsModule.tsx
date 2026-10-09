"use client";

// CollectionsModule — the dock view for the marketplace: collections ranked
// by floor, filling the whole panel.
//
// Shape (founder 2026-10-07): no rank numbers, no rules between rows — rows
// run edge to edge the way the swaps tape does. Art tile, name and seal, item
// count, floor over its 24-hour change.
//
// SCALE: every piece of a row is 1.2x the first pass (founder 2026-10-07) —
// art 32→38px, name 13→15.5px, sub 10.5→12.5px, floor 13→15.5px, change
// 11→13px, seal 13→15.5px, gap 10→12px, row padding 8→10px, and the floor
// column 104→125px so the bigger figures still have their track. The ONE
// thing that does not scale is `px-4`: that is the dock panel's gutter, which
// the swaps tape shares, not part of the row.
//
// THE ART ALONE then took another +12% (founder 2026-10-08): 38→42.5px, to
// give the collection graphics more presence. Deliberately NOT a second pass
// over the row — the name, the item count, the floor, the change and the seal
// all hold the sizes above, so only the picture grew.
//
// NO BACKGROUND OF ITS OWN (founder 2026-10-08). The rows bleed to the dock
// shell's DOCK_SURFACE, which is the 404 Collections cards' tone — painting a
// second fill here is what made the dock read lighter than those bubbles, and
// it is also what could drift this view away from the swaps view. One surface,
// one place: dock/constants.ts.
//
// DESIGN MOUNT. The rows are a fixture: there is no collections-by-floor feed
// yet (no mint path means no floor to read). When one lands, swap `ROWS` for
// the fetch and nothing else here changes.

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Globe } from "lucide-react";
import { cn } from "@/lib/utils";

/** The pill row (founder 2026-10-08). Two deliberate absences: Photography,
 *  dropped for now, and DIAMONDS — those have their own tab and their own
 *  page, so a pill for them here would be a second door to a room that
 *  already has one. The plural S stays lowercase on PFPs; TCG is the bare
 *  acronym, no S. */
const CATEGORIES = ["All", "PFPs", "404", "TCG", "Art", "Gaming"] as const;
type Category = (typeof CATEGORIES)[number];

/** Multi-aggregated, which is what the globe on the dropdown says: the dock
 *  lists collections from every chain at once, and this narrows to one. */
const CHAINS = [
  { id: "all", label: "All chains" },
  { id: "solana", label: "Solana" },
  { id: "ethereum", label: "Ethereum" },
  { id: "robinhood", label: "Robinhood" },
] as const;
type ChainId = (typeof CHAINS)[number]["id"];

interface CollectionRow {
  id: string;
  name: string;
  verified: boolean;
  items: number;
  floorUsd: number;
  change24h: number;
  category: Exclude<Category, "All">;
  chain: Exclude<ChainId, "all">;
  /** Flat art tile, two colours — stands in for the collection's image. */
  art: [string, string];
}

const ROWS: CollectionRow[] = [
  { id: "netizens", name: "Netizens", verified: true, items: 2494, floorUsd: 35.1, change24h: 58.3, category: "PFPs", chain: "solana", art: ["#1C2A4A", "#3A63A8"] },
  { id: "paper", name: "Paper Hands", verified: true, items: 888, floorUsd: 92.63, change24h: 11.3, category: "PFPs", chain: "ethereum", art: ["#331F3A", "#E0A6EE"] },
  { id: "candle", name: "Green Candle Club", verified: false, items: 5000, floorUsd: 1.49, change24h: -7, category: "Art", chain: "solana", art: ["#14301F", "#4ADE80"] },
  { id: "golden", name: "Golden Hour", verified: true, items: 1200, floorUsd: 32.31, change24h: -20.8, category: "404", chain: "solana", art: ["#3A3320", "#EDD79A"] },
  { id: "trench", name: "Trenchers", verified: true, items: 3333, floorUsd: 5.2, change24h: 4.8, category: "Gaming", chain: "robinhood", art: ["#2A2030", "#B5A8E6"] },
  { id: "bigred", name: "Big Red Originals", verified: false, items: 444, floorUsd: 110.96, change24h: -5.1, category: "Gaming", chain: "ethereum", art: ["#2E1414", "#C0392B"] },
  { id: "cue", name: "Cue Cards", verified: true, items: 10000, floorUsd: 0.61, change24h: -6.8, category: "TCG", chain: "solana", art: ["#14241F", "#2E6B5E"] },
  { id: "scans", name: "Vault Scans", verified: false, items: 2100, floorUsd: 27.61, change24h: 12.9, category: "404", chain: "solana", art: ["#1A2436", "#4F7FBF"] },
  { id: "tickets", name: "Golden Tickets", verified: true, items: 777, floorUsd: 441.2, change24h: 0, category: "TCG", chain: "ethereum", art: ["#2B1F3A", "#8257E0"] },
  { id: "delta", name: "Delta Seats", verified: false, items: 1024, floorUsd: 9.99, change24h: 2.2, category: "TCG", chain: "robinhood", art: ["#162A2A", "#1E7F72"] },
  { id: "halving", name: "Halving Club", verified: true, items: 2100, floorUsd: 84.9, change24h: 6.4, category: "404", chain: "solana", art: ["#2E2416", "#EF9F27"] },
  { id: "tape", name: "Ticker Tape", verified: false, items: 640, floorUsd: 18.6, change24h: -8.7, category: "Art", chain: "robinhood", art: ["#231A2E", "#6B4BC2"] },
];

const COLS = "grid grid-cols-[minmax(0,1fr)_125px] items-center gap-x-3";

function usd(n: number): string {
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function Seal({ size = 15.5 }: { size?: number }) {
  return (
    <span
      className="inline-grid shrink-0 place-items-center rounded-full bg-[#3B82F6]"
      style={{ width: size, height: size }}
      aria-hidden
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" style={{ width: size * 0.56, height: size * 0.56 }}>
        <path d="M4 12.5 9.5 18 20 6.5" />
      </svg>
    </span>
  );
}


/* ── THE NAV BAR'S OWN PILL GRAMMAR ──────────────────────────────────
   Founder 2026-10-08: the filter row should read like the marketplace nav
   bar above it — Diamonds · Collections · Swap · Auctions · The Vault — same
   font treatment, same pill shape, same weight, and prominent enough that
   it is immediately obvious what you are looking at.

   So these are that bar's classes, not new ones: a bordered ink-850 TRACK
   holding pills that light by filling with ink-700, the same hover-raise and
   active-press, the same bold Inter.

   The ONE thing that is not copied verbatim is the scale. The nav bar runs
   at h-9 / text-sm / px-4 in an 816px column; six pills plus the chain picker
   at those numbers overrun the dock's 518, and holding them would wrap the
   row into the two lines the founder ruled out. So it is the same design at
   the smaller container's size — the platform's own responsive rule — rather
   than a different, looser one. */
/* The nav bar's track is a near-black well (ink-850 -> #0e100e) with a drawn
   border. The border is right; the FILL is what read as a second, heavier
   black box sitting inside the dock's charcoal panel (founder 2026-10-08).
   So the border stays exactly as it was and only the fill goes: the row sits
   on DOCK_SURFACE's charcoal and the panel reads as one continuous surface.
   Geometry is untouched — same radius, same 4px inset — and so are the pills,
   which is where the nav bar styling actually lives. */
const TAB_TRACK =
  "rounded-xl border border-ink-700 bg-transparent p-1";
const TAB_PILL =
  "inline-flex h-7 shrink-0 items-center justify-center rounded-lg text-[12px] font-bold transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";
const TAB_ON =
  "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]";
const TAB_IDLE = "text-ink-400 hover:bg-ink-800/40 hover:text-white";

/** Chain picker — the GLOBE is the point: it says "this list is aggregated
 *  across chains", which is the resting state. Picking one narrows it.
 *
 *  Menu opens DOWNWARD into the list, not upward: the dock panel is a
 *  scrolling region, and an upward menu inside one is the documented
 *  clipping trap (MarketplaceCreateMenu carries the same note). */
function ChainPicker({
  value,
  onChange,
}: {
  value: ChainId;
  onChange: (c: ChainId) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const current = CHAINS.find((c) => c.id === value) ?? CHAINS[0];

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className={cn("relative shrink-0", TAB_TRACK)}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Chain: ${current.label}`}
        className={cn(TAB_PILL, "gap-1.5 px-2.5", value === "all" ? TAB_IDLE : TAB_ON)}
      >
        <Globe size={13} className="shrink-0" />
        {current.label}
        <ChevronDown size={12} className="shrink-0 opacity-70" />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Filter by chain"
          className="absolute right-0 top-[calc(100%+6px)] z-50 w-[140px] overflow-hidden rounded-lg border border-ink-700 bg-ink-900 p-1 shadow-[0_18px_44px_-16px_rgba(0,0,0,0.9)]"
        >
          {CHAINS.map((c) => (
            <button
              key={c.id}
              type="button"
              role="menuitemradio"
              aria-checked={c.id === value}
              onClick={() => {
                onChange(c.id);
                setOpen(false);
              }}
              className={cn(
                "flex w-full items-center rounded-md px-2 py-1.5 text-left text-[11.5px] font-semibold transition-colors",
                c.id === value
                  ? "bg-white/[0.08] text-white"
                  : "text-ink-300 hover:bg-white/[0.06] hover:text-white"
              )}
            >
              {c.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function CollectionsModule() {
  const router = useRouter();
  const [category, setCategory] = useState<Category>("All");
  const [chain, setChain] = useState<ChainId>("all");

  // THE DOCK ONLY. This narrows the panel's own list and nothing else — the
  // hero, the artists rail and 404 Collections in the main column are not
  // wired to it and must not be (founder 2026-10-08).
  const shown = useMemo(
    () =>
      ROWS.filter(
        (r) =>
          (category === "All" || r.category === category) &&
          (chain === "all" || r.chain === chain)
      ),
    [category, chain]
  );

  return (
    <div data-testid="dock-collections-module" className="pt-2">
      {/* ── FILTER ROW — ONE line (founder 2026-10-08): the category pills
          run left, the chain picker sits at the right end of the SAME row.
          Sits above the column header, so it reads as a control over the
          list rather than part of it. Pills are compact (h-6, 11px) because
          six of them plus the picker have to share the 488px the dock's
          gutters leave — two stacked rows is exactly what was ruled out. */}
      <div
        data-testid="dock-collections-filters"
        className="flex items-center gap-2 px-4 pb-2.5"
      >
        <div
          role="tablist"
          aria-label="Filter collections by category"
          className={cn(TAB_TRACK, "no-scrollbar flex min-w-0 items-center gap-1 overflow-x-auto")}
          style={{ scrollbarWidth: "none" }}
        >
          {CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              role="tab"
              aria-selected={category === c}
              onClick={() => setCategory(c)}
              className={cn(TAB_PILL, "px-3", category === c ? TAB_ON : TAB_IDLE)}
            >
              {c}
            </button>
          ))}
        </div>
        <span className="ml-auto" />
        <ChainPicker value={chain} onChange={setChain} />
      </div>

      <div className={cn(COLS, "px-4 pb-1 text-[12px] font-semibold uppercase tracking-wide text-ink-500")}>
        <span>Collection</span>
        <span className="text-right">Floor</span>
      </div>
      {shown.length === 0 ? (
        <div className="px-4 py-10 text-center text-[12px] text-ink-400">
          No {category === "All" ? "collections" : category} on{" "}
          {CHAINS.find((c) => c.id === chain)?.label.toLowerCase()}.
        </div>
      ) : (
      <div className="pb-2">
        {shown.map((r) => (
          // A row is the WAY IN to the collection page (founder 2026-10-08).
          // Dev mount, so it lands on the /preview replica of that layer.
          <button
            key={r.id}
            type="button"
            onClick={() => router.push("/preview?view=collection")}
            className={cn(COLS, "w-full px-4 py-[10px] text-left transition-colors hover:bg-white/[0.04]")}
          >
            <span className="flex min-w-0 items-center gap-3">
              <svg viewBox="0 0 32 32" className="h-[42.5px] w-[42.5px] shrink-0 rounded-xl" shapeRendering="crispEdges" aria-hidden>
                <rect width="32" height="32" fill={r.art[0]} />
                <rect x="7" y="7" width="18" height="18" fill={r.art[1]} />
              </svg>
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 truncate text-[15.5px] font-bold text-white">
                  {r.name}
                  {r.verified && <Seal />}
                </span>
                <span className="block text-[12.5px] tabular-nums text-ink-500">
                  {r.items.toLocaleString()} items
                </span>
              </span>
            </span>
            <span className="text-right">
              <span className="block text-[15.5px] font-extrabold tabular-nums text-white">{usd(r.floorUsd)}</span>
              <span
                className={cn(
                  "block text-[13px] font-bold tabular-nums",
                  r.change24h > 0 ? "text-green-400" : r.change24h < 0 ? "text-rose-400" : "text-ink-500"
                )}
              >
                {r.change24h > 0 ? "+" : ""}
                {r.change24h.toFixed(1)}%
              </span>
            </span>
          </button>
        ))}
      </div>
      )}
    </div>
  );
}
