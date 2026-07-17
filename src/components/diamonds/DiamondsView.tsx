"use client";

// DiamondsView — the client view for the Diamond Marketplace (/diamonds). Shares
// the Live page's layout grammar: a max-w column, a title + right-side control on
// the header row, then titled sections beneath. The header's right side is the
// viewer's Green Diamond balance (spendable in The Vault) + a "List" button; below
// sit the Marketplace | Auctions (disabled) | The Vault tabs.
//
// The core loop lives here: earn Green Diamonds → spend them in The Vault → reveal
// rare collectibles (Gold / Blue / Green) → list them on the Market (via the List
// modal). A scan debits the balance; a win fires a tier-coloured celebration. Buying
// a listing fires one too. FRONT-END ONLY — no backend / settlement yet (local demo).
import { useMemo, useState } from "react";
import { Gem, Search, Plus, Gavel, LayoutGrid } from "lucide-react";
import { DiamondHero } from "./DiamondHero";
import { DiamondBundleCard } from "./DiamondBundleCard";
import { DiamondBuyModal } from "./DiamondBuyModal";
import { DiamondExplosion } from "./DiamondExplosion";
import { DiamondVault } from "./DiamondVault";
import { DiamondListModal } from "./DiamondListModal";
import { useDiamondAccount } from "./DiamondAccountProvider";
import { DiamondCube } from "./DiamondCube";
import { DiamondLeaderboard } from "./DiamondLeaderboard";
import { DiamondMarketTabs, type DiamondTab } from "./DiamondMarketTabs";
import { AuctionsView } from "@/components/auctions/AuctionsView";
import { DiamondsMarketplaceLanding } from "@/components/collections/DiamondsMarketplaceLanding";
import { MyListings } from "./MyListings";
import { isDiamondsOnchain } from "@/lib/diamonds/onchain/config";
import {
  DiamondBrowseToolbar,
  type TierFilter,
  type DiamondSort,
} from "./DiamondBrowseToolbar";
import { formatCount } from "@/lib/streams/format";
import { formatSol } from "@/lib/diamonds/format";
import { TIERS, type DiamondTier } from "@/lib/diamonds/tiers";
import { VAULT_COST, type VaultOutcome } from "@/lib/diamonds/vault";
import type { DiamondMarketData, DiamondBundleVM } from "@/lib/diamonds/types";

const GREEN_RGB = "74,222,128";

// Celebration burst per Vault outcome (null = no burst).
const WIN_BURST: Record<VaultOutcome, { color: string; intensity: number } | null> = {
  gold: { color: TIERS.gold.rgb, intensity: 1.9 },
  blue: { color: TIERS.blue.rgb, intensity: 1.5 },
  green: { color: TIERS.green.rgb, intensity: 1.2 },
  nothing: null,
};

export function DiamondsView({
  data,
  canCreateAuctions = false,
  canLootAuctions = false,
  viewerId = null,
  demoAuctionBoard = false,
}: {
  data: DiamondMarketData;
  /** Subscriber gate for creating auctions (same gate as posting bounties). */
  canCreateAuctions?: boolean;
  /** Platform (founder/admin) — unlocks loot-box auctions. */
  canLootAuctions?: boolean;
  /** Viewer's user id — auctions filter their own realtime echoes with it. */
  viewerId?: string | null;
  /** Preview-only: let the Auctions tab fall back to the demo board. */
  demoAuctionBoard?: boolean;
}) {
  const [tab, setTab] = useState<DiamondTab>("diamonds");
  /** The eyeline ＋ menu (Create Collection / Create Auction / List Diamond). */
  const [plusOpen, setPlusOpen] = useState(false);
  const [plusFlash, setPlusFlash] = useState<string | null>(null);
  /** The persistent header-row search — filters the Marketplace landing. */
  const [globalSearch, setGlobalSearch] = useState("");
  // Green Diamond balance — debited per scan.
  const [balance, setBalance] = useState(data.balance);
  // SOL balance + owned set live in the shared account (the diamonds layout provider),
  // so a buy here and a buy on the listing-detail page settle against the same wallet.
  const { solBalance, walletConnected, balanceLoading, spendFor, isOwned, addOwned, buy } =
    useDiamondAccount();
  const [buyTarget, setBuyTarget] = useState<DiamondBundleVM | null>(null);
  const [listOpen, setListOpen] = useState(false);
  // Tier the List modal opens pre-selected to (a Vault win) — null = header List, pick fresh.
  const [listTier, setListTier] = useState<DiamondTier | null>(null);
  // Browse controls (front-end only): tier filter, seller search, sort order.
  const [tierFilter, setTierFilter] = useState<TierFilter>("all");
  const [sellerQuery, setSellerQuery] = useState("");
  const [sort, setSort] = useState<DiamondSort>("rarity");
  // One explosion instance, driven by an ever-incrementing trigger + a colour/size.
  const [burst, setBurst] = useState(0);
  const [burstColor, setBurstColor] = useState(GREEN_RGB);
  const [burstIntensity, setBurstIntensity] = useState(1);

  const fireBurst = (color: string, intensity: number) => {
    setBurstColor(color);
    setBurstIntensity(intensity);
    setBurst((n) => n + 1);
  };

  // Browse pipeline: tier filter → seller search → sort. Each stage returns a fresh
  // array (filter/spread), so the final .sort() never mutates data.bundles. Default
  // "rarity" sort = rarest first (Gold → Blue → Green), then cheapest within a tier.
  const visible = useMemo(() => {
    // The toolbar's seller query and the page-level search both filter here.
    const q = sellerQuery.trim().toLowerCase();
    const gq = globalSearch.trim().toLowerCase();
    const byRarity = (a: DiamondBundleVM, b: DiamondBundleVM) =>
      TIERS[a.tier].order - TIERS[b.tier].order || a.priceSol - b.priceSol;
    const comparators: Record<
      DiamondSort,
      (a: DiamondBundleVM, b: DiamondBundleVM) => number
    > = {
      rarity: byRarity,
      "price-asc": (a, b) => a.priceSol - b.priceSol || byRarity(a, b),
      "price-desc": (a, b) => b.priceSol - a.priceSol || byRarity(a, b),
      newest: (a, b) => b.serial - a.serial || byRarity(a, b),
    };
    return data.bundles
      .filter((b) => !gq || b.seller.username.toLowerCase().includes(gq) || TIERS[b.tier].label.toLowerCase().includes(gq))
      .filter((b) => tierFilter === "all" || b.tier === tierFilter)
      .filter(
        (b) =>
          !q ||
          b.seller.username.toLowerCase().includes(q) ||
          (b.seller.displayName?.toLowerCase().includes(q) ?? false)
      )
      .sort(comparators[sort]);
  }, [data.bundles, tierFilter, sellerQuery, globalSearch, sort]);

  const total = data.bundles.length;
  const filtersActive = tierFilter !== "all" || sellerQuery.trim() !== "";
  const clearFilters = () => {
    setTierFilter("all");
    setSellerQuery("");
  };

  const onBuy = (b: DiamondBundleVM) => {
    if (isOwned(b.id)) return; // already in your collection
    setBuyTarget(b);
  };

  // The balance/states the buy of the open target draws on (per-bundle: a demo
  // bundle uses the demo balance even under a live grid; a real cNFT uses wallet SOL).
  const buySpend = buyTarget ? spendFor(buyTarget) : null;

  const onBuyConfirm = async () => {
    if (!buyTarget) return;
    await buy(buyTarget); // demo debit, or real on-chain settlement (throws on failure → modal surfaces it)
    fireBurst(TIERS[buyTarget.tier].rgb, 1.3); // confirmed → acquisition celebration
    // Keep buyTarget set: the modal flips to its success state, then closes via onClose.
  };

  // Server-authoritative scan: POST to the Vault endpoint, which debits Green, rolls the
  // outcome, and (on a win) delivers a real cNFT to the viewer's wallet. Optimistic local
  // debit for snappy feedback; reconcile to the server's authoritative balance, restore on
  // error. On a delivered win, mark the awarded cNFT owned so it reads as theirs at once.
  const onScan = async (
    nonce: string
  ): Promise<{ outcome: VaultOutcome; assetId: string | null }> => {
    setBalance((b) => Math.max(0, b - VAULT_COST));
    let restored = false;
    const restore = () => {
      if (!restored) {
        restored = true;
        setBalance((b) => b + VAULT_COST);
      }
    };
    try {
      const r = await fetch("/api/diamonds/vault/scan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ nonce }),
      });
      const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
      if (!r.ok) {
        restore();
        // Surface a friendly line, never a raw error CODE. The scan
        // endpoint's 429 returns `{ error: "RATE_LIMITED" }` (no human
        // copy), so translate that to a scanner-voice message; any other
        // failure keeps its server `error` string, falling back to a
        // generic line. This message renders in the Vault's error panel.
        if (r.status === 429) {
          throw new Error(
            "The Vault needs a moment — you're scanning too fast. Try again shortly."
          );
        }
        throw new Error(typeof j.error === "string" ? j.error : "Scan failed");
      }
      if (typeof j.newBalance === "number") setBalance(j.newBalance);
      // A refunded win (out of stock / transfer failed) delivered nothing → treat as a miss.
      const delivered =
        j.outcome !== "nothing" && typeof j.assetId === "string" && !j.refunded;
      if (delivered) addOwned(j.assetId as string);
      return {
        outcome: (j.refunded ? "nothing" : j.outcome) as VaultOutcome,
        assetId: delivered ? (j.assetId as string) : null,
      };
    } catch (e) {
      restore();
      throw e;
    }
  };

  const onScanResult = (outcome: VaultOutcome) => {
    const b = WIN_BURST[outcome];
    if (b) fireBurst(b.color, b.intensity);
  };

  return (
    <div className="mx-auto max-w-[1600px]">
      {/* ── Header row — ONE persistent CENTERED eyeline on every tab:
          tabs | short search | List, ~30px above the content. ── */}
      <div className="mb-[30px] flex flex-wrap items-center justify-center gap-3">
        <DiamondMarketTabs value={tab} onChange={setTab} />
        <label className="flex h-11 w-[240px] items-center gap-2 rounded-xl border border-ink-700 bg-ink-850 px-3.5">
          <Search size={14} className="shrink-0 text-ink-500" />
          <input
            value={globalSearch}
            onChange={(e) => setGlobalSearch(e.target.value)}
            placeholder="Search diamonds…"
            className="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-ink-500 focus:outline-none"
          />
        </label>
        <div className="relative shrink-0">
          <button
            type="button"
            aria-label="Create or list"
            aria-expanded={plusOpen}
            onClick={() => setPlusOpen((o) => !o)}
            title="Create or list"
            className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white ring-1 ring-inset transition-all duration-150 ease-out will-change-transform hover:-translate-y-px active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${
              plusOpen ? "bg-green-500/15 ring-green-400/40" : "bg-ink-800 ring-white/5 hover:bg-ink-700"
            }`}
          >
            <Plus size={18} className={plusOpen ? "rotate-45 text-green-300 transition-transform" : "transition-transform"} />
          </button>
          {plusOpen ? (
            <>
              <button type="button" aria-hidden tabIndex={-1} onClick={() => setPlusOpen(false)} className="fixed inset-0 z-40 cursor-default" />
              <div className="absolute right-0 top-[calc(100%+8px)] z-50 w-60 overflow-hidden rounded-xl border border-ink-700 bg-ink-900 p-1.5 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]">
                <button
                  type="button"
                  onClick={() => {
                    setPlusOpen(false);
                    // Stub until the Collections backend lands (4-step create flow approved).
                    setPlusFlash("Create Collection lands with the Collections backend.");
                    window.setTimeout(() => setPlusFlash(null), 2400);
                  }}
                  className="flex h-10 w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm font-bold text-ink-200 transition hover:bg-ink-800 hover:text-white"
                >
                  <LayoutGrid size={15} className="text-green-300" />
                  Create Collection
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPlusOpen(false);
                    setTab("auctions"); // the create entry lives on the Auctions board
                  }}
                  className="flex h-10 w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm font-bold text-ink-200 transition hover:bg-ink-800 hover:text-white"
                >
                  <Gavel size={15} className="text-green-300" />
                  Create Auction
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPlusOpen(false);
                    setListTier(null); // fresh pick, no pre-selection
                    setListOpen(true);
                  }}
                  className="flex h-10 w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm font-bold text-ink-200 transition hover:bg-ink-800 hover:text-white"
                >
                  <Gem size={15} className="text-green-300" />
                  List Diamond
                </button>
              </div>
            </>
          ) : null}
        </div>
      </div>

      {plusFlash ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[320] flex justify-center px-4" role="status">
          <div className="rounded-full border border-ink-700 bg-ink-800 px-4 py-2 text-sm font-semibold text-white shadow-2xl">{plusFlash}</div>
        </div>
      ) : null}

      {/* Collections — the full landing: Diamonds rail + Collections
          carousel + Collections table + Auctions rail (sample data until
          the Collections backend lands). */}
      {tab === "market" && <DiamondsMarketplaceLanding search={globalSearch} />}

      {/* Diamonds (default) — hero banner (floor/volume/listings stats),
          then the collectibles browse grid (the carousel lives on the
          Collections tab; here it was redundant). */}
      {tab === "diamonds" && (
        <div className="space-y-10">
          <DiamondHero stats={data.stats} />

          {isDiamondsOnchain() ? <MyListings /> : null}

          <section className="space-y-4">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-lg font-bold text-white lg:text-xl">
                Browse Diamond Collectibles
              </h2>
              <span className="text-sm font-semibold text-ink-400">
                {filtersActive
                  ? `${formatCount(visible.length)} of ${formatCount(total)}`
                  : `${formatCount(total)} listings`}
              </span>
            </div>

            <DiamondBrowseToolbar
              tier={tierFilter}
              onTierChange={setTierFilter}
              query={sellerQuery}
              onQueryChange={setSellerQuery}
              sort={sort}
              onSortChange={setSort}
            />

            {visible.length > 0 ? (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                {visible.map((b) => (
                  <DiamondBundleCard
                    key={b.id}
                    bundle={b}
                    owned={isOwned(b.id)}
                    onBuy={onBuy}
                  />
                ))}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-ink-800 bg-ink-900/40 py-16 text-center">
                <span className="text-ink-600">
                  <Gem size={40} />
                </span>
                {filtersActive ? (
                  // Filters/search excluded everything → offer a reset.
                  <>
                    <div>
                      <p className="text-sm font-bold text-white">No collectibles match</p>
                      <p className="mt-1 text-[13px] text-ink-400">
                        Try a different tier or clear your search.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="inline-flex h-9 items-center rounded-xl bg-ink-800 px-4 text-sm font-bold text-white ring-1 ring-inset ring-white/5 transition hover:bg-ink-700 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                    >
                      Clear filters
                    </button>
                  </>
                ) : (
                  // Genuinely empty market (no filters) → no reset CTA.
                  <div>
                    <p className="text-sm font-bold text-white">No collectibles listed yet</p>
                    <p className="mt-1 text-[13px] text-ink-400">
                      Check back soon — the market is just getting started.
                    </p>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {tab === "auctions" && <AuctionsView canCreate={canCreateAuctions} canLoot={canLootAuctions} viewerId={viewerId} demoBoard={demoAuctionBoard} />}

      {tab === "vault" && (
        <div className="space-y-5">
          <DiamondLeaderboard />
          <DiamondVault
            balance={balance}
            cost={VAULT_COST}
            onScan={onScan}
            onResult={onScanResult}
            onSell={(tier) => {
              setListTier(tier); // Vault win → open the modal pre-selected to the won tier
              setListOpen(true);
            }}
          />
        </div>
      )}

      {/* Buy flow: SOL debit + ownership + acquisition burst, then an in-modal success
          state. Keyed by listing id so each open is a fresh instance (success resets). */}
      <DiamondBuyModal
        key={buyTarget?.id}
        bundle={buyTarget}
        solBalance={buySpend?.solBalance ?? 0}
        walletConnected={buySpend?.walletConnected ?? true}
        balanceLoading={buySpend?.balanceLoading ?? false}
        feeBufferSol={buySpend?.feeBufferSol ?? 0}
        onConfirm={onBuyConfirm}
        onClose={() => setBuyTarget(null)}
      />
      {/* List flow: header "List" button (no pre-select) + a Vault win's "List on Market"
          (pre-selected to the won tier via listTier). */}
      <DiamondListModal
        open={listOpen}
        defaultTier={listTier}
        onClose={() => setListOpen(false)}
      />
      <DiamondExplosion trigger={burst} colorRgb={burstColor} intensity={burstIntensity} />
    </div>
  );
}
