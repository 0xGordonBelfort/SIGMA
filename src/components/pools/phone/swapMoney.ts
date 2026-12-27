// A swap, step by step, the same on both networks. With cash on one side it is the
// coin's own Buy or Sell. From one coin to another it is both, one after the other,
// so it pays both of their fees.
//
// Nothing of theirs is sold for a coin that cannot be bought, so that is asked first.
// What the sale really brought is read off the chain before the second half is sized by
// it; one that does not go through leaves it as cash, and says so.

import { tradeDiamonds, type TradeSide } from "@/components/token/phone/phoneTradeMath";
import type { TradeDone } from "@/components/token/phone/usePhoneTrade";
import { tradeFailureWords } from "@/lib/solana/describeTxError";
import { whyNot } from "./engine";
import { plain, units } from "./poolMath";
import { TooSmall, type Trades } from "./poolMoney";
import { HOMES, type PoolCoin } from "./types";

/** What is swapped for what. Null is the reader's cash: SOL, or ETH. */
export type SwapPair = { from: PoolCoin; to: PoolCoin | null } | { from: null; to: PoolCoin };

/** The coin it ends with: the one that is bought, or the one that is sold for cash. */
export const coinOf = (pair: SwapPair): PoolCoin => (pair.from ? (pair.to ?? pair.from) : pair.to);

export type SwapAsk = SwapPair & {
  /** What leaves, in its smallest units, and in dollars. */
  amount: bigint;
  usd: number;
  /** What one SOL, or one ETH, costs. */
  nativeUsd: number;
  /** What stays behind of what the first coin brings, for the network's own fees. */
  kept: bigint;
};

export type SwapEnd =
  | { ok: true; coin: PoolCoin; done: TradeDone }
  /** `cashUsd`: the first coin is cash by then, and this much of it can be swapped on. */
  | { ok: false; message: string; cashUsd?: number };

/** How much of what a sale is to bring the second coin is asked for with. */
const NEARLY = 0.98;

export async function swapBy(trades: Trades, ask: SwapAsk): Promise<SwapEnd> {
  const { usd, nativeUsd } = ask;
  const done = (coin: PoolCoin, side: TradeSide, id: string, usd: number, diamonds = tradeDiamonds(side, usd)): SwapEnd => ({
    ok: true,
    coin,
    done: { side, usd, id, sample: false, diamonds },
  });
  let id: string;
  try {
    if (!ask.from) return done(ask.to, "buy", await trades.buy(ask.to, ask.amount), usd);
    if (ask.to) {
      const brings = units((usd * NEARLY) / nativeUsd, HOMES[ask.to.home].decimals) - ask.kept;
      const no = brings > 0n ? await trades.refusal(ask.to, brings) : whyNot(new TooSmall());
      if (no) return { ok: false, message: `Nothing was swapped. ${no}` };
    }
    id = await trades.sell(ask.from, ask.amount);
  } catch (e) {
    return { ok: false, message: tradeFailureWords(e) };
  }
  const { from, to } = ask;
  if (!to) return done(from, "sell", id, usd);
  let cashUsd = 0;
  try {
    const { native, left } = await trades.moved(from, id);
    const over = left - trades.keep;
    const pays = native < over ? native : over;
    if (pays <= 0n) throw new TooSmall();
    cashUsd = plain(pays, HOMES[from.home].decimals) * nativeUsd;
    return done(to, "buy", await trades.buy(to, pays), cashUsd, tradeDiamonds("sell", usd) + tradeDiamonds("buy", cashUsd));
  } catch (e) {
    return { ok: false, cashUsd, message: `${from.ticker} was swapped for cash, but ${to.ticker} wasn't bought. ${whyNot(e)}` };
  }
}
