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
import { useSearchParams } from "next/navigation";
import { Gem, Search, Plus } from "lucide-react";
import { DiamondBundleCard } from "./DiamondBundleCard";
import { DiamondHero } from "./DiamondHero";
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
import {
  VAULT_COST_MAX,
  VAULT_COST_TIER_LABEL,
  type VaultCostTier,
  type VaultOutcome,
} from "@/lib/diamonds/vault";
import type { DiamondMarketData, DiamondBundleVM } from "@/lib/diamonds/types";

const GREEN_RGB = "74,222,128";

// Friendly copy per known scan-endpoint error CODE. The Vault's error panel
// renders these verbatim (suffixed with "· your diamonds are safe"), so keep
// them short scanner-voice lines — never a raw code like NO_WALLET.
const SCAN_ERROR_COPY: Record<string, string> = {
  UNAUTHORIZED: "Your session expired — sign in again to scan",
  NO_WALLET: "Link a wallet first so the Vault can deliver your collectible",
  INSUFFICIENT_DIAMONDS: "Not enough Green Diamonds — your balance may have just changed",
  VAULT_NOT_CONFIGURED: "The Vault is offline right now — try again later",
  SCAN_FAILED: "The scan couldn't complete — try again",
  NONCE_CONFLICT: "That scan was already submitted — start a fresh scan",
};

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
  vaultCost = VAULT_COST_MAX,
  vaultCostTier = "FREE",
}: {
  data: DiamondMarketData;
  /** Subscriber gate for creating auctions (same gate as posting bounties). */
  canCreateAuctions?: boolean;
  /** Platform (founder/admin) — unlocks loot-box auctions. */
  canLootAuctions?: boolean;
  /** Viewer's user id — auctions filter their own realtime echoes with it. */
  viewerId?: string | null;
  /** Green Diamonds THIS viewer pays for one Vault scan, resolved SERVER-SIDE from their
   *  badges (see lib/diamonds/server/vaultCost.ts). Never computed here — the client has no
   *  say in pricing. Defaults to the most expensive (FREE) tier so a surface that can't know
   *  the viewer (the dev preview routes) over-states rather than under-states the price. */
  vaultCost?: number;
  /** Which tier that price came from — shown next to it so the price is explained, not magic. */
  vaultCostTier?: VaultCostTier;
}) {
  // Deep-linkable tab: /diamonds?tab=auctions lands on Auctions (the
  // auction detail's back link relies on this). Unknown/absent → the
  // default Diamonds tab, exactly as before.
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const [tab, setTab] = useState<DiamondTab>(
    tabParam === "market" || tabParam === "auctions" || tabParam === "vault"
      ? tabParam
      : "diamonds"
  );
  /** The persistent header-row search — filters the active tab's content
   *  (Collections landing, Diamonds browse grid, Auctions board). */
  const [globalSearch, setGlobalSearch] = useState("");
  // Green Diamond balance — debited per scan.
  const [balance, setBalance] = useState(data.balance);
  // The scan-in price shown in the Vault. SEEDED from the server-resolved prop and then kept
  // honest by the server: every scan response carries the amount actually charged (`cost`), and
  // an INSUFFICIENT_DIAMONDS rejection carries what was `required`. If the viewer's badge
  // changed since this page rendered, the next server answer corrects the quote — the UI can
  // drift stale but it is never allowed to keep advertising a price the server won't honour.
  const [scanCost, setScanCost] = useState(vaultCost);
  const [scanTier, setScanTier] = useState<VaultCostTier>(vaultCostTier);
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

  // Browse pipeline: tier filter → seller search → global search → sort. Each stage
  // returns a fresh array (filter/spread), so the final .sort() never mutates
  // data.bundles. Default "rarity" sort = rarest first (Gold → Blue → Green), then
  // cheapest within a tier. The header's "Search diamonds…" box ANDs with the
  // toolbar's seller search and matches tier label, serial and seller — so typing
  // in the page's most prominent search field actually filters this grid (it used
  // to feed only the Collections landing).
  const visible = useMemo(() => {
    const q = sellerQuery.trim().toLowerCase();
    const g = globalSearch.trim().toLowerCase();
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
      .filter((b) => tierFilter === "all" || b.tier === tierFilter)
      .filter(
        (b) =>
          !q ||
          b.seller.username.toLowerCase().includes(q) ||
          (b.seller.displayName?.toLowerCase().includes(q) ?? false)
      )
      .filter(
        (b) =>
          !g ||
          `${TIERS[b.tier].label} #${b.serial} ${b.seller.username} ${b.seller.displayName ?? ""}`
            .toLowerCase()
            .includes(g)
      )
      .sort(comparators[sort]);
  }, [data.bundles, tierFilter, sellerQuery, globalSearch, sort]);

  const total = data.bundles.length;
  const filtersActive =
    tierFilter !== "all" || sellerQuery.trim() !== "" || globalSearch.trim() !== "";
  const clearFilters = () => {
    setTierFilter("all");
    setSellerQuery("");
    setGlobalSearch("");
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
    // Snapshot the quoted price for this one scan, so debit and restore always agree even if a
    // server answer re-tiers `scanCost` mid-flight. The server's `newBalance` is authoritative
    // either way — this is only the optimistic display.
    const spend = scanCost;
    setBalance((b) => Math.max(0, b - spend));
    let restored = false;
    const restore = () => {
      if (!restored) {
        restored = true;
        setBalance((b) => b + spend);
      }
    };
    try {
      const r = await fetch("/api/diamonds/vault/scan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ nonce }),
      });
      const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
      // Adopt the server's price whenever it states one — on success (`cost`, what it charged)
      // or on an INSUFFICIENT_DIAMONDS rejection (`required`, what it would have charged). This
      // is the only writer of the displayed price other than the server-rendered prop.
      const quoted = typeof j.cost === "number" ? j.cost : typeof j.required === "number" ? j.required : null;
      if (quoted !== null) setScanCost(quoted);
      if (typeof j.tier === "string" && j.tier in VAULT_COST_TIER_LABEL) {
        setScanTier(j.tier as VaultCostTier);
      }
      if (!r.ok) {
        restore();
        // Surface a friendly line, never a raw error CODE. The scan
        // endpoint's 429 returns `{ error: "RATE_LIMITED" }` (no human
        // copy), so translate that to a scanner-voice message; every other
        // known code maps through SCAN_ERROR_COPY, and unknown failures
        // fall back to a generic line (never the raw server string). This
        // message renders in the Vault's error panel.
        if (r.status === 429) {
          throw new Error(
            "The Vault needs a moment — you're scanning too fast. Try again shortly."
          );
        }
        const code = typeof j.error === "string" ? j.error : "";
        throw new Error(SCAN_ERROR_COPY[code] ?? "Scan failed");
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
    // pt-4 sets the header→nav gap to match the Sigma Terminal (/trenches):
    // the shell bar's mb-3 (12px) + this 16px padding = a 28px bar→nav gap,
    // the same measured spacing the Terminal's row-1→row-2 uses. Padding (not
    // a top margin) so it can't collapse into the shell bar's bottom margin.
    <div className="mx-auto max-w-[1600px] pt-4">
      {/* ── Header row — ONE persistent CENTERED eyeline on every tab:
          tabs | short search | List, ~30px above the content. ── */}
      <div className="mb-[30px] flex flex-wrap items-center justify-center gap-3">
        <DiamondMarketTabs value={tab} onChange={setTab} />
        {/* The global search filters the ACTIVE tab (Collections landing,
            Diamonds grid, Auctions board). The Vault has nothing searchable,
            so the box hides there rather than sitting dead. */}
        {tab !== "vault" && (
          <label className="flex h-11 w-[240px] items-center gap-2 rounded-xl border border-ink-700 bg-ink-850 px-3.5">
            <Search size={14} className="shrink-0 text-ink-500" />
            <input
              value={globalSearch}
              onChange={(e) => setGlobalSearch(e.target.value)}
              placeholder="Search diamonds…"
              className="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-ink-500 focus:outline-none"
            />
          </label>
        )}
        <button
          type="button"
          onClick={() => {
            setListTier(null); // fresh pick, no pre-selection
            setListOpen(true);
          }}
          title="List a collectible for sale"
          className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-ink-800 px-4 text-sm font-bold text-white ring-1 ring-inset ring-white/5 transition-all duration-150 ease-out will-change-transform hover:-translate-y-px hover:bg-ink-700 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <Plus size={16} />
          List
        </button>
      </div>

      {/* Collections — the full landing: Diamonds rail + Collections
          carousel + Collections table + Auctions rail (sample data until
          the Collections backend lands). */}
      {tab === "market" && (
        <DiamondsMarketplaceLanding
          search={globalSearch}
          onOpenAuctions={() => setTab("auctions")}
        />
      )}

      {/* Diamonds (default) — the Sigma Diamonds HERO banner sits directly
          above the collectibles browse grid. The Diamonds carousel/rail was
          removed from this tab (round 39, user) — it lives on the Collections
          tab's landing, so the default tab reads hero → browse with no rail. */}
      {tab === "diamonds" && (
        <div className="space-y-10">
          <DiamondHero stats={data.stats} />

          {isDiamondsOnchain() ? <MyListings /> : null}

          <section className="space-y-4">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-lg font-bold text-white lg:text-xl">
                Browse collectibles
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

      {tab === "auctions" && <AuctionsView canCreate={canCreateAuctions} canLoot={canLootAuctions} viewerId={viewerId} search={globalSearch} />}

      {tab === "vault" && (
        <div className="space-y-5">
          <DiamondLeaderboard />
          <DiamondVault
            balance={balance}
            cost={scanCost}
            costTierLabel={VAULT_COST_TIER_LABEL[scanTier]}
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
