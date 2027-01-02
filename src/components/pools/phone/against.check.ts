// npx tsx --tsconfig tsconfig.json src/components/pools/phone/against.check.ts
//
// What a pool that is paired with a dollar or a stock is worth, side by side with one that
// is paired with its network's own coin.

import assert from "node:assert/strict";
import { PublicKey } from "@solana/web3.js";
import { QUOTE_ASSETS } from "@/lib/launchpad/quoteAssets";
import { EVM_STOCK_TOKENS, allSpotEquities } from "@/lib/stocks/spotEquities";
import { rateKey } from "@/lib/stocks/stockPools";
import { againstOf, atRate } from "./against";
import { inDollars, units, type PoolSides } from "./poolMath";
import { otherOf, sideName, type Against, type PoolCoin, type PoolHome } from "./types";

let ran = 0;
const check = (name: string, run: () => void) => {
  run();
  ran++;
  console.log(`  ok  ${name}`);
};
const is = <T>(one: T | null | undefined): T => {
  assert.ok(one);
  return one;
};
const near = (a: number | null, b: number) => assert.ok(a !== null && Math.abs(a - b) < b * 1e-9, `${a} against ${b}`);

const NVDAX = is(allSpotEquities().find((one) => one.symbol === "NVDAX"));
const CRCL = is(EVM_STOCK_TOKENS.find((one) => one.chain === "robinhood" && one.symbol === "CRCL"));
const dollar = (home: PoolHome) => is(againstOf(home, is(QUOTE_ASSETS.find((one) => one.chain === home && one.class === "stable")?.address)));
const coin = (home: PoolHome) => ({ key: "coin", home, ticker: "PONS", priceUsd: null, capUsd: null, feeBps: 130, held: null, heldUsd: null }) as unknown as PoolCoin;

/** A pool with a million of a coin in it, against this many of the other side. */
function pool(home: PoolHome, against: Against | null, tokens: number, native: number | null, rates: Parameters<typeof atRate>[3]) {
  const coinDecimals = home === "solana" ? 6 : 18;
  const sides: PoolSides = { native: units(tokens, against?.decimals ?? (home === "solana" ? 9 : 18)), coin: units(1_000_000, coinDecimals), shares: 100n, feeBps: 130, ...(against ? { against } : {}) };
  const at = atRate(home, sides, native, rates);
  return inDollars({ coin: coin(home), id: "coin", address: null, sides: at.sides, mine: 25n, volumeUsd: 10_000, bornAt: 0 }, at.usd);
}

check("every dollar and every stock on the app's lists is known by its address, and nothing else is", () => {
  for (const { chain, class: kind, address, symbol, decimals } of QUOTE_ASSETS) {
    if (address === null || (chain !== "solana" && chain !== "robinhood") || kind !== "stable") continue;
    const one = is(againstOf(chain, address));
    assert.deepEqual([one.kind, one.symbol, one.decimals, one.perToken], ["dollar", symbol, decimals, 1]);
    assert.equal(sideName(one), "USD");
  }
  for (const { mint, symbol, decimals } of allSpotEquities()) {
    const one = is(againstOf("solana", mint));
    assert.deepEqual([one.kind, one.address, one.symbol, one.decimals], ["stock", mint, symbol, decimals]);
    assert.equal(sideName(one), symbol);
  }
  assert.equal(againstOf("robinhood", CRCL.address.toLowerCase())?.symbol, "CRCL");
  assert.equal(againstOf("solana", NVDAX.mint.toLowerCase()), null);
  assert.equal(againstOf("robinhood", NVDAX.mint), null);
  assert.equal(againstOf("solana", PublicKey.default.toBase58()), null);
  assert.equal(againstOf("robinhood", `0x${"0".repeat(40)}`), null);
});

check("against SOL it is worth twice its SOL, as before", () => {
  const one = pool("solana", null, 50, 60, undefined);
  near(one.usd, 6_000);
  near(one.coin.priceUsd, 0.003);
  near(one.mineUsd, 1_500);
  assert.deepEqual(otherOf("solana", one.sides), { ticker: "SOL", decimals: 9, perToken: 1 });
});

check("against a dollar it is worth twice its dollars, whatever SOL or ETH costs, or if nobody knows", () => {
  for (const home of ["solana", "robinhood"] as const) {
    for (const native of [60, 3_000, null]) {
      const one = pool(home, dollar(home), 4_000, native, undefined);
      near(one.usd, 8_000);
      near(one.coin.priceUsd, 0.004);
      near(one.mineUsd, 2_000);
      assert.equal(otherOf(home, one.sides).ticker, "USD");
    }
  }
});

check("against a stock it is worth twice its shares, and a token may stand for more than one", () => {
  const nvdax = is(againstOf("solana", NVDAX.mint));
  for (const perToken of [1, 8, 1.0025]) {
    const one = pool("solana", nvdax, 10, null, { [rateKey("solana", NVDAX.mint)]: { priceUsd: 135, perToken } });
    near(one.usd, 2 * 10 * perToken * 135);
    near(one.coin.priceUsd, (10 * perToken * 135) / 1_000_000);
    assert.deepEqual([otherOf("solana", one.sides).ticker, otherOf("solana", one.sides).perToken], ["NVDAX", perToken]);
  }
  const crcl = is(againstOf("robinhood", CRCL.address));
  near(pool("robinhood", crcl, 100, 3_000, { [rateKey("robinhood", CRCL.address)]: { priceUsd: 44, perToken: 1 } }).usd, 8_800);
});

check("against a stock nobody gives a price for, it has no figures, and never another coin's", () => {
  const nvdax = is(againstOf("solana", NVDAX.mint));
  for (const rates of [undefined, {}, { [rateKey("solana", NVDAX.mint)]: { priceUsd: null, perToken: 8 } }, { [rateKey("robinhood", CRCL.address)]: { priceUsd: 44, perToken: 1 } }]) {
    const one = pool("solana", nvdax, 10, 60, rates);
    assert.deepEqual([one.usd, one.mineUsd, one.aprPct], [null, null, null]);
  }
});

console.log(`${ran} ok, 0 failed`);
