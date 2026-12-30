// Self-check for a trade on Robinhood (tradeEvm.ts).
//   npx tsx src/lib/orders/server/tradeEvm.check.ts
//
// ── HELD AGAINST THE APP'S OWN TRADES ──
// The page's Buy and Sell are the app's trade core (src/lib/evm/evmTradeCore.ts
// `executeBuy`, `executeSell`) with a wallet behind it. They run here as they are,
// against a small chain in memory; beside them, on the same coins and for the same
// amounts, the trader that acts while an owner is away. The two must ask for the
// same thing: the same contract, the same call, the same money, the same least. A
// change to either that the other does not have fails here.
//
// Each transaction is also held to the list that its owner would have signed
// (permit/rules.ts), read as Privy reads one (scripts/lib/orders/privyRules.ts).
//
// The chain below knows a launch market, a pool and a token by the ABIs the app
// calls them with, and does their sums simply. What the real contracts do is for
// scripts/prove-orders-robinhood.ts. NOTHING LEAVES THE MACHINE, and every key is
// made here and is gone when it ends.

import { answerWith, nobody, turnedAway } from "../../../../scripts/lib/orders/offline";
import "../../../../scripts/lib/orders/serverOnly";
import {
  createPublicClient,
  decodeFunctionData,
  encodeAbiParameters,
  encodeErrorResult,
  encodeEventTopics,
  encodeFunctionResult,
  erc20Abi,
  http,
  keccak256,
  multicall3Abi,
  numberToHex,
  parseTransaction,
  recoverTransactionAddress,
  serializeTransaction,
  zeroAddress,
  type PublicClient,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import { ethereumSubject, refusedBy, type ImitationRule } from "../../../../scripts/lib/orders/privyRules";
import { MONEY_SPENT } from "../copy";
import type { Cannot, Signed, TradeAsk } from "../hand/ports";
import type { PrivyDoor, RobinhoodTx, Said } from "../permit/ports";
import type { Grant } from "../permit/types";
import type { FillSizing, OrderKind, OrderRecord } from "../types";

type Address = `0x${string}`;
type Hex = `0x${string}`;

const CURVE = "0x00000000000000000000000000000000000c0a7e";
const NODE = "https://robinhood.invalid/";
Object.assign(process.env, {
  NEXT_PUBLIC_ROBINHOOD_NETWORK: "testnet",
  NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM: CURVE,
  ROBINHOOD_RPC_URL: NODE,
  NEXT_PUBLIC_ROBINHOOD_RPC_URL: NODE,
  NEXT_PUBLIC_SOLANA_NETWORK: "devnet",
});
for (const name of ["SPOT_ORDERS_FEE_ETH", "NEXT_PUBLIC_EVM_SPONSOR"]) delete process.env[name];

let pass = 0;
let fail = 0;
let last = "nothing yet";
let finished = false;
const print = console.log.bind(console);
process.on("exit", () => {
  if (finished) return;
  print(`FAIL the check stopped in the middle, after: ${last}`);
  process.exitCode = 1;
});
const show = (v: unknown) => String(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x))).slice(0, 900);
function check(name: string, ok: boolean, got: unknown = ""): boolean {
  last = name;
  if (ok) pass += 1;
  else {
    fail += 1;
    if (fail < 40) print(`FAIL ${name}${got === "" ? "" : `: ${show(got)}`}`);
  }
  return ok;
}

/** Numbers as they come, the same on every run. */
let seed = Number(process.argv[2] ?? 20_261_229);
function random(): number {
  seed = (Math.imul(seed ^ (seed >>> 15), 2_246_822_519) + 0x9e3779b9) | 0;
  const t = Math.imul(seed ^ (seed >>> 13), 3_266_489_917);
  return ((t ^ (t >>> 16)) >>> 0) / 2 ** 32;
}
const between = (from: number, to: number) => from + random() * (to - from);
const ETH = 10n ** 18n;
const eth = (n: number) => BigInt(Math.round(n * 1e9)) * 10n ** 9n;
const low = (a: string) => a.toLowerCase();

// ─────────────────────────── a small chain ───────────────────────────

interface Market {
  creator: string;
  virtualQuote: bigint;
  virtualToken: bigint;
  realToken: bigint;
  graduated: boolean;
  finalized: boolean;
  migrated: boolean;
  pool: string;
  opensAt: bigint;
  /** Its Golden Hour: a part of the fee is given back. */
  golden?: boolean;
}
interface Pool {
  token: string;
  quote: string;
  reserveQuote: bigint;
  reserveToken: bigint;
  seeded: boolean;
}
interface Log {
  address: string;
  topics: Hex[];
  data: Hex;
  blockNumber: bigint;
  logIndex: number;
  transactionHash: Hex;
}
const chain = {
  id: 0,
  block: 1_000n,
  /** By how many seconds its clock is off. */
  clockOff: 0,
  baseFee: 100_000_000n as bigint | null,
  tip: 0n,
  markets: new Map<string, Market>(),
  pools: new Map<string, Pool>(),
  /** Of a token and a wallet; of a token, a wallet and who may take. */
  tokens: new Map<string, bigint>(),
  leaves: new Map<string, bigint>(),
  coins: new Map<string, bigint>(),
  used: new Map<string, number>(),
  receipts: new Map<string, { status: "0x1" | "0x0"; blockNumber: bigint }>(),
  logs: [] as Log[],
  sent: [] as Hex[],
  paused: false,
  /** What every trade that is tried out meets. */
  refuses: null as string | null,
  gas: 250_000n,
  down: new Set<string>(),
  /** Those that are answered in some other way. */
  odd: new Map<string, (id: unknown) => Response>(),
  /** A transaction that is taken lands at once, unless ... */
  lands: true,
  /** ... and this comes right behind the next one that does. */
  then: null as (() => void) | null,
  /** By how many of a wallet's own transactions the node is behind. */
  behind: 0,
  asked: [] as { method: string; params: unknown[] }[],
};
class Refused extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}
const FEE = 130n;
const swap = (amount: bigint, from: bigint, to: bigint) => (amount * to) / (from + amount);
const now = () => Math.floor(Date.now() / 1000) + chain.clockOff;

/** What a contract does with a call. `keeps`: it is a transaction, not a try. */
let abis: { curve: readonly unknown[]; pool: readonly unknown[]; token: readonly unknown[]; errors: readonly unknown[] };
function run(from: string, to: string, value: bigint, data: Hex, keeps: boolean): Hex {
  const its = low(to);
  const say = (abi: readonly unknown[], functionName: string, result: unknown) => encodeFunctionResult({ abi, functionName, result } as never) as Hex;
  const move = (token: string, who: string, by: bigint) => {
    const key = `${low(token)} ${low(who)}`;
    if (keeps) chain.tokens.set(key, (chain.tokens.get(key) ?? 0n) + by);
  };
  const take = (token: string, spender: string, amount: bigint) => {
    if ((chain.leaves.get(`${low(token)} ${low(from)} ${low(spender)}`) ?? 0n) < amount) throw new Refused("ERC20InsufficientAllowance");
    if ((chain.tokens.get(`${low(token)} ${low(from)}`) ?? 0n) < amount) throw new Refused("ERC20InsufficientBalance");
    move(token, from, -amount);
    if (keeps) chain.leaves.set(`${low(token)} ${low(from)} ${low(spender)}`, 0n);
  };
  if (its === CURVE) {
    const { functionName, args } = decodeFunctionData({ abi: abis.curve as never, data }) as { functionName: string; args: unknown[] };
    const answer = (result: unknown) => say(abis.curve, functionName, result);
    if (functionName === "paused") return answer(chain.paused);
    if (functionName === "minBuyQuote") return answer(10n ** 12n);
    const token = low(args[0] as string);
    const m = chain.markets.get(token);
    if (functionName === "markets") {
      return answer(
        m
          ? [token, m.creator, m.virtualQuote, m.virtualToken, 7n * ETH, m.realToken, 0n, 0n, 0n, 0n, 1n, zeroAddress, m.graduated, m.finalized, m.migrated, 1n, m.pool, m.opensAt]
          : [zeroAddress, zeroAddress, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, zeroAddress, false, false, false, 0n, zeroAddress, 0n]
      );
    }
    if (!m || m.graduated) throw new Refused("NotActive");
    const bought = (wei: bigint, buyer: string) => {
      // (Its creator pays no tax on the first seconds; here everybody else pays a tenth, always.)
      const fee = (wei * FEE) / 10_000n;
      const tax = low(buyer) === low(m.creator) ? 0n : wei / 10n;
      const out = swap(wei - fee - tax, m.virtualQuote, m.virtualToken);
      const back = m.golden ? (fee * 7n) / 13n : 0n;
      return out > m.realToken ? { out: m.realToken, fee: fee - back, tax, refund: wei / 2n + back } : { out, fee: fee - back, tax, refund: back };
    };
    const sold = (tokens: bigint) => {
      const gross = swap(tokens, m.virtualToken, m.virtualQuote);
      const fee = (gross * FEE) / 10_000n;
      return { out: gross - fee, fee };
    };
    if (functionName === "quoteBuyFor") {
      const q = bought(args[1] as bigint, args[2] as string);
      return answer([q.out, q.fee, q.tax, q.refund]);
    }
    if (functionName === "quoteSell") {
      const q = sold(args[1] as bigint);
      return answer([q.out, q.fee]);
    }
    if (chain.refuses) throw new Refused(chain.refuses);
    if (functionName === "buy") {
      const [, least, , until] = args as [string, bigint, string, bigint];
      if (chain.paused) throw new Refused("Paused");
      if (BigInt(now()) > until) throw new Refused("Expired");
      if (bought(value, from).out < least) throw new Refused("SlippageExceeded");
      move(token, from, bought(value, from).out);
      return answer(bought(value, from).out);
    }
    if (functionName === "sell") {
      const [, tokens, least, , until] = args as [string, bigint, bigint, string, bigint];
      if (BigInt(now()) > until) throw new Refused("Expired");
      if (sold(tokens).out < least) throw new Refused("SlippageExceeded");
      take(token, CURVE, tokens);
      return answer(sold(tokens).out);
    }
    throw new Error(`the curve is not asked ${functionName}`);
  }
  const pool = chain.pools.get(its);
  if (pool) {
    const { functionName, args = [] } = decodeFunctionData({ abi: abis.pool as never, data }) as { functionName: string; args?: unknown[] };
    const answer = (result: unknown) => say(abis.pool, functionName, result);
    const state: Record<string, unknown> = { ...pool, SWAP_FEE_BPS: 130, BPS_DENOMINATOR: 10_000 };
    if (functionName in state) return answer(state[functionName]);
    const bought = (wei: bigint) => {
      const fee = (wei * FEE + 9_999n) / 10_000n;
      return { out: swap(wei - fee, pool.reserveQuote, pool.reserveToken), fee };
    };
    const sold = (tokens: bigint) => {
      const gross = swap(tokens, pool.reserveToken, pool.reserveQuote);
      const fee = (gross * FEE + 9_999n) / 10_000n;
      // (In its Golden Hour a pool gives a part of the fee back, and holds the
      // least against what it would be without.)
      return { gross, out: gross - fee + fee / 2n, fee: fee - fee / 2n, held: gross - fee };
    };
    if (functionName === "quoteSwapQuoteForToken") return answer([bought(args[0] as bigint).out, bought(args[0] as bigint).fee]);
    if (functionName === "quoteSwapTokenForQuote") return answer([sold(args[0] as bigint).out, sold(args[0] as bigint).fee]);
    if (chain.refuses) throw new Refused(chain.refuses);
    if (functionName === "swapQuoteForToken") {
      const [least, , until] = args as [bigint, string, bigint];
      if (BigInt(now()) > until) throw new Refused("Expired");
      if (bought(value).out < least) throw new Refused("SlippageExceeded");
      move(pool.token, from, bought(value).out);
      return answer(bought(value).out);
    }
    if (functionName === "swapTokenForQuote") {
      const [tokens, least, , until] = args as [bigint, bigint, string, bigint];
      if (BigInt(now()) > until) throw new Refused("Expired");
      if (sold(tokens).held < least) throw new Refused("SlippageExceeded");
      take(pool.token, its, tokens);
      return answer(sold(tokens).out);
    }
    throw new Error(`the pool is not asked ${functionName}`);
  }
  if (its === low("0xcA11bde05977b3631167028862bE2a173976CA11")) {
    const { functionName, args } = decodeFunctionData({ abi: multicall3Abi, data }) as { functionName: string; args: readonly unknown[] };
    if (functionName === "getEthBalance") return say(multicall3Abi, functionName, chain.coins.get(low(args[0] as string)) ?? 0n);
    const results = (args[0] as { target: string; callData: Hex }[]).map((c) => {
      try {
        return { success: true, returnData: run(from, c.target, 0n, c.callData, false) };
      } catch (e) {
        if (e instanceof Refused) return { success: false, returnData: "0x" };
        throw e;
      }
    });
    return say(multicall3Abi, "aggregate3", results);
  }
  const { functionName, args = [] } = decodeFunctionData({ abi: erc20Abi, data }) as { functionName: string; args?: readonly unknown[] };
  if (functionName === "balanceOf") return say(erc20Abi, functionName, chain.tokens.get(`${its} ${low(args[0] as string)}`) ?? 0n);
  if (functionName === "allowance") return say(erc20Abi, functionName, chain.leaves.get(`${its} ${low(args[0] as string)} ${low(args[1] as string)}`) ?? 0n);
  if (functionName === "approve") {
    if (chain.refuses) throw new Refused(chain.refuses);
    if (keeps) chain.leaves.set(`${its} ${low(from)} ${low(args[0] as string)}`, args[1] as bigint);
    return say(erc20Abi, functionName, true);
  }
  throw new Error(`the token is not asked ${functionName}`);
}
/** One transaction in a block of its own. */
function lands(from: string, to: string, value: bigint, data: Hex, hash: Hex): void {
  chain.block += 1n;
  chain.used.set(low(from), (chain.used.get(low(from)) ?? 0) + 1);
  let status: "0x1" | "0x0" = "0x1";
  try {
    run(from, to, value, data, true);
  } catch {
    status = "0x0";
  }
  chain.receipts.set(hash, { status, blockNumber: chain.block });
}

async function answer(method: string, params: unknown[]): Promise<unknown> {
  const p = params as [never, never];
  const error = (e: Refused) => {
    const args = { ERC20InsufficientAllowance: [zeroAddress, 0n, 1n], ERC20InsufficientBalance: [zeroAddress, 0n, 1n], HardWall: [zeroAddress, 1n, 1n] }[e.reason];
    return { code: 3, message: "execution reverted", data: encodeErrorResult({ abi: abis.errors, errorName: e.reason, args } as never) };
  };
  switch (method) {
    case "eth_chainId":
      return numberToHex(chain.id);
    case "eth_blockNumber":
      return numberToHex(chain.block);
    case "eth_getBlockByNumber":
      return { number: numberToHex(chain.block), timestamp: numberToHex(now()), hash: `0x${"1".repeat(64)}`, transactions: [], ...(chain.baseFee === null ? {} : { baseFeePerGas: numberToHex(chain.baseFee) }), gasLimit: "0x1", gasUsed: "0x0", size: "0x1" };
    case "eth_getBalance":
      return numberToHex(chain.coins.get(low(p[0])) ?? 0n);
    case "eth_gasPrice":
      return numberToHex(chain.baseFee ?? 77_000_000n);
    case "eth_maxPriorityFeePerGas":
      return numberToHex(chain.tip);
    case "eth_getTransactionCount":
      return numberToHex((chain.used.get(low(p[0])) ?? 0) - chain.behind);
    case "eth_call":
    case "eth_estimateGas": {
      const { from = zeroAddress, to, value = "0x0", data } = p[0] as { from?: string; to: string; value?: Hex; data: Hex };
      try {
        const out = run(from, to, BigInt(value), data, false);
        return method === "eth_call" ? out : numberToHex(chain.gas);
      } catch (e) {
        if (e instanceof Refused) return { error: error(e) };
        throw e;
      }
    }
    case "eth_sendRawTransaction": {
      const raw = p[0] as Hex;
      chain.sent.push(raw);
      const hash = keccak256(raw);
      if (chain.receipts.has(hash)) return { error: { code: -32000, message: "already known" } };
      if (chain.lands) {
        const tx = parseTransaction(raw as `0x02${string}`);
        lands(await recoverTransactionAddress({ serializedTransaction: raw as `0x02${string}` }), tx.to!, tx.value ?? 0n, tx.data ?? "0x", hash);
        const behindIt = chain.then;
        chain.then = null;
        behindIt?.();
      }
      return hash;
    }
    case "eth_getTransactionReceipt": {
      const r = chain.receipts.get(p[0]);
      return r ? { status: r.status, blockNumber: numberToHex(r.blockNumber), transactionHash: p[0], logs: [], blockHash: `0x${"1".repeat(64)}`, cumulativeGasUsed: "0x1", gasUsed: "0x1", effectiveGasPrice: "0x1", contractAddress: null, from: zeroAddress, to: zeroAddress, transactionIndex: "0x0", type: "0x2", logsBloom: "0x" } : null;
    }
    case "eth_getLogs": {
      const q = p[0] as { address: string; topics: (Hex | null)[]; fromBlock: Hex; toBlock: Hex };
      return chain.logs
        .filter((l) => low(l.address) === low(q.address) && l.blockNumber >= BigInt(q.fromBlock) && l.blockNumber <= BigInt(q.toBlock) && q.topics.every((t, i) => !t || low(t) === low(l.topics[i])))
        .map((l) => ({ ...l, blockNumber: numberToHex(l.blockNumber), logIndex: numberToHex(l.logIndex), transactionIndex: "0x0", blockHash: `0x${"1".repeat(64)}`, removed: false }));
    }
    default:
      turnedAway.push(method);
      throw new Error(`nobody answers ${method} here`);
  }
}
answerWith(async (to, init) => {
  if (String(to) !== NODE) return nobody(to);
  const body = JSON.parse(String(init?.body)) as { id: unknown; method: string; params?: unknown[] } | { id: unknown; method: string; params?: unknown[] }[];
  const odd = Array.isArray(body) ? undefined : chain.odd.get(body.method);
  if (odd && !Array.isArray(body)) {
    chain.asked.push({ method: body.method, params: body.params ?? [] });
    return odd(body.id);
  }
  const one = async ({ id, method, params = [] }: { id: unknown; method: string; params?: unknown[] }) => {
    chain.asked.push({ method, params });
    if (chain.down.has(method)) throw new TypeError("fetch failed");
    const result = (await answer(method, params)) as { error?: unknown } | null;
    return result !== null && typeof result === "object" && "error" in result ? { jsonrpc: "2.0", id, error: result.error } : { jsonrpc: "2.0", id, result };
  };
  return Response.json(Array.isArray(body) ? await Promise.all(body.map(one)) : await one(body));
});

async function main() {
  const quiet = console.warn;
  console.warn = () => {};
  const core = await import("@/lib/evm/evmTradeCore");
  const abi = await import("@/lib/evm/tradeAbi");
  const { EVM_LAUNCHPAD_CHAIN_ID } = await import("@/lib/evm/launchpadConfig");
  const { robinhoodChain } = await import("@/lib/wallets/robinhoodChain");
  const { createRobinhoodTrader, whyNot } = await import("./tradeEvm");
  const { createCoinReader } = await import("./coins");
  const { rulesOf } = await import("../permit/rules");
  const { networkOf, placesOn } = await import("../permit/places");
  const { withinBps, worstUsd } = await import("../hand/decide");
  const { HAND_DEADLINE_S } = await import("../constants");
  console.warn = quiet;
  abis = { curve: abi.CURVE_TRADE_ABI, pool: abi.POOL_TRADE_ABI, token: erc20Abi, errors: abi.ALL_TRADE_ERRORS_ABI };
  chain.id = EVM_LAUNCHPAD_CHAIN_ID;

  const me = privateKeyToAccount(generatePrivateKey());
  const ME = low(me.address) as Address;
  const someone = () => low(privateKeyToAccount(generatePrivateKey()).address) as Address;
  const purse = (coins: number) => chain.coins.set(ME, eth(coins));
  purse(900);

  function coinOf(pool: boolean, o: Partial<Market> & { holds?: bigint; quote?: string; seeded?: boolean } = {}): { token: Address; pool: Address } {
    const [token, at] = [someone(), someone()];
    chain.markets.set(token, {
      creator: someone(), virtualQuote: eth(between(3, 12)), virtualToken: eth(between(3e8, 1e9)), realToken: eth(between(2e8, 7e8)), graduated: pool, finalized: pool, migrated: pool,
      pool: pool ? at : zeroAddress, opensAt: 0n, ...o,
    });
    if (pool) chain.pools.set(at, { token, quote: o.quote ?? zeroAddress, reserveQuote: eth(between(5, 400)), reserveToken: eth(between(2e7, 2e8)), seeded: o.seeded ?? true });
    chain.tokens.set(`${token} ${ME}`, o.holds ?? eth(between(1e4, 1e6)));
    return { token, pool: at };
  }
  type Coin = ReturnType<typeof coinOf>;

  // ─────────────────────────── the trader ───────────────────────────
  const payUsd = 3_912.4;
  let rate: number | null = payUsd;
  let oneAnswer = false;
  const wallet = { chain: "robinhood" as const, network: networkOf("robinhood"), address: ME };
  const places = placesOn("robinhood")!;
  let rules: ImitationRule[] = [];
  let lastRefusal: string | null = null;
  const signedHere: Hex[] = [];
  const asTx = (tx: RobinhoodTx) => ({ type: "eip1559" as const, ...tx, to: tx.to as Address, data: tx.data as Hex });
  type Signs = (tx: RobinhoodTx) => Promise<Said<string>>;
  const honest: Signs = async (tx) => {
    lastRefusal = refusedBy(rules, "eth_signTransaction", [ethereumSubject({ to: tx.to, data: tx.data as Hex, value: tx.value.toString(), chain_id: tx.chainId })], Math.floor(Date.now() / 1000));
    if (lastRefusal !== null) return { ok: false, trouble: "refused", said: "policy_violation" };
    const raw = await me.signTransaction(asTx(tx));
    signedHere.push(raw);
    const { name, args } = callOf(tx.to, tx.data as Hex);
    if (name === "approve") leaves.push([args[1] as bigint, sells]);
    return { ok: true, value: raw };
  };
  /** Every leave to take the coin that was ever signed, beside the sale that it was for. */
  const leaves: [lets: bigint, sells: bigint][] = [];
  let sells = 0n;
  let signs = honest;
  let doorThere = true;
  const door = { signRobinhood: async (_id: string, tx: RobinhoodTx) => signs(tx) } as unknown as PrivyDoor;
  const built = createRobinhoodTrader({
    door: () => (doorThere ? door : null),
    rate: async () => (rate === null ? { ok: false, detail: "none" } : { ok: true, usd: rate, ...(oneAnswer ? { oneAnswer: true as const } : {}) }),
  });
  const trader: typeof built = { ...built, make: (ask, offer) => ((sells = offer.pays), built.make(ask, offer)) };

  const orderOf = (kind: OrderKind, token: string, over: Partial<OrderRecord> = {}) =>
    ({ id: "o", kind, chain: "robinhood", evmChainId: EVM_LAUNCHPAD_CHAIN_ID, cluster: null, address: token, levelUsd: 1, wallet: ME, payMostRaw: kind === "limit-buy" ? 400n * ETH : null, fillRef: null, ...over }) as OrderRecord;
  function askOf(kind: OrderKind, coin: Coin, sizing: FillSizing, o: { grant?: Partial<Grant>; order?: Partial<OrderRecord>; tries?: number; levelUsd?: number } = {}): TradeAsk {
    const order = orderOf(kind, coin.token, { levelUsd: o.levelUsd ?? (kind === "limit-buy" ? 1 : 1e-12), ...o.order });
    const buying = kind === "limit-buy";
    const grant: Grant = {
      order: "o", token: coin.token, side: buying ? "buy" : "sell", curve: true, pool: chain.pools.has(coin.pool) ? coin.pool : null, program: null,
      until: Math.floor(Date.now() / 1000) + 3_600, most: buying ? String(400n * ETH) : null, least: buying ? "1" : null, ...o.grant,
    };
    rules = rulesOf(wallet, places, [grant]) as unknown as ImitationRule[];
    return { order, permit: { id: "p", wallet, walletId: "w", grant, seenAt: Date.now() }, sizing, worstUsd: worstUsd(order), withinBps: withinBps(o.tries ?? 0), tries: o.tries ?? 0 };
  }
  const isCannot = (x: object): x is Cannot => "cannot" in x;
  const parse = (raw: string) => parseTransaction(raw as `0x02${string}`);
  /** A call, taken apart, with its deadline beside it. */
  function callOf(to: string, data: Hex): { to: string; name: string; args: unknown[]; until: bigint } {
    const its = low(to) === CURVE ? abis.curve : chain.pools.has(low(to)) ? abis.pool : abis.token;
    const { functionName, args } = decodeFunctionData({ abi: its as never, data }) as { functionName: string; args: unknown[] };
    const dated = its !== abis.token;
    return { to: low(to), name: functionName, args: dated ? args.slice(0, -1) : args, until: dated ? (args.at(-1) as bigint) : 0n };
  }
  const same = (a: unknown, b: unknown) => show(a) === show(b);

  // ═════════════════ A. the two trades are one ═════════════════
  const page = createPublicClient({ chain: robinhoodChain, transport: http(NODE, { retryCount: 0 }) }) as PublicClient;
  for (let i = 0; i < 60; i += 1)
    for (const pool of [false, true])
      for (const buying of [true, false]) {
        const name = `${pool ? "in the pool" : "on the launch market"}, ${buying ? "a buy" : "a sale"} (${i})`;
        const coin = coinOf(pool, { ...(i % 5 === 0 ? { creator: ME } : {}), golden: i % 3 === 1 });
        const market = pool ? coin.pool : CURVE;
        if (!buying && i % 3 === 0) chain.leaves.set(`${coin.token} ${ME} ${low(market)}`, 10n ** 30n);
        const tries = i % 4;
        const ask = buying ? askOf("limit-buy", coin, { usd: between(5, 900) }, { tries }) : askOf("stop-loss", coin, { pct: Math.ceil(between(1, 100)) }, { tries });
        const offer = await trader.offer(ask);
        if (isCannot(offer)) {
          check(`${name}: it is priced`, false, offer);
          continue;
        }
        // The page, with the same amount and the same room.
        const asked: { to: string; value: bigint; data: Hex }[] = [];
        const ctx = {
          client: page, curve: CURVE as Address, token: coin.token, account: ME,
          send: async (tx: { to: Address; value: bigint; data: Hex }) => {
            asked.push(tx);
            const hash = keccak256(`0x${"0".repeat(62)}${(asked.length % 90) + 10}${tx.data.slice(2)}` as Hex);
            if (low(tx.to) === coin.token) lands(ME, tx.to, tx.value, tx.data, hash);
            else chain.receipts.set(hash, { status: "0x1", blockNumber: chain.block });
            return hash;
          },
        };
        const leaves = chain.leaves.get(`${coin.token} ${ME} ${low(market)}`);
        const pct = ask.withinBps / 100;
        const theirs = buying ? await core.executeBuy(ctx, offer.pays, pct) : await core.executeSell(ctx, offer.pays, pct);
        check(`${name}: at the page's own price`, offer.brings === ("tokensOut" in theirs.quote ? theirs.quote.tokensOut : theirs.quote.weiOut), { offer, theirs: theirs.quote });
        chain.leaves.set(`${coin.token} ${ME} ${low(market)}`, leaves ?? 0n);

        signedHere.length = 0;
        const started = chain.used.get(ME) ?? 0;
        const signed = await trader.make(ask, offer);
        if (isCannot(signed)) {
          check(`${name}: it is made`, false, { signed, lastRefusal });
          continue;
        }
        const mine = signedHere.map(parse);
        const calls = (all: { to?: string | null; value?: bigint; data?: Hex }[]) => all.map((t) => ({ ...callOf(t.to!, t.data!), until: 0, value: t.value ?? 0n }));
        check(`${name}: they ask for the same, call by call`, same(calls(mine), calls(asked)), { mine: calls(mine), its: calls(asked) });
        check(`${name}: the wallet's own numbers, one after the other`, mine.every((t, n) => (t.nonce ?? 0) === started + n) && mine.length === asked.length);
        const until = callOf(mine.at(-1)!.to!, mine.at(-1)!.data!).until;
        check(`${name}: within a minute, or never`, Math.abs(Number(until) - now() - HAND_DEADLINE_S) <= 1 && signed.deadline === Number(until) * 1000 && signed.lastBlock === null);
      }

  // ═════════════════ B. what it is worth, and what it will not make ═════════════════
  const BUY = { usd: 100 };
  const ALL = { pct: 100 };
  const offered = async (ask: TradeAsk) => {
    const o = await trader.offer(ask);
    return isCannot(o) ? o.cannot : o;
  };
  async function will(what: string, no: Cannot["cannot"], ask: TradeAsk, why?: string): Promise<void> {
    const o = await trader.offer(ask);
    check(what, isCannot(o) && o.cannot === no && (why === undefined || o.why === why), o);
  }
  const coin = coinOf(false, { holds: 100_000n * ETH });
  const graduated = coinOf(true, { holds: 100_000n * ETH });
  for (const c of [coin, graduated]) {
    const where = c === coin ? "on the launch market" : "in the pool";
    const buy = await trader.offer(askOf("limit-buy", c, BUY));
    check(`a buy ${where} spends its dollars, and not more`, !isCannot(buy) && Number(buy.pays) / 1e18 <= 100 / payUsd && Number(buy.pays) / 1e18 > (100 / payUsd) * 0.999999, buy);
    const aside = eth(90 / payUsd);
    const fallen = await trader.offer(askOf("limit-buy", c, BUY, { order: { payMostRaw: aside } }));
    check(`... and no more of the coin than was set aside for it ${where}`, !isCannot(fallen) && fallen.pays === aside, fallen);
    const all = await trader.offer(askOf("stop-loss", c, ALL));
    check(`a sale of all of it ${where} sells all of it`, !isCannot(all) && all.pays === 100_000n * ETH && all.meets, all);
    const some = await trader.offer(askOf("take-profit", c, { tokens: 1_234.5 }));
    check(`one of so many ${where} sells so many`, !isCannot(some) && some.pays === eth(1_234.5), some);
    const more = await trader.offer(askOf("take-profit", c, { tokens: 2_000_000 }));
    check(`and never more than there are ${where}`, !isCannot(more) && more.pays === 100_000n * ETH, more);
    const usd = !isCannot(all) ? (Number(all.brings) / 1e18) * payUsd : 0;
    const most = await trader.offer(askOf("limit-sell", c, { usd: usd * 3 }));
    check(`one in dollars that is more than there is ${where} sells all of it`, !isCannot(most) && most.pays === 100_000n * ETH, most);
    const part = await trader.offer(askOf("limit-sell", c, { usd: usd / 10 }));
    check(`one in dollars ${where} sells about that much, as the page does`, !isCannot(part) && Math.abs(((Number(part.brings) / 1e18) * payUsd) / (usd / 10) - 1) < 0.05 && part.pays < 100_000n * ETH, { part, usd });
    const dear = await trader.offer(askOf("limit-buy", c, BUY, { levelUsd: 1e-9 }));
    check(`a price that is worse than its own is said, and nothing is made of it ${where}`, !isCannot(dear) && !dear.meets, dear);
    await will(`more than its list allows is not made ${where}`, "permit", askOf("limit-buy", c, BUY, { grant: { most: "1000" } }));
  }
  await will("a list that is not for the launch market makes nothing there", "permit", askOf("stop-loss", coin, ALL, { grant: { curve: false } }));
  await will("nor one that knows no pool, there", "permit", askOf("stop-loss", graduated, ALL, { grant: { pool: null } }));
  await will("nor one that knows another", "permit", askOf("stop-loss", graduated, ALL, { grant: { pool: someone() } }));
  check("a pool is the same pool however it is spelled", typeof (await offered(askOf("stop-loss", graduated, ALL, { grant: { pool: graduated.pool.toUpperCase().replace("0X", "0x") } }))) === "object");

  chain.asked.length = 0;
  await trader.offer(askOf("stop-loss", graduated, ALL));
  const blocks = new Set(chain.asked.filter((a) => a.method === "eth_call" || a.method === "eth_getBalance").map((a) => String(a.params[1])));
  check("everything that a price needs is of one block", blocks.size === 1 && blocks.has(numberToHex(chain.block)), [...blocks]);

  await will("an order of another network is not made here", "owner", askOf("stop-loss", coin, ALL, { order: { evmChainId: 1 } }));
  await will("nor one of something that is no coin of ours", "owner", askOf("stop-loss", { ...coin, token: someone() }, ALL));
  await will("one whose pool is in another coin is its owner's", "owner", askOf("stop-loss", coinOf(true, { quote: someone() }), ALL));
  await will("a launch that is not open yet waits", "later", askOf("limit-buy", coinOf(false, { opensAt: BigInt(now() + 600) }), BUY));
  await will("one that is between its markets waits", "later", askOf("stop-loss", coinOf(false, { graduated: true }), ALL));
  await will("and so does one whose pool has nothing in it yet", "later", askOf("stop-loss", coinOf(true, { seeded: false }), ALL));
  chain.paused = true;
  await will("no buy is made while the launch market is paused", "later", askOf("limit-buy", coin, BUY));
  check("a sale is, and so is any trade in a pool", typeof (await offered(askOf("stop-loss", coin, ALL))) === "object" && typeof (await offered(askOf("limit-buy", graduated, BUY))) === "object");
  chain.paused = false;
  chain.clockOff = -3_600;
  await will("a node that is an hour behind is not believed", "later", askOf("stop-loss", coin, ALL));
  chain.clockOff = 0;
  rate = null;
  await will("with no dollar rate there is no price", "later", askOf("limit-buy", coin, BUY));
  rate = payUsd;
  oneAnswer = true;
  for (const kind of ["limit-buy", "stop-loss"] as const) await will(`nor where a single source has given one, and only once, ${kind}`, "later", askOf(kind, coin, kind === "limit-buy" ? BUY : ALL));
  oneAnswer = false;
  for (const method of ["eth_getBlockByNumber", "eth_call"]) {
    chain.down.add(method);
    await will(`where ${method} gets no answer, later`, "later", askOf("limit-buy", coin, BUY));
    chain.down.clear();
  }
  purse(0.002);
  await will("a buy is not made with money that is not there", "owner", askOf("limit-buy", coin, BUY), MONEY_SPENT);
  purse(100 / payUsd + 0.00009);
  const nearly = await trader.offer(askOf("limit-buy", coin, BUY));
  check("one that is short by next to nothing buys with what there is, and leaves the fee", !isCannot(nearly) && nearly.pays === eth(100 / payUsd + 0.00009) - ETH / 10_000n, nearly);
  purse(0.00001);
  await will("a sale needs its network fee", "owner", askOf("stop-loss", coin, ALL));
  const paid = { SPOT_ORDERS_FEE_ETH: "0", SPOT_ORDERS_ENABLED: "1", SPOT_ORDERS_WATCH_ENABLED: "1", SPOT_ORDERS_AUTOFILL_ENABLED: "1" };
  Object.assign(process.env, paid);
  await will("... also where Sigma pays for a slide", "owner", askOf("stop-loss", coin, ALL), "there is no ETH for the network fee");
  for (const name of Object.keys(paid)) delete process.env[name];
  purse(900);
  const nobodys = coinOf(false, { holds: 0n });
  await will("a sale of what is not there any more is over", "gone", askOf("stop-loss", nobodys, ALL));
  setTimeout(() => chain.tokens.set(`${nobodys.token} ${ME}`, 77n * ETH), 300);
  const shows = await trader.offer(askOf("stop-loss", nobodys, ALL));
  check("a node that was a little behind shows them the second time", !isCannot(shows) && shows.pays === 77n * ETH, shows);
  for (const golden of [false, true]) {
    const hour = golden ? ", in its Golden Hour too" : "";
    await will(`a launch market with less left than a buy asks for is left to graduate${hour}`, "price", askOf("limit-buy", coinOf(false, { realToken: ETH, golden }), BUY));
    const some = coinOf(false, { golden });
    const got = await trader.offer(askOf("limit-buy", some, BUY));
    check(`one that has enough is bought from${hour}`, !isCannot(got) && got.meets && got.brings > 0n, got);
  }
  await will("what is worth nothing at all is as good as gone", "gone", askOf("stop-loss", coinOf(false, { holds: 1n }), ALL));

  // ═════════════════ C. the trade that is signed ═════════════════
  const make = async (ask: TradeAsk): Promise<Signed | Cannot> => {
    const o = await trader.offer(ask);
    return isCannot(o) ? o : trader.make(ask, o);
  };
  const makes = async (what: string, no: Cannot["cannot"], ask = askOf("limit-buy", coin, BUY)) => {
    const m = await make(ask);
    check(what, isCannot(m) && m.cannot === no, m);
  };
  const bought = await make(askOf("limit-buy", coin, BUY));
  if (isCannot(bought)) throw new Error(`nothing to go on with: ${show(bought)}`);
  const tx = parse(bought.bytes);
  check("it is named by what the chain will know it by", bought.ref === `tx:${keccak256(bought.bytes as Hex)}`, bought.ref);
  check("the work it may take is the app's own figure, tried out on the block that comes next", tx.gas === (chain.gas * 12n + 9n) / 10n + 80_000n && chain.asked.some((a) => a.method === "eth_estimateGas" && a.params[1] === "pending"));
  check("and twice the going price is offered for it", tx.maxFeePerGas === 200_000_000n && !tx.maxPriorityFeePerGas, tx);
  chain.tip = 5_000_000n;
  const tipped = await make(askOf("limit-buy", coin, BUY));
  check("with the tip that the network asks for on top", !isCannot(tipped) && parse(tipped.bytes).maxFeePerGas === 205_000_000n && parse(tipped.bytes).maxPriorityFeePerGas === 5_000_000n);
  chain.down.add("eth_maxPriorityFeePerGas");
  const untipped = await make(askOf("limit-buy", coin, BUY));
  chain.down.clear();
  chain.tip = 0n;
  check("a node that names none holds nothing up", !isCannot(untipped) && !parse(untipped.bytes).maxPriorityFeePerGas, untipped);

  // The network keeps the whole tip that is offered. So no more is than what is kept
  // back for the fee holds, beside the going price.
  const work = (chain.gas * 12n + 9n) / 10n + 80_000n;
  const kept = ETH / 1_000n / work;
  chain.tip = 10_000_000_000n;
  for (const [kind, what] of [["limit-buy", BUY], ["take-profit", ALL], ["stop-loss", ALL]] as const) {
    const dear = await make(askOf(kind, coin, what));
    check(`a tip that would take more than is kept back for the fee is cut to that, ${kind}`, !isCannot(dear) && parse(dear.bytes).maxPriorityFeePerGas === kept - 100_000_000n && parse(dear.bytes).maxFeePerGas === 200_000_000n + kept - 100_000_000n, dear);
  }
  chain.tip = 5_000_000n;
  chain.baseFee = kept + 1n;
  await makes("while the network itself takes more than that, a trade that can wait does", "later", askOf("limit-buy", coin, BUY));
  await makes("... a take profit as well", "later", askOf("take-profit", coin, ALL));
  const out1 = await make(askOf("stop-loss", coin, ALL));
  check("and a stop gets out, without a tip", !isCannot(out1) && !parse(out1.bytes).maxPriorityFeePerGas && parse(out1.bytes).maxFeePerGas === 2n * (kept + 1n), out1);
  process.env.SPOT_ORDERS_FEE_ETH = "0.002";
  const richer = await make(askOf("limit-buy", coin, BUY));
  delete process.env.SPOT_ORDERS_FEE_ETH;
  check("(where more is kept back for it, more may be paid)", !isCannot(richer), richer);
  chain.baseFee = kept;
  const justSo = await make(askOf("limit-buy", coin, BUY));
  check("at exactly that much it is made, without a tip", !isCannot(justSo) && !parse(justSo.bytes).maxPriorityFeePerGas, justSo);
  chain.baseFee = 100_000_000n;
  chain.tip = 0n;

  // Where Sigma pays for a slide, or next to nothing is kept back, its own trades are
  // still paid for by the wallet, and are made as ever.
  for (const [how, settings] of [
    ["Sigma pays for a slide", { SPOT_ORDERS_FEE_ETH: "0" }],
    ["the app has its fees paid", { NEXT_PUBLIC_EVM_SPONSOR: "1" }],
    ["next to nothing is kept back", { SPOT_ORDERS_FEE_ETH: "0.00001" }],
  ] as const) {
    Object.assign(process.env, settings);
    for (const [kind, what] of [["limit-buy", BUY], ["limit-sell", ALL], ["take-profit", ALL], ["stop-loss", ALL]] as const) {
      const m = await make(askOf(kind, coin, what));
      check(`where ${how} a ${kind} is made as ever`, !isCannot(m) && parse(m.bytes).maxFeePerGas === 200_000_000n, m);
    }
    const all = await trader.offer(askOf("limit-buy", coin, BUY));
    if (isCannot(all)) throw new Error(`nothing to go on with: ${show(all)}`);
    // (A little less in the wallet than the buy is for: its fee comes out of that.)
    chain.coins.set(ME, (all.pays * 995n) / 1000n);
    const tightly = await trader.offer(askOf("limit-buy", coin, BUY));
    purse(900);
    // (What one trade costs, whatever a wallet keeps for a fee.)
    const leaves = ETH / 10_000n;
    check(`... and a buy that takes all there is leaves its fee there (${how})`, isCannot(tightly) ? tightly.cannot === "owner" && (all.pays * 5n) / 1000n + leaves > all.pays / 50n : tightly.pays === (all.pays * 995n) / 1000n - leaves, [all.pays, tightly]);
    for (const name of Object.keys(settings)) delete process.env[name];
  }

  chain.baseFee = null;
  const old = await make(askOf("limit-buy", coin, BUY));
  chain.baseFee = 100_000_000n;
  check("nor a chain whose blocks name no price", !isCannot(old) && parse(old.bytes).maxFeePerGas === 154_000_000n, old);

  // What the wallet has must cover what the work could cost.
  const spends = tx.value!;
  const left = async (wei: bigint) => {
    const ask = askOf("limit-buy", coin, BUY);
    const o = await trader.offer(ask);
    chain.coins.set(ME, spends + wei);
    const m = isCannot(o) ? o : await trader.make(ask, o);
    purse(900);
    return m;
  };
  const tight = await left(work * 150_000_000n);
  check("with less than twice the price left it offers what there is", !isCannot(tight) && parse(tight.bytes).maxFeePerGas === 150_000_000n, tight);
  chain.tip = 5_000_000n;
  const tightTip = await left(work * 103_000_000n);
  check("... and as much of a tip as is left beside the going price", !isCannot(tightTip) && parse(tightTip.bytes).maxPriorityFeePerGas === 3_000_000n && parse(tightTip.bytes).maxFeePerGas === 103_000_000n, tightTip);
  chain.tip = 0n;
  const short = await left(work * 99_999_999n);
  check("and with less than the going price it is not made", isCannot(short) && short.cannot === "owner", short);

  const soon = Math.floor(Date.now() / 1000) + 20;
  const ending = await make(askOf("limit-buy", coin, BUY, { grant: { until: soon } }));
  check("no trade outlives the permission that it is made on", !isCannot(ending) && ending.deadline === soon * 1000, ending);
  chain.clockOff = 25;
  const ahead = await make(askOf("limit-buy", coin, BUY));
  check("its minute is the chain's own, where that is ahead", !isCannot(ahead) && Math.abs(ahead.deadline! / 1000 - now() - HAND_DEADLINE_S) <= 1, ahead);
  chain.clockOff = -25;
  const behind = await make(askOf("limit-buy", coin, BUY));
  check("and ours, where the node is a little behind", !isCannot(behind) && Math.abs(behind.deadline! / 1000 - Math.floor(Date.now() / 1000) - HAND_DEADLINE_S) <= 1, behind);
  chain.clockOff = 0;

  doorThere = false;
  await makes("with no key set up nothing is made", "later");
  doorThere = true;
  const own = askOf("limit-buy", coin, BUY);
  const its = await trader.offer(own);
  const copy = isCannot(its) ? null : await trader.make(own, { ...its });
  check("nor of an offer that is not this trader's own", copy !== null && isCannot(copy) && copy.cannot === "later", copy);
  for (const method of ["eth_getTransactionCount", "eth_estimateGas"]) {
    chain.down.add(method);
    await makes(`where ${method} gets no answer, later`, "later");
    chain.down.clear();
  }
  for (const [reason, no] of [["SlippageExceeded", "price"], ["Paused", "later"], ["NotActive", "later"], ["HardWall", "owner"], ["UnknownMarket", "owner"]] as const) {
    const ask = askOf("limit-buy", coin, BUY);
    chain.refuses = reason;
    await makes(`a contract that says ${reason} when it is tried out: ${no}`, no, ask);
    chain.refuses = null;
  }
  for (const [trouble, no] of [["later", "later"], ["refused", "refused"], ["no-right", "refused"], ["wrong", "owner"]] as const) {
    signs = async () => ({ ok: false, trouble, said: "x" });
    await makes(`Privy says ${trouble}`, no);
  }
  const other = privateKeyToAccount(generatePrivateKey());
  const strange: [string, Signs][] = [
    ["what is no transaction", async () => ({ ok: true, value: "0x1234" })],
    ["nothing", async () => ({ ok: true, value: "" })],
    ["one that somebody else signed", async (t) => ({ ok: true, value: await other.signTransaction(asTx(t)) })],
    ["another trade, rightly signed", async (t) => ({ ok: true, value: await me.signTransaction({ ...asTx(t), value: t.value + 1n }) })],
    ["one with another number", async (t) => ({ ok: true, value: await me.signTransaction({ ...asTx(t), nonce: t.nonce + 1 }) })],
    ["one that offers more", async (t) => ({ ok: true, value: await me.signTransaction({ ...asTx(t), maxFeePerGas: t.maxFeePerGas + 1n }) })],
    ["the trade without a signature", async (t) => ({ ok: true, value: serializeTransaction(asTx(t)) })],
  ];
  for (const [what, says] of strange) {
    signs = says;
    await makes(`what comes back is not used where it is ${what}`, "later");
  }
  signs = async (t) => {
    const said = await honest(t);
    return said.ok ? { ok: true, value: said.value.toUpperCase().replace("0X", "0x") } : said;
  };
  check("and is where it is the trade", !isCannot(await make(askOf("limit-buy", coin, BUY))));
  signs = honest;

  // ── The leave that a sale takes first ──
  const fresh = coinOf(false, { holds: 5_000n * ETH });
  signedHere.length = 0;
  chain.sent.length = 0;
  const sale = await make(askOf("stop-loss", fresh, { pct: 40 }));
  const leave = callOf(parse(signedHere[0]).to!, parse(signedHere[0]).data!);
  check("the market is given leave for exactly what is sold, and nothing more", !isCannot(sale) && signedHere.length === 2 && leave.name === "approve" && low(leave.args[0] as string) === CURVE && leave.args[1] === 2_000n * ETH, leave);
  check("that is sent, and the sale itself is not", chain.sent.length === 1 && chain.sent[0] === signedHere[0] && !isCannot(sale) && sale.bytes === signedHere[1]);
  const twice = await make(askOf("stop-loss", fresh, { pct: 40 }));
  check("and is not asked for again", !isCannot(twice) && chain.sent.length === 1);

  // The sale comes behind everything that the wallet has sent meanwhile.
  const used = () => chain.used.get(ME) ?? 0;
  const between1 = coinOf(false, { holds: 5_000n * ETH });
  chain.then = () => chain.used.set(ME, used() + 1);
  const after = await make(askOf("stop-loss", between1, ALL));
  check("a trade by hand while the leave lands does not take the sale's own number", !isCannot(after) && parse(after.bytes).nonce === used(), { after, used: used() });
  const between2 = coinOf(false, { holds: 5_000n * ETH });
  chain.then = () => void (chain.behind = 1);
  const lags = await make(askOf("stop-loss", between2, ALL));
  chain.behind = 0;
  check("nor does a node that has not counted the leave yet", !isCannot(lags) && parse(lags.bytes).nonce === used(), { lags, used: used() });
  const between3 = coinOf(false, { holds: 5_000n * ETH });
  chain.then = () => void chain.down.add("eth_getTransactionCount");
  await makes("and where the number cannot be read the sale is made later", "later", askOf("stop-loss", between3, ALL));
  chain.down.clear();

  const slow = coinOf(true, { holds: 5_000n * ETH });
  chain.lands = false;
  const began = Date.now();
  await makes("a leave that does not land in its time leaves the sale for later", "later", askOf("stop-loss", slow, ALL));
  check("... after it was watched for", Date.now() - began > 6_000 && Date.now() - began < 12_000);
  chain.lands = true;
  check("no market was ever let at more than the one sale that it was for", leaves.length > 40 && leaves.every(([lets, sold]) => lets === sold), leaves.filter(([lets, sold]) => lets !== sold).slice(0, 5));

  // ═════════════════ D. sent, and looked for ═════════════════
  chain.sent.length = 0;
  chain.lands = false;
  const out = await make(askOf("limit-buy", coin, BUY));
  if (isCannot(out)) throw new Error("no trade to look for");
  const until = out.deadline!;
  await trader.send(out);
  await trader.send(out);
  check("what is sent is what was signed, however often", chain.sent.length === 2 && chain.sent.every((raw) => raw === out.bytes));
  chain.down.add("eth_sendRawTransaction");
  await trader.send(out);
  chain.down.clear();
  const may = () => trader.mayLand(out);
  check("until its deadline has passed it may land", (await may()) === true);
  let edge: boolean | null = null;
  for (let i = 0; i < 20 && edge === null; i += 1) {
    const second = Math.floor(Date.now() / 1000);
    chain.clockOff = until / 1000 - second;
    const said = await may();
    if (Math.floor(Date.now() / 1000) === second) edge = said;
  }
  check("... and in the very second of it", edge === true, edge);
  chain.clockOff = 70;
  chain.asked.length = 0;
  check("after it, with the wallet's number still free, it never will", (await may()) === false);
  check("... as of that very block", same(chain.asked.find((a) => a.method === "eth_getTransactionCount")?.params[1], numberToHex(chain.block)), chain.asked);
  chain.used.set(ME, (chain.used.get(ME) ?? 0) + 1);
  check("where the number has been used, by this trade or by another, a node without a receipt may be behind", (await may()) === null);
  chain.clockOff = 130;
  check("a number that another trade took is no landing, once every node must know", (await may()) === false);
  // A question that got no answer is not the answer that it is not there.
  const receipt = "eth_getTransactionReceipt";
  const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const odd: [string, (id: unknown) => Response][] = [
    ["asks to be left alone for a while", () => json({ error: "too many requests" }, 429)],
    ["is not there", () => json({ error: "unavailable" }, 503)],
    ["cuts the line", () => { throw new TypeError("terminated"); }],
    ["says that it asks too much", (id) => json({ jsonrpc: "2.0", id, error: { code: -32_005, message: "limit exceeded" } })],
    ["says that something went wrong", (id) => json({ jsonrpc: "2.0", id, error: { code: -32_603, message: "internal error" } })],
    ["says what is no answer", () => new Response("<html>", { status: 200, headers: { "content-type": "text/html" } })],
  ];
  for (const [what, says] of odd) {
    chain.odd.set(receipt, says);
    const said = await may();
    check(`a node that ${what} when it is asked for the receipt has not said that there is none`, said === null, said);
    chain.odd.clear();
  }
  chain.receipts.set(keccak256(out.bytes as Hex), { status: "0x1", blockNumber: chain.block });
  check("one that is there has landed", (await may()) === true);
  chain.down.add("eth_getBlockByNumber");
  check("of what cannot be asked nobody can say", (await may()) === null);
  chain.down.clear();
  chain.clockOff = 0;
  check("nor of a trade of another chain", (await trader.mayLand({ ...out, ref: "sig:1" })) === null && (await trader.mayLand({ ...out, deadline: null })) === null && until > 0);
  chain.lands = true;

  // ── What its owner sold by hand meanwhile ──
  const name = () => keccak256(generatePrivateKey());
  /** What came in and went out, oldest first, one block each unless it says so. */
  function lived(of: Coin, moves: (number | [number, "same block"])[], first = 100n): Hex[] {
    chain.logs = [];
    let block = first;
    let held = 0n;
    const names = moves.map((move, i) => {
      const [by, together] = typeof move === "number" ? [move, false] : [move[0], true];
      if (i > 0 && !together) block += 10n;
      held += eth(by);
      const [from, to] = by > 0 ? [someone(), ME] : [ME, someone()];
      const hash = name();
      chain.logs.push({
        address: of.token, topics: encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from, to } }) as Hex[],
        data: encodeAbiParameters([{ type: "uint256" }], [eth(Math.abs(by))]), blockNumber: block, logIndex: i, transactionHash: hash,
      });
      chain.receipts.set(hash, { status: "0x1", blockNumber: block });
      return hash;
    });
    chain.tokens.set(`${of.token} ${ME}`, held);
    return names;
  }
  const since = (hash: string | null, of: Coin = coin, over: Partial<OrderRecord> = {}) => trader.heldSince(orderOf("limit-buy", of.token, { fillRef: hash && `tx:${hash}`, ...over }));
  const path = lived(coin, [50, 1_000, -700, [200, "same block"], -100, 60]);
  check("the fewest and the most that were held at any moment since the buy, and what is held now, in whole tokens", same(await since(path[1]), { least: 350, most: 1_050, now: 510 }), await since(path[1]));
  check(
    "counted from the buy itself",
    same([await since(path[3]), await since(path[5]), await since(path[0])], [{ least: 450, most: 550, now: 510 }, { least: 510, most: 510, now: 510 }, { least: 50, most: 1_050, now: 510 }]),
    [await since(path[3]), await since(path[5]), await since(path[0])]
  );
  check("whoever spells the wallet otherwise means the same one", same(await since(path[1], coin, { wallet: me.address }), { least: 350, most: 1_050, now: 510 }));
  const sent = lived(coin, [500, -500, 200]);
  check("one that was sold out in between held nothing", same(await since(sent[0]), { least: 0, most: 500, now: 200 }));
  const stray = name();
  chain.receipts.set(stray, { status: "0x1", blockNumber: 100n });
  check("a buy that brought this wallet nothing says nothing", (await since(stray)) === null);
  check("nor one that is not there", (await since(name())) === null);
  check("one that has no name here, or no wallet, can never be told, and that is said", (await since(null)) === "never" && (await since(sent[0], coin, { wallet: null })) === "never" && (await since(null, coin, { fillRef: "sig:1" })) === "never");
  chain.down.add("eth_getLogs");
  check("nor a node that does not answer", (await since(sent[0])) === null);
  chain.down.clear();
  const at = chain.block;
  chain.block = 40_000_000n;
  chain.asked.length = 0;
  check("a long time is asked for in parts", same(await since(sent[0]), { least: 0, most: 500, now: 200 }) && chain.asked.filter((a) => a.method === "eth_getLogs").length === 16, chain.asked.filter((a) => a.method === "eth_getLogs").length);
  chain.block = 100_000_000n;
  check("and one that is too long is not asked for, and never can be: it is no node that does not answer", (await since(sent[0])) === "never" && !chain.asked.some((a) => a.method === "eth_getLogs" && BigInt((a.params as [{ toBlock: Hex }])[0].toBlock) > 40_000_000n));
  chain.block = at;

  // ═════════════════ E. why the chain would not take it ═════════════════
  const reasons: [string, Cannot["cannot"]][] = [
    ...(["SlippageExceeded", "InsufficientCurveTokens", "MinTokensOutZero"] as const).map((n): [string, "price"] => [n, "price"]),
    ...(["Paused", "NotActive", "TradingNotOpen", "NotSeeded", "Expired", "Reentrancy", "ERC20InsufficientBalance", "ERC20InsufficientAllowance"] as const).map((n): [string, "later"] => [n, "later"]),
    ...(["UnknownMarket", "TradeTooSmall", "TransferFailed", "HardWall", "QuoteMismatch", "ZeroAmount"] as const).map((n): [string, "owner"] => [n, "owner"]),
  ];
  for (const [n, no] of reasons) check(`${n}: ${no}`, whyNot(new Error(`execution reverted: ${n}`)).cannot === no, whyNot(new Error(n)));
  check("no answer, and an answer that says nothing, are asked again", ["the request timed out", "something odd", ""].every((t) => whyNot(new Error(t)).cannot === "later"));
  check("a wallet without the money is its owner's", whyNot(new Error("insufficient funds for gas * price + value")).cannot === "owner");

  // ═════════════════ F. what a coin is, for its list ═════════════════
  const reader = createCoinReader({ sol: async () => ({ ok: false, detail: "none" }), eth: async () => (rate === null ? { ok: false, detail: "none" } : { ok: true, usd: rate }) });
  const read = async (...tokens: string[]) => {
    const got = await reader.read(tokens.map((address) => ({ chain: "robinhood" as const, address })));
    return tokens.map((address) => got.get(`robinhood:${address}`)!);
  };
  const facts = { decimals: 18, payDecimals: 18, payUsd, curve: true, buys: true, pool: null, program: null };
  const [a, b, c, d, e, f] = await read(coin.token, graduated.token, coinOf(true, { quote: someone() }).token, someone(), coinOf(false, { opensAt: BigInt(now() + 600) }).token, coinOf(false, { graduated: true }).token);
  check("a coin on its launch market trades there, and its pool is not there yet", same(a, { ok: true, facts }), a);
  check("one that has graduated trades in its own pool, and nowhere else", b.ok && !b.facts.curve && low(b.facts.pool ?? "") === graduated.pool, b);
  check("one whose pool is in another coin, and what is no coin, are not ours", !c.ok && c.why === "not-ours" && !d.ok && d.why === "not-ours", { c, d });
  check("one that is not open yet can be on a list already, and one between its markets", e.ok && f.ok && !f.facts.curve, { e, f });
  const [sold] = await read(coinOf(false, { realToken: 0n }).token);
  check("one that is sold out does not trade on its launch market any more", sold.ok && !sold.facts.curve, sold);
  for (const [what, go] of [["the node does not answer", () => void chain.down.add("eth_call")], ["it does not say what block it is", () => void chain.down.add("eth_getBlockByNumber")], ["its clock is behind", () => void (chain.clockOff = -3_600)], ["there is no dollar rate", () => void (rate = null)]] as const) {
    go();
    const [x] = await read(coin.token);
    check(`nothing is said of a coin while ${what}`, !x.ok && x.why === "unread", x);
    chain.down.clear();
    chain.clockOff = 0;
    rate = payUsd;
  }

  check("nothing was asked of anybody else", turnedAway.length === 0, turnedAway);
  finished = true;
  print(`trade on Robinhood: ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

void main().catch((e) => {
  print("FAIL the check threw:", e);
  process.exit(1);
});
