/**
 * Robinhood pool + curve event readers (phase 2 of in-app Robinhood trading).
 *
 * Pure helpers over a viem PublicClient: no prisma, no env, no "server-only",
 * so the trades route, indexMarkets and the read-only probe scripts all run the
 * SAME code. Nothing here writes anywhere.
 *
 * ── EVENT ABIs: ONE COPY, IN tradeAbi.ts ──
 *   PoolCreated  contracts/evm/SigmaPoolFactory.sol:39   POOL_FACTORY_EVENTS_ABI
 *   Swap         contracts/evm/SigmaPool.sol:374         POOL_EVENTS_ABI
 *   Trade        contracts/evm/SigmaBondingCurve.sol:615 CURVE_EVENTS_ABI
 * A topic hash is the keccak of the exact signature; one changed type or one
 * dropped `indexed` and every filter below matches nothing — silently, as an
 * empty tape. So this file declares NO event literal of its own: it takes the
 * three from tradeAbi.ts, which scripts/evm/verify-trade-abi §6 pins against
 * the compiled contracts (signature + indexed flags). The trade core decodes
 * receipts with the same objects, so the two cannot drift apart.
 *
 * ── THE RPC RANGE CAP, MEASURED 2026-11-13 ──
 * Both https://rpc.testnet.chain.robinhood.com/rpc (46630, head ~153.0M) and
 * https://rpc.mainnet.chain.robinhood.com (4663) answer an address-filtered
 * eth_getLogs over 10,000,000 blocks and refuse 10,000,001+ with -32602
 * "only 10000000 are allowed for this request". A SECOND cap applies to the
 * result: "logs matched by query exceeds limit of 10000" (-32000). So chunks
 * are 2,000,000 blocks by default (well under the span cap) and HALVE on either
 * refusal, down to a floor — a refused chunk is retried smaller, never skipped,
 * because a skipped chunk is a silently short tape.
 *
 * ── BLOCK TIME ──
 * Both chains run ~0.1 s blocks (~10 blocks/s; see the measurement in
 * indexMarkets.ts). A "recent" window in blocks is therefore minutes, not
 * hours: 36,000 blocks ≈ 1 hour.
 *
 * ── TIMESTAMPS COME FROM getBlock, NOT FROM THE LOG ──
 * The testnet node returns `"blockTimestamp":"0x0"` on every log. Trusting it
 * would stamp every trade 1970-01-01. Timestamps are read per DISTINCT block,
 * bounded, and are `null` when unread — never a guess.
 *
 * ── SWAP HAS NO TOKEN FIELD ──
 * SigmaPool's Swap(trader, quoteIn, amountIn, amountOut, fee) does not name the
 * token: the POOL ADDRESS is the token's identity, so a swap is attributed to a
 * token only through a pool whose provenance is checked (PoolCreated for that
 * token, from the factory the curve itself names in poolFactory()).
 */

import type { PublicClient } from "viem";

import { CURVE_EVENTS_ABI, POOL_EVENTS_ABI, POOL_FACTORY_EVENTS_ABI } from "./tradeAbi";

export type Address = `0x${string}`;
export type Hex = `0x${string}`;

/* ── event ABIs (from tradeAbi.ts; see header) ─────────────────────────── */

/** SigmaPoolFactory.sol:39 */
export const POOL_CREATED_EVENT = POOL_FACTORY_EVENTS_ABI[0];
/** SigmaPool.sol:374 — `quoteIn` true = quote paid in (a BUY of the token). */
export const POOL_SWAP_EVENT = POOL_EVENTS_ABI[1];
/** SigmaBondingCurve.sol:615 */
export const CURVE_TRADE_EVENT = CURVE_EVENTS_ABI[0];

/** The curve's immutable pool factory — the ONLY source of the factory
 *  address. A hardcoded constant would keep "confirming" pools against a
 *  factory the curve no longer uses after a redeploy. */
export const CURVE_POOL_FACTORY_ABI = [
  { type: "function", name: "poolFactory", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
] as const;

/* ── chunked getLogs ─────────────────────────────────────────────────────── */

/** The measured per-request span cap (see header). */
export const RPC_MAX_LOG_SPAN = 10_000_000n;
/** Default chunk: a fifth of the cap, so the 10k-result cap rarely bites. */
export const DEFAULT_LOG_CHUNK = 2_000_000n;
/** Below this a refusal is not a range problem; rethrow instead of looping. */
const MIN_LOG_CHUNK = 1_000n;

function isRangeOrLimitRefusal(e: unknown): boolean {
  const msg = String((e as { details?: string; message?: string })?.details ?? "") + " " +
    String((e as { message?: string })?.message ?? "");
  return /only \d+ are allowed|narrow the block range|exceeds limit|query returned more than|block range|too many results|response size/i.test(
    msg,
  );
}

type AnyEvent = typeof POOL_CREATED_EVENT | typeof POOL_SWAP_EVENT | typeof CURVE_TRADE_EVENT;

/**
 * eth_getLogs over [fromBlock, toBlock] in inclusive, NON-overlapping chunks.
 * A refused chunk is halved and retried; nothing is skipped. Results come back
 * in chain order.
 */
export async function getLogsChunked<E extends AnyEvent>(
  client: PublicClient,
  params: {
    address: Address;
    event: E;
    args?: Record<string, unknown>;
    fromBlock: bigint;
    toBlock: bigint;
    chunk?: bigint;
  },
) {
  const { address, event, args, fromBlock, toBlock } = params;
  if (toBlock < fromBlock) return [];
  let chunk = params.chunk ?? DEFAULT_LOG_CHUNK;
  if (chunk > RPC_MAX_LOG_SPAN) chunk = RPC_MAX_LOG_SPAN;
  if (chunk < 1n) chunk = 1n;

  // viem's generic return for a const event is precise but unwieldy to name;
  // callers decode `args` by the event they passed.
  const out: Awaited<ReturnType<typeof client.getLogs<E>>> = [];
  let from = fromBlock;
  while (from <= toBlock) {
    // Inclusive range of exactly `chunk` blocks: [from, from + chunk - 1].
    const to = from + chunk - 1n < toBlock ? from + chunk - 1n : toBlock;
    try {
      const logs = await client.getLogs({
        address,
        event,
        args: args as never,
        fromBlock: from,
        toBlock: to,
        strict: true,
      } as never);
      out.push(...(logs as typeof out));
      // EXCLUSIVE handoff: the next chunk starts one past this one's end, so
      // no boundary block is read twice (the double-count indexMarkets fixed).
      from = to + 1n;
    } catch (e) {
      if (isRangeOrLimitRefusal(e) && chunk > MIN_LOG_CHUNK) {
        chunk = chunk / 2n;
        continue; // same `from`, smaller window
      }
      throw e;
    }
  }
  return out;
}

/* ── timestamps ──────────────────────────────────────────────────────────── */

/** Distinct blocks we will look up per scan. Past this, timestamps are null
 *  (not estimated) — a bounded read must stay bounded. */
export const MAX_TIMESTAMP_BLOCKS = 200;

async function readBlockTimes(
  client: PublicClient,
  blocks: bigint[],
): Promise<Map<bigint, number>> {
  const uniq = [...new Set(blocks.map((b) => b.toString()))]
    .map((s) => BigInt(s))
    // Newest first: if the cap bites, the rows a "recent" tape shows get times.
    .sort((a, b) => (a > b ? -1 : a < b ? 1 : 0))
    .slice(0, MAX_TIMESTAMP_BLOCKS);
  const times = new Map<bigint, number>();
  await Promise.all(
    uniq.map(async (n) => {
      try {
        const b = await client.getBlock({ blockNumber: n });
        times.set(n, Number(b.timestamp));
      } catch {
        // Unread stays unread: the row's timestamp is null, not a guess.
      }
    }),
  );
  return times;
}

/* ── PoolCreated ─────────────────────────────────────────────────────────── */

export type PoolCreatedRecord = {
  token: Address;
  pool: Address;
  launchpad: Address;
  block: bigint;
  tx: Hex;
  logIndex: number;
};

/**
 * Every PoolCreated from `factory` in range. `opts.token` filters on the
 * indexed token topic, and `opts.launchpad` on the indexed launchpad topic —
 * the factory is permissionless to call, so a pool for a token is ONLY ours if
 * our curve is its launchpad.
 */
export async function scanPoolCreated(
  client: PublicClient,
  factory: Address,
  fromBlock: bigint,
  toBlock: bigint,
  opts: { token?: Address; launchpad?: Address; chunk?: bigint } = {},
): Promise<PoolCreatedRecord[]> {
  const args: Record<string, unknown> = {};
  if (opts.token) args.token = opts.token;
  if (opts.launchpad) args.launchpad = opts.launchpad;
  const logs = await getLogsChunked(client, {
    address: factory,
    event: POOL_CREATED_EVENT,
    args: Object.keys(args).length ? args : undefined,
    fromBlock,
    toBlock,
    chunk: opts.chunk,
  });
  return logs.map((l) => ({
    token: (l.args.token as string).toLowerCase() as Address,
    pool: (l.args.pool as string).toLowerCase() as Address,
    launchpad: (l.args.launchpad as string).toLowerCase() as Address,
    block: l.blockNumber as bigint,
    tx: l.transactionHash as Hex,
    logIndex: Number(l.logIndex),
  }));
}

/* ── trades (pool Swap + curve Trade, one shape) ─────────────────────────── */

export type VenueTrade = {
  venue: "pool" | "curve";
  venueAddress: Address;
  /** Null for a pool Swap: the event has no token field (see header). The
   *  caller attributes it through a provenance-checked pool. */
  tokenAddress: Address | null;
  trader: Address;
  side: "buy" | "sell";
  /** Quote units in (buy) / out (sell); 0n on the other leg. Wei on an ETH
   *  pool; the ERC-20's raw units on an ERC-20-quote pool. */
  quoteIn: bigint;
  quoteOut: bigint;
  /** Token base units (18 decimals) out (buy) / in (sell); 0n on the other. */
  tokensIn: bigint;
  tokensOut: bigint;
  /** Fee charged, in QUOTE units on both venues and both sides. */
  fee: bigint;
  block: bigint;
  tx: Hex;
  logIndex: number;
  /** Unix seconds from getBlock; null when unread (never estimated). */
  timestamp: number | null;
};

/** The quote leg of a trade regardless of side. */
export const quoteAmountOf = (t: VenueTrade) => (t.side === "buy" ? t.quoteIn : t.quoteOut);
/** The token leg of a trade regardless of side. */
export const tokenAmountOf = (t: VenueTrade) => (t.side === "buy" ? t.tokensOut : t.tokensIn);

/** Pool Swap events, oldest first. */
export async function scanSwaps(
  client: PublicClient,
  pool: Address,
  fromBlock: bigint,
  toBlock: bigint,
  opts: { timestamps?: boolean; chunk?: bigint } = {},
): Promise<VenueTrade[]> {
  const logs = await getLogsChunked(client, {
    address: pool,
    event: POOL_SWAP_EVENT,
    fromBlock,
    toBlock,
    chunk: opts.chunk,
  });
  const rows: VenueTrade[] = logs.map((l) => {
    const a = l.args as { trader: string; quoteIn: boolean; amountIn: bigint; amountOut: bigint; fee: bigint };
    const buy = a.quoteIn;
    return {
      venue: "pool",
      venueAddress: pool.toLowerCase() as Address,
      tokenAddress: null,
      trader: a.trader.toLowerCase() as Address,
      side: buy ? "buy" : "sell",
      quoteIn: buy ? a.amountIn : 0n,
      quoteOut: buy ? 0n : a.amountOut,
      tokensIn: buy ? 0n : a.amountIn,
      tokensOut: buy ? a.amountOut : 0n,
      fee: a.fee,
      block: l.blockNumber as bigint,
      tx: l.transactionHash as Hex,
      logIndex: Number(l.logIndex),
      timestamp: null,
    };
  });
  return opts.timestamps === false ? rows : stampTimes(client, rows);
}

/** Curve Trade events for ONE token (indexed topic), oldest first. */
export async function scanCurveTrades(
  client: PublicClient,
  curve: Address,
  token: Address,
  fromBlock: bigint,
  toBlock: bigint,
  opts: { timestamps?: boolean; chunk?: bigint } = {},
): Promise<VenueTrade[]> {
  const logs = await getLogsChunked(client, {
    address: curve,
    event: CURVE_TRADE_EVENT,
    args: { token },
    fromBlock,
    toBlock,
    chunk: opts.chunk,
  });
  const rows: VenueTrade[] = logs.map((l) => {
    const a = l.args as {
      token: string;
      trader: string;
      isBuy: boolean;
      quoteAmount: bigint;
      tokenAmount: bigint;
      feePaid: bigint;
    };
    return {
      venue: "curve",
      venueAddress: curve.toLowerCase() as Address,
      tokenAddress: a.token.toLowerCase() as Address,
      trader: a.trader.toLowerCase() as Address,
      side: a.isBuy ? "buy" : "sell",
      quoteIn: a.isBuy ? a.quoteAmount : 0n,
      quoteOut: a.isBuy ? 0n : a.quoteAmount,
      tokensIn: a.isBuy ? 0n : a.tokenAmount,
      tokensOut: a.isBuy ? a.tokenAmount : 0n,
      fee: a.feePaid,
      block: l.blockNumber as bigint,
      tx: l.transactionHash as Hex,
      logIndex: Number(l.logIndex),
      timestamp: null,
    };
  });
  return opts.timestamps === false ? rows : stampTimes(client, rows);
}

async function stampTimes(client: PublicClient, rows: VenueTrade[]): Promise<VenueTrade[]> {
  if (rows.length === 0) return rows;
  const times = await readBlockTimes(client, rows.map((r) => r.block));
  return rows.map((r) => ({ ...r, timestamp: times.get(r.block) ?? null }));
}

/* ── bounded "recent trades" reader with a small cache ───────────────────── */

/** ~1 hour of 0.1 s blocks. The default look-back. */
export const RECENT_DEFAULT_BLOCKS = 36_000n;
/** Hard cap on look-back: ~6 hours. A public route must not be able to ask
 *  for a 150M-block scan. Larger windows need the persisted EvmTrade table
 *  (prisma/sql/2026-11-13-evm-trade.sql, NOT applied). */
export const RECENT_MAX_BLOCKS = 216_000n;
/** Cache life. Shorter than a poll interval would be pointless; longer would
 *  show a trade the user just made as missing. */
export const RECENT_CACHE_TTL_MS = 8_000;
const RECENT_CACHE_MAX = 256;

export type RecentScan = {
  /** Newest first. */
  trades: VenueTrade[];
  fromBlock: bigint;
  toBlock: bigint;
  /** True when `limit` cut the window: older trades in range were dropped. */
  truncated: boolean;
};

type CacheEntry = { at: number; value: Promise<RecentScan> };
const RECENT_CACHE = new Map<string, CacheEntry>();

/** Test hook: the cache is module state. */
export function clearRecentCache() {
  RECENT_CACHE.clear();
}

/**
 * Recent trades on ONE venue, newest first, over at most RECENT_MAX_BLOCKS.
 *
 * `venue.kind === "pool"` reads Swap on the pool; `"curve"` reads Trade on the
 * curve filtered to the token. `floorBlock` clamps the window from below (e.g.
 * the PoolCreated block, so a pool scan never walks pre-pool history; or the
 * migration block, so a curve scan stops at graduation).
 */
export async function readRecentTrades(
  client: PublicClient,
  args: {
    chainId: number;
    venue: { kind: "pool"; pool: Address } | { kind: "curve"; curve: Address; token: Address };
    blocks?: bigint;
    floorBlock?: bigint;
    ceilBlock?: bigint;
    limit?: number;
    head?: bigint;
  },
): Promise<RecentScan> {
  const blocks = (() => {
    const b = args.blocks ?? RECENT_DEFAULT_BLOCKS;
    if (b < 1n) return 1n;
    return b > RECENT_MAX_BLOCKS ? RECENT_MAX_BLOCKS : b;
  })();
  const limit = Math.max(1, Math.min(500, args.limit ?? 50));
  const v = args.venue;
  const key = [
    args.chainId,
    v.kind,
    v.kind === "pool" ? v.pool.toLowerCase() : `${v.curve.toLowerCase()}:${v.token.toLowerCase()}`,
    blocks,
    args.floorBlock ?? "",
    args.ceilBlock ?? "",
    limit,
  ].join("|");
  const now = Date.now();
  const hit = RECENT_CACHE.get(key);
  if (hit && now - hit.at < RECENT_CACHE_TTL_MS) return hit.value;

  const value = (async (): Promise<RecentScan> => {
    const head = args.head ?? (await client.getBlockNumber());
    const toBlock = args.ceilBlock != null && args.ceilBlock < head ? args.ceilBlock : head;
    let fromBlock = toBlock >= blocks - 1n ? toBlock - (blocks - 1n) : 0n;
    if (args.floorBlock != null && args.floorBlock > fromBlock) fromBlock = args.floorBlock;
    if (fromBlock > toBlock) return { trades: [], fromBlock, toBlock, truncated: false };

    const raw =
      v.kind === "pool"
        ? await scanSwaps(client, v.pool, fromBlock, toBlock, { timestamps: false })
        : await scanCurveTrades(client, v.curve, v.token, fromBlock, toBlock, { timestamps: false });
    const newestFirst = raw.sort((a, b) =>
      a.block === b.block ? b.logIndex - a.logIndex : a.block > b.block ? -1 : 1,
    );
    const page = newestFirst.slice(0, limit);
    return {
      trades: await stampTimes(client, page),
      fromBlock,
      toBlock,
      truncated: newestFirst.length > limit,
    };
  })();

  // A failed read must not be cached as a result: evict on rejection.
  value.catch(() => {
    if (RECENT_CACHE.get(key)?.value === value) RECENT_CACHE.delete(key);
  });
  if (RECENT_CACHE.size >= RECENT_CACHE_MAX) {
    const oldest = RECENT_CACHE.keys().next().value;
    if (oldest !== undefined) RECENT_CACHE.delete(oldest);
  }
  RECENT_CACHE.set(key, { at: now, value });
  return value;
}

/* ── pool provenance ─────────────────────────────────────────────────────── */

export type PoolProvenance =
  | { ok: true; factory: Address; record: PoolCreatedRecord }
  | {
      ok: false;
      reason:
        | "FACTORY_UNREADABLE"
        | "POOL_CREATED_NOT_FOUND"
        | "POOL_CREATED_MISMATCH"
        | "POOL_CREATED_AMBIGUOUS";
      detail: string;
    };

/**
 * Deploy blocks of known SigmaPoolFactory deployments, keyed by chain id and
 * the LOWERCASE factory address. Keyed by the factory, not the network: the
 * factory is always read from curve.poolFactory(), so a redeployed factory
 * simply misses this table and is scanned from 0 (slow, never wrong). A pool
 * cannot predate its factory, so nothing is skipped below these blocks.
 *
 *   46630 0xb4d08a34… — deploy tx 0xa6eaab6e…d73d00a
 *     (docs/evm-bringup-2026-10-16.md), receipt blockNumber 149,391,367,
 *     read 2026-11-13 from https://rpc.testnet.chain.robinhood.com/rpc.
 *
 * Mainnet (4663) has no factory yet; add its deploy block here when it does.
 */
export const FACTORY_DEPLOY_BLOCKS: Readonly<Record<string, bigint>> = {
  "46630|0xb4d08a34cf649a5c6dc18cc80f446e218ad33304": 149_391_367n,
};

export function factoryDeployBlock(chainId: number, factory: string): bigint | null {
  return FACTORY_DEPLOY_BLOCKS[`${chainId}|${factory.toLowerCase()}`] ?? null;
}

/**
 * Confirm `pool` is the pool the curve's own factory created for `token`, with
 * the curve as launchpad. The factory address is read from the curve's
 * poolFactory() getter — never a constant.
 *
 * `fromBlock` bounds the scan from below. Omitted, it is the factory's own
 * deploy block when `chainId` + the factory read from the curve are in
 * FACTORY_DEPLOY_BLOCKS — one request on the testnet instead of the 16 a scan
 * from block 0 costs at head ~153M — and 0n otherwise (correct, just slower:
 * the chunked reader pages the whole range at the 10M span cap).
 */
export async function confirmPoolProvenance(
  client: PublicClient,
  args: { curve: Address; token: Address; pool: Address; chainId?: number; fromBlock?: bigint; toBlock?: bigint },
): Promise<PoolProvenance> {
  let factory: Address;
  try {
    factory = ((await client.readContract({
      address: args.curve,
      abi: CURVE_POOL_FACTORY_ABI,
      functionName: "poolFactory",
    })) as string).toLowerCase() as Address;
  } catch (e) {
    return { ok: false, reason: "FACTORY_UNREADABLE", detail: (e as Error).message.slice(0, 160) };
  }
  if (/^0x0{40}$/.test(factory)) {
    return { ok: false, reason: "FACTORY_UNREADABLE", detail: "curve.poolFactory() is the zero address" };
  }
  const toBlock = args.toBlock ?? (await client.getBlockNumber());
  const fromBlock =
    args.fromBlock ?? (args.chainId != null ? factoryDeployBlock(args.chainId, factory) : null) ?? 0n;
  const found = await scanPoolCreated(client, factory, fromBlock, toBlock, {
    token: args.token,
    launchpad: args.curve,
    // Two indexed topics make the result set tiny, so the full measured span
    // per request is safe here; the 10k-result cap cannot bite.
    chunk: RPC_MAX_LOG_SPAN,
  });
  if (found.length === 0) {
    return {
      ok: false,
      reason: "POOL_CREATED_NOT_FOUND",
      detail: `no PoolCreated(token=${args.token}, launchpad=${args.curve}) from factory ${factory}`,
    };
  }
  // _deployPool refuses a migrated market, so the curve can create at most ONE
  // pool per token. Two would mean the premise is wrong — refuse, don't pick.
  if (found.length > 1) {
    return {
      ok: false,
      reason: "POOL_CREATED_AMBIGUOUS",
      detail: `${found.length} PoolCreated logs for ${args.token}: ${found.map((f) => f.pool).join(", ")}`,
    };
  }
  const rec = found[0]!;
  if (rec.pool !== args.pool.toLowerCase()) {
    return {
      ok: false,
      reason: "POOL_CREATED_MISMATCH",
      detail: `markets().pool ${args.pool.toLowerCase()} but the factory created ${rec.pool}`,
    };
  }
  return { ok: true, factory, record: rec };
}

/* ── provenance cache (pools never move once created) ────────────────────── */

const PROVENANCE_OK = new Map<string, PoolCreatedRecord & { factory: Address }>();
const PROVENANCE_IN_FLIGHT = new Map<string, Promise<PoolProvenance>>();

const provenanceKey = (chainId: number, curve: string, token: string, pool: string) =>
  `${chainId}|${curve.toLowerCase()}|${token.toLowerCase()}|${pool.toLowerCase()}`;

/** True when this process has already confirmed (curve, token, pool). */
export function isPoolProvenanceCached(chainId: number, curve: string, token: string, pool: string): boolean {
  return PROVENANCE_OK.has(provenanceKey(chainId, curve, token, pool));
}

/** confirmPoolProvenance, remembering SUCCESSES only. A confirmed pool is a
 *  permanent fact (one-shot migrate, immutable factory); a failure is retried
 *  next call because it may have been an RPC blip. */
export async function confirmPoolProvenanceCached(
  client: PublicClient,
  args: { chainId: number; curve: Address; token: Address; pool: Address; fromBlock?: bigint; toBlock?: bigint },
): Promise<PoolProvenance> {
  const key = provenanceKey(args.chainId, args.curve, args.token, args.pool);
  const hit = PROVENANCE_OK.get(key);
  if (hit) {
    const { factory, ...record } = hit;
    return { ok: true, factory, record };
  }
  // Concurrent misses for the same pool share ONE scan: a cold instance taking
  // a burst of first requests for a migrated mint must not fan out N scans.
  // The in-flight entry is dropped when it settles, success or not; only a
  // success is remembered.
  const pending = PROVENANCE_IN_FLIGHT.get(key);
  if (pending) return pending;
  const p = confirmPoolProvenance(client, args)
    .then((r) => {
      if (r.ok) PROVENANCE_OK.set(key, { ...r.record, factory: r.factory });
      return r;
    })
    .finally(() => {
      if (PROVENANCE_IN_FLIGHT.get(key) === p) PROVENANCE_IN_FLIGHT.delete(key);
    });
  PROVENANCE_IN_FLIGHT.set(key, p);
  return p;
}
