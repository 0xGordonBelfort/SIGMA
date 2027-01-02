// The world withdrawals.check.ts plays a cash-out in: a clock, a pretend Solana, five
// pretend EVM networks, a server whose processes can die between any two steps, and
// somebody's devices. The routes, the books and the page's own flow in it are the real ones.
// evmSale.stage.ts sells coins in the same one.
//
// Time passes only when nobody has anything left to do, so a story of 24 hours takes no
// longer than one of a second, and plays out the same each time. Nothing leaves this
// machine.
//
// Used by the check only, never by the app. Loading it takes over `Date`, `setTimeout` and
// `fetch`, so it is loaded before anything that keeps one of them.

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { Prisma } from "@prisma/client";
import nacl from "tweetnacl";
import { keccak256, parseTransaction, recoverTransactionAddress, toHex, type Hex, type TransactionSerialized } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { ImitationDb, Stopped } from "@/lib/ledger/imitation";
import type { Chain, Landed } from "@/lib/execution/solana/imitation";
import type { CashOutSaid, CashOutWish, EvmCall, Hands } from "@/lib/execution/cashOutAttempt";
import type { WithdrawResult } from "@/lib/execution/useWithdraw";
import type { EvmEoaSignArgs, PrivyLinkedWallet } from "@/lib/privy/PrivyAppProvider";
import type { Signed } from "@/lib/privy/quietSend";
import type { SigmaChain } from "@/lib/wallets/chains";

const load = createRequire(__filename);

/* ───────────── the clock ───────────── */

const Real = Date;
const breathe = setImmediate;
let now = Real.parse("2027-01-01T12:00:00Z");
const BEGAN = now;
class Clock extends Real {
  constructor(...at: unknown[]) {
    super(...((at.length ? at : [now]) as [number]));
  }
  static now() {
    return now;
  }
  /** What was made before, or copied, is a date too. */
  static [Symbol.hasInstance](x: unknown) {
    return x instanceof Real;
  }
}
globalThis.Date = Clock as unknown as DateConstructor;

const timers = new Map<number, { n: number; at: number; work: () => void }>();
let made = 0;
globalThis.setTimeout = ((work: (...given: unknown[]) => void, ms?: number, ...given: unknown[]) => {
  const n = ++made;
  const there = AsyncLocalStorage.snapshot();
  timers.set(n, { n, at: now + Math.max(0, ms ?? 0), work: () => there(work, ...given) });
  const it = { ref: () => it, unref: () => it, hasRef: () => true, [Symbol.toPrimitive]: () => n };
  return it;
}) as unknown as typeof setTimeout;
globalThis.clearTimeout = ((it?: unknown) => void timers.delete(Number(it))) as typeof clearTimeout;

export const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const never = () => new Promise<never>(() => {});

/** Plays a story to its end. What is left of it after that is gone. */
export async function play(story: () => Promise<void>): Promise<void> {
  let over = false;
  let thrown: unknown;
  const it = story().then(
    () => (over = true),
    (e) => ([over, thrown] = [true, e ?? new Error("nothing")])
  );
  for (let still = 0; !over; ) {
    await new Promise<void>((done) => breathe(done));
    if (over) break;
    const next = [...timers.values()].reduce<{ n: number; at: number; work: () => void } | null>((a, b) => (a && (a.at < b.at || (a.at === b.at && a.n < b.n)) ? a : b), null);
    if (!next) {
      if (++still > 1_000) throw new Error("it hangs: nobody is waiting for anything any more");
      continue;
    }
    still = 0;
    timers.delete(next.n);
    now = Math.max(now, next.at);
    next.work();
  }
  await it;
  // What was to be done at once still is. viem keeps a list of what goes out in one request, and
  // one that never went would keep the next story waiting.
  for (let quiet = 0; quiet < 20; quiet++) {
    await new Promise<void>((done) => breathe(done));
    for (const due of [...timers.values()].filter((t) => t.at <= now)) {
      timers.delete(due.n);
      due.work();
      quiet = 0;
    }
  }
  timers.clear();
  if (thrown) throw thrown;
}

/** Who is running: a page, or a process of the server. Kept through every await and timer. */
const who = new AsyncLocalStorage<{ page?: Page; process?: Process }>();

/* ───────────── the networks ───────────── */

/** What becomes of bytes that are sent: taken · taken, and the answer is lost · never
 *  arrived · too busy · turned away, in these words, and after so long · turned away the
 *  same, and passed on. */
export type Sending = "ok" | "lost" | "gone" | "busy" | { no: string; after?: number } | { passedOn: string };
type No = { error: { code: number; message: string } };
/** `all`: it turns the whole request away with that, whatever else was in it. `bare`: something in between does, with a
 *  status and not a word of a node's. */
type Said = { result: unknown } | No | { all: No } | { bare: number } | "drop" | "busy";
const no = (message: string, code = -32_000): No => ({ error: { code, message } });

/** The next of a list, and then the last one for good. */
const next = <T,>(list: T[]): T => (list.length > 1 ? (list.shift() as T) : list[0]);

interface Node {
  /** Brings it to this moment. */
  tick(): void;
  answer(method: string, params: unknown[]): Promise<Said> | Said;
  /** How it puts that on the wire, where it has a way of its own. */
  readonly is?: Partial<Ways>;
}
const nodes: Record<string, Node> = {};
/** Everybody else that the app asks, by their address. None, unless a stage puts them there. */
export const others: Record<string, (to: URL, body: unknown) => { status?: number; body: unknown } | "drop"> = {};
const spoken = (status: number, body: unknown, type = "application/json") => {
  const words = type === "application/json" ? JSON.stringify(body) : String(body);
  return { ok: status < 300, status, statusText: "", headers: new Headers({ "content-type": type }), json: async () => JSON.parse(words), text: async () => words } as unknown as Response;
};
globalThis.fetch = (async (to: string | URL | Request, init?: RequestInit) => {
  const page = who.getStore()?.page;
  if (page && String(to).startsWith("/")) return spoken(200, await page.post(String(to), init?.body ? JSON.parse(String(init.body)) : undefined));
  const url = new URL(String(to));
  const node = nodes[url.hostname];
  const other = others[url.hostname];
  if (!node && !other) throw new Error(`nobody the app should ask: ${String(to)}`);
  await sleep(server.slow);
  step();
  if (!node) {
    const said = other(url, init?.body ? JSON.parse(String(init.body)) : undefined);
    await sleep(server.slow);
    if (said === "drop") throw new TypeError("fetch failed");
    return spoken(said.status ?? 200, said.body);
  }
  const asked = JSON.parse(String(init?.body)) as Ask | Ask[];
  type Ask = { id: unknown; method: string; params?: unknown[] };
  const questions = [asked].flat();
  const reply = (status: number, said: (id: unknown, n: number) => object) => {
    const all = questions.map(({ id }, n) => ({ jsonrpc: "2.0", id, ...said(id, n) }));
    return spoken(status, Array.isArray(asked) ? all : all[0]);
  };
  const said: ({ result: unknown } | No)[] = [];
  for (const { method, params = [] } of questions) {
    node.tick();
    const one = await node.answer(method, params);
    if (one === "drop") throw new TypeError("fetch failed");
    if (one === "busy") {
      const { busy } = { ...node.is };
      if (!busy) return spoken(429, { error: "slow down" });
      return busy.instead ? spoken(busy.status, { jsonrpc: "2.0", id: null, ...busy.says }) : reply(busy.status, () => busy.says);
    }
    if ("bare" in one) return spoken(one.bare, "<html>Not that way</html>", "text/html");
    if ("all" in one) return reply(400, () => one.all);
    said.push(one);
  }
  await sleep(server.slow);
  const none = node.is?.noneStatus;
  return reply(none && said.every((one) => "error" in one && one.error.message === node.is?.older) ? none : 200, (_, n) => said[n]);
}) as typeof fetch;

process.env.SOLANA_MAINNET_RPC_URL = "http://solana.node";
process.env.ROBINHOOD_RPC_URL = "http://robinhood.node";
process.env.BSC_RPC_URL = "http://bsc.node";
process.env.BASE_RPC_URL = "http://base.node";
process.env.ETHEREUM_RPC_URL = "http://ethereum.node";
process.env.HYPEREVM_RPC_URL = "http://hyperevm.node";

// After `fetch`: this one keeps the one it finds.
const { Keypair, PublicKey, VersionedTransaction } = load("@solana/web3.js") as typeof import("@solana/web3.js");
const { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } = load("@solana/spl-token") as typeof import("@solana/spl-token");
const { amountOf, askNode, mintAccount, run, tokenAccount, walletAccount, world } = load("@/lib/execution/solana/imitation") as typeof import("@/lib/execution/solana/imitation");
const { assetFor } = load("@/lib/ledger/assets") as typeof import("@/lib/ledger/assets");
const { caip2For, CHAINS } = load("@/lib/wallets/chains") as typeof import("@/lib/wallets/chains");
const bs58 = (load("bs58") as { default?: typeof import("bs58").default }).default ?? (load("bs58") as typeof import("bs58").default);

/* ───────────── a pretend Solana ───────────── */

const USDC = new PublicKey(assetFor("solana").address);

class Solana implements Node {
  sends: Sending[] = ["ok"];
  /** From being taken to being in a block. Null: no leader takes it in. */
  lands: number | null = 1_200;
  /** What a run comes to, whatever the bytes say. */
  fails: unknown = null;
  /** Its records answer nothing, and it doesn't say so. */
  silent = false;
  /** It can't say what a wallet has sent. */
  noHistory = false;
  /** So long it keeps what has happened. Of what is older it says nothing at all. */
  keeps = Infinity;
  /** Its answer to a question, whatever it knows. */
  says: Record<string, Said> = {};
  /** So long it shows what it took in a block that the chain then leaves. */
  ghost = 0;
  down = false;
  blockMs = 400;
  /** The same blockhash for everybody who asks in this time. */
  sameHashFor = 400;
  private readonly since = now;
  asked: string[] = [];
  lastSent = 0;
  /** Bytes that were handed to it, by their id. */
  readonly sent = new Map<string, { tx: InstanceType<typeof VersionedTransaction>; at: number; times: number; over: boolean }>();
  private readonly hashes = new Map<string, number>();
  readonly chain: Chain & { landed: Landed[] };

  constructor(owner: InstanceType<typeof PublicKey>, usd: number, sol = 1) {
    this.chain = {
      world: world([
        [USDC, mintAccount(TOKEN_PROGRAM_ID, 6)],
        [owner, walletAccount(BigInt(Math.round(sol * 1e9)))],
        [getAssociatedTokenAddressSync(USDC, owner), tokenAccount(USDC, owner, BigInt(usd) * 1_000_000n)],
      ]),
      blockhash: "",
      height: 0,
      landed: [],
    };
  }
  fund(owner: InstanceType<typeof PublicKey>, usd: number) {
    this.chain.world = new Map([...this.chain.world, ...world([[owner, walletAccount(1_000_000_000n)], [getAssociatedTokenAddressSync(USDC, owner), tokenAccount(USDC, owner, BigInt(usd) * 1_000_000n)]])]);
  }
  private heightAt = (ms: number) => 500_000 + Math.floor((ms - BEGAN) / this.blockMs);
  private timeOf = (height: number) => Math.floor((BEGAN + (height - 500_000) * this.blockMs) / 1_000);
  /** Its first block by now. Zero: it has them all. */
  private first = () => (this.keeps === Infinity ? 0 : Math.max(1, this.heightAt(now - this.keeps)));

  held(owner: string): bigint {
    this.tick();
    return amountOf(this.chain.world.get(getAssociatedTokenAddressSync(USDC, new PublicKey(owner), true).toBase58()));
  }

  tick() {
    for (const [signature, it] of this.sent) {
      if (it.over || this.lands === null || it.at + this.lands > now) continue;
      it.over = true;
      const height = this.heightAt(it.at + this.lands);
      // The last block it can be in is one more than its last valid one.
      if (height > (this.hashes.get(it.tx.message.recentBlockhash) ?? 0) + 1) continue;
      const done = run(this.chain.world, it.tx, []);
      const err = this.fails ?? done.err;
      const after = err ? this.chain.world : done.after;
      this.chain.landed.push({ signature, tx: it.tx, before: this.chain.world, after, err, height, final: true });
      this.chain.world = after;
    }
    this.chain.height = this.heightAt(now);
  }

  answer(method: string, params: unknown[]): Said {
    this.asked.push(method);
    if (this.down) return "drop";
    if (this.says[method]) return this.says[method];
    const { height } = this.chain;
    switch (method) {
      case "getLatestBlockhash": {
        const at = this.since + Math.floor((now - this.since) / this.sameHashFor) * this.sameHashFor;
        const blockhash = bs58.encode(createHash("sha256").update(String(at)).digest());
        this.hashes.set(blockhash, this.heightAt(at) + 150);
        return { result: { context: { slot: height }, value: { blockhash, lastValidBlockHeight: this.heightAt(at) + 150 } } };
      }
      case "sendTransaction":
        return this.take(Buffer.from(String(params[0]), "base64"));
      case "getSignatureStatuses": {
        const said = askNode(this.chain, method, params) as { value: unknown[] };
        const shown = (id: string) => (this.sent.get(id)?.at ?? -Infinity) + this.ghost > now;
        const gone = (id: string) => this.chain.landed.some((l) => l.signature === id && l.height < this.first());
        const value = said.value.map((v, i) => (this.silent || gone((params[0] as string[])[i]) ? null : shown((params[0] as string[])[i]) ? { slot: height, confirmations: 0, err: null, confirmationStatus: "processed" } : v));
        return { result: { ...said, value } };
      }
      case "getSignaturesForAddress": {
        if (this.noHistory) return "drop";
        const at = new Map(this.chain.landed.map((l) => [l.signature, l.height]));
        const all = askNode(this.chain, method, params) as { signature: string }[];
        return { result: all.filter((l) => at.get(l.signature)! >= this.first()).map((l) => ({ ...l, blockTime: this.timeOf(at.get(l.signature)!) })) };
      }
      case "getFirstAvailableBlock":
        return { result: this.first() };
      case "getBlockTime":
        return { result: this.timeOf(Number(params[0])) };
      default:
        try {
          return { result: askNode(this.chain, method, params) };
        } catch (e) {
          return no((e as Error).message);
        }
    }
  }

  private take(raw: Buffer): Said {
    const tx = VersionedTransaction.deserialize(raw);
    const signature = bs58.encode(tx.signatures[0]);
    this.lastSent = now;
    writtenFirst(signature, `0x${raw.toString("hex")}`);
    const how = next(this.sends);
    if (how === "gone") return "drop";
    if (how === "busy") return "busy";
    if (typeof how === "object" && "no" in how) return no(how.no, -32_002);
    const was = this.sent.get(signature);
    if (was) was.times++;
    if (this.chain.landed.some((l) => l.signature === signature)) return no("Transaction simulation failed: This transaction has already been processed", -32_002);
    if (this.chain.height > (this.hashes.get(tx.message.recentBlockhash) ?? 0)) return no("Transaction simulation failed: Blockhash not found", -32_002);
    const tried = run(this.chain.world, tx, []);
    if (tried.err && this.fails === null) return no(`Transaction simulation failed: ${JSON.stringify(tried.err)}`, -32_002);
    if (!was || was.over) this.sent.set(signature, { tx, at: now, times: (was?.times ?? 0) + 1, over: false });
    return how === "lost" ? "drop" : how === "ok" ? { result: signature } : no(how.passedOn, -32_002);
  }

  /** Signed bytes that somebody sends without us. `as`: under another signature. */
  byHand(raw: string, as?: number) {
    const tx = VersionedTransaction.deserialize(Buffer.from(raw.slice(2), "hex"));
    if (as) tx.signatures[0] = new Uint8Array(64).fill(as);
    this.sent.set(bs58.encode(tx.signatures[0]), { tx, at: now, times: 1, over: false });
  }
}

/* ───────────── five pretend EVM networks ───────────── */

interface EvmTx {
  hash: Hex;
  from: string;
  /** Null: somebody else's account sent it, and the wallet only signed a wish. */
  nonce: number | null;
  /** The transfer in it. */
  token: string;
  to: string;
  amount: bigint;
  at: number;
  /** When it got into a block. */
  mined: number | null;
  ok: boolean;
  /** It stands under somebody else's address, and uses up the wallet's turn all the same: the wallet only signed a leave for it. */
  carried?: true;
  /** Which one it is of Privy's account, where that has sent it for the wallet (`nonce: null`). */
  turn?: number;
  /** What it is, where it is no transfer, and what it has left in the log. */
  deed?: Deed;
  marks?: Mark[];
}
/** An entry in the log of a block. */
export interface Mark {
  address: string;
  topics: Hex[];
  data: Hex;
}
/** Another thing that a transaction does as it gets into a block. Null: it fails, and nothing of it stays. */
export interface Deed {
  does: (on: Evm, mined: number) => Mark[] | null;
  gas: bigint;
}
/** Privy's account, which pays the network for somebody's wallet. */
const PAYS = `0x${"9a".repeat(20)}`;
/** The first transaction in that block: somebody's that nobody here knows. */
const strangers = (block: number) => `0x5e${block.toString(16).padStart(62, "0")}` as Hex;
const TRANSFER = keccak256(toHex("Transfer(address,address,uint256)"));
export const word = (address: string) => `0x${address.slice(2).toLowerCase().padStart(64, "0")}` as Hex;
export const moved = (token: string, from: string, to: string, amount: bigint): Mark => ({ address: token, topics: [TRANSFER, word(from), word(to)], data: toHex(amount, { size: 32 }) });
const UNKNOWN_HERE = "Archive requests require a personal token. Get one at: https://node.test";

/** What their public nodes do, as it was measured 2027-01-01. */
interface Ways {
  blockMs: number;
  /** Until then its blocks came so far apart. */
  slower?: { until: number; blockMs: number };
  /** Blocks back for which it can count what a wallet has sent. "now": it takes no notice of the block, and counts as of now. */
  counts: number | "now";
  /** Blocks back in which it can look for transfers. */
  logs: number;
  /** Blocks back in which it finds a transaction by its id. */
  ids: number;
  /** Blocks in one question for transfers. */
  range: number;
  /** It turns the whole request away for more of them. */
  strict?: true;
  /** What it puts on the wire when it is asked too much: for each question, or `instead` of a list. */
  busy?: { status: number; says: No; instead?: true };
  /** The status that it puts on a request of which it has thrown everything away. */
  noneStatus?: number;
  /** Asked for transfers up to a block that it hasn't got. Without these words it leaves them out, and doesn't say so. */
  ahead?: string;
  /** Asked for what it has thrown away. */
  older: string;
  /** What it says of a transaction that it has never heard of. */
  unknown: "null" | "archive";
  /** It takes a transaction only once the one before it stands in a block. */
  inOrder?: true;
  /** It can't run transactions for somebody who only wants to see what they come to. */
  noTrials?: true;
}
const ENOUGH = { status: 429, says: no("You reached Public endpoint rate limit, please upgrade to paid plan", 15) };
const WAYS = {
  robinhood: { blockMs: 139, counts: 2_000, logs: Infinity, ids: Infinity, range: 200_000, ahead: "block range extends beyond current head block", older: "historical state 5f0c is not available", unknown: "null", inOrder: true },
  bsc: { blockMs: 450, counts: 10_000, logs: 10_000, ids: 10_000, range: 10_000, ahead: "block range extends beyond current head block", older: UNKNOWN_HERE, noneStatus: 403, unknown: "archive" },
  base: { blockMs: 200, counts: Infinity, logs: Infinity, ids: Infinity, range: 100, strict: true, busy: ENOUGH, older: UNKNOWN_HERE, unknown: "null" },
  ethereum: { blockMs: 12_000, counts: Infinity, logs: Infinity, ids: Infinity, range: 100, strict: true, busy: ENOUGH, older: UNKNOWN_HERE, unknown: "null" },
  hyperevm: { blockMs: 984, counts: "now", logs: Infinity, ids: Infinity, range: 1_000, ahead: "invalid block range", busy: { status: 200, says: no("rate limited", -32_005), instead: true }, older: UNKNOWN_HERE, unknown: "null", noTrials: true },
} satisfies Record<string, Ways>;

export class Evm implements Node {
  sends: Sending[] = ["ok"];
  /** From being taken to being in a block. Null: no block takes it in. */
  mines: number | null;
  /** From being in a block to the node showing it, though it counts the turn as used. */
  shows = 0;
  /** It shows nothing of a transaction that waits for its block. */
  hides = false;
  /** The same, for the receipt alone. */
  receipts = 0;
  /** So far behind is the one of its machines that answers for the transfers. */
  lag = 0;
  /** So far behind is the machine that gets this question, where there are many behind one address. */
  behind: (method: string, tag?: unknown) => number = () => 0;
  /** It has seen nothing of the chain since then. */
  stands = Infinity;
  fails = false;
  down = false;
  asked: string[] = [];
  txs: EvmTx[] = [];
  lastSent = 0;
  /** Every hand-over of bytes, by their id. */
  readonly sent: Hex[] = [];
  readonly coins = new Map<string, bigint>();
  readonly native = new Map<string, bigint>();
  readonly code = new Set<string>();
  baseFee = 1_000_000_000n;
  tip = 0n;
  /** Other coins than the dollar, by their addresses. */
  readonly more = new Map<string, { decimals: number; held: Map<string, bigint> }>();
  /** Who may take how much of a coin from whom: `coin|from|by`. */
  readonly leaves = new Map<string, bigint>();
  /** What a transaction is that is no transfer. Null: it is one. */
  reads: (tx: { to: string; data: string; value: bigint }, from: string) => Deed | null = () => null;
  /** The wallet pays for what it sends. */
  charges = false;
  /** So many turns of Privy's account are over, or have been given to something. */
  private given = 0;
  /** So many of them went to something that isn't here. */
  elsewhere = 0;
  readonly token: string;

  readonly is: Ways;

  constructor(readonly chain: keyof typeof WAYS) {
    this.token = assetFor(chain).address.toLowerCase();
    this.is = { ...WAYS[chain] };
    this.mines = Math.max(2_000, this.is.blockMs);
  }

  /** Up to then its blocks have been looked at, and nothing more gets into them. */
  private made = 0;
  /** The wallet's next turn, by what is in blocks. */
  count = (from: string, until = now) => this.txs.filter((t) => t.from === from && t.nonce !== null && t.mined !== null && t.mined <= until).length;
  blockAt = (ms: number) => {
    const { slower: was, blockMs } = this.is;
    if (!was) return 50_000_000 + Math.floor((ms - BEGAN) / blockMs);
    return 50_000_000 + Math.floor((ms - was.until) / (ms < was.until ? was.blockMs : blockMs));
  };
  private timeOf = (block: number) => {
    const { slower: was, blockMs } = this.is;
    const since = block - 50_000_000;
    return was ? was.until + since * (since < 0 ? was.blockMs : blockMs) : BEGAN + since * blockMs;
  };

  tick() {
    for (;;) {
      const due = this.txs.find((t) => t.mined === null && this.mines !== null && t.at + this.mines <= now && (t.nonce === null || t.nonce === this.count(t.from)));
      if (!due) break;
      due.mined = Math.max(due.at + this.mines!, this.made, ...this.txs.filter((t) => t.from === due.from && t.mined !== null).map((t) => t.mined!));
      const has = this.coins.get(due.from) ?? 0n;
      const { deed } = due;
      if (deed) {
        const done = this.fails ? null : this.run([deed], due.mined, true)[0];
        due.ok = done !== null;
        due.marks = done ?? [];
        if (this.charges && due.nonce !== null) this.native.set(due.from, (this.native.get(due.from) ?? 0n) - deed.gas * (this.baseFee + this.tip));
      } else {
        due.ok = !this.fails && has >= due.amount;
        if (due.ok) {
          this.coins.set(due.from, has - due.amount);
          this.coins.set(due.to, (this.coins.get(due.to) ?? 0n) + due.amount);
        }
      }
      // What had the same turn is nowhere any more.
      if (due.nonce !== null) this.txs = this.txs.filter((t) => t === due || t.from !== due.from || t.nonce !== due.nonce);
    }
    this.made = now;
  }

  /** One after the other. What fails leaves nothing behind, and only for show none of them does. */
  private run(deeds: Deed[], mined: number, stays: boolean): (Mark[] | null)[] {
    const all = () => [this.coins, this.native, this.leaves, ...[...this.more.values()].map((coin) => coin.held)];
    const copies = () => all().map((m) => [...m]);
    const back = (was: [string, bigint][][]) => all().forEach((m, i) => (m.clear(), was[i].forEach(([k, v]) => m.set(k, v))));
    const before = copies();
    const done = deeds.map(({ does }) => {
      const was = copies();
      const marks = does(this, mined);
      if (!marks) back(was);
      return marks;
    });
    if (!stays) back(before);
    return done;
  }

  async answer(method: string, params: unknown[]): Promise<Said> {
    this.asked.push(method);
    if (this.down) return "drop";
    const seen = Math.min(now, this.stands) - (method === "eth_sendRawTransaction" ? 0 : this.behind(method, params[1]));
    const latest = this.blockAt(seen);
    const blockOf = (tag: unknown) => (typeof tag === "string" && tag.startsWith("0x") ? Number(tag) : latest);
    const isIn = (t: EvmTx) => t.mined !== null && t.mined <= seen;
    const isShown = (t: EvmTx) => (isIn(t) ? t.mined! + this.shows <= seen && latest - this.blockAt(t.mined!) <= this.is.ids : t.at <= seen && !this.hides);
    switch (method) {
      case "eth_chainId":
        return { result: toHex(CHAINS[this.chain].evmChainId!) };
      case "eth_blockNumber":
        return { result: toHex(this.asked.at(-2) === "eth_getLogs" ? this.blockAt(seen - this.lag) : latest) };
      case "eth_getBlockByNumber": {
        const n = blockOf(params[0]);
        if (n > latest) return { result: null };
        // What somebody else sent for the wallet stands under their own address and turn.
        const all = this.txs
          .filter((t) => params[1] && isIn(t) && t.mined! + this.shows <= seen && this.blockAt(t.mined!) === n)
          .map((t) => ({ hash: t.hash, from: t.nonce === null || t.carried ? t.token : t.from, nonce: toHex(t.nonce ?? 0) }));
        return { result: { number: toHex(n), timestamp: toHex(Math.floor(this.timeOf(n) / 1_000)), baseFeePerGas: toHex(this.baseFee), hash: word("0x1"), transactions: params[1] ? all : [strangers(n)] } };
      }
      case "eth_maxPriorityFeePerGas":
        return { result: toHex(this.tip) };
      case "eth_getBalance":
        return { result: toHex(this.native.get(String(params[0]).toLowerCase()) ?? 0n) };
      case "eth_simulateV1": {
        if (this.is.noTrials) return no("Method not found", -32_601);
        const [{ blockStateCalls }] = params as [{ blockStateCalls: { calls: { from: string; to: string; data: string; value?: string }[] }[] }];
        const { calls } = blockStateCalls[0];
        const deeds = calls.map(({ from, to, data, value }) => this.reads({ to: to.toLowerCase(), data, value: BigInt(value ?? 0) }, from.toLowerCase()) ?? { does: () => [], gas: 21_000n });
        const done = this.fails ? calls.map(() => null) : this.run(deeds, NaN, false);
        return { result: [{ calls: done.map((marks, i) => (marks ? { status: "0x1", gasUsed: toHex(deeds[i].gas), returnData: "0x", logs: marks } : { status: "0x0", gasUsed: toHex(deeds[i].gas), returnData: "0x", logs: [], error: { code: 3, message: "execution reverted" } })) }] };
      }
      case "eth_estimateGas": {
        const [{ from }] = params as [{ from: string }];
        return (this.native.get(from.toLowerCase()) ?? 0n) > 0n ? { result: toHex(60_000) } : no("insufficient funds for gas * price + value: balance 0");
      }
      case "eth_getTransactionCount": {
        const [address, tag] = params as [string, string];
        const from = address.toLowerCase();
        if (from === PAYS) return { result: toHex(this.elsewhere + this.txs.filter((t) => t.turn !== undefined && isIn(t)).length) };
        if (tag === "pending") {
          let n = this.count(from, seen);
          while (this.txs.some((t) => t.from === from && t.at <= seen && !isIn(t) && t.nonce === n)) n++;
          return { result: toHex(n) };
        }
        if (tag === "latest" || this.is.counts === "now") return { result: toHex(this.count(from, seen)) };
        if (blockOf(tag) > latest) return no("header not found");
        if (latest - blockOf(tag) > this.is.counts) return no(this.is.older);
        return { result: toHex(this.txs.filter((t) => t.from === from && t.nonce !== null && t.mined !== null && this.blockAt(t.mined) <= blockOf(tag)).length) };
      }
      case "eth_getCode":
        return { result: this.code.has(String(params[0]).toLowerCase()) ? "0xef0100" : "0x" };
      case "eth_call": {
        const [{ to, data }] = params as [{ to: string; data: string }];
        const coin = to.toLowerCase() === this.token ? { decimals: assetFor(this.chain).decimals, held: this.coins } : this.more.get(to.toLowerCase());
        if (!coin) return { result: "0x" };
        return { result: toHex(data.startsWith("0x313ce567") ? coin.decimals : (coin.held.get(`0x${data.slice(-40).toLowerCase()}`) ?? 0n), { size: 32 }) };
      }
      case "eth_getTransactionByHash": {
        const t = this.txs.find((x) => x.hash === params[0]);
        if (!t || !isShown(t)) return this.neverHeard();
        return { result: { hash: t.hash, from: t.nonce === null ? PAYS : t.from, nonce: toHex(t.turn ?? t.nonce!), blockNumber: isIn(t) ? toHex(this.blockAt(t.mined!)) : null } };
      }
      case "eth_getTransactionReceipt": {
        const t = this.txs.find((x) => x.hash === params[0]);
        if (!t || !isShown(t)) return this.neverHeard();
        if (!isIn(t) || t.mined! + this.receipts > seen) return { result: null };
        return { result: this.receiptOf(t) };
      }
      case "eth_getLogs": {
        const [q] = params as [{ address: string | string[]; topics: (Hex | Hex[] | null)[]; fromBlock: string; toBlock: string }];
        const [first, last] = [Number(q.fromBlock), Number(q.toBlock)];
        if (last - first + 1 > this.is.range) {
          const wide = no(`query exceeds max block range ${this.is.range}`, -32_602);
          return this.is.strict ? { all: wide } : wide;
        }
        if (this.is.ahead && last > this.blockAt(seen - this.lag)) return no(`${this.is.ahead}: requested ${last}`, -32_602);
        if (latest - first > this.is.logs) return no(this.is.older, -32_602);
        const these = [q.address].flat().map((a) => a.toLowerCase());
        const found = this.txs.filter((t) => t.ok && t.mined !== null && t.mined <= seen - this.lag && this.blockAt(t.mined) >= first && this.blockAt(t.mined) <= last);
        return { result: found.flatMap((t) => this.logsOf(t)).filter((l) => these.includes(l.address) && q.topics.every((want, i) => want === null || [want].flat().includes(l.topics[i]))) };
      }
      case "eth_sendRawTransaction":
        return this.take(params[0] as Hex);
      default:
        return no(`the method ${method} does not exist/is not available`, -32_601);
    }
  }

  receiptOf = (t: EvmTx) => ({ transactionHash: t.hash, status: t.ok ? "0x1" : "0x0", blockNumber: toHex(this.blockAt(t.mined!)), logs: t.ok ? this.logsOf(t) : [] });
  private neverHeard = (): Said => (this.is.unknown === "null" ? { result: null } : no(UNKNOWN_HERE, -32_602));
  private logsOf = (t: EvmTx) =>
    (t.marks ?? [moved(t.token, t.from, t.to, t.amount)]).map((mark, i) => ({ ...mark, blockNumber: toHex(this.blockAt(t.mined!)), transactionHash: t.hash, logIndex: toHex(i) }));

  private async take(raw: Hex): Promise<Said> {
    const hash = keccak256(raw);
    writtenFirst(hash, raw);
    this.sent.push(hash);
    this.lastSent = now;
    const how = next(this.sends);
    if (how === "gone") return "drop";
    if (how === "busy") return "busy";
    if (typeof how === "object" && "no" in how) {
      await sleep(how.after ?? 0);
      return no(how.no);
    }
    const t = parseTransaction(raw as TransactionSerialized);
    const from = (await recoverTransactionAddress({ serializedTransaction: raw as TransactionSerialized })).toLowerCase();
    const mined = this.count(from);
    const nonce = t.nonce ?? 0;
    if (this.txs.some((x) => x.hash === hash && x.mined === null)) return no("already known");
    if (nonce < mined) return no(`nonce too low: next nonce ${mined}, tx nonce ${nonce}`);
    if (this.is.inOrder && nonce > mined) return no(`nonce too high: address ${from}, tx: ${nonce} state: ${mined}`);
    if (this.txs.some((x) => x.from === from && x.mined === null && x.nonce === nonce)) return no("replacement transaction underpriced");
    if (t.maxFeePerGas! < this.baseFee) return no("max fee per gas less than block base fee");
    const value = t.value ?? 0n;
    if ((this.native.get(from) ?? 0n) < t.gas! * t.maxFeePerGas! + value) return no("insufficient funds for gas * price + value: balance 0, tx cost 1");
    const to = t.to!.toLowerCase();
    const deed = this.reads({ to, data: t.data ?? "0x", value }, from);
    this.txs.push({ hash, from, nonce, token: to, at: now, mined: null, ok: false, ...(deed ? { deed, to, amount: 0n } : { to: `0x${t.data!.slice(34, 74)}`, amount: BigInt(`0x${t.data!.slice(74, 138)}`) }) });
    return how === "lost" ? "drop" : how === "ok" ? { result: hash } : no(how.passedOn);
  }

  /** A transfer that nobody told us of: signed by hand somewhere else, or sent for the
   *  wallet by an account of Privy's (`nonce: null`). */
  byHand(from: string, to: string, amount: bigint, more: Partial<EvmTx> = {}): Hex {
    const hash = keccak256(toHex(`${from}${to}${amount}${++made}`));
    const turn = more.nonce === null ? this.given++ : undefined;
    this.txs.push({ hash, from: from.toLowerCase(), nonce: this.count(from.toLowerCase()), token: this.token, to: to.toLowerCase(), amount, at: now, mined: null, ok: false, turn, ...more });
    return hash;
  }
}

/** BNB's own public node, as it was measured 2027-01-02: the receipt of everything that is in a block, however old, and nothing
 *  else of the past. */
class Keeper implements Node {
  asked: string[] = [];
  down = false;
  /** What is older it has thrown away. */
  since = -Infinity;
  /** It has seen nothing of the chain since then. */
  stands = Infinity;
  constructor(private readonly of: Evm) {}
  tick = () => this.of.tick();
  answer(method: string, params: unknown[]): Said {
    this.asked.push(method);
    if (this.down) return "drop";
    const seen = Math.min(now, this.stands);
    const [first, last] = [this.of.blockAt(Math.max(this.since, 0)), this.of.blockAt(seen)];
    if (method === "eth_getTransactionCount") return params[1] === "latest" ? { result: toHex(this.of.count(String(params[0]).toLowerCase(), seen)) } : no("missing trie node", -32_000);
    if (method !== "eth_getTransactionReceipt") return no(`method ${method} in batch triggered rate limit`, -32_005);
    const t = this.of.txs.find((x) => x.hash === params[0]);
    if (t) return { result: t.mined !== null && t.mined >= this.since && t.mined <= seen ? this.of.receiptOf(t) : null };
    const block = Number(String(params[0]).replace(/^0x5e/, "0x"));
    return { result: strangers(block) === params[0] && block >= first && block <= last ? { transactionHash: params[0], status: "0x1", logs: [] } : null };
  }
}
export let keeper: Keeper;

/* ───────────── the server ───────────── */

interface Process {
  /** Stopped in the middle: nothing it still does reaches anybody. */
  dead: boolean;
  behind: (() => Promise<unknown>)[];
}
export const server = {
  /** Every statement and every question to a node so far, by all its processes. */
  steps: 0,
  /** The process that is about to take one of these stops before it. */
  dies: new Set<number>(),
  /** Done as it does. */
  died: () => {},
  deaths: 0,
  /** Each way to a node, and each way from a page. */
  slow: 15,
  /** Before each statement. */
  jitter: () => 0,
  /** Coins on our board, and ones that were launched here, by their addresses. */
  coins: { listed: [] as string[], launched: [] as string[] },
  /** What no route of ours may ever let out. */
  errors: [] as unknown[],
  /** Bytes that went out before they stood in the books. */
  early: [] as string[],
  signedIn: null as { id: string } | null,
};
function step() {
  const p = who.getStore()?.process;
  if (!p) return;
  if (!p.dead && server.dies.has(++server.steps)) {
    p.dead = true;
    server.deaths++;
    server.died();
  }
  if (p.dead) throw new Stopped();
}

export const db = new ImitationDb();
const keys = new Map<string, Promise<unknown>>();

/** Prisma takes no more than 64 bits for a BIGINT, whether it is to be written or looked for, and no date that is none. */
function fits(asked: unknown): void {
  if (typeof asked === "bigint" && BigInt.asIntN(64, asked) !== asked) throw new Error(`Could not convert argument value ${asked}`);
  if (asked instanceof Date && Number.isNaN(asked.getTime())) throw new Error("Provided Date object is invalid. Expected Date.");
  if (asked && typeof asked === "object") Object.values(asked).forEach(fits);
}
const tables = db as unknown as { model: (...of: unknown[]) => Record<string, (asked?: unknown) => Promise<unknown>> };
const model = tables.model.bind(db);
/** When a cash-out's row was last written, as Prisma puts it there (@updatedAt). */
const dated = (table: unknown, asked: unknown) =>
  table === "withdrawal" && typeof asked === "object" && asked && "data" in asked ? { ...asked, data: { updatedAt: new Date(), ...(asked.data as object) } } : asked;
tables.model = (...of) => Object.fromEntries(Object.entries(model(...of)).map(([name, work]) => [name, async (asked?: unknown) => (fits(asked), work(dated(of[0], asked)))]));

interface Coins {
  findFirst: (q: { where: Record<string, { in: string[] }> }) => Promise<unknown>;
}
const client = db.client() as unknown as {
  withdrawal: { create: (q: { data: Record<string, unknown> }) => Promise<unknown> };
  wallet: { create: (q: { data: object }) => Promise<unknown> };
  crossChainIntent: { create: (q: { data: object }) => Promise<unknown> };
  user: { findUnique: () => Promise<null> };
  marketToken: Coins;
  tokenLaunch: Coins;
};
const coins = (of: keyof typeof server.coins, column: string): Coins => ({
  findFirst: async ({ where }) => {
    await db.turn();
    return server.coins[of].some((one) => where[column].in.includes(one)) ? { id: "a-coin" } : null;
  },
});
// Nobody brought them here.
client.user = { findUnique: async () => null };
client.marketToken = coins("listed", "tokenAddress");
client.tokenLaunch = coins("launched", "mint");
const create = client.withdrawal.create;
/** The table's unique column, and what the database fills in. Its clock is ours: the
 *  imitation's own moves on with each row that was ever made. */
client.withdrawal.create = async ({ data }) => {
  const key = String(data.idempotencyKey);
  // A second one waits for the first to be written, or not.
  const first = keys.get(key);
  if (first) {
    step();
    if (await first.then(() => true, () => false)) {
      throw new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "imitation", meta: { target: ["idempotencyKey"] } });
    }
  }
  const empty = { destinationAta: null, payload: null, builtMessageHash: null, lastValidBlockHeight: null, txId: null, lockTransferId: null, settleTransferId: null, failureCode: null, terminalAt: null, createdAt: new Date() };
  const writing = create({ data: { ...empty, ...data } });
  keys.set(key, writing);
  return writing;
};
const order = client.crossChainIntent.create;
client.crossChainIntent.create = ({ data }) => order({ data: { createdAt: new Date(), ...data } });
(globalThis as { prisma?: unknown }).prisma = client;

/** What the server sends has to stand on its row already, with the dollars for it, and the
 *  row is open. Or closed on proof from the chain: then nothing comes of these bytes. And
 *  nobody else sends any of them. */
function writtenFirst(txId: string, bytes: string) {
  const ok = db
    .rows("withdrawal", { txId })
    .filter((row) => row.state === "SUBMITTED" || row.state === "CONFIRMED" || ["TX_DROPPED", "TX_REVERTED"].includes(String(row.failureCode)))
    .some((row) => String(row.payload).includes(bytes) && db.rows("ledgerTransfer", { idempotencyKey: `wlock:${row.id}` }).length === 1);
  const sale = db.rows("crossChainIntent").find((row) => (row.quote as { sent?: { raws: string[] } }).sent?.raws.includes(bytes));
  // Nor a sale whose owner was told that nobody takes it.
  if (sale?.failureCode === "BROADCAST_REJECTED" || (!sale && !ok)) server.early.push(`${txId}${sale ? ` of ${String(sale.id)}, ${String(sale.state)},` : ""}`);
}

class Reply {
  constructor(
    readonly body: unknown,
    readonly status = 200
  ) {}
  static json = (body: unknown, init?: { status?: number }) => new Reply(JSON.parse(JSON.stringify(body)), init?.status);
}
const stand = (id: string, exports: unknown) => {
  const at = load.resolve(id);
  load.cache[at] = { id: at, filename: at, loaded: true, exports } as unknown as NodeJS.Module;
};
stand("server-only", {});
stand("next/server", { NextResponse: Reply, after: (work: () => Promise<unknown>) => void who.getStore()?.process?.behind.push(work) });
stand("@/lib/auth", { getCurrentUser: async () => server.signedIn });
stand("@/lib/ledger/reconcile", { solvencyBlock: async () => null }); // reads all books in plain SQL
// What useWithdraw.ts has around it in the app.
stand("@/lib/privy/PrivyAppProvider", { usePrivySnapshot: () => who.getStore()!.page!.snapshot(), useSigmaSessionWallet: () => ({ address: null }) });
stand("@/lib/ledger/useLedgerBalance", { ledgerMoved: () => who.getStore()!.page!.moved++ });
stand("@/lib/ui/toast", { toast: (words: string) => who.getStore()!.page!.hears(words) });

const loud = process.env.LOUD === "1";
if (!loud) console.log = console.info = console.warn = console.error = () => {};

type Route = { POST: (req: unknown, ctx: { params: Promise<{ id: string }> }) => Promise<Reply> };
const ROUTES = {
  build: load("@/app/api/withdrawals/route") as Route,
  open: load("@/app/api/withdrawals/open/route") as Route,
  status: load("@/app/api/withdrawals/[id]/route") as Route,
  submit: load("@/app/api/withdrawals/[id]/submit/route") as Route,
  balance: { POST: (load("@/app/api/ledger/balance/route") as { GET: () => Promise<Reply> }).GET } as Route,
};
export const settlement = load("@/lib/execution/withdrawalSettlement") as typeof import("@/lib/execution/withdrawalSettlement");
const follow = load("@/lib/execution/advanceWithdrawal") as typeof import("@/lib/execution/advanceWithdrawal");
export const own = load("@/lib/execution/ownCashOuts") as typeof import("@/lib/execution/ownCashOuts");
const { postTransfer } = load("@/lib/ledger/postTransfer") as typeof import("@/lib/ledger/postTransfer");
const { externalWorldAccount, userAccount } = load("@/lib/ledger/accounts") as typeof import("@/lib/ledger/accounts");
const { Connection } = load("@solana/web3.js") as typeof import("@solana/web3.js");
const { useWithdraw } = load("@/lib/execution/useWithdraw") as typeof import("@/lib/execution/useWithdraw");
const { createElement } = load("react") as typeof import("react");
const { renderToString } = load("react-dom/server") as typeof import("react-dom/server");

/** A process of the server does this, and what it puts off until its answer is out. Null:
 *  it died over it. */
export async function asServer<T>(work: () => Promise<T>): Promise<T | null> {
  const process: Process = { dead: false, behind: [] };
  return who.run({ process }, async () => {
    // No process lives longer than this (maxDuration).
    setTimeout(() => (process.dead = true), 60_000);
    let out: T | null = null;
    try {
      out = await work();
    } catch (e) {
      if (!process.dead) server.errors.push(e);
      return null;
    }
    if (process.dead) return null;
    for (const behind of process.behind) {
      void behind().catch((e) => {
        if (!process.dead) server.errors.push(e);
      });
    }
    return out;
  });
}

/** One request, as it comes in. Null: nobody answers. */
export function serve(path: string, body?: unknown): Promise<Reply | null> {
  const [, , what, id, submit] = path.split("/");
  const order = ["quote", "sell"].includes(id) ? id : submit ? "[id]/submit" : "[id]";
  const route = what === "intents" ? (load(`@/app/api/intents/${order}/route`) as Route) : !id ? ROUTES.build : submit ? ROUTES.submit : id === "open" || id === "balance" ? ROUTES[id] : ROUTES.status;
  const json = async () => {
    if (body === undefined) throw new Error("no body");
    return JSON.parse(JSON.stringify(body)) as unknown;
  };
  return asServer(() => route.POST({ json, url: `http://sigma.test${path}`, headers: new Headers() }, { params: Promise.resolve({ id }) }));
}

/** The timer's job (scripts/intent-watcher.ts), once over everything. */
export async function watcher() {
  const prisma = client as unknown as { withdrawal: { findMany: (q: object) => Promise<Parameters<typeof follow.sweepWithdrawal>[0][]> } };
  await asServer(async () => {
    const node = new Connection(process.env.SOLANA_MAINNET_RPC_URL!, { commitment: "confirmed", disableRetryOnRateLimit: true });
    // One that throws is looked at again the next time round.
    for (const w of await prisma.withdrawal.findMany({ where: { state: "SIGNING", quoteExpiresAt: { lt: new Date() } } })) await follow.sweepWithdrawal(w, node).catch(() => {});
    for (const w of await prisma.withdrawal.findMany({ where: { state: "SUBMITTED" } })) await follow.confirmWithdrawal(w, node).catch(() => {});
  });
}

/** No process of it does anything more for so long. */
export async function noServer(ms: number) {
  server.dies = new Set(Array.from({ length: 1_000 }, (_, i) => server.steps + 1 + i));
  await sleep(ms);
  server.dies = new Set();
}

/* ───────────── somebody, and their devices ───────────── */

export const ME = "somebody";
export const solKey = Keypair.generate();
export const evmKey = privateKeyToAccount(generatePrivateKey());
const mine = { sol: solKey, evm: evmKey };
/** Somebody whose wallet it is not. */
export const stranger: typeof mine = { sol: Keypair.generate(), evm: privateKeyToAccount(generatePrivateKey()) };
/** What a wallet makes of what was built. */
export const sign = {
  solana(built: string, key = solKey): string {
    const tx = VersionedTransaction.deserialize(Buffer.from(built.replace(/^0x/, ""), "hex"));
    tx.signatures[0] = nacl.sign.detached(tx.message.serialize(), key.secretKey);
    return `0x${Buffer.from(tx.serialize()).toString("hex")}`;
  },
  /** By hand: the page's own way is quietSend.ts. */
  evm(built: string, nonce = 0, key = evmKey): Promise<Hex> {
    const { to, data, value, chainId } = JSON.parse(built) as EvmCall;
    return key.signTransaction({ type: "eip1559", chainId, to, data, value: BigInt(value), nonce, gas: 60_000n, maxFeePerGas: 3_000_000_000n, maxPriorityFeePerGas: 0n });
  },
};
/** Whom it goes to. */
export const THEM = Keypair.generate().publicKey.toBase58();
export const THEM_EVM = privateKeyToAccount(generatePrivateKey()).address;
export const START_USD = 100;

const EVMS = Object.keys(WAYS) as (keyof typeof WAYS)[];
export const net = {} as { solana: Solana } & Record<keyof typeof WAYS, Evm>;
export type On = keyof typeof net;

let seeded = 0;
/** Everything as it was: $100 in the wallet on that network, and in the books. */
export async function fresh(on: On, more: { usd?: number; books?: number } = {}) {
  const there = more.usd ?? START_USD;
  seeded = more.books ?? there;
  db.reset();
  db.turn = async () => {
    const wait = server.jitter();
    if (wait > 0) await sleep(wait);
    step();
  };
  keys.clear();
  Object.assign(server, { steps: 0, dies: new Set(), died: () => {}, deaths: 0, slow: 15, jitter: () => 0, coins: { listed: [], launched: [] }, errors: [], early: [], signedIn: { id: ME } });
  net.solana = new Solana(solKey.publicKey, on === "solana" ? there : 0);
  for (const chain of EVMS) net[chain] = new Evm(chain);
  for (const [name, node] of Object.entries(net)) nodes[`${name}.node`] = node;
  nodes["bsc-dataseed.bnbchain.org"] = keeper = new Keeper(net.bsc);
  await endow(ME, mine, on, there, seeded);
}
async function endow(userId: string, keys: typeof mine, on: On, there: number, books: number) {
  const evms = EVMS.map((chain) => net[chain]);
  const address = keys.evm.address.toLowerCase();
  for (const evm of evms) {
    evm.native.set(address, 10n ** 18n);
    evm.coins.set(address, evm.chain === on ? BigInt(there) * 10n ** BigInt(assetFor(evm.chain).decimals) : 0n);
  }
  const wallet = (chain: SigmaChain, address: string) => client.wallet.create({ data: { userId, caip2: caip2For(chain), address, provider: "PRIVY_EMBEDDED", isPrimary: true } });
  await wallet("solana", keys.sol.publicKey.toBase58());
  for (const evm of evms) await wallet(evm.chain, address);
  await postTransfer({
    kind: "SEED",
    idempotencyKey: `seed:${userId}`,
    legs: [
      { accountId: await userAccount(userId, "USER_AVAILABLE"), direction: "DEBIT", amountMicroUsd: BigInt(books) * 1_000_000n },
      { accountId: await externalWorldAccount(on), direction: "CREDIT", amountMicroUsd: BigInt(books) * 1_000_000n },
    ],
  });
}
/** They have a second account, with as much in it. */
export async function secondAccount(on: On): Promise<{ id: string; keys: typeof mine }> {
  if (on === "solana") net.solana.fund(stranger.sol.publicKey, START_USD);
  await endow("second", stranger, on, START_USD, START_USD);
  seeded += START_USD;
  return { id: "second", keys: stranger };
}

/** They have another wallet on that network, with as much in it. */
export async function anotherWallet(on: Exclude<On, "solana">): Promise<string> {
  const address = stranger.evm.address.toLowerCase();
  net[on].coins.set(address, BigInt(START_USD) * 10n ** BigInt(assetFor(on).decimals));
  await client.wallet.create({ data: { userId: ME, caip2: caip2For(on), address, provider: "PRIVY_EMBEDDED", isPrimary: false } });
  return address;
}

/** An order of theirs from twenty minutes ago, which nobody has signed. */
export const leftOrder = () =>
  client.crossChainIntent.create({
    data: {
      id: "an-order", userId: ME, state: "SIGNING", provider: "RELAY", idempotencyKey: "an-order", notionalMicroUsd: 5_000_000n, quote: {},
      sellCaip2: caip2For("solana"), sellToken: USDC.toBase58(), sellDecimals: 6, sellRaw: 5_000_000n,
      buyCaip2: caip2For("robinhood"), buyToken: `0x${"ab".repeat(20)}`, buyDecimals: 18, buyMinRaw: 1n,
      createdAt: new Date(now - 20 * 60_000), quoteExpiresAt: new Date(now - 18 * 60_000),
    },
  });

/** Somebody puts the books right by hand. */
export const givenBackByHand = async (id: string) =>
  postTransfer({
    kind: "WITHDRAWAL_RELEASE",
    idempotencyKey: `wunlock:${id}`,
    legs: [
      { accountId: await userAccount(ME, "USER_LOCKED"), direction: "CREDIT", amountMicroUsd: 5_000_000n },
      { accountId: await userAccount(ME, "USER_AVAILABLE"), direction: "DEBIT", amountMicroUsd: 5_000_000n },
    ],
  });

const micro = (raw: bigint, on: On) => raw / 10n ** BigInt(assetFor(on).decimals - 6);
const usd = (n: bigint) => Number(n) / 1e6;
/** What is so, on chain and in the books, in dollars. */
export function truth(on: On) {
  net[on].tick();
  return {
    /** What they got. */
    arrived: usd(micro(on === "solana" ? net.solana.held(THEM) : (net[on].coins.get(THEM_EVM.toLowerCase()) ?? 0n), on)),
    /** What the books say has left. */
    left: seeded + usd(db.balance({ kind: "EXTERNAL_WORLD" })),
    held: usd(db.balance({ kind: "USER_LOCKED" })),
    free: usd(db.balance({ kind: "USER_AVAILABLE" })),
    wrong: [...db.faults(), ...server.early.map((id) => `${id} went out before it was written down`), ...server.errors.map((e) => `a route let out ${String(e)}`)],
    rows: db.rows("withdrawal").map((r) => `${String(r.state)}${r.failureCode ? ` ${String(r.failureCode)}` : ""}`),
  };
}

class Kept extends Map<string, string> {
  getItem = (key: string) => this.get(key) ?? null;
  setItem = (key: string, v: string) => void this.set(key, v);
  removeItem = (key: string) => void this.delete(key);
  key = (i: number) => [...this.keys()][i] ?? null;
  get length() {
    return this.size;
  }
}
export class Device {
  offline = false;
  /** False: the browser stores nothing for a page. */
  stores = true;
  /** What its owner was told, in order: "?" says neither. */
  readonly heard: ("sent" | "not sent" | "?")[] = [];
  readonly kept = new Kept();
}
Object.defineProperty(globalThis, "window", {
  configurable: true,
  get: () => {
    const page = who.getStore()?.page;
    return (
      page && {
        get localStorage() {
          if (!page.device.stores) throw new Error("The operation is insecure.");
          return page.device.kept;
        },
        dispatchEvent: () => ++page.moved > 0,
      }
    );
  },
});
Object.defineProperty(globalThis, "navigator", { configurable: true, get: () => ({ onLine: !who.getStore()?.page?.device.offline }) });

/** What becomes of one request of a page's: it arrives and is answered · never arrives ·
 *  arrives, and the answer is lost · a gateway answers for the server. */
export type Line = "ok" | "lost" | "deaf" | "gateway";

/** A page of the app, with its own copy of everything it keeps in memory. */
export class Page {
  open = true;
  /** Whoever slid it still has its screen open. */
  here = true;
  line: (n: number, path: string) => Line = () => "ok";
  posts = 0;
  readonly news: string[] = [];
  moved = 0;
  readonly phases: string[] = [];
  /** It is closed at the so-maniest thing it does, or hears back. */
  closes = Infinity;
  did = 0;
  /** The phone is locked until then: what comes back meanwhile waits for it. */
  wakes = 0;
  /** What the wallet does before it signs. */
  wallet: () => Promise<unknown> = async () => {};
  /** It isn't loaded. */
  noWallet = false;
  /** Of whoever it is signed in as by now. */
  keys = mine;
  /** Where Sigma pays the network: signed and sent in one by somebody else. */
  sponsor: ((call: EvmCall) => Promise<Hex>) | null = null;
  signed = 0;
  private readonly attempt: typeof import("@/lib/execution/cashOutAttempt");
  private readonly quiet: typeof import("@/lib/privy/quietSend");
  private readonly balance: typeof import("@/lib/ledger/useLedgerBalance");

  constructor(
    readonly device = new Device(),
    readonly owner = "me"
  ) {
    const copyOf = <T,>(id: string): T => {
      const at = load.resolve(id);
      const was = load.cache[at];
      delete load.cache[at];
      const it = load(id) as T;
      // Node lists all that a file has loaded, and would keep the copy of every page there ever was.
      const all = load.cache[at]!.parent!.children;
      all.splice(all.indexOf(load.cache[at]!), 1);
      if (was) load.cache[at] = was;
      return it;
    };
    this.attempt = copyOf("@/lib/execution/cashOutAttempt");
    this.quiet = copyOf("@/lib/privy/quietSend");
    this.balance = copyOf("@/lib/ledger/useLedgerBalance");
  }

  /** Nothing goes on in a page that is closed. */
  private async alive() {
    if (++this.did >= this.closes) this.open = false;
    this.does(this.did);
    while (Date.now() < this.wakes) await sleep(this.wakes - Date.now());
    if (!this.open) await never();
  }
  /** Told of each of them. */
  does: (n: number) => void = () => {};
  private async on<T>(work: () => Promise<T>): Promise<T> {
    await this.alive();
    try {
      return await work();
    } finally {
      await this.alive();
    }
  }

  async post(path: string, body?: object): Promise<CashOutSaid | null> {
    const how = this.line(++this.posts, path);
    await sleep(30);
    if (how === "lost" || this.device.offline) throw new TypeError("Failed to fetch");
    const late = sleep(25_000).then(() => null);
    const said = await Promise.race([who.run({}, () => serve(path, body)), late]);
    await sleep(30);
    if (how === "gateway") return null;
    if (how === "deaf" || !said) throw new TypeError("Failed to fetch");
    return said.body as CashOutSaid;
  }

  /** Privy's list of them, as PrivySdkHost hands it on: the one connected last comes first,
   *  and nothing says which Solana one was made by Privy. */
  private linked(): PrivyLinkedWallet[] {
    if (this.noWallet) return [];
    return [
      { address: `0x${"cd".repeat(20)}`, chainType: "ethereum", privyWalletId: null, walletClientType: "metamask" },
      { address: this.keys.sol.publicKey.toBase58(), chainType: "solana", privyWalletId: null },
      { address: this.keys.evm.address, chainType: "ethereum", privyWalletId: null, walletClientType: "privy" },
    ];
  }

  /** As much of Privy as a cash-out needs, as the app has it (PrivyAppProvider.tsx). */
  snapshot() {
    const url = (chainId: number) => `http://${EVMS.find((c) => CHAINS[c].evmChainId === chainId)}.node`;
    return {
      linkedWallets: this.linked(),
      signSolanaTransaction: ({ transaction, address }: { transaction: Uint8Array; address: string }) =>
        this.on(async (): Promise<Uint8Array> => {
          if (this.noWallet || address !== this.keys.sol.publicKey.toBase58()) throw new Error(`SOLANA_WALLET_NOT_FOUND:${address}`);
          await this.wallet();
          this.signed++;
          return Buffer.from(sign.solana(Buffer.from(transaction).toString("hex"), this.keys.sol).slice(2), "hex");
        }),
      signEvmEoaTransaction: <T,>({ evmChainId, address, to, data, value }: EvmEoaSignArgs, hand: (signed: Signed) => Promise<T>) =>
        this.on(async () => {
          const { evm } = this.keys;
          if (address !== evm.address) throw new Error(`it has no wallet ${address}`);
          return this.quiet.signQuietly(
            { chainId: evmChainId, from: evm.address, to, data, value },
            {
              network: this.quiet.networkAt(url(evmChainId)),
              sign: async (t) => {
                await this.wallet();
                this.signed++;
                return evm.signTransaction({
                  type: "eip1559",
                  chainId: t.chainId,
                  to: t.to,
                  data: t.data,
                  value: BigInt(t.value),
                  nonce: Number(t.nonce),
                  gas: BigInt(t.gas),
                  maxFeePerGas: BigInt(t.maxFeePerGas),
                  maxPriorityFeePerGas: BigInt(t.maxPriorityFeePerGas),
                });
              },
            },
            hand
          );
        }),
    };
  }

  /** It says something at the foot of the screen. */
  hears(words: string) {
    this.news.push(words);
    this.device.heard.push(/^You sent | is still on its way\./.test(words) ? "sent" : "not sent");
  }

  private hands(): Hands {
    return {
      post: (path, body) => this.on(() => this.post(path, body)),
      offline: () => this.device.offline,
      wallets: (chain) => this.attempt.walletsOn(chain, this.linked()),
      signSolana: async (built) => {
        const transaction = Buffer.from(built.slice(2), "hex");
        const address = VersionedTransaction.deserialize(transaction).message.staticAccountKeys[0].toBase58();
        return `0x${Buffer.from(await this.snapshot().signSolanaTransaction({ transaction, address })).toString("hex")}`;
      },
      signEvm: async ({ chainId, to, data, value }, hand) => {
        if (this.noWallet) throw new Error("NO_EVM_WALLET");
        return this.snapshot().signEvmEoaTransaction({ evmChainId: chainId, address: this.keys.evm.address, to, data, value: BigInt(value) }, ({ raw }) => hand(raw));
      },
      ...(this.sponsor ? { sendEvm: (call: EvmCall) => this.on(() => this.sponsor!(call)) } : {}),
      here: () => this.here,
      say: (words) => this.hears(words),
      moved: () => void this.moved++,
      sleep: (ms) => this.on(() => sleep(ms)),
    };
  }

  /** The slide. */
  async slide(wish: Partial<CashOutWish> & { on?: On } = {}) {
    const chain = wish.on ?? "solana";
    const whole = { chain, destination: wish.destination ?? (chain === "solana" ? THEM : THEM_EVM), amountMicroUsd: wish.amountMicroUsd ?? "5000000" };
    const end = await who.run({ page: this }, () => this.attempt.cashOut(this.owner, whole, this.hands(), (phase) => this.phases.push(phase)));
    const neither = !end.ok && ["OFFLINE", "NO_ANSWER", "UNAUTHENTICATED", "EARLIER_ONE_UNCLEAR"].includes(end.error);
    if (this.here) this.device.heard.push(end.ok || ["SENT_ALREADY", "STILL_ON_ITS_WAY"].includes(end.error) ? "sent" : neither ? "?" : "not sent");
    return end;
  }
  /** The same through the hook that the screens use (useWithdraw.ts), on a real screen of React's. */
  slideByHook(on: On): Promise<WithdrawResult> {
    return who.run({ page: this }, () => {
      let hook!: ReturnType<typeof useWithdraw>;
      renderToString(createElement(() => ((hook = useWithdraw()), null)));
      return hook.withdraw({ chain: on, destination: on === "solana" ? THEM : THEM_EVM, amountMicroUsd: "5000000" });
    });
  }
  /** It shows their balance, by the hook that every figure of it is read with (useLedgerBalance.ts). */
  showsBalance(): Promise<void> {
    return who.run({ page: this }, () => {
      let hook!: ReturnType<typeof this.balance.useLedgerBalance>;
      renderToString(createElement(() => ((hook = this.balance.useLedgerBalance()), null)));
      return hook.refresh();
    });
  }
  /** What a page does as it opens. */
  takeUp() {
    who.run({ page: this }, () => this.attempt.takeUpCashOuts(this.owner, this.hands()));
  }
}
