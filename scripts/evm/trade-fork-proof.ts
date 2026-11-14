/**
 * Fork proof for Robinhood curve trading (phase 1).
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
  chainDeadline,
  deadline,
  simulateTx,
  decodeTradeError,
  estimateTradeGas,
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

const FORK_URL = process.env.ROBINHOOD_TESTNET_RPC ?? "https://rpc.testnet.chain.robinhood.com/rpc";
const CURVE = "0x8a6286c6a1eea7564f38287537b940cfd5a786d7" as Address;
const REFERENCE_TOKEN = "0x5Ac7f8109f56d3C0CB0aD132e7b4032E6166bC9E" as Address;
const SLIPPAGE_PCT = 1;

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
    // The same gas rule the app's send uses (useEvmTrade): a pending-block
    // estimate × 1.2, passed as the limit. Each limit is kept by hash so the
    // proof can show the mined transaction fit inside it.
    const gasLimits = new Map<string, bigint>();
    let tokenForKind: Address | null = null;
    const send: SendTx = async (tx) => {
      const kind = tokenForKind && tx.to.toLowerCase() === tokenForKind.toLowerCase() ? "erc20" : "curve";
      const gas = await estimateTradeGas(client, account, tx, kind);
      const hash = await wallet.sendTransaction({ account, chain: null, to: tx.to, data: tx.data, value: tx.value, gas });
      gasLimits.set(hash.toLowerCase(), gas);
      return hash;
    };
    const fitsGas = async (label: string, hash: string) => {
      const rc = await client.getTransactionReceipt({ hash: hash as `0x${string}` });
      const limit = gasLimits.get(hash.toLowerCase());
      check(`${label} fits the app's gas limit`, limit !== undefined && rc.gasUsed <= limit, `used=${rc.gasUsed} limit=${limit}`);
    };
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

    tokenForKind = token;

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
    await fitsGas("buy", buy.hash);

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
    if (sell.approveHash) await fitsGas("approve", sell.approveHash);
    await fitsGas("sell", sell.hash);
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

    // ── the sellout buy: where a "latest" gas estimate came up short ──
    // The buy that empties the curve is clamped and re-priced, and makes the
    // curve's once-per-second observation write. Phase 2's fork run measured a
    // latest-block estimate of 190,423 against ~212k used. Mine it in a fresh
    // second, at the app's gas limit, and require it to land.
    await client.request({ method: "evm_increaseTime" as never, params: [1] as never });
    const sellout = await executeBuy(
      { client, curve: CURVE, token, account, send, nowSec: await forkNow() },
      parseEther("10"),
      100
    );
    await fitsGas("sellout buy", sellout.hash);
    const after = await resolveVenue(client, CURVE, token);
    check("sellout buy emptied the curve", after.kind === "graduating", JSON.stringify(after));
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

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(e);
    process.exit(1);
  }
);
