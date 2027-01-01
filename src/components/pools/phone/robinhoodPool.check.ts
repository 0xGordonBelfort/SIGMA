// npx tsx --tsconfig tsconfig.json src/components/pools/phone/robinhoodPool.check.ts
//
// Adding to a real pool, taking out of it, and swapping cash and coins on it and on a
// curve, through the app's own steps, on a local copy of Robinhood's test network
// (anvil, as scripts/evm/trade-fork-proof.ts runs it). Nothing is sent to the network
// itself. About a minute.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { createPublicClient, createWalletClient, encodeFunctionData, http, parseAbi, parseEther, parseEventLogs, type PublicClient } from "viem";
import { buildPoolBuy, buildPoolSell, executeBuy, executeSell, readTokenBalance, tokensForWei, type Address, type ExecuteContext, type Hex, type TxRequest } from "@/lib/evm/evmTradeCore";
import { robinhoodHoldings, robinhoodPools } from "./chainPools";
import { addBy, takeOutBy } from "./engine";
import { CASH, payPlan, type PayWith } from "./payWith";
import { inDollars, plain as figure, roomOf, swapOf, units, worth, type PoolSides } from "./poolMath";
import type { InHand, PoolStep } from "./poolMoney";
import { robinhoodCurve, robinhoodHands, robinhoodSend, robinhoodWallet } from "./robinhoodPool";
import { swapBy, type SwapPair } from "./swapMoney";
import { HOMES, type Pool, type PoolCoin } from "./types";

const FORK = process.env.ROBINHOOD_TESTNET_RPC ?? "https://rpc.testnet.chain.robinhood.com/rpc";
const CURVE: Address = "0x8a6286c6a1eea7564f38287537b940cfd5a786d7";
const NOBODY: Address = "0x0000000000000000000000000000000000000000";
const PORT = 18_546;
const ETH_USD = 3_000;
const LAUNCH = parseAbi([
  "function createLaunchSplit(string name_, string symbol_, uint32 delaySeconds, uint8 hourUtc, address teamWallet, uint16 teamBps, uint16 devBps, uint16 holdersBps, uint16 bigRedBuybackBps, uint256 bigRedAutoTriggerMcap) returns (address token)",
  "function graduate(address token)",
  "function migrate(address token) returns (address pool)",
  "function authority() view returns (address)",
  "event MarketCreated(address indexed token, address indexed creator, uint256 virtualQuote, uint256 virtualToken, address bigRed)",
]);

let ran = 0;
const check = async (name: string, run: () => Promise<string | void>) => {
  const said = await run();
  ran++;
  console.log(`  ok  ${name}${said ? `: ${said}` : ""}`);
};
const near = (a: number, b: number, by: number) => assert.ok(Math.abs(a - b) <= Math.abs(b) * by, `${a} against ${b}`);

async function main() {
  const url = `http://127.0.0.1:${PORT}`;
  // It charges what the network does: nothing is added for whoever makes the block.
  const anvil = spawn(join(homedir(), ".foundry/bin/anvil"), ["--fork-url", FORK, "--port", String(PORT), "--silent", "--disable-min-priority-fee"], { stdio: "ignore" });
  process.on("exit", () => anvil.kill());
  const client = createPublicClient({ transport: http(url), pollingInterval: 100 }) as PublicClient;
  const wallet = createWalletClient({ transport: http(url) });
  for (let i = 0; i < 100 && !(await client.getChainId().catch(() => 0)); i++) await new Promise((done) => setTimeout(done, 300));
  const rpc = (method: string, ...params: unknown[]) => client.request({ method: method as never, params: params as never });
  const now = async () => Number((await client.getBlock({ blockTag: "latest" })).timestamp);
  const [maker, reader, other] = (await wallet.getAddresses()) as Address[];
  const fees = async () => ({ maxFeePerGas: 2n * (await client.getGasPrice()), maxPriorityFeePerGas: 0n });
  const sendAs = async (from: Address, tx: TxRequest) => {
    const hash = await wallet.sendTransaction({ account: from, chain: null, gas: 5_000_000n, ...tx, ...(await fees()) });
    const receipt = await client.waitForTransactionReceipt({ hash });
    assert.equal(receipt.status, "success");
    return receipt;
  };
  const toCurve = (data: Hex): TxRequest => ({ to: CURVE, data, value: 0n });
  const plain = (account: Address, token: Address, nowSec: number): ExecuteContext => ({
    client,
    curve: CURVE,
    token,
    account,
    nowSec,
    send: async (tx) => (await sendAs(account, tx)).transactionHash,
  });
  const launch = async (name: string): Promise<Address> => {
    const { logs } = await sendAs(maker, toCurve(encodeFunctionData({ abi: LAUNCH, functionName: "createLaunchSplit", args: [name, name, 0, 255, NOBODY, 0, 70, 0, 0, 0n] })));
    return parseEventLogs({ abi: LAUNCH, logs, eventName: "MarketCreated" })[0].args.token;
  };
  const roomOn = async (token: Address) => {
    const curve = await robinhoodCurve(client, CURVE, token);
    assert.ok(curve);
    return roomOf(curve) ?? 0n;
  };
  const graduate = async (token: Address) => {
    await executeBuy(plain(maker, token, await now()), parseEther("8"), 1);
    await sendAs(other, toCurve(encodeFunctionData({ abi: LAUNCH, functionName: "graduate", args: [token] })));
    const authority = await client.readContract({ address: CURVE, abi: LAUNCH, functionName: "authority" });
    await rpc("anvil_impersonateAccount", authority);
    await rpc("anvil_setBalance", authority, "0x56BC75E2D63100000");
    await sendAs(authority, toCurve(encodeFunctionData({ abi: LAUNCH, functionName: "migrate", args: [token] })));
  };

  const [pooled, onCurve, nearly] = [await launch("POOLED"), await launch("CURVED"), await launch("NEARLY")];
  await graduate(pooled);
  // All but the last $60 or so of it is sold.
  await executeBuy(plain(maker, nearly, await now()), (await roomOn(nearly)) - parseEther("0.02"), 5);

  const coinOf = (key: Address): Omit<PoolCoin, "held" | "heldUsd" | "priceUsd"> => ({
    key,
    home: "robinhood",
    sample: false,
    pooled: false,
    ticker: key === pooled ? "POOLED" : key === nearly ? "NEARLY" : "CURVED",
    name: "",
    imageUrl: null,
    capUsd: null,
    feeBps: 130,
    launch: {} as PoolCoin["launch"],
  });
  /** The pool and the reader's coins as the screens have them. */
  const read = async () => {
    const pools = await robinhoodPools(client, CURVE, [pooled, onCurve, other]);
    const holdings = await robinhoodHoldings(client, reader, [pooled, onCurve], pools);
    const spot = (0.001 * ETH_USD * 1e18) / Number(await tokensForWei(client, CURVE, onCurve, parseEther("0.001")));
    const curved = holdings.coins.get(onCurve) ?? null;
    const coins: PoolCoin[] = [{ ...coinOf(onCurve), priceUsd: spot, held: curved, heldUsd: worth(curved, "robinhood", spot) }];
    const found = pools.get(pooled);
    assert.ok(found?.sides);
    const coin: PoolCoin = { ...coinOf(pooled), priceUsd: null, held: holdings.coins.get(pooled) ?? null, heldUsd: null };
    const pool = inDollars({ ...found, sides: found.sides, coin, id: pooled, mine: holdings.shares.get(pooled) ?? null, volumeUsd: 0, bornAt: 0 }, ETH_USD);
    return { pool, coins: [pool.coin, ...coins], found: pools };
  };
  /** The wallet as the app has it: its own send, over a node that signs. */
  const contextOf = async (token: string, through: (tx: TxRequest, gas: bigint) => Promise<Hex>, clock = true): Promise<ExecuteContext> => {
    const own = { client, curve: CURVE, token: token as Address, account: reader, sponsored: false };
    const send = robinhoodSend(async ({ to, data, value, gas }) => through({ to: to as Address, data, value }, gas as bigint), own);
    return { ...own, send, ...(clock ? { nowSec: await now() } : null) };
  };
  const sign = async (tx: TxRequest, gas: bigint) => wallet.sendTransaction({ account: reader, chain: null, ...tx, gas, ...(await fees()) });
  const keep = units(HOMES.robinhood.keep, 18);
  const add = async (usd: number, pay: PayWith | null, through = sign, { clock = true, inHand = null }: { clock?: boolean; inHand?: InHand | null } = {}) => {
    const at = await read();
    const eth = await client.getBalance({ address: reader });
    const kept = eth < keep ? keep - eth : 0n;
    const cashUsd = Math.max(0, figure(eth, 18) - HOMES.robinhood.keep) * ETH_USD;
    const purse = { cashUsd, heldUsd: Object.fromEntries(at.coins.map((one) => [one.key, one.heldUsd ?? 0])) };
    const plan = payPlan(usd, pooled, purse, pay ?? { coin: CASH, native: CASH });
    assert.ok(!plan.short);
    const steps: PoolStep[] = [];
    const hands = robinhoodHands(await contextOf(pooled, through, clock), at.pool.address as Address);
    const sell = async (one: PoolCoin, amount: bigint) => (await executeSell(await contextOf(one.key, sign), amount, 5)).hash;
    const end = await addBy(hands, { pool: at.pool, coins: at.coins, sell, kept, inHand }, plan, (step) => steps.push(step));
    return { end, steps, before: at.pool, after: (await read()).pool, eth, left: await client.getBalance({ address: reader }) };
  };
  const mineUsd = (pool: Pool) => pool.mineUsd ?? 0;
  /** A trade on the pool, by the call it makes: what is approved or added is none. */
  const trades = [buildPoolBuy(NOBODY, 1n, 1n, 1n), buildPoolSell(NOBODY, 1n, 1n, 1n)].map(({ data }) => data.slice(0, 10));
  const isTrade = ({ data }: TxRequest) => trades.includes(data.slice(0, 10));

  await check("the list finds the pool, and not a coin on its curve or an address that is no coin", async () => {
    const { pool, found } = await read();
    assert.equal(found.size, 1);
    assert.equal(pool.mine, 0n);
    return `$${pool.usd?.toFixed(2)} in it`;
  });
  await check("with cash alone: the coin is bought, both go in", async () => {
    const { end, steps, after } = await add(400, null);
    assert.ok(end.ok, end.message);
    assert.deepEqual(steps, ["swapping", "adding"]);
    near(mineUsd(after), 400, 0.03);
    return `${end.message.replace(/0x\w+/g, "")}, worth $${mineUsd(after).toFixed(2)}`;
  });
  await check("with what is held of both: nothing is swapped", async () => {
    await executeBuy(plain(reader, pooled, await now()), parseEther("0.2"), 5);
    const { end, steps, before, after } = await add(300, { coin: pooled, native: CASH });
    assert.ok(end.ok, end.message);
    assert.deepEqual(steps, ["adding"]);
    near(mineUsd(after) - mineUsd(before), 300, 0.01);
    return `$${mineUsd(before).toFixed(2)} to $${mineUsd(after).toFixed(2)}`;
  });
  await check("with another coin of theirs: it is sold first", async () => {
    await executeBuy(plain(reader, onCurve, await now()), parseEther("0.3"), 20);
    const held = await readTokenBalance(client, onCurve, reader);
    const { end, steps, before, after } = await add(100, { coin: onCurve, native: onCurve });
    assert.ok(end.ok, end.message);
    assert.deepEqual(steps, ["swapping", "adding"]);
    assert.ok((await readTokenBalance(client, onCurve, reader)) < held);
    near(mineUsd(after) - mineUsd(before), 100, 0.08);
    return end.message;
  });
  await check("the price moves while it is on its way: another try, and nothing is swapped twice", async () => {
    let moves = 0;
    let swaps = 0;
    const { end, before, after } = await add(500, null, async (tx, gas) => {
      if (isTrade(tx)) swaps++;
      else if (tx.value > 0n && moves++ === 0) {
        // Somebody else's trade lands first, and the node says no to this one.
        const { address, sides } = (await read()).pool;
        await sendAs(other, buildPoolBuy(address as Address, sides.native / 60n, 1n, BigInt(await now()) + 600n));
        await client.call({ account: reader, ...tx });
      }
      return sign(tx, gas);
    });
    assert.ok(end.ok, end.message);
    assert.deepEqual([swaps, moves], [1, 2]);
    assert.ok(mineUsd(after) > mineUsd(before) + 400);
  });
  const lost = () => Promise.reject(new Error("fetch failed"));
  await check("the answer to it is lost: it is found on the chain", async () => {
    const { end, before, after } = await add(200, null, async (tx, gas) => {
      const hash = await sign(tx, gas);
      if (tx.value > 0n) return lost();
      return hash;
    });
    assert.ok(end.ok, end.message);
    near(mineUsd(after) - mineUsd(before), 200, 0.08);
  });
  await check("it never got there: said so once its time is up, and nothing went in", async () => {
    await executeBuy(plain(reader, pooled, await now()), parseEther("0.1"), 5);
    const { end, before, after } = await add(50, { coin: pooled, native: CASH }, async (tx, gas) => {
      if (tx.value === 0n) return sign(tx, gas);
      setTimeout(() => void rpc("evm_increaseTime", 200).then(() => rpc("evm_mine")), 1_500);
      return lost();
    });
    assert.ok(!end.ok && !end.swapped);
    assert.equal(before.mine, after.mine);
    return end.message;
  });
  await check("it was not signed: said so, and what had been swapped is said too; the next slide adds that, and swaps nothing", async () => {
    const no = () => Promise.reject(new Error("User rejected the request."));
    const first = await add(60, null, no);
    assert.ok(!first.end.ok && !first.end.swapped && !first.end.inHand);
    const second = await add(60, null, (tx, gas) => (isTrade(tx) ? sign(tx, gas) : no()));
    assert.ok(!second.end.ok && second.end.swapped && second.end.inHand);
    let swaps = 0;
    const third = await add(60, null, (tx, gas) => (isTrade(tx) && swaps++, sign(tx, gas)), { inHand: second.end.inHand });
    assert.ok(third.end.ok, third.end.message);
    assert.deepEqual([swaps, third.steps], [0, ["adding"]]);
    // By the shares it came to: the swap has moved the price of those there were.
    const { mine } = third.after;
    assert.ok(mine && second.before.mine);
    near((mineUsd(third.after) * Number(mine - second.before.mine)) / Number(mine), 60, 0.02);
    // All three slides, their network fees included.
    near(figure(second.eth - third.left, 18) * ETH_USD, 60, 0.03);
    return `"${first.end.message}", "${second.end.message}" and "${third.end.message}"`;
  });
  await check("half of it comes back, then all of it, and nothing is left behind", async () => {
    const out = async (pct: number) => {
      const { pool } = await read();
      const was = { eth: await client.getBalance({ address: reader }), coin: await readTokenBalance(client, pooled, reader) };
      const end = await takeOutBy(robinhoodHands(await contextOf(pooled, sign), pool.address as Address), pool, pct, () => {});
      assert.ok(end.ok, end.message);
      const got = { eth: (await client.getBalance({ address: reader })) - was.eth, coin: (await readTokenBalance(client, pooled, reader)) - was.coin };
      assert.ok(got.eth > 0n && got.coin > 0n);
      near((Number(got.eth) / 1e18) * ETH_USD, (mineUsd(pool) * pct) / 200, 0.02);
      return end.message;
    };
    const half = await out(50);
    const rest = await out(100);
    assert.equal((await read()).pool.mine, 0n);
    return `${half}; ${rest}`;
  });
  await check("with none of it theirs, nothing is taken out", async () => {
    const { pool } = await read();
    const end = await takeOutBy(robinhoodHands(await contextOf(pooled, sign), pool.address as Address), pool, 100, () => {});
    assert.ok(!end.ok);
    return end.message;
  });
  await check("a first deposit from the coin alone, with next to no ETH besides: the network's fee is kept out of it", async () => {
    const some = parseEther("0.0004");
    const was = await client.getBalance({ address: reader });
    await rpc("anvil_setBalance", reader, `0x${some.toString(16)}`);
    const { end, steps, after, left } = await add(90, { coin: pooled, native: pooled });
    await rpc("anvil_setBalance", reader, `0x${was.toString(16)}`);
    assert.ok(end.ok, end.message);
    assert.deepEqual(steps, ["swapping", "adding"]);
    assert.ok(left > parseEther("0.0009") && left < parseEther("0.0011"), String(left));
    near(mineUsd(after), 90, 0.05);
    return `${end.message}, ${figure(left, 18).toFixed(6)} ETH left`;
  });

  // ── Swap ──
  const coins = {
    pooled: { ...coinOf(pooled), launch: { phase: "graduated" } } as PoolCoin,
    curved: { ...coinOf(onCurve), launch: { phase: "live" } } as PoolCoin,
    nearly: { ...coinOf(nearly), launch: { phase: "live" } } as PoolCoin,
  };
  const sidesOf = async (one: PoolCoin | null): Promise<PoolSides | null> =>
    one && (one.key === pooled ? (await robinhoodPools(client, CURVE, [pooled])).get(pooled)?.sides ?? null : robinhoodCurve(client, CURVE, one.key as Address));
  const has = async (one: PoolCoin | null) => (one ? (one.key === other ? 0n : readTokenBalance(client, one.key as Address, reader)) : client.getBalance({ address: reader }));
  /** As the screen asks for it: what came is held against what it had said. */
  const swap = async (pair: SwapPair, amount: bigint, { through = sign, sponsored = false } = {}) => {
    const sides = { from: await sidesOf(pair.from), to: await sidesOf(pair.to) };
    const nowSec = await now();
    const on = robinhoodWallet((token) => {
      const own = { client, curve: CURVE, token, account: reader, sponsored };
      return { ...own, nowSec, send: robinhoodSend(async ({ to, data, value, gas }) => through({ to: to as Address, data, value }, gas as bigint), own) };
    }, sponsored);
    const eth = await client.getBalance({ address: reader });
    const kept = pair.from && pair.to && eth < on.keep ? on.keep - eth : 0n;
    const was = { from: await has(pair.from), to: await has(pair.to) };
    const said = swapOf(sides.from, sides.to, amount, kept);
    const usd = pair.from ? figure(swapOf(sides.from, null, amount), 18) * ETH_USD : figure(amount, 18) * ETH_USD;
    const end = await swapBy(on, { ...pair, amount, usd, nativeUsd: ETH_USD, kept });
    return { end, said, eth, left: await client.getBalance({ address: reader }), gave: was.from - (await has(pair.from)), got: (await has(pair.to)) - was.to };
  };
  const same = (a: bigint, b: bigint, by: number) => near(Number(a), Number(b), by);
  await check("a swap of cash for a coin, on its pool and on its curve, brings what the screen said", async () => {
    for (const to of [coins.pooled, coins.curved]) {
      const { end, said, gave, got } = await swap({ from: null, to }, parseEther("0.1"));
      assert.ok(end.ok, JSON.stringify(end));
      same(got, said, 0.0001);
      same(gave, parseEther("0.1"), 0.01);
    }
  });
  await check("a coin for cash, from its pool and from its curve", async () => {
    for (const from of [coins.pooled, coins.curved]) {
      const { end, said, gave, got } = await swap({ from, to: null }, (await has(from)) / 4n);
      assert.ok(end.ok, JSON.stringify(end));
      assert.ok(gave > 0n);
      same(got, said, 0.01);
    }
  });
  await check("one coin for another, both ways, and the cash beside it stays as it was", async () => {
    const pays: string[] = [];
    for (const [from, to] of [[coins.curved, coins.pooled], [coins.pooled, coins.curved]]) {
      const amount = (await has(from)) / 3n;
      const { end, said, eth, left, gave, got } = await swap({ from, to }, amount);
      assert.ok(end.ok, JSON.stringify(end));
      assert.equal(gave, amount);
      same(got, said, 0.0005);
      assert.ok(left <= eth && eth - left < parseEther("0.001"), `${eth} to ${left}`);
      pays.push(`$${end.done.usd.toFixed(2)} of ${to.ticker}`);
    }
    return pays.join(", ");
  });
  await check("the second half isn't signed: it is cash by then, and that is said", async () => {
    let signed = 0;
    const { end, eth, left, got } = await swap({ from: coins.curved, to: coins.pooled }, (await has(coins.curved)) / 3n, {
      through: (tx, gas) => (tx.value === 0n ? (signed++, sign(tx, gas)) : Promise.reject(new Error("User rejected the request."))),
    });
    assert.ok(!end.ok && signed > 0);
    assert.equal(got, 0n);
    near(end.cashUsd ?? 0, figure(left - eth, 18) * ETH_USD, 0.02);
    return end.message;
  });
  await check("a coin that can't be bought, or too little for one: nothing is sold", async () => {
    const some = (await has(coins.pooled)) / 100n;
    const none = await swap({ from: coins.pooled, to: { ...coins.curved, key: other, ticker: "GONE" } }, some);
    const least = await swap({ from: coins.pooled, to: coins.curved }, 1_000n * 10n ** 12n);
    assert.deepEqual([none.gave, least.gave], [0n, 0n]);
    assert.ok(!none.end.ok && !least.end.ok);
    return `"${none.end.message}" and "${least.end.message}"`;
  });
  await check("a coin with little left on its curve: nothing is sold for more than that, and cash pays for no more", async () => {
    const room = await roomOn(nearly);
    const { sides } = (await read()).pool;
    /** Of the first coin, what brings `times` that. */
    const worthOf = (times: number) => (sides.coin * units(figure(room, 18) * times, 18)) / sides.native;
    const over = await swap({ from: coins.pooled, to: coins.nearly }, worthOf(1.5));
    assert.ok(!over.end.ok && over.gave === 0n && over.got === 0n, JSON.stringify(over.end));
    const some = await swap({ from: coins.pooled, to: coins.nearly }, worthOf(0.4));
    assert.ok(some.end.ok, JSON.stringify(some.end));
    same(some.got, some.said, 0.0005);
    const last = await roomOn(nearly);
    const paid = await swap({ from: null, to: coins.nearly }, last * 4n);
    assert.ok(paid.end.ok, JSON.stringify(paid.end));
    assert.equal(paid.got, paid.said);
    near(figure(paid.gave, 18), figure(last, 18), 0.01);
    near(paid.end.done.usd, figure(last, 18) * ETH_USD, 0.001);
    const gone = await swap({ from: coins.pooled, to: coins.nearly }, worthOf(0.1));
    assert.ok(!gone.end.ok && gone.gave === 0n, JSON.stringify(gone.end));
    return `"${over.end.message}", then $${some.end.done.usd.toFixed(2)}, then $${paid.end.done.usd.toFixed(2)} of $${(figure(last * 4n, 18) * ETH_USD).toFixed(2)}, then "${gone.end.message}"`;
  });
  await check("with next to no ETH besides, the network's fee is kept out of what the sale brings", async () => {
    await rpc("anvil_setBalance", reader, `0x${parseEther("0.0001").toString(16)}`);
    const { end, said, left, got } = await swap({ from: coins.pooled, to: coins.curved }, (await has(coins.pooled)) / 2n);
    assert.ok(end.ok, JSON.stringify(end));
    same(got, said, 0.0005);
    assert.ok(left > parseEther("0.0009") && left <= parseEther("0.001"), String(left));
    return `${figure(left, 18).toFixed(6)} ETH left`;
  });
  await check("with no ETH at all, where Sigma pays for the network, all of it goes on", async () => {
    await rpc("anvil_setBalance", reader, "0x0");
    const { end, said, left, got } = await swap({ from: coins.curved, to: coins.pooled }, await has(coins.curved), {
      sponsored: true,
      through: async (tx, gas) => {
        await rpc("anvil_setNextBlockBaseFeePerGas", "0x0");
        return wallet.sendTransaction({ account: reader, chain: null, ...tx, gas, maxFeePerGas: 0n, maxPriorityFeePerGas: 0n });
      },
    });
    assert.ok(end.ok, JSON.stringify(end));
    same(got, said, 0.0001);
    assert.equal(await has(coins.curved), 0n);
    assert.equal(left, 0n);
  });
  console.log(`${ran} of ${ran} ok`);
  anvil.kill();
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  }
);
