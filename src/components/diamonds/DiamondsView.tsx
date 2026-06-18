"use client";

// DiamondsView — the client view for the Diamond Marketplace (/diamonds). Shares
// the Live page's layout grammar: a max-w column, a title + right-side control on
// the header row, then titled sections beneath. The header's right side is the
// viewer's Green Diamond balance (spendable on the Wheel); below sit the
// Market | Sell | Auctions | Wheel tabs.
//
// The core loop lives here: earn Green Diamonds → spend them on the Wheel → win
// rare collectibles (Gold / Silver / Bronze) → list them on the Market. Spinning
// debits the balance; a win credits Green (2×) or opens the win modal + fires a
// tier-coloured celebration. Buying a listing fires a tier-coloured burst too.
// Real settlement (SOL custody, wheel RNG authority) stays product-gated.
import { useMemo, useState } from "react";
import { Gem } from "lucide-react";
import { DiamondHero } from "./DiamondHero";
import { DiamondBundleCard } from "./DiamondBundleCard";
import { DiamondBuyModal } from "./DiamondBuyModal";
import { DiamondExplosion } from "./DiamondExplosion";
import { DiamondWheel } from "./DiamondWheel";
import { DiamondWinModal } from "./DiamondWinModal";
import { DiamondMarketTabs, type DiamondTab } from "./DiamondMarketTabs";
import { DiamondSellForm } from "./DiamondSellForm";
import { formatCount } from "@/lib/streams/format";
import { TIERS } from "@/lib/diamonds/tiers";
import { SPIN_COST, GREEN_REWARD, type WheelOutcome } from "@/lib/diamonds/wheel";
import type { DiamondMarketData, DiamondBundleVM } from "@/lib/diamonds/types";

const GREEN_RGB = "74,222,128";

// Celebration burst per wheel outcome (null = no burst, just the modal).
const WIN_BURST: Record<WheelOutcome, { color: string; intensity: number } | null> = {
  gold: { color: TIERS.gold.rgb, intensity: 1.9 },
  silver: { color: TIERS.silver.rgb, intensity: 1.4 },
  bronze: { color: TIERS.bronze.rgb, intensity: 1.15 },
  green2x: { color: GREEN_RGB, intensity: 1.0 },
  nothing: null,
};

export function DiamondsView({ data }: { data: DiamondMarketData }) {
  const [tab, setTab] = useState<DiamondTab>("market");
  // Green Diamond balance — debited per spin, credited on a 2× win.
  const [balance, setBalance] = useState(data.balance);
  const [buyTarget, setBuyTarget] = useState<DiamondBundleVM | null>(null);
  const [winOutcome, setWinOutcome] = useState<WheelOutcome | null>(null);
  // One explosion instance, driven by an ever-incrementing trigger + a colour/size.
  const [burst, setBurst] = useState(0);
  const [burstColor, setBurstColor] = useState(GREEN_RGB);
  const [burstIntensity, setBurstIntensity] = useState(1);

  const fireBurst = (color: string, intensity: number) => {
    setBurstColor(color);
    setBurstIntensity(intensity);
    setBurst((n) => n + 1);
  };

  // Rarest first (Gold → Silver → Bronze), then cheapest within a tier — showcases
  // the premium collectibles up top. Memoized so tab switches don't re-sort.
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

  const onSpinStart = () => setBalance((b) => b - SPIN_COST);

  const onSpinResult = (outcome: WheelOutcome) => {
    if (outcome === "green2x") setBalance((b) => b + GREEN_REWARD);
    const b = WIN_BURST[outcome];
    if (b) fireBurst(b.color, b.intensity);
    setWinOutcome(outcome);
  };

  return (
    <div className="mx-auto max-w-[1600px]">
      {/* ── Header: title + Green Diamond balance (top-right) ── */}
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-extrabold text-white">Diamonds</h1>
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

      {tab === "sell" && <DiamondSellForm />}

      {tab === "auctions" && (
        <div className="rounded-2xl border border-ink-700 bg-ink-900/40 px-6 py-16 text-center text-ink-400">
          No auctions are live right now.
        </div>
      )}

      {tab === "wheel" && (
        <div className="flex flex-col items-center">
          <div className="mb-7 max-w-xl text-center">
            <h2 className="text-2xl font-extrabold text-white lg:text-3xl">
              Wheel of Fortune
            </h2>
            <p className="mt-2 text-sm font-medium text-ink-300">
              Spend your Green Diamonds for a chance at a rare collectible. Win Gold,
              Silver or Bronze and list it on the Market — or double your Green back.
            </p>
          </div>
          <DiamondWheel
            balance={balance}
            cost={SPIN_COST}
            onSpinStart={onSpinStart}
            onResult={onSpinResult}
          />
        </div>
      )}

      {/* Buy flow: confirm → tier-coloured acquisition burst. */}
      <DiamondBuyModal
        bundle={buyTarget}
        onConfirm={onBuyConfirm}
        onClose={() => setBuyTarget(null)}
      />
      {/* Wheel result + its celebration. */}
      <DiamondWinModal
        outcome={winOutcome}
        onClose={() => setWinOutcome(null)}
        onSell={() => {
          setWinOutcome(null);
          setTab("sell");
        }}
      />
      <DiamondExplosion trigger={burst} colorRgb={burstColor} intensity={burstIntensity} />
    </div>
  );
}
