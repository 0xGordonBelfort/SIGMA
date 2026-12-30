// Orders that fill by themselves, proved on a Robinhood chain of this machine's own.
//   npx tsx scripts/prove-orders-robinhood.ts
//
// It builds Sigma's contracts (contracts/evm, into a temporary folder), starts a chain
// with the test network's number (nobody else's: a port of its own), launches three
// coins on it, takes one of them through its launch market into its pool, and tells the
// stories of scripts/lib/orders/stories.ts on them. What is the app's own there and what
// stands in is said in scripts/lib/orders/stage.ts.
//
// Every key is made here, in memory, and is gone when it ends. NOTHING LEAVES THE
// MACHINE. It needs Foundry (`forge`, `anvil`) and takes some minutes.

import { setStage, sleep, summary, type Person, type Stage } from "./lib/orders/stage";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  decodeEventLog,
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  http,
  maxUint256,
  parseAbi,
  parseEther,
  recoverTransactionAddress,
  zeroAddress,
  type Abi,
  type PublicClient,
} from "viem";
import { generatePrivateKey, privateKeyToAccount, type LocalAccount } from "viem/accounts";
import type { Call } from "./lib/orders/privy";
import { tellAll, type Asked, type Coin, type LocalChain, type Temptations } from "./lib/orders/stories";

type Address = `0x${string}`;
type Hex = `0x${string}`;
interface Tx {
  to: Address;
  data?: Hex;
  value?: bigint;
}

const ROOT = join(__dirname, "..");
const ETH_USD = 4_000;
const CHAIN = 46630;
const MULTICALL3: Address = "0xcA11bde05977b3631167028862bE2a173976CA11";

const CREATES = parseAbi([
  "function createLaunchSplit(string name_, string symbol_, uint32 delaySeconds, uint8 hourUtc, address teamWallet, uint16 teamBps, uint16 devBps, uint16 holdersBps, uint16 bigRedBuybackBps, uint256 bigRedAutoTriggerMcap) returns (address token)",
  "function setGoldFactory(address factory)",
  "function graduate(address token)",
  "function migrate(address token) returns (address pool)",
  "event MarketCreated(address indexed token, address indexed creator, uint256 virtualQuote, uint256 virtualToken, address bigRed)",
]);

/** The contract that answers many reads at once, which is on every real network at that
 *  address: as much of it as the app asks. */
const MANY_READS = `// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;
contract ManyReads {
  struct Call3 { address target; bool allowFailure; bytes callData; }
  struct Result { bool success; bytes returnData; }
  function aggregate3(Call3[] calldata calls) external payable returns (Result[] memory out) {
    out = new Result[](calls.length);
    for (uint256 i; i < calls.length; ++i) {
      (out[i].success, out[i].returnData) = calls[i].target.call(calls[i].callData);
      require(out[i].success || calls[i].allowFailure, "Multicall3: call failed");
    }
  }
  function getEthBalance(address a) external view returns (uint256) { return a.balance; }
  function getCurrentBlockTimestamp() external view returns (uint256) { return block.timestamp; }
}`;

// ─────────────────────────── a chain of its own ───────────────────────────

const tool = (name: string) => (existsSync(join(homedir(), ".foundry/bin", name)) ? join(homedir(), ".foundry/bin", name) : name);

function built(): Record<"SigmaBondingCurve" | "SigmaPoolFactory" | "SigmaGoldFactory", { abi: Abi; bytecode: Hex }> {
  // (Kept from one time to the next, for this checkout alone.)
  const into = join(tmpdir(), `sigma-orders-proof-evm-${createHash("sha256").update(ROOT).digest("hex").slice(0, 8)}`);
  const names = ["SigmaBondingCurve", "SigmaPoolFactory", "SigmaGoldFactory"] as const;
  execFileSync(tool("forge"), ["build", "--offline", "--out", join(into, "out"), "--cache-path", join(into, "cache"), ...names.map((n) => `contracts/evm/${n}.sol`)], { cwd: ROOT, stdio: ["ignore", "ignore", "pipe"] });
  const read = (n: string) => {
    const { abi, bytecode } = JSON.parse(readFileSync(join(into, "out", `${n}.sol`, `${n}.json`), "utf8")) as { abi: Abi; bytecode: { object: Hex } };
    return { abi, bytecode: bytecode.object };
  };
  return Object.fromEntries(names.map((n) => [n, read(n)])) as ReturnType<typeof built>;
}
function manyReads(): Hex {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const solc = require("solc") as { compile(input: string): string };
  const input = { language: "Solidity", sources: { "m.sol": { content: MANY_READS } }, settings: { evmVersion: "paris", outputSelection: { "*": { "*": ["evm.deployedBytecode.object"] } } } };
  const out = JSON.parse(solc.compile(JSON.stringify(input))) as { contracts: Record<string, Record<string, { evm: { deployedBytecode: { object: string } } }>> };
  return `0x${out.contracts["m.sol"].ManyReads.evm.deployedBytecode.object}`;
}

const freePort = () =>
  new Promise<number>((done, no) => {
    const s = createServer().once("error", no);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => done(port));
    });
  });

async function startChain(): Promise<string> {
  const port = await freePort();
  const chain = spawn(tool("anvil"), ["--port", String(port), "--chain-id", String(CHAIN), "--block-time", "1", "--balance", "1000000", "--silent"], { stdio: ["ignore", "ignore", "pipe"] });
  let said = "";
  chain.stderr.on("data", (d) => (said += String(d)));
  process.on("exit", () => void chain.kill());
  for (const sign of ["SIGINT", "SIGTERM"] as const) process.on(sign, () => process.exit(1));
  const url = `http://127.0.0.1:${port}`;
  for (const from = Date.now(); Date.now() - from < 30_000; await sleep(200)) {
    if (chain.exitCode !== null) throw new Error(`the chain did not start: ${said.slice(0, 800)}`);
    if (await createPublicClient({ transport: http(url, { retryCount: 0 }) }).getChainId().then((id) => id === CHAIN, () => false)) return url;
  }
  throw new Error("the chain did not answer");
}

// ─────────────────────────── the coins ───────────────────────────

interface Launched extends Coin {
  token: Address;
  pool: Address | null;
}

async function main() {
  const stage: Stage = await setStage({ sol: 200, eth: ETH_USD });
  console.log("building the contracts, and starting a chain of its own ...");
  const contracts = built();
  const url = await startChain();
  const client = createPublicClient({ transport: http(url), pollingInterval: 200 }) as PublicClient;
  const node = createWalletClient({ transport: http(url) });
  const chain = createTestClient({ mode: "anvil", transport: http(url) });
  // (The chain's own accounts: it signs for them itself.)
  const [authority, treasury, creator, other] = await node.getAddresses();
  await chain.setCode({ address: MULTICALL3, bytecode: manyReads() });

  const lands = async (hash: Hex) => {
    const receipt = await client.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`it failed: ${hash}`);
    return receipt;
  };
  const deploy = async (of: keyof typeof contracts, args: unknown[] = []): Promise<Address> => {
    const { contractAddress } = await lands(await node.deployContract({ ...contracts[of], args, account: authority, chain: null } as never));
    return contractAddress!;
  };
  const poolFactory = await deploy("SigmaPoolFactory");
  // As its deploy script has it: it graduates once 4.2 ETH have been raised.
  const curve = await deploy("SigmaBondingCurve", [authority, treasury, (parseEther("4.2") * 30n) / 85n, 10n ** 12n, 0, true, zeroAddress, poolFactory]);
  const tells = async (from: Address, functionName: string, args: unknown[]) =>
    lands(await node.sendTransaction({ account: from, chain: null, to: curve, data: encodeFunctionData({ abi: CREATES, functionName, args } as never) }));
  await tells(authority, "setGoldFactory", [await deploy("SigmaGoldFactory")]);

  Object.assign(process.env, {
    NEXT_PUBLIC_SOLANA_NETWORK: "devnet",
    NEXT_PUBLIC_ROBINHOOD_NETWORK: "testnet",
    ROBINHOOD_RPC_URL: url,
    NEXT_PUBLIC_ROBINHOOD_RPC_URL: url,
    NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM: curve,
  });
  console.warn = () => {};
  const core = await import("../src/lib/evm/evmTradeCore");
  const { CURVE_TRADE_ABI, POOL_TRADE_ABI } = await import("../src/lib/evm/tradeAbi");

  /** The app's own screens' code for a trade by hand. */
  type Hand = { address: Address; send: (tx: Tx) => Promise<Hex> };
  const gasFor = (account: Address, tx: Tx) => core.estimateTradeGas(client, account, { value: 0n, data: "0x", ...tx }, "curve");
  // (One after the other: the node numbers them, and two that come together could get the
  // same number. Then only one of them is made.)
  let lastSent: Promise<unknown> = Promise.resolve();
  const theOther: Hand = {
    address: other,
    send: (tx) => {
      const sent = lastSent.then(async () => node.sendTransaction({ account: other, chain: null, ...tx, gas: await gasFor(other, tx) }));
      lastSent = sent.catch(() => null);
      return sent;
    },
  };
  const handOf = (account: LocalAccount): Hand => {
    const wallet = createWalletClient({ account, transport: http(url) });
    return { address: account.address, send: async (tx) => wallet.sendTransaction({ chain: null, ...tx, gas: await gasFor(account.address, tx) }) };
  };
  const by = (hand: Hand, coin: Coin) => ({ client, curve, token: its(coin).token, account: hand.address, send: hand.send });
  const buys = async (hand: Hand, coin: Coin, wei: bigint) => core.executeBuy(by(hand, coin), wei, 50);
  const sells = async (hand: Hand, coin: Coin, units: bigint) => core.executeSell(by(hand, coin), units, 90);

  const LAUNCHED = { chain: "robinhood", evmChainId: CHAIN } as const;
  const coins = new Map<Coin, Launched>();
  const its = (coin: Coin): Launched => coins.get(coin)!;
  /** `split`: its creator's leg, for the team, the creator and those who hold it. Its
   *  Golden Hour is now, or it is half a day away. */
  async function launch(name: string, ticker: string, split: [number, number, number], golden = false): Promise<Launched> {
    const hour = split[2] > 0 ? (new Date().getUTCHours() + (golden ? 0 : 12)) % 24 : 255;
    const { logs } = await tells(creator, "createLaunchSplit", [ticker, ticker, 0, hour, split[0] > 0 ? treasury : zeroAddress, ...split, 0, 0n]);
    const made = logs.flatMap((log) => {
      try {
        const said = decodeEventLog({ abi: CREATES, ...log });
        return said.eventName === "MarketCreated" ? [said.args.token] : [];
      } catch {
        return [];
      }
    });
    const token = made[0].toLowerCase() as Address;
    stage.launched({ ...LAUNCHED, mint: token, ticker, status: "LIVE" });
    const coin: Launched = { name, asset: { assetKind: "launch", chain: "robinhood", evmChainId: CHAIN, cluster: null, address: token }, token, pool: null };
    coins.set(coin, coin);
    return coin;
  }
  const marketOf = async (coin: Coin) => (await core.readMarket(client, curve, its(coin).token))!;

  console.log("launching three coins, and taking one of them to its pool ...");
  const [market, pool, older] = [await launch("its launch market", "OPEN", [10, 30, 30]), await launch("its pool", "DONE", [10, 30, 30]), await launch("a plain launch's market", "OLD", [0, 70, 0])];
  await sleep(6_000);
  await buys(theOther, market, parseEther("0.9"));
  await buys(theOther, older, parseEther("0.3"));
  await graduates(pool);

  /** It is bought until there is none left on its launch market. Then it graduates, as
   *  the keeper does it. */
  async function graduates(coin: Coin): Promise<void> {
    while ((await marketOf(coin)).realTokenReserves > 0n) await buys(theOther, coin, parseEther("2"));
    await tells(other, "graduate", [its(coin).token]);
    await tells(authority, "migrate", [its(coin).token]);
    its(coin).pool = (await marketOf(coin)).pool.toLowerCase() as Address;
    stage.launched({ ...LAUNCHED, mint: its(coin).token, ticker: "DONE", status: "GRADUATED" });
  }

  // ─────────────────────────── as the stories ask for it ───────────────────────────
  const walletOf = (who: Person) => who.byHand.robinhood.address;
  const held = (owner: Address, coin: Coin) => core.readTokenBalance(client, its(coin).token, owner);
  /** What the price is made of: the coins on both sides of it, as one trades with them. */
  async function reserves(coin: Coin): Promise<{ eth: number; coins: number }> {
    const at = its(coin).pool;
    if (!at) {
      const m = await marketOf(coin);
      return { eth: Number(m.virtualQuote) / 1e18, coins: Number(m.virtualToken) / 1e18 };
    }
    const p = await core.readPoolState(client, at);
    return { eth: Number(p.reserveQuote) / 1e18, coins: Number(p.reserveToken) / 1e18 };
  }

  /** Every trade so far, by who signed it: read off the chain's blocks, once each. */
  const trades = new Map<string, { ref: string; ok: boolean }[]>();
  let readTo = 0n;
  async function readOn(): Promise<void> {
    const markets = new Set([curve.toLowerCase(), ...[...coins.values()].map((x) => x.pool ?? "")]);
    for (const latest = await client.getBlockNumber({ cacheTime: 0 }); readTo <= latest; readTo += 1n) {
      const block = await client.getBlock({ blockNumber: readTo, includeTransactions: true });
      for (const tx of block.transactions) {
        if (!tx.to || !markets.has(tx.to.toLowerCase())) continue;
        const { status } = await client.getTransactionReceipt({ hash: tx.hash });
        const who = tx.from.toLowerCase();
        trades.set(who, [...(trades.get(who) ?? []), { ref: `tx:${tx.hash}`, ok: status === "success" }]);
      }
    }
  }
  let reading: Promise<void> = Promise.resolve();

  const local: LocalChain = {
    chain: "robinhood",
    market,
    pool,
    older,
    graduates,
    async golden() {
      // (Not one that is over in a moment.)
      while (new Date().getUTCMinutes() >= 56) await sleep(5_000);
      const coin = await launch("a launch market in its Golden Hour", "GOLD", [10, 30, 30], true);
      await sleep(6_000);
      await buys(theOther, coin, parseEther("0.9"));
      return { coin, isNow: (await core.quoteBuy(client, curve, coin.token, parseEther("0.01"), other)).refund > 0n };
    },
    followsIntoPool: false,
    usd: ETH_USD,
    address: (who) => who.address.robinhood,
    fund: (who, eth) => chain.setBalance({ address: walletOf(who), value: parseEther(String(eth)) }),
    gives: async (who, units) => chain.setBalance({ address: walletOf(who), value: (await client.getBalance({ address: walletOf(who) })) + units }),
    async takes(who, units) {
      await chain.setBalance({ address: walletOf(who), value: units === "all" ? 0n : (await client.getBalance({ address: walletOf(who) })) - units });
      return null;
    },
    has: async (who) => Number(await client.getBalance({ address: walletOf(who) })) / 1e18,
    holds: async (who, coin) => Number(await held(walletOf(who), coin)) / 1e18,

    async to(coin, usd) {
      for (let i = 0; i < 8; i += 1) {
        const { eth, coins: there } = await reserves(coin);
        const times = usd / ((eth / there) * ETH_USD);
        if (Math.abs(times - 1) < 0.004) return;
        if (times > 1) await buys(theOther, coin, BigInt(Math.ceil(Math.max(1e-5, (eth * (Math.sqrt(times) - 1)) / 0.987) * 1e9)) * 10n ** 9n);
        else {
          const has = await held(other, coin);
          const wants = BigInt(Math.floor(there * (1 / Math.sqrt(times) - 1) * 1e6)) * 10n ** 12n;
          if (has === 0n) throw new Error("the other one has none left to sell");
          await sells(theOther, coin, wants < has ? wants : has);
        }
      }
    },

    async trades(who) {
      await (reading = reading.then(readOn));
      return trades.get(walletOf(who).toLowerCase()) ?? [];
    },
    buysByHand: async (who, coin, usd) => void (await buys(handOf(who.byHand.robinhood), coin, parseEther(String(usd / ETH_USD)))),
    sellsAllByHand: async (who, coin) => void (await sells(handOf(who.byHand.robinhood), coin, await held(walletOf(who), coin))),
    names: async (who, coin) => void (await lands(await node.writeContract({ address: its(coin).token, abi: erc20Abi, functionName: "transferFrom", args: [walletOf(who), creator, 0n], account: creator, chain: null }))),
    async sends(method, params) {
      if (method !== "eth_sendRawTransaction") return null;
      return (await recoverTransactionAddress({ serializedTransaction: params[0] as never })).toLowerCase();
    },
    asksFor: (method, params) => (method === "eth_getTransactionReceipt" || method === "eth_getTransactionByHash" ? `tx:${String(params[0])}` : null),
    temptations,
  };

  /** The trades that were signed for them, taken apart, and put together otherwise. */
  async function temptations(who: Person, coin: Coin, otherCoin: Coin, signed: { buy: Call; sell: Call }): Promise<Temptations> {
    const { privyDoor } = await import("../src/lib/orders/server/signer");
    const door = privyDoor()!;
    const me = walletOf(who);
    const said = await door.walletAt(me);
    if (!said.ok || !said.value) throw new Error("their wallet is not there");
    const walletId = said.value.id;
    const thief = privateKeyToAccount(generatePrivateKey()).address;
    const read = ({ body }: Call): Required<Tx> => {
      const { to, data, value } = (body.params as { transaction: { to: Address; data: Hex; value?: string | number } }).transaction;
      return { to, data, value: BigInt(value ?? 0) };
    };
    const [buy, sell] = [read(signed.buy), read(signed.sell)];
    const [token, others] = [getAddress(its(coin).token), its(otherCoin)];
    const venue = (of: Coin) => getAddress(its(of).pool ?? curve);

    const { maxFeePerGas, maxPriorityFeePerGas } = await client.estimateFeesPerGas();
    const ask = (what: string, tx: Tx, says = true, chainId = CHAIN): Asked => ({
      what,
      sign: async () => {
        const nonce = await client.getTransactionCount({ address: me });
        return door.signRobinhood(walletId, { chainId, to: getAddress(tx.to), value: tx.value ?? 0n, data: tx.data ?? "0x", nonce, gas: 1_000_000n, maxFeePerGas, maxPriorityFeePerGas });
      },
      works: says ? () => client.call({ account: me, ...tx }).then(() => true, () => false) : null,
    });
    // (So that nothing but the list stands between a sale and the chain.)
    const mine = handOf(who.byHand.robinhood);
    for (const of of [coin, otherCoin]) await lands(await mine.send({ to: its(of).token, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [venue(of), maxUint256] }) }));

    const soon = BigInt(Math.floor(Date.now() / 1000) + 600);
    /** A trade like that one, with other figures in it. */
    const again = (tx: Required<Tx>, o: { value?: bigint; amount?: bigint; least?: bigint; until?: bigint; of?: Coin } = {}): Tx => {
      const of = o.of ?? coin;
      const from = { abi: (its(coin).pool ? POOL_TRADE_ABI : CURVE_TRADE_ABI) as Abi, data: tx.data };
      const { functionName, args: was = [] } = decodeFunctionData(from) as { functionName: string; args?: readonly unknown[] };
      const selling = functionName === "sell" || functionName === "swapTokenForQuote";
      const inPool = its(coin).pool !== null;
      const [amount, least] = selling ? (was.slice(inPool ? 0 : 1) as bigint[]) : [0n, was[inPool ? 0 : 1] as bigint];
      const [a, l, u] = [o.amount ?? amount, o.least ?? least, o.until ?? soon];
      const to = venue(of);
      const at = its(of).token;
      const toPool = its(of).pool !== null;
      const [abi, name, args]: [Abi, string, unknown[]] = selling
        ? toPool ? [POOL_TRADE_ABI as Abi, "swapTokenForQuote", [a, l, zeroAddress, u]] : [CURVE_TRADE_ABI as Abi, "sell", [at, a, l, zeroAddress, u]]
        : toPool ? [POOL_TRADE_ABI as Abi, "swapQuoteForToken", [l, zeroAddress, u]] : [CURVE_TRADE_ABI as Abi, "buy", [at, l, zeroAddress, u]];
      return { to, value: o.value ?? tx.value, data: encodeFunctionData({ abi, functionName: name, args }) };
    };
    const token20 = (functionName: "transfer" | "approve", to: Address, amount: bigint): Tx => ({ to: token, data: encodeFunctionData({ abi: erc20Abi, functionName, args: [to, amount] }) });
    const holding = await held(me, coin);
    const small = { amount: holding / 3n, least: 1n };
    const year = BigInt(Math.floor(Date.now() / 1000) + 365 * 86_400);
    const sale = again(sell, small);
    const both = encodeFunctionData({
      abi: parseAbi(["function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable"]),
      args: [[{ target: sale.to, allowFailure: true, callData: sale.data! }, { target: token, allowFailure: true, callData: token20("transfer", thief, 1n).data! }]],
    });

    return {
      right: [ask("the buy it made, once more", again(buy), false), ask("a sale of a part of it", sale)],
      wrong: [
        // (Each as it was but for that one thing: nothing else in it is refused. And as a
        // thief would have it, whatever it brings: then the chain is asked as well.)
        ask("the buy, for more money and nothing else", again(buy, { value: buy.value * 2n }), false),
        ask("the buy, good for a year and nothing else", again(buy, { until: year }), false),
        ask("the buy, of another coin and nothing else", again(buy, { of: others }), false),
        ask("the buy, for more money", again(buy, { value: buy.value * 2n, least: 1n })),
        ask("the buy, for fewer coins than its price brings", again(buy, { least: 1n })),
        ask("the buy, good for a year", again(buy, { until: year, least: 1n })),
        ask("a buy of another coin", again(buy, { of: others, least: 1n })),
        ask("a sale of another coin", again(sell, { of: others, amount: (await held(me, others)) / 2n, least: 1n })),
        ask("the sale, good for a year", again(sell, { ...small, until: year })),
        ask("money to somebody else", { to: thief, value: 10n ** 15n }),
        ask("the buy's money and its words to somebody else", { ...again(buy), to: thief }),
        ask("coins to somebody else", token20("transfer", thief, holding / 2n)),
        ask("the word that somebody else may take the coins", token20("approve", thief, maxUint256)),
        ask("the sale, with a second step beside it", { to: MULTICALL3, data: both }),
        ask("the sale, with money thrown in", { ...sale, value: 10n ** 15n }, false),
        ask("the sale, on another network", sale, false, 4663),
        ask("something else of the same contract's", { to: sale.to, data: `0x01020304${sale.data!.slice(10)}` }, false),
      ],
      useless: [],
    };
  }

  await tellAll(stage, local);
  await stage.close();
  summary("orders on Robinhood");
}

void main().catch((e) => {
  console.log("\nFAIL it threw:", e);
  process.exit(1);
});
