"use client";

// The Quick trades drawer: the founder's reference of 2026-12-23, "the quick
// buy menu short drawer at the bottom of the screen". It stands where the Buy
// bar stood: a bolt and "Quick trades", a gear, "Buy" with three amounts, the
// cash, and Close.
//
// QUICK BUY IS THE APP'S OWN SWITCH (src/lib/quickbuy.ts, the ⚡ panel's
// "Quick Buy"). The token page's bolt lights up while it is on, turns it on
// when tapped, and opens this drawer; with it on, Buy opens this drawer too,
// and with it off Buy opens the keypad screen. The gear opens the same ⚡
// panel the desktop has (TradeSettingsPanel), where the switch, slippage and
// the rest live, so it is turned off there.
//
// AN AMOUNT TAKES TWO TAPS, as every bolt in the app does: the first arms the
// amount (it fills green), the second, on the same amount, buys. An armed
// amount lapses on its own. A registry stock's first tap is its pricing run
// (nothing locked), and the armed amount then reads the all-in total the
// second tap spends; a quote above that total is never signed.
//
// An amount the cash cannot cover is dimmed, as the reference dims $250
// beside $100.03.

import { useCallback, useEffect, useRef, useState } from "react";
import { Settings, Zap } from "lucide-react";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { useQuickBuy } from "@/lib/quickbuy";
import { STOCK_ARM_MS, microMoney } from "@/lib/stocks/stockBuyCopy";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { QUICK_AMOUNTS, dollars } from "./phoneTradeMath";
import { usdFull } from "./phoneTokenMath";
import type { PhoneTrade, TradeDone } from "./usePhoneTrade";
import s from "./phoneTrade.module.css";

// The ⚡ panel is the desktop's, and only the gear needs it.
const settings = warmableLazy<typeof import("@/components/chrome/TradeSettingsPanel"), { onDone: () => void }>(
  () => import("@/components/chrome/TradeSettingsPanel"),
  (m) => m.TradeSettingsPanel
);
const TradeSettingsPanel = settings.Component;

/** How long an armed amount waits for its second tap (the DEX screener row's). */
const ARM_MS = 5_000;

export function QuickTrades({
  trade,
  onClose,
  onDone,
}: {
  trade: PhoneTrade;
  onClose: () => void;
  onDone: (done: TradeDone) => void;
}) {
  const quick = useQuickBuy();
  const [armed, setArmed] = useState<{ amount: number; totalMicro: bigint | null } | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const isStock = trade.kind === "stock";

  useEffect(() => {
    void settings.warm();
  }, []);
  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(null), isStock ? STOCK_ARM_MS : ARM_MS);
    return () => window.clearTimeout(t);
  }, [armed, isStock]);

  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const tap = useCallback(
    async (amount: number) => {
      if (busy !== null) return;
      const gate = trade.gate("buy");
      if (gate) {
        if (gate.act) gate.act();
        else toast(gate.notice ?? gate.label);
        return;
      }
      const slippagePct = quick.maxSlippagePct;
      const second = armed?.amount === amount;
      // First tap, anything but a stock: arm, and wait for the second.
      if (!second && !isStock) {
        setArmed({ amount, totalMicro: null });
        return;
      }
      setBusy(amount);
      const out = await trade.buy(amount, {
        slippagePct,
        ...(second && armed?.totalMicro != null ? { confirmTotalMicro: armed.totalMicro } : {}),
      });
      if (!alive.current) return;
      setBusy(null);
      if (out.status === "priced") {
        setArmed({ amount, totalMicro: out.totalMicro });
        return;
      }
      setArmed(null);
      if (out.status === "done") onDone(out.done);
      else if (out.status === "pending" || out.status === "refused") toast(out.message);
    },
    [busy, trade, quick.maxSlippagePct, armed, isStock, onDone]
  );

  const cash = trade.availableUsd;
  return (
    <>
      <div className={s.quick} role="region" aria-label="Quick trades">
        <div className={s.quickHead}>
          <Zap size={16} strokeWidth={0} fill="currentColor" aria-hidden="true" />
          <span className={s.quickTitle}>Quick trades</span>
          <button type="button" className={s.quickGear} aria-label="Quick Buy settings" aria-haspopup="dialog" onClick={() => setSettingsOpen(true)}>
            <Settings size={18} strokeWidth={2.2} />
          </button>
        </div>
        <div className={s.quickRow}>
          <span className={s.quickSide}>Buy</span>
          <div className={s.quickChips}>
            {QUICK_AMOUNTS.map((amount) => {
              const on = armed?.amount === amount;
              return (
                <button
                  key={amount}
                  type="button"
                  className={cn(s.quickChip, on && s.quickChipArmed)}
                  aria-pressed={on}
                  aria-label={on ? `Buy ${dollars(amount)}: tap again to confirm` : `Buy ${dollars(amount)}`}
                  // A demo token's sample fill spends nothing, and neither does a
                  // practice run, so cash dims nothing there.
                  disabled={busy !== null || (trade.kind !== "demo" && !trade.practice && cash != null && amount > cash)}
                  onClick={() => void tap(amount)}
                >
                  {busy === amount ? "…" : on && armed.totalMicro != null ? microMoney(armed.totalMicro) : dollars(amount)}
                </button>
              );
            })}
          </div>
        </div>
        <div className={s.quickCash}>Cash {cash == null ? "—" : usdFull(cash)}</div>
        <button type="button" className={s.quickClose} onClick={onClose}>
          Close
        </button>
      </div>
      {settingsOpen ? (
        <>
          <div className={s.settingsScrim} onClick={() => setSettingsOpen(false)} aria-hidden="true" />
          <div className={s.settings} role="dialog" aria-modal="true" aria-label="Quick Buy settings">
            <TradeSettingsPanel onDone={() => setSettingsOpen(false)} />
          </div>
        </>
      ) : null}
    </>
  );
}
