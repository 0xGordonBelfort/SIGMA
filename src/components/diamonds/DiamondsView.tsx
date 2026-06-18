"use client";

// DiamondsView — the client view for the Diamond Marketplace (/diamonds). Shares
// the Live page's layout grammar: a max-w-[1600px] column, a title + right-side
// control on the header row, then titled sections beneath. Here the header's
// right side is the viewer's diamond balance; below the header sit the
// Market | Sell | Auctions tabs, the hero, and the bundle grid.
//
// Purely presentational over already-assembled VMs (real data later via a server
// assembler, mirroring getLivePageData). The Buy / Sell / Auctions flows are
// product-gated and stubbed here — this renders the Market browse experience.
import { useMemo, useState } from "react";
import { Gem } from "lucide-react";
import { DiamondHero } from "./DiamondHero";
import { DiamondBundleCard } from "./DiamondBundleCard";
import { DiamondBuyModal } from "./DiamondBuyModal";
import { DiamondExplosion } from "./DiamondExplosion";
import { DiamondMarketTabs, type DiamondTab } from "./DiamondMarketTabs";
import { DiamondSellForm } from "./DiamondSellForm";
import { formatCount } from "@/lib/streams/format";
import type { DiamondMarketData, DiamondBundleVM } from "@/lib/diamonds/types";

export function DiamondsView({ data }: { data: DiamondMarketData }) {
  const [tab, setTab] = useState<DiamondTab>("market");
  // Local balance so a confirmed purchase ticks the top-right counter up. Real
  // settlement (SOL custody + transfer) is product-gated; this is the UI flow.
  const [balance, setBalance] = useState(data.balance);
  // The bundle in the confirmation modal (null = closed), and a counter that
  // fires a fresh reward explosion on each confirmed buy.
  const [buyTarget, setBuyTarget] = useState<DiamondBundleVM | null>(null);
  const [burst, setBurst] = useState(0);

  // Cheapest-per-diamond first — the default a buyer wants. Memoized so tab
  // switches don't re-sort.
  const bundles = useMemo(
    () =>
      [...data.bundles].sort(
        (a, b) => a.priceSol / a.amount - b.priceSol / b.amount
      ),
    [data.bundles]
  );

  const onBuy = (b: DiamondBundleVM) => setBuyTarget(b);

  const onConfirm = () => {
    if (!buyTarget) return;
    setBalance((bal) => bal + buyTarget.amount);
    setBuyTarget(null);
    setBurst((n) => n + 1);
  };

  return (
    <div className="mx-auto max-w-[1600px]">
      {/* ── Header: title + diamond balance (top-right) ── */}
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-extrabold text-white">Diamonds</h1>
        <div
          className="inline-flex h-11 w-fit items-center gap-2.5 rounded-2xl bg-ink-800 pl-3.5 pr-4 ring-1 ring-inset ring-white/5"
          title="Your diamond balance"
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
            balance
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
                Browse bundles
              </h2>
              <span className="text-sm font-semibold text-ink-400">
                {formatCount(bundles.length)} listings
              </span>
            </div>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
              {bundles.map((b) => (
                <DiamondBundleCard key={b.id} bundle={b} onBuy={onBuy} />
              ))}
            </div>
          </section>
        </div>
      )}

      {tab === "sell" && <DiamondSellForm balance={balance} />}

      {tab === "auctions" && (
        <div className="rounded-2xl border border-ink-700 bg-ink-900/40 px-6 py-16 text-center text-ink-400">
          No auctions are live right now.
        </div>
      )}

      {/* Buy flow: confirmation modal → balance bump + reward explosion. */}
      <DiamondBuyModal
        bundle={buyTarget}
        balance={balance}
        onConfirm={onConfirm}
        onClose={() => setBuyTarget(null)}
      />
      <DiamondExplosion trigger={burst} />
    </div>
  );
}
