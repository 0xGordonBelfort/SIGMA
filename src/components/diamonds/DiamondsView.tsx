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
import { DiamondMarketTabs, type DiamondTab } from "./DiamondMarketTabs";
import { formatCount } from "@/lib/streams/format";
import { TIERS } from "@/lib/diamonds/tiers";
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
      {/* ── Header: title + Green Diamond balance (top-right) ── */}
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-extrabold text-white">Diamonds</h1>
        <div className="flex items-center gap-3">
          {/* List a collectible for sale */}
          <button
            type="button"
            onClick={() => setListOpen(true)}
            className="inline-flex h-11 items-center gap-1.5 rounded-2xl bg-green-400/15 px-4 text-sm font-bold text-green-200 ring-1 ring-inset ring-green-400/30 transition-all duration-150 ease-out will-change-transform hover:-translate-y-px hover:bg-green-400/25 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-300"
          >
            <Plus size={16} />
            List
          </button>
          <div
            className="inline-flex h-11 w-fit items-center gap-2.5 rounded-2xl bg-ink-800 pl-3.5 pr-4 ring-1 ring-inset ring-white/5"
            title="Your Green Diamond balance"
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
            <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-400">
              green
            </span>
          </div>
        </div>
      </div>

      {/* ── Tabs ── */}
      <div className="mb-6">
        <DiamondMarketTabs value={tab} onChange={setTab} />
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
        <DiamondVault
          balance={balance}
          cost={VAULT_COST}
          onActivate={onScanActivate}
          onResult={onScanResult}
          onSell={() => setListOpen(true)}
        />
      )}

      {/* Buy flow: confirm → tier-coloured acquisition burst. */}
      <DiamondBuyModal
        bundle={buyTarget}
        onConfirm={onBuyConfirm}
        onClose={() => setBuyTarget(null)}
      />
      {/* List flow: header "List" button + a Vault win's "List on Market". */}
      <DiamondListModal open={listOpen} onClose={() => setListOpen(false)} />
      <DiamondExplosion trigger={burst} colorRgb={burstColor} intensity={burstIntensity} />
    </div>
  );
}
