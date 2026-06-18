"use client";

// DiamondSellForm — the Sell tab of the Diamond Exchange. Lists diamonds from the
// viewer's balance at a fixed SOL price. Frontend only: validation + derived
// per-diamond price are live, but "List for sale" is product-gated (listings +
// settlement TBD) and just flashes a confirmation.
import { useMemo, useState } from "react";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { formatCount } from "@/lib/streams/format";
import { formatSol, formatSolEach } from "@/lib/diamonds/format";

const QUICK_PICKS = [100, 500, 1000, 5000];
const INPUT_CLASS =
  "h-11 w-full rounded-xl border border-ink-600 bg-ink-900 px-3.5 text-sm font-semibold tabular-nums text-white placeholder:text-ink-500 transition focus:border-white focus:outline-none";

export function DiamondSellForm({ balance }: { balance: number }) {
  const [amount, setAmount] = useState("");
  const [price, setPrice] = useState("");
  const [listed, setListed] = useState(false);

  const amountNum = Math.floor(Number(amount) || 0);
  const priceNum = Number(price) || 0;
  const overBalance = amountNum > balance;
  const valid = amountNum > 0 && !overBalance && priceNum > 0;
  const perDiamond = useMemo(
    () => (amountNum > 0 && priceNum > 0 ? priceNum / amountNum : 0),
    [amountNum, priceNum]
  );

  const setAmt = (n: number) => {
    setAmount(String(Math.min(n, balance)));
    setListed(false);
  };

  const onList = () => {
    if (!valid) return;
    // Real listing creation is product-gated; preview confirms locally.
    setListed(true);
  };

  return (
    <div className="mx-auto max-w-[560px]">
      <div className="space-y-5 rounded-2xl border border-ink-700 bg-ink-800 p-6">
        <div>
          <h2 className="text-lg font-extrabold text-white">List diamonds for sale</h2>
          <p className="mt-1 text-sm text-ink-400">
            Sell from your balance at a fixed price in SOL.
          </p>
        </div>

        {/* Amount */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="sell-amount" className="text-[13px] font-bold text-ink-200">
              Amount to list
            </label>
            <span className="inline-flex items-center gap-1 text-[12px] font-semibold tabular-nums text-ink-400">
              Available
              <span className="text-green-300">
                <DiamondGlyph size={12} glow={false} />
              </span>
              {formatCount(balance)}
            </span>
          </div>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-green-300">
              <DiamondGlyph size={16} glow={false} />
            </span>
            <input
              id="sell-amount"
              type="number"
              inputMode="numeric"
              min={0}
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                setListed(false);
              }}
              placeholder="0"
              className={`${INPUT_CLASS} pl-9 pr-16`}
            />
            <button
              type="button"
              onClick={() => setAmt(balance)}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md px-2 py-1 text-[11px] font-bold uppercase text-green-300 transition hover:bg-green-400/10"
            >
              Max
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_PICKS.filter((n) => n <= balance).map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setAmt(n)}
                className="rounded-lg border border-ink-700 bg-ink-900 px-2.5 py-1 text-[12px] font-semibold tabular-nums text-ink-200 transition hover:border-ink-600 hover:text-white"
              >
                {formatCount(n)}
              </button>
            ))}
          </div>
          {overBalance && (
            <p className="text-[12px] font-medium text-rose-300">
              You only have {balance.toLocaleString()} diamonds.
            </p>
          )}
        </div>

        {/* Price */}
        <div className="space-y-2">
          <label htmlFor="sell-price" className="text-[13px] font-bold text-ink-200">
            Asking price (total)
          </label>
          <div className="relative">
            <input
              id="sell-price"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.001"
              value={price}
              onChange={(e) => {
                setPrice(e.target.value);
                setListed(false);
              }}
              placeholder="0.00"
              className={`${INPUT_CLASS} pr-14`}
            />
            <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-ink-400">
              SOL
            </span>
          </div>
        </div>

        {/* Summary */}
        <div className="space-y-2 rounded-xl bg-ink-900/60 px-4 py-3">
          <div className="flex items-center justify-between text-[13px]">
            <span className="text-ink-400">Price per diamond</span>
            <span className="font-semibold tabular-nums text-white">
              {perDiamond > 0 ? `${formatSolEach(perDiamond)} SOL` : "—"}
            </span>
          </div>
          <div className="flex items-center justify-between text-[13px]">
            <span className="text-ink-400">You receive</span>
            <span className="font-extrabold tabular-nums text-white">
              {priceNum > 0 ? `${formatSol(priceNum)} SOL` : "—"}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={onList}
          disabled={!valid}
          className="inline-flex h-12 w-full items-center justify-center rounded-xl bg-green-400/15 text-[15px] font-bold text-green-200 ring-1 ring-inset ring-green-400/35 transition hover:bg-green-400/25 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-300"
        >
          {listed ? "Listed ✓" : "List for sale"}
        </button>
        <p className="text-center text-[12px] text-ink-500">
          Fixed-price listing · settled in SOL. You can cancel any time before it
          sells.
        </p>
      </div>
    </div>
  );
}
