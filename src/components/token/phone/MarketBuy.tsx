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
//   it glows      Yes and No in its place, each at its price. One tap on one of
//                 them buys the amount preset in Quick Buy, the rule the bolt was
//                 given the same day for a limit order: "it's just a green ...
//                 button that fires the amount the[y] have preset in the quick
//                 buy drawer".
//   the bolt      turns Quick Buy on when it is off, and opens the drawer: three
//   itself        amounts of Yes, three of No. The gear there holds the switch
//                 that turns it off, as on the token page. It is one switch for
//                 the whole app (src/lib/quickbuy.ts).
//
// An amount in it takes one tap too (quickTap.ts), and what is on its way is filled.

import { Zap } from "lucide-react";
import type { QuickBuyState } from "@/lib/quickbuy";
import type { LiveThesisMarket } from "@/lib/thesis/market";
import { cn } from "@/lib/utils";
import { dollars } from "./phoneTradeMath";
import { QuickDrawer, QuickLine } from "./QuickTrades";
import { useQuickTap, type QuickTap } from "./quickTap";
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

export type QuickSides = QuickTap<QuickPick>;

/** Both sides, for the bar and the drawer alike. */
export function useQuickSides(buy: (side: MarketSide, usd: number) => Promise<boolean>): QuickSides {
  return useQuickTap<QuickPick>(async ({ side, usd }) => {
    await buy(side, usd);
  });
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
          const busy = sides.busy?.from === "bar" && sides.busy.side === side.label;
          return (
            <button
              key={side.id}
              type="button"
              className={cn(x.side, "tabular-nums", side.label === "Yes" ? x.sideYes : x.sideNo, busy && x.sideOn)}
              aria-busy={busy}
              aria-label={`Buy ${dollars(usd)} of ${side.label} at ${cents(side.price)} a share`}
              disabled={sides.busy !== null && !busy}
              onClick={() => sides.tap({ side: side.label, usd, from: "bar" })}
            >
              {busy ? "Buying…" : `${side.label} ${cents(side.price)}`}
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
      {market.sides.map((side) => (
        <QuickLine
          key={side.id}
          name={`${side.label} ${cents(side.price)}`}
          of={side.label}
          busy={sides.busy?.from === "drawer" && sides.busy.side === side.label ? sides.busy.usd : null}
          locked={sides.busy !== null}
          onTap={(usd) => sides.tap({ side: side.label, usd, from: "drawer" })}
        />
      ))}
    </QuickDrawer>
  );
}
