// npx tsx --tsconfig tsconfig.json src/components/pools/phone/chainPools.check.ts
//
// Both networks' answers read into pools, curves and holdings, from chains that are only
// in memory: the pools there are, the ones that must be left out, the ones that are paired
// with a dollar or a stock, how a curve stands, and what a wallet has.

import assert from "node:assert/strict";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Keypair, PublicKey, type Connection } from "@solana/web3.js";
import type { PublicClient } from "viem";
import type { ExecuteContext } from "@/lib/evm/evmTradeCore";
import { quoteAssetByKey } from "@/lib/launchpad/quoteAssets";
import { DEX_PROGRAM_ID, deriveDexLpMint } from "@/lib/solana/dexPrograms";
import { decodeDexPoolState, dexPoolStateKeys } from "@/lib/solana/dexPoolState";
import { accountDiscriminator } from "@/lib/solana/programs";
import { EVM_STOCK_TOKENS, allSpotEquities } from "@/lib/stocks/spotEquities";
import { robinhoodCurves, robinhoodHoldings, robinhoodPools, solanaCurves, solanaHoldings, solanaPools } from "./chainPools";
import { robinhoodHands } from "./robinhoodPool";
import { solanaCurveKey, solanaSides, solanaWallet, type SolanaTools } from "./solanaPool";
import type { PoolCoin } from "./types";

let ran = 0;
const check = async (name: string, run: () => Promise<void>) => {
  await run();
  ran++;
  console.log(`  ok  ${name}`);
};
const mint = () => Keypair.generate().publicKey;

interface Kept {
  data: Buffer;
  owner: PublicKey;
}

function poolAccount(of: PublicKey, sol: bigint, coins: bigint, shares: bigint): Buffer {
  const data = Buffer.alloc(134);
  Buffer.from(accountDiscriminator("Pool")).copy(data, 0);
  of.toBuffer().copy(data, 8);
  deriveDexLpMint(of)[0].toBuffer().copy(data, 40);
  data.writeBigUInt64LE(sol, 72);
  data.writeBigUInt64LE(coins, 80);
  data.writeBigUInt64LE(shares, 88);
  data[98] = 1;
  return data;
}
/** What a Solana pool is paired with, as the program keeps it (PoolQuote). */
function pairAccount(of: PublicKey, quote: PublicKey, decimals: number, called = "PoolQuote"): Buffer {
  const data = Buffer.alloc(107);
  Buffer.from(accountDiscriminator(called)).copy(data, 0);
  of.toBuffer().copy(data, 8);
  quote.toBuffer().copy(data, 40);
  data[72] = decimals;
  return data;
}
function curveAccount(of: PublicKey, sol: bigint, coins: bigint, left: bigint): Buffer {
  const data = Buffer.alloc(214);
  Buffer.from(accountDiscriminator("Market")).copy(data, 0);
  of.toBuffer().copy(data, 8);
  data.writeBigUInt64LE(sol, 73);
  data.writeBigUInt64LE(coins, 81);
  data.writeBigUInt64LE(left, 97);
  return data;
}
function mintAccount(supply: bigint): Buffer {
  const data = Buffer.alloc(82);
  data.writeBigUInt64LE(supply, 36);
  return data;
}
function tokenAccount(of: PublicKey, owner: PublicKey, amount: bigint): Buffer {
  const data = Buffer.alloc(165);
  of.toBuffer().copy(data, 0);
  owner.toBuffer().copy(data, 32);
  data.writeBigUInt64LE(amount, 64);
  return data;
}

async function main() {
  await check("Solana: the pools that are there, whole, and none that must be left out", async () => {
    const mints = Array.from({ length: 70 }, mint);
    const accounts = new Map<string, Kept>();
    const put = (key: PublicKey, data: Buffer, owner: PublicKey) => accounts.set(key.toBase58(), { data, owner });
    const supply = 1_000_000_000_000_000n;
    mints.forEach((one, i) => {
      const [pool, , quote] = dexPoolStateKeys(one);
      put(one, mintAccount(supply), TOKEN_2022_PROGRAM_ID);
      if (i % 7 === 0) return; // has not left its curve
      const large = i % 7 === 1;
      put(pool, poolAccount(one, large ? 200_000_000_000_000n : 900_000_000_000n, large ? supply / 2n : 400_000_000_000_000n, i % 7 === 2 ? 0n : 5_000n + BigInt(i)), i % 7 === 3 ? mint() : DEX_PROGRAM_ID);
      if (i % 7 === 4) put(quote, pairAccount(one, mint(), 6), DEX_PROGRAM_ID); // paired with a coin nobody can price
      if (i % 7 === 5) put(quote, Buffer.alloc(0), PublicKey.default); // somebody sent that address SOL
    });
    const asked: number[] = [];
    const connection = {
      getMultipleAccountsInfo: async (keys: PublicKey[]) => {
        asked.push(keys.length);
        return keys.map((key) => accounts.get(key.toBase58()) ?? null);
      },
    } as unknown as Connection;
    const found = await solanaPools(connection, mints.map(String));
    mints.forEach((one, i) => {
      const pool = found.get(one.toBase58());
      const there = ![0, 2, 3].includes(i % 7);
      assert.equal(pool !== undefined, there, `${i}`);
      if (!pool) return;
      assert.equal(pool.address, deriveDexLpMint(one)[0].toBase58());
      assert.equal(pool.sides?.shares, i % 7 === 4 ? undefined : 5_000n + BigInt(i));
      assert.equal(pool.sides?.feeBps, i % 7 === 4 ? undefined : i % 7 === 1 ? 30 : 130);
    });
    assert.ok(asked.every((n) => n <= 100 && n % 3 === 0));
    assert.equal(asked.reduce((a, b) => a + b, 0), 210);
  });

  await check("Solana: a pool paired with a dollar or a listed stock says so, and no other does", async () => {
    const [nvda] = allSpotEquities().filter((one) => one.symbol === "NVDAX");
    const usdc = quoteAssetByKey("solana:usdc");
    assert.ok(nvda && usdc?.address);
    const [stock, dollar] = [new PublicKey(nvda.mint), new PublicKey(usdc.address)];
    const cases: [name: string, record: (of: PublicKey) => Buffer, shown: string | null][] = [
      ["a dollar", (of) => pairAccount(of, dollar, 6), "USDC"],
      ["a stock", (of) => pairAccount(of, stock, nvda.decimals), "NVDAX"],
      ["a mint on no list", (of) => pairAccount(of, mint(), 6), null],
      ["a dollar counted otherwise than it is", (of) => pairAccount(of, dollar, 9), null],
      ["another coin's record", () => pairAccount(mint(), dollar, 6), null],
      ["another kind of record", (of) => pairAccount(of, dollar, 6, "Pool"), null],
      ["a record that ends early", (of) => pairAccount(of, dollar, 6).subarray(0, 72), null],
    ];
    const accounts = new Map<string, Kept>();
    const put = (key: PublicKey, data: Buffer, owner: PublicKey) => accounts.set(key.toBase58(), { data, owner });
    const mints = cases.map(([, record]) => {
      const one = mint();
      const [pool, , quote] = dexPoolStateKeys(one);
      put(one, mintAccount(1_000_000_000_000_000n), TOKEN_2022_PROGRAM_ID);
      put(pool, poolAccount(one, 5_000_000_000n, 400_000_000_000_000n, 9_000n), DEX_PROGRAM_ID);
      put(quote, record(one), DEX_PROGRAM_ID);
      return one;
    });
    const at = (key: PublicKey) => accounts.get(key.toBase58()) ?? null;
    const found = await solanaPools({ getMultipleAccountsInfo: async (keys: PublicKey[]) => keys.map(at) } as unknown as Connection, mints.map(String));
    cases.forEach(([name, , shown], i) => {
      const pool = found.get(mints[i].toBase58());
      const sides = pool?.sides;
      assert.equal(sides?.against?.symbol ?? null, shown, name);
      // One with no value anybody can vouch for is known to be there all the same.
      assert.equal(sides === null, shown === null, name);
      if (sides) assert.deepEqual([sides.native, sides.coin, sides.shares], [5_000_000_000n, 400_000_000_000_000n, 9_000n]);
      // A deposit and a trade are paid in SOL, so to them none of these is there.
      const [state, of, quote] = dexPoolStateKeys(mints[i]).map(at);
      assert.equal(solanaSides(decodeDexPoolState(state as never, of as never, quote as never)), null, name);
    });
    // So one is refused before another coin is sold for it.
    const [pool, of, quote] = dexPoolStateKeys(mints[1]).map(at);
    const refused = (record: typeof quote) =>
      solanaWallet({
        connection: { getAccountInfo: async () => null },
        dex: { fetchPoolState: async () => decodeDexPoolState(pool as never, of as never, record as never) },
      } as unknown as SolanaTools).refusal({ key: String(mints[1]), ticker: "CHIPS", launch: { phase: "graduated" } } as PoolCoin, 1_000_000_000n);
    assert.equal(await refused(quote), "CHIPS can't be bought right now.");
    assert.equal(await refused(null), null);
    const { against } = found.get(mints[1].toBase58())?.sides ?? {};
    assert.deepEqual([against?.kind, against?.address, against?.decimals, against?.perToken], ["stock", nvda.mint, nvda.decimals, 1]);
  });

  await check("Solana: how the curves stand, by coin, and none for one that has sold out", async () => {
    const mints = Array.from({ length: 120 }, mint);
    const accounts = new Map(mints.map((one, i) => [solanaCurveKey(one.toBase58()).toBase58(), i % 3 === 0 ? null : { data: curveAccount(one, 30_000_000_000n + BigInt(i), 1_000_000_000_000_000n, i % 3 === 1 ? 700_000_000_000_000n : 0n) }]));
    const asked: number[] = [];
    const connection = {
      getMultipleAccountsInfo: async (keys: PublicKey[]) => {
        asked.push(keys.length);
        return keys.map((key) => accounts.get(key.toBase58()) ?? null);
      },
    } as unknown as Connection;
    const found = await solanaCurves(connection, mints.map(String));
    mints.forEach((one, i) =>
      assert.deepEqual(found.get(one.toBase58()), i % 3 === 1 ? { native: 30_000_000_000n + BigInt(i), coin: 1_000_000_000_000_000n, shares: 0n, feeBps: 130, left: 700_000_000_000_000n } : undefined)
    );
    assert.deepEqual(asked, [99, 21]);
  });

  await check("Solana: what a wallet has of each coin and each pool, under either token program", async () => {
    const wallet = mint();
    const [a, b, c, other] = [mint(), mint(), mint(), mint()];
    const lp = deriveDexLpMint(a)[0];
    const pools = new Map([[a.toBase58(), { address: lp.toBase58(), sides: { native: 1n, coin: 1n, shares: 10n, feeBps: 130 } }]]);
    const own = (of: PublicKey, program: PublicKey) => getAssociatedTokenAddressSync(of, wallet, false, program);
    const has: Record<string, { pubkey: PublicKey; account: { data: Buffer } }[]> = {
      [TOKEN_PROGRAM_ID.toBase58()]: [
        { pubkey: own(b, TOKEN_PROGRAM_ID), account: { data: tokenAccount(b, wallet, 77n) } },
        { pubkey: own(other, TOKEN_PROGRAM_ID), account: { data: tokenAccount(other, wallet, 5n) } },
      ],
      [TOKEN_2022_PROGRAM_ID.toBase58()]: [
        { pubkey: own(a, TOKEN_2022_PROGRAM_ID), account: { data: tokenAccount(a, wallet, 18_000_000_000_000_000_001n) } },
        // A second account of the same coin: no trade is made from it.
        { pubkey: mint(), account: { data: tokenAccount(a, wallet, 9n) } },
        { pubkey: own(lp, TOKEN_2022_PROGRAM_ID), account: { data: tokenAccount(lp, wallet, 4n) } },
      ],
    };
    const connection = { getTokenAccountsByOwner: async (_: PublicKey, { programId }: { programId: PublicKey }) => ({ value: has[programId.toBase58()] }) } as unknown as Connection;
    const read = await solanaHoldings(connection, wallet.toBase58(), [a, b, c].map(String), pools);
    assert.deepEqual([...read.coins], [[a.toBase58(), 18_000_000_000_000_000_001n], [b.toBase58(), 77n], [c.toBase58(), 0n]]);
    assert.deepEqual([...read.shares], [[a.toBase58(), 4n]]);
  });

  await check("Solana: with nothing launched, nothing is asked", async () => {
    const connection = { getMultipleAccountsInfo: () => assert.fail(), getTokenAccountsByOwner: () => assert.fail() } as unknown as Connection;
    assert.equal((await solanaPools(connection, [])).size, 0);
    assert.equal((await solanaHoldings(connection, mint().toBase58(), [], new Map())).coins.size, 0);
  });

  const at = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as const;
  const ZERO = at(0);
  /** Coins 1–6, each with a pool at its number and a hundred. `pairs`: what a pool is
   *  paired with, by its number. */
  const evm = (down: (address: string, name: string) => boolean = () => false, pairs: Record<number, string> = { 104: at(9) }) =>
    ({
      readContract: async ({ address, functionName, args }: { address: string; functionName: string; args?: string[] }) => {
        if (down(address, functionName)) throw new Error("no answer");
        const n = Number(BigInt(address));
        if (functionName === "markets") {
          const coin = Number(BigInt(args?.[0] ?? "0x0"));
          const market = Array.from({ length: 18 }, () => 0n as unknown);
          market[0] = coin === 6 ? ZERO : at(coin); // 6 is not one of ours
          market[5] = coin === 1 ? 0n : 600n; // 1 has none left on its curve
          market[12] = market[13] = true;
          market[14] = coin !== 2; // 2 has sold out and has no pool yet
          market[16] = coin === 2 ? ZERO : at(coin + 100);
          return market;
        }
        if (functionName === "seeded") return n !== 103;
        if (functionName === "quote") return pairs[n] ?? ZERO; // 4 is paired with a coin nobody can price
        if (functionName === "token") return at(n - 100);
        if (functionName === "reserveQuote") return 4_200_000_000_000_000_000n + BigInt(n);
        if (functionName === "reserveToken") return 200_000_000_000_000_000_000_000_000n;
        if (functionName === "totalShares") return 1_000n;
        if (functionName === "shares") return BigInt(n);
        if (functionName === "balanceOf") return BigInt(n * 1_000);
        throw new Error(functionName);
      },
    }) as unknown as PublicClient;

  await check("Robinhood: the pools that are there, and none that must be left out", async () => {
    const found = await robinhoodPools(evm(), at(50), [1, 2, 3, 4, 5, 6].map(at));
    assert.deepEqual([...found.keys()].sort(), [at(1), at(5)]);
    assert.deepEqual(found.get(at(5)), { address: at(105), sides: { native: 4_200_000_000_000_000_105n, coin: 200_000_000_000_000_000_000_000_000n, shares: 1_000n, feeBps: 130 } });
  });

  await check("Robinhood: a pool paired with a dollar or a listed stock says so, and no other does", async () => {
    const crcl = EVM_STOCK_TOKENS.find((one) => one.chain === "robinhood" && one.symbol === "CRCL");
    const apple = EVM_STOCK_TOKENS.find((one) => one.chain === "base");
    const usdg = quoteAssetByKey("robinhood:usdg");
    assert.ok(crcl && apple && usdg?.address);
    // What a pool is paired with never changes, and is asked once: these are pools of their own.
    const client = evm(undefined, { 121: crcl.address.toLowerCase(), 122: usdg.address, 123: apple.address, 124: at(9) }); // 23: a stock of another network's
    const found = await robinhoodPools(client, at(50), [21, 22, 23, 24, 25].map(at));
    assert.deepEqual([...found].map(([coin, { sides }]) => [coin, sides?.against?.kind, sides?.against?.symbol]).sort(), [
      [at(21), "stock", "CRCL"],
      [at(22), "dollar", "USDG"],
      [at(25), undefined, undefined],
    ]);
    assert.equal(found.get(at(21))?.sides?.against?.decimals, crcl.decimals);
    assert.equal(found.get(at(22))?.sides?.against?.decimals, 6);
    // A deposit and a trade are paid in ETH, so to them neither is there.
    for (const n of [121, 122]) await assert.rejects(robinhoodHands({ client, token: at(n - 100), account: at(77) } as unknown as ExecuteContext, at(n)).pool(), /No pool/);
  });

  await check("Robinhood: how the curves stand, by coin", async () => {
    const found = await robinhoodCurves(evm(), at(50), [1, 2, 6].map(at));
    assert.deepEqual([...found.keys()], [at(2)]);
    assert.equal(found.get(at(2))?.left, 600n);
    await assert.rejects(robinhoodCurves(evm(() => true), at(50), [at(2)]));
  });

  await check("Robinhood: what a wallet has, one coin that does not answer left out, and none at all a failure", async () => {
    const pools = await robinhoodPools(evm(), at(50), [at(1), at(5)]);
    const read = await robinhoodHoldings(evm((address) => address === at(2)), at(77), [1, 2, 5].map(at), pools);
    assert.deepEqual([...read.coins], [[at(1), 1_000n], [at(5), 5_000n]]);
    assert.deepEqual([...read.shares].sort(), [[at(1), 101n], [at(5), 105n]]);
    await assert.rejects(robinhoodHoldings(evm(() => true), at(77), [at(1)], pools));
    await assert.rejects(robinhoodPools(evm(() => true), at(50), [at(1)]));
  });

  console.log(`${ran} of ${ran} ok`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
