// npx tsx --tsconfig tsconfig.json src/components/pools/phone/stockSwap.check.ts
//
// A stock on Swap: the sums on screen, and how each end of its Buy and Sell is told.

import assert from "node:assert/strict";
import type { TradeOutcome } from "@/components/token/phone/usePhoneTrade";
import { plain, swapOf, units, withHeld } from "./poolMath";
import { coinsFor } from "./payWith";
import { pretendTrades } from "./pretendPool";
import { stockSides, stockSwap } from "./stockSwap";
import { swapBy, type SwapAsk } from "./swapMoney";
import { HOMES, type PoolCoin } from "./types";

let ran = 0;
const check = async (name: string, run: () => void | Promise<void>) => {
  await run();
  ran++;
  console.log(`  ok  ${name}`);
};
/** The same, to a hundred-thousandth or to the last place it is counted to. */
const near = (a: number, b: number, decimals: number) => assert.ok(Math.abs(a - b) <= Math.max(1e-5 * Math.abs(b), 10 ** -decimals), `${a} against ${b}`);

const stock = (ticker: string, home: "solana" | "robinhood", priceUsd: number | null, feeBps: number) => ({ key: ticker, home, ticker, stock: { address: ticker }, priceUsd, feeBps, held: null }) as unknown as PoolCoin;
const NVDAX = stock("NVDAX", "solana", 135.4, 70);
const CRCL = stock("CRCL", "robinhood", 44.13, 50);
const buys = (coin: PoolCoin, usd: number): SwapAsk => ({ from: null, to: coin, amount: units(usd, HOMES[coin.home].decimals), usd, nativeUsd: 1, kept: 0n });
const sells = (coin: PoolCoin, usd: number, share: number | null = null): SwapAsk => ({ from: coin, to: null, amount: units(usd / (coin.priceUsd ?? 1), HOMES[coin.home].coinDecimals), usd, share, nativeUsd: 1, kept: 0n });

/** The token page's own Buy and Sell, and what was asked of it. */
function trading(answer: TradeOutcome, more: Partial<Parameters<typeof stockSwap>[1]> = {}) {
  const asked: unknown[] = [];
  const trade: Parameters<typeof stockSwap>[1] = {
    availableUsd: 300,
    heldUsd: 120,
    buyOnly: false,
    gate: (side) => ({ label: `gate ${side}` }),
    deposit: () => asked.push("deposit"),
    buy: async (usd) => (asked.push(["buy", usd]), answer),
    sell: async (sizing) => (asked.push(["sell", sizing]), answer),
    ...more,
  };
  return { trade, asked };
}
const done = (side: "buy" | "sell", usd: number): TradeOutcome => ({ status: "done", done: { side, usd, id: "id", diamonds: 3 } });

async function main() {
  await check("dollars are worth shares at the market's price, less the fee, at any size", () => {
    for (const coin of [NVDAX, CRCL]) {
      const { decimals, coinDecimals } = HOMES[coin.home];
      const sides = stockSides(coin);
      assert.ok(sides && coin.priceUsd);
      const kept = 1 - coin.feeBps / 10_000;
      for (const usd of [2, 50, 999.99, 250_000]) {
        near(plain(swapOf(null, sides, units(usd, decimals)), coinDecimals), (usd * kept) / coin.priceUsd, coinDecimals);
        near(plain(swapOf(sides, null, units(usd / coin.priceUsd, coinDecimals)), decimals), usd * kept, coinDecimals - 3);
      }
    }
  });

  await check("without a price there is nothing to work out, and nothing to slide", () => {
    for (const priceUsd of [null, 0, -1, Number.NaN]) assert.equal(stockSides(stock("NVDAX", "solana", priceUsd, 70)), null);
  });

  await check("a practice run buys and sells it, and earns a stock's diamonds", async () => {
    const trades = pretendTrades((coin) => stockSides(coin), units(1_000, 9));
    const bought = await swapBy(trades, buys(NVDAX, 50));
    assert.ok(bought.ok);
    assert.deepEqual([bought.done.side, bought.done.usd, bought.done.diamonds], ["buy", 50, 10]);
    const sold = await swapBy(trades, sells(NVDAX, 49.64));
    assert.ok(sold.ok);
    assert.deepEqual([sold.done.side, sold.done.usd, sold.done.diamonds], ["sell", 49.64, 9]);
  });

  await check("cash for a stock is its own Buy, in dollars, and nothing is sold", async () => {
    const { trade, asked } = trading(done("buy", 50));
    const engine = stockSwap(NVDAX, trade, true);
    assert.deepEqual([engine.cashUsd, engine.heldUsd, engine.gate?.label], [300, 120, "gate buy"]);
    assert.deepEqual(await engine.swap(buys(NVDAX, 50)), { ok: true, coin: NVDAX, done: { side: "buy", usd: 50, id: "id", diamonds: 3 } });
    assert.deepEqual(asked, [["buy", 50]]);
  });

  await check("a stock for cash is its own Sell: by the share that was picked, or by the dollars typed", async () => {
    const { trade, asked } = trading(done("sell", 60));
    const engine = stockSwap(NVDAX, trade, false);
    assert.equal(engine.gate?.label, "gate sell");
    assert.ok((await engine.swap(sells(NVDAX, 60, 50))).ok);
    assert.ok((await engine.swap(sells(NVDAX, 120, 100))).ok);
    assert.ok((await engine.swap(sells(NVDAX, 30))).ok);
    assert.deepEqual(asked, [["sell", { pct: 50 }], ["sell", { pct: 100 }], ["sell", { usd: 30 }]]);
  });

  await check("one that can only be bought is known by it, whichever way round it stands", () => {
    for (const buys of [true, false]) {
      assert.equal(stockSwap(CRCL, trading(done("buy", 1), { buyOnly: true }).trade, buys).oneWay, true);
      assert.equal(stockSwap(NVDAX, trading(done("buy", 1)).trade, buys).oneWay, false);
    }
  });

  await check("what is held of it is what its own Sell says, and all of that is all of it", () => {
    const has = withHeld(NVDAX, 120);
    assert.equal(has.held, units(120 / 135.4, 6));
    assert.equal(coinsFor(has, 120), has.held);
    assert.equal(coinsFor(has, 60), units(60 / 135.4, 6));
    assert.deepEqual([withHeld(NVDAX, 0).held, withHeld(NVDAX, null).held, withHeld(stock("NVDAX", "solana", null, 70), 120).held], [0n, null, null]);
  });

  await check("every other end: what is said, and when a second one must not follow", async () => {
    const ends: [TradeOutcome, { message: string; sent: boolean | undefined }][] = [
      [{ status: "refused", message: "Not bought. The price moved.", mayHaveSent: false }, { message: "Not bought. The price moved.", sent: false }],
      [{ status: "refused", message: "Your order is being finished.", mayHaveSent: true }, { message: "Your order is being finished.", sent: true }],
      [{ status: "pending", message: "Your order is being finished." }, { message: "Your order is being finished.", sent: true }],
      // A sign-in or a deposit is on screen: nothing to say over it.
      [{ status: "handled" }, { message: "", sent: undefined }],
    ];
    for (const [answer, { message, sent }] of ends) {
      const end = await stockSwap(NVDAX, trading(answer).trade, true).swap(buys(NVDAX, 50));
      assert.ok(!end.ok);
      assert.deepEqual([end.message, end.sent, end.cashUsd], [message, sent, undefined]);
    }
  });

  console.log(`${ran} ok, 0 failed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
