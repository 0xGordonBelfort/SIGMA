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
//
// The drawer (QuickDrawer) and a line of amounts in it (QuickLine) are also a
// thesis market's, which has a line for Yes and one for No (MarketBuy), a
// perps market's, with one for Long and one for Short (features/perps/phone),
// and an NFT's (diamonds/phone/Buying.tsx).

import { useCallback, useEffect, useState, type ReactNode } from "react";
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
export const ARM_MS = 5_000;

/** The drawer: the bolt and its gear, the lines it is given, the cash, Close. */
export function QuickDrawer({
  cash,
  chip,
  closeWords = "Close",
  onClose,
  children,
}: {
  cash: number | null;
  /** Beside its title: a perps market's leverage. */
  chip?: ReactNode;
  closeWords?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => {
    void settings.warm();
  }, []);
  return (
    <>
      <div className={s.quick} role="region" aria-label="Quick trades">
        <div className={s.quickHead}>
          <Zap size={16} strokeWidth={0} fill="currentColor" aria-hidden="true" />
          <span className={s.quickTitle}>Quick trades</span>
          {chip}
          <button type="button" className={s.quickGear} aria-label="Quick Buy settings" aria-haspopup="dialog" onClick={() => setSettingsOpen(true)}>
            <Settings size={18} strokeWidth={2.2} />
          </button>
        </div>
        {children}
        <div className={s.quickCash}>Cash {cash == null ? "—" : usdFull(cash)}</div>
        <button type="button" className={s.quickClose} onClick={onClose}>
          {closeWords}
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

/** One line of it: what is bought, and the three amounts. */
export function QuickLine({
  name,
  wide = false,
  amounts = QUICK_AMOUNTS,
  of,
  way,
  armed,
  reads,
  busy,
  doing = "…",
  locked,
  over,
  onTap,
}: {
  name: string;
  /** Its name says how many as well, in two figures ("Buy 49"). */
  wide?: boolean;
  /** Its amounts, where they are not the drawer's three. */
  amounts?: readonly number[];
  /** The side of a thesis market this line buys, in that side's colour. */
  of?: "Yes" | "No";
  /** The way a perps trade goes on this line, in its colour. */
  way?: "long" | "short";
  /** The amount waiting for its second tap, and what it reads meanwhile when
   *  that is not the amount itself (a stock's all-in total). */
  armed: number | null;
  reads?: string;
  /** The amount on its way, and what it reads meanwhile. */
  busy: number | null;
  doing?: string;
  /** Something is on its way, on this line or another. */
  locked: boolean;
  /** More than the cash covers. */
  over?: (amount: number) => boolean;
  onTap: (amount: number) => void;
}) {
  const does = way === "long" ? "Long" : way === "short" ? "Short" : "Buy";
  const what = of ? ` of ${of}` : "";
  return (
    <div className={cn(s.quickRow, of === "Yes" && s.quickYes, of === "No" && s.quickNo, way && s.quickWay, way === "short" && s.quickShort, wide && s.quickWide)}>
      <span className={s.quickSide}>{name}</span>
      <div className={s.quickChips}>
        {amounts.map((amount) => {
          const on = armed === amount;
          return (
            <button
              key={amount}
              type="button"
              className={cn(s.quickChip, on && s.quickChipArmed)}
              aria-pressed={on}
              aria-label={on ? `${does} ${dollars(amount)}${what}: tap again to confirm` : `${does} ${dollars(amount)}${what}`}
              disabled={locked || (over?.(amount) ?? false)}
              onClick={() => onTap(amount)}
            >
              {busy === amount ? doing : on && reads ? reads : dollars(amount)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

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
  const isStock = trade.kind === "stock";

  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(null), isStock ? STOCK_ARM_MS : ARM_MS);
    return () => window.clearTimeout(t);
  }, [armed, isStock]);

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
      setBusy(null);
      // Said even where this drawer was closed meanwhile: the trade went on.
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
    <QuickDrawer cash={cash} onClose={onClose}>
      <QuickLine
        name="Buy"
        armed={armed?.amount ?? null}
        reads={armed?.totalMicro != null ? microMoney(armed.totalMicro) : undefined}
        busy={busy}
        locked={busy !== null}
        // A demo token's sample fill spends nothing, and neither does a
        // practice run, so cash dims nothing there.
        over={(amount) => trade.kind !== "demo" && !trade.practice && cash != null && amount > cash}
        onTap={(amount) => void tap(amount)}
      />
    </QuickDrawer>
  );
}
