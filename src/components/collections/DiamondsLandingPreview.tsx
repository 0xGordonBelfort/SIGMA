"use client";

// Diamonds landing (:3040 preview) — design-review sandbox for the /diamonds
// Marketplace landing. Renders the REAL AppShell (frozen LeftSidebar, mock
// viewer) + the platform-standard top bar + the four-tab marketplace
// switcher. The Marketplace tab renders the SHARED DiamondsMarketplaceLanding
// (the same component the real DiamondsView mounts); Diamonds renders the
// original bundle grid over the demo market; Auctions/Vault note that the
// real tabs live on /diamonds untouched.

import { useMemo, useState } from "react";
import { Search, ChevronLeft, ClipboardList, Mic, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { TIERS } from "@/lib/diamonds/tiers";
import { AppShell } from "@/components/nav/AppShell";
import { demoDiamondMarket } from "@/lib/diamonds/demo";
import { DiamondBundleCard } from "@/components/diamonds/DiamondBundleCard";
import { DiamondBrowseToolbar, type TierFilter, type DiamondSort } from "@/components/diamonds/DiamondBrowseToolbar";
import { DiamondsMarketplaceLanding } from "./DiamondsMarketplaceLanding";

/* ── the platform-standard top bar — pixel-matched to TradeViewV2's TopBar
   (back · search w/ ⌘K chips · watchlist clipboard · Live Spaces cluster).
   Same classes/palette as the source; the search input is live here and
   filters every landing section. Live Spaces + watchlist are static preview
   stand-ins (the real cluster mounts LiveSpacesDrawer). ── */
function SigmaTopBar({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex h-[60px] items-center gap-3 bg-[#0e100e] px-4">
      <button
        type="button"
        aria-label="Back"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#232723] bg-[#161916] text-[#8b938b] transition hover:border-white/20 hover:text-white"
      >
        <ChevronLeft size={18} />
      </button>

      {/* Search — live filter for the whole landing */}
      <label className="flex h-10 w-full max-w-[430px] items-center gap-2.5 rounded-lg border border-[#232723] bg-[#161916] px-3">
        <Search size={15} className="shrink-0 text-[#8b938b]" />
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Search for coins and users..."
          className="min-w-0 flex-1 truncate bg-transparent text-[13.5px] text-white placeholder:text-[#8b938b] focus:outline-none"
        />
        <span className="flex shrink-0 items-center gap-1">
          <kbd className="rounded border border-[#2a2e2a] px-1 text-[11px] text-[#8b938b]">⌘</kbd>
          <kbd className="rounded border border-[#2a2e2a] px-1.5 text-[11px] text-[#8b938b]">K</kbd>
        </span>
      </label>

      {/* Watchlist */}
      <button
        type="button"
        aria-label="Watchlist"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#232723] bg-[#161916] text-[#8b938b] transition hover:text-white"
      >
        <ClipboardList size={16} />
      </button>

      {/* Live Spaces cluster — right-aligned */}
      <div className="ml-auto flex h-10 shrink-0 items-stretch gap-2">
        <div className="relative">
          <button
            type="button"
            aria-label="Live Spaces — 69 listening"
            className="relative inline-flex h-full items-center gap-2.5 whitespace-nowrap rounded-lg border border-[#232723] bg-[#161916] px-4 text-[14px] font-bold text-white transition hover:border-white/20 active:scale-[0.98]"
          >
            <Mic size={18} className="shrink-0 text-white" />
            <span className="whitespace-nowrap">Live Spaces</span>
          </button>
          <span className="pointer-events-none absolute -right-1.5 -top-1.5 inline-flex h-[22px] min-w-[22px] items-center justify-center">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-400 opacity-60" aria-hidden />
            <span className="relative inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-green-400 px-1.5 text-[11px] font-extrabold tabular-nums text-black ring-2 ring-ink-900">
              69
            </span>
          </span>
        </div>
        <button
          type="button"
          aria-label="Start a Live Space"
          className="inline-flex aspect-square h-full shrink-0 items-center justify-center rounded-lg border border-[#232723] bg-[#161916] text-white transition hover:border-white/20 active:scale-[0.98]"
        >
          <Plus size={20} />
        </button>
      </div>
    </div>
  );
}

/* ── Diamonds tab — the original marketplace grid (REAL DiamondBrowseToolbar
   + DiamondBundleCard over the demo market), same filter/sort pipeline as
   DiamondsView's market tab. ── */
function DiamondsGridTab() {
  const data = useMemo(() => demoDiamondMarket(), []);
  const [tier, setTier] = useState<TierFilter>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<DiamondSort>("rarity");
  const visible = useMemo(() => {
    let rows = data.bundles.filter((b) => tier === "all" || b.tier === tier);
    const q = query.trim().toLowerCase();
    if (q) rows = rows.filter((b) => b.seller.username.toLowerCase().includes(q));
    rows = [...rows];
    if (sort === "price-asc") rows.sort((a, b) => a.priceSol - b.priceSol);
    else if (sort === "price-desc") rows.sort((a, b) => b.priceSol - a.priceSol);
    else if (sort === "rarity") rows.sort((a, b) => TIERS[a.tier].order - TIERS[b.tier].order || a.serial - b.serial);
    return rows;
  }, [data, tier, query, sort]);
  return (
    <div className="mt-5">
      <div className="mb-3 flex items-baseline gap-2.5">
        <h2 className="text-[17px] font-extrabold tracking-tight text-white">Browse collectibles</h2>
        <span className="text-[11px] tabular-nums text-ink-500">{visible.length} listed</span>
      </div>
      <DiamondBrowseToolbar tier={tier} onTierChange={setTier} query={query} onQueryChange={setQuery} sort={sort} onSortChange={setSort} />
      <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
        {visible.map((b) => (
          <DiamondBundleCard key={b.id} bundle={b} />
        ))}
      </div>
    </div>
  );
}

function PreviewShell() {
  const [tab, setTab] = useState<"market" | "diamonds" | "auctions" | "vault">("market");
  const [search, setSearch] = useState("");
  return (
    <>
      <SigmaTopBar value={search} onChange={setSearch} />
      <div className="mx-auto w-full max-w-[1600px] pb-24 pt-1">
        {/* tab navigation — Marketplace | Diamonds | Auctions | Vault */}
        <div role="tablist" className="inline-flex items-center gap-1 rounded-2xl border border-ink-700 bg-ink-850 p-1">
          {(
            [
              { key: "market", label: "Marketplace" },
              { key: "diamonds", label: "Diamonds" },
              { key: "auctions", label: "Auctions" },
              { key: "vault", label: "Vault" },
            ] as const
          ).map((t) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={tab === t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={cn(
                "h-9 rounded-xl px-4 text-sm font-bold transition-all duration-150 ease-out will-change-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                tab === t.key ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]" : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === "market" ? <DiamondsMarketplaceLanding search={search} /> : null}
        {tab === "diamonds" ? <DiamondsGridTab /> : null}
        {tab === "auctions" || tab === "vault" ? (
          <div className="mt-6 rounded-2xl border border-ink-700 bg-ink-900/40 px-6 py-14 text-center">
            <p className="text-sm font-bold text-ink-300">{tab === "auctions" ? "Auctions" : "The Vault"} lives on /diamonds — untouched by this redesign.</p>
            <p className="mt-1 text-[12px] text-ink-500">This preview carries the new Marketplace landing and the Diamonds grid; the real tabs wire up on /diamonds.</p>
          </div>
        ) : null}

        <p className="mt-8 text-center text-[11px] leading-relaxed text-ink-600">
          :3040 preview · sample rows · carousels auto-scroll (hover pauses) · one shared engagement hook across rail,
          carousel, and table · the real Auctions and Vault tabs are untouched by this redesign
        </p>
      </div>
    </>
  );
}

export function DiamondsLandingPreview() {
  // The REAL AppShell (frozen LeftSidebar + chrome, unmodified) with a mock
  // viewer — the trade-view-v2 no-auth pattern. AppShell mounts the
  // DiamondRewardsProvider itself, so hearts fly to the REAL left-nav PTS
  // pill.
  return (
    <AppShell
      username="degen"
      userId="preview-viewer"
      displayName="Degen"
      avatarUrl={null}
      isAdmin={false}
      followersCount={0}
      followingCount={0}
      points={12480}
      viewerBadges={[]}
      linkedAccounts={[]}
      embeddedWalletAddress={null}
      referralUrl={null}
      showFollowFounderPrompt={false}
    >
      <PreviewShell />
    </AppShell>
  );
}
