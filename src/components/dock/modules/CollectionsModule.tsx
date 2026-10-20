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
// ─────────────────────────────────────────────────────────────────────────────
// WIRED (2026-10-08). THIS IS NO LONGER A DESIGN MOUNT.
// ─────────────────────────────────────────────────────────────────────────────
// The rows come from GET /api/marketplace/collections via useCollections() —
// real Collection rows, real supply, real verified seal, real art. The header
// comment used to say "the rows are a fixture ... swap ROWS for the fetch and
// nothing else here changes". That has happened, and FIXTURE_ROWS is now only
// the genuinely-empty fallback described below.
//
// WHAT IS REAL AND WHAT IS NOT, per column:
//   REAL   name, verified, item count, chain, art/avatar, slug (the route key).
//   DERIVED  category — there is no Collection.category column; the server
//          classifies by heuristic and stamps GAP_CATEGORY. The pills still
//          filter deterministically, which is why they are live rather than
//          disabled.
//   MOCK   floor. Every listing/price/floor figure in this product is
//          synthesized, because there is no Listing model (GAP_FLOOR /
//          GAP_LISTINGS). money() prints it; a null prints an em dash.
//   NO SOURCE AT ALL  the 24h change. It needs two floors an hour apart,
//          which needs a floor history, which needs listings. The column keeps
//          its slot and prints the em dash — a fabricated "+5.2%" next to a
//          clickable row is the exact failure money.ts exists to prevent.
//
// THREE STATES, NEVER CONFLATED (the house fixture rule):
//   failed with no data  → an INLINE error with a Retry that reloads. NEVER a
//                          fixture: "a DB failure must not fall through to
//                          sample rows", and it matters more here because
//                          these rows carry prices.
//   loading with no data → skeleton rows built from THIS row's own geometry.
//   genuinely empty      → with NO filter applied, the table really is empty,
//                          so FIXTURE_ROWS stand in and the list says so out
//                          loud. With a filter applied, zero rows is a TRUE
//                          answer about the filter and gets an explanatory
//                          empty state instead (see the chain note below).
//
// ⚠️ "Is this sample data" is DERIVED, not tracked: `rows === FIXTURE_ROWS`,
// a reference comparison against the array that was actually rendered. A
// separate boolean is how a label drifts out of step with the screen.
//
// ⚠️ WHY A CHAIN FILTER CAN CORRECTLY RETURN NOTHING. Collection.chain is NULL
// until a collection deploys, which is true of every DB-only collection — i.e.
// all of them today. So "All chains" lists everything and picking one lists
// nothing. That is a correct filter over honest data, and the empty state says
// so, because a founder reading a blank panel will otherwise read a working
// filter as a broken one.
//
// ⚠️ USD ONLY, AND DELIBERATELY NO useMarketMoney() HERE. money()'s live rate
// is module-level state owned by ONE mount per surface, and the collection
// page the dock sits beside owns it with that collection's chain. A second
// mount here — over a list that is cross-chain by definition, so has no single
// native coin — would fight it. The dock quotes USD, which needs no rate.

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, FlaskConical, Globe, RotateCw } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  useBlockers,
  useCollections,
  type CollectionCardish,
} from "@/lib/marketplace/client";
import { money, count as fmtCount, WITHHELD } from "@/lib/marketplace/money";
import { useDemoMode } from "@/components/beta/DemoModeContext";

/** The pill row (founder 2026-10-08). Two deliberate absences: Photography,
 *  dropped for now, and DIAMONDS — those have their own tab and their own
 *  page, so a pill for them here would be a second door to a room that
 *  already has one. The plural S stays lowercase on PFPs; TCG is the bare
 *  acronym, no S.
 *
 *  These strings are the SERVER's category vocabulary verbatim
 *  (MarketCategory in lib/marketplace/types.ts), because they travel as the
 *  `category` query parameter. Renaming a pill here renames the filter. */
const CATEGORIES = ["All", "PFPs", "404", "TCG", "Art", "Gaming"] as const;
type Category = (typeof CATEGORIES)[number];

/** Multi-aggregated, which is what the globe on the dropdown says: the dock
 *  lists collections from every chain at once, and this narrows to one.
 *
 *  ⚠️ THE IDS ARE THE WIRE SPELLING, not lowercase slugs. `chain` goes to the
 *  route as-is and is mapped by displayToChain() onto the Prisma MintChain
 *  enum, so "Solana" / "Ethereum" / "Robinhood" are the only three values that
 *  resolve to a column. A lowercase id would filter on nothing. */
const CHAINS = [
  { id: "all", label: "All chains" },
  { id: "Solana", label: "Solana" },
  { id: "Ethereum", label: "Ethereum" },
  { id: "Robinhood", label: "Robinhood" },
] as const;
type ChainId = (typeof CHAINS)[number]["id"];

/** One page of the panel's list. 24 fills the dock's scroll region a few times
 *  over; "Show more" widens the window rather than accumulating pages, so the
 *  readout and the rows can never describe different sets. */
const PAGE = 24;
const MAX_TAKE = 96;

/* ── THE EMPTY-TABLE FALLBACK ────────────────────────────────────────
   Typed as CollectionCardish — the SAME shape the route serves — so one
   renderer draws both and a field that exists only in the fixture cannot
   silently become a design the backend never has to satisfy.

   Every market figure here is null except the floor, and that is the point:
   the fixture may stand in for the SHAPE of the list, never for numbers
   nobody can produce. The floors are kept because a floor column with twelve
   em dashes is not a reviewable design; the banner above the rows says they
   are samples, and no row is clickable while they are showing. */
const FIXTURE_ROWS: CollectionCardish[] = [
  { id: "netizens", slug: "netizens", name: "Netizens", symbol: null, verified: true, avatarUrl: null, bannerUrl: null, glyph: "◇", tier: "blue", items: 2494, minted: 2494, chain: "Solana", category: "PFPs", floorUsd: 35.1, change24hPct: null, vol24hUsd: null, art: { ground: "#0B1526", wash: ["#12294A", "#1C4472"], disc: "#3A63A8" } },
  { id: "paper", slug: "paper-hands", name: "Paper Hands", symbol: null, verified: true, avatarUrl: null, bannerUrl: null, glyph: "◈", tier: null, items: 888, minted: 888, chain: "Ethereum", category: "PFPs", floorUsd: 92.63, change24hPct: null, vol24hUsd: null, art: { ground: "#140B16", wash: ["#2A1130", "#441C4E"], disc: "#9A3AA8" } },
  { id: "candle", slug: "green-candle-club", name: "Green Candle Club", symbol: null, verified: false, avatarUrl: null, bannerUrl: null, glyph: "◆", tier: "green", items: 5000, minted: 4120, chain: "Solana", category: "Art", floorUsd: 1.49, change24hPct: null, vol24hUsd: null, art: { ground: "#0B1612", wash: ["#122A22", "#1C4435"], disc: "#3AA87E" } },
  { id: "golden", slug: "golden-hour", name: "Golden Hour", symbol: null, verified: true, avatarUrl: null, bannerUrl: null, glyph: "◉", tier: "gold", items: 1200, minted: 1200, chain: "Solana", category: "404", floorUsd: 32.31, change24hPct: null, vol24hUsd: null, art: { ground: "#10100B", wash: ["#2A2411", "#4A3D1C"], disc: "#A8873A" } },
  { id: "trench", slug: "trenchers", name: "Trenchers", symbol: null, verified: true, avatarUrl: null, bannerUrl: null, glyph: "◈", tier: null, items: 3333, minted: 2890, chain: "Robinhood", category: "Gaming", floorUsd: 5.2, change24hPct: null, vol24hUsd: null, art: { ground: "#0B0F16", wash: ["#111A30", "#1C284E"], disc: "#3A4FA8" } },
  { id: "bigred", slug: "big-red-originals", name: "Big Red Originals", symbol: null, verified: false, avatarUrl: null, bannerUrl: null, glyph: "◆", tier: null, items: 444, minted: 444, chain: "Ethereum", category: "Gaming", floorUsd: 110.96, change24hPct: null, vol24hUsd: null, art: { ground: "#160B0B", wash: ["#301112", "#4E1C1E"], disc: "#A83A3F" } },
  { id: "cue", slug: "cue-cards", name: "Cue Cards", symbol: null, verified: true, avatarUrl: null, bannerUrl: null, glyph: "◇", tier: "blue", items: 10000, minted: 7400, chain: "Solana", category: "TCG", floorUsd: 0.61, change24hPct: null, vol24hUsd: null, art: { ground: "#0B1612", wash: ["#122A22", "#1C4435"], disc: "#3AA87E" } },
  { id: "scans", slug: "vault-scans", name: "Vault Scans", symbol: null, verified: false, avatarUrl: null, bannerUrl: null, glyph: "◈", tier: null, items: 2100, minted: 980, chain: "Solana", category: "404", floorUsd: 27.61, change24hPct: null, vol24hUsd: null, art: { ground: "#0B1526", wash: ["#12294A", "#1C4472"], disc: "#3A63A8" } },
  { id: "tickets", slug: "golden-tickets", name: "Golden Tickets", symbol: null, verified: true, avatarUrl: null, bannerUrl: null, glyph: "◉", tier: "gold", items: 777, minted: 777, chain: "Ethereum", category: "TCG", floorUsd: 441.2, change24hPct: null, vol24hUsd: null, art: { ground: "#140B16", wash: ["#2A1130", "#441C4E"], disc: "#9A3AA8" } },
  { id: "delta", slug: "delta-seats", name: "Delta Seats", symbol: null, verified: false, avatarUrl: null, bannerUrl: null, glyph: "◆", tier: null, items: 1024, minted: 512, chain: "Robinhood", category: "TCG", floorUsd: 9.99, change24hPct: null, vol24hUsd: null, art: { ground: "#0B1612", wash: ["#122A22", "#1C4435"], disc: "#3AA87E" } },
  { id: "halving", slug: "halving-club", name: "Halving Club", symbol: null, verified: true, avatarUrl: null, bannerUrl: null, glyph: "◈", tier: null, items: 2100, minted: 2100, chain: "Solana", category: "404", floorUsd: 84.9, change24hPct: null, vol24hUsd: null, art: { ground: "#10100B", wash: ["#2A2411", "#4A3D1C"], disc: "#A8873A" } },
  { id: "tape", slug: "ticker-tape", name: "Ticker Tape", symbol: null, verified: false, avatarUrl: null, bannerUrl: null, glyph: "◇", tier: null, items: 640, minted: 300, chain: "Robinhood", category: "Art", floorUsd: 18.6, change24hPct: null, vol24hUsd: null, art: { ground: "#0B0F16", wash: ["#111A30", "#1C284E"], disc: "#3A4FA8" } },
];

const COLS = "grid grid-cols-[minmax(0,1fr)_125px] items-center gap-x-3";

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

/** The art tile. The composited avatar when the collection has one, the
 *  deterministic palette from lib/marketplace/art.ts when it does not — same
 *  two-rect geometry the design was reviewed at, now reading its colours from
 *  the payload instead of a literal pair. */
function ArtTile({ row }: { row: CollectionCardish }) {
  if (row.avatarUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={row.avatarUrl}
        alt=""
        aria-hidden
        className="h-[42.5px] w-[42.5px] shrink-0 rounded-xl object-cover"
      />
    );
  }
  return (
    <svg viewBox="0 0 32 32" className="h-[42.5px] w-[42.5px] shrink-0 rounded-xl" shapeRendering="crispEdges" aria-hidden>
      <rect width="32" height="32" fill={row.art.ground} />
      <rect x="7" y="7" width="18" height="18" fill={row.art.disc} />
    </svg>
  );
}

/** The row's own geometry, drained of content. A spinner on a surface that
 *  already has a shape throws away the one thing the user can read while the
 *  fetch is in flight — how many rows are coming and where they will sit. */
function RowSkeleton() {
  return (
    <div className={cn(COLS, "w-full px-4 py-[10px]")} aria-hidden>
      <span className="flex min-w-0 items-center gap-3">
        <span className="h-[42.5px] w-[42.5px] shrink-0 animate-pulse rounded-xl bg-ink-700" />
        <span className="min-w-0">
          <span className="mb-[5px] block h-[13px] w-[128px] animate-pulse rounded-sm bg-ink-700" />
          <span className="block h-[11px] w-[64px] animate-pulse rounded-sm bg-ink-700" />
        </span>
      </span>
      <span className="flex flex-col items-end">
        <span className="mb-[5px] block h-[13px] w-[70px] animate-pulse rounded-sm bg-ink-700" />
        <span className="block h-[11px] w-[40px] animate-pulse rounded-sm bg-ink-700" />
      </span>
    </div>
  );
}

export function CollectionsModule() {
  const router = useRouter();
  const demo = useDemoMode();
  const [category, setCategory] = useState<Category>("All");
  const [chain, setChain] = useState<ChainId>("all");
  const [take, setTake] = useState(PAGE);

  const filtered = category !== "All" || chain !== "all";

  // THE DOCK ONLY. This narrows the panel's own list and nothing else — the
  // hero, the artists rail and 404 Collections in the main column are not
  // wired to it and must not be (founder 2026-10-08).
  //
  // The narrowing is now SERVER-SIDE: both controls travel as query
  // parameters, so the list, its total and its `nextSkip` describe one query.
  // A client useMemo over a loaded page would have described the page while
  // the readout counted the table — the split useItems' header warns about.
  const res = useCollections({
    category: category === "All" ? undefined : category,
    chain: chain === "all" ? undefined : chain,
    take,
  });

  // A narrower filter must not inherit a widened window — otherwise picking
  // "Art" after three "Show more" clicks silently asks for 96 rows.
  useEffect(() => {
    setTake(PAGE);
  }, [category, chain]);

  /* ── WHY THE BLOCKER REGISTRY IS READ HERE ────────────────────────────
     The collections LIST payload carries no `gaps` array (it serves cards,
     not a Provenanced block), so the reasons the floor is synthesized and the
     24h change is absent are not in it. GET /api/marketplace/blockers is the
     one place every stamp is enumerated, and these tooltips quote it rather
     than restating it at the call site — a hand-written reason here is a
     second copy that drifts the moment the capability lands.

     It degrades to a plain em dash with no tooltip if the registry is
     unreachable. That is the correct failure: no explanation beats an
     invented one. */
  const blockers = useBlockers();
  const gapText = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of blockers.data?.blockers ?? []) m.set(g.field, g.reason);
    return m;
  }, [blockers.data]);

  const payload = res.data;
  const live = payload?.collections ?? null;

  /* THE FIXTURE RULE, in one expression.
       - a failure never reaches here (it is rendered as an error below);
       - an UNFILTERED empty table is genuinely empty, so the fixture stands in
         — with the viewer's demo switch on only; off, it is the empty state;
       - a FILTERED empty result is a true answer about the filter and keeps
         its own empty state — sample rows there would answer a question the
         user did not ask. */
  const rows: CollectionCardish[] | null =
    live && live.length > 0
      ? live
      : live && live.length === 0 && !filtered && demo
        ? FIXTURE_ROWS
        : live;

  // Derived from the array that was actually rendered — never a flag. If this
  // is true, the banner is up and no row navigates.
  const isSample = rows === FIXTURE_ROWS;
  const hardFail = res.failed && !rows;
  const showSkeleton = !rows && !res.failed;
  const total = isSample ? FIXTURE_ROWS.length : (payload?.total ?? 0);
  const canShowMore =
    !isSample && payload?.nextSkip != null && take < MAX_TAKE;

  const chainLabel = CHAINS.find((c) => c.id === chain)?.label ?? "All chains";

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
        {/* The category heuristic is a real limitation, so the control says so
            on hover — in the blocker registry's own words, not ours. */}
        <div
          role="tablist"
          aria-label="Filter collections by category"
          title={gapText.get("category") ?? undefined}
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

      {/* A FAILED REFETCH KEEPS THE SCREEN (client.ts's rule) — so when rows
          are up and the last attempt failed, this is a note with a retry
          rather than a replacement for the list. */}
      {res.failed && rows && (
        <div className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-lg border border-ink-700/70 bg-ink-900 px-2.5 py-1.5">
          <span className="min-w-0 truncate text-[11px] text-ink-400">
            Showing the last good list — refresh failed{res.error ? ` (${res.error})` : ""}.
          </span>
          <button
            type="button"
            onClick={res.reload}
            className="inline-flex shrink-0 items-center gap-1 text-[11px] font-bold text-ink-200 transition hover:text-white focus:outline-none focus-visible:underline"
          >
            <RotateCw size={11} />
            Retry
          </button>
        </div>
      )}

      {/* Shown ABOVE fixture rows, never instead of a failure. The condition
          is `isSample`, which is the identity of the rendered array. */}
      {isSample && (
        <div className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-lg border border-amber-400/30 bg-amber-400/[0.07] px-2.5 py-1.5">
          <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold text-amber-300">
            <FlaskConical size={11} className="shrink-0" />
            Sample rows — no collections in the catalog yet
          </span>
          <button
            type="button"
            onClick={res.reload}
            className="inline-flex shrink-0 items-center gap-1 text-[11px] font-bold text-amber-200 transition hover:text-white focus:outline-none focus-visible:underline"
          >
            <RotateCw size={11} />
            Retry
          </button>
        </div>
      )}

      <div className={cn(COLS, "px-4 pb-1 text-[12px] font-semibold uppercase tracking-wide text-ink-500")}>
        <span>
          Collection
          {rows && rows.length > 0 && (
            <span className="ml-1.5 font-bold normal-case tracking-normal text-ink-600 tabular-nums">
              {rows.length === total ? fmtCount(total) : `${rows.length} / ${fmtCount(total)}`}
            </span>
          )}
        </span>
        {/* The floor is synthesized platform-wide (no Listing model). The
            header carries the registry's reason so the asterisk is not a
            decoration. */}
        <span className="text-right" title={gapText.get("floorUsd") ?? undefined}>
          Floor
          {gapText.has("floorUsd") && <span className="ml-0.5 text-ink-600">*</span>}
        </span>
      </div>

      {hardFail ? (
        /* NEVER a fixture. A DB failure that fell through to sample rows
           would put fabricated prices on a surface whose rows are the way
           into a buy flow. */
        <div
          role="alert"
          className="mx-4 my-3 flex items-center justify-between gap-2 rounded-lg border border-rose-400/30 bg-rose-400/[0.07] px-2.5 py-2"
        >
          <span className="min-w-0 text-[11.5px] font-semibold text-rose-200">
            Collections unavailable{res.error ? ` — ${res.error}` : ""}
          </span>
          <button
            type="button"
            onClick={res.reload}
            className="inline-flex shrink-0 items-center gap-1 text-[11px] font-bold text-rose-100 transition hover:text-white focus:outline-none focus-visible:underline"
          >
            <RotateCw size={11} />
            Retry
          </button>
        </div>
      ) : showSkeleton ? (
        <div className="pb-2" aria-busy="true">
          {Array.from({ length: 6 }, (_, i) => (
            <RowSkeleton key={i} />
          ))}
        </div>
      ) : rows && rows.length === 0 && !filtered ? (
        /* The catalog itself is empty (no filter applied, demo switch off). */
        <div className="px-4 py-8 text-center">
          <p className="text-[12.5px] font-semibold text-ink-300">
            No collections yet.
          </p>
        </div>
      ) : rows && rows.length === 0 ? (
        /* A TRUE ANSWER, SAID OUT LOUD. The chain case is the one that reads
           as a bug and is not: Collection.chain is null until a collection
           deploys, so narrowing to one chain correctly matches nothing today.
           Both branches end in a control that puts the list back. */
        <div className="px-4 py-8 text-center">
          <p className="text-[12.5px] font-semibold text-ink-300">
            No {category === "All" ? "collections" : category} on{" "}
            {chainLabel.toLowerCase()}.
          </p>
          {chain !== "all" && (
            <p className="mx-auto mt-1.5 max-w-[320px] text-[11px] leading-snug text-ink-500">
              A collection only gets a chain when it deploys, and nothing in the
              catalog has deployed yet — so every chain filter is empty while
              “All chains” lists everything.
            </p>
          )}
          <button
            type="button"
            onClick={() => {
              setCategory("All");
              setChain("all");
            }}
            className="mt-3 inline-flex h-7 items-center rounded-lg border border-ink-700 px-3 text-[11.5px] font-bold text-ink-200 transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            Clear filters
          </button>
        </div>
      ) : (
        <div className="pb-2">
          {(rows ?? []).map((r) => {
            // A row is the WAY IN to the collection page (founder 2026-10-08),
            // and it CARRIES THE COLLECTION. The slug, not the id: it is the
            // readable key and resolveCollectionKey() accepts either.
            //
            // Dev mount, so it lands on the /preview replica of that layer.
            const href = `/preview?view=collection&collection=${encodeURIComponent(r.slug)}`;
            const body = (
              <>
                <span className="flex min-w-0 items-center gap-3">
                  <ArtTile row={r} />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5 truncate text-[15.5px] font-bold text-white">
                      {r.name}
                      {r.verified && <Seal />}
                    </span>
                    <span className="block text-[12.5px] tabular-nums text-ink-500">
                      {fmtCount(r.items)} items
                    </span>
                  </span>
                </span>
                <span className="text-right">
                  <span className="block text-[15.5px] font-extrabold tabular-nums text-white">
                    {money(r.floorUsd, "USD")}
                  </span>
                  {/* NO 24h CHANGE EXISTS. It needs a floor history, which
                      needs listings. The slot holds and prints the em dash;
                      the tooltip is the registry's reason, when it loaded. */}
                  <span
                    className="block text-[13px] font-bold tabular-nums text-ink-500"
                    title={
                      r.change24hPct == null
                        ? gapText.get("secondarySales") ?? gapText.get("floorUsd") ?? undefined
                        : undefined
                    }
                  >
                    {r.change24hPct == null
                      ? WITHHELD
                      : `${r.change24hPct > 0 ? "+" : ""}${r.change24hPct.toFixed(1)}%`}
                  </span>
                </span>
              </>
            );

            // A SAMPLE ROW REFUSES OUT LOUD INSTEAD OF NAVIGATING. There is no
            // collection behind it, so a click would open the page's fallback
            // under this row's name — which is worse than a click that
            // doesn't happen and says why.
            return isSample ? (
              <div
                key={r.id}
                aria-disabled="true"
                title="Sample row — there is no collection behind it to open."
                className={cn(COLS, "w-full cursor-not-allowed px-4 py-[10px] text-left opacity-60")}
              >
                {body}
              </div>
            ) : (
              <button
                key={r.id}
                type="button"
                onClick={() => router.push(href)}
                aria-label={`Open ${r.name}`}
                className={cn(COLS, "w-full px-4 py-[10px] text-left transition-colors hover:bg-white/[0.04]")}
              >
                {body}
              </button>
            );
          })}

          {canShowMore && (
            <div className="px-4 pt-2">
              <button
                type="button"
                onClick={() => setTake((t) => Math.min(t + PAGE, MAX_TAKE))}
                disabled={res.loading}
                className="h-7 w-full rounded-lg border border-ink-700 text-[11.5px] font-bold text-ink-200 transition-colors hover:bg-white/[0.06] hover:text-white disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                {res.loading ? "Loading…" : "Show more"}
              </button>
            </div>
          )}
          {/* The window has a ceiling, so the control that stops working says
              so rather than disappearing without explanation. */}
          {!isSample && payload?.nextSkip != null && take >= MAX_TAKE && (
            <p className="px-4 pt-2 text-center text-[11px] text-ink-500">
              Showing the first {fmtCount(MAX_TAKE)} — the full catalog lives on
              the marketplace board.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
