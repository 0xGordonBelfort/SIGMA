"use client";

// Diamonds — the Marketplace tab landing (the /diamonds front door), shared
// by the REAL DiamondsView and the :3040 design preview. Sections: Diamonds
// rail (individual diamonds, pure art at rest, hover chrome), Currently
// Minting carousel (MintingCueCard), and the frameless full-bleed
// Collections table. One rows state feeds everything; hearts lift via
// onEngagement so every surface shows the same counts; carousels marquee
// (pause on hover, hidden scrollbars). SAMPLE DATA until the Collections
// backend lands — the section hints say so.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Search, Heart, ChevronLeft, ChevronRight, ChevronsUpDown, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { TIERS } from "@/lib/diamonds/tiers";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { formatCompactAmount } from "@/lib/bagwork/format";
import { demoCollections } from "@/lib/collections/demo";
import { demoDiamonds, type DiamondItemVM } from "@/lib/collections/demoDiamonds";
import type { CollectionVM } from "@/lib/collections/types";
import { MintingCueCard } from "./MintingCueCard";
import { CollectionShareMenu } from "./CollectionShareMenu";
import { TrendingDiamondCard } from "./TrendingDiamondCard";
import { useCollectionHeart } from "./useCollectionHeart";

type SortKey = "price" | "minted" | "hearts";

function priceGlyph(c: CollectionVM) {
  return c.currency === "SOL" ? "◎" : "◆";
}
function fmtPrice(c: CollectionVM) {
  return c.currency === "SOL"
    ? c.mintPrice.toLocaleString("en-US", { maximumFractionDigits: 4 })
    : Math.round(c.mintPrice).toLocaleString("en-US");
}

/* ── auto-scroll marquee: rails advance on their own, pause on hover, and
   wrap seamlessly (content is rendered twice; wrapping at the halfway point
   is invisible). Manual wheel/arrow scrolling keeps working. ── */
function useAutoScroll(ref: React.RefObject<HTMLDivElement | null>, pxPerTick = 0.7) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let paused = false;
    // Fractional accumulator — el.scrollLeft reads back as an integer, so
    // adding sub-pixel steps to it directly truncates to zero forever.
    let pos = el.scrollLeft;
    const over = () => (paused = true);
    const out = () => (paused = false);
    el.addEventListener("mouseenter", over);
    el.addEventListener("mouseleave", out);
    const t = window.setInterval(() => {
      if (paused) return;
      const half = el.scrollWidth / 2;
      if (half <= el.clientWidth) return; // nothing to marquee
      // Resync after manual scrolling (wheel / rail arrows).
      if (Math.abs(el.scrollLeft - pos) > 2) pos = el.scrollLeft;
      pos += pxPerTick;
      if (pos >= half) pos -= half;
      el.scrollLeft = pos;
    }, 16);
    return () => {
      window.clearInterval(t);
      el.removeEventListener("mouseenter", over);
      el.removeEventListener("mouseleave", out);
    };
  }, [ref, pxPerTick]);
}

/* ── section header with rail arrows ── */
function SectionHead({
  title,
  hint,
  onLeft,
  onRight,
}: {
  title: string;
  hint: string;
  onLeft?: () => void;
  onRight?: () => void;
}) {
  return (
    <div className="mb-3 mt-8 flex items-baseline gap-2.5">
      <h2 className="text-[15px] font-extrabold tracking-tight text-white">{title}</h2>
      <span className="text-[11px] text-ink-500">{hint}</span>
      {onLeft && onRight ? (
        <span className="ml-auto flex gap-1.5">
          <button
            type="button"
            onClick={onLeft}
            aria-label={`Scroll ${title} left`}
            className="grid h-7 w-7 place-items-center rounded-lg border border-ink-700 bg-ink-850 text-ink-300 transition hover:bg-ink-800 hover:text-white active:scale-95"
          >
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            onClick={onRight}
            aria-label={`Scroll ${title} right`}
            className="grid h-7 w-7 place-items-center rounded-lg border border-ink-700 bg-ink-850 text-ink-300 transition hover:bg-ink-800 hover:text-white active:scale-95"
          >
            <ChevronRight size={14} />
          </button>
        </span>
      ) : null}
    </div>
  );
}

/* ── table row — hearts + shares like a card (shared hook) ── */
function CollectionRow({
  collection: c,
  rank,
  onEngagement,
}: {
  collection: CollectionVM;
  rank: number;
  onEngagement?: (id: string, hearts: number, diamonds: number) => void;
}) {
  const { hearts, diamonds, rewardPulse, note, onHeart, heartBtnRef, diamondChipRef, creatorRef } =
    useCollectionHeart(c, onEngagement);
  const pct = c.supply > 0 ? Math.min(100, Math.round((c.minted / c.supply) * 100)) : 0;
  const artColor = c.tier ? `rgba(${TIERS[c.tier].rgb},0.3)` : "rgba(167,139,250,0.3)";

  const rawBadges = c.creator.badges ?? [];
  const hasGold = rawBadges.some((b) => b.goldCheck || b.kind === "FOUNDER" || b.kind === "ORG");
  const displayBadges = rawBadges.filter((b) => b.kind !== "DELTA" || hasGold);

  const pill =
    c.status === "LIVE"
      ? { label: "Minting", cls: "bg-green-400/15 text-green-300 ring-1 ring-inset ring-green-400/35" }
      : c.status === "UPCOMING"
        ? { label: "Upcoming", cls: "bg-white/5 text-ink-300 ring-1 ring-inset ring-white/10" }
        : { label: "Sold out", cls: "bg-black/40 text-ink-400 ring-1 ring-inset ring-white/10" };

  return (
    <tr className="border-b border-white/[0.04] transition-colors hover:bg-white/[0.025]">
      <td className="px-2.5 py-3">
        <span className="flex items-center gap-3">
          <span className="w-4 shrink-0 font-mono text-[11px] font-bold text-ink-500">{rank}</span>
          <span
            className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-[10px] border border-ink-700 text-[19px]"
            style={{ background: `radial-gradient(circle at 50% 40%, ${artColor}, rgba(0,0,0,0.7))` }}
          >
            {c.glyph}
          </span>
          <span className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-[13px] font-extrabold text-white">
            <span className="truncate">{c.name}</span>
          </span>
        </span>
      </td>
      <td className="px-2.5 py-3">
        <span className="flex items-center gap-1.5">
          <span ref={creatorRef} className="relative h-[25px] w-[25px] shrink-0 overflow-hidden rounded-md bg-ink-800 ring-1 ring-inset ring-white/10">
            {c.creator.avatarUrl ? (
              <img src={c.creator.avatarUrl} alt={c.creator.username} className="h-full w-full object-cover" />
            ) : (
              <span aria-hidden className="grid h-full w-full place-items-center text-[8px] font-extrabold uppercase text-ink-300">
                {c.creator.username.slice(0, 2)}
              </span>
            )}
          </span>
          <span className="truncate text-[12px] font-semibold text-blue-400">@{c.creator.username}</span>
          <BadgeRow badges={displayBadges} size={12} max={2} />
        </span>
      </td>
      <td className="px-2.5 py-3 text-right">
        <span
          className="whitespace-nowrap font-mono text-[13px] font-extrabold text-green-300"
          style={{ textShadow: "0 0 8px rgba(74,222,128,0.35)" }}
        >
          {priceGlyph(c)} {fmtPrice(c)}
        </span>
      </td>
      <td className="px-2.5 py-3">
        <div className="w-[92px]">
          <div className="h-1 overflow-hidden rounded-full bg-ink-800">
            <div
              className="h-full rounded-full transition-[width] duration-700 ease-out"
              style={{ width: `${pct}%`, background: "linear-gradient(90deg, rgba(34,197,94,0.7), rgba(134,239,172,1))" }}
            />
          </div>
          <span className="mt-1 block font-mono text-[10px] font-semibold tabular-nums text-ink-500">
            {c.minted.toLocaleString()}/{c.supply.toLocaleString()} · {pct}%
          </span>
        </div>
      </td>
      <td className="px-2.5 py-3">
        <span className={cn("whitespace-nowrap rounded-md px-2 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wide", pill.cls)}>
          {pill.label}
        </span>
      </td>
      <td className="px-2.5 py-3 text-right">
        <span
          ref={diamondChipRef}
          title="Diamonds earned from hearts"
          className="relative inline-flex items-center gap-1 font-mono text-[12.5px] font-extrabold tabular-nums text-green-300"
          style={{ textShadow: "0 0 8px rgba(74,222,128,0.4)" }}
        >
          <DiamondGlyph size={13} className="shrink-0" />
          <span key={diamonds} className="sigma-count-pop inline-block">{formatCompactAmount(diamonds)}</span>
          {rewardPulse > 0 ? (
            <span
              key={`p-${rewardPulse}`}
              className="sigma-bond-reward pointer-events-none absolute -top-4 left-0 text-[11px] font-extrabold text-green-300"
            >
              +1
            </span>
          ) : null}
        </span>
      </td>
      <td className="px-2.5 py-3 text-right">
        <button
          ref={heartBtnRef}
          type="button"
          onClick={onHeart}
          title="Heart this collection — once per hour (shared with the card)"
          aria-label={`Heart ${c.name}`}
          className="relative inline-flex items-center gap-1 font-mono text-[12.5px] font-extrabold tabular-nums text-rose-300 transition-transform hover:scale-110 active:scale-90"
        >
          <Heart size={12} fill="currentColor" strokeWidth={0} />
          <span key={hearts} className="sigma-count-pop inline-block">{formatCompactAmount(hearts)}</span>
          {note ? (
            <span className="absolute -top-6 right-0 z-20 whitespace-nowrap rounded-md bg-black/85 px-1.5 py-0.5 text-[10px] font-bold text-rose-200">
              {note}
            </span>
          ) : null}
        </button>
      </td>
      <td className="px-1 py-3 text-right">
        <CollectionShareMenu collection={c} />
      </td>
    </tr>
  );
}

/** The Marketplace landing — the /diamonds front door. Sections: Diamonds
 *  rail (individual diamonds, hover chrome), Currently Minting carousel,
 *  frameless full-bleed Collections table. Rows are SAMPLE DATA until the
 *  Collections backend lands (hearts celebrate locally on demo rows; the
 *  hints say "sample"). Pass `search` to filter from an external input
 *  (the :3040 preview's top bar); otherwise the landing renders its own. */
export function DiamondsMarketplaceLanding({
  search: externalSearch,
  onList,
}: {
  search?: string;
  /** Opens the List-a-collectible modal (DiamondsView wires its own). */
  onList?: () => void;
}) {
  const [rows, setRows] = useState<CollectionVM[]>(() => demoCollections());
  const [dRows, setDRows] = useState<DiamondItemVM[]>(() => demoDiamonds());
  const [ownSearch, setOwnSearch] = useState("");
  const search = externalSearch ?? ownSearch;
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 } | null>(null);
  const trendRail = useRef<HTMLDivElement>(null);
  const mintRail = useRef<HTMLDivElement>(null);
  useAutoScroll(trendRail, 0.6);
  useAutoScroll(mintRail, 0.45);

  // Ambient mints — LIVE collections tick so bars + trending stay alive.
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

  // Hearts lift here so every surface (rail, carousel, table) shows the same
  // counts — the hook reconciles up from these rows.
  const onEngagement = useCallback((id: string, hearts: number, diamonds: number) => {
    setRows((rs) =>
      rs.map((r) => (r.id === id ? { ...r, hearts: Math.max(r.hearts, hearts), diamonds: Math.max(r.diamonds, diamonds) } : r))
    );
  }, []);

  const onDiamondEngagement = useCallback((id: string, hearts: number, diamonds: number) => {
    setDRows((rs) =>
      rs.map((r) => (r.id === id ? { ...r, hearts: Math.max(r.hearts, hearts), diamonds: Math.max(r.diamonds, diamonds) } : r))
    );
  }, []);

  const onMint = useCallback((c: CollectionVM) => {
    setRows((rs) =>
      rs.map((r) => (r.id === c.id && r.status === "LIVE" && r.minted < r.supply ? { ...r, minted: r.minted + 1 } : r))
    );
  }, []);

  const q = search.trim().toLowerCase();
  const filtered = useMemo(
    () => rows.filter((r) => !q || `${r.name} ${r.creator.username}`.toLowerCase().includes(q)),
    [rows, q]
  );

  // Trending Diamonds: individual diamonds, heart-ranked, search-filtered.
  const trending = useMemo(
    () =>
      [...dRows]
        .filter((r) => !q || `${r.name} ${r.creator.username}`.toLowerCase().includes(q))
        .sort((a, b) => b.hearts - a.hearts),
    [dRows, q]
  );
  // Currently Minting: LIVE by soonest clock, then UPCOMING by launch.
  const minting = useMemo(() => {
    const live = filtered.filter((r) => r.status === "LIVE").sort((a, b) => (a.clockIso ?? "").localeCompare(b.clockIso ?? ""));
    const up = filtered.filter((r) => r.status === "UPCOMING").sort((a, b) => (a.clockIso ?? "").localeCompare(b.clockIso ?? ""));
    return [...live, ...up];
  }, [filtered]);
  // Table: sorted per header, defaults to the trending order.
  const table = useMemo(() => {
    const t = [...filtered];
    if (!sort) return t.sort((a, b) => b.hearts - a.hearts);
    const v = (r: CollectionVM) => (sort.key === "price" ? r.mintPrice : sort.key === "minted" ? (r.supply ? r.minted / r.supply : 0) : r.hearts);
    return t.sort((a, b) => (v(b) - v(a)) * sort.dir);
  }, [filtered, sort]);

  const scroll = (ref: React.RefObject<HTMLDivElement | null>, dx: number) => () =>
    ref.current?.scrollBy({ left: dx, behavior: "smooth" });
  const toggleSort = (key: SortKey) =>
    setSort((s) => (s?.key === key ? (s.dir === 1 ? { key, dir: -1 } : null) : { key, dir: 1 }));

  const TH = "px-2.5 py-2 text-left font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink-500";
  const sortGlyph = (key: SortKey) => (sort?.key === key ? (sort.dir === 1 ? "▼" : "▲") : null);

  return (
    <div className="mx-auto w-full max-w-[1600px] pb-10 pt-1">
      {externalSearch === undefined ? (
        /* Centered search + the List action on one line (review layout). */
        <div className="mx-auto flex w-full max-w-[620px] items-center gap-2.5">
          <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border border-ink-700 bg-ink-850 px-3.5">
            <Search size={14} className="shrink-0 text-ink-500" />
            <input
              value={ownSearch}
              onChange={(e) => setOwnSearch(e.target.value)}
              placeholder="Search diamonds, collections, creators…"
              className="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-ink-500 focus:outline-none"
            />
          </label>
          {onList ? (
            <button
              type="button"
              onClick={onList}
              title="List a collectible for sale"
              className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-ink-800 px-4 text-sm font-bold text-white ring-1 ring-inset ring-white/5 transition-all duration-150 ease-out will-change-transform hover:-translate-y-px hover:bg-ink-700 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <Plus size={16} />
              List
            </button>
          ) : null}
        </div>
      ) : null}

      {/* ── trending diamonds rail ── */}
      <SectionHead title="Diamonds" hint="individual diamonds · hover for the creator · sample data" onLeft={scroll(trendRail, -368)} onRight={scroll(trendRail, 368)} />
      <div ref={trendRail} className="flex gap-3.5 overflow-x-auto [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {/* 4 copies: the small cards are narrower than the viewport, so 2
            copies would put the wrap point (scrollWidth/2) on screen. With an
            even copy count the wrap always lands on a copy boundary. */}
        {[...trending, ...trending, ...trending, ...trending, ...trending, ...trending].map((d, i) => (
          <TrendingDiamondCard
            key={`${d.id}-${Math.floor(i / Math.max(trending.length, 1))}`}
            diamond={d}
            onEngagement={onDiamondEngagement}
          />
        ))}
      </div>

      {/* ── currently minting carousel ── */}
      <SectionHead title="Currently Minting" hint="live LED mint windows · sample data" onLeft={scroll(mintRail, -664)} onRight={scroll(mintRail, 664)} />
      <div ref={mintRail} className="flex gap-4 overflow-x-auto [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {[...minting, ...minting, ...minting, ...minting].map((c, i) => (
          <MintingCueCard
            key={`${c.id}-${Math.floor(i / Math.max(minting.length, 1))}`}
            collection={c}
            onMint={onMint}
            onEngagement={onEngagement}
          />
        ))}
        {minting.length === 0 ? <p className="py-10 text-sm text-ink-500">Nothing minting matches the search.</p> : null}
      </div>

      {/* ── Collections — frameless, FULL-BLEED (Magic Eden style) ── */}
      <div className="w-full pb-4">
        <div className="mb-3 mt-8 flex items-baseline gap-2.5">
          <h2 className="text-[17px] font-extrabold tracking-tight text-white">Collections</h2>
          <span className="text-[11px] text-ink-500">sortable · every row hearts + shares like a card · sample data</span>
        </div>
        <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] border-collapse">
          <thead>
            <tr className="border-b border-ink-700">
              <th className={TH}># Collection</th>
              <th className={TH}>Creator</th>
              <th className={cn(TH, "cursor-pointer select-none text-right hover:text-white")} onClick={() => toggleSort("price")}>
                Mint {sortGlyph("price") ?? <ChevronsUpDown size={9} className="inline-block opacity-50" />}
              </th>
              <th className={cn(TH, "cursor-pointer select-none hover:text-white")} onClick={() => toggleSort("minted")}>
                Minted {sortGlyph("minted") ?? <ChevronsUpDown size={9} className="inline-block opacity-50" />}
              </th>
              <th className={TH}>Status</th>
              <th className={cn(TH, "text-right")}>◆</th>
              <th className={cn(TH, "cursor-pointer select-none text-right hover:text-white")} onClick={() => toggleSort("hearts")}>
                ♥ {sortGlyph("hearts") ?? <ChevronsUpDown size={9} className="inline-block opacity-50" />}
              </th>
              <th className={TH} aria-label="menu"></th>
            </tr>
          </thead>
          <tbody>
            {table.map((c, i) => (
              <CollectionRow key={c.id} collection={c} rank={i + 1} onEngagement={onEngagement} />
            ))}
          </tbody>
        </table>
        {table.length === 0 ? <p className="py-10 text-center text-sm text-ink-500">Nothing matches — clear the search.</p> : null}
        </div>
      </div>
      </div>
  );
}
