"use client";

// DiamondSellForm — the body of the List modal (DiamondListModal). Lists a rare
// collectible you own (revealed in The Vault) at a fixed SOL price: pick a tier from
// your collection, set the ask, list it. Opens pre-selected to `defaultTier` when one
// is passed (a Vault win), else the first owned tier. Frontend only — the owned
// collection is demo data and "List for sale" is product-gated (listings + settlement
// TBD), so it just confirms locally.
import { useMemo, useState } from "react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { Gem } from "lucide-react";
import { formatSol } from "@/lib/diamonds/format";
import { TIERS, TIER_LIST, type DiamondTier } from "@/lib/diamonds/tiers";

// Demo "your collection" — what the viewer has revealed in The Vault and can list.
// INVENTED holdings. This drives which tiers the "List a collectible" flow
// offers, so outside demo it claimed the viewer owns diamonds they may never
// have revealed — and listing one then reported success without any listing
// being created. It follows the viewer's demo switch; with it off nothing is
// owned and the form shows its empty state instead.
function ownedTiers(demo: boolean): Record<DiamondTier, number> {
  return demo ? { gold: 1, blue: 2, green: 5 } : { gold: 0, blue: 0, green: 0 };
}

const INPUT_CLASS =
  "h-11 w-full rounded-xl border border-ink-600 bg-ink-900 px-3.5 text-sm font-semibold tabular-nums text-white placeholder:text-ink-500 transition focus:border-white focus:outline-none";

export function DiamondSellForm({ defaultTier }: { defaultTier?: DiamondTier | null }) {
  const demo = useDemoMode();
  const ownedByTier = ownedTiers(demo);
  const ownsAny = TIER_LIST.some((t) => ownedByTier[t.tier] > 0);
  const firstOwned = TIER_LIST.find((t) => ownedByTier[t.tier] > 0)?.tier ?? "green";
  // Open pre-selected to the just-won tier when one is passed (and the user owns it);
  // otherwise fall back to the first owned tier. The modal unmounts on close, so this
  // seed re-evaluates each time it opens.
  const initialTier = defaultTier && ownedByTier[defaultTier] > 0 ? defaultTier : firstOwned;
  const [tier, setTier] = useState<DiamondTier>(initialTier);
  const [price, setPrice] = useState("");
  const [listed, setListed] = useState(false);

  const priceNum = Number(price) || 0;
  const owned = ownedByTier[tier] > 0;
  const valid = owned && priceNum > 0;
  const t = TIERS[tier];
  const ac = (a: number) => `rgba(${t.rgb},${a})`;

  // USD-first: the demo listing price is typed in dollars.
  const summary = useMemo(
    () => (priceNum > 0 ? `$${priceNum.toLocaleString()}` : "—"),
    [priceNum]
  );

  const onList = () => {
    if (!valid) return;
    setListed(true);
  };

  return (
    <div className="mx-auto max-w-[560px]">
      <div className="space-y-5 rounded-2xl border border-ink-700 bg-ink-800 p-6">
        <div>
          <h2 className="text-lg font-extrabold text-white">List a collectible for sale</h2>
          <p className="mt-1 text-sm text-ink-400">
            Sell a rare diamond you&apos;ve won at a fixed dollar price.
          </p>
        </div>

        {/* Collection picker */}
        <div className="space-y-2">
          <label className="text-[13px] font-bold text-ink-200">Your collection</label>
          <div className="grid grid-cols-3 gap-2">
            {TIER_LIST.map((tm) => {
              const count = ownedByTier[tm.tier];
              const active = tm.tier === tier;
              const disabled = count === 0;
              return (
                <button
                  key={tm.tier}
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    setTier(tm.tier);
                    setListed(false);
                  }}
                  className="flex flex-col items-center gap-1.5 rounded-xl border bg-ink-900 px-2 py-3 transition disabled:opacity-40"
                  style={{
                    borderColor: active ? `rgba(${tm.rgb},0.6)` : "rgb(38,38,46)",
                    boxShadow: active ? `inset 0 0 22px rgba(${tm.rgb},0.12)` : "none",
                  }}
                >
                  <span style={{ color: `rgb(${tm.rgb})` }}>
                    <Gem size={26} fill="currentColor" />
                  </span>
                  <span className="text-[12px] font-bold text-white">{tm.short}</span>
                  <span className="text-[11px] font-semibold tabular-nums text-ink-400">
                    ×{count}
                  </span>
                </button>
              );
            })}
          </div>
          {!ownsAny && (
            <p className="text-[12px] text-ink-500">
              You don&apos;t own any diamonds yet — reveal one in The Vault.
            </p>
          )}
        </div>

        {/* Price */}
        <div className="space-y-2">
          <label htmlFor="sell-price" className="text-[13px] font-bold text-ink-200">
            Asking price
          </label>
          <div className="relative">
            <input
              id="sell-price"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={price}
              onChange={(e) => {
                setPrice(e.target.value);
                setListed(false);
              }}
              placeholder="0.00"
              className={`${INPUT_CLASS} pr-14`}
            />
            <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-ink-400">
              USD
            </span>
          </div>
        </div>

        {/* Summary */}
        <div className="space-y-2 rounded-xl bg-ink-900/60 px-4 py-3">
          <div className="flex items-center justify-between text-[13px]">
            <span className="text-ink-400">Listing</span>
            <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: ac(1) }}>
              <Gem size={14} fill="currentColor" />
              {t.label}
            </span>
          </div>
          <div className="flex items-center justify-between text-[13px]">
            <span className="text-ink-400">You receive</span>
            <span className="font-extrabold tabular-nums text-white">{summary}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={onList}
          disabled={!valid}
          className="inline-flex h-12 w-full items-center justify-center rounded-xl text-[15px] font-bold text-black transition active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
          style={{ background: `rgb(${t.rgb})`, boxShadow: `0 8px 24px -6px ${ac(0.5)}` }}
        >
          {listed ? "Listed ✓" : "List for sale"}
        </button>
        <p className="text-center text-[12px] text-ink-500">
          Fixed-price listing. You can cancel any time before it sells.
        </p>
      </div>
    </div>
  );
}
