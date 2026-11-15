/**
 * Fork proof for Robinhood trading: phase 1 (curve) and phase 2 (pool).
 *
 *   npx tsx scripts/evm/trade-fork-proof.ts
 *
 * Starts anvil forking Robinhood testnet 46630 on a free local port, then
 * drives src/lib/evm/evmTradeCore.ts (the exact code useEvmTrade runs) against
 * the REAL testnet curve with anvil's funded account 0:
 *   resolveVenue → quoteBuy → buy 0.001 ETH (slippage floor) → tokens >= minOut
 *   → approve EXACT + sell half → ETH received >= minOut.
 * Nothing is sent to the real network: every transaction lands on the local
 * fork, which is killed at the end. Exits non-zero on any failure.
 *
 * If the reference token is not tradable on the curve, a fresh plain market is
 * launched on the fork through createLaunchSplit and traded instead.
 *
 * PHASE 2 (pool), same fork: launch a fresh market, buy it out to sellout,
 * graduate(token) (permissionless), migrate(token) by IMPERSONATING the curve's
 * authority (anvil_impersonateAccount, fork only: the real migrate is
 * authority-only and nothing here touches the real network), then:
 *   resolveVenue → pool (== markets().pool == the factory's PoolCreated log)
 *   → a curve buy decodes to NotActive → pool buy via executeBuy (tokens >=
 *   minOut) → pool sell via executeSell (approve THE POOL exactly, ETH >=
 *   minOut) → Swap events decode with the right trader and amounts → a 2x
 *   floor decodes to SlippageExceeded, a past deadline to Expired.
 * Then, on the same pool, every send at the APP's gas figure
 * (estimateTradeGas: pending-block estimate × 1.2 + TRADE_GAS_HEADROOM):
 * a  * swap estimated in the last swap's block and mined a second later, and two
 * swaps mined in one block. Then the FIRST-WRITE edges, pinned to the chain
 * clock so they no longer depend on runner speed: a freshly seeded pool's and
 * a freshly created curve market's first cumulative write, and each one's
 * first 30-minute TWAP rotation — each estimated inside the last trade's
 * second and mined one second later — and a fresh pool's first trade landing
 * 30+ minutes after a seed-block estimate (both at once), at the app's gas. Last, a GOLD launch (holders 30 of 70) migrated to its pool and sold
 * inside its Golden Hour: weiOut > floorBase, a floorBase+1 (and a weiOut)
 * floor decode to SlippageExceeded, and the app's 0%-slippage sell lands.
 *
 * OPENING THE POOL (src/lib/evm/evmGraduation.ts, the code useEvmTrade's
 * openPool() runs; founder 2026-11-15: permissionless, no keeper): a market
 * that has not sold out is refused with nothing sent; a sold-out one is opened
 * by executeGraduateAndMigrate (graduate + migrate, each at its own estimated
 * gas limit, the migrate's printed); a second call sends nothing; a market
 * someone else graduated first gets only the migrate; a graduate that loses a
 * race ON CHAIN (mined, reverted AlreadyGraduated) is treated as done and the
 * migrate still lands; a wallet that cannot cover the fee is told so before
 * anything is sent, including one that could pay for graduate but not for the
 * migrate after it; an unanswered gate probe is asked twice and then refused
 * as retryable with graduate unsent; and a declined graduate signature stays a
 * refusal even when someone else graduated meanwhile, with no migrate sent in
 * its place. WHO opens it follows the forked deployment, probed live:
 * where migrate is still authority-only (the testnet curve before PR 71) a
 * stranger must be refused with POOL_OPEN_AUTHORITY_ONLY before spending
 * anything and the impersonated authority runs the path; where it is
 * permissionless the stranger runs it.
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
  formatEther,
  http,
  parseEther,
  type PublicClient,
} from "viem";

import {
  buildApprove,
  buildBuy,
  buildPoolBuy,
  buildPoolSell,
  decodePoolCreatedLogs,
  decodePoolSwapLogs,
  poolSpotPriceX18,
  quoteBuyOnVenue,
  quotePoolBuy,
  quotePoolSell,
  quoteSellOnVenue,
  readMarket,
  readPoolState,
  estimateTradeGas,
  TRADE_GAS_HEADROOM,
  TRADE_DEADLINE_SECONDS,
  tokensForWeiOnVenue,
  venueRefusal,
  chainDeadline,
  deadline,
  simulateTx,
  decodeTradeError,
  executeBuy,
  executeSell,
  minOut,
  quoteBuy,
  quoteSell,
  readTokenBalance,
  resolveVenue,
  tokensForWei,
  EvmTradeError,
  type Address,
  type SendTx,
} from "../../src/lib/evm/evmTradeCore";
import {
  MIGRATE_GAS_CEILING,
  POOL_OPEN_GATE_UNKNOWN,
  executeGraduateAndMigrate,
  probeMigrateGate,
  readGraduationState,
  POOL_OPEN_AUTHORITY_ONLY,
  type GraduationStep,
} from "../../src/lib/evm/evmGraduation";
import { POOL_TRADE_ABI } from "../../src/lib/evm/tradeAbi";
import { scanPoolCreated, scanSwaps } from "../../src/lib/evm/poolEvents";

const FORK_URL = process.env.ROBINHOOD_TESTNET_RPC ?? "https://rpc.testnet.chain.robinhood.com/rpc";
const CURVE = "0x8a6286c6a1eea7564f38287537b940cfd5a786d7" as Address;
const REFERENCE_TOKEN = "0x5Ac7f8109f56d3C0CB0aD132e7b4032E6166bC9E" as Address;
const SLIPPAGE_PCT = 1;
const POOL_FACTORY = "0xB4D08a34cf649a5c6dc18cc80f446E218ad33304" as Address;
/** The testnet curve's authority (read live below and asserted). Impersonated
 *  ON THE FORK ONLY to call migrate(token). */
const CURVE_AUTHORITY = "0x84A5549d5456625Ff9B1281BC39C48423bf630D4" as Address;

const LIFECYCLE_ABI = [
  { type: "function", name: "graduate", stateMutability: "nonpayable", inputs: [{ name: "token", type: "address" }], outputs: [] },
  {
    type: "function",
    name: "migrate",
    stateMutability: "nonpayable",
    inputs: [{ name: "token", type: "address" }],
    outputs: [{ name: "pool", type: "address" }],
  },
  { type: "function", name: "authority", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "address" }] },
  { type: "function", name: "poolFactory", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "address" }] },
] as const;
const ALLOWANCE_ABI = [
  {
    type: "function",
    name: "allowance",
    stateMutability: "view",
    inputs: [{ type: "address" }, { type: "address" }],
    outputs: [{ type: "uint256" }],
  },
] as const;

const CREATE_ABI = [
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

const checks: { name: string; ok: boolean; detail: string }[] = [];
function check(name: string, ok: boolean, detail: string) {
  checks.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  ${detail}`);
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForRpc(url: string, timeoutMs = 60_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
      });
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`anvil did not come up at ${url}`);
}

async function main(): Promise<number> {
  const anvilBin = join(homedir(), ".foundry", "bin", "anvil");
  const port = await freePort();
  const rpc = `http://127.0.0.1:${port}`;
  console.log(`anvil fork of ${FORK_URL} on ${rpc}`);
  const anvil: ChildProcess = spawn(anvilBin, ["--fork-url", FORK_URL, "--port", String(port), "--silent"], {
    stdio: ["ignore", "ignore", "pipe"],
  });
  let anvilErr = "";
  anvil.stderr?.on("data", (d) => (anvilErr += String(d)));
  const kill = () => {
    if (!anvil.killed) anvil.kill("SIGTERM");
  };
  process.on("exit", kill);

  try {
    await waitForRpc(rpc).catch((e) => {
      throw new Error(`${(e as Error).message}\n${anvilErr}`);
    });
    const client = createPublicClient({ transport: http(rpc) }) as PublicClient;
    const chainId = await client.getChainId();
    check("fork chain id", chainId === 46630, `chainId=${chainId}`);

    const wallet = createWalletClient({ transport: http(rpc) });
    const [account] = (await wallet.getAddresses()) as Address[];
    const send: SendTx = (tx) =>
      wallet.sendTransaction({ account, chain: null, to: tx.to, data: tx.data, value: tx.value });
    const forkNow = async () => Number((await client.getBlock({ blockTag: "latest" })).timestamp);
    console.log(`trader (anvil account 0): ${account}`);

    // ── venue ──
    let token: Address = REFERENCE_TOKEN;
    let venue = await resolveVenue(client, CURVE, token);
    console.log(`venue(${token}) = ${JSON.stringify(venue)}`);
    if (venue.kind !== "curve" || venue.buysPaused) {
      console.log("reference token not tradable on the curve; launching a fresh plain market on the fork");
      const hash = await send({
        to: CURVE,
        data: encodeFunctionData({
          abi: CREATE_ABI,
          functionName: "createLaunchSplit",
          // Dev-only split: 0 team, 70 dev, 0 holders, no hour (255), no Big Red.
          args: ["Fork Proof", "FORK", 0, 255, "0x0000000000000000000000000000000000000000", 0, 70, 0, 0, 0n],
        }),
        value: 0n,
      });
      const rc = await client.waitForTransactionReceipt({ hash });
      for (const log of rc.logs) {
        try {
          const ev = decodeEventLog({ abi: CREATE_ABI, data: log.data, topics: log.topics });
          if (ev.eventName === "MarketCreated") token = ev.args.token;
        } catch {
          /* other log */
        }
      }
      venue = await resolveVenue(client, CURVE, token);
      console.log(`venue(${token}) = ${JSON.stringify(venue)}`);
    }
    check("resolveVenue → curve", venue.kind === "curve" && venue.address.toLowerCase() === CURVE, JSON.stringify(venue));

    // ── refusals decode to sentences, never hex ──
    const unknown = await resolveVenue(client, CURVE, "0x000000000000000000000000000000000000dEaD");
    check("unknown market → unavailable", unknown.kind === "unavailable", JSON.stringify(unknown));
    const undeployed = await resolveVenue(client, null, token);
    check("undeployed env → unavailable", undeployed.kind === "unavailable", JSON.stringify(undeployed));

    // ── buy ──
    const weiIn = parseEther("0.001");
    const q = await quoteBuy(client, CURVE, token, weiIn, account);
    const floor = minOut(q.tokensOut, SLIPPAGE_PCT);
    console.log(
      `quoteBuy(0.001 ETH) tokensOut=${q.tokensOut} fee=${q.fee} snipeTax=${q.snipeTax} refund=${q.refund} minOut@${SLIPPAGE_PCT}%=${floor}`
    );
    check("quoteBuy > 0", q.tokensOut > 0n, `tokensOut=${q.tokensOut}`);

    const tokBefore = await readTokenBalance(client, token, account);
    const buy = await executeBuy({ client, curve: CURVE, token, account, send, nowSec: await forkNow() }, weiIn, SLIPPAGE_PCT);
    const tokAfter = await readTokenBalance(client, token, account);
    const received = tokAfter - tokBefore;
    console.log(`buy tx ${buy.hash} gasUsed=${buy.receipt.gasUsed} received=${received}`);
    check("buy received >= minOut", received >= buy.minTokensOut, `${received} >= ${buy.minTokensOut}`);
    check("buy received == quote (same block)", received === q.tokensOut, `${received} vs quoted ${q.tokensOut}`);

    // ── spot sizing sanity ──
    const spotTokens = await tokensForWei(client, CURVE, token, weiIn);
    check("tokensForWei > 0", spotTokens > 0n, `tokensForWei(0.001 ETH)=${spotTokens}`);

    // ── sell half ──
    const half = received / 2n;
    const sq = await quoteSell(client, CURVE, token, half);
    console.log(`quoteSell(${half}) weiOut=${sq.weiOut} (${formatEther(sq.weiOut)} ETH) fee=${sq.fee}`);
    const ethBefore = await client.getBalance({ address: account });
    const sell = await executeSell({ client, curve: CURVE, token, account, send, nowSec: await forkNow() }, half, SLIPPAGE_PCT);
    const ethAfter = await client.getBalance({ address: account });
    let gasSpent = 0n;
    for (const h of [sell.approveHash, sell.hash]) {
      if (!h) continue;
      const rc = await client.getTransactionReceipt({ hash: h });
      gasSpent += rc.gasUsed * rc.effectiveGasPrice;
      console.log(`${h === sell.hash ? "sell" : "approve"} tx ${h} gasUsed=${rc.gasUsed}`);
    }
    const ethReceived = ethAfter - ethBefore + gasSpent;
    check("approve sent (allowance was short)", sell.approveHash !== null, `approve=${sell.approveHash}`);
    check("sell ETH received >= minOut", ethReceived >= sell.minWeiOut, `${ethReceived} >= ${sell.minWeiOut}`);
    const tokFinal = await readTokenBalance(client, token, account);
    check("tokens debited by exactly half", tokAfter - tokFinal === half, `${tokAfter - tokFinal} == ${half}`);

    // ── exact approve: allowance is consumed, not left open ──
    const allowanceLeft = (await client.readContract({
      address: token,
      abi: [{ type: "function", name: "allowance", stateMutability: "view", inputs: [{ type: "address" }, { type: "address" }], outputs: [{ type: "uint256" }] }],
      functionName: "allowance",
      args: [account, CURVE],
    })) as bigint;
    check("exact approve leaves zero allowance", allowanceLeft === 0n, `allowance=${allowanceLeft}`);
    void buildApprove;

    // ── a slippage revert decodes to a sentence ──
    try {
      await executeSell(
        { client, curve: CURVE, token, account, send, nowSec: (await forkNow()) - 10_000 },
        tokFinal / 4n,
        SLIPPAGE_PCT
      );
      check("expired deadline refused", false, "sell went through with a past deadline");
    } catch (e) {
      const err = decodeTradeError(e);
      check(
        "expired deadline → Expired sentence",
        err instanceof EvmTradeError && err.code === "Expired" && !/0x[0-9a-f]{8}/i.test(err.message),
        `${err.code}: ${err.message}`
      );
    }
    // ── a floor above the fill decodes to SlippageExceeded before signing ──
    try {
      const q2 = await quoteBuy(client, CURVE, token, weiIn, account);
      await simulateTx(client, account, buildBuy(CURVE, token, weiIn, q2.tokensOut * 2n, deadline(await forkNow())), "curve");
      check("slippage floor refused", false, "simulation passed with a 2x floor");
    } catch (e) {
      const err = decodeTradeError(e);
      check("2x floor → SlippageExceeded sentence", err.code === "SlippageExceeded", `${err.code}: ${err.message}`);
    }
    // ── oversell is refused before signing ──
    try {
      await executeSell({ client, curve: CURVE, token, account, send, nowSec: await forkNow() }, tokFinal + 1n, SLIPPAGE_PCT);
      check("oversell refused", false, "went through");
    } catch (e) {
      const err = decodeTradeError(e);
      check("oversell → balance sentence", err.code === "ERC20InsufficientBalance", `${err.code}: ${err.message}`);
    }
    // ── the deadline follows the CHAIN clock, not the device's ──
    // Push the fork an hour ahead of this machine (a device running an hour
    // slow, as seen from the chain), then trade with NO nowSec override: a
    // device-clock deadline would revert Expired; the chain-clock one lands.
    await client.request({ method: "evm_increaseTime" as never, params: [3600] as never });
    await client.request({ method: "evm_mine" as never, params: [] as never });
    const chainNow = await forkNow();
    const dl = await chainDeadline(client);
    check(
      "chainDeadline uses block time",
      dl >= BigInt(chainNow + 120) && chainNow > Math.floor(Date.now() / 1000) + 3000,
      `deadline=${dl} chainNow=${chainNow} deviceNow=${Math.floor(Date.now() / 1000)}`
    );
    const skewBal = await readTokenBalance(client, token, account);
    const skewSell = await executeSell({ client, curve: CURVE, token, account, send }, skewBal / 4n, SLIPPAGE_PCT);
    check("sell with a slow device clock lands", skewSell.receipt.status === "success", `sell=${skewSell.hash}`);

    await phaseTwo(client, wallet, forkNow);
  } catch (e) {
    const err = decodeTradeError(e);
    check("unexpected error", false, `${err.code}: ${err.message} | raw: ${(e as Error)?.message?.slice(0, 400)}`);
  } finally {
    kill();
  }

  const failed = checks.filter((c) => !c.ok);
  console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
  console.log(failed.length === 0 ? "TRADE FORK PROOF: PASS" : "TRADE FORK PROOF: FAIL");
  return failed.length === 0 ? 0 : 1;
}

/* ═══════════════════════════ PHASE 2: the pool ═══════════════════════════ */

async function phaseTwo(
  client: PublicClient,
  wallet: ReturnType<typeof createWalletClient>,
  forkNow: () => Promise<number>
): Promise<void> {
  console.log("\n── phase 2: graduate, migrate, trade on the pool ──");
  const [creator, trader] = (await wallet.getAddresses()) as Address[];
  // Every phase-2 send carries the APP's own gas figure: estimateTradeGas
  // (eth_estimateGas against the PENDING block × 1.2 + TRADE_GAS_HEADROOM),
  // the exact function
  // useEvmTrade's send calls before handing the limit to Privy. viem's own
  // estimate names "latest", and on this fork a buy estimated in the same
  // second as the market's last write skipped the per-timestamp writes the
  // mined tx then made: the sellout buy ran out of gas at viem's 190,423 vs
  // ~212k used. The same-block / next-second checks below prove the app's
  // figure on the pool.
  const sendFrom =
    (from: Address): SendTx =>
    async (tx) => {
      const gas = await estimateTradeGas(client, from, tx, tx.to.toLowerCase() === CURVE.toLowerCase() ? "curve" : "pool");
      return wallet.sendTransaction({ account: from, chain: null, to: tx.to, data: tx.data, value: tx.value, gas });
    };
  const sendCreator = sendFrom(creator);
  const sendTrader = sendFrom(trader);

  const [authority, factory] = await Promise.all([
    client.readContract({ address: CURVE, abi: LIFECYCLE_ABI, functionName: "authority" }),
    client.readContract({ address: CURVE, abi: LIFECYCLE_ABI, functionName: "poolFactory" }),
  ]);
  check("curve authority is the expected testnet key", authority.toLowerCase() === CURVE_AUTHORITY.toLowerCase(), authority);
  check("curve poolFactory is the testnet factory", factory.toLowerCase() === POOL_FACTORY.toLowerCase(), factory);

  // ── a fresh plain market (dev-only split, no hour, no Big Red) ──
  const createHash = await sendCreator({
    to: CURVE,
    data: encodeFunctionData({
      abi: CREATE_ABI,
      functionName: "createLaunchSplit",
      args: ["Pool Proof", "POOLP", 0, 255, "0x0000000000000000000000000000000000000000", 0, 70, 0, 0, 0n],
    }),
    value: 0n,
  });
  const createRc = await client.waitForTransactionReceipt({ hash: createHash });
  let token: Address | null = null;
  for (const log of createRc.logs) {
    try {
      const ev = decodeEventLog({ abi: CREATE_ABI, data: log.data, topics: log.topics });
      if (ev.eventName === "MarketCreated") token = ev.args.token;
    } catch {
      /* other log */
    }
  }
  if (!token) throw new Error("phase 2: MarketCreated not found");
  console.log(`phase-2 market ${token}`);
  check("phase-2 market on the curve", (await resolveVenue(client, CURVE, token)).kind === "curve", token);

  // ── buy it out to sellout. The creator pays no snipe tax; an oversized buy
  //    is clamped at sellout and the excess refunded by the curve. ──
  const sellout = await executeBuy(
    { client, curve: CURVE, token, account: creator, send: sendCreator, nowSec: await forkNow() },
    parseEther("8"),
    SLIPPAGE_PCT
  );
  console.log(`sellout buy ${sellout.hash} tokensOut=${sellout.quote.tokensOut} refund=${sellout.quote.refund}`);
  const afterSellout = await readMarket(client, CURVE, token);
  check("bought out to sellout", afterSellout?.realTokenReserves === 0n, `realTokenReserves=${afterSellout?.realTokenReserves}`);
  const graduatingVenue = await resolveVenue(client, CURVE, token);
  check("sold out → venue graduating", graduatingVenue.kind === "graduating", JSON.stringify(graduatingVenue));
  try {
    await executeBuy({ client, curve: CURVE, token, account: trader, send: sendTrader, nowSec: await forkNow() }, parseEther("0.001"), SLIPPAGE_PCT);
    check("buy while graduating refused", false, "went through");
  } catch (e) {
    const err = decodeTradeError(e);
    check("buy while graduating → GRADUATING sentence", err.code === "GRADUATING" && !/0x[0-9a-f]{8}/i.test(err.message), `${err.code}: ${err.message}`);
  }

  // ── graduate (permissionless, from the non-creator) ──
  const gradHash = await sendTrader({
    to: CURVE,
    data: encodeFunctionData({ abi: LIFECYCLE_ABI, functionName: "graduate", args: [token] }),
    value: 0n,
  });
  const gradRc = await client.waitForTransactionReceipt({ hash: gradHash });
  check("graduate(token) lands (permissionless)", gradRc.status === "success", gradHash);

  // ── migrate: authority-only, so impersonate it ON THE FORK ──
  await client.request({ method: "anvil_impersonateAccount" as never, params: [authority] as never });
  await client.request({ method: "anvil_setBalance" as never, params: [authority, "0x56BC75E2D63100000"] as never });
  const migHash = await wallet.sendTransaction({
    account: authority,
    chain: null,
    to: CURVE,
    data: encodeFunctionData({ abi: LIFECYCLE_ABI, functionName: "migrate", args: [token] }),
    value: 0n,
  });
  const migRc = await client.waitForTransactionReceipt({ hash: migHash });
  await client.request({ method: "anvil_stopImpersonatingAccount" as never, params: [authority] as never });
  check("migrate(token) lands (impersonated authority, fork only)", migRc.status === "success", `${migHash} gasUsed=${migRc.gasUsed}`);

  // ── the pool: venue == markets().pool == PoolCreated ──
  const market = await readMarket(client, CURVE, token);
  const created = decodePoolCreatedLogs(migRc.logs, POOL_FACTORY);
  // The app's reader (chunked, filtered on the token AND the launchpad topic).
  const viaGetLogs = await scanPoolCreated(client, POOL_FACTORY, migRc.blockNumber, migRc.blockNumber, { token, launchpad: CURVE });
  const venue = await resolveVenue(client, CURVE, token);
  console.log(`venue(${token}) = ${JSON.stringify(venue)}`);
  const poolAddr = venue.kind === "pool" ? venue.address : null;
  check(
    "resolveVenue → pool (native ETH, seeded)",
    venue.kind === "pool" && venue.quoteAsset === "0x0000000000000000000000000000000000000000" && venue.seeded,
    JSON.stringify(venue)
  );
  check(
    "venue pool == markets().pool",
    !!poolAddr && !!market && market.migrated && market.pool.toLowerCase() === poolAddr.toLowerCase(),
    `markets().pool=${market?.pool} migrated=${market?.migrated}`
  );
  check(
    "PoolCreated (receipt) names this pool, token and the curve",
    created.length === 1 &&
      !!poolAddr &&
      created[0].pool.toLowerCase() === poolAddr.toLowerCase() &&
      created[0].token.toLowerCase() === token.toLowerCase() &&
      created[0].launchpad.toLowerCase() === CURVE.toLowerCase(),
    JSON.stringify(created, (_k, v) => (typeof v === "bigint" ? v.toString() : v))
  );
  check(
    "PoolCreated (eth_getLogs by token topic) agrees",
    viaGetLogs.length === 1 && !!poolAddr && viaGetLogs[0].pool.toLowerCase() === poolAddr.toLowerCase(),
    `${viaGetLogs.length} log(s)`
  );
  // The testnet factory deploys the pre-quote-generic pool (no quote()):
  // readPoolQuoteAsset reads its revert as native ETH. Prove which build it is.
  let hasQuoteGetter = true;
  try {
    await client.readContract({ address: venue.kind === "pool" ? venue.address : CURVE, abi: POOL_TRADE_ABI, functionName: "quote" });
  } catch {
    hasQuoteGetter = false;
  }
  console.log(`pool answers quote(): ${hasQuoteGetter} (false = pre-quote-generic build, native ETH only)`);
  check("venueRefusal(pool) is null for both sides", venueRefusal(venue, "buy") === null && venueRefusal(venue, "sell") === null, "");
  if (!poolAddr) throw new Error("phase 2: no pool venue, cannot continue");
  const pool = poolAddr;

  const state0 = await readPoolState(client, pool);
  const spot0 = poolSpotPriceX18(state0);
  console.log(
    `pool reserves quote=${state0.reserveQuote} (${formatEther(state0.reserveQuote)} ETH) token=${state0.reserveToken} spotX18=${spot0}`
  );
  check(
    "readPoolState: seeded, token matches, reserves > 0, spot = rq*1e18/rt",
    state0.seeded &&
      state0.token.toLowerCase() === token.toLowerCase() &&
      state0.reserveQuote > 0n &&
      state0.reserveToken > 0n &&
      spot0 === (state0.reserveQuote * 10n ** 18n) / state0.reserveToken,
    `seeded=${state0.seeded}`
  );
  check("poolSpotPriceX18 is null on an empty pool (no invented price)", poolSpotPriceX18({ reserveQuote: 0n, reserveToken: 0n, seeded: true }) === null, "");

  // ── the curve is closed: a curve buy decodes honestly ──
  try {
    await simulateTx(client, trader, buildBuy(CURVE, token, parseEther("0.001"), 1n, deadline(await forkNow())), "curve");
    check("curve buy after migration refused", false, "simulation passed");
  } catch (e) {
    const err = decodeTradeError(e);
    check("curve buy after migration → NotActive sentence", err.code === "NotActive" && !/0x[0-9a-f]{8}/i.test(err.message), `${err.code}: ${err.message}`);
  }

  // ── an ERC-20-quoted pool is refused, not routed around ──
  const erc20Refusal = venueRefusal({ kind: "pool", address: pool, quoteAsset: token, seeded: true }, "buy");
  check("ERC-20-quoted pool → POOL_QUOTE_UNSUPPORTED sentence", erc20Refusal?.code === "POOL_QUOTE_UNSUPPORTED", `${erc20Refusal?.code}: ${erc20Refusal?.message}`);

  // ── venue-dispatching quotes ──
  const weiIn = parseEther("0.01");
  const qv = await quoteBuyOnVenue(client, venue, token, weiIn, trader);
  const qp = await quotePoolBuy(client, pool, weiIn);
  check("quoteBuyOnVenue(pool) == quoteSwapQuoteForToken", qv.tokensOut === qp.tokensOut && qp.tokensOut > 0n, `${qv.tokensOut}`);
  const sized = await tokensForWeiOnVenue(client, venue, token, weiIn);
  check("tokensForWeiOnVenue(pool) = wei*rt/rq", sized === (weiIn * state0.reserveToken) / state0.reserveQuote, `${sized}`);

  // ── pool buy via executeBuy (the trader, not the creator) ──
  const tBefore = await readTokenBalance(client, token, trader);
  const pbuy = await executeBuy({ client, curve: CURVE, token, account: trader, send: sendTrader, nowSec: await forkNow() }, weiIn, SLIPPAGE_PCT);
  const tAfter = await readTokenBalance(client, token, trader);
  const got = tAfter - tBefore;
  console.log(`pool buy tx ${pbuy.hash} gasUsed=${pbuy.receipt.gasUsed} received=${got} minOut=${pbuy.minTokensOut}`);
  check("pool buy routed to the pool", pbuy.venueKind === "pool" && pbuy.venueAddress.toLowerCase() === pool.toLowerCase(), `${pbuy.venueKind} ${pbuy.venueAddress}`);
  check("pool buy received >= minOut", got >= pbuy.minTokensOut && got > 0n, `${got} >= ${pbuy.minTokensOut}`);
  check("pool buy received == quote (same block)", got === pbuy.quote.tokensOut, `${got} vs ${pbuy.quote.tokensOut}`);
  const buySwaps = decodePoolSwapLogs(pbuy.receipt.logs, pool);
  // The fee rate is read from the live pool, not assumed.
  const feeBps = BigInt(await client.readContract({ address: pool, abi: POOL_TRADE_ABI, functionName: "SWAP_FEE_BPS" }));
  const feeUp = (x: bigint) => (x * feeBps + 9_999n) / 10_000n;
  check(
    "buy Swap event: trader, quoteIn=true, amountIn=wei, amountOut=tokens, fee=ceil(1.3%)",
    buySwaps.length === 1 &&
      buySwaps[0].trader.toLowerCase() === trader.toLowerCase() &&
      buySwaps[0].quoteIn === true &&
      buySwaps[0].amountIn === weiIn &&
      buySwaps[0].amountOut === got &&
      buySwaps[0].fee === feeUp(weiIn),
    JSON.stringify(buySwaps, (_k, v) => (typeof v === "bigint" ? v.toString() : v))
  );
  check("Swap from another address is not this pool's", decodePoolSwapLogs(pbuy.receipt.logs, CURVE).length === 0, "");

  // ── pool sell via executeSell: approve THE POOL exactly, then swap ──
  const half = got / 2n;
  const sqv = await quoteSellOnVenue(client, venue, token, half);
  const sq = await quotePoolSell(client, pool, half);
  check("quoteSellOnVenue(pool) == quoteSwapTokenForQuote", sqv.weiOut === sq.weiOut && sq.weiOut > 0n, `${sq.weiOut}`);
  check("floorBase == weiOut on a non-Gold pool", sq.floorBase === sq.weiOut, `${sq.floorBase} vs ${sq.weiOut}`);
  const ethBefore = await client.getBalance({ address: trader });
  const psell = await executeSell({ client, curve: CURVE, token, account: trader, send: sendTrader, nowSec: await forkNow() }, half, SLIPPAGE_PCT);
  const ethAfter = await client.getBalance({ address: trader });
  let gas = 0n;
  for (const h of [psell.approveHash, psell.hash]) {
    if (!h) continue;
    const rc = await client.getTransactionReceipt({ hash: h });
    gas += rc.gasUsed * rc.effectiveGasPrice;
    console.log(`pool ${h === psell.hash ? "sell" : "approve"} tx ${h} gasUsed=${rc.gasUsed}`);
  }
  const ethGot = ethAfter - ethBefore + gas;
  check("pool sell routed to the pool", psell.venueKind === "pool" && psell.venueAddress.toLowerCase() === pool.toLowerCase(), psell.venueAddress);
  check("pool approve sent (spender = pool)", psell.approveHash !== null, `approve=${psell.approveHash}`);
  check("pool sell ETH received >= minOut", ethGot >= psell.minWeiOut, `${ethGot} >= ${psell.minWeiOut}`);
  check("pool sell ETH received == quote (same block)", ethGot === psell.quote.weiOut, `${ethGot} vs ${psell.quote.weiOut}`);
  const poolAllowance = await client.readContract({ address: token, abi: ALLOWANCE_ABI, functionName: "allowance", args: [trader, pool] });
  check("exact approve to the pool leaves zero allowance", poolAllowance === 0n, `allowance=${poolAllowance}`);
  const curveAllowance = await client.readContract({ address: token, abi: ALLOWANCE_ABI, functionName: "allowance", args: [trader, CURVE] });
  check("no allowance granted to the closed curve", curveAllowance === 0n, `allowance=${curveAllowance}`);
  const sellSwaps = decodePoolSwapLogs(psell.receipt.logs, pool);
  check(
    "sell Swap event: trader, quoteIn=false, amountIn=tokens, amountOut=wei received",
    sellSwaps.length === 1 &&
      sellSwaps[0].trader.toLowerCase() === trader.toLowerCase() &&
      sellSwaps[0].quoteIn === false &&
      sellSwaps[0].amountIn === half &&
      sellSwaps[0].amountOut === ethGot,
    JSON.stringify(sellSwaps, (_k, v) => (typeof v === "bigint" ? v.toString() : v))
  );
  const indexed = await scanSwaps(client, pool, migRc.blockNumber, await client.getBlockNumber(), { timestamps: false });
  check(
    "scanSwaps (the app's chunked eth_getLogs) indexes both swaps in order",
    indexed.length === 2 && indexed[0].side === "buy" && indexed[1].side === "sell" &&
      indexed[0].tx === pbuy.hash && indexed[1].tx === psell.hash &&
      indexed[0].quoteIn === weiIn && indexed[0].tokensOut === got && indexed[1].tokensIn === half && indexed[1].quoteOut === ethGot,
    `${indexed.length} swap(s)`
  );
  const state1 = await readPoolState(client, pool);
  check("pool reserves moved with the trades", state1.reserveToken !== state0.reserveToken && state1.reserveQuote !== state0.reserveQuote, `rq=${state1.reserveQuote} rt=${state1.reserveToken}`);

  // ── failures decode to sentences, before signing ──
  try {
    const q2 = await quotePoolBuy(client, pool, weiIn);
    await simulateTx(client, trader, buildPoolBuy(pool, weiIn, q2.tokensOut * 2n, deadline(await forkNow())), "pool");
    check("pool buy 2x floor refused", false, "simulation passed");
  } catch (e) {
    const err = decodeTradeError(e);
    check("pool buy 2x floor → SlippageExceeded sentence", err.code === "SlippageExceeded" && !/0x[0-9a-f]{8}/i.test(err.message), `${err.code}: ${err.message}`);
  }
  try {
    const rest = await readTokenBalance(client, token, trader);
    const q3 = await quotePoolSell(client, pool, rest / 2n);
    // Allowance is zero, so approve exactly first (a real approve, on the fork)
    // to isolate the floor as the reason the sell is refused.
    const ah = await sendTrader(buildApprove(token, pool, rest / 2n));
    await client.waitForTransactionReceipt({ hash: ah });
    await simulateTx(client, trader, buildPoolSell(pool, rest / 2n, q3.weiOut * 2n, deadline(await forkNow())), "pool");
    check("pool sell 2x floor refused", false, "simulation passed");
  } catch (e) {
    const err = decodeTradeError(e);
    check("pool sell 2x floor → SlippageExceeded sentence", err.code === "SlippageExceeded", `${err.code}: ${err.message}`);
  }
  try {
    await executeBuy({ client, curve: CURVE, token, account: trader, send: sendTrader, nowSec: (await forkNow()) - 10_000 }, weiIn, SLIPPAGE_PCT);
    check("pool buy with a past deadline refused", false, "went through");
  } catch (e) {
    const err = decodeTradeError(e);
    check("pool buy past deadline → Expired sentence", err.code === "Expired", `${err.code}: ${err.message}`);
  }
  try {
    await executeBuy({ client, curve: CURVE, token, account: trader, send: sendTrader, nowSec: await forkNow() }, 1n, SLIPPAGE_PCT);
    check("1-wei pool buy refused", false, "went through");
  } catch (e) {
    const err = decodeTradeError(e);
    check("1-wei pool buy → ZeroAmount sentence", err.code === "ZeroAmount" && !/0x[0-9a-f]{8}/i.test(err.message), `${err.code}: ${err.message}`);
  }
  // ── the creator (sellout holder) can exit on the pool too, no nowSec override ──
  const creatorBal = await readTokenBalance(client, token, creator);
  const csell = await executeSell({ client, curve: CURVE, token, account: creator, send: sendCreator }, creatorBal / 100n, SLIPPAGE_PCT);
  check("creator sells 1% of the sellout on the pool (chain-clock deadline)", csell.receipt.status === "success" && csell.venueKind === "pool", csell.hash);

  await poolGasChecks(client, wallet, { token, pool, creator, trader, sendTrader });
  await firstWriteGasChecks(client, wallet, sendFrom, { creator, trader, authority });
  await goldPoolCase(client, wallet, sendFrom, { creator, trader, authority });
  await openPoolCase(client, wallet, sendFrom, { creator, trader, authority });
}

/* ── the app's gas figure on a busy pool ──
 * SigmaPool `_touch` (once per block) and `_twapAccumulate` (once per second)
 * write only on the FIRST swap of a block/second. An estimate made inside the
 * block/second of the last swap skips them; a tx mined in a later one makes
 * them. (1) next-second: swap A mined, B estimated at once by the app, then B
 * mined one second later (forced) at the app's gas. (2) same block: two swaps
 * from two wallets, each estimated by the app, mined together in ONE block. */
async function poolGasChecks(
  client: PublicClient,
  wallet: ReturnType<typeof createWalletClient>,
  ctx: { token: Address; pool: Address; creator: Address; trader: Address; sendTrader: SendTx }
): Promise<void> {
  console.log("\n── phase 2: the app's gas figure on a busy pool ──");
  const { pool, creator, trader } = ctx;
  const w = parseEther("0.005");
  const slip = 2;
  const buyTx = async () => {
    const q = await quotePoolBuy(client, pool, w);
    return buildPoolBuy(pool, w, minOut(q.tokensOut, slip), await chainDeadline(client));
  };
  const rawSend = (from: Address, tx: Awaited<ReturnType<typeof buyTx>>, gas: bigint) =>
    wallet.sendTransaction({ account: from, chain: null, to: tx.to, data: tx.data, value: tx.value, gas });

  // (1) next second
  const aHash = await ctx.sendTrader(await buyTx());
  const aRc = await client.waitForTransactionReceipt({ hash: aHash });
  const aBlock = await client.getBlock({ blockNumber: aRc.blockNumber });
  const bTx = await buyTx();
  await simulateTx(client, trader, bTx, "pool");
  const latestEst = BigInt(
    (await client.request({
      method: "eth_estimateGas" as never,
      params: [{ from: trader, to: bTx.to, data: bTx.data, value: `0x${bTx.value.toString(16)}` }, "latest"] as never,
    })) as string
  );
  const appGas = await estimateTradeGas(client, trader, bTx, "pool");
  await client.request({ method: "evm_setNextBlockTimestamp" as never, params: [`0x${(aBlock.timestamp + 1n).toString(16)}`] as never });
  const bRc = await client.waitForTransactionReceipt({ hash: await rawSend(trader, bTx, appGas) });
  console.log(`next-second swap: latest-block estimate ${latestEst}, app gas ${appGas}, used ${bRc.gasUsed}`);
  check(
    "pool swap estimated in the last swap's block, mined a second later, lands at the app's gas",
    bRc.status === "success" && bRc.gasUsed <= appGas && bRc.blockNumber > aRc.blockNumber,
    `status=${bRc.status} used=${bRc.gasUsed} limit=${appGas}`
  );

  // (2) same block, two wallets
  await client.request({ method: "evm_setAutomine" as never, params: [false] as never });
  try {
    const cTx = await buyTx();
    const dTx = await buyTx();
    await simulateTx(client, trader, cTx, "pool");
    await simulateTx(client, creator, dTx, "pool");
    const cGas = await estimateTradeGas(client, trader, cTx, "pool");
    const cHash = await rawSend(trader, cTx, cGas);
    const dGas = await estimateTradeGas(client, creator, dTx, "pool");
    const dHash = await rawSend(creator, dTx, dGas);
    const last = await client.getBlock({ blockTag: "latest" });
    await client.request({ method: "evm_setNextBlockTimestamp" as never, params: [`0x${(last.timestamp + 1n).toString(16)}`] as never });
    await client.request({ method: "evm_mine" as never, params: [] as never });
    const [cRc, dRc] = await Promise.all([
      client.waitForTransactionReceipt({ hash: cHash }),
      client.waitForTransactionReceipt({ hash: dHash }),
    ]);
    console.log(`same-block swaps: C gas ${cGas} used ${cRc.gasUsed}; D gas ${dGas} used ${dRc.gasUsed}; blocks ${cRc.blockNumber}/${dRc.blockNumber}`);
    check(
      "two pool swaps in ONE block, each at the app's gas, both land",
      cRc.status === "success" && dRc.status === "success" && cRc.blockNumber === dRc.blockNumber &&
        cRc.gasUsed <= cGas && dRc.gasUsed <= dGas,
      `C=${cRc.status}/${cRc.gasUsed}≤${cGas} D=${dRc.status}/${dRc.gasUsed}≤${dGas}`
    );
  } finally {
    await client.request({ method: "evm_setAutomine" as never, params: [true] as never });
  }
}

/* ── the FIRST-WRITE gas edges, pinned to the chain clock ──
 * A pool's seed() and a curve market's create leave the running price
 * cumulative at ZERO. The first trade in a later second fills it (0→nonzero:
 * +~25.5k on the pool, +~27.9k on the curve), and the first trade 30 minutes
 * on rotates the TWAP checkpoints (two more slots from zero on the pool,
 * +~49k). An estimate taken INSIDE the last trade's second skips those writes
 * — always so on Nitro, where "pending" is the latest block. Main's CI hit the
 * pool case by accident on 2026-11-14 (run 43573229751: a ×1.2 limit of
 * 125,589 against 130,182 needed → out of gas) because the whole pool phase
 * happened to fit inside the seed's second. Here each edge is forced:
 * evm_setNextBlockTimestamp pins the pending block (the estimate) to the last
 * trade's second, and the trade is mined at the boundary. For the two
 * first-write edges the OLD ×1.2 limit is sent first from a snapshot and must
 * run out of gas — proof the case really exercises the gap — then the chain
 * is rolled back and the app's limit must land. */
const TWAP_PERIOD_S = 1800n;

async function firstWriteGasChecks(
  client: PublicClient,
  wallet: ReturnType<typeof createWalletClient>,
  sendFrom: (from: Address) => SendTx,
  ctx: { creator: Address; trader: Address; authority: Address }
): Promise<void> {
  console.log("\n── phase 2: first-write gas edges (pinned to the chain clock) ──");
  const { creator, trader, authority } = ctx;
  const sendCreator = sendFrom(creator);
  const R = (method: string, params: unknown[]) => client.request({ method: method as never, params: params as never }) as Promise<unknown>;
  const hex = (n: bigint) => `0x${n.toString(16)}`;
  const pinNext = (ts: bigint) => R("evm_setNextBlockTimestamp", [hex(ts)]);
  const w = parseEther("0.005");
  const slip = 2;

  const createMarket = async (name: string, symbol: string): Promise<{ token: Address; createTs: bigint }> => {
    const rc = await client.waitForTransactionReceipt({
      hash: await sendCreator({
        to: CURVE,
        data: encodeFunctionData({
          abi: CREATE_ABI,
          functionName: "createLaunchSplit",
          args: [name, symbol, 0, 255, "0x0000000000000000000000000000000000000000", 0, 70, 0, 0, 0n],
        }),
        value: 0n,
      }),
    });
    let token: Address | null = null;
    for (const log of rc.logs) {
      try {
        const ev = decodeEventLog({ abi: CREATE_ABI, data: log.data, topics: log.topics });
        if (ev.eventName === "MarketCreated") token = ev.args.token;
      } catch {
        /* other log */
      }
    }
    if (!token || rc.status !== "success") throw new Error(`first-write: ${symbol} create failed`);
    return { token, createTs: (await client.getBlock({ blockNumber: rc.blockNumber })).timestamp };
  };

  /** Send `tx` from `from` mined at `mineTs`, after an estimate pinned to
   *  `estTs` (the last trade's second). Optionally first replays it at the old
   *  ×1.2 limit from a snapshot, which must revert. */
  async function edge(
    name: string,
    from: Address,
    buildTx: () => Promise<{ to: Address; data: `0x${string}`; value: bigint }>,
    kind: "curve" | "pool",
    estTs: bigint,
    mineTs: bigint,
    oldMustFail: boolean
  ): Promise<void> {
    const tx = await buildTx();
    await pinNext(estTs); // the pending block — and so the estimate — sits in the last trade's second
    const pending = (await client.getBlock({ blockTag: "pending" })).timestamp;
    const appGas = await estimateTradeGas(client, from, tx, kind);
    const oldGas = appGas - TRADE_GAS_HEADROOM;
    const send = (gas: bigint) =>
      wallet.sendTransaction({ account: from, chain: null, to: tx.to, data: tx.data, value: tx.value, gas });
    let oldStatus = "not run";
    if (oldMustFail) {
      const snap = await R("evm_snapshot", []);
      await pinNext(mineTs);
      const oldRc = await client.waitForTransactionReceipt({ hash: await send(oldGas) });
      oldStatus = `${oldRc.status}/${oldRc.gasUsed}`;
      await R("evm_revert", [snap]);
      check(
        `${name}: the old ×1.2 limit runs out of gas (the edge is real)`,
        oldRc.status === "reverted" && oldRc.gasUsed === oldGas,
        `old limit ${oldGas} → ${oldStatus} (out of gas = every unit used)`
      );
    }
    await pinNext(mineTs);
    const rc = await client.waitForTransactionReceipt({ hash: await send(appGas) });
    const minedTs = (await client.getBlock({ blockNumber: rc.blockNumber })).timestamp;
    console.log(
      `${name}: pending ts ${pending} (last trade ${estTs}), mined ts ${minedTs}, app gas ${appGas} (×1.2 alone ${oldGas}), used ${rc.gasUsed}, old-limit replay ${oldStatus}`
    );
    check(
      `${name}: lands at the app's gas`,
      pending === estTs && minedTs === mineTs && rc.status === "success" && rc.gasUsed <= appGas,
      `pending=${pending} est=${estTs} mined=${minedTs} status=${rc.status} used=${rc.gasUsed} limit=${appGas}`
    );
  }

  // ── a fresh POOL: launch, sell out, graduate, migrate (seed) ──
  const freshPool = async (name: string, symbol: string): Promise<{ pool: Address; seedTs: bigint } | null> => {
    const m = await createMarket(name, symbol);
    await executeBuy({ client, curve: CURVE, token: m.token, account: creator, send: sendCreator, nowSec: Number(m.createTs) }, parseEther("8"), SLIPPAGE_PCT);
    await client.waitForTransactionReceipt({
      hash: await sendCreator({ to: CURVE, data: encodeFunctionData({ abi: LIFECYCLE_ABI, functionName: "graduate", args: [m.token] }), value: 0n }),
    });
    await R("anvil_impersonateAccount", [authority]);
    await R("anvil_setBalance", [authority, "0x56BC75E2D63100000"]);
    const migRc = await client.waitForTransactionReceipt({
      hash: await wallet.sendTransaction({
        account: authority,
        chain: null,
        to: CURVE,
        data: encodeFunctionData({ abi: LIFECYCLE_ABI, functionName: "migrate", args: [m.token] }),
        value: 0n,
      }),
    });
    await R("anvil_stopImpersonatingAccount", [authority]);
    const v = await resolveVenue(client, CURVE, m.token);
    if (migRc.status !== "success" || v.kind !== "pool") {
      check(`first-write: fresh pool ${symbol} seeded`, false, `migrate=${migRc.status} venue=${v.kind}`);
      return null;
    }
    return { pool: v.address as Address, seedTs: (await client.getBlock({ blockNumber: migRc.blockNumber })).timestamp };
  };
  const fp = await freshPool("FirstWrite Pool", "FWPOOL");
  if (!fp) return;
  const { pool, seedTs } = fp;
  const poolBuy = async () => buildPoolBuy(pool, w, minOut((await quotePoolBuy(client, pool, w)).tokensOut, slip), await chainDeadline(client));

  // A: the first pool trade, inside the seed's second (dt = 0: cumulative stays 0)
  await pinNext(seedTs);
  const aRc = await client.waitForTransactionReceipt({ hash: await sendCreator(await poolBuy()) });
  const aTs = (await client.getBlock({ blockNumber: aRc.blockNumber })).timestamp;
  check("first-write: pool trade A lands in the seed's second", aRc.status === "success" && aTs === seedTs, `A ts=${aTs} seed ts=${seedTs}`);
  // B: estimated in that second, mined one later → the first cumulative write
  await edge("pool first cumulative write", trader, poolBuy, "pool", seedTs, seedTs + 1n, true);

  // The first rotation: a trade at seed + PERIOD − 1 (a routine per-second
  // write, no rotation yet), then one estimated in that second and mined at
  // seed + PERIOD → rotates the checkpoints for the first time.
  const rotLast = seedTs + TWAP_PERIOD_S - 1n;
  await pinNext(rotLast);
  await R("evm_mine", []); // move the clock first so the next trade's deadline is built from it
  await pinNext(rotLast);
  const a2Rc = await client.waitForTransactionReceipt({ hash: await sendCreator(await poolBuy()) });
  check("first-write: pool trade lands one second before the first rotation", a2Rc.status === "success", a2Rc.transactionHash);
  await edge("pool first TWAP rotation", trader, poolBuy, "pool", rotLast, rotLast + 1n, true);

  // ── the IDLE-chain worst case: a fresh pool's FIRST trade, 30+ minutes
  //    after its seed, estimated against the seed block (on a quiet Nitro
  //    chain "pending" is still that block). The trade makes the first
  //    cumulative write AND the first rotation at once. Its deadline comes
  //    from the device clock (chainDeadline takes max(latest block, device)),
  //    modelled here as an explicit one past the mine time. ──
  await R("evm_mine", []);
  const ip = await freshPool("FirstWrite Idle", "FWIDLE");
  if (!ip) return;
  const idleMine = ip.seedTs + TWAP_PERIOD_S + 60n;
  const idleBuy = async () =>
    buildPoolBuy(ip.pool, w, minOut((await quotePoolBuy(client, ip.pool, w)).tokensOut, slip), idleMine + BigInt(TRADE_DEADLINE_SECONDS));
  await edge("pool first write + first rotation (idle chain)", trader, idleBuy, "pool", ip.seedTs, idleMine, true);

  // ── a fresh CURVE market ──
  await R("evm_mine", []);
  const c = await createMarket("FirstWrite Curve", "FWCURV");
  const curveBuy = (buyer: Address) => async () =>
    buildBuy(CURVE, c.token, w, minOut((await quoteBuy(client, CURVE, c.token, w, buyer)).tokensOut, slip), await chainDeadline(client));
  await pinNext(c.createTs);
  const cRc = await client.waitForTransactionReceipt({ hash: await sendCreator(await curveBuy(creator)()) });
  const cTs = (await client.getBlock({ blockNumber: cRc.blockNumber })).timestamp;
  check("first-write: curve trade A lands in the create second", cRc.status === "success" && cTs === c.createTs, `A ts=${cTs} create ts=${c.createTs}`);
  await edge("curve first cumulative write", trader, curveBuy(trader), "curve", c.createTs, c.createTs + 1n, true);

  const cRotLast = c.createTs + TWAP_PERIOD_S - 1n;
  await pinNext(cRotLast);
  await R("evm_mine", []);
  await pinNext(cRotLast);
  const c2Rc = await client.waitForTransactionReceipt({ hash: await sendCreator(await curveBuy(creator)()) });
  check("first-write: curve trade lands one second before the first rotation", c2Rc.status === "success", c2Rc.transactionHash);
  // Whether ×1.2 alone fails here is not asserted (the curve's rotation moves
  // fewer zero slots); the app's limit landing is.
  await edge("curve first TWAP rotation", trader, curveBuy(trader), "curve", cRotLast, cRotLast + 1n, false);
}

/* ── a GOLD pool inside its Golden Hour ──
 * floorBase is the figure swapTokenForQuote checks minQuoteOut against BEFORE
 * the waived holders share is added (SigmaPool.sol :685 vs :698). This runs it
 * against the DEPLOYED testnet pool build (older than the .sol): a Gold launch
 * (holders 30 of 70) migrated to its pool, then sold inside its hour. */
async function goldPoolCase(
  client: PublicClient,
  wallet: ReturnType<typeof createWalletClient>,
  sendFrom: (from: Address) => SendTx,
  ctx: { creator: Address; trader: Address; authority: Address }
): Promise<void> {
  console.log("\n── phase 2: a Gold pool inside its Golden Hour ──");
  const { creator, trader, authority } = ctx;
  const sendCreator = sendFrom(creator);
  const sendTrader = sendFrom(trader);
  const chainNow = async () => Number((await client.getBlock({ blockTag: "latest" })).timestamp);
  // The hour AFTER the current one, so the launch → sellout → migrate steps all
  // run outside it; the clock is then moved into it for the sell.
  const hour = (Math.floor((await chainNow()) / 3600) + 1) % 24;
  const createHash = await sendCreator({
    to: CURVE,
    data: encodeFunctionData({
      abi: CREATE_ABI,
      functionName: "createLaunchSplit",
      // 0 team, 40 dev, 30 holders (Gold), hour = next UTC hour, no Big Red.
      args: ["Gold Proof", "GOLDP", 0, hour, "0x0000000000000000000000000000000000000000", 0, 40, 30, 0, 0n],
    }),
    value: 0n,
  });
  const createRc = await client.waitForTransactionReceipt({ hash: createHash });
  let token: Address | null = null;
  for (const log of createRc.logs) {
    try {
      const ev = decodeEventLog({ abi: CREATE_ABI, data: log.data, topics: log.topics });
      if (ev.eventName === "MarketCreated") token = ev.args.token;
    } catch {
      /* other log */
    }
  }
  check("Gold launch created", createRc.status === "success" && !!token, `${token} hour=${hour}`);
  if (!token) return;

  await executeBuy({ client, curve: CURVE, token, account: creator, send: sendCreator, nowSec: await chainNow() }, parseEther("8"), SLIPPAGE_PCT);
  const gradRc = await client.waitForTransactionReceipt({
    hash: await sendTrader({ to: CURVE, data: encodeFunctionData({ abi: LIFECYCLE_ABI, functionName: "graduate", args: [token] }), value: 0n }),
  });
  await client.request({ method: "anvil_impersonateAccount" as never, params: [authority] as never });
  await client.request({ method: "anvil_setBalance" as never, params: [authority, "0x56BC75E2D63100000"] as never });
  const migRc = await client.waitForTransactionReceipt({
    hash: await wallet.sendTransaction({
      account: authority,
      chain: null,
      to: CURVE,
      data: encodeFunctionData({ abi: LIFECYCLE_ABI, functionName: "migrate", args: [token] }),
      value: 0n,
    }),
  });
  await client.request({ method: "anvil_stopImpersonatingAccount" as never, params: [authority] as never });
  check("Gold launch graduated + migrated (fork only)", gradRc.status === "success" && migRc.status === "success", migRc.transactionHash);
  const venue = await resolveVenue(client, CURVE, token);
  if (venue.kind !== "pool") {
    check("Gold launch resolves to its pool", false, JSON.stringify(venue));
    return;
  }
  const pool = venue.address;

  // Into the hour: the next block lands 60 s past its start.
  const now = await chainNow();
  const hourStart = (Math.floor(now / 3600) + 1) * 3600;
  await client.request({ method: "evm_setNextBlockTimestamp" as never, params: [`0x${(hourStart + 60).toString(16)}`] as never });
  await client.request({ method: "evm_mine" as never, params: [] as never });
  const inHour = (await client.readContract({
    address: token,
    abi: [{ type: "function", name: "isGoldHour", stateMutability: "view", inputs: [], outputs: [{ type: "bool" }] }],
    functionName: "isGoldHour",
  })) as boolean;
  check("the Gold token reports its hour", inHour, `chain time ${await chainNow()} hour ${hour}`);

  const held = await readTokenBalance(client, token, creator);
  const amount = held / 200n;
  const sq = await quotePoolSell(client, pool, amount);
  console.log(`Gold sell quote: weiOut=${sq.weiOut} floorBase=${sq.floorBase} fee=${sq.fee}`);
  check("in-hour: weiOut > floorBase (the waiver is added after the floor check)", sq.floorBase !== undefined && sq.weiOut > sq.floorBase, `${sq.weiOut} > ${sq.floorBase}`);
  if (sq.floorBase === undefined) return;

  // Exact approve on the fork so the floor is the only reason a sim can fail.
  await client.waitForTransactionReceipt({ hash: await sendCreator(buildApprove(token, pool, amount)) });
  for (const [label, floor] of [
    ["floorBase + 1 at 0% slippage", sq.floorBase + 1n],
    ["weiOut (the waived figure) as the floor", sq.weiOut],
  ] as const) {
    try {
      await simulateTx(client, creator, buildPoolSell(pool, amount, floor, await chainDeadline(client)), "pool");
      check(`Gold sell with ${label} refused`, false, "simulation passed");
    } catch (e) {
      const err = decodeTradeError(e);
      check(`Gold sell with ${label} → SlippageExceeded`, err.code === "SlippageExceeded", `${err.code}: ${err.message}`);
    }
  }

  // The app's own sell at 0% slippage: floor == floorBase exactly.
  const ethBefore = await client.getBalance({ address: creator });
  const gsell = await executeSell({ client, curve: CURVE, token, account: creator, send: sendCreator }, amount, 0);
  let gasPaid = 0n;
  for (const h of [gsell.approveHash, gsell.hash]) {
    if (!h) continue;
    const rc = await client.getTransactionReceipt({ hash: h });
    gasPaid += rc.gasUsed * rc.effectiveGasPrice;
  }
  const ethGot = (await client.getBalance({ address: creator })) - ethBefore + gasPaid;
  check(
    "Gold in-hour sell at 0% lands: minOut == floorBase, ETH received >= minOut and == weiOut",
    gsell.receipt.status === "success" && gsell.minWeiOut === sq.floorBase && ethGot >= gsell.minWeiOut && ethGot === gsell.quote.weiOut,
    `got=${ethGot} minOut=${gsell.minWeiOut} weiOut=${gsell.quote.weiOut} approve=${gsell.approveHash}`
  );
}

/* ── opening the pool: evmGraduation.ts end to end ── */
async function openPoolCase(
  client: PublicClient,
  wallet: ReturnType<typeof createWalletClient>,
  sendFrom: (from: Address) => SendTx,
  ctx: { creator: Address; trader: Address; authority: Address }
): Promise<void> {
  console.log("\n── open the pool: graduate + migrate from the client (evmGraduation.ts) ──");
  const { creator, trader, authority } = ctx;
  const sendCreator = sendFrom(creator);
  const R = (method: string, params: unknown[]) => client.request({ method: method as never, params: params as never }) as Promise<unknown>;
  // A wallet that is neither the creator, the last buyer nor the authority.
  const stranger = ((await wallet.getAddresses()) as Address[])[2];

  const soldOutMarket = async (name: string, symbol: string, sellOut = true): Promise<Address> => {
    const rc = await client.waitForTransactionReceipt({
      hash: await sendCreator({
        to: CURVE,
        data: encodeFunctionData({
          abi: CREATE_ABI,
          functionName: "createLaunchSplit",
          args: [name, symbol, 0, 255, "0x0000000000000000000000000000000000000000", 0, 70, 0, 0, 0n],
        }),
        value: 0n,
      }),
    });
    let token: Address | null = null;
    for (const log of rc.logs) {
      try {
        const ev = decodeEventLog({ abi: CREATE_ABI, data: log.data, topics: log.topics });
        if (ev.eventName === "MarketCreated") token = ev.args.token;
      } catch {
        /* other log */
      }
    }
    if (!token) throw new Error(`open-pool: ${symbol} create failed`);
    if (sellOut) {
      const ts = Number((await client.getBlock({ blockNumber: rc.blockNumber })).timestamp);
      await executeBuy({ client, curve: CURVE, token, account: creator, send: sendCreator, nowSec: ts }, parseEther("8"), SLIPPAGE_PCT);
    }
    return token;
  };

  // The sender the hook uses for these calls: the limit evmGraduation sized is
  // sent AS GIVEN (tx.gas), never re-estimated, and every send is recorded so
  // "nothing was sent" is checked rather than assumed.
  const sent: { from: Address; gas: bigint | undefined; hash: `0x${string}` }[] = [];
  const lifecycleSend =
    (from: Address, before?: () => Promise<void>): SendTx =>
    async (tx) => {
      if (before) await before();
      const hash = await wallet.sendTransaction({ account: from, chain: null, to: tx.to, data: tx.data, value: tx.value, gas: tx.gas });
      sent.push({ from, gas: tx.gas, hash });
      return hash;
    };
  const refused = async (label: string, run: () => Promise<unknown>, code: string) => {
    const before = sent.length;
    try {
      await run();
      check(label, false, "went through");
    } catch (e) {
      const err = e as EvmTradeError;
      check(
        label,
        err instanceof EvmTradeError && err.code === code && sent.length === before && !/0x[0-9a-f]{8}/i.test(err.message),
        `${err.code}: ${err.message} (sends: ${sent.length - before})`
      );
    }
  };

  // ── not sold out: refused, nothing sent ──
  const live = await soldOutMarket("Open Pool Live", "OPLIVE", false);
  const liveState = await readGraduationState(client, CURVE, live, { probeFrom: stranger });
  check(
    "a market still on its curve reads soldOut=false and is not probed",
    !!liveState && !liveState.soldOut && !liveState.graduated && !liveState.migrated && liveState.authorityOnly === null,
    JSON.stringify(liveState)
  );
  await refused(
    "opening a pool before sellout → NOT_SOLD_OUT, nothing sent",
    () => executeGraduateAndMigrate({ client, curve: CURVE, token: live, account: stranger, send: lifecycleSend(stranger) }),
    "NOT_SOLD_OUT"
  );

  // ── sold out: who may open it on THIS deployment? ──
  const token = await soldOutMarket("Open Pool A", "OPA");
  const gate = await probeMigrateGate(client, CURVE, token, stranger);
  const st0 = await readGraduationState(client, CURVE, token, { probeFrom: stranger });
  console.log(`migrate gate for a stranger on this deployment: ${gate}; state ${JSON.stringify(st0)}`);
  check(
    "sold-out market reads soldOut, not graduated, not migrated, gate probed",
    !!st0 && st0.soldOut && !st0.graduated && !st0.migrated && st0.pool === null && gate !== null && st0.authorityOnly === (gate === "authority"),
    JSON.stringify(st0)
  );
  let opener = stranger;
  if (gate === "authority") {
    // The forked curve predates PR 71: only its authority may migrate. A
    // stranger must be told so BEFORE graduate is sent, and pay nothing.
    await refused(
      "authority-gated deployment: a stranger is refused with POOL_OPEN_AUTHORITY_ONLY, nothing sent",
      () => executeGraduateAndMigrate({ client, curve: CURVE, token, account: stranger, send: lifecycleSend(stranger) }),
      POOL_OPEN_AUTHORITY_ONLY
    );
    const still = await readGraduationState(client, CURVE, token);
    check("…and the market is untouched (not graduated)", !!still && !still.graduated && !still.migrated, JSON.stringify(still));
    const asAuthority = await readGraduationState(client, CURVE, token, { probeFrom: authority });
    check("the authority's own probe passes the gate", asAuthority?.authorityOnly === false, JSON.stringify(asAuthority));
    opener = authority;
    await R("anvil_impersonateAccount", [authority]);
    await R("anvil_setBalance", [authority, "0x56BC75E2D63100000"]);
    console.log("opener = the curve's authority, impersonated ON THE FORK ONLY (this deployment's migrate is authority-only)");
  } else {
    console.log("opener = a stranger (this deployment's migrate is permissionless)");
  }

  try {
    // ── the full path: graduate, then migrate, each at its own limit ──
    const steps: GraduationStep[] = [];
    const before = sent.length;
    const opened = await executeGraduateAndMigrate({
      client,
      curve: CURVE,
      token,
      account: opener,
      send: lifecycleSend(opener),
      onStep: (s) => steps.push(s),
    });
    const mine = sent.slice(before);
    const market = await readMarket(client, CURVE, token);
    const venue = await resolveVenue(client, CURVE, token);
    check(
      "executeGraduateAndMigrate sends graduate then migrate and the pool is the venue",
      steps.join(",") === "graduate,migrate" &&
        mine.length === 2 &&
        !!opened.graduateHash &&
        !!opened.migrateHash &&
        !!market?.migrated &&
        market.pool.toLowerCase() === opened.pool.toLowerCase() &&
        venue.kind === "pool" &&
        venue.seeded &&
        venue.address.toLowerCase() === opened.pool.toLowerCase(),
      `steps=${steps.join(",")} pool=${opened.pool} venue=${JSON.stringify(venue)}`
    );
    const gradRc = await client.getTransactionReceipt({ hash: opened.graduateHash! });
    const migRc = await client.getTransactionReceipt({ hash: opened.migrateHash! });
    console.log(
      `open-pool gas: graduate limit ${mine[0].gas} used ${gradRc.gasUsed}; migrate limit ${mine[1].gas} used ${migRc.gasUsed}`
    );
    check(
      "both steps carried their own estimated limit and landed inside it",
      mine.every((m) => m.gas !== undefined) && gradRc.gasUsed <= mine[0].gas! && migRc.gasUsed <= mine[1].gas! && mine[1].gas! > 1_000_000n,
      `graduate ${gradRc.gasUsed}/${mine[0].gas} migrate ${migRc.gasUsed}/${mine[1].gas}`
    );

    // ── idempotent: a second call sends nothing ──
    const n = sent.length;
    const again = await executeGraduateAndMigrate({ client, curve: CURVE, token, account: opener, send: lifecycleSend(opener) });
    check(
      "a second call on an open pool sends nothing and returns the same pool",
      sent.length === n && again.graduateHash === null && again.migrateHash === null && again.pool.toLowerCase() === opened.pool.toLowerCase(),
      `sends=${sent.length - n} pool=${again.pool}`
    );

    // ── someone else graduated first: only the migrate is sent ──
    const tokenB = await soldOutMarket("Open Pool B", "OPB");
    await client.waitForTransactionReceipt({
      hash: await sendFrom(trader)({ to: CURVE, data: encodeFunctionData({ abi: LIFECYCLE_ABI, functionName: "graduate", args: [tokenB] }), value: 0n }),
    });
    const stepsB: GraduationStep[] = [];
    const nB = sent.length;
    const openedB = await executeGraduateAndMigrate({
      client,
      curve: CURVE,
      token: tokenB,
      account: opener,
      send: lifecycleSend(opener),
      onStep: (s) => stepsB.push(s),
    });
    check(
      "graduated by someone else → only migrate is sent",
      stepsB.join(",") === "migrate" && sent.length - nB === 1 && openedB.graduateHash === null && !!openedB.migrateHash && (await resolveVenue(client, CURVE, tokenB)).kind === "pool",
      `steps=${stepsB.join(",")} sends=${sent.length - nB}`
    );

    // ── a wallet that cannot cover the fee is told before anything is sent ──
    const tokenC = await soldOutMarket("Open Pool C", "OPC");
    const openerBalance = await client.getBalance({ address: opener });
    await R("anvil_setBalance", [opener, "0x3e8"]);
    await refused(
      "too little ETH for the fee → INSUFFICIENT_FUNDS with the figure, nothing sent",
      () => executeGraduateAndMigrate({ client, curve: CURVE, token: tokenC, account: opener, send: lifecycleSend(opener) }),
      "INSUFFICIENT_FUNDS"
    );
    await R("anvil_setBalance", [opener, `0x${openerBalance.toString(16)}`]);
    // ── enough for graduate, not for the migrate that must follow: refused
    //    BEFORE graduate, so no fee is spent on a pool this wallet cannot open.
    //    The first run's graduate limit, priced at twice the gas price, covers
    //    graduate at any fee cap the check uses and is far below the migrate
    //    ceiling it also requires. ──
    const gasPriceNow = await client.getGasPrice();
    await R("anvil_setBalance", [opener, `0x${(mine[0].gas! * gasPriceNow * 2n).toString(16)}`]);
    await refused(
      `ETH for graduate but not for migrate (ceiling ${MIGRATE_GAS_CEILING} gas) → INSUFFICIENT_FUNDS before graduate, nothing sent`,
      () => executeGraduateAndMigrate({ client, curve: CURVE, token: tokenC, account: opener, send: lifecycleSend(opener) }),
      "INSUFFICIENT_FUNDS"
    );
    await R("anvil_setBalance", [opener, `0x${openerBalance.toString(16)}`]);
    check(
      "the migrate ceiling in the fee check is above the migrate limit actually sent",
      MIGRATE_GAS_CEILING > mine[1].gas!,
      `ceiling ${MIGRATE_GAS_CEILING} vs limit ${mine[1].gas}`
    );

    // ── the gate probe gets no answer: graduate is NOT sent on a guess. The
    //    client is the real one except that an eth_call of migrate() fails the
    //    way a dropped request does (no revert data to decode). ──
    const migrateData = encodeFunctionData({ abi: LIFECYCLE_ABI, functionName: "migrate", args: [tokenC] });
    let probes = 0;
    const deafClient = {
      ...client,
      call: async (args: Parameters<PublicClient["call"]>[0]) => {
        if (args.data === migrateData) {
          probes++;
          throw new Error("fetch failed");
        }
        return client.call(args);
      },
    } as PublicClient;
    await refused(
      "gate probe unanswered → POOL_OPEN_GATE_UNKNOWN (retryable), graduate not sent",
      () => executeGraduateAndMigrate({ client: deafClient, curve: CURVE, token: tokenC, account: opener, send: lifecycleSend(opener) }),
      POOL_OPEN_GATE_UNKNOWN
    );
    const afterDeaf = await readGraduationState(client, CURVE, tokenC);
    check(
      "…after the probe was asked twice, and the market is untouched",
      probes === 2 && !!afterDeaf && !afterDeaf.graduated && !afterDeaf.migrated,
      `probes=${probes} state=${JSON.stringify(afterDeaf)}`
    );

    // ── the user declines the graduate signature while someone else lands
    //    graduate: the refusal stands, and migrate is NOT sent in its place. ──
    const tokenD = await soldOutMarket("Open Pool D", "OPD");
    const decliningSend: SendTx = async () => {
      await client.waitForTransactionReceipt({
        hash: await sendFrom(trader)({ to: CURVE, data: encodeFunctionData({ abi: LIFECYCLE_ABI, functionName: "graduate", args: [tokenD] }), value: 0n }),
      });
      throw new Error("User rejected the request.");
    };
    const stepsD: GraduationStep[] = [];
    await refused(
      "a declined graduate signature → USER_REJECTED even though someone else graduated meanwhile, nothing sent",
      () =>
        executeGraduateAndMigrate({ client, curve: CURVE, token: tokenD, account: opener, send: decliningSend, onStep: (s) => stepsD.push(s) }),
      "USER_REJECTED"
    );
    const afterDecline = await readGraduationState(client, CURVE, tokenD);
    check(
      "…and the run stopped at graduate: migrate was never prepared, the market is graduated by the other caller only",
      stepsD.join(",") === "graduate" && !!afterDecline && afterDecline.graduated && !afterDecline.migrated,
      `steps=${stepsD.join(",")} state=${JSON.stringify(afterDecline)}`
    );

    // ── losing the race ON CHAIN: our graduate is mined after someone else's
    //    and reverts AlreadyGraduated. That is "done", and migrate still lands. ──
    let raced = false;
    const racingSend = lifecycleSend(opener, async () => {
      if (raced) return;
      raced = true;
      await client.waitForTransactionReceipt({
        hash: await sendFrom(trader)({ to: CURVE, data: encodeFunctionData({ abi: LIFECYCLE_ABI, functionName: "graduate", args: [tokenC] }), value: 0n }),
      });
    });
    const nC = sent.length;
    const openedC = await executeGraduateAndMigrate({ client, curve: CURVE, token: tokenC, account: opener, send: racingSend });
    const lostRc = await client.getTransactionReceipt({ hash: sent[nC].hash });
    check(
      "a graduate that loses the race on chain (reverted) is treated as done; migrate lands",
      lostRc.status === "reverted" && openedC.graduateHash === null && !!openedC.migrateHash && (await resolveVenue(client, CURVE, tokenC)).kind === "pool",
      `our graduate ${lostRc.status}; migrate ${openedC.migrateHash}`
    );
  } finally {
    if (opener === authority) await R("anvil_stopImpersonatingAccount", [authority]);
  }
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(e);
    process.exit(1);
  }
);
