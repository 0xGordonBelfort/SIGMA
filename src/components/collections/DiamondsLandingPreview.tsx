"use client";

// Diamonds landing (:3040 preview) — the redesigned /diamonds front page.
// Four zones, per the approved mockup:
//   1. header — wordmark, SEARCH LEFT (live-filters every section), the tab
//      bar (mock, Collections active), ◆ balance;
//   2. Trending — square cue-card rail ranked by hearts (velocity stand-in),
//      hover reveals the metrics sheet (◆ / tappable ♥ / price / kebab);
//   3. Currently Minting — the approved CollectionCard, large, LIVE first;
//   4. All Collections — sortable table; every row hearts + shares like a
//      card (shared useCollectionHeart → same cooldown as the cards).
// One rows state feeds all four; hearts lift via onEngagement so every
// surface shows the same counts. Ambient mint ticker keeps bars moving.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Search, Plus, Heart, ChevronLeft, ChevronRight, ChevronsUpDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { TIERS } from "@/lib/diamonds/tiers";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { DiamondRewardsProvider } from "@/components/rewards/DiamondRewards";
import { formatCompactAmount } from "@/lib/bagwork/format";
import { demoCollections } from "@/lib/collections/demo";
import type { CollectionVM } from "@/lib/collections/types";
import { CollectionCard } from "./CollectionCard";
import { CollectionShareMenu } from "./CollectionShareMenu";
import { TrendingCueCard } from "./TrendingCueCard";
import { PreviewPtsCounter } from "./PreviewPtsCounter";
import { useCollectionHeart } from "./useCollectionHeart";

const MOCK_TABS = ["Collections", "Marketplace", "Auctions", "The Vault"];

type SortKey = "price" | "minted" | "hearts";

function priceGlyph(c: CollectionVM) {
  return c.currency === "SOL" ? "◎" : "◆";
}
function fmtPrice(c: CollectionVM) {
  return c.currency === "SOL"
    ? c.mintPrice.toLocaleString("en-US", { maximumFractionDigits: 4 })
    : Math.round(c.mintPrice).toLocaleString("en-US");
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
          <span ref={creatorRef} className="relative h-[22px] w-[22px] shrink-0 overflow-hidden rounded-md bg-ink-800 ring-1 ring-inset ring-white/10">
            {c.creator.avatarUrl ? (
              <img src={c.creator.avatarUrl} alt={c.creator.username} className="h-full w-full object-cover" />
            ) : (
              <span aria-hidden className="grid h-full w-full place-items-center text-[8px] font-extrabold uppercase text-ink-300">
                {c.creator.username.slice(0, 2)}
              </span>
            )}
          </span>
          <span className="truncate text-[12px] font-semibold text-ink-400">@{c.creator.username}</span>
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

/* ── the landing ── */
function Landing() {
  const [rows, setRows] = useState<CollectionVM[]>(() => demoCollections());
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 } | null>(null);
  const trendRail = useRef<HTMLDivElement>(null);
  const mintRail = useRef<HTMLDivElement>(null);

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

  // Trending: heart-ranked (velocity stand-in on demo data).
  const trending = useMemo(() => [...filtered].sort((a, b) => b.hearts - a.hearts).slice(0, 8), [filtered]);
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
    <div className="mx-auto w-full max-w-[1220px] px-5 pb-24 pt-7">
      {/* ── header: search left, tabs + balance right ── */}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="flex items-center gap-2 whitespace-nowrap text-[16px] font-extrabold text-white">
          <span className="text-green-300" style={{ textShadow: "0 0 12px rgba(74,222,128,0.45)" }}>◆</span>
          Diamond Market
          <span className="rounded-md bg-ink-800 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-widest text-ink-400 ring-1 ring-inset ring-white/5">
            :3040 preview
          </span>
        </h1>
        <label className="flex h-10 min-w-[220px] max-w-[380px] flex-1 items-center gap-2 rounded-xl border border-ink-700 bg-ink-850 px-3.5">
          <Search size={14} className="shrink-0 text-ink-500" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search collections, creators…"
            className="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-ink-500 focus:outline-none"
          />
        </label>
        <div role="tablist" className="ml-auto inline-flex items-center gap-1 rounded-2xl border border-ink-700 bg-ink-850 p-1">
          {MOCK_TABS.map((label, i) => (
            <button
              key={label}
              role="tab"
              aria-selected={i === 0}
              type="button"
              title={i === 0 ? undefined : "Preview — only the landing is live here"}
              className={cn(
                "h-8 rounded-xl px-3.5 text-[13px] font-bold",
                i === 0 ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]" : "cursor-not-allowed text-ink-600 opacity-60"
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="whitespace-nowrap rounded-xl border border-green-400/25 bg-green-500/[0.08] px-3 py-2 font-mono text-[13px] font-bold text-green-300">
          ◆ 12,480
        </span>
      </div>

      {/* ── trending rail ── */}
      <SectionHead title="Trending" hint="heart-velocity ranked · hover a card for metrics + menu" onLeft={scroll(trendRail, -368)} onRight={scroll(trendRail, 368)} />
      <div ref={trendRail} className="flex gap-3.5 overflow-x-auto pb-2 [scrollbar-width:thin]">
        {trending.map((c, i) => (
          <TrendingCueCard key={c.id} collection={c} rank={i + 1} onEngagement={onEngagement} />
        ))}
      </div>

      {/* ── currently minting carousel ── */}
      <SectionHead title="Currently Minting" hint="live LED mint windows · upcoming launches trail" onLeft={scroll(mintRail, -664)} onRight={scroll(mintRail, 664)} />
      <div ref={mintRail} className="flex gap-4 overflow-x-auto pb-2 [scrollbar-width:thin]">
        {minting.map((c) => (
          <div key={c.id} className="w-[316px] shrink-0">
            <CollectionCard collection={c} onMint={onMint} onEngagement={onEngagement} />
          </div>
        ))}
        {minting.length === 0 ? <p className="py-10 text-sm text-ink-500">Nothing minting matches the search.</p> : null}
      </div>

      {/* ── all collections table ── */}
      <SectionHead title="All Collections" hint="sortable · every row hearts + shares like a card" />
      <div className="overflow-x-auto rounded-2xl border border-ink-700 bg-ink-900/40">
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

      <p className="mt-8 text-center text-[11px] leading-relaxed text-ink-600">
        Demo rows · one shared engagement hook across rail, carousel, and table (hearts sync everywhere, cooldown shared) ·
        LIVE collections mint ambiently · Vault, Auctions, and Marketplace tabs are untouched by this redesign
      </p>
    </div>
  );
}

export function DiamondsLandingPreview() {
  return (
    <DiamondRewardsProvider>
      <div className="min-h-screen bg-ink-950 text-white">
        <Landing />
        <PreviewPtsCounter />
      </div>
    </DiamondRewardsProvider>
  );
}
