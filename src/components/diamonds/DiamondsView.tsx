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
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { DiamondHero } from "./DiamondHero";
import { DiamondBundleCard } from "./DiamondBundleCard";
import { DiamondMarketTabs, type DiamondTab } from "./DiamondMarketTabs";
import { DiamondSellForm } from "./DiamondSellForm";
import { formatCount } from "@/lib/streams/format";
import type { DiamondMarketData, DiamondBundleVM } from "@/lib/diamonds/types";

export function DiamondsView({ data }: { data: DiamondMarketData }) {
  const [tab, setTab] = useState<DiamondTab>("market");

  // Cheapest-per-diamond first — the default a buyer wants. Memoized so tab
  // switches don't re-sort.
  const bundles = useMemo(
    () =>
      [...data.bundles].sort(
        (a, b) => a.priceSol / a.amount - b.priceSol / b.amount
      ),
    [data.bundles]
  );

  const onBuy = (b: DiamondBundleVM) => {
    // Real purchase flow is product-gated (settlement + custody TBD); no-op here.
    void b;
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
            <DiamondGlyph size={18} />
          </span>
          <span className="text-[15px] font-extrabold tabular-nums text-white">
            {data.balance.toLocaleString()}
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

      {tab === "sell" && <DiamondSellForm balance={data.balance} />}

      {tab === "auctions" && (
        <div className="rounded-2xl border border-ink-700 bg-ink-900/40 px-6 py-16 text-center text-ink-400">
          No auctions are live right now.
        </div>
      )}
    </div>
  );
}
