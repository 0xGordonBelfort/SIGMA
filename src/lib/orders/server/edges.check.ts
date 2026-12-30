// Self-check for the edges of the orders server: every file that asks a node,
// a feed or a table for something, and every route that answers somebody.
//   npx tsx src/lib/orders/server/edges.check.ts
//
// What those files DECIDE is in pure files with checks of their own
// (pricesDecide, evidenceMatch, sweepLoop, _shape). What runs here is the
// files themselves, as they are, against stand-ins: a Solana node that sends
// its accounts byte by byte, a Robinhood node that answers a batch, the nodes
// that say how many shares a stock's token stands for, the two market feeds,
// the app's dollar oracle, and a database that keeps rows. The accounts
// are laid out by hand from the programs' own field lists, with something else
// in every field beside the ones that are read, so a reader that looks one
// place off finds another figure there.
//
// NOTHING LEAVES THE MACHINE. Every request is answered below, and one that
// no stand-in knows is counted and fails the check. No key, no server. The
// clock is moved by hand, and for the watcher's own minute the timers run at
// once and take the clock with them.
import { createHash, generateKeyPairSync } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import type { PublicKey as Key } from "@solana/web3.js";
import type { StockSource } from "@/lib/stocks/stockCheck";
import { MONEY_SPENT } from "../copy";
import type { EvidenceOrder, PricedAsset, Purse } from "../ports";
import type { OrderSystemView, PriceRead } from "../types";

let passed = 0;
let failed = 0;
/** This check's own words, whatever is done with the app's meanwhile. */
const print = console.log.bind(console);
/** A scene that waits for something that never comes would end this file in the
 *  middle, with nothing said and no error. */
let last = "nothing";
let finished = false;
process.on("exit", () => {
  if (finished) return;
  print(`FAIL the check stopped in the middle, after: ${last}`);
  process.exitCode = 1;
});
function check(name: string, ok: boolean, got?: unknown): void {
  last = name;
  if (ok) {
    passed += 1;
    return;
  }
  failed += 1;
  print(`FAIL  ${name}${got === undefined ? "" : `\n      got: ${show(got)}`}`);
}
const show = (v: unknown) => String(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x))).slice(0, 700);
const eq = (a: unknown, b: unknown) => isDeepStrictEqual(a, b);
const near = (a: number, b: number) => Math.abs(a / b - 1) < 1e-9;

const SEC = 1_000;
const MIN = 60 * SEC;
/** In every error a stand-in makes: what must never reach an answer or a log. */
const SECRET = "https://node.invalid/?api-key=nobody-may-see-this";

// ─────────────────────────── the clock ───────────────────────────

const RealDate = Date;
const realElapsed = performance.now.bind(performance);
const realTimeout = globalThis.setTimeout;
let ahead = 0;
let stopped: number | null = null;
const now = () => stopped ?? RealDate.now() + ahead;
globalThis.Date = class extends RealDate {
  constructor(...at: [] | [number]) {
    super(at.length === 0 ? now() : at[0]);
  }
  static now(): number {
    return now();
  }
} as DateConstructor;
/** `work` at one moment, the last of a second: a node tells the time in whole
 *  ones, and what it said is compared to the letter below. (On a clock that
 *  runs, a second that turned between the ask and the answer would now and
 *  then fail this check for nothing.) */
async function atOnce<T>(work: () => Promise<T>): Promise<T> {
  stopped = Math.floor(now() / 1000) * 1000 + 999;
  try {
    return await work();
  } finally {
    stopped = null;
  }
}
performance.now = () => realElapsed() + ahead;
/** While `work` runs, a timer goes off at once and the clock is moved on by
 *  what it was set for. */
async function inNoTime<T>(work: () => Promise<T>): Promise<T> {
  globalThis.setTimeout = ((fn: (...a: unknown[]) => void, ms = 0, ...args: unknown[]) =>
    realTimeout(() => {
      ahead += ms;
      fn(...args);
    }, 0)) as unknown as typeof setTimeout;
  try {
    return await work();
  } finally {
    globalThis.setTimeout = realTimeout;
  }
}

/** While `work` runs, a pause of under two seconds is over at once. A limit is
 *  as long as it is. */
async function noPauses<T>(work: () => Promise<T>): Promise<T> {
  globalThis.setTimeout = ((fn: (...a: unknown[]) => void, ms = 0, ...args: unknown[]) => realTimeout(fn, ms < 2_000 ? 0 : ms, ...args)) as unknown as typeof setTimeout;
  try {
    return await work();
  } finally {
    globalThis.setTimeout = realTimeout;
  }
}

// ─────────────────────────── the database ───────────────────────────

type Row = Record<string, unknown>;
const base = {
  /** Does not answer: at all, or about the one table named here. */
  down: false as boolean | string,
  /** So many of the next questions are lost on the way. */
  drops: 0,
  queries: 0,
  refusesNewRows: false,
};
/** One question, counted; it fails if it is to. */
function ask(name: string): void {
  base.queries += 1;
  const dropped = base.drops > 0;
  if (dropped) base.drops -= 1;
  if (dropped || base.down === true || base.down === name) throw new Error(`Can't reach the database at ${SECRET}`);
}

/** Does a row fit a `where`? Only what the server's files ask with. */
function fits(row: Row, where: Row): boolean {
  return Object.entries(where).every(([column, want]) => {
    if (column === "OR") return (want as Row[]).some((w) => fits(row, w));
    const have = row[column] ?? null;
    if (want === null || typeof want !== "object" || want instanceof Date) return eq(have, want);
    const { in: among, lt } = want as { in?: unknown[]; lt?: Date };
    if ("not" in want) return !eq(have, (want as { not: unknown }).not);
    if (among) return among.includes(have);
    if (lt) return have instanceof Date && have.getTime() < lt.getTime();
    throw new Error(`the stand-in does not know what is asked of ${column}: ${show(want)}`);
  });
}
const picked = (row: Row, select?: Row): Row =>
  select === undefined
    ? { ...row }
    : Object.fromEntries(Object.entries(select).map(([k, want]) => [k, want !== true && row[k] ? within(row[k] as Row | Row[], want as { select: Row }) : (row[k] ?? null)]));
/** What is read of another table with it: one row, or several, as they were asked for. */
function within(its: Row | Row[], want: { select: Row; where?: Row; orderBy?: Record<string, "asc" | "desc">[]; take?: number }): unknown {
  if (!Array.isArray(its)) return picked(its, want.select);
  const by = (want.orderBy ?? []).flatMap((o) => Object.entries(o));
  const order = (a: Row, b: Row) => by.reduce((so, [k, way]) => so || (Number(a[k]! > b[k]!) - Number(a[k]! < b[k]!)) * (way === "asc" ? 1 : -1), 0);
  return its.filter((r) => fits(r, want.where ?? {})).sort(order).slice(0, want.take).map((r) => picked(r, want.select));
}

function table(name: string, rows: Row[], key: string) {
  const find = async (q: { where: Row; select?: Row }) => {
    ask(name);
    return rows.filter((r) => fits(r, q.where)).map((r) => picked(r, q.select));
  };
  return {
    rows,
    findMany: find,
    findFirst: async (q: { where: Row; select?: Row }) => (await find(q))[0] ?? null,
    findUnique: async (q: { where: Row; select?: Row }) => (await find(q))[0] ?? null,
    updateMany: async (q: { where: Row; data: Row }) => {
      ask(name);
      const hit = rows.filter((r) => fits(r, q.where));
      for (const r of hit) Object.assign(r, q.data);
      return { count: hit.length };
    },
    create: async (q: { data: Row }) => {
      ask(name);
      if (base.refusesNewRows) throw new Prisma.PrismaClientKnownRequestError("Timed out fetching a new connection", { code: "P2024", clientVersion: "5" });
      if (rows.some((r) => r[key] === q.data[key])) throw new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "5" });
      rows.push({ ...q.data });
      return q.data;
    },
    upsert: async (q: { where: Row; create: Row; update: Row }) => {
      ask(name);
      const hit = rows.find((r) => fits(r, q.where));
      if (hit) Object.assign(hit, q.update);
      else rows.push({ ...q.create });
      return hit ?? q.create;
    },
  };
}

const wallets: Row[] = [];
const users: Row[] = [];
const launches: Row[] = [];
const listEntries: Row[] = [];
const leases: Row[] = [];
const events: Row[] = [];
const balances: Row[] = [];
/** The orders' two SQL files, and the two tables of the third: is each one's own
 *  mark in the catalog? */
const applied = { tables: false, bell: false, permits: false, tries: false };
/** Holds the catalog's answer back until it is let go. */
let catalogWaits: Promise<void> | null = null;

const prisma = {
  wallet: table("wallet", wallets, "id"),
  user: table("user", users, "id"),
  tokenLaunch: table("tokenLaunch", launches, "mint"),
  launchWhitelistEntry: table("launchWhitelistEntry", listEntries, "id"),
  watcherLease: table("watcherLease", leases, "name"),
  spotOrderEvent: table("spotOrderEvent", events, "id"),
  ledgerAccount: {
    findUnique: async (q: { where: { ownerType_ownerId_kind_currency_caip2: Row } }) => {
      ask("ledgerAccount");
      return balances.find((r) => fits(r, q.where.ownerType_ownerId_kind_currency_caip2)) ?? null;
    },
  },
  /** The one question asked in SQL: which of the files are there? Answered as the
   *  database would, from the text that is sent: for each thing it asks, the
   *  halves that are in it, put together by the word between them. */
  $queryRaw: async (text: TemplateStringsArray, ...values: unknown[]) => {
    await catalogWaits;
    ask("the catalog");
    const there: Record<string, boolean> = { SpotOrder: applied.tables, SpotOrderPermit: applied.permits, SpotOrderTry: applied.tries };
    const sql = text.join("?").replace(/\s+/g, " ").trim();
    let at = 0;
    const half = (part: string): boolean => {
      const name = String(values[at]);
      at += 1;
      if (/information_schema\.tables WHERE table_schema = 'public' AND table_name = \?/.test(part) && name in there) return there[name];
      if (/pg_enum e JOIN pg_type t ON t\.oid = e\.enumtypid WHERE t\.typname = 'NotificationType' AND e\.enumlabel = \?/.test(part)) return applied.bell && name === "SPOT_ORDER";
      throw new Error(`the stand-in does not know this question: ${part} (${name})`);
    };
    const said: Record<string, boolean> = {};
    const left = sql.replace(/\( EXISTS (.*?) \) AS "(\w+)"/g, (_all, its: string, name: string) => {
      const halves = its.split(/\b(AND|OR) EXISTS/);
      const each = halves.filter((_h, i) => i % 2 === 0).map(half);
      said[name] = halves[1] === "OR" ? each.some(Boolean) : each.every(Boolean);
      return "";
    });
    if (left.replace(/[\s,]/g, "") !== "SELECT") throw new Error(`the stand-in does not know this question: ${left}`);
    return [said];
  },
};

// ─────────────────────────── the outside: two nodes, a feed, an oracle ───────────────────────────

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const strangers: string[] = [];

const solanaNode = {
  how: "well" as "well" | "refuses" | "lost" | "short",
  /** How far its clock is behind this one, in seconds. */
  behind: 0,
  /** The second it last said it is. */
  said: 0,
  clockOwner: "Sysvar1111111111111111111111111111111111111",
  accounts: new Map<string, { owner: string; data: Buffer; lamports?: number }>(),
  asked: [] as { commitment: unknown; addresses: string[] }[],
  /** So many of the next answers are of a moment before the tokens came in. */
  late: 0,
};
/** The server's own node (solanaNode.ts). `of`: the first block of the network that
 *  it says it is of; null: it does not answer. */
const ownNode = { of: null as string | null, asked: [] as string[] };
function ownAnswer(q: { id: unknown; method: string }): Response {
  ownNode.asked.push(q.method);
  if (ownNode.of === null) throw new TypeError(`fetch failed: ${SECRET}`);
  return q.method === "getGenesisHash" ? json({ jsonrpc: "2.0", id: q.id, result: ownNode.of }) : solanaAnswer(q as never);
}
/** The clock's account: five eight-byte fields. The other four hold times a
 *  reader could take for the one it wants. */
function clockAccount(seconds: number): Buffer {
  const b = Buffer.alloc(40);
  for (const at of [0, 8, 16, 24]) b.writeBigInt64LE(BigInt(seconds - 25 - at), at);
  b.writeBigInt64LE(BigInt(seconds), 32);
  return b;
}
function solanaAnswer(q: { id: unknown; method: string; params: [string[], { commitment?: unknown }] }): Response {
  if (q.method !== "getMultipleAccounts") throw new Error(`the Solana stand-in is not asked ${q.method}`);
  const [addresses, { commitment }] = q.params;
  solanaNode.asked.push({ commitment, addresses });
  if (solanaNode.how === "lost") throw new TypeError(`fetch failed: ${SECRET}`);
  if (solanaNode.how === "refuses") return new Response(`Bad gateway ${SECRET}`, { status: 502 });
  solanaNode.said = Math.floor(Date.now() / 1000) - solanaNode.behind;
  const early = solanaNode.late > 0;
  if (early) solanaNode.late -= 1;
  const value = addresses.map((a) => {
    const found = a === "SysvarC1ock11111111111111111111111111111111" ? { owner: solanaNode.clockOwner, data: clockAccount(solanaNode.said), lamports: 1 } : solanaNode.accounts.get(a);
    if (early && found?.data.length === 165) return null;
    return found ? { data: [found.data.toString("base64"), "base64"], executable: false, lamports: found.lamports ?? 1, owner: found.owner, rentEpoch: 0, space: found.data.length } : null;
  });
  return json({ jsonrpc: "2.0", id: q.id, result: { context: { slot: 1 }, value: solanaNode.how === "short" ? value.slice(0, -1) : value } });
}

/** What the server says it does, all switched on. */
const SYSTEM: OrderSystemView = { placing: true, watching: true, executor: "notify", fillsWhileAway: false, checkEverySeconds: 15 };

const ETH = 10n ** 18n;
const ZERO = `0x${"0".repeat(40)}`;
const evm = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const CURVE = evm(0xc0de);
interface EvmPool {
  address: string;
  token: string;
  quoteReserve: bigint;
  tokenReserve: bigint;
  seeded: boolean;
  /** What its `quote()` says; "none": it has no such function. */
  quote: string | "none";
}
const robinhoodNode = {
  how: "well" as "well" | "lost",
  /** The node answers "internal error" to a request with a pool's `quote()` in it. */
  chokesOnQuote: false,
  behind: 0,
  said: 0,
  block: 100n,
  markets: new Map<string, unknown[]>(),
  pools: new Map<string, EvmPool>(),
  /** What wallets hold: wei by the wallet, and tokens by "token wallet". */
  coins: new Map<string, bigint>(),
  tokens: new Map<string, bigint>(),
  asked: [] as { method: string; block: unknown; calls: number }[],
  /** Every request, those it cannot answer too. */
  requests: 0,
};
interface RpcCall {
  id: unknown;
  method: string;
  params: [{ to: string; data: `0x${string}` }, unknown];
}
function robinhoodAnswer(q: RpcCall): unknown {
  const answer = (result: unknown) => ({ jsonrpc: "2.0", id: q.id, result });
  if (q.method === "eth_getBlockByNumber") {
    robinhoodNode.asked.push({ method: q.method, block: (q.params as unknown as [unknown])[0], calls: 1 });
    robinhoodNode.said = Math.floor(Date.now() / 1000) - robinhoodNode.behind;
    return answer({ number: viem.numberToHex(robinhoodNode.block), timestamp: viem.numberToHex(robinhoodNode.said), hash: `0x${"1".repeat(64)}`, transactions: [], baseFeePerGas: "0x1", gasLimit: "0x1", gasUsed: "0x0", size: "0x1" });
  }
  if (q.method !== "eth_call") throw new Error(`the Robinhood stand-in is not asked ${q.method}`);
  const { args } = viem.decodeFunctionData({ abi: viem.multicall3Abi, data: q.params[0].data });
  const calls = args![0] as readonly { target: string; callData: `0x${string}` }[];
  robinhoodNode.asked.push({ method: q.method, block: q.params[1], calls: calls.length });
  let choked = false;
  const results = calls.map(({ target, callData }): { success: boolean; returnData: `0x${string}` } => {
    if (target.toLowerCase() === CURVE) {
      const c = viem.decodeFunctionData({ abi: CURVE_TRADE_ABI, data: callData });
      if (c.functionName !== "markets") throw new Error(`the curve is not asked ${c.functionName}`);
      const market = robinhoodNode.markets.get(String(c.args[0]).toLowerCase()) ?? marketRow(ZERO, { virtualQuote: 0n, virtualToken: 0n, realToken: 0n });
      return { success: true, returnData: viem.encodeFunctionResult({ abi: CURVE_TRADE_ABI, functionName: "markets", result: market as never }) };
    }
    // (What a wallet has of the chain's own coin is asked of the same contract that takes the calls together.)
    if (callData.startsWith(viem.toFunctionSelector("function getEthBalance(address)"))) {
      const [wallet] = viem.decodeFunctionData({ abi: viem.multicall3Abi, data: callData }).args as unknown as readonly [string];
      return { success: true, returnData: viem.encodeFunctionResult({ abi: viem.multicall3Abi, functionName: "getEthBalance", result: robinhoodNode.coins.get(wallet.toLowerCase()) ?? 0n }) };
    }
    if (callData.startsWith(viem.toFunctionSelector("function getCurrentBlockTimestamp()"))) {
      robinhoodNode.said = Math.floor(Date.now() / 1000) - robinhoodNode.behind;
      return { success: true, returnData: viem.encodeFunctionResult({ abi: viem.multicall3Abi, functionName: "getCurrentBlockTimestamp", result: BigInt(robinhoodNode.said) }) };
    }
    if (callData.startsWith(viem.toFunctionSelector("function balanceOf(address)"))) {
      const [wallet] = viem.decodeFunctionData({ abi: viem.erc20Abi, data: callData }).args as readonly [string];
      const held = robinhoodNode.tokens.get(`${target} ${wallet}`.toLowerCase()) ?? 0n;
      return { success: true, returnData: viem.encodeFunctionResult({ abi: viem.erc20Abi, functionName: "balanceOf", result: held }) };
    }
    const pool = robinhoodNode.pools.get(target.toLowerCase());
    if (!pool) return { success: false, returnData: "0x" };
    const c = viem.decodeFunctionData({ abi: POOL_TRADE_ABI, data: callData });
    if (c.functionName === "quote" && robinhoodNode.chokesOnQuote) choked = true;
    if (c.functionName === "quote" && pool.quote === "none") return { success: false, returnData: "0x" };
    const result = { reserveQuote: pool.quoteReserve, reserveToken: pool.tokenReserve, seeded: pool.seeded, token: pool.token, quote: pool.quote }[c.functionName as string];
    return { success: true, returnData: viem.encodeFunctionResult({ abi: POOL_TRADE_ABI, functionName: c.functionName, result } as never) };
  });
  if (choked) return { jsonrpc: "2.0", id: q.id, error: { code: -32603, message: "Internal error" } };
  return answer(viem.encodeFunctionResult({ abi: viem.multicall3Abi, functionName: "aggregate3", result: results }));
}
/** `markets(token)`, field for field in the contract's order. */
function marketRow(token: string, o: { virtualQuote?: bigint; virtualToken?: bigint; realToken?: bigint; graduated?: boolean; finalized?: boolean; migrated?: boolean; pool?: string; opensAt?: bigint } = {}): unknown[] {
  return [
    token, evm(0x9), o.virtualQuote ?? 3n * ETH, o.virtualToken ?? 1_000_000_000n * ETH, 7n * ETH, o.realToken ?? 500_000_000n * ETH, 0n, 0n, 0n, 0n, 1n, ZERO,
    o.graduated ?? false, o.finalized ?? false, o.migrated ?? false, 1n, o.pool ?? ZERO, o.opensAt ?? 0n,
  ];
}

interface Pair {
  chain: string;
  /** The token the pool prices, and what it is priced in. */
  token: string;
  quote: string;
  priceUsd: string | null;
  liquidity: number;
}
const feed = { how: "well" as "well" | "refuses" | "lost", pairs: [] as Pair[], asked: [] as string[] };
function feedAnswer(url: URL): Response {
  const [, , , chain, addresses] = url.pathname.split("/");
  feed.asked.push(`${chain}:${addresses}`);
  if (feed.how === "lost") throw new TypeError(`fetch failed: ${SECRET}`);
  if (feed.how === "refuses") return new Response("slow down", { status: 429 });
  // Every pool it knows on that chain: what was asked for is for the caller to
  // pick out.
  const said = feed.pairs.filter((p) => p.chain === chain);
  return json(said.map((p) => ({ chainId: p.chain, baseToken: { address: p.token }, quoteToken: { address: p.quote }, priceUsd: p.priceUsd, priceChange: { h24: 1 }, liquidity: { usd: p.liquidity }, marketCap: 5e9 })));
}

/** The second feed: asked for what the first has no pool of. */
const second = { how: "well" as "well" | "refuses", pairs: [] as Pair[], asked: [] as string[] };
function secondAnswer(url: URL): Response {
  const [, , , , network, , , addresses] = url.pathname.split("/");
  second.asked.push(`${network}:${addresses}`);
  if (second.how === "refuses") return new Response("slow down", { status: 429 });
  const id = (address: string) => ({ data: { id: `${network}_${address}`, type: "token" } });
  const said = second.pairs.filter((p) => p.chain === network);
  return json({
    data: [],
    included: said.map((p) => ({
      type: "pool",
      attributes: { address: "a-pool", pool_created_at: "2026-07-01T00:00:00Z", base_token_price_usd: p.priceUsd, quote_token_price_usd: "1", reserve_in_usd: String(p.liquidity), price_change_percentage: { h24: "1" }, market_cap_usd: null, fdv_usd: "5000000000" },
      relationships: { base_token: id(p.token), quote_token: id(p.quote) },
    })),
  });
}

/** The main networks' nodes, where the stocks live: how many shares a token
 *  stands for, how many from a second on, and that second. By the address, an
 *  EVM one in lower case. A token that is not here says nothing of it. */
const stockNodes = {
  how: "well" as "well" | "refuses",
  shares: new Map<string, { now: number; next: number; from: number }>(),
  asked: 0,
  /** Tokens that say their count and announce no change of it, and mints that
   *  are not there. */
  unannounced: false,
  gone: false,
};
function mintsAnswer(q: { id: unknown; method: string; params: [string | string[], { encoding?: string }] }): Response {
  const one = q.method === "getAccountInfo";
  if ((!one && q.method !== "getMultipleAccounts") || q.params[1]?.encoding !== "jsonParsed") throw new Error(`the stocks' node is not asked ${q.method}`);
  const value = [q.params[0]].flat().map((mint) => {
    if (stockNodes.gone) return null;
    const s = stockNodes.shares.get(mint);
    const scaled = s ? [{ extension: "scaledUiAmountConfig", state: { authority: null, multiplier: String(s.now), newMultiplier: String(s.next), newMultiplierEffectiveTimestamp: s.from } }] : [];
    const extensions = [{ extension: "metadataPointer", state: { multiplier: "77" } }, ...scaled];
    return { data: { program: "spl-token-2022", space: 1, parsed: { type: "mint", info: { decimals: 8, extensions } } }, executable: false, owner: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", lamports: 1, rentEpoch: 0 };
  });
  return json({ jsonrpc: "2.0", id: q.id, result: { context: { slot: 1 }, value: one ? value[0] : value } });
}
function stockTokenAnswer(q: RpcCall): unknown {
  if (q.method !== "eth_call") throw new Error(`the stocks' node is not asked ${q.method}`);
  const s = stockNodes.shares.get(q.params[0].to.toLowerCase()) ?? { now: 1, next: 1, from: 0 };
  const said = ["uiMultiplier", "newUIMultiplier", "effectiveAt"].findIndex((f) => q.params[0].data === viem.toFunctionSelector(`function ${f}()`));
  if (said === -1 || (said > 0 && stockNodes.unannounced)) return { jsonrpc: "2.0", id: q.id, error: { code: 3, message: "execution reverted" } };
  const value = said === 2 ? BigInt(s.from) : BigInt(Math.round((said === 0 ? s.now : s.next) * 1e6)) * 10n ** 12n;
  return { jsonrpc: "2.0", id: q.id, result: viem.pad(viem.numberToHex(value)) };
}

const oracle = { solana: 200 as number | null, ethereum: 4_000 as number | null, asked: [] as string[] };
function oracleAnswer(url: URL): Response {
  const coin = url.searchParams.get("ids") as "solana" | "ethereum";
  oracle.asked.push(coin);
  const usd = oracle[coin];
  return usd === null ? new Response("no", { status: 503 }) : json({ [coin]: { usd } });
}

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (url.hostname === "api.coingecko.com") return oracleAnswer(url);
  if (url.hostname === "api.dexscreener.com") return feedAnswer(url);
  if (url.hostname === "api.geckoterminal.com") return secondAnswer(url);
  const sent = init?.body ? (JSON.parse(String(init.body)) as RpcCall | RpcCall[]) : null;
  const first = Array.isArray(sent) ? sent[0] : sent;
  if (first && (url.hostname === "solana-stocks.invalid" || url.hostname === "base-stocks.invalid")) {
    stockNodes.asked += 1;
    if (stockNodes.how === "refuses") return new Response(`Bad gateway ${SECRET}`, { status: 502 });
    if (url.hostname === "solana-stocks.invalid") return mintsAnswer(first as never);
    return json(Array.isArray(sent) ? sent.map(stockTokenAnswer) : stockTokenAnswer(first));
  }
  if (first && String(first.method).startsWith("eth_")) {
    robinhoodNode.requests += 1;
    if (robinhoodNode.how === "lost") throw new TypeError(`fetch failed: ${SECRET}`);
    return json(Array.isArray(sent) ? sent.map(robinhoodAnswer) : robinhoodAnswer(sent!));
  }
  if (first && url.hostname === "solana.invalid") return solanaAnswer(first as never);
  if (first && url.hostname === "own-solana.invalid") return ownAnswer(first as never);
  strangers.push(url.href);
  throw new Error("there is no network here");
}) as typeof fetch;

// ─────────────────────────── what is loaded, and when ───────────────────────────

// The two node libraries take the fetch they find as they load, and the
// settings below are read as the app's files load, so both come first.
const made = (n: number) => bs58(Buffer.alloc(32, n));
Object.assign(process.env, {
  NEXT_PUBLIC_SOLANA_NETWORK: "devnet",
  NEXT_PUBLIC_SOLANA_RPC_URL: "https://solana.invalid/",
  SOLANA_MAINNET_RPC_URL: "https://solana-stocks.invalid/",
  BASE_RPC_URL: "https://base-stocks.invalid/",
  NEXT_PUBLIC_SIGMA_PROGRAM_ID: made(1),
  NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID: made(2),
  NEXT_PUBLIC_PLATFORM_TREASURY: made(3),
  NEXT_PUBLIC_SIGMA_PREDICTIONS_PROGRAM_ID: made(4),
  NEXT_PUBLIC_PREDICTION_ADMIN: made(5),
  NEXT_PUBLIC_ROBINHOOD_NETWORK: "testnet",
  NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM: CURVE,
});
for (const name of ["SOLANA_RPC_URL", "SOL_USD_ORACLE_URL", "ETH_USD_ORACLE_URL", "COINGECKO_API_KEY", "COINGECKO_API_TIER", "SPOT_ORDERS_ENABLED", "SPOT_ORDERS_WATCH_ENABLED", "SPOT_ORDERS_FEE_SOL", "SPOT_ORDERS_FEE_ETH", "NEXT_PUBLIC_EVM_SPONSOR"]) delete process.env[name];

/** Base58, for the made-up addresses above: the library that would do it is
 *  one of the two that must not be loaded yet. */
function bs58(bytes: Buffer): string {
  const letters = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let n = BigInt(`0x${bytes.toString("hex")}`);
  let out = "";
  for (; n > 0n; n /= 58n) out = letters[Number(n % 58n)] + out;
  return out;
}

/* eslint-disable @typescript-eslint/no-require-imports */
/** Give a module other contents than its file's. */
function stub(request: string, exports: unknown): void {
  const path = require.resolve(request);
  require.cache[path] = { id: path, filename: path, loaded: true, exports } as unknown as NodeJS.Module;
}
/** The app's files that remember something between calls, loaded anew. */
function anew(...requests: string[]): void {
  for (const r of requests) delete require.cache[require.resolve(r)];
}
stub("server-only", {});
stub("@/lib/prisma", { prisma });
const { Prisma, SpotOrderKind, SpotOrderStatus } = require("@prisma/client") as typeof import("@prisma/client");
const viem = require("viem") as typeof import("viem");
const { PublicKey } = require("@solana/web3.js") as typeof import("@solana/web3.js");
const spl = require("@solana/spl-token") as typeof import("@solana/spl-token");
const { CURVE_TRADE_ABI, POOL_TRADE_ABI } = require("@/lib/evm/tradeAbi") as typeof import("@/lib/evm/tradeAbi");
const { EVM_LAUNCHPAD_CHAIN_ID } = require("@/lib/evm/launchpadConfig") as typeof import("@/lib/evm/launchpadConfig");
const equities = require("@/lib/stocks/spotEquities") as typeof import("@/lib/stocks/spotEquities");
const { assetKey } = require("../types") as typeof import("../types");
/** Who else knows what a stock costs. What they say is made up here; the app's own judge
 *  decides over it, on a working day. */
const stockCheck = require("@/lib/stocks/stockCheck") as typeof import("@/lib/stocks/stockCheck");
const others = { say: [] as StockSource[], asked: [] as unknown[], silent: false };
/** The rail, asked what an account's earlier trades have left: what it does then. */
const leftOver = { does: null as null | (() => unknown), asked: [] as [string, number | undefined][] };
stub("@/lib/execution/advanceIntent", {
  ...(require("@/lib/execution/advanceIntent") as object),
  catchUp: async (userId: string, _node: unknown, withinMs?: number) => {
    leftOver.asked.push([userId, withinMs]);
    await leftOver.does?.();
  },
});
stub("@/lib/stocks/stockCheck", {
  ...stockCheck,
  checkStockPrice: async (q: Parameters<typeof stockCheck.checkStockPrice>[0]) => {
    others.asked.push(q);
    if (others.silent) return new Promise<never>(() => {});
    return stockCheck.judgeStockPrice({ side: q.side, routePerShareUsd: q.routePerShareUsd, sources: others.say, now: Date.parse("2026-12-30T15:00:00Z") });
  },
});

const PRICE_FILES = ["./prices", "./pricesSolana", "./pricesEvm", "./pricesStock", "./pricesShares", "@/lib/stocks/stockPrices", "@/lib/stocks/stockShares", "@/lib/launchpad/solUsdOracle", "@/lib/evm/evmTradeCore"];
/** The price readers as a process that has just started has them. */
function newProcess() {
  anew(...PRICE_FILES);
  return {
    solana: (require("./pricesSolana") as typeof import("./pricesSolana")).readSolanaLaunchPrices,
    robinhood: (require("./pricesEvm") as typeof import("./pricesEvm")).readEvmLaunchPrices,
    stocks: (require("./pricesStock") as typeof import("./pricesStock")).readStockPrices,
    all: (require("./prices") as typeof import("./prices")).createPriceReader(),
  };
}
/* eslint-enable @typescript-eslint/no-require-imports */

const LAUNCHPAD = new PublicKey(made(1));
const DEX = new PublicKey(made(2));
const SOMEBODY = new PublicKey(made(7));
const WRAPPED_SOL = "So11111111111111111111111111111111111111112";
const WRAPPED_ETH = "0x4200000000000000000000000000000000000006";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const BASE_USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
/** Robinhood's own dollar. */
const USDG = "0x5fc5360d0400a0fd4f2af552add042d716f1d168";
/** The two coins' own dollar pools, which the rate is held against. */
const COIN_POOLS: Pair[] = [
  { chain: "solana", token: WRAPPED_SOL, quote: USDC, priceUsd: "200.5", liquidity: 5e6 },
  { chain: "base", token: WRAPPED_ETH, quote: BASE_USDC, priceUsd: "4010", liquidity: 5e6 },
];

const solanaAsset = (mint: string, over: Partial<PricedAsset> = {}): PricedAsset => ({ assetKind: "launch", chain: "solana", address: mint, evmChainId: null, cluster: "devnet", ...over });
const robinhoodAsset = (token: string, over: Partial<PricedAsset> = {}): PricedAsset => ({ assetKind: "launch", chain: "robinhood", address: token, evmChainId: EVM_LAUNCHPAD_CHAIN_ID, cluster: null, ...over });
const stockAsset = (chain: string, address: string): PricedAsset => ({ assetKind: "stock", chain, address: chain === "solana" ? address : address.toLowerCase(), evmChainId: null, cluster: null });
const told = (r: PriceRead | undefined) => (r === undefined ? "nothing" : r.ok ? `${r.observation.priceUsd} (${r.observation.source})` : `${r.gap}${"detail" in r ? ` (${r.detail})` : ""}`);

// ═════════════════════════════ A. a Solana launch's price ═════════════════════════════

const discriminator = (account: string) => createHash("sha256").update(`account:${account}`).digest().subarray(0, 8);
const pda = (seed: string, mint: Key, program: Key) => PublicKey.findProgramAddressSync([Buffer.from(seed), mint.toBuffer()], program)[0].toBase58();

interface MarketBytes {
  mode: number;
  virtualSol: bigint;
  virtualToken: bigint;
  /** 0 trading, 1 graduated. */
  status: number;
  finalized: number;
  migrated: number;
  opensAt: bigint;
}
/** The launchpad's `Market`, by the byte. Beside each figure that is read lies
 *  another of the same kind. */
function marketAccount(mint: Key, o: Partial<MarketBytes> = {}): Buffer {
  const b = Buffer.alloc(8 + 206);
  discriminator("Market").copy(b, 0);
  mint.toBuffer().copy(b, 8);
  SOMEBODY.toBuffer().copy(b, 40);
  b[72] = o.mode ?? 0;
  b.writeBigUInt64LE(o.virtualSol ?? 30_000_000_000n, 73);
  b.writeBigUInt64LE(o.virtualToken ?? 1_073_000_000_000_000n, 81);
  b.writeBigUInt64LE(4_000_000_000n, 89);
  b.writeBigUInt64LE(793_100_000_000_000n, 97);
  b.writeBigUInt64LE(206_900_000_000_000n, 105);
  b[161] = o.status ?? 0;
  b[162] = o.finalized ?? 0;
  b[163] = o.migrated ?? 0;
  b.writeBigUInt64LE(79_000_000_000n, 164);
  b.writeBigInt64LE(1_700_000_000n, 198);
  b.writeBigInt64LE(o.opensAt ?? 0n, 206);
  return b;
}
/** The pool program's `Pool`. */
function poolAccount(mint: Key, sol: bigint, token: bigint): Buffer {
  const b = Buffer.alloc(8 + 126);
  discriminator("Pool").copy(b, 0);
  mint.toBuffer().copy(b, 8);
  SOMEBODY.toBuffer().copy(b, 40);
  b.writeBigUInt64LE(sol, 72);
  b.writeBigUInt64LE(token, 80);
  b.writeBigUInt64LE(9_999_999_999n, 88);
  b[98] = 1;
  return b;
}
function mintAccount(decimals: number): Buffer {
  const b = Buffer.alloc(82);
  b.writeBigUInt64LE(1_000_000_000_000_000n, 36);
  b[44] = decimals;
  b[45] = 1;
  return b;
}
const put = (address: string, owner: Key | string, data: Buffer) => void solanaNode.accounts.set(address, { owner: String(owner), data });
/** A launch on its curve, and what is changed about it. */
function launchOnSolana(mint: Key, o: Partial<MarketBytes> = {}): void {
  put(pda("market", mint, LAUNCHPAD), LAUNCHPAD, marketAccount(mint, o));
  put(mint.toBase58(), spl.TOKEN_PROGRAM_ID, mintAccount(6));
}
const MOVED = { status: 1, finalized: 1, migrated: 1 };
const curveUsd = (lamports: bigint, solUsd = 200) => (Number(lamports) / 1e9 / 1_073_000_000) * solUsd;

/** Which node the server asks: its own, where that is one of the app's network. */
async function whichNode(): Promise<void> {
  const [DEVNET, MAINNET] = ["EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG", "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d"];
  const [SHARED, OWN, OTHER] = ["https://solana.invalid/", "https://own-solana.invalid/?api-key=nobody-may-see-this", "https://own-solana.invalid/?api-key=another"];
  /** As a process that has just started has it. */
  const started = (address: string | null, of: string | null) => {
    if (address === null) delete process.env.SOLANA_RPC_URL;
    else process.env.SOLANA_RPC_URL = address;
    Object.assign(ownNode, { of, asked: [] });
    anew("./solanaNode");
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { solanaNode: node } = require("./solanaNode") as typeof import("./solanaNode");
    return async () => (await node()).rpcEndpoint;
  };
  const questions = () => ownNode.asked.filter((q) => q === "getGenesisHash").length;

  let at = started(null, DEVNET);
  check("with none of its own the server asks the app's shared node", (await at()) === SHARED && ownNode.asked.length === 0);
  at = started(OWN, DEVNET);
  const first = await Promise.all([at(), at(), at()]);
  check("with one of its own it asks that, and once whether it is of the app's network", eq(first, [OWN, OWN, OWN]) && (await at()) === OWN && questions() === 1, [first, ownNode.asked]);
  process.env.SOLANA_RPC_URL = OTHER;
  check("... and anew where the setting is another", (await at()) === OTHER && questions() === 2);
  check("(it may have been pasted in quotes)", (await started(` "${OWN}" `, DEVNET)()) === OWN);

  at = started(OWN, MAINNET);
  let heard = await quietly(async () => [await at(), await at(), await at()]);
  check("one of another network is never asked for anything else", eq(heard.out, [SHARED, SHARED, SHARED]) && eq(ownNode.asked, ["getGenesisHash"]), [heard.out, ownNode.asked]);
  check("... which the log says once, with the setting's name and not what is in it", heard.log.split("\n").length === 1 && /SOLANA_RPC_URL is a node of another network/.test(heard.log) && !heard.log.includes("own-solana") && !heard.log.includes("nobody-may-see-this"), heard.log);

  at = started(OWN, null);
  heard = await quietly(async () => [await at(), await at()]);
  check("where it does not say, the shared one is asked for a minute", eq(heard.out, [SHARED, SHARED]) && questions() === 1, [heard.out, ownNode.asked]);
  ownNode.of = DEVNET;
  ahead += 59 * SEC;
  check("(not every read asks it again)", (await at()) === SHARED && questions() === 1);
  ahead += 2 * SEC;
  check("... and then it is asked again", (await at()) === OWN && questions() === 2);

  heard = await quietly(async () => {
    const node = started("not an address", DEVNET);
    return [await node(), await node()];
  });
  check("what is no address at all is said once, without what it is", eq(heard.out, [SHARED, SHARED]) && heard.log.split("\n").length === 1 && /SOLANA_RPC_URL is no address/.test(heard.log) && !heard.log.includes("not an address"), heard);

  // What reads a price goes through it.
  started(OWN, DEVNET);
  launchOnSolana(new PublicKey(made(40)));
  const said = await newProcess().solana([solanaAsset(made(40))]);
  check("a price is read from it", [...said.values()].every((r) => r.ok) && said.size === 1 && ownNode.asked.includes("getMultipleAccounts"), [[...said.values()].map(told), ownNode.asked]);
  started(null, null);
  solanaNode.accounts.clear();
  solanaNode.asked.length = 0;
}

async function solanaPrices(): Promise<void> {
  const inAnHour = BigInt(Math.floor(Date.now() / 1000) + 3600);
  const poolUsd = (85 / 200_000_000) * 200;
  const cases: { what: string; want: number | string; source?: string; set: (mint: Key) => void }[] = [
    { what: "on its curve", want: curveUsd(30_000_000_000n), source: "solana-curve", set: (m) => launchOnSolana(m) },
    {
      what: "paired: its quote record holds data",
      want: "paired-market",
      set: (m) => {
        launchOnSolana(m);
        put(pda("quote", m, LAUNCHPAD), LAUNCHPAD, Buffer.alloc(50, 1));
      },
    },
    {
      what: "a quote record with nothing in it, which the program goes on trading in SOL",
      want: curveUsd(30_000_000_000n),
      source: "solana-curve",
      set: (m) => {
        launchOnSolana(m);
        put(pda("quote", m, LAUNCHPAD), LAUNCHPAD, Buffer.alloc(0));
      },
    },
    {
      what: "a token of nine decimals",
      want: "unreachable",
      set: (m) => {
        launchOnSolana(m);
        put(m.toBase58(), spl.TOKEN_PROGRAM_ID, mintAccount(9));
      },
    },
    {
      what: "a token under the newer token program",
      want: curveUsd(30_000_000_000n),
      source: "solana-curve",
      set: (m) => {
        launchOnSolana(m);
        put(m.toBase58(), spl.TOKEN_2022_PROGRAM_ID, Buffer.concat([mintAccount(6), Buffer.alloc(100, 9)]));
      },
    },
    {
      what: "a token account that is no token program's",
      want: "unreachable",
      set: (m) => {
        launchOnSolana(m);
        put(m.toBase58(), SOMEBODY, mintAccount(6));
      },
    },
    { what: "sold out and not yet in its pool", want: "between-venues", set: (m) => launchOnSolana(m, { finalized: 1 }) },
    {
      what: "in its pool: the pool's price, not the curve's",
      want: poolUsd,
      source: "solana-pool",
      set: (m) => {
        launchOnSolana(m, MOVED);
        put(pda("pool", m, DEX), DEX, poolAccount(m, 85_000_000_000n, 200_000_000_000_000n));
      },
    },
    {
      what: "in a pool that is paired with another token",
      want: "paired-market",
      set: (m) => {
        launchOnSolana(m, MOVED);
        put(pda("pool", m, DEX), DEX, poolAccount(m, 85_000_000_000n, 200_000_000_000_000n));
        put(pda("pool_quote", m, DEX), DEX, Buffer.alloc(50, 1));
      },
    },
    { what: "moved, with no pool there", want: "between-venues", set: (m) => launchOnSolana(m, MOVED) },
    {
      what: "moved, and the pool's account is another program's",
      want: "between-venues",
      set: (m) => {
        launchOnSolana(m, MOVED);
        put(pda("pool", m, DEX), SOMEBODY, poolAccount(m, 85_000_000_000n, 200_000_000_000_000n));
      },
    },
    {
      what: "a market account that is another program's",
      want: "no-market",
      set: (m) => {
        launchOnSolana(m);
        put(pda("market", m, LAUNCHPAD), SOMEBODY, marketAccount(m));
      },
    },
    { what: "no account at all", want: "no-market", set: () => {} },
    { what: "opens in an hour", want: "not-open-yet", set: (m) => launchOnSolana(m, { opensAt: inAnHour }) },
    { what: "a fixed raise", want: "presale", set: (m) => launchOnSolana(m, { mode: 1 }) },
  ];
  const mints = cases.map((_, i) => new PublicKey(made(40 + i)));
  cases.forEach((c, i) => c.set(mints[i]));
  feed.pairs = [...COIN_POOLS];
  const read = newProcess().solana;

  for (const behind of [0, 40]) {
    solanaNode.behind = behind;
    const got = await atOnce(() => read(mints.map((m) => solanaAsset(m.toBase58()))));
    cases.forEach(({ what, want, source }, i) => {
      const r = got.get(assetKey(solanaAsset(mints[i].toBase58())));
      const ok = typeof want === "string" ? r?.ok === false && r.gap === want : r?.ok === true && near(r.observation.priceUsd, want) && r.observation.source === source && r.observation.observedAt === solanaNode.said * 1000;
      check(`Solana, the node ${behind} s behind: ${what}: ${want}${typeof want === "number" ? ", with the chain's own time" : ""}`, ok, told(r));
    });
  }
  solanaNode.behind = 90;
  const stale = [...(await read(mints.map((m) => solanaAsset(m.toBase58())))).values()];
  check("a node a minute and a half behind is not believed about any of them", stale.length === cases.length && stale.every((r) => !r.ok && r.gap === "unreachable"), stale.map(told));
  solanaNode.behind = 0;
  check("one call for them all, of what most of the stake has voted on, the clock with it", solanaNode.asked.length === 3 && solanaNode.asked.every((a) => a.commitment === "confirmed" && a.addresses.length === 1 + 5 * cases.length && a.addresses[0].startsWith("SysvarC1ock")), solanaNode.asked.map((a) => [a.commitment, a.addresses.length]));

  // Many of them: each has its own price and none has its neighbour's.
  const many = Array.from({ length: 45 }, (_, i) => {
    const mint = new PublicKey(createHash("sha256").update(`mint ${i}`).digest());
    const lamports = 30_000_000_000n + BigInt(i) * 1_000_000_000n;
    launchOnSolana(mint, { virtualSol: lamports });
    return { asset: solanaAsset(mint.toBase58()), want: curveUsd(lamports) };
  });
  solanaNode.asked = [];
  const prices = await read([...many.map((m) => m.asset), many[3].asset]);
  check("forty-five launches: each one's own price", many.every(({ asset, want }) => near(priceOf(prices.get(assetKey(asset))), want)), many.map(({ asset }) => told(prices.get(assetKey(asset)))));
  check("... in three calls, none for more accounts than a node answers for", solanaNode.asked.length === 3 && Math.max(...solanaNode.asked.map((a) => a.addresses.length)) <= 100, solanaNode.asked.map((a) => a.addresses.length));

  // What stands in the way before any call, and what a call can meet.
  solanaNode.asked = [];
  const early = await read([solanaAsset(mints[0].toBase58(), { cluster: "mainnet-beta" }), solanaAsset("not-a-mint")]);
  check("an order of another cluster, and an address that is none: answered without asking anybody", eq([...early.values()].map((r) => (r.ok ? "priced" : r.gap)), ["wrong-network", "no-market"]) && solanaNode.asked.length === 0, [...early.values()].map(told));
  for (const how of ["lost", "refuses", "short"] as const) {
    solanaNode.how = how;
    const r = (await read([solanaAsset(mints[0].toBase58())])).get(assetKey(solanaAsset(mints[0].toBase58())));
    check(`the node ${how === "lost" ? "is not reached" : how === "refuses" ? "refuses" : "leaves an account out"}: no price, not an older one, and no address of the node in the reason`, r?.ok === false && r.gap === "unreachable" && !show(r).includes("api-key") && !show(r).includes(".invalid"), r);
  }
  solanaNode.how = "well";
  const sysvar = solanaNode.clockOwner;
  solanaNode.clockOwner = made(7);
  const timeless = await read([solanaAsset(mints[0].toBase58())]);
  check("a clock that is not the chain's own: no price", [...timeless.values()].every((r) => !r.ok && r.gap === "unreachable"), [...timeless.values()].map(told));
  solanaNode.clockOwner = sysvar;
}
const priceOf = (r: PriceRead | undefined): number => (r?.ok ? r.observation.priceUsd : Number.NaN);

// ═════════════════════════════ B. a Robinhood launch's price ═════════════════════════════

async function robinhoodPrices(): Promise<void> {
  const inAnHour = BigInt(Math.floor(Date.now() / 1000) + 3600);
  const token = (n: number) => evm(0xa000 + n);
  const venue = (n: number) => evm(0xb000 + n);
  const moved = (n: number) => ({ graduated: true, finalized: true, migrated: true, pool: venue(n) });
  const inPool = (n: number, o: Partial<EvmPool> = {}) =>
    void robinhoodNode.pools.set(venue(n), { address: venue(n), token: token(n), quoteReserve: 12n * ETH, tokenReserve: 200_000_000n * ETH, seeded: true, quote: ZERO, ...o });
  const onCurve = (3 / 1e9) * 4_000;
  const poolUsd = (12 / 2e8) * 4_000;
  const cases: { what: string; want: number | string; source?: string; market: unknown[] | null; pool?: Partial<EvmPool> }[] = [
    { what: "on its curve", want: onCurve, source: "robinhood-curve", market: marketRow(token(0)) },
    { what: "no market", want: "no-market", market: null },
    { what: "sold out and not yet in its pool", want: "between-venues", market: marketRow(token(2), { realToken: 0n }) },
    { what: "in a pool of ETH", want: poolUsd, source: "robinhood-pool", market: marketRow(token(3), moved(3)), pool: {} },
    { what: "in a pool from before a pool said what it is paired with", want: poolUsd, source: "robinhood-pool", market: marketRow(token(4), moved(4)), pool: { quote: "none" } },
    { what: "in a pool that is paired with another token", want: "paired-market", market: marketRow(token(5), moved(5)), pool: { quote: evm(0x57) } },
    { what: "in a pool with nothing put in yet", want: "between-venues", market: marketRow(token(6), moved(6)), pool: { seeded: false } },
    { what: "with a pool on its record that is another token's", want: "unreachable", market: marketRow(token(7), moved(7)), pool: { token: evm(0x99) } },
    { what: "opens in an hour", want: "not-open-yet", market: marketRow(token(8), { opensAt: inAnHour }) },
  ];
  cases.forEach(({ market, pool }, i) => {
    if (market) robinhoodNode.markets.set(token(i), market);
    if (pool) inPool(i, pool);
  });
  feed.pairs = [...COIN_POOLS];
  const read = newProcess().robinhood;
  const all = cases.map((_, i) => robinhoodAsset(token(i)));

  for (const behind of [0, 40]) {
    robinhoodNode.behind = behind;
    const got = await atOnce(() => read(all));
    cases.forEach(({ what, want, source }, i) => {
      const r = got.get(assetKey(all[i]));
      const ok = typeof want === "string" ? r?.ok === false && r.gap === want : r?.ok === true && near(r.observation.priceUsd, want) && r.observation.source === source && r.observation.observedAt === robinhoodNode.said * 1000;
      check(`Robinhood, the node ${behind} s behind: ${what}: ${want}${typeof want === "number" ? ", with the block's own time" : ""}`, ok, told(r));
    });
  }
  robinhoodNode.behind = 90;
  const stale = [...(await read(all)).values()];
  check("a node a minute and a half behind is not believed about any of them", stale.length === all.length && stale.every((r) => !r.ok && r.gap === "unreachable"), stale.map(told));
  robinhoodNode.behind = 0;
  const reads = robinhoodNode.asked.filter((a) => a.method === "eth_call");
  check("the newest block is asked for, and every read after it names that block", robinhoodNode.asked.filter((a) => a.method !== "eth_call").every((a) => a.block === "latest") && reads.length > 0 && reads.every((a) => a.block === viem.numberToHex(robinhoodNode.block)), robinhoodNode.asked);

  // A request the node fails on is nobody's answer. What a pool is paired with
  // is remembered for good, so an "internal error" must not settle it.
  robinhoodNode.markets.set(token(20), marketRow(token(20), moved(20)));
  inPool(20, { quote: evm(0x57) });
  robinhoodNode.chokesOnQuote = true;
  const during = (await read([robinhoodAsset(token(20))])).get(assetKey(robinhoodAsset(token(20))));
  robinhoodNode.chokesOnQuote = false;
  const after = (await read([robinhoodAsset(token(20))])).get(assetKey(robinhoodAsset(token(20))));
  check('a paired pool, first met while the node answers "internal error": no price', during?.ok === false && during.gap === "unreachable", told(during));
  check("... and it is not taken for an ETH pool ever after", after?.ok === false && after.gap === "paired-market", told(after));

  // Many of them, in a few requests.
  const many = Array.from({ length: 250 }, (_, i) => {
    const address = evm(0xd000 + i);
    const wei = 3n * ETH + BigInt(i) * (ETH / 10n);
    robinhoodNode.markets.set(address, marketRow(address, { virtualQuote: wei }));
    return { asset: robinhoodAsset(address), want: (Number(wei) / 1e18 / 1e9) * 4_000 };
  });
  robinhoodNode.asked = [];
  const prices = await read(many.map((m) => m.asset));
  check("two hundred and fifty launches: each one's own price", many.every(({ asset, want }) => near(priceOf(prices.get(assetKey(asset))), want)), many.map(({ asset }) => told(prices.get(assetKey(asset)))).slice(0, 8));
  check("... in a handful of requests", robinhoodNode.asked.length <= 8, robinhoodNode.asked.length);

  robinhoodNode.asked = [];
  const early = await read([robinhoodAsset(token(0), { evmChainId: 4663 }), robinhoodAsset("0xnone")]);
  check("an order of the other Robinhood network, and an address that is none: answered without asking anybody", EVM_LAUNCHPAD_CHAIN_ID !== 4663 && eq([...early.values()].map((r) => (r.ok ? "priced" : r.gap)), ["wrong-network", "no-market"]) && robinhoodNode.asked.length === 0, [...early.values()].map(told));
  robinhoodNode.how = "lost";
  const lost = [...(await read(all)).values()];
  check("the node is not reached: no price for any, and no address of the node in the reason", lost.length === all.length && lost.every((r) => !r.ok && r.gap === "unreachable") && !show(lost).includes("api-key"), lost.map(told));
  robinhoodNode.how = "well";
}

// ═════════════════════════════ C. the dollar rate behind both ═════════════════════════════

async function dollarRates(): Promise<void> {
  const mint = solanaAsset(new PublicKey(made(40)).toBase58());
  const token = robinhoodAsset(evm(0xa000));
  const perCoin = { solana: 30 / 1_073_000_000, robinhood: 3 / 1e9 };
  const both = async (set: () => void) => {
    oracle.solana = 200;
    oracle.ethereum = 4_000;
    feed.how = "well";
    feed.pairs = [...COIN_POOLS];
    set();
    oracle.asked = [];
    feed.asked = [];
    const p = newProcess();
    return { sol: (await p.solana([mint])).get(assetKey(mint)), eth: (await p.robinhood([token])).get(assetKey(token)) };
  };

  const well = await both(() => {});
  check("a Solana launch is priced by what SOL is worth and a Robinhood one by ETH", near(priceOf(well.sol), perCoin.solana * 200) && near(priceOf(well.eth), perCoin.robinhood * 4_000), [told(well.sol), told(well.eth)]);
  check("... each coin asked for by its own name, of the oracle and of the feed", eq(oracle.asked, ["solana", "ethereum"]) && eq(feed.asked, [`solana:${WRAPPED_SOL}`, `base:${WRAPPED_ETH}`]), [oracle.asked, feed.asked]);
  check("... and two sources that agree leave nothing to wait for", well.sol?.ok === true && well.sol.observation.oneAnswer === undefined && well.eth?.ok === true && well.eth.observation.oneAnswer === undefined);

  const pools = await both(() => {
    oracle.solana = null;
    oracle.ethereum = null;
  });
  check("the oracle is down: priced by the coin's own dollar pool, and marked as one source's word", near(priceOf(pools.sol), perCoin.solana * 200.5) && near(priceOf(pools.eth), perCoin.robinhood * 4_010) && [pools.sol, pools.eth].every((r) => r?.ok === true && r.observation.oneAnswer === true), [told(pools.sol), told(pools.eth)]);
  const none = await both(() => {
    oracle.solana = null;
    oracle.ethereum = null;
    feed.how = "lost";
  });
  check("both are: no price", [none.sol, none.eth].every((r) => r?.ok === false && r.gap === "no-rate"), [told(none.sol), told(none.eth)]);
  const apart = await both(() => {
    feed.pairs = COIN_POOLS.map((p) => ({ ...p, priceUsd: String(Number(p.priceUsd) * 1.5) }));
  });
  check("they are far apart: no price", [apart.sol, apart.eth].every((r) => r?.ok === false && r.gap === "no-rate"), [told(apart.sol), told(apart.eth)]);
  await both(() => {});
}

// ═════════════════════════════ D. a stock's price, and the three readers as one ═════════════════════════════

const onSolana = equities.allSpotEquities()[0];
const onBase = equities.EVM_STOCK_TOKENS.find((t) => t.chain === "base")!;
const onRobinhood = equities.EVM_STOCK_TOKENS.find((t) => t.chain === "robinhood")!;

async function stockPrices(): Promise<void> {
  const sol = stockAsset("solana", onSolana.mint);
  const evmStock = stockAsset("base", onBase.address);
  const pool = (o: Partial<Pair>): Pair => ({ chain: "solana", token: onSolana.mint, quote: USDC, priceUsd: "150", liquidity: 2e6, ...o });
  const priced = async (pairs: Pair[]): Promise<PriceRead | undefined> => {
    feed.pairs = pairs;
    return (await newProcess().stocks([sol])).get(assetKey(sol));
  };

  const cases: [string, number | "unreachable", Pair[]][] = [
    ["its deepest pool's price", 150, [pool({ priceUsd: "140", liquidity: 5e4 }), pool({}), pool({ priceUsd: "160", liquidity: 1e5 })]],
    ["a pool quoted in the chain's own coin counts", 151, [pool({ priceUsd: "151", quote: WRAPPED_SOL })]],
    ["a pool with nine hundred dollars in it does not", "unreachable", [pool({ liquidity: 900 })]],
    ["nor one where the stock is what something else is priced in", "unreachable", [pool({ token: made(66), quote: onSolana.mint, priceUsd: "0.02", liquidity: 9e6 })]],
    ["nor one quoted in a token of somebody's own making, however deep", 150, [pool({}), pool({ quote: made(67), priceUsd: "9999", liquidity: 9e9 })]],
    ["nor one with no price", "unreachable", [pool({ priceUsd: null })]],
    ["nor another token's", "unreachable", [pool({ token: onSolana.mint.toLowerCase() })]],
    ["no pool at all", "unreachable", []],
  ];
  for (const [what, want, pairs] of cases) {
    const r = await priced(pairs);
    check(`a stock: ${what}`, typeof want === "string" ? r?.ok === false && r.gap === want : r?.ok === true && r.observation.priceUsd === want && r.observation.source === "stock-venue", told(r));
  }

  // What the first feed has no pool of, the second is asked for.
  second.pairs = [pool({ priceUsd: "152", liquidity: 5e4 }), pool({ priceUsd: "151", liquidity: 4e5 }), pool({ quote: made(67), priceUsd: "9999", liquidity: 9e9 })];
  second.asked = [];
  check("a stock with nothing but a nearly empty pool on the first feed: the second's deepest", priceOf(await priced([pool({ priceUsd: "400", liquidity: 900 })])) === 151 && second.asked.length === 1, second.asked);
  check("the second is not asked about one that the first has priced", priceOf(await priced([pool({})])) === 150 && second.asked.length === 1, second.asked);
  feed.how = "refuses";
  check("the first feed refuses: the second's price", priceOf(await priced([pool({})])) === 151);
  feed.how = "well";
  second.pairs = [];

  // A pool trades tokens, one of which can stand for several shares. A price
  // is a share's, and says how many went into it.
  const counted = (r: PriceRead | undefined) => (r?.ok ? [r.observation.priceUsd, r.observation.sharesPerToken] : told(r));
  check("a stock that says nothing of its shares: a token is one", eq(counted(await priced([pool({})])), [150, 1]));
  stockNodes.shares.set(onSolana.mint, { now: 8, next: 8, from: 0 });
  const eight = await priced([pool({ priceUsd: "1200" })]);
  check("one whose token is eight shares: an eighth of what the token costs", eq(counted(eight), [150, 8]), counted(eight));
  const hour = Math.floor(Date.now() / 1000) + 90;
  stockNodes.shares.set(onSolana.mint, { now: 1, next: 10, from: hour });
  const day = newProcess();
  feed.pairs = [pool({})];
  const eve = (await day.stocks([sol])).get(assetKey(sol));
  ahead += 2 * MIN;
  const split = (await day.stocks([sol])).get(assetKey(sol));
  check("a split that is announced changes nothing before its hour, and the price and the count together from then on", eq([counted(eve), counted(split)], [[150, 1], [15, 10]]), [counted(eve), counted(split)]);
  stockNodes.how = "refuses";
  const unread = await priced([pool({})]);
  check("no node says: the count as this build last knew it, and the price by it", unread?.ok === true && near(unread.observation.priceUsd * (unread.observation.sharesPerToken ?? 0), 150) && unread.observation.sharesPerToken === 1.003802, counted(unread));
  stockNodes.how = "well";
  stockNodes.shares.clear();

  // How long an answer is kept, and whose time it has.
  feed.pairs = [pool({}), { chain: "base", token: onBase.address, quote: BASE_USDC, priceUsd: "640", liquidity: 3e6 }, { chain: "robinhood", token: onRobinhood.address, quote: USDG, priceUsd: "70", liquidity: 3e6 }];
  stockNodes.shares.set(onBase.address.toLowerCase(), { now: 8, next: 8, from: 0 });
  const { stocks } = newProcess();
  feed.asked = [];
  const t0 = Date.now();
  const first = (await stocks([sol])).get(assetKey(sol));
  ahead += 30 * SEC;
  feed.pairs[0].priceUsd = "155";
  const kept = (await stocks([sol])).get(assetKey(sol));
  check("half a minute on, the kept answer, with the time it was asked for", eq(kept, first) && kept?.ok === true && kept.observation.observedAt - t0 < SEC && feed.asked.length === 1, [told(first), told(kept), feed.asked]);
  const asked = (await stocks([sol], { fresh: true })).get(assetKey(sol));
  check("for a slide, the feed is asked again", priceOf(asked) === 155 && asked?.ok === true && asked.observation.observedAt - t0 >= 30 * SEC && feed.asked.length === 2, told(asked));
  ahead += MIN;
  feed.how = "refuses";
  const refused = (await stocks([sol])).get(assetKey(sol));
  check("a feed that refuses: no price, and not the last one it gave", refused?.ok === false && refused.gap === "unreachable", told(refused));
  feed.how = "well";
  check("... which is not remembered: the next look has a price again", priceOf((await stocks([sol])).get(assetKey(sol))) === 155);

  feed.asked = [];
  const onRh = stockAsset("robinhood", onRobinhood.address);
  const chains = await stocks([evmStock, onRh]);
  check("a stock on Base is asked for by the registry's own spelling", eq(counted(chains.get(assetKey(evmStock))), [80, 8]) && feed.asked.includes(`base:${onBase.address}`) && onBase.address !== onBase.address.toLowerCase(), [told(chains.get(assetKey(evmStock))), feed.asked]);
  check("and one on Robinhood, by its pool in that chain's own dollar", eq(counted(chains.get(assetKey(onRh))), [70, 1]) && feed.asked.includes(`robinhood:${onRobinhood.address}`) && feed.asked.length === 2, [told(chains.get(assetKey(onRh))), feed.asked]);
  const stranger = stockAsset("base", evm(0xbad));
  check("an address that is no stock of Sigma's has no price, and nobody is asked", told((await stocks([stranger])).get(assetKey(stranger))) === "not-listed" && feed.asked.length === 2, feed.asked);
  stockNodes.shares.clear();
}

/** What a token says of its own shares: pricesShares.ts, which goes by nothing
 *  that this process remembers. */
/** A stock's price, by others than the pools it was read from (witness.ts). */
async function othersOnAStock(): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { stockWitness } = require("./witness") as typeof import("./witness");
  const say = (...of: [string, StockSource["kind"], number][]) => void (others.say = of.map(([name, kind, perShareUsd]) => ({ name, kind, perShareUsd, ageMs: 0 })));
  const all = () => say(["Hyperliquid", "venue", 200], ["Company", "company", 200], ["Pools", "pool", 200]);
  const is = (priceUsd: number, side: "buy" | "sell" = "buy") => stockWitness.agrees(stockAsset("solana", onSolana.mint), side, priceUsd);
  const are = async (...prices: [number, "buy" | "sell"][]) => {
    const out: boolean[] = [];
    for (const [priceUsd, side] of prices) out.push(await is(priceUsd, side));
    return out;
  };
  all();
  check("a stock's price that others have too is borne out, for who buys and for who sells", eq(await are([200, "buy"], [200, "sell"]), [true, true]));
  check("... up to five percent worse than theirs", eq(await are([209.9, "buy"], [210.1, "buy"], [190.1, "sell"], [189.9, "sell"]), [true, false, true, false]));
  check("... and to three percent better, no more: its trade comes a moment later, at the market", eq(await are([194.1, "buy"], [193.9, "buy"], [205.9, "sell"], [206.1, "sell"]), [true, false, true, false]));
  say(["Hyperliquid", "venue", 200], ["Company", "company", 230], ["Pools", "pool", 200]);
  check("not where they contradict each other", eq(await are([200, "buy"], [230, "buy"], [215, "buy"]), [false, false, false]));
  say(["Hyperliquid", "venue", 200], ["Pools", "pool", 200]);
  check("one alone is heard where those pools do not contradict it", eq(await are([200, "buy"], [207, "buy"]), [true, false]));
  say(["Pools", "pool", 200]);
  check("the pools do not bear themselves out", !(await is(200)));
  others.say = [];
  check("nor does nobody's word", !(await is(200)));
  all();
  others.silent = true;
  const askedAt = Date.now();
  const inTime = await inNoTime(() => is(200));
  check("where they take too long nobody bears it out, and a look waits for them no longer than a few seconds", !inTime && Date.now() - askedAt >= 3_000 && Date.now() - askedAt < 3_500, [inTime, Date.now() - askedAt]);
  others.silent = false;
  check("... and the next time they are heard again", await is(200));
  others.asked = [];
  await stockWitness.agrees(stockAsset("base", onBase.address), "sell", 200);
  check("they are asked for one share of it, by the registry's own spelling", eq(others.asked, [{ chain: "base", address: onBase.address, side: "sell", routePerShareUsd: 200 }]), others.asked);
  others.asked = [];
  check("an address that is no stock of Sigma's is not borne out, and nobody is asked", !(await stockWitness.agrees(stockAsset("base", evm(0xbad)), "buy", 200)) && others.asked.length === 0);
}

async function sharesSaid(): Promise<void> {
  const sol = stockAsset("solana", onSolana.mint);
  const baseStock = stockAsset("base", onBase.address);
  feed.pairs = [{ chain: "solana", token: onSolana.mint, quote: USDC, priceUsd: "1200", liquidity: 2e6 }];
  const said = (asset: ReturnType<typeof stockAsset>) => newProcess().all.sharesPerToken(asset);
  /** So many seconds from now. (This scene moves the clock.) */
  const at = (seconds: number) => Math.floor(Date.now() / 1000) + seconds;

  check("a token on Solana with nothing to say of its shares is one", (await said(sol)) === 1);
  stockNodes.shares.set(onSolana.mint, { now: 8, next: 8, from: 0 });
  check("one that says eight: eight", (await said(sol)) === 8);
  stockNodes.shares.set(onSolana.mint, { now: 1, next: 10, from: at(60) });
  const eve = await said(sol);
  stockNodes.shares.set(onSolana.mint, { now: 1, next: 10, from: at(-60) });
  check("a split it announces: the old count until its hour, the new one from then on", eq([eve, await said(sol)], [1, 10]), eve);
  stockNodes.gone = true;
  check("a mint that is not there says nothing", (await said(sol)) === null);
  stockNodes.gone = false;

  // A split nobody announced: this process goes on counting as it did for ten
  // minutes, and the token knows at once.
  stockNodes.shares.set(onSolana.mint, { now: 1, next: 1, from: 0 });
  const { all } = newProcess();
  await all.read([sol]);
  stockNodes.shares.set(onSolana.mint, { now: 10, next: 10, from: 0 });
  ahead += 2 * MIN;
  const read = (await all.read([sol], { fresh: true })).get(assetKey(sol));
  check("a split it did not announce: the app's price is still in the old count, and the token's word is the new one", read?.ok === true && read.observation.sharesPerToken === 1 && read.observation.priceUsd === 1200 && (await all.sharesPerToken(sol)) === 10, told(read));

  // The EVM chains.
  stockNodes.shares.set(onBase.address.toLowerCase(), { now: 8, next: 8, from: 0 });
  check("a token on Base says its own", (await said(baseStock)) === 8);
  stockNodes.shares.set(onBase.address.toLowerCase(), { now: 1, next: 10, from: at(60) });
  check("... with a change announced: not before its hour", (await said(baseStock)) === 1);
  stockNodes.shares.set(onBase.address.toLowerCase(), { now: 1, next: 10, from: at(-60) });
  check("... and from its hour on", (await said(baseStock)) === 10);
  stockNodes.shares.set(onBase.address.toLowerCase(), { now: 8, next: 0, from: 0 });
  check("one that announces nought announces nothing", (await said(baseStock)) === 8);
  stockNodes.unannounced = true;
  check("one that cannot announce a change says its count all the same", (await said(baseStock)) === 8);
  stockNodes.unannounced = false;

  // Nobody to ask, and nobody who answers.
  const before = stockNodes.asked;
  robinhoodNode.requests = 0;
  check("a stock on Robinhood, from a deployment on its test network: no word, and no node is asked", (await said(stockAsset("robinhood", onRobinhood.address))) === null && stockNodes.asked === before && robinhoodNode.requests === 0, robinhoodNode.requests);
  check("nor for an address that is no stock of Sigma's", (await said(stockAsset("base", evm(0xbad)))) === null && stockNodes.asked === before);
  stockNodes.how = "refuses";
  check("a node that refuses is no word, on either chain, and no throw", eq([await said(sol), await said(baseStock)], [null, null]) && stockNodes.asked > before);
  stockNodes.how = "well";
  stockNodes.shares.clear();
}

async function threeAsOne(): Promise<void> {
  const mint = solanaAsset(made(40));
  const token = robinhoodAsset(evm(0xa000));
  const stock = stockAsset("solana", onSolana.mint);
  feed.pairs = [...COIN_POOLS, { chain: "solana", token: onSolana.mint, quote: USDC, priceUsd: "150", liquidity: 2e6 }];
  const { all } = newProcess();
  solanaNode.asked = [];
  robinhoodNode.asked = [];
  const got = await all.read([mint, token, stock]);
  const from = [mint, token, stock].map((a) => got.get(assetKey(a))).map((r) => (r?.ok ? r.observation.source : told(r)));
  check("a Solana launch, a Robinhood launch and a stock in one read: each from where it trades", eq(from, ["solana-curve", "robinhood-curve", "stock-venue"]), from);
  const calls = () => solanaNode.asked.length + robinhoodNode.asked.length;
  const before = calls();
  ahead += 2 * SEC;
  await all.read([mint, token, stock]);
  check("two seconds on, the same answer to everybody who asks", calls() === before);
  await all.read([mint, token], { fresh: true });
  check("for a slide, the chains are asked again", calls() > before + 1, [before, calls()]);
  ahead += 6 * SEC;
  feed.pairs[2].priceUsd = "155";
  const look = (await all.read([stock])).get(assetKey(stock));
  const slide = (await all.read([stock], { fresh: true })).get(assetKey(stock));
  check("... and the feed, which a look is not", priceOf(look) === 150 && priceOf(slide) === 155, [told(look), told(slide)]);
  // One key, two networks in one question: neither is answered with the other's.
  const clash = await all.read([token, { ...token, evmChainId: 4663 }]);
  check("one address on two networks at once has no price", told(clash.get(assetKey(token))).startsWith("unreachable"), told(clash.get(assetKey(token))));
}

// ═════════════════════════════ E. what an asset is, and whose wallet is whose ═════════════════════════════

const MINT = made(90);
const TOKEN = evm(0xe000);

async function assetsAndWallets(): Promise<void> {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { createAssetResolver, networkScope } = require("./assets") as typeof import("./assets");
  const { accountAddresses } = require("./wallets") as typeof import("./wallets");
  const { createPermitOwner } = require("./permitOwner") as typeof import("./permitOwner");
  const { createFillEvidence } = require("./evidence") as typeof import("./evidence");
  /* eslint-enable @typescript-eslint/no-require-imports */
  const assets = createAssetResolver();
  check("this deployment's orders belong to its own two networks", eq(networkScope(), { evmChainId: EVM_LAUNCHPAD_CHAIN_ID, cluster: "devnet" }), networkScope());

  users.push({ id: "ann", username: "Ann", embeddedWalletAddress: null, walletAddress: null }, { id: "bob", username: "bob", embeddedWalletAddress: null, walletAddress: null });
  const row = (over: Row): Row => ({ mint: MINT, chain: "solana", evmChainId: null, ticker: "MEME", status: "LIVE", quoteAssetKey: null, whitelistBondingCurve: false, ...over });
  const resolved = async (over: Row | null, userId = "ann", chain = "solana", address = MINT) => {
    launches.length = 0;
    if (over) launches.push(row(over));
    return assets.resolve({ chain, address }, userId);
  };
  const launch = { kind: "launch", chain: "solana", address: MINT, evmChainId: null, cluster: "devnet", label: "MEME", state: "live", paired: false, mayBuy: true };
  const is = async (what: string, want: unknown, over: Row | null, userId?: string) => {
    const got = await resolved(over, userId);
    check(`an asset: ${what}`, eq(got, want), got);
  };
  await is("a launch of ours", launch, {});
  await is("one that is paired with another token is known as that", { ...launch, paired: true }, { quoteAssetKey: "solana:usdc" });
  await is("one whose pair key is the chain's own coin is not", launch, { quoteAssetKey: "solana:sol" });
  await is("an address with no launch is outside", { kind: "outside", chain: "solana", address: MINT }, null);
  await is("a row of another chain under the same address is not this one", { kind: "outside", chain: "solana", address: MINT }, { chain: "robinhood", evmChainId: EVM_LAUNCHPAD_CHAIN_ID });

  // A curve that sells to a list.
  listEntries.push({ id: "1", mint: MINT, userId: "ann", username: "ann" }, { id: "2", mint: made(91), userId: "bob", username: "bob" });
  await is("sold to a list, for somebody on it", launch, { whitelistBondingCurve: true });
  await is("... for somebody who is not", { ...launch, mayBuy: false }, { whitelistBondingCurve: true }, "bob");
  await is("... for an account that is not there", { ...launch, mayBuy: false }, { whitelistBondingCurve: true }, "nobody");
  listEntries[0].userId = null;
  await is("... for somebody listed by handle before they had an account", launch, { whitelistBondingCurve: true });
  listEntries[0].userId = "bob";
  await is("... whose handle somebody else has since been listed under", { ...launch, mayBuy: false }, { whitelistBondingCurve: true });
  await is("... and once it has left its curve, for anybody", { ...launch, state: "graduated" }, { whitelistBondingCurve: true, status: "GRADUATED" }, "nobody");

  const rh = await resolved({ mint: TOKEN, chain: "robinhood", evmChainId: EVM_LAUNCHPAD_CHAIN_ID }, "ann", "robinhood", TOKEN.toUpperCase().replace("0X", "0x"));
  check("a Robinhood launch is found by its address however it is spelled", eq(rh, { ...launch, chain: "robinhood", address: TOKEN, evmChainId: EVM_LAUNCHPAD_CHAIN_ID, cluster: null }), rh);
  const other = await resolved({ mint: TOKEN, chain: "robinhood", evmChainId: 4663 }, "ann", "robinhood", TOKEN);
  check("... and one of the other Robinhood network is not this one's", eq(other, { kind: "wrong-network", chain: "robinhood", address: TOKEN }), other);

  base.queries = 0;
  const unread = [await assets.resolve({ chain: "solana", address: "not-a-mint" }, "ann"), await assets.resolve(null as never, "ann")];
  check("an asset that cannot be read is nothing Sigma trades, and no table is asked", eq(unread, [{ kind: "outside", chain: "solana", address: "not-a-mint" }, { kind: "outside", chain: "", address: "" }]) && base.queries === 0, unread);
  const stock = await assets.resolve({ chain: "solana", address: onSolana.mint }, "ann");
  check("a stock is the registry's, and no table is asked", stock.kind === "stock" && stock.label === onSolana.symbol && base.queries === 0, [stock, base.queries]);
  // Bought where this deployment moves money: here on Solana and on Base, and
  // not on Robinhood's test network.
  const bought = await Promise.all([onSolana.mint, onBase.address, onRobinhood.address].map((address, i) => assets.resolve({ chain: ["solana", "base", "robinhood"][i], address }, "ann")));
  check("whether it can be bought is the buying route's own switch", eq(bought.map((a) => a.kind === "stock" && a.mayBuy), [true, true, false]) && base.queries === 0, bought);
  base.down = true;
  const threw = await resolved({}).then(
    () => false,
    () => true
  );
  check("a database that does not answer is not an outside token: it throws", threw);
  base.down = false;

  // Whose wallet it is.
  const mixed = "0xAbCdEf0000000000000000000000000000000001";
  wallets.push(
    { userId: "ann", address: made(60), chainType: "SOLANA" },
    { userId: "ann", address: mixed, chainType: "EVM" },
    { userId: "bob", address: made(61), chainType: "SOLANA" }
  );
  Object.assign(users[0], { embeddedWalletAddress: made(62), walletAddress: "0x00000000000000000000000000000000000000aa" });
  const mine = await accountAddresses("ann");
  check("an account's addresses: its rows and its older Solana columns, and nobody else's", eq(mine, { solana: [made(60), made(62)], evm: [mixed.toLowerCase()] }), mine);

  // Those that orders can fill by themselves from: kept by Privy, once each, on
  // this deployment's own networks.
  const kept = wallets.length;
  wallets.push(
    { userId: "cat", address: made(63), chainType: "SOLANA", provider: "PRIVY_EMBEDDED" },
    { userId: "cat", address: made(64), chainType: "SOLANA", provider: "EXTERNAL" },
    { userId: "cat", address: mixed, chainType: "EVM", provider: "PRIVY_EMBEDDED" },
    { userId: "cat", address: mixed.toLowerCase(), chainType: "EVM", provider: "PRIVY_EMBEDDED" },
    { userId: "cat", address: evm(0x77), chainType: "EVM", provider: "SMART_ACCOUNT" },
    { userId: "bob", address: made(65), chainType: "SOLANA", provider: "PRIVY_EMBEDDED" }
  );
  const passedOn: unknown[][] = [];
  const store = {
    listForUser: async (...a: unknown[]) => (passedOn.push(a), []),
    handTo: async (...a: unknown[]) => (passedOn.push(a), 2),
  };
  const permits = createPermitOwner(store as never, networkScope());
  const from = await permits.wallets("cat");
  check(
    "the wallets that orders can fill by themselves from: those that Privy keep for this account, one for each address",
    eq(from, [
      { chain: "solana", network: "devnet", address: made(63) },
      { chain: "robinhood", network: String(EVM_LAUNCHPAD_CHAIN_ID), address: mixed.toLowerCase() },
    ]),
    from
  );
  await permits.orders("cat");
  check("... its live orders on these networks, and the store's own word on who fills one", (await permits.handTo("cat", ["o1"], "notify", "signer", 7)) === 2 && eq(passedOn, [["cat", { scope: networkScope(), statuses: ["open", "triggered", "filling"], limit: 200 }], ["cat", ["o1"], "notify", "signer", 7]]), passedOn);
  base.down = true;
  check("a database that does not answer is not an account with no wallet", await permits.wallets("cat").then(() => false, () => true));
  base.down = false;
  wallets.length = kept;

  const evidence = createFillEvidence();
  const order = (chain: string, assetKind: "launch" | "stock" = "launch") => ({ userId: "ann", chain, assetKind }) as EvidenceOrder;
  const knows = async (what: string, o: EvidenceOrder, wallet: string, want: boolean) => check(`a slide's wallet: ${what}: ${want ? "goes on" : "is refused"}`, (await evidence.knowsWallet(o, wallet)) === want);
  await knows("one on the account", order("solana"), made(60), true);
  await knows("one in an older column", order("solana"), made(62), true);
  await knows("somebody else's", order("solana"), made(61), false);
  await knows("the account's own in another case, which on Solana is another address", order("solana"), made(60).toLowerCase(), false);
  await knows("an EVM one in any case", order("robinhood"), mixed.toUpperCase().replace("0X", "0x"), true);
  await knows("a Solana one on Robinhood", order("robinhood"), made(60), false);
  await knows("any at all for a stock, whose buy is kept under the account", order("solana", "stock"), made(61), true);
  for (const [silent, what] of [[true, "the database does"], ["wallet", "its wallets' table does"], ["user", "its own row does"]] as const) {
    base.down = silent;
    await knows(`nobody can say, for ${what} not answer`, order("solana"), made(61), true);
    const read = await accountAddresses("ann").then(
      () => "an answer",
      () => "an error"
    );
    check(`${what} not answer: that is not an account with no wallets, and it throws`, read === "an error");
  }
  base.down = false;
}

// ═════════════════════════════ E2. what an account has to buy with, or to sell ═════════════════════════════

/** A wallet's coins, and what it holds of a mint under either token program. */
function putInWallet(wallet: string, coins: number, mint?: string, tokens: Partial<Record<"token" | "token2022", bigint>> = {}): void {
  solanaNode.accounts.set(wallet, { owner: "11111111111111111111111111111111", data: Buffer.alloc(0), lamports: Math.round(coins * 1e9) });
  for (const [under, program] of [["token", spl.TOKEN_PROGRAM_ID], ["token2022", spl.TOKEN_2022_PROGRAM_ID]] as const) {
    if (mint === undefined) continue;
    const at = spl.getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(wallet), true, program).toBase58();
    const amount = tokens[under];
    solanaNode.accounts.delete(at);
    if (amount === undefined) continue;
    // Its mint, its owner, its amount, and other figures of the same kind after them.
    const b = Buffer.alloc(165);
    new PublicKey(mint).toBuffer().copy(b, 0);
    new PublicKey(wallet).toBuffer().copy(b, 32);
    b.writeBigUInt64LE(amount, 64);
    b.writeBigUInt64LE(amount * 3n + 7n, 121);
    b[108] = 1;
    put(at, program, b);
  }
}
const balanceOf = (userId: string, usd: number, kind = "USER_AVAILABLE"): Row => ({ ownerType: "USER", ownerId: userId, kind, currency: "USD", caip2: "", balanceMicroUsd: BigInt(Math.round(usd * 1e6)) });

const SOLANA_CLOCK = "SysvarC1ock11111111111111111111111111111111";

async function whatIsThere(): Promise<void> {
  const reader = () => {
    anew(...PRICE_FILES, "./purse", "./switches");
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require("./purse") as typeof import("./purse")).createPurseReader();
  };
  Object.assign(solanaNode, { how: "well", behind: 0, late: 0 });
  Object.assign(robinhoodNode, { how: "well", behind: 0 });
  Object.assign(oracle, { solana: 200, ethereum: 4_000 });
  const held = made(33);
  const wallet = made(34);
  const micro = (usd: number) => Math.round(usd * 1e6) / 1e6;
  /** In dollars: what is in the wallet, and what stays there; and its tokens. */
  const about = (p: Purse | null, decimals = 9) => p?.coin && p.balance === null ? { usd: micro((Number(p.coin.units) / 10 ** decimals) * p.coin.usd), keep: micro((Number(p.coin.keep) / 10 ** decimals) * p.coin.usd), tokens: p.tokens } : null;
  let read = reader();
  const own = solanaAsset(held);

  putInWallet(wallet, 1.5, held, { token: 2_500_000n });
  solanaNode.asked = [];
  let got = about(await read.read("ann", own, wallet, "buy"));
  check("a launch on Solana, to buy: the wallet's own SOL, what the ticket leaves for the fee, and nothing else is asked but the chain's own time", eq(got, { usd: 300, keep: 2, tokens: null }) && eq(solanaNode.asked, [{ commitment: "confirmed", addresses: [wallet, SOLANA_CLOCK] }]), [got, solanaNode.asked]);
  solanaNode.accounts.set(made(38), { owner: "11111111111111111111111111111111", data: Buffer.alloc(0), lamports: 1_234_567_891 });
  check("... to the last lamport, and at what one is worth", eq((await read.read("ann", own, made(38), "buy"))?.coin, { units: 1_234_567_891n, usd: 200, keep: 10_000_000n }));
  solanaNode.asked = [];
  const alone = await read.coin("solana", made(38));
  check("... and that alone, where nobody buys: the same, as of the same moment, in one call", eq(alone, { at: solanaNode.said * 1000, units: 1_234_567_891n, usd: 200, keep: 10_000_000n }) && eq(solanaNode.asked, [{ commitment: "confirmed", addresses: [made(38), SOLANA_CLOCK] }]), [alone, solanaNode.asked]);
  got = about(await read.read("ann", own, wallet, "sell"));
  check("... to sell: its tokens too, in one call with the SOL", eq(got, { usd: 300, keep: 0.2, tokens: 2.5 }) && solanaNode.asked.length === 2 && solanaNode.asked[1].addresses.length === 4, [got, solanaNode.asked.at(-1)]);
  putInWallet(wallet, 1.5, held, { token2022: 4_000_000n });
  got = about(await read.read("ann", own, wallet, "sell"));
  check("... of either token program", got?.tokens === 4, got);
  putInWallet(wallet, 1.5, held, { token: 1_000_000n, token2022: 4_000_000n });
  got = about(await read.read("ann", own, wallet, "sell"));
  check("... and of both together", got?.tokens === 5, got);
  putInWallet(wallet, 1.5, held, { token: 3_000_000n });
  solanaNode.late = 1;
  solanaNode.asked = [];
  got = about(await noPauses(() => read.read("ann", own, wallet, "sell")));
  check("tokens that have only just been bought, and a node that does not have them yet: it is asked again", got?.tokens === 3 && solanaNode.asked.length === 2, [got, solanaNode.asked.length]);
  putInWallet(wallet, 1.5, held);
  solanaNode.asked = [];
  got = about(await noPauses(() => read.read("ann", own, wallet, "sell")));
  check("... once, and then there are none", got?.tokens === 0 && solanaNode.asked.length === 2, [got, solanaNode.asked.length]);
  got = about(await read.read("ann", own, made(35), "buy"));
  check("a wallet that is not on the chain yet holds nothing", eq(got, { usd: 0, keep: 2, tokens: null }) && (await read.coin("solana", made(35)))?.units === 0n, got);
  check("a launch, and no wallet: nothing can be said", (await read.read("ann", own, null, "buy")) === null);
  for (const how of ["refuses", "lost", "short"] as const) {
    solanaNode.how = how;
    // (An answer that is cut short has no tokens in it: that is asked again, and is no answer the second time.)
    const said = await noPauses(() => read.read("ann", own, wallet, "buy")).catch((e: unknown) => String(e));
    check(`a node that ${how === "short" ? "sends only a part" : how === "lost" ? "cannot be reached" : "refuses"}: nothing is said of the wallet, and nothing is thrown`, said === null || (how === "short" && about(said as never)?.usd === 0), said);
    const bare = await noPauses(() => read.coin("solana", wallet)).catch((e: unknown) => String(e));
    check("... nor of its coin alone", bare === null || (how === "short" && (bare as { units: bigint }).units === 0n), bare);
  }
  solanaNode.how = "well";
  // Every reading says when it is from, by the chain's own clock. One from a node that is too far behind, or with no
  // time that can be read, is none.
  for (const behind of [0, 7, 59]) {
    solanaNode.behind = behind;
    const is = await noPauses(() => read.read("ann", own, wallet, "sell"));
    check(`a node that is ${behind} seconds behind: the reading is of that moment`, is?.at === solanaNode.said * 1000, [is?.at, solanaNode.said]);
  }
  solanaNode.behind = 90;
  check("... and one that is a minute and a half behind says nothing of the wallet", (await noPauses(() => read.read("ann", own, wallet, "sell"))) === null && (await noPauses(() => read.coin("solana", wallet))) === null);
  solanaNode.behind = 0;
  solanaNode.clockOwner = made(37);
  check("... nor does one whose time is not the chain's own", (await noPauses(() => read.read("ann", own, wallet, "sell"))) === null);
  solanaNode.clockOwner = "Sysvar1111111111111111111111111111111111111";
  // Its dollars are the prices' own: one source that does not answer is made up for by the other.
  read = reader();
  oracle.solana = null;
  got = about(await read.read("ann", own, wallet, "buy"));
  check("the app's oracle turns us away: what a SOL is worth is what its dollar pool says", eq(got, { usd: 300.75, keep: 2.005, tokens: null }), got);
  read = reader();
  feed.how = "refuses";
  check("... and so does that: nothing can be said of what the wallet's SOL is worth", (await noPauses(() => read.read("ann", own, wallet, "buy"))) === null && (await noPauses(() => read.coin("solana", wallet))) === null);
  feed.how = "well";
  oracle.solana = 200;

  // On Robinhood, with its own coin and its tokens' own size.
  read = reader();
  const evmWallet = evm(0xabcde);
  robinhoodNode.coins.set(evmWallet, ETH / 4n);
  robinhoodNode.tokens.set(`${TOKEN} ${evmWallet}`, 1_250n * ETH);
  const its = robinhoodAsset(TOKEN);
  got = about(await read.read("ann", its, evmWallet, "buy"), 18);
  check("a launch on Robinhood, to buy: the wallet's own ETH, and what the ticket leaves for the fee", eq(got, { usd: 1_000, keep: 4, tokens: null }), got);
  robinhoodNode.coins.set(evm(0xabcdf), ETH / 3n + 1n);
  check("... to the last wei, and its coin alone the same", eq((await read.read("ann", its, evm(0xabcdf), "buy"))?.coin, { units: ETH / 3n + 1n, usd: 4_000, keep: ETH / 1_000n }) && eq(await read.coin("robinhood", evm(0xabcdf)), { at: robinhoodNode.said * 1000, units: ETH / 3n + 1n, usd: 4_000, keep: ETH / 1_000n }), await read.coin("robinhood", evm(0xabcdf)));
  got = about(await read.read("ann", its, evmWallet, "sell"), 18);
  check("... to sell: its tokens too", eq(got, { usd: 1_000, keep: 0.4, tokens: 1_250 }), got);
  for (const behind of [0, 7, 59]) {
    robinhoodNode.behind = behind;
    robinhoodNode.asked = [];
    const is = await read.read("ann", its, evmWallet, "sell");
    check(`... with the time of its block, ${behind} seconds ago, and all of it in one request`, is?.at === robinhoodNode.said * 1000 && eq(robinhoodNode.asked.map((a) => [a.method, a.calls]), [["eth_call", 3]]), [is?.at, robinhoodNode.said, robinhoodNode.asked]);
  }
  robinhoodNode.behind = 90;
  check("... and one from a node that is a minute and a half behind is none", (await read.read("ann", its, evmWallet, "sell")) === null);
  robinhoodNode.behind = 0;
  oracle.ethereum = null;
  read = reader();
  got = about(await read.read("ann", its, evmWallet, "buy"), 18);
  check("... and by ETH's own dollar pool where the oracle does not answer", eq(got, { usd: 1_002.5, keep: 4.01, tokens: null }), got);
  oracle.ethereum = 4_000;
  read = reader();
  robinhoodNode.how = "lost";
  check("... and a node that cannot be reached: nothing can be said", (await noPauses(() => read.read("ann", its, evmWallet, "buy"))) === null);
  robinhoodNode.how = "well";

  // What is kept back for the fee is the operator's to say, at each call.
  const kept = async (asset: PricedAsset, w: string, side: "buy" | "sell" = "buy") => about(await read.read("ann", asset, w, side), asset.chain === "solana" ? 9 : 18)?.keep;
  // (A wallet on Solana may not be left with less than what the chain has it keep: 890,880
  // lamports, some eighteen cents here.)
  const least = 0.178176;
  for (const [what, set, solana, robinhood] of [
    ["said for both", { SPOT_ORDERS_FEE_SOL: "0.02", SPOT_ORDERS_FEE_ETH: "0.002" }, 4, 8],
    ["Sigma pays for both", { SPOT_ORDERS_FEE_SOL: "0", SPOT_ORDERS_FEE_ETH: " 0 " }, least, 0],
    ["no amount at all", { SPOT_ORDERS_FEE_SOL: "none", SPOT_ORDERS_FEE_ETH: "" }, 2, 4],
    ["more than any fee", { SPOT_ORDERS_FEE_SOL: "50", SPOT_ORDERS_FEE_ETH: "-1" }, 2, 4],
    ["the app has Robinhood's fees paid", { NEXT_PUBLIC_EVM_SPONSOR: "1" }, 2, 0],
    ["... and it is said otherwise for orders", { NEXT_PUBLIC_EVM_SPONSOR: "1", SPOT_ORDERS_FEE_ETH: "0.001" }, 2, 4],
  ] as const) {
    Object.assign(process.env, set);
    const is = [await kept(own, wallet), await kept(its, evmWallet)];
    check(`kept back for the network fee: ${what}`, is[0] === solana && is[1] === robinhood, is);
    // What the trade of one order costs is no share of that: nothing, or all of it.
    const each = [read.each("solana"), read.each("robinhood")];
    check("... and what the trade of each order that waits costs beside it", each[0] === (solana === least ? 0n : 5_000_000n) && each[1] === (robinhood === 0 ? 0n : ETH / 10_000n), each);
    const alike = [(await read.coin("solana", wallet))?.keep === (await read.read("ann", own, wallet, "buy"))?.coin?.keep, (await read.coin("robinhood", evmWallet))?.keep === (await read.read("ann", its, evmWallet, "buy"))?.coin?.keep];
    check("... and as much of it stays where coin goes back into dollars", alike.every(Boolean), alike);
    const sells = [await kept(own, wallet, "sell"), await kept(its, evmWallet, "sell")];
    check("... and a sell needs a tenth of that", sells[0] === micro((solana === least ? 0 : solana) / 10) && sells[1] === micro(robinhood / 10), sells);
    for (const name of Object.keys(set)) delete process.env[name];
  }

  // Orders that fill by themselves are paid for by their owner's wallet, whoever pays for a slide.
  const [BY_ITSELF, PAID] = [{ SPOT_ORDERS_ENABLED: "1", SPOT_ORDERS_WATCH_ENABLED: "1", SPOT_ORDERS_AUTOFILL_ENABLED: "1" }, { SPOT_ORDERS_FEE_SOL: "0", SPOT_ORDERS_FEE_ETH: "0" }];
  for (const [what, set, solana, robinhood] of [
    ["Sigma pays for slides, and orders fill by themselves: as much as ever", { ...PAID, ...BY_ITSELF }, 2, 4],
    ["... the app has them paid", { NEXT_PUBLIC_EVM_SPONSOR: "1", ...BY_ITSELF }, 2, 4],
    ["... and so much is kept where nothing else is said", BY_ITSELF, 2, 4],
    ["... and more, where that is said", { SPOT_ORDERS_FEE_SOL: "0.02", SPOT_ORDERS_FEE_ETH: "0.002", ...BY_ITSELF }, 4, 8],
    ["... which only a server that is switched on does", { ...PAID, ...BY_ITSELF, SPOT_ORDERS_WATCH_ENABLED: "0" }, least, 0],
  ] as const) {
    Object.assign(process.env, set);
    const [is, sells] = [[await kept(own, wallet), await kept(its, evmWallet)], [await kept(own, wallet, "sell"), await kept(its, evmWallet, "sell")]];
    check(what, eq(is, [solana, robinhood]) && eq(sells, [solana === least ? 0 : micro(solana / 10), micro(robinhood / 10)]) && read.each("solana") === (solana === least ? 0n : 5_000_000n) && read.each("robinhood") === (robinhood === 0 ? 0n : ETH / 10_000n), [is, sells, read.each("solana"), read.each("robinhood")]);
    for (const name of Object.keys(set)) delete process.env[name];
  }
  // A setting of next to nothing: a buy's own trade is still to be paid for beside it, and a sell's fee is what is said.
  Object.assign(process.env, { SPOT_ORDERS_FEE_SOL: "0.002", SPOT_ORDERS_FEE_ETH: "0.00001" });
  const little = [await kept(own, wallet), await kept(its, evmWallet), await kept(own, wallet, "sell"), await kept(its, evmWallet, "sell")];
  check("next to nothing is said: no less stays beside a buy than its trade costs", eq(little, [1, 0.4, 0.04, 0.004]), little);
  for (const name of ["SPOT_ORDERS_FEE_SOL", "SPOT_ORDERS_FEE_ETH"]) delete process.env[name];

  // A stock is paid from the account's balance.
  balances.push(balanceOf("ann", 250), balanceOf("ann", 9_999, "USER_PENDING"), balanceOf("bob", 7_777));
  const nodesAsked = solanaNode.asked.length + robinhoodNode.requests;
  const refused: string[] = [];
  for (const chain of ["solana", "base", "robinhood"]) {
    const stock = stockAsset(chain, chain === "solana" ? made(36) : evm(0x5706));
    for (const usd of [250, 3, 47.5, 48.45, 1_234.56, 0.02]) {
      balances[0].balanceMicroUsd = BigInt(Math.round(usd * 1e6));
      const purse = await read.read("ann", stock, null, "buy");
      if (!purse?.balance || Math.abs(purse.balance.usd - usd) > 1e-9 || purse.coin !== null || purse.tokens !== null) refused.push(`${chain} ${usd}: ${show(purse)}`);
    }
  }
  check("a stock: the account's balance to spend, its own and no other's", refused.length === 0, refused);
  check("... and no node is asked", solanaNode.asked.length + robinhoodNode.requests === nodesAsked);
  const poor = await read.read("nobody", stockAsset("solana", made(36)), null, "buy");
  check("an account with no balance has none", poor?.balance?.usd === 0, poor);
  check("... as of now", poor !== null && Math.abs(Date.now() - poor.at) < 5 * SEC, poor?.at);
  base.down = "ledgerAccount";
  check("a database that does not answer is not an empty balance", (await read.read("ann", stockAsset("solana", made(36)), null, "buy")) === null);
  base.down = false;

  // Where it is too little, what earlier trades have left is looked for first.
  const has = (usd: number) => void (balances[0].balanceMicroUsd = BigInt(Math.round(usd * 1e6)));
  has(40);
  check("nobody looks for what earlier trades have left while a balance is only read", leftOver.asked.length === 0, leftOver.asked);
  leftOver.does = () => has(60);
  check("what a purchase had reserved and never spent is in the balance once the rail has looked", eq(await read.freed("ann"), { usd: 60 }));
  check("... which it does for that account, and to the end", eq(leftOver.asked, [["ann", undefined]]), leftOver.asked);
  leftOver.does = () => Promise.reject(new Error(SECRET));
  check("a rail that fails leaves the balance as it is", eq(await read.freed("ann"), { usd: 60 }));
  const realTimer = globalThis.setTimeout;
  globalThis.setTimeout = ((f: () => void, ms?: number, ...rest: unknown[]) => realTimer(f, ms === 4_000 ? 5 : ms, ...rest)) as typeof setTimeout;
  leftOver.does = () => new Promise(() => {});
  const inTime = await Promise.race([read.freed("ann"), new Promise((resolve) => realTimer(() => resolve("still waiting"), 1_500))]);
  globalThis.setTimeout = realTimer;
  check("... and so does one that never answers", eq(inTime, { usd: 60 }), inTime);
  leftOver.does = null;
  base.down = "ledgerAccount";
  check("a database that does not answer says nothing of it", (await read.freed("ann")) === null);
  base.down = false;
}

// ═════════════════════════════ F. the watcher's lease, and what is said of it ═════════════════════════════

async function leaseAndReadiness(): Promise<void> {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const lease = require("./lease") as typeof import("./lease");
  const loadReady = () => {
    anew("./ready");
    return require("./ready") as typeof import("./ready");
  };
  const loadAlive = () => {
    anew("./alive");
    return require("./alive") as typeof import("./alive");
  };
  const { lookedName } = require("./sweepLoop") as typeof import("./sweepLoop");
  const { networkScope } = require("./assets") as typeof import("./assets");
  /* eslint-enable @typescript-eslint/no-require-imports */
  const threw = (p: Promise<unknown>) =>
    p.then(
      () => false,
      () => true
    );
  const held = () => leases.find((r) => r.name === "w")!;
  leases.length = 0;

  check("a lease nobody has is taken", (await lease.acquire("w", "a", MIN)) && held().holder === "a" && Math.abs((held().expiresAt as Date).getTime() - Date.now() - MIN) < SEC, leases);
  check("a held one is not", !(await lease.acquire("w", "b", MIN)) && held().holder === "a", leases);
  check("one under another name is another lease", await lease.acquire("v", "b", MIN));
  ahead += MIN + SEC;
  check("one whose time is up is", (await lease.acquire("w", "b", MIN)) && held().holder === "b", leases);
  ahead += 30 * SEC;
  check("only its holder renews it", !(await lease.renew("w", "a", MIN)) && (await lease.renew("w", "b", MIN)) && Math.abs((held().expiresAt as Date).getTime() - Date.now() - MIN) < SEC, leases);
  await lease.release("w", "a");
  check("only its holder gives it back", !(await lease.acquire("w", "c", MIN)));
  await lease.release("w", "b");
  check("given back, it is free at once", await lease.acquire("w", "c", MIN));
  base.down = true;
  check('a database that does not answer is not "somebody else has it": taking it throws', await threw(lease.acquire("w", "d", MIN)));
  base.down = false;
  base.refusesNewRows = true;
  check("... nor one that stops answering half-way", await threw(lease.acquire("x", "d", MIN)));
  base.refusesNewRows = false;
  ahead += 30 * SEC;
  base.drops = 2;
  check("a renewal that is lost on the way is made again, and the lease then lasts as long as it says", (await inNoTime(() => lease.renew("w", "c", MIN))) && base.drops === 0 && Math.abs((held().expiresAt as Date).getTime() - Date.now() - MIN) < SEC, leases);
  base.drops = 1;
  check("... and so is one that finds the lease to be another's", !(await inNoTime(() => lease.renew("w", "a", MIN))) && base.drops === 0 && held().holder === "c", leases);
  base.down = true;
  check("one that cannot be made at all is not a lease that was lost: the run goes on", await inNoTime(() => lease.renew("w", "c", MIN)));
  check("... and giving it back says nothing", !(await threw(lease.release("w", "c"))));
  check("... while asking when the last look was throws", (await threw(lease.lastLooked("l"))) && (await threw(lease.lookStoppedAt("l"))));
  base.down = false;

  check("no look was ever made: none, and nowhere to go on from", (await lease.lastLooked("l")) === null && (await lease.lookStoppedAt("l")) === null);
  await lease.markLooked("l", "ord1");
  check("one that was cut short says after which order, and when", (await lease.lookStoppedAt("l")) === "ord1" && Math.abs((await lease.lastLooked("l"))! - Date.now()) < SEC);
  ahead += MIN;
  await lease.markLooked("l", null);
  check("one that went through them all has nowhere to go on from, and its own time", (await lease.lookStoppedAt("l")) === null && Date.now() - (await lease.lastLooked("l"))! < SEC && leases.filter((r) => r.name === "l").length === 1, leases);

  // ── are the two files applied? ──
  for (const [tables, bell] of [
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ]) {
    Object.assign(applied, { tables, bell });
    const want = tables && bell;
    check(`the tables ${tables ? "are" : "are not"} there and the bell's word ${bell ? "is" : "is not"}: ${want ? "ready" : "not ready"}`, (await loadReady().ordersReady()) === want && (await loadReady().ordersReadyStrict()) === want);
  }
  const crowded = loadReady();
  base.queries = 0;
  let open = () => {};
  catalogWaits = new Promise((resolve) => (open = resolve));
  const together = Promise.all([crowded.ordersReady(), crowded.ordersReady(), crowded.ordersReady()]);
  open();
  catalogWaits = null;
  check("three who ask at once share one question, and its answer", eq(await together, [true, true, true]) && base.queries === 1, base.queries);
  applied.bell = false;
  const ready = loadReady();
  base.queries = 0;
  await ready.ordersReady();
  applied.bell = true;
  ahead += 20 * SEC;
  check("a no is believed for half a minute", (await ready.ordersReady()) === false && base.queries === 1);
  ahead += 11 * SEC;
  check("... and asked again after it", (await ready.ordersReady()) === true && base.queries === 2);
  base.down = true;
  check("a yes is for good, and costs nothing more", (await ready.ordersReady()) === true && base.queries === 2);
  const unsure = loadReady();
  check("a database that does not answer is a no to the owner's routes and an error to the watcher's", (await unsure.ordersReady()) === false && (await threw(unsure.ordersReadyStrict())));
  base.down = false;
  check("... and is not kept as a no", (await unsure.ordersReady()) === true);

  // ... and the two tables of orders that fill by themselves?
  for (const [permits, tries] of [
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ]) {
    Object.assign(applied, { permits, tries });
    const want = permits && tries;
    const asked = loadReady();
    const before = asked.fillsReady();
    const orders = (await asked.ordersReady()) && asked.fillsReady() === want;
    const watcher = loadReady();
    check(`the permissions' table ${permits ? "is" : "is not"} there and the trades' own ${tries ? "is" : "is not"}: orders are ready, and ${want ? "may" : "do not"} fill by themselves`, !before && orders && (await watcher.ordersReadyStrict()) && watcher.fillsReady() === want);
  }
  applied.tables = false;
  const none = loadReady();
  await none.ordersReady();
  check("with the orders' own tables missing none does, whatever else is there", !none.fillsReady());
  Object.assign(applied, { tables: true, permits: false });
  const later = loadReady();
  await later.ordersReady();
  base.queries = 0;
  ahead += 31 * SEC;
  check("switched off, nobody asks for them again", (await later.ordersReady()) && base.queries === 0);
  const switches = { SPOT_ORDERS_ENABLED: "1", SPOT_ORDERS_WATCH_ENABLED: "1", SPOT_ORDERS_AUTOFILL_ENABLED: "1" };
  Object.assign(process.env, switches);
  check("switched on, they are asked for", (await later.ordersReady()) && base.queries === 1 && !later.fillsReady());
  check("... every half minute, and orders are ready meanwhile", (await later.ordersReady()) && base.queries === 1);
  ahead += 31 * SEC;
  base.down = true;
  check("... a database that does not answer changes nothing", (await later.ordersReady()) && !later.fillsReady());
  base.down = false;
  applied.permits = true;
  check("... until they are there", (await later.ordersReady()) && later.fillsReady());
  base.queries = 0;
  ahead += 31 * SEC;
  check("... and that is for good", (await later.ordersReady()) && later.fillsReady() && base.queries === 0);
  for (const name of Object.keys(switches)) delete process.env[name];

  // ── is the watcher running? ──
  const on: OrderSystemView = SYSTEM;
  const service = (system: OrderSystemView) => ({ system: () => system });
  const row = lookedName(networkScope());
  const looked = (ago: number | null) => {
    const at = leases.findIndex((r) => r.name === row);
    if (at >= 0) leases.splice(at, 1);
    if (ago !== null) leases.push({ name: row, holder: "looked", expiresAt: new Date(Date.now() - ago) });
  };
  const watching = async (ago: number | null) => {
    looked(ago);
    return (await loadAlive().systemNow(service(on))).watching;
  };
  check("the watcher looked a minute ago: orders are watched", (await watching(MIN)) === true);
  check("it last looked four minutes ago, or never did: they are not", (await watching(4 * MIN)) === false && (await watching(null)) === false);
  const fills = async (ago: number | null) => {
    looked(ago);
    return (await loadAlive().systemNow(service({ ...on, fillsWhileAway: true }))).fillsWhileAway;
  };
  check("... and nothing fills by itself then: it is the watcher that would do it", (await fills(MIN)) === true && (await fills(4 * MIN)) === false && (await fills(null)) === false);
  base.queries = 0;
  const off: OrderSystemView = { ...SYSTEM, watching: false };
  check("switched off, they are not, and nobody is asked", eq(await loadAlive().systemNow(service(off)), off) && base.queries === 0);
  looked(MIN);
  const alive = loadAlive();
  base.down = true;
  check("nobody can say: they are not", (await alive.systemNow(service(on))).watching === false);
  base.down = false;
  check("... which is not kept", (await alive.systemNow(service(on))).watching === true);
  base.queries = 0;
  looked(5 * MIN);
  await alive.systemNow(service(on));
  check("a good answer is kept for a few seconds", base.queries === 0);
  ahead += 11 * SEC;
  check("... and no longer", (await alive.systemNow(service(on))).watching === false && base.queries === 1);
}

/** What keeps orders from filling by themselves, as the wiring says to the
 *  watcher's route (I), and what that asked of it. */
const fills = { not: null as string | null, asked: [] as string[] };

// ═════════════════════════════ G. the bell's orders, and the service as it is wired ═════════════════════════════

async function bellAndWiring(): Promise<void> {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { ordersForNotifications } = require("./notificationOrders") as typeof import("./notificationOrders");
  // Everything the service is given is its own but two: the store (its queries
  // have a check of their own, prismaStore.check.ts), and the live nudge.
  const kept = (require("../memoryStore") as typeof import("../memoryStore")).createMemoryOrderStore();
  stub("./prismaStore", { ...(require("./prismaStore") as object), createPrismaOrderStore: () => kept });
  const nudged: unknown[][] = [];
  stub("@/lib/notifications", { broadcastNotification: async (...to: unknown[]) => void nudged.push(to) });
  // (Read by the kit as it is made, and never called: every call of it would be a
  // request that no stand-in knows.)
  Object.assign(process.env, { NEXT_PUBLIC_PRIVY_APP_ID: "an-app-of-nobody", PRIVY_APP_SECRET: "a-secret-of-nobody" });
  anew("@/lib/privy/server", "./signer", "./ready", "./runtime");
  const { fillsNot, getOrderService, getPermitService } = require("./runtime") as typeof import("./runtime");
  const ready = require("./ready") as typeof import("./ready");
  /* eslint-enable @typescript-eslint/no-require-imports */
  const order = (over: Row = {}): Row => ({
    id: "ord1", userId: "ann", kind: "STOP_LOSS", status: "TRIGGERED", chain: "solana", address: MINT, label: "MEME",
    levelUsd: new Prisma.Decimal("0.000000012340000000"), tpPct: null, slPct: null, assetKind: "LAUNCH", sizeUsd: null, filledUsd: null, filledQuoteRaw: null, filledTokens: null, sharesPerToken: null, filledAt: null, ...over,
  });
  /** A line of an order's history: the last that rang, unless the order's own `events` say otherwise. */
  const event = (id: string, over: Row = {}, orderOver: Row = {}): Row => ({ id, notificationId: id, type: "triggered", notification: { recipientId: "ann" }, order: order({ events: [{ id, notificationId: id, createdAt: new Date(1) }], ...orderOver }), ...over });
  events.push(
    event("n1"),
    event("n2", { type: "expired" }, { status: "EXPIRED" }),
    event("n3", {}, { kind: "LIMIT_BUY", status: "FILLED", tpPct: new Prisma.Decimal(50) }),
    event("n4", {}, { userId: "bob" }),
    event("n5", { order: null })
  );
  const got = await ordersForNotifications(["n1", "n2", "n3", "n4", "n5", "n6", "n1"]);
  check("a bell row's order, as it is now, its level in full", eq(got.get("n1"), { id: "ord1", kind: "stop-loss", status: "triggered", chain: "solana", address: MINT, label: "MEME", levelUsd: "0.00000001234", ended: false, past: false, carried: false, spent: false, filledUsd: null, filledPriceUsd: null, filledAt: null }), got.get("n1"));
  check("whether the row is about its end, and whether a buy had exits of its own", got.get("n2")?.ended === true && got.get("n2")?.status === "expired" && got.get("n3")?.carried === true && got.get("n3")?.kind === "limit-buy", [got.get("n2"), got.get("n3")]);
  check("an order that is somebody else's is not told of, nor one that is not there", eq([...got.keys()], ["n1", "n2", "n3"]), [...got.keys()]);
  const kinds = { LIMIT_BUY: "limit-buy", LIMIT_SELL: "limit-sell", TAKE_PROFIT: "take-profit", STOP_LOSS: "stop-loss" };
  const states = { OPEN: "open", TRIGGERED: "triggered", FILLING: "filling", FILLED: "filled", FAILED: "failed", CANCELLED: "cancelled", EXPIRED: "expired" };
  const every = Object.entries(kinds).flatMap(([kind, k]) => Object.entries(states).map(([status, s]) => ({ id: `${kind} ${status}`, row: { kind, status }, want: `${k} ${s}` })));
  events.push(...every.map((e) => event(e.id, {}, e.row)));
  const named = await ordersForNotifications(every.map((e) => e.id));
  const misnamed = every.filter((e) => `${named.get(e.id)?.kind} ${named.get(e.id)?.status}` !== e.want).map((e) => [e.id, named.get(e.id)]);
  check(`each of the ${every.length} kinds and states is told as itself`, every.length === Object.keys(SpotOrderKind).length * Object.keys(SpotOrderStatus).length && misnamed.length === 0, misnamed);
  // (The line that a move writes is `machine.ts`'s own words, and the hand's, who it is
  // for before them.)
  events.push(
    event("gone", { type: "handed-back", detail: `handed: ${MONEY_SPENT}` }, { kind: "LIMIT_BUY" }),
    event("else", { type: "handed-back", detail: "handed: the launch asks its buyers for proof" }, { kind: "LIMIT_BUY" }),
    event("none", { type: "handed-back", detail: null }, { kind: "LIMIT_BUY" }),
    event("another", { type: "triggered", detail: MONEY_SPENT }, { kind: "LIMIT_BUY" })
  );
  const spent = await ordersForNotifications(["gone", "else", "none", "another"]);
  check("a buy whose money had left the wallet says so, and only as it was handed back for that", eq(["gone", "else", "none", "another"].map((e) => spent.get(e)?.spent), [true, false, false, false]), [...spent.values()].map((o) => o.spent));
  // What a fill came to is what its owner's list says of it (view.ts): of a stock by the share.
  const d = (n: number) => new Prisma.Decimal(n);
  const came = { kind: "LIMIT_BUY", status: "FILLED", sizeUsd: d(100), filledUsd: d(99), filledTokens: d(3) };
  events.push(
    event("came", {}, came),
    event("a stock", {}, { ...came, assetKind: "STOCK", filledQuoteRaw: d(100_000_000), sharesPerToken: d(10) }),
    event("no dollars", {}, { ...came, filledUsd: null }),
    event("a sale", {}, { ...came, kind: "TAKE_PROFIT", filledUsd: null }),
    event("not yet", {}, { ...came, status: "OPEN" })
  );
  const fillsOf = [...(await ordersForNotifications(["came", "a stock", "no dollars", "a sale", "not yet"])).values()].map((o) => [o.filledUsd, o.filledPriceUsd]);
  check("the dollars of one that has filled, and the price it filled at, where they are known", eq(fillsOf, [[99, 33], [100, 3.3], [100, 100 / 3], [null, null], [null, null]]), fillsOf);
  // Ready three times, and filled once: only the newest of its rows speaks of how it stands.
  const FILLED_AT = Date.UTC(2026, 11, 30, 9);
  const said = (id: string, at: number, rang = true) => ({ id, notificationId: rang ? `row ${id}` : null, createdAt: new Date(at) });
  const often = { kind: "LIMIT_BUY", status: "FILLED", filledAt: new Date(FILLED_AT), events: [said("b", 2_000), said("c", 3_000), said("a", 1_000), said("d", 3_000), said("e", 4_000, false)] };
  const mixedUp = JSON.stringify(often.events);
  events.push(...["a", "b", "c", "d"].map((id) => event(id, { notificationId: `row ${id}` }, often)));
  const newest = await ordersForNotifications(["row a", "row b", "row c", "row d"]);
  check("of an order's rows, all but the newest are of what has been; its fill has its own time", eq(["a", "b", "c", "d"].map((id) => newest.get(`row ${id}`)?.past), [true, true, true, false]) && [...newest.values()].every((o) => o.filledAt === FILLED_AT), [...newest.values()].map((o) => [o.past, o.filledAt]));
  check("(the history is as it was)", JSON.stringify(often.events) === mixedUp);
  events.push(event("tp", {}, { kind: "LIMIT_BUY", tpPct: new Prisma.Decimal(50) }), event("sl", {}, { kind: "LIMIT_BUY", slPct: new Prisma.Decimal(20) }), event("both", {}, { kind: "LIMIT_BUY", tpPct: new Prisma.Decimal(50), slPct: new Prisma.Decimal(20) }), event("neither", {}, { kind: "LIMIT_BUY" }));
  const carried = await ordersForNotifications(["tp", "sl", "both", "neither"]);
  check("a buy with a take profit, a stop or both has exits of its own, and one with neither has none", eq([...carried.values()].map((o) => o.carried), [true, true, true, false]), [...carried.values()].map((o) => o.carried));

  base.queries = 0;
  check("no rows, no question", (await ordersForNotifications([])).size === 0 && base.queries === 0);
  base.down = true;
  check("a table that is not there, or does not answer, leaves the bell as it was", (await ordersForNotifications(["n1"])).size === 0);
  base.down = false;

  const service = getOrderService();
  check("the service is built once", getOrderService() === service);
  check("nothing fills an order while its owner is away", service.system().fillsWhileAway === false);
  check("off unless it is switched on", eq(service.system(), { ...SYSTEM, placing: false, watching: false }), service.system());
  Object.assign(process.env, { SPOT_ORDERS_ENABLED: "1", SPOT_ORDERS_WATCH_ENABLED: "1" });
  check("... and the switches are read each time, not when it is built", eq(service.system(), SYSTEM), service.system());

  // Orders fill by themselves where all three say so, and nowhere else.
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const ALL = { SPOT_ORDERS_AUTOFILL_ENABLED: "1", SPOT_ORDERS_SIGNER_ID: "a-key-of-nobody", SPOT_ORDERS_SIGNER_KEY: privateKey.export({ type: "pkcs8", format: "der" }).toString("base64") };
  const away = () => service.system().fillsWhileAway;
  Object.assign(applied, { permits: false, tries: false });
  check("without their tables there is no permission to ask for", (await ready.ordersReady()) && getPermitService() === null);
  Object.assign(process.env, ALL);
  check("the switch and the key alone: they do not, and the log says what is missing", !away() && /SpotOrderPermit and SpotOrderTry/.test(fillsNot() ?? ""), fillsNot());
  Object.assign(applied, { permits: true, tries: true });
  ahead += 31 * SEC;
  await ready.ordersReady();
  check("... with the tables: they do, and there is nothing to say", away() && getPermitService() !== null && fillsNot() === null, fillsNot());
  for (const [name, wrong, says] of [
    ["SPOT_ORDERS_AUTOFILL_ENABLED", "true", /SPOT_ORDERS_AUTOFILL_ENABLED counts where it is exactly "1"/],
    ["SPOT_ORDERS_WATCH_ENABLED", "0", /with SPOT_ORDERS_ENABLED and SPOT_ORDERS_WATCH_ENABLED/],
    ["SPOT_ORDERS_SIGNER_ID", " ", /^SPOT_ORDERS_SIGNER_ID is not set$/],
    ["SPOT_ORDERS_SIGNER_KEY", "", /^SPOT_ORDERS_SIGNER_KEY is not set, is not a key/],
    ["SPOT_ORDERS_SIGNER_KEY", "no key at all", /^SPOT_ORDERS_SIGNER_KEY is not set, is not a key/],
    ["VERCEL_ENV", "preview", /on the live deployment/],
    ["VERCEL_ENV", "development", /on the live deployment/],
  ] as const) {
    const was = process.env[name];
    process.env[name] = wrong;
    const { out, log } = await quietly(async () => [away(), away()]);
    check(`... not with ${name} "${wrong}", and what is said of it says nothing of the key`, eq(out, [false, false]) && !log.includes(wrong === "" ? "\n" : wrong) && log.split("\n").length === 1, log);
    check(`... and the watcher's log says so (${name} "${wrong}")`, says.test(fillsNot() ?? "") && !(fillsNot() ?? "").includes(ALL.SPOT_ORDERS_SIGNER_KEY), fillsNot());
    if (was === undefined) delete process.env[name];
    else process.env[name] = was;
  }
  process.env.VERCEL_ENV = "production";
  check("on the live deployment they do", away());
  delete process.env.VERCEL_ENV;
  process.env.SPOT_ORDERS_SIGNER_ID = ` "${ALL.SPOT_ORDERS_SIGNER_ID}" `;
  check("(and with a name that was pasted in quotes)", away());
  process.env.SPOT_ORDERS_SIGNER_ID = ALL.SPOT_ORDERS_SIGNER_ID;
  check("(all as it was)", away());
  for (const name of Object.keys(ALL)) delete process.env[name];
  check("switched off again, they do not, and nobody asked for it", !away() && fillsNot() === null);

  // A limit buy and a stop, two minutes apart; the price comes down to both; a slide on each.
  launches.length = 0;
  launches.push({ mint: MINT, chain: "solana", evmChainId: null, ticker: "MEME", status: "LIVE", quoteAssetKey: null, whitelistBondingCurve: false });
  launchOnSolana(new PublicKey(MINT), { virtualSol: 30_000_000_000n });
  feed.pairs = [...COIN_POOLS];
  const asset = { chain: "solana", address: MINT };
  Object.assign(solanaNode, { how: "well", late: 0 });
  Object.assign(oracle, { solana: 200 });
  putInWallet(made(60), 1, MINT, { token: 5_000_000_000n });
  const buying = { asset, kind: "limit-buy", levelUsd: curveUsd(29_000_000_000n), sizeUsd: 25, wallet: made(60) };
  const saysOf = (r: Awaited<ReturnType<typeof service.place>>) => (r.ok ? "placed" : r.refusal.code);
  const refused = [
    await service.place("ann", { ...buying, sizeUsd: 210, idempotencyKey: "wired-too-much-0001" }),
    await service.place("ann", { ...buying, wallet: made(61), idempotencyKey: "wired-not-hers-0001" }),
    await service.place("ann", { ...buying, wallet: undefined, idempotencyKey: "wired-no-wallet-001" }),
  ];
  check("the wired service refuses a buy the wallet cannot pay for with its fee, one for a wallet that is not on the account, and one for none", refused.map(saysOf).join() === "NOT_ENOUGH_FUNDS,WALLET_NOT_LINKED,NO_WALLET" && kept.all().length === 0, refused);
  const placed = [await service.place("ann", { ...buying, idempotencyKey: "wired-buy-number-1" })];
  const t0 = Date.now();
  ahead += 2 * MIN;
  const more = [
    await service.place("ann", { ...buying, sizeUsd: 10, idempotencyKey: "wired-buy-number-2" }),
    await service.place("ann", { asset, kind: "limit-sell", levelUsd: curveUsd(60_000_000_000n), sizePct: 50, wallet: made(60), idempotencyKey: "wired-sell-number-1" }),
  ];
  check("... and a second limit order on the same token, a buy or a sell: one stands to a chart", more.map(saysOf).join() === "TOO_MANY_ON_ASSET,TOO_MANY_ON_ASSET", more);
  placed.push(await service.place("ann", { asset, kind: "stop-loss", levelUsd: curveUsd(28_000_000_000n), sizePct: 100, wallet: made(60), idempotencyKey: "wired-stop-number-1" }));
  const orders = kept.all();
  check("the wired service keeps what is placed, on this deployment's own network", placed.every((p) => p.ok) && orders.length === 2 && orders.every((o) => o.userId === "ann" && o.cluster === "devnet" && o.label === "MEME" && o.wallet === made(60)), [placed, orders]);
  check("... each at the time it was placed", orders.length === 2 && Math.abs(orders[0].createdAt - t0) < 10 * SEC && orders[1].createdAt - orders[0].createdAt >= 2 * MIN && Math.abs(Date.now() - orders[1].createdAt) < 10 * SEC, orders.map((o) => o.createdAt - t0));
  const lists = [await service.list("ann"), await service.list("bob")].map((l) => (l.ok ? l.value.map((o) => o.id) : l));
  check("... lists them to their owner and to nobody else", eq(lists[0], [...orders.map((o) => o.id)].reverse()) && eq(lists[1], []), lists);
  launchOnSolana(new PublicKey(MINT), { virtualSol: 20_000_000_000n });
  for (let i = 0; i < 3; i += 1) {
    ahead += 20 * SEC;
    await service.check("ann", asset);
  }
  check("... finds the price at their levels, rings the bell for each and nudges its owner's page", kept.all().every((o) => o.status === "triggered") && kept.notifications.length === 2 && eq(nudged, kept.notifications.map((n) => ["ann", n.id])), [kept.all().map((o) => o.status), nudged]);
  const strange = await service.beginFill("ann", orders[0].id, { wallet: made(61) });
  check("... refuses a slide from a wallet that is not on the account", !strange.ok && strange.refusal.code === "WALLET_NOT_LINKED", strange);
  const slides = [await service.beginFill("ann", orders[0].id, { wallet: made(60) }), await service.beginFill("ann", orders[1].id, { wallet: made(60) })];
  const claims = slides.map((s) => (s.ok ? s.value.claimId : "refused"));
  check("... and gives each slide a name of its own that nobody can guess", claims.every((c) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(c)) && claims[0] !== claims[1], slides);

  // A stock, for all of the balance. Its pools' price is not enough: others are asked.
  const share = { chain: "solana", address: onSolana.mint };
  const costs = (usd: number, says: number) => {
    feed.pairs = [...COIN_POOLS, { chain: "solana", token: onSolana.mint, quote: USDC, priceUsd: String(usd), liquidity: 2e6 }];
    others.say = [["Hyperliquid", "venue"] as const, ["Company", "company"] as const].map(([name, kind]) => ({ name, kind, perShareUsd: says, ageMs: 0 }));
  };
  const looks = async (times: number) => {
    for (let i = 0; i < times; i += 1) {
      ahead += MIN + SEC;
      await service.check("ann", share);
    }
    return kept.all().find((o) => o.assetKind === "stock")?.status;
  };
  balances[0].balanceMicroUsd = 25_000_000n;
  costs(150, 150);
  const all = await service.place("ann", { asset: share, kind: "limit-buy", levelUsd: 140, sizeUsd: 25, idempotencyKey: "wired-stock-buy-0001" });
  check("the wired service takes a limit buy of a stock for all of the balance: Sigma's fee is in its dollars", all.ok, all);
  leftOver.asked = [];
  const forMore = await service.place("ann", { asset: share, kind: "limit-buy", levelUsd: 140, sizeUsd: 40, idempotencyKey: "wired-stock-buy-0002", replaces: all.ok ? all.value.order.id : null });
  check("... and has the rail look for what is left over before it says that there is too little", !forMore.ok && forMore.refusal.code === "NOT_ENOUGH_FUNDS" && eq(leftOver.asked, [["ann", undefined]]), [forMore, leftOver.asked]);
  others.asked = [];
  costs(139, 150);
  const alone = await looks(5);
  check("... which is not ready by a price that only the stock's own pools have", alone === "open" && others.asked.length > 1 && eq(others.asked[0], { chain: "solana", address: onSolana.mint, side: "buy", routePerShareUsd: 139 }), [alone, others.asked]);
  costs(139, 139.5);
  check("... and is ready once others have it too", (await looks(2)) === "triggered", kept.all().map((o) => [o.assetKind, o.status]));
}

// ═════════════════════════════ H. the owner's routes ═════════════════════════════

type Handler = (req: Request, ctx: { params: Promise<{ id: string }> }) => Response | Promise<Response>;

/** What the routes lean on, by hand: who is signed in, how often, the cron's
 *  word, and a service that writes down what it is asked. */
const edge = { user: "ann" as string | null | "broken", over: false, counted: [] as string[], cron: true };
const asked: unknown[][] = [];
let says: unknown;
let serviceBreaks = false;
const service = new Proxy({} as Record<string, unknown>, {
  get: (_t, name) =>
    name === "system"
      ? () => SYSTEM
      : async (...args: unknown[]) => {
          asked.push([String(name), ...args]);
          if (serviceBreaks) throw new Error(`the store failed at ${SECRET}`);
          return typeof says === "function" ? (says as (name: string, args: unknown[]) => unknown)(String(name), args) : says;
        },
});
/** ... and the permission's, in the same list. Null: its tables are not there. */
let permitSays: unknown;
const permits = new Proxy({} as Record<string, unknown>, {
  get: (_t, name) => async (...args: unknown[]) => {
    asked.push([`permission: ${String(name)}`, ...args]);
    if (serviceBreaks) throw new Error(`the store failed at ${SECRET}`);
    return permitSays;
  },
});
let permitsThere = true;
/** What was written to the log meanwhile. */
async function quietly<T>(work: () => Promise<T>): Promise<{ out: T; log: string }> {
  const real = { log: console.log, warn: console.warn, error: console.error };
  const lines: string[] = [];
  const keep = (...a: unknown[]) => void lines.push(a.map(String).join(" "));
  Object.assign(console, { log: keep, warn: keep, error: keep });
  try {
    return { out: await work(), log: lines.join("\n") };
  } finally {
    Object.assign(console, real);
  }
}

function loadRoutes() {
  /* eslint-disable @typescript-eslint/no-require-imports */
  stub("@/lib/auth", {
    requireUser: async () => {
      if (edge.user === "broken") throw new Error(`Can't reach the database at ${SECRET}`);
      if (edge.user === null) throw new Error("UNAUTHORIZED");
      return { id: edge.user };
    },
  });
  const limiter = require("@/lib/rateLimit") as typeof import("@/lib/rateLimit");
  stub("@/lib/rateLimit", {
    ...limiter,
    rateLimit: async (key: string) => {
      edge.counted.push(key);
      return edge.over ? { ok: false, retryAfterMs: 4_000 } : { ok: true };
    },
  });
  stub("@/lib/cronAuth", { isCronAuthorized: async () => edge.cron });
  stub("@/lib/orders/server/runtime", {
    getOrderService: () => service,
    getPermitService: () => (permitsThere ? permits : null),
    fillsKnown: async () => void fills.asked.push("known"),
    fillsNot: () => (fills.asked.push("not"), fills.not),
  });
  const load = (path: string) => require(`@/app/api/orders${path}/route`) as Record<string, Handler>;
  /* eslint-enable @typescript-eslint/no-require-imports */
  return { list: load(""), one: load("/[id]"), fill: load("/[id]/fill"), report: load("/[id]/fill/report"), look: load("/check"), permission: load("/permission"), back: load("/back"), sweep: load("/cron/sweep") };
}

const ID = "cm00000000000000000000001";
const NOT_FOUND = { ok: false, refusal: { code: "NOT_FOUND", status: 404, message: "No such order." } };

async function routes(): Promise<void> {
  const r = loadRoutes();
  const { REFUSAL_CODES, refusal } = await import("../copy");
  const system = SYSTEM;
  Object.assign(applied, { tables: true, bell: true });
  // The watcher has just looked, so that `system` says what the service does.
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { lookedName } = require("./sweepLoop") as typeof import("./sweepLoop");
  const { networkScope } = require("./assets") as typeof import("./assets");
  /* eslint-enable @typescript-eslint/no-require-imports */
  leases.length = 0;
  leases.push({ name: lookedName(networkScope()), holder: "looked", expiresAt: new Date(Date.now()) });
  ahead += 11 * SEC;

  const call = async (handler: Handler, method: string, path: string, o: { body?: unknown; raw?: string; site?: string; id?: string } = {}) => {
    asked.length = 0;
    edge.counted = [];
    const headers = new Headers({ "content-type": "application/json" });
    if (o.site !== undefined) headers.set("sec-fetch-site", o.site);
    const text = o.raw ?? (o.body === undefined ? undefined : JSON.stringify(o.body));
    const req = new Request(`https://sigma.invalid/api/orders${path}`, { method, headers, ...(text === undefined ? {} : { body: text }) });
    const { out, log } = await quietly(async () => handler(req, { params: Promise.resolve({ id: o.id ?? ID }) }));
    const said = await out.text();
    return { status: out.status, body: JSON.parse(said) as Record<string, unknown>, kept: out.headers.get("cache-control"), after: out.headers.get("retry-after"), said, log, asked: [...asked], counted: edge.counted };
  };
  const order = { id: ID };
  const left = { swap: { key: ID, chain: "solana", wallet: MINT, units: "510000000" }, open: [{ key: "cm0000000000000000000swap", ago: 12_000 }], later: true };
  const place = { asset: { chain: "solana", address: MINT }, kind: "limit-buy" };
  const every: [string, () => ReturnType<typeof call>, string][] = [
    ["the list", () => call(r.list.GET, "GET", ""), "list"],
    ["placing", () => call(r.list.POST, "POST", "", { body: place }), "place"],
    ["one order", () => call(r.one.GET, "GET", `/${ID}`), "list"],
    ["a cancel", () => call(r.one.DELETE, "DELETE", `/${ID}`), "cancel"],
    ["a slide", () => call(r.fill.POST, "POST", `/${ID}/fill`, { body: { claimId: "c" } }), "fill"],
    ["its report", () => call(r.report.POST, "POST", `/${ID}/fill/report`, { body: { claimId: "c" } }), "report"],
    ["a look", () => call(r.look.POST, "POST", "/check", { body: place.asset }), "check"],
    ["the permission", () => call(r.permission.POST, "POST", "/permission", { body: { do: "ask", rules: 1 } }), "permission"],
    ["what is left", () => call(r.back.POST, "POST", "/back", { body: { do: "back" } }), "back"],
    ["what waits for orders", () => call(r.back.POST, "POST", "/back", { body: { do: "aside", chain: "solana", wallet: MINT } }), "back"],
  ];
  permitSays = { state: "on", wallets: [], sign: [], remove: [], later: false };
  const all = async (what: string, want: (a: Awaited<ReturnType<typeof call>>, action: string) => boolean) => {
    const wrong: unknown[] = [];
    for (const [name, go, action] of every) {
      const a = await go();
      if (!want(a, action) || a.kept !== "private, no-store" || a.said.includes("api-key") || a.log.includes("api-key")) wrong.push([name, a.status, a.body, a.kept, a.asked, a.log]);
    }
    check(`every route: ${what}`, wrong.length === 0, wrong);
  };

  says = (name: string) => (name === "placeable" ? ["limit-buy"] : name === "aside" ? 20_000_000_000_000_000_001n : name === "back" ? left : { ok: true, value: name === "list" || name === "check" ? [order] : name === "place" ? { order, replayed: false, replacedId: null } : name === "beginFill" ? { claimId: "c", plan: { side: "buy" }, claimExpiresAt: "t", order, more: "not sent" } : order });
  await all("asks the service for the account that is signed in, once its limit has let it by", (a, action) => (a.status === 200 || a.status === 201) && a.asked[0][1] === "ann" && eq(a.counted, [`orders:${action}:ann`]));
  edge.user = null;
  await all("nobody signed in: 401, and nothing is asked", (a) => a.status === 401 && eq(a.body, { error: "UNAUTHORIZED" }) && a.asked.length === 0 && a.counted.length === 0);
  edge.user = "broken";
  await all("the database cannot say who it is: a failure, not a sign-out, with nothing of it in the answer", (a) => a.status === 500 && eq(a.body, { error: "INTERNAL" }) && a.asked.length === 0);
  edge.user = "ann";
  edge.over = true;
  await all("over the limit: 429 and when to come back", (a) => a.status === 429 && a.after === "4" && a.body.retryAfterMs === 4_000 && a.asked.length === 0);
  edge.over = false;
  serviceBreaks = true;
  await all("something nobody expected: a failure that says nothing", (a) => a.status === 500 && eq(a.body, { error: "INTERNAL" }) && a.log.startsWith("[orders/"));
  serviceBreaks = false;
  const answers = says;
  says = NOT_FOUND;
  await all("the service's refusal is passed on: its code, its words, its number", (a, action) => action === "permission" || action === "back" || (a.status === 404 && eq(a.body, { error: "NOT_FOUND", message: "No such order." })));
  says = answers;

  // Another site's page may read nothing it could not anyway, and may change
  // nothing: not even use up the account's own limits.
  for (const site of ["cross-site", "same-site"]) {
    const wrong: unknown[] = [];
    const from = { site };
    for (const [name, a] of [
      ["placing", await call(r.list.POST, "POST", "", { body: place, ...from })],
      ["a cancel", await call(r.one.DELETE, "DELETE", `/${ID}`, from)],
      ["putting a buy away", await call(r.one.DELETE, "DELETE", `/${ID}?held=1`, from)],
      ["a slide", await call(r.fill.POST, "POST", `/${ID}/fill`, { body: {}, ...from })],
      ["its report", await call(r.report.POST, "POST", `/${ID}/fill/report`, { body: {}, ...from })],
      ["a look", await call(r.look.POST, "POST", "/check", { body: place.asset, ...from })],
      ["the permission", await call(r.permission.POST, "POST", "/permission", { body: { do: "on", rules: 1 }, ...from })],
      ["what is left", await call(r.back.POST, "POST", "/back", { body: { do: "done", id: ID }, ...from })],
    ] as const) {
      if (a.status !== 403 || a.asked.length > 0 || a.counted.length > 0 || a.kept !== "private, no-store") wrong.push([name, a.status, a.asked, a.counted]);
    }
    check(`a request that another site's page made (${site}) changes nothing: 403`, wrong.length === 0, wrong);
  }
  check("the app's own page is let by", (await call(r.list.POST, "POST", "", { body: place, site: "same-origin" })).status === 201);
  const opened = [await call(r.list.GET, "GET", "", { site: "cross-site" }), await call(r.one.GET, "GET", `/${ID}`, { site: "cross-site" })];
  check("... and so is a read, wherever the link to it was (another site's page cannot see the answer)", opened.every((a) => a.status === 200 && a.asked.length === 1), opened);

  // An id that could not be one, and a body that is none.
  for (const id of ["short", "../../etc/passwd", "a b c d e f g h", "x".repeat(65)]) {
    const a = await call(r.one.DELETE, "DELETE", "/x", { id });
    check(`"${id.slice(0, 20)}" is no order's id: no such order, and nothing is asked`, a.status === 404 && a.body.error === "NOT_FOUND" && a.asked.length === 0, a);
  }
  for (const [what, raw] of [["no JSON", "{"], ["a list", "[]"], ["too long", JSON.stringify({ kind: "x".repeat(5_000) })]] as const) {
    const a = await call(r.list.POST, "POST", "", { raw });
    check(`a body that is ${what} is refused`, a.status === 400 && a.body.error === "INVALID_BODY" && a.asked.length === 0, a);
  }

  // Each route's own part.
  const listed = await call(r.list.GET, "GET", `?chain=solana&address=${MINT}&live=1`);
  check("the list of one asset's live orders, with what can be placed on it", eq(listed.asked, [["list", "ann", { asset: { chain: "solana", address: MINT }, liveOnly: true }], ["placeable", "ann", { chain: "solana", address: MINT }]]) && eq(listed.body, { orders: [order], system, placeable: ["limit-buy"] }), listed);
  const wide = await call(r.list.GET, "GET", "");
  check("... and of every order, without it", eq(wide.asked, [["list", "ann", { asset: undefined, liveOnly: false }]]) && eq(wide.body, { orders: [order], system }), wide);
  const half = await call(r.list.GET, "GET", "?chain=solana");
  check("half an asset is refused, not dropped", half.status === 400 && half.asked.length === 0, half);

  const placed = await call(r.list.POST, "POST", "", { body: { ...place, userId: "bob" } });
  check("a placement: what was sent, for the account that is signed in, and that the watcher runs", placed.status === 201 && eq(placed.asked, [["place", "ann", { ...place, userId: "bob" }, { watched: true }]]) && eq(placed.body, { order, replayed: false, replacedId: null, system }), placed);
  says = { ok: true, value: { order, replayed: false, replacedId: "the-one-before" } };
  const changed = await call(r.list.POST, "POST", "", { body: { ...place, replaces: "the-one-before" } });
  check("... one that takes another's place says so to the service, and is told whose it took", changed.status === 201 && eq(changed.asked[0][2], { ...place, replaces: "the-one-before" }) && changed.body.replacedId === "the-one-before", changed);
  says = { ok: true, value: { order, replayed: true, replacedId: null } };
  check("... one that was already placed is 200, not 201", (await call(r.list.POST, "POST", "", { body: place })).status === 200);
  leases[0].expiresAt = new Date(Date.now() - 10 * MIN);
  ahead += 11 * SEC;
  const alone = await call(r.list.POST, "POST", "", { body: place });
  check("... and with no watcher running the service is told", eq(alone.asked[0][3], { watched: false }) && (alone.body.system as OrderSystemView).watching === false, alone);
  says = answers;
  const unwatched = [await call(r.list.GET, "GET", ""), await call(r.look.POST, "POST", "/check", { body: place.asset })];
  check("... and so is whoever lists or looks", unwatched.every((a) => eq(a.body.system, { ...system, watching: false })), unwatched.map((a) => a.body));
  leases[0].expiresAt = new Date(Date.now());
  ahead += 11 * SEC;
  says = answers;

  const cancelled = await call(r.one.DELETE, "DELETE", `/${ID}`);
  check("a cancel is a cancel", eq(cancelled.asked, [["cancel", "ann", ID, null]]) && eq(cancelled.body, { order }), cancelled);
  const dated = await call(r.one.DELETE, "DELETE", `/${ID}?askedAt=1766577600123`);
  check("... with the time that its owner asked for it at, where the page says that", eq(dated.asked, [["cancel", "ann", ID, 1766577600123]]) && dated.status === 200, dated);
  for (const said of ["askedAt=", "askedAt=soon", "askedAt=-1", "askedAt=1.5", "askedAt=1&askedAt=2"]) {
    const a = await call(r.one.DELETE, "DELETE", `/${ID}?${said}`);
    check(`${said} says no time, and is a cancel all the same`, a.status === 200 && eq(a.asked, [["cancel", "ann", ID, null]]), a);
  }
  const away = await call(r.one.DELETE, "DELETE", `/${ID}?held=1`);
  check("held=1 puts a buy away, and is not a cancel", eq(away.asked, [["putAway", "ann", ID]]) && eq(away.body, { order }), away);
  for (const said of ["held=true", "held=0", "held", "held=1&held=1"]) {
    const a = await call(r.one.DELETE, "DELETE", `/${ID}?${said}`);
    check(`${said} is refused, and is neither`, a.status === 400 && a.body.error === "INVALID_BODY" && a.asked.length === 0, a);
  }
  const slid = await call(r.fill.POST, "POST", `/${ID}/fill`, { body: { claimId: "c", wallet: made(60) } });
  check("a slide: what was sent, and the plan with nothing beside it", eq(slid.asked, [["beginFill", "ann", ID, { claimId: "c", wallet: made(60) }]]) && eq(slid.body, { claimId: "c", plan: { side: "buy" }, claimExpiresAt: "t", order }), slid);
  const told = await call(r.report.POST, "POST", `/${ID}/fill/report`, { body: { claimId: "c", outcome: "sent", txId: "x" } });
  check("its report", eq(told.asked, [["reportFill", "ann", ID, { claimId: "c", outcome: "sent", txId: "x" }]]) && eq(told.body, { order }), told);
  const looked = await call(r.look.POST, "POST", "/check", { body: { ...place.asset, userId: "bob" } });
  check("a look at one asset", eq(looked.asked, [["check", "ann", { chain: "solana", address: MINT }]]) && eq(looked.body, { orders: [order], system }), looked);
  const nowhere = await call(r.look.POST, "POST", "/check", { body: { chain: "solana" } });
  check("... and at half of one: refused", nowhere.status === 400 && nowhere.body.error === "INVALID_ASSET" && nowhere.asked.length === 0, nowhere);

  // What orders that are over have left, and what came of the swaps that their page made.
  const swap = { key: "cm0000000000000000000swap", units: "510000000" };
  const back = (body: unknown) => call(r.back.POST, "POST", "/back", { body });
  const asksBack = await back({ do: "back", came: [{ ...swap, more: "?" }, { key: ID, units: "0" }], userId: "bob" });
  check("what is left: what came of the swaps as it was sent, and what is to be swapped next, in figures that a page can read", asksBack.status === 200 && eq(asksBack.asked, [["back", "ann", [{ key: swap.key, units: 510_000_000n }, { key: ID, units: 0n }], false]]) && eq(asksBack.body, left), asksBack);
  const looks = await back({ do: "look", came: [swap], userId: "bob" });
  check("... and a page that only looks says so", looks.status === 200 && eq(looks.asked, [["back", "ann", [{ key: swap.key, units: 510_000_000n }], true]]) && eq(looks.body, left), looks);
  const waits = await back({ do: "aside", chain: "solana", wallet: MINT, but: ID, userId: "bob" });
  check("... and how much of it waits, but for one of them: to the last unit", waits.status === 200 && eq(waits.asked, [["aside", "ann", "solana", MINT, ID]]) && eq(waits.body, { units: "20000000000000000001" }), waits);
  for (const odd of [{}, { do: "done", id: ID }, { do: "aside", chain: "solana" }, { do: "back", came: swap }, { do: "back", came: [swap, { ...swap, units: 5 }] }]) {
    const a = await back(odd);
    check(`... and nothing for ${JSON.stringify(odd)}`, a.status === 400 && a.body.error === "INVALID_BODY" && a.asked.length === 0, a);
  }

  // The permission: what was sent and nothing else, for the account that is signed in.
  const permission = (body: unknown) => call(r.permission.POST, "POST", "/permission", { body });
  const says1 = permitSays;
  for (const [sent, want] of [
    [{ do: "ask", rules: 1 }, ["permission: ask", "ann", 1, undefined]],
    [{ do: "ask", rules: 2, keys: true, userId: "bob" }, ["permission: ask", "ann", 2, true]],
    [{ do: "on", rules: 1, keys: true }, ["permission: on", "ann", 1, undefined]],
    [{ do: "on", rules: 1, askedAt: 1_766_700_000_000 }, ["permission: on", "ann", 1, 1_766_700_000_000]],
    [{ do: "off" }, ["permission: off", "ann", undefined]],
    [{ do: "off", askedAt: 1_766_700_000_001, rules: 7 }, ["permission: off", "ann", 1_766_700_000_001]],
  ] as const) {
    const a = await permission(sent);
    check(`the permission, ${JSON.stringify(sent)}: that, and its answer`, a.status === 200 && eq(a.asked, [want]) && eq(a.body, { permission: says1 }), a);
  }
  permitSays = "done";
  const signature = "MEUCIQ" + "a".repeat(88) + "==";
  const handedIn = await permission({ do: "give", askId: "4b1f0f3e-0000-4000-8000-00000000aaaa", signature });
  check("... a list that was signed", handedIn.status === 200 && eq(handedIn.asked, [["permission: give", "ann", "4b1f0f3e-0000-4000-8000-00000000aaaa", signature]]) && eq(handedIn.body, { given: "done" }), handedIn);
  for (const odd of [{}, { do: "allow" }, { do: "ask" }, { do: "on", rules: "1" }, { do: "give", askId: "x" }]) {
    const a = await permission(odd);
    check(`... and nothing for ${JSON.stringify(odd)}`, a.status === 400 && a.body.error === "INVALID_BODY" && a.asked.length === 0, a);
  }
  permitsThere = false;
  const nothing = [await permission({ do: "ask", rules: 1 }), await permission({ do: "off" }), await permission({ do: "give", askId: "4b1f0f3e-0000-4000-8000-00000000aaaa", signature })];
  check("... without its tables it does not come up", nothing.every((a) => a.status === 200 && a.asked.length === 0) && eq(nothing.map((a) => a.body), [{ permission: { state: "none", wallets: [], sign: [], remove: [], later: false } }, { permission: { state: "none", wallets: [], sign: [], remove: [], later: false } }, { given: "ask-again" }]), nothing);
  permitsThere = true;
  permitSays = says1;

  // Every refusal there is comes out of a route as itself.
  const wrong: unknown[] = [];
  for (const code of REFUSAL_CODES) {
    says = { ok: false, refusal: refusal(code) };
    const a = await call(r.one.GET, "GET", `/${ID}`);
    if (a.status !== refusal(code).status || a.body.error !== code || a.body.message !== refusal(code).message) wrong.push([code, a.status, a.body]);
  }
  check(`each of the ${REFUSAL_CODES.length} refusals has its own number, code and sentence`, REFUSAL_CODES.length > 20 && wrong.length === 0, wrong);
  says = answers;

  // Until both SQL files are applied.
  anew("./ready", "@/app/api/orders/_lib", "@/app/api/orders/route", "@/app/api/orders/[id]/route", "@/app/api/orders/[id]/fill/route", "@/app/api/orders/[id]/fill/report/route", "@/app/api/orders/check/route", "@/app/api/orders/permission/route", "@/app/api/orders/back/route");
  Object.assign(r, loadRoutes());
  applied.bell = false;
  await all("the tables are not all there: 503, and nothing is asked", (a) => a.status === 503 && a.body.error === "ORDERS_NOT_READY" && a.asked.length === 0);
  applied.bell = true;
}

// ═════════════════════════════ I. the watcher's minute ═════════════════════════════

async function sweepRoute(): Promise<void> {
  const r = loadRoutes();
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { lookedName, sweepLeaseName } = require("./sweepLoop") as typeof import("./sweepLoop");
  const { networkScope } = require("./assets") as typeof import("./assets");
  const { SWEEP_LEASE_TTL_MS } = require("../constants") as typeof import("../constants");
  /* eslint-enable @typescript-eslint/no-require-imports */
  const scope = networkScope();
  const lease = () => leases.find((x) => x.name === sweepLeaseName(scope));
  const mark = () => leases.find((x) => x.name === lookedName(scope));
  const free = () => (lease()?.expiresAt as Date | undefined)?.getTime() === 0;
  const look = (over: Row = {}) => ({ scanned: 4, assets: 1, priced: 1, blind: 0, unread: 0, triggered: 0, rearmed: 0, expired: 0, filled: 0, released: 0, failed: 0, deferred: 0, sent: 0, handedBack: 0, because: null, capped: 0, errors: 0, trouble: null, paused: false, next: null, ...over });
  const run = async (answer: unknown = look(), method: "GET" | "POST" = "GET") => {
    asked.length = 0;
    says = answer;
    const started = Date.now();
    const { out, log } = await quietly(() => inNoTime(async () => r.sweep[method](new Request("https://sigma.invalid/api/orders/cron/sweep", { method }), { params: Promise.resolve({ id: "" }) })));
    return { status: out.status, body: (await out.json()) as Record<string, unknown>, kept: out.headers.get("cache-control"), log, asked: [...asked], took: Date.now() - started };
  };
  leases.length = 0;

  edge.cron = false;
  base.queries = 0;
  const stranger = await run();
  check("the watcher's job, for somebody who is neither the clock nor an admin: 401, and nothing is asked", stranger.status === 401 && stranger.asked.length === 0 && base.queries === 0, stranger);
  edge.cron = true;

  // How long the lease is asked for, as it is taken.
  const terms: number[] = [];
  const { create } = prisma.watcherLease;
  prisma.watcherLease.create = async (q) => {
    if (q.data.name === sweepLeaseName(scope)) terms.push((q.data.expiresAt as Date).getTime() - Date.now());
    return create(q);
  };
  const minute = await run();
  prisma.watcherLease.create = create;
  check("the lease is taken for longer than a run can last, and for no longer than it says", terms.length === 1 && Math.abs(terms[0] - SWEEP_LEASE_TTL_MS) < SEC && SWEEP_LEASE_TTL_MS > 60 * SEC, terms);
  check("orders to watch: four looks or so in its minute", minute.status === 200 && Number(minute.body.passes) >= 3 && Number(minute.body.passes) <= 5 && minute.asked.length === minute.body.passes && minute.took < 60 * SEC, minute);
  check("... each told how long it has and where to go on from", minute.asked.every(([name, o]) => name === "sweep" && Number((o as { withinMs: number }).withinMs) > 0 && (o as { after: unknown }).after === null), minute.asked);
  check("... the lease is given back, the look is written down, and nothing is kept of the answer", free() && mark()?.holder === "looked" && Date.now() - (mark()!.expiresAt as Date).getTime() < MIN && minute.kept === "private, no-store", leases);
  check("... and a run that changed nothing says nothing", minute.log === "", minute.log);
  const busy = await run(look({ scanned: 0, triggered: 2, filled: 1, deferred: 3 }));
  check("one that did something says what, in counts", busy.log.startsWith("[orders/cron/sweep] passes=1 stopped=idle scanned=0 ") && ["triggered=2", "filled=1", "deferred=3", "errors=0"].every((w) => busy.log.includes(w)) && !busy.log.includes("\n"), busy.log);
  const traded = await run(look({ scanned: 0, sent: 2 }));
  check("... a trade of Sigma's own above all", traded.log.includes(" sent=2 "), traded.log);
  const back = await run(look({ scanned: 0, handedBack: 3, because: "zero_correct_authorization_signatures" }));
  check("... and those that did not fill by themselves after all, with why the first did not", back.log.includes(" handedBack=3 ") && back.log.endsWith(" first handed back: zero_correct_authorization_signatures"), back.log);
  fills.asked.length = 0;
  fills.not = "SPOT_ORDERS_SIGNER_ID is not set";
  const missing = await run(look({ scanned: 0 }));
  fills.not = null;
  check("where they were to and something for it is missing, that is said, once Privy have been asked", missing.log === "[orders/cron/sweep] no order fills by itself: SPOT_ORDERS_SIGNER_ID is not set" && eq(fills.asked, ["known", "not"]) && missing.body.passes === 1, [missing, fills.asked]);
  const idle = await run(look({ scanned: 0 }), "POST");
  check("none: one look, and it ends", idle.status === 200 && idle.body.passes === 1 && free(), idle);

  let n = 0;
  await run(() => look({ capped: 1, next: `ord${(n += 1)}` }));
  const on = await run(look({ scanned: 0 }));
  check("a look that was cut short is gone on with by the next minute's", eq((on.asked[0][1] as { after: unknown }).after, `ord${n}`), [n, on.asked]);

  Object.assign(lease()!, { holder: "another", expiresAt: new Date(Date.now() + 10 * MIN) });
  const second = await run();
  check("another run is looking: this one does not, and says so", second.status === 200 && eq(second.body, { ok: true, skipped: "ANOTHER_RUN" }) && second.asked.length === 0 && lease()!.holder === "another" && second.took < 60 * SEC, second);
  leases.length = 0;

  // A run that was slower than its lease lasts: another has taken over.
  let looks = 0;
  const replaced = await run(() => {
    looks += 1;
    if (looks === 2) lease()!.holder = "another";
    return look();
  });
  check("a run that finds another has taken its place stops there, says so, and leaves the lease alone", replaced.status === 200 && replaced.body.ok === true && replaced.body.skipped === "ANOTHER_RUN" && replaced.body.passes === 2 && replaced.asked.length === 2 && replaced.log.includes("stopped=lease-lost") && lease()!.holder === "another" && !free(), [replaced, leases]);
  leases.length = 0;

  const blind = await run(look({ priced: 0, blind: 4, unread: 4 }));
  check("not one price could be read all minute: that is no good answer, and no look", blind.status === 500 && blind.body.error === "SWEEP_BLIND" && mark() === undefined && free(), blind);
  const paused = await run(look({ paused: true }));
  check("switched off: one look, to settle what was slid on, and it is not called watching", paused.status === 200 && paused.body.paused === true && paused.asked.length === 1 && mark() === undefined && free(), paused);
  const broken = await run(() => {
    throw new Error(`the store failed at postgresql://user:password@db.invalid/x for order ${ID}`);
  });
  check("a look that throws: 500, the lease given back, and a line without the login or the order", broken.status === 500 && eq(broken.body, { error: "SWEEP_FAILED" }) && free() && broken.log.includes("the store failed") && !broken.log.includes("password@") && !broken.log.includes(ID), broken);

  applied.bell = false;
  const early = await run();
  check("the tables are not all there: nothing to do", early.status === 200 && eq(early.body, { ok: true, skipped: "NOT_READY" }) && early.asked.length === 0, early);
  applied.bell = true;
  base.down = true;
  const dark = await run();
  check("the database does not answer: 500, never a quiet nothing-to-do", dark.status === 500 && dark.body.error === "SWEEP_FAILED" && dark.asked.length === 0, dark);
  base.down = false;
}

async function main(): Promise<void> {
  // Everything the app's own files say meanwhile, whatever failed under them.
  const { log } = await quietly(async () => {
    await whichNode();
    await solanaPrices();
    await robinhoodPrices();
    await dollarRates();
    await stockPrices();
    await othersOnAStock();
    await sharesSaid();
    await threeAsOne();
    await assetsAndWallets();
    await whatIsThere();
    await leaseAndReadiness();
    await bellAndWiring();
    await routes();
    await sweepRoute();
  });
  check("nothing was asked of anybody but the stand-ins", strangers.length === 0, strangers);
  check("nothing was said that names a node's key", !log.includes("api-key") && !log.includes(".invalid"), log);
  if (process.argv.includes("--log")) print(log);
  finished = true;
  print(`edges: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}
main().catch((e) => {
  finished = true;
  print("FAIL  the check itself stopped:", e);
  process.exit(1);
});
