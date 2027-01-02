// NOTE: deliberately NOT `import "server-only"` — shared with the plain Node
// sidecar in scripts/intent-watcher.ts, same as advanceWithdrawal.ts.

// What an EVM network's past says about a transfer, minutes or months later, as far as nodes
// that anybody may ask will tell, and with few questions.
//
// Two questions lead there. "Which transfers went from here to there in these blocks" is
// exact, but a node takes only so many blocks at once: 100 on Base, where a day has 432,000.
// "How many transactions had this wallet sent by that block" finds the one block that matters
// in twenty questions, but many nodes forget that within minutes, and one answers with today's
// number whatever the block. So an old block is looked for the second way wherever a node can
// answer it, and everywhere else every transfer is read.
//
// ── ONE ADDRESS, MANY MACHINES ──
// They stand at different blocks, and some leave out what they haven't seen yet without a
// word. So nothing is called absent from a block that is less than two minutes old (`sure`).
//
// ── IT GOES ON WHERE IT STOPPED ──
// A look that somebody's purchase waits for may ask a dozen questions, and some of these take
// a hundred. With a slow node a few may take longer than a process of the server lives. What was
// found out is written down (Notes), and the next look goes on from there.

import { createPublicClient, http, HttpRequestError, RpcRequestError, toHex, type BaseError, type Hex, type Log, type PublicClient, type RpcTransactionReceipt } from "viem";
import type { SigmaChain } from "@/lib/wallets/chains";
import { evmReceiptsUrl, evmRpcUrl } from "@/lib/wallets/evmRpc";

interface Ways {
  /** How far apart the blocks are, and how many of them go into one question about transfers. Only where to begin: block
   *  times put the one right, and a node's refusal the other. */
  paceMs: number;
  wide: number;
  /** Where the node counts the blocks that it is asked about, and not the questions: as many as it still answers for when it
   *  has had enough of `wide`. */
  fewer?: number;
  /** False: it says how many a wallet has sent by now, whatever the block, so it isn't asked that. */
  counts?: false;
}
/** As measured on the nodes of evmRpc.ts, 2027-01-01. */
const MEASURED: Partial<Record<SigmaChain, Ways>> = {
  robinhood: { paceMs: 106, wide: 200_000 },
  bsc: { paceMs: 450, wide: 10_000 },
  base: { paceMs: 200, wide: 100 },
  ethereum: { paceMs: 12_000, wide: 100 },
  hyperevm: { paceMs: 984, wide: 1_000, fewer: 200, counts: false },
};
/** What is older than this, every machine has. */
const SURE_MS = 120_000;

/** What one look leaves behind for the next. */
export interface Notes {
  /** Every transfer before this block has been read. */
  next?: number;
  /** What comes after this block can't be it. */
  end?: number;
  /** And `end` stays where it is, however long the reading takes. */
  last?: true;
  /** How many transactions each of their wallets had sent by then, where that shows whatever leaves them. */
  sent?: string;
  /** The block that is looked for is one of these, the last one included. */
  between?: [number, number];
  /** It is found: one of their wallets has sent something in block `next`, and that has not been read yet. */
  found?: true;
  /** The node has had enough of questions about so many blocks at once. */
  fewer?: true;
  /** Nothing of theirs waits. `first`: the first look that saw so, and none has seen anything else since. `since`: from when
   *  on their wallets have sent no more than `sent`. */
  quiet?: { first: number; since: number; sent: string };
  /** A look has seen something of theirs wait. */
  waited?: true;
  /** The most that any look has seen each of their wallets send, those included that waited for their block. */
  most?: Record<string, number>;
  /** What waited for its block under the id that we were told: whose transaction it is, and which one of theirs. */
  waiting?: { from: Hex; nonce: number };
  /** Transfers that would be it, but for being a little older. */
  early?: Hex[];
  /** It stands in its block, and neither its receipt nor its transfer can be seen. An operator has been told. */
  silent?: true;
  /** When the node said that it has thrown those blocks away. */
  forgottenAt?: number;
  /** When the one that keeps the receipts first had none of this one (Past.isNowhere). */
  nowhere?: number;
}

/** The same once a look has seen something wait: that nothing did counts from anew. */
export const sawItWait = (notes: Notes = {}): Notes => ({ ...notes, waited: true, quiet: undefined, ...(notes.last ? { end: undefined, last: undefined } : {}) });

/** This look has asked enough. */
export class NoMoreQuestions extends Error {
  override name = "NoMoreQuestions";
}
/** The node has thrown away the blocks that were asked about. */
export class Forgotten extends Error {
  override name = "Forgotten";
}

const FORGOTTEN = /archive|prun(?:ed|ing)|missing trie node|historical state|unknown state|state (?:is |was )?(?:not |un)available/i;
/** It has had enough for now. */
const BUSY = /(?:rate|request) limit|too many requests/i;
/** This machine hasn't got that far. */
const AHEAD = /beyond current head|invalid block range/i;
const notNow = (refusal: string) => BUSY.test(refusal) || AHEAD.test(refusal);

/**
 * `fetch`, and each question of a list gets its own answer, also from a node that turns all of them away at once. Base's
 * puts a 400 on the list then and BNB's a 403, for which viem would throw away what the list says, and HyperEVM's sends one
 * error in place of it.
 */
async function wordForWord(to: string | URL | Request, init?: RequestInit): Promise<Response> {
  const res = await fetch(to, init);
  // Busy or broken: as it came, and viem asks once more.
  if (res.status >= 429) return res;
  const words = await res.text();
  let said: unknown = null;
  try {
    said = JSON.parse(words);
  } catch {
    // Not a node's words but those of something in between, and then its status is all there is to go by.
  }
  const error = (said as { error?: unknown } | null)?.error;
  const asked = () => JSON.parse(String(init?.body)) as { id: number }[];
  const all = Array.isArray(said) ? said : typeof error === "object" && error ? asked().map(({ id }) => ({ jsonrpc: "2.0", id, error })) : null;
  return all ? new Response(JSON.stringify(all), { headers: { "content-type": "application/json" } }) : new Response(words, { status: res.status, statusText: res.statusText, headers: res.headers });
}

/** What a node says against a question that it has read. Null: none has read it. */
function refusalOf(e: unknown): string | null {
  const said = (e as Partial<BaseError> | null)?.walk?.((x) => x instanceof RpcRequestError || (x instanceof HttpRequestError && [400, 413, 422].includes(x.status ?? 0)));
  return said ? ((said as BaseError).details ?? "") : null;
}
export const hasForgotten = (e: unknown): boolean => FORGOTTEN.test(refusalOf(e) ?? "");

interface Block {
  n: number;
  ms: number;
}

export const TRANSFER = {
  type: "event",
  name: "Transfer",
  inputs: [
    { name: "from", type: "address", indexed: true },
    { name: "to", type: "address", indexed: true },
    { name: "value", type: "uint256", indexed: false },
  ],
} as const;
export type Transfer = Log<bigint, number, false, typeof TRANSFER, true>;

/** A process of the server has a minute, and the last answer may take twenty seconds of it. */
const LOOK_MS = 30_000;

/** To see where the network and their wallet stand takes about nine questions, fifteen where they have two, and only then
 *  does it get on. */
const LEAST = 20;

/** One look at somebody's cash-outs, one after the other, with so many questions for all of them. */
export class Look {
  private readonly networks = new Map<SigmaChain, Past>();
  private readonly until = Date.now() + LOOK_MS;
  /** What each of them gets, if nothing more: a short look gives all that it has to the first one. */
  private readonly least: number;
  constructor(private left: number) {
    this.least = Math.min(LEAST, left);
  }

  /** It has gone on for long enough. */
  get over(): boolean {
    return Date.now() >= this.until;
  }

  /** With the questions that are left another one would get nowhere. */
  get done(): boolean {
    return this.over || this.left <= 0 || this.left < this.least;
  }

  on(chain: SigmaChain): Past {
    const past = this.networks.get(chain) ?? new Past(chain, () => this.ask());
    this.networks.set(chain, past);
    return past;
  }

  private ask(): void {
    if (this.over || this.left <= 0) throw new NoMoreQuestions("this look has asked enough");
    this.left -= 1;
  }

  /** One of `rows` that are still to come gets its share of what is left, or the first would leave nothing for the others.
   *  Never less than what it takes to get anywhere at all. */
  async share<T>(rows: number, work: () => Promise<T>): Promise<T> {
    const all = this.left;
    const part = Math.min(all, Math.max(this.least, Math.ceil(all / rows)));
    this.left = part;
    try {
      return await work();
    } finally {
      this.left += all - part;
    }
  }
}

/** What is asked of it in one go is sent in one request. `ask`: before each question. */
function nodeAt(url: string, ask: () => void): PublicClient {
  const to = http(url, { timeout: 10_000, retryCount: 1, batch: true, fetchFn: wordForWord });
  return createPublicClient({
    transport: (given) => {
      const wire = to(given);
      const request = (async (...asked: Parameters<typeof wire.request>) => {
        ask();
        return wire.request(...asked);
      }) as typeof wire.request;
      return { ...wire, request };
    },
  });
}
export const receiptFrom = (node: PublicClient, hash: Hex): Promise<RpcTransactionReceipt | null> => node.request({ method: "eth_getTransactionReceipt", params: [hash] });

export class Past {
  readonly node: PublicClient;
  /** Where `node` forgets receipts: one that keeps them, and knows nothing else of the past (evmRpc.ts). */
  private readonly keeper: PublicClient | null;
  private readonly is: Ways;
  private now?: { latest: Block; sure: Block };
  /** The node says how many a wallet had sent by a block. */
  counts: boolean;
  private readonly said = new Map<string, number | null>();

  constructor(chain: SigmaChain, ask: () => void) {
    this.is = MEASURED[chain] ?? { paceMs: 1_000, wide: 1_000 };
    this.counts = this.is.counts !== false;
    this.node = nodeAt(evmRpcUrl(chain), ask);
    const keeps = evmReceiptsUrl(chain);
    this.keeper = keeps === null ? null : nodeAt(keeps, ask);
  }

  /** The receipt that the node has thrown away, from the one that keeps them. Null: it has none, or there is no such node. */
  async kept(hash: Hex): Promise<RpcTransactionReceipt | null> {
    if (!this.keeper) return null;
    return receiptFrom(this.keeper, hash).catch((e: unknown) => {
      if (e instanceof NoMoreQuestions) throw e;
      // Down or busy. Then it is as if there were no such node, and what the other one still has must do.
      return null;
    });
  }

  /** It is in no block: the one that keeps the receipts counts its turn as over, has the receipt of something out of block `before`,
   *  from when it wasn't handed in yet, and has none of this one. */
  async isNowhere({ hash, from, nonce }: { hash: Hex; from: Hex; nonce: number }, before: number): Promise<boolean> {
    if (!this.keeper) return false;
    const { transactions } = await this.node.getBlock({ blockNumber: BigInt(before) });
    const [sent, older, its] = await Promise.all([
      this.keeper.getTransactionCount({ address: from, blockTag: "latest" }),
      receiptFrom(this.keeper, transactions[0]),
      receiptFrom(this.keeper, hash),
    ]);
    return sent > nonce && older !== null && its === null;
  }

  /** The newest block, and the newest that every machine has. */
  async blocks(): Promise<{ latest: Block; sure: Block }> {
    if (!this.now) {
      const latest = await this.block();
      this.now = { latest, sure: await this.before(latest.ms - SURE_MS, latest) };
    }
    return this.now;
  }

  async timeOf(n: bigint): Promise<number> {
    return (await this.block(n)).ms;
  }

  private async block(n?: number | bigint): Promise<Block> {
    const { number, timestamp } = await this.node.getBlock(n === undefined ? { blockTag: "latest" } : { blockNumber: BigInt(n) });
    return { n: Number(number), ms: Number(timestamp) * 1_000 };
  }

  /** A block from before that moment, and not long before. */
  async before(ms: number, latest: Block): Promise<Block> {
    return latest.ms <= ms ? latest : (await this.around(ms, -Math.max(60_000, (latest.ms - ms) / 50), latest)).low;
  }

  /** One from after it, and not long after. */
  async after(ms: number, latest: Block): Promise<Block> {
    return (await this.around(ms, SURE_MS, latest)).high;
  }

  /** Two blocks with that moment between them, one of them within `near` milliseconds after it, or before it where that is
   *  negative. Should the search take too long, they are further off, but still on both sides. Block times only ever grow. */
  private async around(ms: number, near: number, latest: Block): Promise<{ low: Block; high: Block }> {
    let low: Block = { n: 0, ms: -Infinity };
    let high = latest;
    let { paceMs } = this.is;
    const there = () => (near < 0 ? ms - low.ms <= -near : high.ms - ms <= near);
    for (let tries = 0; tries < 12 && !there() && high.n - low.n > 1; tries++) {
      const guess = high.n - Math.max(1, Math.ceil((high.ms - ms - near / 2) / paceMs));
      const at = await this.block(guess > low.n ? guess : Math.floor((low.n + high.n) / 2));
      if (at.ms <= ms) low = at;
      else high = at;
      // By the two blocks that it lies between, or by the stretch up to now while only the later one is known.
      const [a, b] = low.n > 0 ? [low, high] : [high, latest];
      if (b.ms > a.ms) paceMs = (b.ms - a.ms) / (b.n - a.n);
    }
    return { low, high };
  }

  /** So many blocks that reading all the transfers in them takes more than a few questions. */
  private far = (blocks: number) => blocks > 4 * this.is.wide;

  /** How many transactions the wallet had sent by the end of that block. Null: this node can't say. */
  async sentBy(wallet: Hex, n: number): Promise<number | null> {
    if (!this.counts) return null;
    const count = async (at: number) => {
      const key = `${wallet}@${at}`;
      if (!this.said.has(key)) {
        const said = await this.node.getTransactionCount({ address: wallet, blockNumber: BigInt(at) }).catch((e: unknown) => {
          const refusal = refusalOf(e);
          if (refusal === null || notNow(refusal)) throw e;
          return null;
        });
        this.said.set(key, said);
      }
      return this.said.get(key) as number | null;
    };
    const said = await count(n);
    // One that takes no notice of the block says the same of the very first, by which nobody had sent any.
    if (said && (await count(1))) this.counts = false;
    return this.counts ? said : null;
  }

  /** Halves the stretch until it is the one block by which that has changed. What it has learnt stands in `between`, whatever
   *  breaks it off. Null: this node can't say. */
  private async narrow(between: [number, number], changed: (n: number) => Promise<boolean | null>): Promise<number | null> {
    while (between[0] < between[1]) {
      const middle = Math.floor((between[0] + between[1]) / 2);
      const is = await changed(middle);
      if (is === null) return null;
      if (is) between[1] = middle;
      else between[0] = middle + 1;
    }
    return between[0];
  }

  /**
   * What had the wallet's turn `nonce`, which was still to come at `since`: looked for by the wallet's count, and then seen
   * in its block with that very number on it. `hash` is null where the turn was used up in that block by no transaction of
   * the wallet's. Null: not this way, or with `between` noted, not yet.
   */
  async hadTheTurn(wallet: Hex, nonce: number, since: number, notes: Notes): Promise<{ hash: Hex | null; block: number } | null> {
    if (!notes.between) {
      const { sure } = await this.blocks();
      const blocks = Math.ceil(((sure.ms - since) / this.is.paceMs) * 1.1);
      if (!this.far(blocks) || ((await this.sentBy(wallet, sure.n)) ?? 0) <= nonce) return null;
      notes.between = [Math.max(1, sure.n - blocks), sure.n];
    }
    const { between } = notes;
    const block = await this.narrow(between, async (n) => {
      const sent = await this.sentBy(wallet, n);
      return sent === null ? null : sent > nonce;
    });
    if (block === null) {
      notes.between = undefined;
      return null;
    }
    const whole = await this.node.request({ method: "eth_getBlockByNumber", params: [toHex(block), true] });
    const it = (whole?.transactions as { hash: Hex; from: string; nonce: Hex }[] | undefined)?.find((t) => t.from.toLowerCase() === wallet.toLowerCase() && Number(t.nonce) === nonce);
    if (!it) {
      const before = await this.sentBy(wallet, block - 1);
      // Used before the blocks that were guessed. The next look begins at the first block there is.
      if (before === null || before > nonce) {
        notes.between = before === null ? undefined : [1, block];
        return null;
      }
    }
    return { hash: it?.hash ?? null, block };
  }

  /**
   * Every transfer of the asset from those wallets to that address, from block `notes.next` up to `end`. It ends only once all
   * of them have been read, and throws where the node doesn't answer for all the blocks.
   *
   * `counted`: wallets whose own count shows whatever leaves them, so that stretches in which they sent nothing need no reading.
   */
  async *transfers(of: { asset: Hex; wallets: Hex[]; to: Hex }, notes: Notes & { next: number }, end: number, counted: Hex[] = []): AsyncGenerator<Transfer, void, undefined> {
    const { fewer = Infinity } = this.is;
    let wide = Math.min(this.is.wide, notes.fewer ? fewer : Infinity);
    while (notes.next <= end) {
      if (counted.length > 0 && !notes.found && this.far(end - notes.next)) {
        const sent = await this.nextSent(counted, notes, end);
        if (sent === null) counted = [];
        else notes.next = sent;
        if (notes.next > end) return;
        // Written down, or a look that has asked enough by now would leave the next one to find it once more, for good.
        if (sent !== null) notes.found = true;
      }
      const last = Math.min(notes.next + wide - 1, end);
      let found: Transfer[];
      try {
        const [logs, head] = await Promise.all([
          this.node.getLogs({ address: of.asset, event: TRANSFER, args: { from: of.wallets, to: of.to }, strict: true, fromBlock: BigInt(notes.next), toBlock: BigInt(last) }),
          this.node.getBlockNumber({ cacheTime: 0 }),
        ]);
        // One that is behind leaves out what it hasn't seen.
        if (head < BigInt(last)) throw new Error(`the node is at block ${head}, and was asked about ${last}`);
        found = logs;
      } catch (e) {
        const refusal = refusalOf(e);
        if (refusal !== null && BUSY.test(refusal) && wide > fewer) {
          notes.fewer = true;
          wide = fewer;
          continue;
        }
        if (refusal === null || notNow(refusal)) throw e;
        if (FORGOTTEN.test(refusal)) throw new Forgotten(refusal);
        // Too many blocks for one question, which every node says in its own words. Half of them.
        if (wide === 1) throw e;
        wide = Math.ceil(wide / 2);
        continue;
      }
      yield* found;
      notes.next = last + 1;
      notes.found = undefined;
    }
  }

  /** The next block, from `notes.next` on, in which one of those wallets has sent something. Past `end`: none has by then.
   *  Null: this node can't say. */
  private async nextSent(wallets: Hex[], notes: Notes & { next: number }, end: number): Promise<number | null> {
    const sentBy = async (n: number) => {
      const all: (number | null)[] = [];
      for (const wallet of wallets) all.push(await this.sentBy(wallet, n));
      return all.includes(null) ? null : all.join();
    };
    const before = await sentBy(Math.max(0, notes.next - 1));
    if (before === null) return null;
    if (!notes.between) {
      const by = await sentBy(end);
      if (by === null) return null;
      if (by === before) return end + 1;
      notes.between = [notes.next, end];
    }
    const block = await this.narrow(notes.between, async (n) => {
      const sent = await sentBy(n);
      return sent === null ? null : sent !== before;
    });
    notes.between = undefined;
    return block;
  }
}
