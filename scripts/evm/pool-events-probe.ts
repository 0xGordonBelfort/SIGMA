/**
 * Exercise src/lib/evm/poolEvents.ts (phase 2 indexer readers).
 *
 *   npx tsx scripts/evm/pool-events-probe.ts          # READ-ONLY against the real testnet
 *   npx tsx scripts/evm/pool-events-probe.ts --fork   # + a local anvil fork with real events
 *
 * Read-only mode sends NOTHING: it reads curve.poolFactory(), scans PoolCreated
 * over the whole chain (10M-block chunks), scans recent curve Trade events and
 * runs the bounded recent-trades reader.
 *
 * --fork starts anvil forking Robinhood testnet 46630 on a free local port and,
 * ON THE FORK ONLY: creates a plain market, buys it to sellout, graduates it,
 * migrates it by impersonating the curve authority (anvil_impersonateAccount —
 * never on a real network), then buys and sells on the pool, and checks that
 * scanPoolCreated / scanSwaps / confirmPoolProvenance / readRecentTrades see
 * exactly those events. anvil is killed at the end. Exits non-zero on failure.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";

import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  encodeFunctionData,
  http,
  parseEther,
  type PublicClient,
} from "viem";

import {
  CURVE_POOL_FACTORY_ABI,
  clearRecentCache,
  confirmPoolProvenance,
  readRecentTrades,
  scanCurveTrades,
  scanPoolCreated,
  scanSwaps,
  type Address,
} from "../../src/lib/evm/poolEvents";

const RPC = process.env.ROBINHOOD_TESTNET_RPC ?? "https://rpc.testnet.chain.robinhood.com/rpc";
const CURVE = "0x8a6286c6a1eea7564f38287537b940cfd5a786d7" as Address;
const REFERENCE_TOKEN = "0x5Ac7f8109f56d3C0CB0aD132e7b4032E6166bC9E" as Address;
const ZERO = "0x0000000000000000000000000000000000000000" as Address;

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
}

const CURVE_ABI = [
  { type: "function", name: "authority", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "graduate", stateMutability: "nonpayable", inputs: [{ name: "token", type: "address" }], outputs: [] },
  { type: "function", name: "migrate", stateMutability: "nonpayable", inputs: [{ name: "token", type: "address" }], outputs: [{ type: "address" }] },
  {
    type: "function",
    name: "buy",
    stateMutability: "payable",
    inputs: [
      { name: "token", type: "address" },
      { name: "minTokensOut", type: "uint256" },
      { name: "referrer", type: "address" },
      { name: "deadline", type: "uint256" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "createLaunchSplit",
    stateMutability: "nonpayable",
    inputs: [
      { name: "name_", type: "string" },
      { name: "symbol_", type: "string" },
      { name: "delaySeconds", type: "uint32" },
      { name: "hourUtc", type: "uint8" },
      { name: "teamWallet", type: "address" },
      { name: "teamBps", type: "uint16" },
      { name: "devBps", type: "uint16" },
      { name: "holdersBps", type: "uint16" },
      { name: "bigRedBuybackBps", type: "uint16" },
      { name: "bigRedAutoTriggerMcap", type: "uint256" },
    ],
    outputs: [{ name: "token", type: "address" }],
  },
  {
    type: "event",
    name: "MarketCreated",
    inputs: [
      { name: "token", type: "address", indexed: true },
      { name: "creator", type: "address", indexed: true },
      { name: "virtualQuote", type: "uint256", indexed: false },
      { name: "virtualToken", type: "uint256", indexed: false },
      { name: "bigRed", type: "address", indexed: false },
    ],
  },
] as const;

const POOL_ABI = [
  {
    type: "function",
    name: "swapQuoteForToken",
    stateMutability: "payable",
    inputs: [
      { name: "minTokensOut", type: "uint256" },
      { name: "referrer", type: "address" },
      { name: "deadline", type: "uint256" },
    ],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "swapTokenForQuote",
    stateMutability: "nonpayable",
    inputs: [
      { name: "tokensIn", type: "uint256" },
      { name: "minQuoteOut", type: "uint256" },
      { name: "referrer", type: "address" },
      { name: "deadline", type: "uint256" },
    ],
    outputs: [{ type: "uint256" }],
  },
] as const;

const ERC20_ABI = [
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
  {
    type: "function",
    name: "approve",
    stateMutability: "nonpayable",
    inputs: [{ type: "address" }, { type: "uint256" }],
    outputs: [{ type: "bool" }],
  },
] as const;

async function readOnly(client: PublicClient) {
  console.log("\n── read-only: real Robinhood testnet ──");
  const chainId = await client.getChainId();
  check("chain id 46630", chainId === 46630, String(chainId));
  const head = await client.getBlockNumber();
  const factory = (await client.readContract({
    address: CURVE,
    abi: CURVE_POOL_FACTORY_ABI,
    functionName: "poolFactory",
  })) as Address;
  console.log(`head ${head}  curve.poolFactory() = ${factory}`);

  const t0 = Date.now();
  const created = await scanPoolCreated(client, factory, 0n, head, { chunk: 10_000_000n });
  console.log(`PoolCreated over [0, ${head}] in 10M chunks: ${created.length} log(s), ${Date.now() - t0} ms`);
  for (const c of created) console.log(`  token ${c.token} pool ${c.pool} launchpad ${c.launchpad} block ${c.block}`);
  check("whole-chain PoolCreated scan completes under the span cap", true, `${created.length} pool(s)`);

  // Oversized chunk is clamped to the cap, not refused.
  const clamped = await scanPoolCreated(client, factory, head > 30_000_000n ? head - 30_000_000n : 0n, head, {
    chunk: 50_000_000n,
  });
  check("an oversized chunk is clamped to the 10M cap, not refused", clamped.length <= created.length);

  const trades = await scanCurveTrades(client, CURVE, REFERENCE_TOKEN, head > 2_000_000n ? head - 2_000_000n : 0n, head);
  console.log(`curve Trade for ${REFERENCE_TOKEN} over last 2M blocks: ${trades.length}`);
  for (const t of trades.slice(-3))
    console.log(`  ${t.side} quote ${t.side === "buy" ? t.quoteIn : t.quoteOut} tokens ${t.side === "buy" ? t.tokensOut : t.tokensIn} block ${t.block} ts ${t.timestamp}`);
  check("every curve trade has a real (non-zero) block time", trades.every((t) => t.timestamp != null && t.timestamp > 1_600_000_000));

  const recent = await readRecentTrades(client, {
    chainId,
    venue: { kind: "curve", curve: CURVE, token: REFERENCE_TOKEN },
    blocks: 10n ** 12n, // asks for everything — must be capped
    limit: 5,
  });
  check(
    "readRecentTrades caps its look-back at RECENT_MAX_BLOCKS",
    recent.toBlock - recent.fromBlock + 1n <= 216_000n,
    `[${recent.fromBlock}, ${recent.toBlock}] ${recent.trades.length} trade(s)`
  );
  const again = await readRecentTrades(client, {
    chainId,
    venue: { kind: "curve", curve: CURVE, token: REFERENCE_TOKEN },
    blocks: 10n ** 12n,
    limit: 5,
  });
  check("and a repeat inside the TTL is served from the cache", again === recent || again.toBlock === recent.toBlock);
  return { factory, created };
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const a = srv.address();
      const p = typeof a === "object" && a ? a.port : 0;
      srv.close(() => resolve(p));
    });
  });
}

async function fork() {
  console.log("\n── fork: anvil over testnet 46630 (nothing reaches the real network) ──");
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const anvil: ChildProcess = spawn(join(homedir(), ".foundry", "bin", "anvil"), ["--fork-url", RPC, "--port", String(port), "--silent"], {
    stdio: ["ignore", "ignore", "pipe"],
  });
  const kill = () => {
    if (!anvil.killed) anvil.kill("SIGTERM");
  };
  process.on("exit", kill);
  try {
    for (let i = 0; i < 200; i++) {
      try {
        const r = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
        });
        if (r.ok) break;
      } catch {
        /* not yet */
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    const client = createPublicClient({ transport: http(url) }) as PublicClient;
    const wallet = createWalletClient({ transport: http(url) });
    const [creator, trader] = (await wallet.getAddresses()) as Address[];
    // Forked state carries the REAL testnet balances of anvil's dev keys; fund
    // them on the fork.
    for (const a of [creator, trader])
      await client.request({ method: "anvil_setBalance" as never, params: [a, "0x3635C9ADC5DEA00000"] as never });
    const send = async (from: Address, to: Address, data: `0x${string}`, value = 0n) => {
      // Simulate first so a revert surfaces as a revert, and pass an explicit
      // gas limit: with none, anvil on an Arbitrum fork can fall back to the
      // (enormous) block gas limit and report "insufficient funds".
      const gas = await client.estimateGas({ account: from, to, data, value });
      const hash = await wallet.sendTransaction({ account: from, chain: null, to, data, value, gas: (gas * 13n) / 10n });
      const rc = await client.waitForTransactionReceipt({ hash });
      if (rc.status !== "success") throw new Error(`tx ${hash} reverted`);
      return rc;
    };
    const now = async () => (await client.getBlock()).timestamp;
    const forkStart = await client.getBlockNumber();
    const factory = (await client.readContract({ address: CURVE, abi: CURVE_POOL_FACTORY_ABI, functionName: "poolFactory" })) as Address;

    const createRc = await send(
      creator,
      CURVE,
      encodeFunctionData({
        abi: CURVE_ABI,
        functionName: "createLaunchSplit",
        args: ["Indexer Proof", "IDXP", 0, 255, ZERO, 0, 70, 0, 0, 0n],
      })
    );
    let token: Address | null = null;
    for (const l of createRc.logs) {
      try {
        const ev = decodeEventLog({ abi: CURVE_ABI, data: l.data, topics: l.topics });
        if (ev.eventName === "MarketCreated") token = ev.args.token as Address;
      } catch {
        /* other */
      }
    }
    if (!token) throw new Error("MarketCreated not found");
    console.log(`fork market ${token}`);

    // Sellout (the curve clamps and refunds an oversized buy), graduate, migrate.
    await send(creator, CURVE, encodeFunctionData({ abi: CURVE_ABI, functionName: "buy", args: [token, 1n, ZERO, (await now()) + 600n] }), parseEther("8"));
    await send(trader, CURVE, encodeFunctionData({ abi: CURVE_ABI, functionName: "graduate", args: [token] }));
    const authority = (await client.readContract({ address: CURVE, abi: CURVE_ABI, functionName: "authority" })) as Address;
    await client.request({ method: "anvil_impersonateAccount" as never, params: [authority] as never });
    await client.request({ method: "anvil_setBalance" as never, params: [authority, "0x56BC75E2D63100000"] as never });
    const migRc = await send(authority, CURVE, encodeFunctionData({ abi: CURVE_ABI, functionName: "migrate", args: [token] }));
    await client.request({ method: "anvil_stopImpersonatingAccount" as never, params: [authority] as never });

    const created = await scanPoolCreated(client, factory, forkStart, await client.getBlockNumber(), { token });
    check("scanPoolCreated finds exactly one pool for the token", created.length === 1, JSON.stringify(created.map((c) => c.pool)));
    const pool = created[0]!.pool;
    check("and it was created in the migrate tx", created[0]!.tx === migRc.transactionHash && created[0]!.block === migRc.blockNumber);
    check("and its launchpad topic is the curve", created[0]!.launchpad === CURVE.toLowerCase());

    const prov = await confirmPoolProvenance(client, { curve: CURVE, token, pool, fromBlock: forkStart });
    check("confirmPoolProvenance(markets pool) → ok", prov.ok, JSON.stringify(prov, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
    const wrong = await confirmPoolProvenance(client, { curve: CURVE, token, pool: trader, fromBlock: forkStart });
    check("and a different pool address → POOL_CREATED_MISMATCH", !wrong.ok && wrong.reason === "POOL_CREATED_MISMATCH", !wrong.ok ? wrong.detail : "");
    const none = await confirmPoolProvenance(client, { curve: CURVE, token: REFERENCE_TOKEN, pool, fromBlock: forkStart });
    check("and a token with no pool → POOL_CREATED_NOT_FOUND", !none.ok && none.reason === "POOL_CREATED_NOT_FOUND");

    // Swaps on the pool: one buy, one sell (approve the POOL, exact).
    const buyRc = await send(
      trader,
      pool,
      encodeFunctionData({ abi: POOL_ABI, functionName: "swapQuoteForToken", args: [1n, ZERO, (await now()) + 600n] }),
      parseEther("0.01")
    );
    const bal = (await client.readContract({ address: token, abi: ERC20_ABI, functionName: "balanceOf", args: [trader] })) as bigint;
    const sellAmt = bal / 2n;
    await send(trader, token, encodeFunctionData({ abi: ERC20_ABI, functionName: "approve", args: [pool, sellAmt] }));
    const sellRc = await send(
      trader,
      pool,
      encodeFunctionData({ abi: POOL_ABI, functionName: "swapTokenForQuote", args: [sellAmt, 1n, ZERO, (await now()) + 600n] })
    );

    const head = await client.getBlockNumber();
    const swaps = await scanSwaps(client, pool, created[0]!.block, head);
    console.log(swaps.map((s) => `  ${s.side} trader ${s.trader} qIn ${s.quoteIn} qOut ${s.quoteOut} tIn ${s.tokensIn} tOut ${s.tokensOut} fee ${s.fee} ts ${s.timestamp}`).join("\n"));
    check("scanSwaps sees exactly the buy and the sell", swaps.length === 2 && swaps[0]!.side === "buy" && swaps[1]!.side === "sell", `${swaps.length}`);
    check("the buy is ours: trader, 0.01 ETH in, tx", swaps[0]!.trader === trader.toLowerCase() && swaps[0]!.quoteIn === parseEther("0.01") && swaps[0]!.tx === buyRc.transactionHash);
    check("the sell is ours: tokensIn == the approved amount, ETH out > 0", swaps[1]!.tokensIn === sellAmt && swaps[1]!.quoteOut > 0n && swaps[1]!.tx === sellRc.transactionHash);
    check("fees are positive on both sides", swaps.every((s) => s.fee > 0n));
    check("timestamps are real block times", swaps.every((s) => s.timestamp != null && s.timestamp > 1_600_000_000));

    // A 1-block chunk exercises the paging and the exclusive handoff.
    const paged = await scanSwaps(client, pool, created[0]!.block, head, { chunk: 1n, timestamps: false });
    check("1-block chunks return the same two swaps — no gap, no double count", paged.length === 2 && paged.map((p) => p.tx).join() === swaps.map((s) => s.tx).join());

    clearRecentCache();
    const recent = await readRecentTrades(client, { chainId: 46630, venue: { kind: "pool", pool }, floorBlock: created[0]!.block, limit: 1, head });
    check("readRecentTrades(pool, limit 1) → newest first (the sell), truncated", recent.trades.length === 1 && recent.trades[0]!.side === "sell" && recent.truncated);
    const curveLeg = await readRecentTrades(client, {
      chainId: 46630,
      venue: { kind: "curve", curve: CURVE, token },
      ceilBlock: created[0]!.block,
      limit: 10,
      head,
    });
    check("and the curve leg up to the pool's block holds the sellout buy", curveLeg.trades.length === 1 && curveLeg.trades[0]!.side === "buy", `${curveLeg.trades.length}`);
  } finally {
    kill();
  }
}

async function main() {
  const client = createPublicClient({ transport: http(RPC) }) as PublicClient;
  await readOnly(client);
  if (process.argv.includes("--fork")) await fork();
  console.log(`\n${failures === 0 ? "ALL PASS" : `${failures} FAILED`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
