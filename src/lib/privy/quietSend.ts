/**
 * One of our own transactions on an EVM network: the embedded wallet signs it
 * without a screen, and it is sent from here.
 *
 * No wallet screen stands in this app (founder, 2026-12-29: "There should never
 * be a wallet transaction approval needed"), and Privy's own send cannot be used
 * without its screen. What that does before it signs (nonce, gas and fees, asked
 * of a node) stands outside its `try`, in a promise made by hand, so a node that
 * does not answer, or a plain "insufficient funds", leaves the promise open for
 * ever and the page saying "Buying…" with it (read from react-auth 3.25.0;
 * quietSend.check.ts holds the version). So its wallet only signs, which skips
 * that part, and every step has an end:
 *
 *   fill    nonce, gas and fees, from the network
 *   sign    the embedded wallet, with a time limit
 *   check   the signed bytes are what was asked for, by who was asked
 *   send    the bytes, and the same bytes again where the answer got lost
 *
 * A cash-out stops after the third (signQuietly): our server writes the bytes down
 * before it sends them, and then uses the fourth (handOver) for that.
 *
 * ⚠️ IT THROWS ONLY WHERE NOTHING WAS SENT, and then always a NotSent. Once the
 * network may have the transaction it answers with the hash, which is known
 * before anything goes out. A hash is not a success: whoever asked follows it.
 *
 * ⚠️ AND IT SIGNS A SECOND TIME ONLY AFTER A PLAIN "NO" to the first: about its fee, or
 * about its turn once the network was asked who had that (hadItsTurn). Two that may both
 * land would be two purchases.
 */
import {
  createPublicClient,
  http,
  keccak256,
  parseEther,
  parseTransaction,
  recoverTransactionAddress,
  toHex,
  type Chain,
  type Hex,
  type TransactionSerialized,
} from "viem";

export interface Wanted {
  chainId: number;
  /** The embedded wallet that signs. */
  from: Hex;
  /** Absent for a contract creation. */
  to?: Hex;
  data: Hex;
  value: bigint;
  /** Absent: the network's own estimate. */
  gas?: bigint;
}

export interface Filled {
  nonce: number;
  gas: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
}

/** What the wallet is handed. The gas limit under both its names: the documented one,
 *  and the one Privy's own send uses for the wallets that sign on the device. */
export interface ToSign {
  to?: Hex;
  data: Hex;
  value: Hex;
  chainId: number;
  type: 2;
  nonce: Hex;
  gasLimit: Hex;
  gas: Hex;
  maxFeePerGas: Hex;
  maxPriorityFeePerGas: Hex;
}

export interface Network {
  fill(want: Wanted): Promise<Filled>;
  /** Hands it the signed bytes, once. */
  send(raw: Hex): Promise<unknown>;
  /** It has this transaction, waiting or in a block. */
  has(hash: Hex): Promise<boolean>;
  /** The same, and the wallet's next turn, both as one node knows them. */
  turn(hash: Hex, from: Hex): Promise<{ has: boolean; next: number }>;
}

/** Nothing was sent, and nothing of it will be. */
export class NotSent extends Error {
  override name = "NotSent";
  /** Not that the network wants nothing of it: it was too busy to read it, or had not got that far yet, each time. */
  unread = false;
  /** It was read each time, and turned away in words that nobody here knows. Nothing of it
   *  is anywhere. Whoever can look again later should, before calling it over. */
  unknown = false;
  /** A transaction of this wallet has had its turn. */
  late = false;
}

/** The same, signed afresh, would go through: its turn was taken or the fee moved between
 *  the look and the send. */
export const wentStale = (e: unknown): boolean => e instanceof NotSent && STALE.test(e.message);
/** The one before it has not come yet. */
export const tooEarly = (e: unknown): boolean => e instanceof NotSent && EARLY.test(e.message);
/** It is only the fee that the network says no to. */
export const offersTooLittle = (e: unknown): boolean => e instanceof NotSent && (FEE.test(e.message) || NO_ROOM.test(e.message));

const FILL_MS = 30_000;
/** A wallet opened for the first time in a browser is fetched first. */
export const SIGN_MS = 60_000;
/** Before each try to hand the bytes over. */
const PAUSES = [0, 700, 1_500, 3_000, 5_000] as const;
/** Before each look for who had the turn. */
const LOOKS = [0, 700, 1_500, 2_000] as const;
/** Before a fresh one is signed for the next, after a "no" that this puts right. */
const FRESH = [500, 1_500] as const;

/** What the network may take for one of these, in its own coin. More is a node or an
 *  estimate gone wrong, and with no screen nobody else would see it. */
const MOST: Record<number, bigint> = { 1: parseEther("0.2"), 56: parseEther("0.05"), 999: parseEther("0.5"), 8453: parseEther("0.02"), 42161: parseEther("0.02"), 4663: parseEther("0.02") };
const MOST_ELSEWHERE = parseEther("0.05");

const rest = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** `doing`, or `late` when it has not ended in time. */
export function within<T>(doing: Promise<T>, ms: number, late: () => Error): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const end = new Promise<never>((_, no) => {
    timer = setTimeout(() => no(late()), ms);
  });
  return Promise.race([doing, end]).finally(() => clearTimeout(timer));
}

const words = (e: unknown) => (e instanceof Error ? e.message : String(e ?? ""));

export interface By {
  network: Network;
  /** The embedded wallet, without a screen. It signs and sends nothing. */
  sign(tx: ToSign): Promise<string>;
  /** For a check to run in no time. */
  pause?: (ms: number) => Promise<void>;
  limits?: { fill: number; sign: number };
}

/** One at a time from one wallet on one network: the nonce of the next is right only
 *  once the one before it was taken. With a screen in between there could be only
 *  one. */
const turns = new Map<string, Promise<unknown>>();

function inTurn<T>(want: Wanted, work: () => Promise<T>): Promise<T> {
  const key = `${want.chainId}:${want.from.toLowerCase()}`;
  const mine = (turns.get(key) ?? Promise.resolve()).then(work);
  turns.set(
    key,
    mine.catch(() => {})
  );
  return mine;
}

export function sendQuietly(want: Wanted, by: By): Promise<Hex> {
  return inTurn(want, () => one(want, by));
}

/** What the wallet signed, and the id it has from its own bytes. */
export interface Signed {
  raw: Hex;
  hash: Hex;
}

/**
 * Signed and looked at the same way, and then given to `hand`, which sends it or sees to
 * it. The wallet's turn is held until that has ended, so the next one finds this one's
 * number taken.
 *
 * ⚠️ IT SIGNS ONCE, whatever `hand` says: what became of these bytes is for whoever took
 * them to find out. A NotSent from before that means the wallet signed nothing that
 * anybody has.
 */
export function signQuietly<T>(want: Wanted, by: By, hand: (signed: Signed) => Promise<T>): Promise<T> {
  return inTurn(want, async () => {
    const { raw } = await signOne(want, by);
    return hand({ raw, hash: keccak256(raw) });
  });
}

async function one(want: Wanted, by: By): Promise<Hex> {
  for (const wait of FRESH) {
    try {
      return await go(want, by);
    } catch (e) {
      if (!wentStale(e)) throw e;
      await (by.pause ?? rest)(wait);
    }
  }
  return go(want, by);
}

async function go(want: Wanted, by: By): Promise<Hex> {
  const { raw, nonce } = await signOne(want, by);
  return handOver(raw, { from: want.from, nonce }, by.network, by.pause);
}

/** Filled in, signed, and the very thing that was asked for. */
async function signOne(want: Wanted, { network, sign, limits = { fill: FILL_MS, sign: SIGN_MS } }: By): Promise<{ raw: Hex; nonce: number }> {
  let filled: Filled;
  try {
    filled = await within(network.fill(want), limits.fill, () => new NotSent("The network timed out."));
  } catch (e) {
    // What the network said about it (not enough for it, a refusal of the contract's)
    // is for the caller to read.
    throw e instanceof NotSent ? e : new NotSent(words(e), { cause: e });
  }
  if (filled.gas * filled.maxFeePerGas > (MOST[want.chainId] ?? MOST_ELSEWHERE)) throw new NotSent("The network asks far too much for it.");

  let raw: Hex;
  try {
    raw = (await within(sign(toSign(want, filled)), limits.sign, () => new NotSent("The wallet timed out."))) as Hex;
  } catch (e) {
    if (e instanceof NotSent) throw e;
    // Privy's own words stay out of it: they also stand for sends whose end nobody
    // knows (evmTradeCore's decodeSendError), and this one signed nothing.
    console.warn("[wallet] it was not signed:", e);
    throw new NotSent("The wallet couldn't sign it.");
  }
  if (!(await isWhatWasAsked(raw, want, filled))) {
    throw new NotSent("The wallet signed something else, so it was not sent.");
  }
  return { raw, nonce: filled.nonce };
}

function toSign(want: Wanted, filled: Filled): ToSign {
  return {
    ...(want.to ? { to: want.to } : {}),
    data: want.data,
    value: toHex(want.value),
    chainId: want.chainId,
    type: 2,
    nonce: toHex(filled.nonce),
    gasLimit: toHex(filled.gas),
    gas: toHex(filled.gas),
    maxFeePerGas: toHex(filled.maxFeePerGas),
    maxPriorityFeePerGas: toHex(filled.maxPriorityFeePerGas),
  };
}

const low = (s: string | null | undefined) => (s ?? "").toLowerCase();

/** With no screen, this is the only look at what the wallet handed back. */
async function isWhatWasAsked(raw: Hex, want: Wanted, filled: Filled): Promise<boolean> {
  try {
    const t = parseTransaction(raw as TransactionSerialized);
    return (
      t.type === "eip1559" &&
      t.chainId === want.chainId &&
      low(t.to) === low(want.to) &&
      low(t.data ?? "0x") === low(want.data) &&
      (t.value ?? 0n) === want.value &&
      (t.nonce ?? 0) === filled.nonce &&
      (t.gas ?? 0n) === filled.gas &&
      (t.maxFeePerGas ?? 0n) === filled.maxFeePerGas &&
      (t.maxPriorityFeePerGas ?? 0n) === filled.maxPriorityFeePerGas &&
      !t.accessList?.length &&
      low(await recoverTransactionAddress({ serializedTransaction: raw as TransactionSerialized })) === low(want.from)
    );
  } catch {
    return false;
  }
}

/** The bytes to the network. Like the rest: a NotSent only where nothing of them went
 *  out, and otherwise the hash, which is not a success. `taken` is called, and waited for,
 *  only where a node has said or shown that it has them: the hash alone also stands for
 *  "nobody could say". */
export async function handOver(
  raw: Hex,
  by: { from: Hex; nonce: number },
  network: Network,
  pause: (ms: number) => Promise<void> = rest,
  pauses: readonly number[] = PAUSES,
  taken: () => Promise<void> = async () => {}
): Promise<Hex> {
  const hash = keccak256(raw);
  /** The network has it. `null`: nobody could say. */
  const there = () => within(network.has(hash), 4_000, () => new Error("late")).catch(() => null);
  const has = async () => {
    await taken();
    return hash;
  };
  let refusal = "";
  /** A try went out and nothing came back that says what became of it. From then on a
   *  "no" may be about that one: its nonce used, its money spent. */
  let lost = false;
  /** A node read it every time, and none of them has it. */
  let unwanted = true;
  for (const wait of pauses) {
    if (wait > 0) await pause(wait);
    try {
      await network.send(raw);
    } catch (e) {
      const [said, text, read] = answerOf(e);
      if (said === "in") return has();
      if (said === "no") {
        if (lost) return hash;
        // A browser sends a request again by itself when the line drops under it. Then
        // it is this very one that took the turn.
        const its = USED.test(text) ? await hadItsTurn(hash, by, network, pause) : false;
        if (its) return has();
        if (its === null) return hash;
        throw Object.assign(new NotSent(text, { cause: e }), { late: LATE.test(text) });
      }
      refusal = text;
      if (said === "lost") {
        lost = true;
        unwanted &&= read;
      }
      if (lost) {
        const is = await there();
        if (is) return has();
        unwanted &&= is === false;
      }
      continue;
    }
    return has();
  }
  if (!lost || unwanted) throw Object.assign(new NotSent(refusal), { unread: !lost, unknown: lost });
  return hash;
}

/** Whether these bytes took the turn they were signed for. One node is asked both things
 *  at once: one that counts the turn as used knows what used it. One that does not is
 *  behind, and is asked again. Null: nobody can say, and they may well have taken it. */
async function hadItsTurn(hash: Hex, by: { from: Hex; nonce: number }, network: Network, pause: (ms: number) => Promise<void>): Promise<boolean | null> {
  for (const wait of LOOKS) {
    if (wait > 0) await pause(wait);
    const is = await within(network.turn(hash, by.from), 4_000, () => new Error("late")).catch(() => null);
    if (is?.has) return true;
    if (is && is.next > by.nonce) return false;
  }
  return null;
}

/** The network has these very bytes. */
const IN = /already ?known|already imported|already exists|\bknown transaction|existing txn? with same hash/i;
/** Robinhood's takes one only when the one before it stands in a block, and some of its machines see that a moment later. */
const EARLY = /nonce too high|nonce gap/i;
/** Turned away for now, and kept nowhere. */
const BUSY = new RegExp(`rate limit|too many requests|exceeds defined limit|${EARLY.source}`, "i");
/** A transaction of this wallet has its turn: has had it, or one that still waits for it. */
const USED = /nonce too low|nonce has already been used|replacement transaction/i;
const LATE = /nonce too low|nonce has already been used/i;
/** About its fee, which the network may find good enough a minute later. */
const FEE = /replacement transaction|underpriced|less than block base fee|higher than max fee/i;
/** The same in the words of other kinds of node. Not with those that a fresh signature puts right: who says so may still
 *  keep these bytes. */
const NO_ROOM = /pool is full|out of capacity|fee ?too ?low|below .*(?:minimum|base fee)/i;
/** A "no" that a fresh look at the network puts right. */
const STALE = new RegExp(`${LATE.source}|${FEE.source}`, "i");
/** Read, and turned away. */
const NO =
  /insufficient funds|nonce too low|nonce has already been used|replacement transaction|underpriced|less than block base fee|higher than max fee|intrinsic gas|exceeds block gas limit|exceeds the configured cap|max initcode size|transaction type not|invalid sender|invalid chain|execution reverted|method (?:not found|does not exist|is not available)|does not exist\/is not available|method not supported/i;
/** HTTP answers that mean nobody read it, and that will not change. A 408 or a 5xx is
 *  not one: a gateway can say those after it passed the transaction on. */
const SHUT = new Set([400, 401, 402, 403, 404, 405, 413, 422]);

/** What a try came to, in what words, and whether a node said them: it read the bytes. */
function answerOf(e: unknown): ["in" | "no" | "busy" | "lost", string, boolean] {
  let text = "";
  let status: number | undefined;
  let read = false;
  const seen = new Set<unknown>();
  for (let x = e; x && typeof x === "object" && !seen.has(x) && seen.size < 8; x = (x as { cause?: unknown }).cause) {
    seen.add(x);
    const link = x as { name?: unknown; message?: unknown; details?: unknown; status?: unknown };
    read ||= link.name === "RpcRequestError";
    text += `${link.message ?? ""} ${link.details ?? ""} `;
    if (status === undefined && typeof link.status === "number") status = link.status;
  }
  if (IN.test(text)) return ["in", text, read];
  if (status === 429 || BUSY.test(text)) return ["busy", text, read];
  if (NO.test(text) || (status !== undefined && SHUT.has(status))) return ["no", text, read];
  return ["lost", text, read];
}

/** So many times the base fee it may cost at the most. With a fifth on top, as viem has it, some waited for ten hours
 *  on Ethereum (30 hours of its blocks, read on 2027-01-02); with half, none for half an hour. More would be dollars that
 *  have to lie there for nothing: it moves by an eighth a block, and there are twelve seconds to each. */
export const bidOn = (chainId: number): number => (chainId === 1 ? 1.5 : 2);

/** A network, asked through one node. */
export function networkAt(url: string): Network {
  const read = createPublicClient({ transport: http(url, { timeout: 10_000, retryCount: 2 }) });
  // One answer for each try: whether the bytes go out again is decided above.
  const hand = createPublicClient({ transport: http(url, { timeout: 10_000, retryCount: 0 }) });
  // What is asked together goes in one request, and so to one node.
  const both = createPublicClient({ transport: http(url, { timeout: 10_000, retryCount: 1, batch: true }) });
  const has = async (from: typeof read, hash: Hex) => {
    try {
      return (await from.request({ method: "eth_getTransactionByHash", params: [hash] })) !== null;
    } catch (e) {
      // How BNB's public node says that it has no such transaction.
      if (/archive requests/i.test(answerOf(e)[1])) return false;
      throw e;
    }
  };
  return {
    fill: async ({ chainId, from, to, data, value, gas }) => {
      const [nonce, fees, limit] = await Promise.all([
        read.getTransactionCount({ address: from, blockTag: "pending" }),
        read.estimateFeesPerGas({ chain: { fees: { baseFeeMultiplier: bidOn(chainId) } } as Chain, type: "eip1559" }),
        gas ?? read.estimateGas({ account: from, ...(to ? { to } : {}), data, value }),
      ]);
      return { nonce, gas: limit, maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas };
    },
    send: (raw) => hand.sendRawTransaction({ serializedTransaction: raw }),
    has: (hash) => has(read, hash),
    turn: async (hash, from) => {
      const [is, next] = await Promise.all([has(both, hash), both.getTransactionCount({ address: from, blockTag: "pending" })]);
      return { has: is, next };
    },
  };
}
