// Spot orders: proof of a fill on a Sigma launch on Robinhood. The reading;
// the judging is evidenceMatch.ts `judgeEvmLaunchReceipt`.
//
// ── THE PROOF IS THE RECEIPT, READ FROM THE CHAIN ──
// Nothing in the database records a Robinhood trade (the EvmTrade table
// exists and nothing writes it), so a fill here is proved from the chain and
// from nothing else: the transaction's receipt, the time of its block, and
// its logs. A log counts only if the launchpad contract this deployment
// trades on emitted it, or the one pool that launchpad itself recorded for
// the token did (`markets(token).pool`, read here from the launchpad, never
// taken from the receipt).
//
// ── WHO TRADED: THE EVENT'S OWN TRADER, NEVER THE RECEIPT'S `from` ──
// Both venues write `msg.sender` into their event: the account that called
// the curve or the pool, which is the account the tokens went to or came
// from. With gas sponsorship on, the transaction is carried by a relayer's
// account and `from` is the relayer's, while the owner's own account still
// makes the call. So `from` is not read at all. An order whose owner trades
// through an account that is not on the account's record (a smart account
// with its own address, say) cannot be proved here until that address is on
// the record.
//
// ── WITH NOTHING REPORTED (`discover`) ──
// There is no tape to search, but the chain can be asked directly: both
// events index their trader, so one request per venue returns this account's
// trades of this token and nothing else. The search is made while the slide
// is in flight, and once more right before the order is slid again, which can
// be half an hour after that slide ended: so nothing here takes the slide's
// trade to be among the owner's latest. The trades are in the order the chain
// has them; the first and the last of the time the slide went on are found by
// halving, and those between are read back and judged like a reported one,
// oldest first. The answer is the first that proves and that the service takes
// for this order (evidenceMatch.ts `firstTaken`).
// A search ends at the newest block, and that block's own time says whether
// "no such trade" is an answer (evidenceMatch.ts `isBehind`). Everything else
// is asked as of that block, and a node that has not got there refuses. (Both
// public nodes do, asked on 2026-12-29: "block range extends beyond current head
// block". A search leans on it, so ask a new provider before it is used.)
//
// ── WHAT SHARE OF A HOLDING WAS SOLD ──
// The events say how much was sold and not what was held. That is asked of
// the token itself, as of the block before the sale (`heldJustBefore`). A
// public node answers it only for a while; after that it is worked out from
// what the wallet holds now and everything that has moved since.
//
// Nothing here throws and nothing here writes.

import "server-only";
import {
  TransactionReceiptNotFoundError,
  createPublicClient,
  erc20Abi,
  getAbiItem,
  http,
  parseEventLogs,
  type PublicClient,
} from "viem";
import { readMarket, type MarketState } from "@/lib/evm/evmTradeCore";
import { EVM_LAUNCHPAD_CHAIN_ID, launchpadAddress } from "@/lib/evm/launchpadConfig";
import { CURVE_TRADE_EVENT, POOL_SWAP_EVENT } from "@/lib/evm/poolEvents";
import { CURVE_EVENTS_ABI, CURVE_TRADE_ABI, ERC20_TRADE_ABI, POOL_EVENTS_ABI } from "@/lib/evm/tradeAbi";
import { prisma } from "@/lib/prisma";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";
import { FILL_EVIDENCE_SKEW_MS } from "../constants";
import { parseFillRef } from "../fill";
import type { EvidenceOrder, EvidenceResult } from "../ports";
import { inWhole } from "../units";
import {
  NOT_RULED_OUT,
  SOURCE_UNREAD,
  firstTaken,
  isBehind,
  isSought,
  judgeEvmLaunchReceipt,
  quoteInUsd,
  type AcceptTrade,
  type EvmCurveTradeLog,
  type EvmPoolSwapLog,
  type EvmTransferLog,
} from "./evidenceMatch";
import { RATE_FOR_A_PROOF_MS, settleWithin, usdWithin } from "./pricesDecide";
import { ethRate } from "./pricesEvm";
import { accountAddresses } from "./wallets";

type Address = `0x${string}`;
type Hash = `0x${string}`;

const unavailable = (why: string): EvidenceResult => ({ state: "unavailable", why });
// Fixed words: an error's own text can carry a node's address with a key in it.
const CHAIN_UNREAD: EvidenceResult = { ...SOURCE_UNREAD, why: "the Robinhood chain could not be read" };
const DATABASE_UNREAD: EvidenceResult = { ...SOURCE_UNREAD, why: "the database could not be read" };

/** How long one request to the node may take, and how often it is tried
 *  again. Short on purpose: proof is looked for inside a request and inside
 *  the watcher's minute, and "could not be read" is an answer the order can
 *  wait on. */
const REQUEST_TIMEOUT_MS = 8_000;
const REQUEST_RETRIES = 1;

/**
 * How far back the chain is searched for a trade nobody reported, in blocks.
 * A slide is settled or let go within the hour; this chain makes about ten
 * blocks a second (src/lib/evm/poolEvents.ts, measured), so this is half a
 * day at that pace and still hours if blocks came several times faster. The
 * node answers a filtered search over twenty times this span in one request
 * (the same file's measurement), and the search names the trader and the
 * token, so what comes back is this account's own few trades. Every one of
 * them is judged against the slide's time afterwards: reaching back too far
 * costs a read, never a wrong answer.
 */
const LOOK_BACK_BLOCKS = 500_000n;
/** Trades since the slide read back and judged in one search, the one nearest
 *  the slide first. Past this the search says it could not finish. */
const MAX_READS = 10;
/** How long the balance before a sale is waited for, each way it is asked for.
 *  It only says what share was sold, so it must never be what a proof is late
 *  for. */
const HELD_WAIT_MS = 2_500;
/** A token's own record of tokens that moved. */
const TRANSFER_EVENT = getAbiItem({ abi: erc20Abi, name: "Transfer" });

let client: PublicClient | null = null;
function chain(): PublicClient {
  if (!client) {
    client = createPublicClient({
      chain: robinhoodChain,
      transport: http(evmRpcUrl("robinhood"), { timeout: REQUEST_TIMEOUT_MS, retryCount: REQUEST_RETRIES }),
    }) as PublicClient;
  }
  return client;
}

interface Ready {
  curve: Address;
  token: Address;
  /** Lower case. */
  owners: Address[];
}

async function prepare(order: EvidenceOrder): Promise<{ ok: true; ready: Ready } | { ok: false; answer: EvidenceResult }> {
  // The test network and the main one share a database, and a hash means
  // nothing on the other. An order is proved on the network it was placed on.
  if (order.evmChainId !== EVM_LAUNCHPAD_CHAIN_ID) {
    return { ok: false, answer: unavailable("the order was placed on another Robinhood network") };
  }
  const curve = launchpadAddress();
  if (!curve) return { ok: false, answer: unavailable("the launchpad contract is not set here") };
  if (!/^0x[0-9a-fA-F]{40}$/.test(order.address)) {
    return { ok: false, answer: unavailable("the token's address could not be read") };
  }

  let owners: string[];
  try {
    owners = (await accountAddresses(order.userId)).evm;
  } catch {
    return { ok: false, answer: DATABASE_UNREAD };
  }
  // No wallet on record is not "someone else's trade": nothing is concluded.
  if (owners.length === 0) {
    return { ok: false, answer: unavailable("no EVM wallet is on this account's record yet") };
  }
  return { ok: true, ready: { curve, token: order.address as Address, owners: owners as Address[] } };
}

/** The pool the launchpad recorded for a market, or null when it has none.
 *  An unset one reads as the zero address. */
function recordedPool(market: MarketState | null): Address | null {
  return market && setAddress(market.pool);
}
const setAddress = (a: Address): Address | null => (/^0x0{40}$/i.test(a) ? null : a);

/**
 * The same as of one block: a trade's own, or the one a search ends at. One
 * address is many nodes, and the one that answers what is newest can be behind
 * the one that gave that block: of a token that moved to its pool a moment ago
 * it still says that there is none, and the owner's own trade there would be
 * nobody's. (One that does not have that block yet cannot answer, and this
 * throws.)
 */
async function poolAsOf(ready: Ready, blockNumber: bigint): Promise<Address | null> {
  const market = await chain().readContract({
    address: ready.curve,
    abi: CURVE_TRADE_ABI,
    functionName: "markets",
    args: [ready.token],
    blockNumber,
  });
  return setAddress(market[POOL_IN_MARKET]);
}
/** Its place in what `markets(token)` answers (evmTradeCore.ts `readMarket`). */
const POOL_IN_MARKET = 16;

/**
 * What these wallets held of the token just before a block, by address: the
 * state the block BEFORE it left.
 *
 * Not the state after the block with the sale added back: with a second sale
 * in the same block, a tenth of a position could then read as all of it. The
 * other way round, tokens that came in earlier in the sale's own block are
 * missing here; where that leaves less than was sold, the judge names no
 * share at all.
 *
 * A node keeps the state of past blocks only for a while. The public ones for
 * this chain answered for 6,000 blocks back and no longer for 8,000 (measured
 * 2026-12-23): about eleven minutes on the main network, whose blocks come
 * twice as fast, and twenty-four on the test one. It keeps their logs, so past
 * that the balance is worked out backwards (`heldByItsMoves`). A wallet that
 * could be read neither way is left out and the share is then not known. A
 * trade the browser named is proved all the same; of one the server found by
 * itself nothing is concluded. Never throws.
 *
 * `sold`: what each of these wallets sold in the trade, by its venue.
 */
async function heldJustBefore(
  token: Address,
  sold: ReadonlyMap<Address, bigint>,
  { hash, block }: { hash: Hash; block: bigint }
): Promise<Map<string, bigint>> {
  const held = new Map<string, bigint>();
  await Promise.all(
    [...sold].map(async ([wallet, amount]) => {
      const asked = await settleWithin(() => balanceAt(token, wallet, block - 1n), HELD_WAIT_MS);
      const r = asked.ok ? asked : await settleWithin(() => heldByItsMoves(token, wallet, amount, { hash, block }), HELD_WAIT_MS);
      if (r.ok) held.set(wallet, r.value);
    })
  );
  return held;
}

/** The newest block, and whether the node that gave it is behind. The block
 *  itself is asked for, and not only its number: that says nothing of its age,
 *  and the chain library answers it from memory for some seconds, whoever asked
 *  last. A trade that landed within them would be past the end of the search
 *  and "not there". */
async function newest(): Promise<{ number: bigint; behind: boolean }> {
  const askedAt = Date.now();
  const block = await chain().getBlock({ blockTag: "latest" });
  return { number: block.number, behind: isBehind(askedAt, Number(block.timestamp)) };
}

const balanceAt = (token: Address, wallet: Address, blockNumber: bigint): Promise<bigint> =>
  chain().readContract({ address: token, abi: ERC20_TRADE_ABI, functionName: "balanceOf", args: [wallet], blockNumber });

/**
 * The same figure from the other end: what the wallet holds now, without what
 * has come in since that block began and with what has gone out. A launch token
 * writes a Transfer for every movement of a balance (its three contracts move
 * one nowhere but through the library's own ledger, which writes it), so the
 * two agree to the last unit. Both are read as of one block.
 *
 * The sale itself is the first of what went out. Logs that do not hold it (a
 * node that has let go of the oldest ones) are not all the logs, and nothing
 * is worked out from them: it throws.
 */
async function heldByItsMoves(token: Address, wallet: Address, sold: bigint, sale: { hash: Hash; block: bigint }): Promise<bigint> {
  const head = (await newest()).number;
  const moved = { address: token, event: TRANSFER_EVENT, fromBlock: sale.block, toBlock: head, strict: true } as const;
  const [now, came, went] = await Promise.all([
    balanceAt(token, wallet, head),
    chain().getLogs({ ...moved, args: { to: wallet } }),
    chain().getLogs({ ...moved, args: { from: wallet } }),
  ]);
  const sum = (logs: readonly { args: { value: bigint } }[]) => logs.reduce((total, l) => total + l.args.value, 0n);
  if (sum(went.filter((l) => l.transactionHash === sale.hash)) < sold) throw new Error("the token's logs are not all there");
  return now - sum(came) + sum(went);
}

/** Only viem's own "the node has no receipt for this hash" is "not found".
 *  Every other failure is a read that failed. */
function isNoReceipt(e: unknown): boolean {
  return (
    e instanceof TransactionReceiptNotFoundError ||
    (e as { name?: unknown } | null)?.name === "TransactionReceiptNotFoundError"
  );
}

/** What is not this order's fill says which block it is in (ports.ts). */
const inItsBlock = (r: EvidenceResult, block: bigint): EvidenceResult => (r.state === "rejected" ? { ...r, block } : r);

/**
 * Fetch one transaction's receipt and judge it. The one path every hash
 * takes, whoever named it. `known`: the token's pool, or that it has none, by
 * a caller that has already asked.
 */
async function readAndJudge(
  order: EvidenceOrder,
  hash: Hash,
  ready: Ready,
  known?: Address | null
): Promise<EvidenceResult> {
  const ref = `tx:${hash.toLowerCase()}`;
  const base = { launchpad: ready.curve, order, owners: ready.owners, ref };
  const none = { pool: null, curveTrades: [], poolSwaps: [] };

  // What an ETH is worth, for the trade's dollars. Asked for BESIDE the chain
  // and not after it, and for four seconds at most, so that a slow answer cannot
  // push a proof past the time its question has. With no rate the dollars stay
  // empty and the proof is as good as it was.
  const ethUsd = usdWithin(ethRate, RATE_FOR_A_PROOF_MS);

  let receipt;
  try {
    receipt = await chain().getTransactionReceipt({ hash });
  } catch (e) {
    if (isNoReceipt(e)) return judgeEvmLaunchReceipt({ ...base, ...none, receipt: null, blockTimestamp: null });
    return CHAIN_UNREAD;
  }
  // A reverted transaction traded nothing, whatever else is true of it.
  if (receipt.status !== "success") {
    return inItsBlock(judgeEvmLaunchReceipt({ ...base, ...none, receipt, blockTimestamp: null }), receipt.blockNumber);
  }

  // Every Trade-shaped and Swap-shaped log, whoever emitted it, each with its
  // emitter: the judge keeps only the launchpad's and the recorded pool's.
  const curveTrades: EvmCurveTradeLog[] = parseEventLogs({
    abi: CURVE_EVENTS_ABI,
    logs: receipt.logs,
    eventName: "Trade",
  }).map((l) => ({
    emitter: l.address,
    token: l.args.token,
    trader: l.args.trader,
    isBuy: l.args.isBuy,
    quoteAmount: l.args.quoteAmount,
    tokenAmount: l.args.tokenAmount,
  }));
  const poolSwaps: EvmPoolSwapLog[] = parseEventLogs({
    abi: POOL_EVENTS_ABI,
    logs: receipt.logs,
    eventName: "Swap",
  }).map((l) => ({
    emitter: l.address,
    trader: l.args.trader,
    quoteIn: l.args.quoteIn,
    amountIn: l.args.amountIn,
    amountOut: l.args.amountOut,
  }));

  // The token's own record of what moved. A topic it shares with an NFT's
  // Transfer, whose shape is another: those do not parse and are left out.
  const transfers: EvmTransferLog[] = parseEventLogs({
    abi: erc20Abi,
    logs: receipt.logs,
    eventName: "Transfer",
  }).map((l) => ({ emitter: l.address, from: l.args.from, to: l.args.to, value: l.args.value }));

  // The owner's wallets any of those logs says sold, and how much. Which of
  // the logs are real is the judge's to say; one that is not costs one read.
  const sold = new Map<Address, bigint>();
  if (order.side === "sell") {
    const sales = [
      ...curveTrades.filter((t) => !t.isBuy).map((t) => ({ trader: t.trader, tokens: t.tokenAmount })),
      ...poolSwaps.filter((s) => !s.quoteIn).map((s) => ({ trader: s.trader, tokens: s.amountIn })),
    ];
    for (const owner of ready.owners) {
      const own = sales.filter((s) => s.trader.toLowerCase() === owner);
      if (own.length > 0) sold.set(owner, own.reduce((sum, s) => sum + s.tokens, 0n));
    }
  }

  let timestamp: bigint;
  let pool: Address | null;
  let heldBefore: Map<string, bigint>;
  try {
    const [block, recorded, held] = await Promise.all([
      // The receipt carries no time of its own (and this chain's logs report
      // a time of zero, poolEvents.ts): the block is asked.
      chain().getBlock({ blockHash: receipt.blockHash }),
      known === undefined ? readMarket(chain(), ready.curve, ready.token).then(recordedPool) : known,
      heldJustBefore(ready.token, sold, { hash: receipt.transactionHash, block: receipt.blockNumber }),
    ]);
    timestamp = block.timestamp;
    pool = recorded;
    // Asked only where it can matter: a Swap names one of the owner's wallets.
    if (pool === null && poolSwaps.some((s) => ready.owners.includes(s.trader.toLowerCase() as Address))) {
      pool = await poolAsOf(ready, receipt.blockNumber);
    }
    heldBefore = held;
  } catch {
    return CHAIN_UNREAD;
  }

  const r = judgeEvmLaunchReceipt({ ...base, receipt, blockTimestamp: timestamp, pool, curveTrades, poolSwaps, transfers, heldBefore });
  if (r.state !== "confirmed" || !r.size) return inItsBlock(r, receipt.blockNumber);
  const { decimals } = robinhoodChain.nativeCurrency;
  const usd = quoteInUsd(r.quoteRaw, decimals, await ethUsd);
  return { ...r, size: { ...r.size, usd, coins: r.quoteRaw === null ? null : inWhole(r.quoteRaw, decimals) } };
}

/** Is the reported trade this order's fill? */
export async function checkRobinhoodLaunch(order: EvidenceOrder, ref: string): Promise<EvidenceResult> {
  const named = parseFillRef(ref);
  // Not an EVM hash at all: no transaction it could name can be this order's
  // fill.
  if (!named || named.kind !== "tx") return { state: "rejected", why: "that is not a Robinhood trade's name" };
  const p = await prepare(order);
  if (!p.ok) return p.answer;
  const r = await readAndJudge(order, named.value as Hash, p.ready);
  if (r.state !== "not-found") return r;
  // A node that has not got to it yet says the same of a trade that is there.
  const behind = await newest().then((block) => block.behind, () => true);
  return behind ? CHAIN_UNREAD : r;
}

/** One of the owner's trades as the chain lists it. */
interface Listed {
  hash: Hash;
  block: bigint;
  index: number;
}

/**
 * Of these trades, the ones that do not already FILL another order, in the
 * order they came. One trade proves one order.
 *
 * Asked of `fillRef` alone, which nothing but a fill writes. What a browser
 * SAID of its slide is kept in a column of its own and is not looked at here,
 * on purpose: a report is a claim, and holds nothing until it is proved.
 */
async function notFilledElsewhere(order: EvidenceOrder, trades: readonly Listed[]): Promise<Listed[]> {
  if (trades.length === 0) return [];
  const filled = await prisma.spotOrder.findMany({
    where: { id: { not: order.id }, fillRef: { in: trades.map((t) => `tx:${t.hash}`) } },
    select: { fillRef: true },
  });
  const taken = new Set(filled.map((f) => f.fillRef));
  return trades.filter((t) => !taken.has(`tx:${t.hash}`));
}

/** Of these trades, oldest first, the ones made between two moments. Their
 *  blocks are in order of time, so both ends are found by halving: a few
 *  reads, however many trades of this token the owner made today. */
async function madeBetween(trades: readonly Listed[], since: number, until: number): Promise<Listed[]> {
  const times = new Map<bigint, number>();
  const timeOf = async (blockNumber: bigint): Promise<number> => {
    const known = times.get(blockNumber);
    if (known !== undefined) return known;
    const at = Number((await chain().getBlock({ blockNumber })).timestamp) * 1000;
    times.set(blockNumber, at);
    return at;
  };
  /** How many come before the first one that is not `early`. */
  const count = async (from: number, early: (at: number) => boolean): Promise<number> => {
    let to = trades.length;
    while (from < to) {
      const middle = (from + to) >> 1;
      if (early(await timeOf(trades[middle].block))) from = middle + 1;
      else to = middle;
    }
    return from;
  };
  const first = await count(0, (at) => at < since);
  return trades.slice(first, Number.isFinite(until) ? await count(first, (at) => at <= until) : trades.length);
}

/** With nothing reported: is there a trade that is this slide's? `stopAt`:
 *  no read is begun after this moment (evidence.ts says why). */
export async function discoverRobinhoodLaunch(
  order: EvidenceOrder,
  accept?: AcceptTrade,
  stopAt = Number.POSITIVE_INFINITY
): Promise<EvidenceResult> {
  // With no time for the slide, no trade found could be held against it.
  if (!Number.isFinite(order.fillStartedAt)) return unavailable("the slide's own time is not known");
  const p = await prepare(order);
  if (!p.ok) return p.answer;
  const { ready } = p;
  const buying = order.side === "buy";
  const since = order.fillStartedAt - FILL_EVIDENCE_SKEW_MS;

  let pool: Address | null;
  let found: Listed[];
  let behind: boolean;
  let notReached: boolean;
  try {
    const block = await newest();
    const head = block.number;
    behind = block.behind;
    notReached = head < (order.reaches ?? 0n);
    // A token on its curve has no pool, and one that has left it stands
    // without one until somebody moves it there; nothing can trade it in a
    // pool till then. A node that is behind says the same of one that HAS been
    // moved. So it is asked for as of the very block this search ends at: what
    // it says then holds for all of it.
    pool = await poolAsOf(ready, head);
    const fromBlock = head > LOOK_BACK_BLOCKS ? head - LOOK_BACK_BLOCKS : 0n;
    const [trades, swaps] = await Promise.all([
      chain().getLogs({
        address: ready.curve,
        event: CURVE_TRADE_EVENT,
        args: { token: ready.token, trader: ready.owners },
        fromBlock,
        toBlock: head,
        strict: true,
      }),
      pool
        ? chain().getLogs({
            address: pool,
            event: POOL_SWAP_EVENT,
            args: { trader: ready.owners },
            fromBlock,
            toBlock: head,
            strict: true,
          })
        : Promise.resolve([]),
    ]);
    found = [
      ...trades.filter((l) => l.args.isBuy === buying),
      ...swaps.filter((l) => l.args.quoteIn === buying),
    ].map((l) => ({ hash: l.transactionHash.toLowerCase() as Hash, block: l.blockNumber, index: l.logIndex }));
  } catch {
    return CHAIN_UNREAD;
  }

  // Oldest first, one entry per transaction.
  found.sort((a, b) => (a.block === b.block ? a.index - b.index : a.block < b.block ? -1 : 1));
  const trades = [...new Map(found.map((t) => [t.hash, t])).values()].filter((t) => isSought(order, [`tx:${t.hash}`]));

  // A trade that already fills another order is not this one's, whenever it
  // was made: it is taken out BEFORE anything is counted. (Left in, the
  // orders an owner filled this morning could use up the whole of a search,
  // which could then never say that there is nothing for this one.)
  let free: Listed[];
  try {
    free = await notFilledElsewhere(order, trades);
  } catch {
    return DATABASE_UNREAD;
  }
  let candidates: Listed[];
  try {
    candidates = await madeBetween(free, since, order.notAfter ?? Number.POSITIVE_INFINITY);
  } catch {
    return CHAIN_UNREAD;
  }

  return firstTaken({
    candidates,
    judge: async ({ hash }) => {
      const r = await readAndJudge(order, hash, ready, pool);
      // The chain listed it and then could not show it: that is a trade not
      // ruled out, not a trade that is not there.
      return r.state === "not-found" ? NOT_RULED_OUT : r;
    },
    accept,
    limit: MAX_READS,
    outOfTime: () => Date.now() >= stopAt,
    behind,
    notReached,
  });
}
