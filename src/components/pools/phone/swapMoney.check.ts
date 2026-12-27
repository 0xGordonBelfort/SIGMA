// npx tsx --tsconfig tsconfig.json src/components/pools/phone/swapMoney.check.ts
//
// The steps of a swap on a wallet in memory: what it comes to, what stays behind for
// the network's fees, and what is said and left when a part of it does not go through.

import assert from "node:assert/strict";
import { plain, roomOf, swapOf, units, type PoolSides } from "./poolMath";
import { pretendTrades } from "./pretendPool";
import { swapBy, type SwapAsk } from "./swapMoney";
import type { PoolCoin } from "./types";

const coin = (key: string, home: "robinhood" | "solana" = "solana") => ({ key, home, ticker: key }) as unknown as PoolCoin;
const [WIF, PONS, LAST] = [coin("WIF"), coin("PONS"), coin("LAST")];
/** A curve that has nearly sold out: about $60 more buys all of it. */
const NEARLY_OUT: PoolSides = { native: units(114, 9), coin: units(2.8e8, 6), shares: 0n, feeBps: 130, left: units(2.4e6, 6) };
const SIDES = new Map<string, PoolSides>([
  ["WIF", { native: units(900, 9), coin: units(4e8, 6), shares: 0n, feeBps: 130 }],
  ["PONS", { native: units(85, 9), coin: units(2e8, 6), shares: 0n, feeBps: 130 }],
  ["LAST", NEARLY_OUT],
]);
const on = (one: PoolCoin) => SIDES.get(one.key) ?? null;
const SOL_USD = 60;
const HAS = units(1, 9);
const base = { nativeUsd: SOL_USD, kept: 0n };
/** $120 of WIF, at what it trades at. */
const SOME = units((2 / 900) * 4e8, 6);
const both: SwapAsk = { ...base, from: WIF, to: PONS, amount: SOME, usd: 120 };

let ran = 0;
const check = async (name: string, run: () => Promise<void>) => {
  await run();
  ran++;
  console.log(`  ok  ${name}`);
};
const close = (a: number, b: number, by: number) => assert.ok(Math.abs(a - b) <= by * Math.abs(b), `${a} against ${b}`);

async function main() {
  await check("cash for a coin is one buy, and a coin for cash one sale", async () => {
    const trades = pretendTrades(on, HAS);
    const bought = await swapBy(trades, { ...base, from: null, to: WIF, amount: units(0.5, 9), usd: 30 });
    assert.ok(bought.ok && bought.coin === WIF);
    assert.deepEqual(bought.done, { side: "buy", usd: 30, id: "practice-1", sample: false, diamonds: 6 });
    assert.equal(trades.now.native, -units(0.5, 9));
    assert.equal(trades.now.coins.get(WIF), swapOf(null, on(WIF), units(0.5, 9)));

    const sold = await swapBy(trades, { ...base, from: WIF, to: null, amount: SOME, usd: 120 });
    assert.ok(sold.ok && sold.coin === WIF);
    assert.deepEqual(sold.done, { side: "sell", usd: 120, id: "practice-2", sample: false, diamonds: 6 });
  });

  await check("one coin for another comes to what the screen said, to the last unit", async () => {
    const trades = pretendTrades(on, HAS, units(0.01, 9));
    const end = await swapBy(trades, both);
    assert.ok(end.ok && end.coin === PONS && end.done.side === "buy");
    assert.equal(trades.now.coins.get(WIF), -SOME);
    assert.equal(trades.now.coins.get(PONS), swapOf(on(WIF), on(PONS), SOME));
    assert.equal(trades.now.native, 0n);
    // Both trades earn: one a $20 sold, one a $5 bought.
    close(end.done.usd, 120 * 0.987, 0.004);
    assert.equal(end.done.diamonds, 6 + Math.floor(end.done.usd / 5));
  });

  await check("with nearly nothing besides, the network's fees stay behind, and the screen said so", async () => {
    const [has, keep] = [units(0.002, 9), units(0.01, 9)];
    const kept = keep - has;
    const trades = pretendTrades(on, has, keep);
    const end = await swapBy(trades, { ...both, kept });
    assert.ok(end.ok);
    assert.equal(has + trades.now.native, keep);
    assert.equal(trades.now.coins.get(PONS), swapOf(on(WIF), on(PONS), SOME, kept));
  });

  await check("too little to leave anything over: nothing is sold", async () => {
    const trades = pretendTrades(on, 0n, units(0.01, 9));
    const end = await swapBy(trades, { ...both, amount: SOME / 400n, usd: 0.3, kept: units(0.01, 9) });
    assert.deepEqual(end, { ok: false, message: "Nothing was swapped. Try a larger amount." });
    assert.equal(trades.now.coins.size, 0);
  });

  await check("a coin that can't be bought: nothing is sold for it", async () => {
    const trades = pretendTrades(on, HAS);
    let asked = 0n;
    trades.refusal = async (one, native) => {
      asked = native;
      return `${one.ticker} can't be bought right now.`;
    };
    assert.deepEqual(await swapBy(trades, both), { ok: false, message: "Nothing was swapped. PONS can't be bought right now." });
    assert.equal(trades.now.coins.size, 0);
    close(plain(asked, 9), 2 * 0.98, 1e-6);
  });

  const room = roomOf(NEARLY_OUT) ?? 0n;
  await check("more than a coin has left on its curve: nothing is sold for it", async () => {
    const trades = pretendTrades(on, HAS);
    assert.deepEqual(await swapBy(trades, { ...both, to: LAST }), { ok: false, message: "Nothing was swapped. LAST is almost sold out. Try a smaller amount." });
    assert.equal(trades.now.coins.size, 0);
  });

  await check("just what it has left can be bought with another coin, and the end says what that cost", async () => {
    const trades = pretendTrades(on, HAS);
    // It brings a little more than there is room for, and less than that by what was asked for.
    const usd = (plain(room, 9) * SOL_USD) / 0.985;
    const end = await swapBy(trades, { ...both, to: LAST, amount: (SOME * BigInt(Math.round(usd * 1e6))) / 120_000_000n, usd });
    assert.ok(end.ok, JSON.stringify(end));
    assert.equal(trades.now.coins.get(LAST), NEARLY_OUT.left);
    close(end.done.usd, plain(room, 9) * SOL_USD, 1e-9);
    assert.ok(trades.now.native >= 0n);
  });

  await check("more cash than buys the last of it: only that much is paid, and said", async () => {
    const trades = pretendTrades(on, units(50, 9));
    const end = await swapBy(trades, { ...base, from: null, to: LAST, amount: units(5, 9), usd: 300 });
    assert.ok(end.ok, JSON.stringify(end));
    assert.equal(trades.now.native, -room);
    assert.equal(trades.now.coins.get(LAST), NEARLY_OUT.left);
    close(end.done.usd, plain(room, 9) * SOL_USD, 1e-9);
    assert.equal(end.done.diamonds, Math.floor(end.done.usd / 5));
  });

  await check("a sale that isn't signed: nothing is bought", async () => {
    const trades = pretendTrades(on, HAS);
    trades.sell = async () => {
      throw Object.assign(new Error("no"), { code: "SIGN_REJECTED" });
    };
    const end = await swapBy(trades, both);
    assert.ok(!end.ok && end.cashUsd === undefined, JSON.stringify(end));
    assert.equal(trades.now.coins.size, 0);
  });

  await check("a second half that isn't signed leaves cash, says so, and isn't tried again", async () => {
    const trades = pretendTrades(on, HAS, units(0.01, 9));
    let tries = 0;
    trades.buy = async () => {
      tries++;
      throw Object.assign(new Error("no"), { code: "SIGN_REJECTED" });
    };
    const end = await swapBy(trades, both);
    assert.ok(!end.ok);
    assert.equal(end.message, "WIF was swapped for cash, but PONS wasn't bought. It wasn't signed.");
    close(end.cashUsd ?? 0, plain(trades.now.native, 9) * SOL_USD, 1e-9);
    assert.equal(tries, 1);
  });

  await check("a sale that brought less than the fees need leaves nothing to swap on", async () => {
    const trades = pretendTrades(on, HAS, units(0.01, 9));
    const { moved } = trades;
    trades.moved = async (one, id) => ({ ...(await moved(one, id)), left: units(0.004, 9) });
    assert.deepEqual(await swapBy(trades, both), { ok: false, cashUsd: 0, message: "WIF was swapped for cash, but PONS wasn't bought. Try a larger amount." });
  });
  console.log(`${ran} checks passed`);
}

void main();
