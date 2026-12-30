"use client";

// The Quick trades drawer: the founder's reference of 2026-12-23, "the quick
// buy menu short drawer at the bottom of the screen". It stands where the Buy
// bar stood: a bolt and "Quick trades", a gear, "Buy" with three amounts, the
// cash, and Close.
//
// QUICK BUY IS THE APP'S OWN SWITCH (src/lib/quickbuy.ts, the ⚡ panel's
// "Quick Buy"). The token page's bolt lights up while it is on, turns it on
// when tapped, and opens this drawer; with it on, Buy spends its amount at
// once, and with it off Buy opens the keypad screen. The gear opens the same ⚡
// panel the desktop has (TradeSettingsPanel), where the switch, that amount,
// slippage and the rest live, so it is turned off there.
//
// ONE TAP ON AN AMOUNT BUYS (quickTap.ts has the founder's words). The amount
// fills green as it goes. What is tapped is all it takes: a stock's fee is in
// it, as a coin's is.
//
// An amount the cash cannot cover is dimmed, as the reference dims $250
// beside $100.03.
//
// The drawer (QuickDrawer) and a line of amounts in it (QuickLine) are also a
// thesis market's, which has a line for Yes and one for No (MarketBuy), a
// perps market's, with one for Long and one for Short (features/perps/phone),
// and an NFT's (diamonds/phone/Buying.tsx).

import { useEffect, useState, type ReactNode } from "react";
import { Settings, Zap } from "lucide-react";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { QUICK_AMOUNTS, dollars } from "./phoneTradeMath";
import { usdFull } from "./phoneTokenMath";
import { stoppedBy, useQuickTap, type QuickTap } from "./quickTap";
import type { PhoneTrade, TradeDone } from "./usePhoneTrade";
import s from "./phoneTrade.module.css";

// The ⚡ panel is the desktop's, and only the gear needs it.
const settings = warmableLazy<typeof import("@/components/chrome/TradeSettingsPanel"), { onDone: () => void }>(
  () => import("@/components/chrome/TradeSettingsPanel"),
  (m) => m.TradeSettingsPanel
);
const TradeSettingsPanel = settings.Component;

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
  amounts = QUICK_AMOUNTS,
  of,
  way,
  busy,
  locked,
  over,
  onTap,
}: {
  name: string;
  /** Its amounts, where they are not the drawer's three. */
  amounts?: readonly number[];
  /** The side of a thesis market this line buys, in that side's colour. */
  of?: "Yes" | "No";
  /** The way a perps trade goes on this line, in its colour. */
  way?: "long" | "short";
  /** The amount on its way. */
  busy: number | null;
  /** Something is on its way, on this line or another. */
  locked: boolean;
  /** More than the cash covers. */
  over?: (amount: number) => boolean;
  onTap: (amount: number) => void;
}) {
  const does = way === "long" ? "Long" : way === "short" ? "Short" : "Buy";
  const what = of ? ` of ${of}` : "";
  return (
    <div className={cn(s.quickRow, of === "Yes" && s.quickYes, of === "No" && s.quickNo, way && s.quickWay, way === "short" && s.quickShort)}>
      <span className={s.quickSide}>{name}</span>
      <div className={s.quickChips}>
        {amounts.map((amount) => {
          const on = busy === amount;
          return (
            <button
              key={amount}
              type="button"
              className={cn(s.quickChip, on && s.quickChipOn)}
              aria-busy={on}
              aria-label={`${does} ${dollars(amount)}${what}`}
              disabled={!on && (locked || (over?.(amount) ?? false))}
              onClick={() => onTap(amount)}
            >
              {on ? "…" : dollars(amount)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** A token bought for a preset amount. `amount` is all it takes. */
export function useQuickBuying(trade: PhoneTrade, slippagePct: number, onDone: (done: TradeDone) => void): QuickTap<number> {
  return useQuickTap(async (amount) => {
    if (stoppedBy(trade.gate("buy"))) return;
    if (over(trade, amount)) {
      toast(`That's more than the ${usdFull(trade.availableUsd ?? 0)} you have.`);
      return;
    }
    const out = await trade.buy(amount, { slippagePct });
    if (out.status === "done") onDone(out.done);
    else if (out.status === "pending" || out.status === "refused") toast(out.message);
  });
}

/** More than the cash covers. A sample token and a practice run spend none. */
const over = (trade: PhoneTrade, amount: number) => !trade.practice && trade.availableUsd !== null && amount > trade.availableUsd;

export function QuickTrades({ trade, buying, onClose }: { trade: PhoneTrade; buying: QuickTap<number>; onClose: () => void }) {
  return (
    <QuickDrawer cash={trade.availableUsd} onClose={onClose}>
      <QuickLine name="Buy" busy={buying.busy} locked={buying.busy !== null} over={(amount) => over(trade, amount)} onTap={buying.tap} />
    </QuickDrawer>
  );
}
