// Is the price a trade was just given any good?
//
// ══════════════════════════════════════════════════════════════════════════
//  A RAIL'S OWN WORD, HELD AGAINST SOMEBODY ELSE'S
// ══════════════════════════════════════════════════════════════════════════
// Founder, 2026-12-29: there have to be "multiple ways to verify price before
// they transact". A rail says what an order brings and, in the same breath, what
// that is worth, and everything after it (the floor, the trial run) only keeps it
// to its word. So the word is held against the market before anything is built,
// for a purchase and for a sale:
//
//   a stock   order books, price feeds and the company's own share price
//             (stocks/stockCheck.ts). Nobody to confirm it: no trade.
//   a coin    the market feed its page is drawn from. A coin minutes old moves by
//             a third while its page loads, so only a trade that keeps less than
//             half of its worth is turned away; and a feed that knows nothing
//             stops nothing, because for most new coins there is no second one.
//             The ceiling on what the rail itself admits to (router.ts) stands
//             in front of both.
//   SOL, ETH  what a network is paid in, and what the app itself turns dollars
//             into on the way to a coin (conversion.ts). Everybody prices these,
//             so a few percent off is already wrong, and nobody to confirm it
//             means that something is wrong with us.
//
// Reading starts when this is called, so it runs beside the routing and costs a
// trade next to no time of its own.

import { isNativeCoin } from "@/lib/execution/conversion";
import type { OrderSide } from "@/lib/execution/orderSide";
import { priceRefused, type Refused } from "@/lib/execution/refusal";
import type { FeeChain } from "@/lib/launchpad/fees";
import { fetchNativeUsd } from "@/lib/launchpad/solUsdOracle";
import { marketPrice } from "@/lib/marketTokens/figures";
import { checkStockPrice, readStockSources, routePerShareUsd } from "@/lib/stocks/stockCheck";
import { stockTokenFor } from "@/lib/stocks/spotEquities";
import { sharesPerToken } from "@/lib/stocks/stockShares";
import type { SigmaChain } from "@/lib/wallets/chains";

/** What a coin's trade has to keep of its worth, by the feed. */
const LEAST_KEPT = 0.5;

/** The networks whose own coin the app has a price of, by the name it is kept
 *  under: ETH is ETH on every one of them. */
const NATIVE: Partial<Record<SigmaChain, FeeChain>> = {
  solana: "solana",
  robinhood: "robinhood",
  base: "robinhood",
  ethereum: "robinhood",
};
/** What a trade of one may lose to the nearest price anybody gives: this share of
 *  it, or this much of a small one, where the way there costs the same whatever
 *  the size. */
const NATIVE_LOSS = 0.03;
const NATIVE_LOSS_USD = 0.1;
/** What an order needs to fill at all while the price stands still, in bps. */
const LEAST_ROOM = 50;

export type Fill = {
  /** The dollars on the other side, before Sigma's fee. */
  usdMicro: bigint;
  /** So many of the coin, or the stock, as its chain counts them. */
  raw: bigint;
  decimals: number;
};

export type PriceVerdict =
  | {
      ok: true;
      /** What the order may still lose against this quote before the price is no
       *  good after all. Null: whatever it was going to allow. */
      roomBps: number | null;
    }
  | { ok: false; no: Refused };

export function priceCheck(of: {
  chain: SigmaChain;
  token: string;
  side: OrderSide;
}): (fill: Fill) => Promise<PriceVerdict> {
  const { side } = of;

  const stock = stockTokenFor(of.chain, of.token);
  if (stock) {
    void readStockSources(stock.chain, stock.address); // the judge below shares its answers
    const counting = sharesPerToken(stock.chain);
    return async ({ usdMicro, raw, decimals }) => {
      const verdict = await checkStockPrice({
        chain: stock.chain,
        address: stock.address,
        side,
        routePerShareUsd: routePerShareUsd({
          usd: Number(usdMicro) / 1e6,
          tokensRaw: raw,
          decimals,
          sharesPerToken: (await counting)(stock.address),
        }),
      });
      return verdict.ok
        ? { ok: true, roomBps: verdict.against.roomBps }
        : { ok: false, no: priceRefused(verdict.reason === "TOO_FAR", side) };
    };
  }

  const native = isNativeCoin(of.chain, of.token) ? NATIVE[of.chain] : undefined;
  if (native) {
    const said = Promise.all([fetchNativeUsd(native).catch(() => null), marketPrice(of.chain, of.token)]);
    return async ({ usdMicro, raw, decimals }) => {
      const prices = (await said).filter((usd) => usd !== null);
      if (prices.length === 0) return { ok: false, no: priceRefused(false, side) };
      const dollars = Number(usdMicro) / 1e6;
      const coins = Number(raw) / 10 ** decimals;
      const lost = Math.min(...prices.map((usd) => (side === "sell" ? usd * coins - dollars : dollars - usd * coins)));
      const left = Math.max(dollars * NATIVE_LOSS, NATIVE_LOSS_USD) - lost;
      if (left >= 0) return { ok: true, roomBps: Math.max(LEAST_ROOM, Math.floor((left / dollars) * 10_000)) };
      console.warn(`[price-check] ${side} ${of.chain}'s own coin: $${dollars} against ${coins}, by ${prices.join(" and ")}`);
      return { ok: false, no: priceRefused(true, side) };
    };
  }

  const reading = marketPrice(of.chain, of.token);
  return async ({ usdMicro, raw, decimals }) => {
    const usd = await reading;
    if (usd === null) return { ok: true, roomBps: null };
    const worth = (usd * Number(raw)) / 10 ** decimals;
    const dollars = Number(usdMicro) / 1e6;
    const kept = side === "sell" ? dollars / worth : worth / dollars;
    if (kept >= LEAST_KEPT) return { ok: true, roomBps: null };
    console.warn(
      `[price-check] ${side} ${of.chain}:${of.token}: $${dollars} against ${raw} worth $${worth} on the market`
    );
    return { ok: false, no: priceRefused(true, side) };
  };
}
