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
import { Gem, Plus } from "lucide-react";
import { DiamondHero } from "./DiamondHero";
import { DiamondBundleCard } from "./DiamondBundleCard";
import { DiamondBuyModal } from "./DiamondBuyModal";
import { DiamondExplosion } from "./DiamondExplosion";
import { DiamondVault } from "./DiamondVault";
import { DiamondListModal } from "./DiamondListModal";
import { DiamondCube } from "./DiamondCube";
import { DiamondLeaderboard } from "./DiamondLeaderboard";
import { DiamondMarketTabs, type DiamondTab } from "./DiamondMarketTabs";
import { formatCount } from "@/lib/streams/format";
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

export function DiamondsView({ data }: { data: DiamondMarketData }) {
  const [tab, setTab] = useState<DiamondTab>("market");
  // Green Diamond balance — debited per scan.
  const [balance, setBalance] = useState(data.balance);
  const [buyTarget, setBuyTarget] = useState<DiamondBundleVM | null>(null);
  const [listOpen, setListOpen] = useState(false);
  // Tier the List modal opens pre-selected to (a Vault win) — null = header List, pick fresh.
  const [listTier, setListTier] = useState<DiamondTier | null>(null);
  // One explosion instance, driven by an ever-incrementing trigger + a colour/size.
  const [burst, setBurst] = useState(0);
  const [burstColor, setBurstColor] = useState(GREEN_RGB);
  const [burstIntensity, setBurstIntensity] = useState(1);

  const fireBurst = (color: string, intensity: number) => {
    setBurstColor(color);
    setBurstIntensity(intensity);
    setBurst((n) => n + 1);
  };

  // Rarest first (Gold → Blue → Green), then cheapest within a tier — showcases the
  // premium collectibles up top. Memoized so tab switches don't re-sort.
  const listings = useMemo(
    () =>
      [...data.bundles].sort(
        (a, b) =>
          TIERS[a.tier].order - TIERS[b.tier].order || a.priceSol - b.priceSol
      ),
    [data.bundles]
  );

  const onBuy = (b: DiamondBundleVM) => setBuyTarget(b);

  const onBuyConfirm = () => {
    if (!buyTarget) return;
    fireBurst(TIERS[buyTarget.tier].rgb, 1.2); // SOL purchase → collectible acquired
    setBuyTarget(null);
  };

  const onScanActivate = () => setBalance((b) => b - VAULT_COST);

  const onScanResult = (outcome: VaultOutcome) => {
    const b = WIN_BURST[outcome];
    if (b) fireBurst(b.color, b.intensity);
  };

  return (
    <div className="mx-auto max-w-[1600px]">
      {/* ── Header: Sigma Diamonds wordmark (spinning diamond cube + stacked title)
          + the tabs, then List + Green balance on the right (both tabs) ── */}
      <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex shrink-0 items-center gap-2.5">
          <DiamondCube scale={0.85} className="shrink-0" />
          <div className="leading-none">
            <span className="block text-[22px] font-black leading-[1.05] tracking-[0.22em] text-white">
              SIGMA
            </span>
            <span className="block text-[22px] font-black leading-[1.05] tracking-[0.22em] text-white">
              DIAMONDS
            </span>
          </div>
        </div>

        {/* Tabs — right next to the wordmark */}
        <DiamondMarketTabs value={tab} onChange={setTab} />

        {/* Right controls */}
        <div className="ml-auto flex items-center gap-3">
          {/* List a collectible for sale */}
          <button
            type="button"
            onClick={() => {
              setListTier(null); // header List → no pre-selection, pick fresh
              setListOpen(true);
            }}
            className="inline-flex h-11 items-center gap-1.5 rounded-2xl bg-ink-800 px-4 text-sm font-bold text-white ring-1 ring-inset ring-white/5 transition-all duration-150 ease-out will-change-transform hover:-translate-y-px hover:bg-ink-700 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <Plus size={16} />
            List
          </button>
          {/* Diamond balance — number + icon only; hover/focus explains what Diamonds are */}
          <div
            tabIndex={0}
            aria-describedby="diamond-balance-tip"
            className="group relative inline-flex h-11 w-fit cursor-help items-center gap-2.5 rounded-2xl bg-ink-800 pl-3.5 pr-4 ring-1 ring-inset ring-white/5 outline-none focus-visible:ring-2 focus-visible:ring-white/30"
          >
            <span className="text-green-300">
              <Gem size={18} />
            </span>
            <span
              key={balance}
              className="sigma-count-pop text-[15px] font-extrabold tabular-nums text-white"
            >
              {balance.toLocaleString()}
            </span>
            <span
              id="diamond-balance-tip"
              role="tooltip"
              className="pointer-events-none absolute right-0 top-full z-50 mt-2 w-56 rounded-lg border border-ink-600 bg-ink-900 px-3 py-2 text-left text-[11px] font-medium leading-snug text-ink-200 opacity-0 shadow-[0_12px_30px_-8px_rgba(0,0,0,0.8)] transition-opacity duration-150 group-hover:opacity-100 group-focus:opacity-100"
            >
              Diamonds are your platform points, earned through engagement and activity.
            </span>
          </div>
        </div>
      </div>

      {tab === "market" && (
        <div className="space-y-10">
          <DiamondHero stats={data.stats} />

          <section className="space-y-3">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-lg font-bold text-white lg:text-xl">
                Browse collectibles
              </h2>
              <span className="text-sm font-semibold text-ink-400">
                {formatCount(listings.length)} listings
              </span>
            </div>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
              {listings.map((b) => (
                <DiamondBundleCard key={b.id} bundle={b} onBuy={onBuy} />
              ))}
            </div>
          </section>
        </div>
      )}

      {tab === "vault" && (
        <div className="space-y-5">
          <DiamondLeaderboard />
          <DiamondVault
            balance={balance}
            cost={VAULT_COST}
            onActivate={onScanActivate}
            onResult={onScanResult}
            onSell={(tier) => {
              setListTier(tier); // Vault win → open the modal pre-selected to the won tier
              setListOpen(true);
            }}
          />
        </div>
      )}

      {/* Buy flow: confirm → tier-coloured acquisition burst. */}
      <DiamondBuyModal
        bundle={buyTarget}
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
