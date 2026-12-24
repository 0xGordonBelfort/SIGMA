"use client";

// How a side of a market is bought from its page: the token page's own Buy bar,
// with its bolt, and its Quick trades drawer.
//
// Founder, 2026-12-24, of the market's page: "at the bottom of the trade screen
// it replicates the wide[r] buy/ trade button and has the lightning quick buy
// drawer button. If the quick buy button is activated you see the yes and no
// options and if the quick buy is turned off you see the wider green button
// that takes you [to] the screen where you decide how much you want to trad[e]
// and the user can pick yes or no on that screen. And then slide to buy".
//
//   the bolt      the wide green Buy. It opens the amount screen (BuyKeypad),
//   is dark       where Yes or No is picked, and a slide buys.
//   it glows      Yes and No in its place, each at its price. One of them fires
//                 the amount preset in Quick Buy, the rule he gave the bolt the
//                 same day for a limit order: "it's just a green ... button that
//                 fires the amount the[y] have preset in the quick buy drawer".
//   the bolt      turns Quick Buy on when it is off, and opens the drawer: three
//   itself        amounts of Yes, three of No. The gear there holds the switch
//                 that turns it off, as on the token page. It is one switch for
//                 the whole app (src/lib/quickbuy.ts).
//
// EVERY QUICK AMOUNT TAKES TWO TAPS, as every bolt in the app does: the first
// arms it (the button fills, and says what it will spend), the second, on the
// same button, buys. An armed amount lapses on its own.

import { useCallback, useEffect, useRef, useState } from "react";
import { Zap } from "lucide-react";
import type { QuickBuyState } from "@/lib/quickbuy";
import type { LiveThesisMarket } from "@/lib/thesis/market";
import { cn } from "@/lib/utils";
import { dollars } from "./phoneTradeMath";
import { ARM_MS, QuickDrawer, QuickLine } from "./QuickTrades";
import { cents, type MarketSide } from "./tabMath";
import p from "./phoneToken.module.css";
import t from "./phoneTrade.module.css";
import x from "./tokenTabs.module.css";

interface QuickPick {
  side: MarketSide;
  usd: number;
  /** Which of the two it was tapped on: the bar's buttons or the drawer's. */
  from: "bar" | "drawer";
}

export interface QuickSides {
  armed: QuickPick | null;
  busy: QuickPick | null;
  tap: (pick: QuickPick) => void;
}

/** The two taps, for the bar and the drawer alike. */
export function useQuickSides(buy: (side: MarketSide, usd: number) => Promise<boolean>): QuickSides {
  const [armed, setArmed] = useState<QuickPick | null>(null);
  const [busy, setBusy] = useState<QuickPick | null>(null);
  useEffect(() => {
    if (!armed) return;
    const id = window.setTimeout(() => setArmed(null), ARM_MS);
    return () => window.clearTimeout(id);
  }, [armed]);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const tap = useCallback(
    (pick: QuickPick) => {
      if (busy) return;
      if (armed?.side !== pick.side || armed.usd !== pick.usd || armed.from !== pick.from) {
        setArmed(pick);
        return;
      }
      setArmed(null);
      setBusy(pick);
      void buy(pick.side, pick.usd).finally(() => {
        if (alive.current) setBusy(null);
      });
    },
    [armed, busy, buy]
  );
  return { armed, busy, tap };
}

export function MarketBar({
  market,
  quick,
  usd,
  sides,
  closed = false,
  onBuy,
  onBolt,
}: {
  market: Pick<LiveThesisMarket, "sides">;
  quick: Pick<QuickBuyState, "on">;
  /** What a tap on a side spends while the bolt glows. */
  usd: number;
  sides: QuickSides;
  /** It takes no more trades. */
  closed?: boolean;
  /** The amount screen. */
  onBuy: () => void;
  /** The drawer. */
  onBolt: () => void;
}) {
  if (closed) {
    return (
      <div className={p.buyRow}>
        <p className={x.shut}>Closed</p>
      </div>
    );
  }
  return (
    <div className={p.buyRow}>
      {quick.on ? (
        market.sides.map((side) => {
          const is = (o: QuickPick | null) => o?.from === "bar" && o.side === side.label;
          const armed = is(sides.armed);
          const busy = is(sides.busy);
          return (
            <button
              key={side.id}
              type="button"
              className={cn(x.side, "tabular-nums", side.label === "Yes" ? x.sideYes : x.sideNo, (armed || busy) && x.sideArmed)}
              aria-pressed={armed}
              aria-label={
                armed ? `Buy ${dollars(usd)} of ${side.label}: tap again to confirm` : `${side.label} at ${cents(side.price)} a share: buy ${dollars(usd)}`
              }
              disabled={sides.busy !== null}
              onClick={() => sides.tap({ side: side.label, usd, from: "bar" })}
            >
              {busy ? "…" : armed ? `Buy ${dollars(usd)}` : `${side.label} ${cents(side.price)}`}
            </button>
          );
        })
      ) : (
        <button type="button" className={p.buy} onClick={onBuy}>
          Buy
        </button>
      )}
      <button type="button" className={cn(p.bolt, quick.on && t.boltOn)} aria-label="Quick trades" aria-pressed={quick.on} onClick={onBolt}>
        <Zap size={20} strokeWidth={0} fill="currentColor" />
      </button>
    </div>
  );
}

/** The bolt's drawer, with a line for each side. */
export function MarketQuick({
  market,
  sides,
  cash,
  onClose,
}: {
  market: Pick<LiveThesisMarket, "sides">;
  sides: QuickSides;
  cash: number | null;
  onClose: () => void;
}) {
  return (
    <QuickDrawer cash={cash} onClose={onClose}>
      {market.sides.map((side) => {
        const at = (o: QuickPick | null) => (o?.from === "drawer" && o.side === side.label ? o.usd : null);
        return (
          <QuickLine
            key={side.id}
            name={`${side.label} ${cents(side.price)}`}
            of={side.label}
            armed={at(sides.armed)}
            busy={at(sides.busy)}
            locked={sides.busy !== null}
            onTap={(usd) => sides.tap({ side: side.label, usd, from: "drawer" })}
          />
        );
      })}
    </QuickDrawer>
  );
}
