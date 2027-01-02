// An order ends once, with the right dollars, however rudely it is interrupted.
//
// Runs the real order and ledger code (advanceIntent, settlement, postTransfer,
// deposits) on an imitation of the database and of Solana. Every story below is
// played
//   · once, undisturbed;
//   · once for every statement it makes, with the process dying right before
//     that statement and a fresh one starting over;
//   · many times with two callers at once, their statements shuffled.
// After each, the balances must be exactly the story's, and a closed order may
// never still be holding dollars, not even in the moment after a crash.
//
// Run: npx tsx src/lib/execution/orderBooks.check.ts

import { createHash, randomBytes } from "node:crypto";
import {
  Keypair,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  type Connection,
  type VersionedTransactionResponse,
} from "@solana/web3.js";
import bs58 from "bs58";
import type { CrossChainIntent } from "@prisma/client";
import { ImitationDb, Stopped } from "@/lib/ledger/imitation";

const db = new ImitationDb();
(globalThis as unknown as { prisma: unknown }).prisma = db.client();
console.log = ((say) => (...a: unknown[]) => (String(a[0]).startsWith("[") ? undefined : say(...a)))(console.log);
console.warn = () => {};
console.error = () => {};

const USER = "user-1";
const WALLET = Keypair.generate().publicKey;
const TREASURY = Keypair.generate().publicKey.toBase58();
const STOCK = "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh";
const SOL = "So11111111111111111111111111111111111111112";
const usd = (n: number) => BigInt(Math.round(n * 1_000_000));

/* ───────────── a pretend Solana ───────────── */

type Landed = {
  tx: VersionedTransactionResponse;
  height: number;
  failed: boolean;
  final: boolean;
  /** In a format web3.js cannot read. */
  newer: boolean;
};
/** Every tenth slot stays empty, so heights and slots drift apart as they do. */
const slotOf = (height: number) => 5_000 + height + Math.floor(height / 10);

const chain = {
  height: 1_000,
  /** How many blocks the node that knows the history is behind the other one. */
  behind: 0,
  down: false,
  /** Transactions read so far. */
  reads: 0,
  landed: new Map<string, Landed>(),
  rpcEndpoint: "https://rpc.imitation/",
  async asked() {
    await db.turn();
    if (this.down) throw new Error("endpoint gone");
  },
  seen(signature: string) {
    const l = this.landed.get(signature);
    return l && l.height <= this.height - this.behind ? l : null;
  },
  async getEpochInfo() {
    await this.asked();
    return { blockHeight: this.height, absoluteSlot: slotOf(this.height) };
  },
  /** It has every block there ever was. */
  async getFirstAvailableBlock() {
    await this.asked();
    return 0;
  },
  async getSignatureStatuses(signatures: string[]) {
    await this.asked();
    return {
      context: { slot: slotOf(this.height - this.behind) },
      value: signatures.map((s) => {
        const l = this.seen(s);
        if (!l) return null;
        return {
          slot: slotOf(l.height),
          confirmations: l.final ? null : 1,
          err: l.failed ? { InstructionError: [0, { Custom: 6001 }] } : null,
          confirmationStatus: l.final ? "finalized" : "confirmed",
        };
      }),
    };
  },
  async getTransaction(signature: string) {
    await this.asked();
    this.reads++;
    const l = this.seen(signature);
    if (l?.newer) throw Object.assign(new Error("Transaction version (1) is not supported"), { code: -32015 });
    return l?.tx ?? null;
  },
  async getSignaturesForAddress(_: PublicKey, o: { minContextSlot?: number; until?: string } = {}) {
    await this.asked();
    if ((o.minContextSlot ?? 0) > slotOf(this.height - this.behind)) {
      throw Object.assign(new Error("Minimum context slot has not been reached"), { code: -32016 });
    }
    const newest = [...this.landed.keys()].reverse().filter((s) => this.seen(s));
    return newest.slice(0, o.until ? newest.indexOf(o.until) : undefined).map((signature) => ({
      signature,
      slot: slotOf(this.landed.get(signature)!.height),
      err: null,
      blockTime: Math.floor(Date.now() / 1000),
    }));
  },
};
const connection = chain as unknown as Connection;

/** What Relay answers about a bridge order in these stories. */
let relaySays = "pending";
globalThis.fetch = (async (url: string, init?: { body?: string }) => {
  await db.turn();
  if (url === chain.rpcEndpoint) {
    // The node's own JSON, which has every version.
    const { params } = JSON.parse(init!.body!) as { params: [string, { maxSupportedTransactionVersion: number }] };
    const tx = params[1].maxSupportedTransactionVersion > 0 ? chain.seen(params[0])?.tx : undefined;
    const accountKeys = tx?.transaction.message.staticAccountKeys.map((k) => k.toBase58());
    return new Response(
      JSON.stringify({ result: tx ? { slot: tx.slot, version: 1, meta: tx.meta, transaction: { message: { accountKeys } } } : null })
    );
  }
  // "gave up": it failed, and could not be returned. "failure" alone is on its way back.
  const gaveUp = relaySays === "gave up";
  const body = { status: gaveUp ? "failure" : relaySays, refundFailReason: gaveUp ? "INSUFFICIENT_FUNDS" : null, txHashes: relaySays === "success" ? ["0xdestination"] : [] };
  return new Response(JSON.stringify(body), { status: String(url).includes("/intents/status/v3?requestId=") ? 200 : 404 });
}) as unknown as typeof fetch;

/** A transaction of this wallet that touches these token accounts, by number. */
function build(accounts: PublicKey[]) {
  const message = new TransactionMessage({
    payerKey: WALLET,
    recentBlockhash: Keypair.generate().publicKey.toBase58(),
    instructions: [
      new TransactionInstruction({
        programId: Keypair.generate().publicKey,
        keys: accounts.map((pubkey) => ({ pubkey, isSigner: false, isWritable: true })),
        data: Buffer.alloc(0),
      }),
    ],
  }).compileToV0Message();
  return { message, hash: createHash("sha256").update(message.serialize()).digest("hex") };
}

type Moved = { account: PublicKey; mint: string; from: bigint; to: bigint };
function land(
  built: ReturnType<typeof build>,
  moved: Moved[],
  o: { failed?: boolean; lamports?: bigint; height?: number; final?: boolean; newer?: boolean } = {}
): string {
  const height = o.height ?? chain.height;
  const signature = bs58.encode(randomBytes(64));
  const keys = built.message.staticAccountKeys;
  const balances = (side: "from" | "to") =>
    moved.map((m) => ({
      accountIndex: keys.findIndex((k) => k.equals(m.account)),
      mint: m.mint,
      owner: WALLET.toBase58(),
      uiTokenAmount: { amount: String(o.failed ? m.from : m[side]), decimals: 6, uiAmount: null },
    }));
  const tx = {
    slot: slotOf(height),
    blockTime: Math.floor(Date.now() / 1000),
    transaction: { message: built.message, signatures: [signature] },
    meta: {
      err: o.failed ? { InstructionError: [0, { Custom: 6001 }] } : null,
      fee: 5_000,
      preBalances: keys.map((_, i) => (i === 0 ? 50_000_000 : 2_039_280)),
      postBalances: keys.map((_, i) => (i === 0 ? 50_000_000 - 5_000 + Number(o.lamports ?? 0n) : 2_039_280)),
      preTokenBalances: balances("from"),
      postTokenBalances: balances("to"),
      loadedAddresses: { writable: [], readonly: [] },
    },
  } as unknown as VersionedTransactionResponse;
  chain.landed.set(signature, { tx, height, failed: !!o.failed, final: !!o.final, newer: !!o.newer });
  return signature;
}

/* ───────────── the check itself ───────────── */

let passed = 0;
const failed: string[] = [];
function check(what: string, wrong: string[]) {
  if (wrong.length === 0) passed++;
  else failed.push(`${what}: ${wrong[0]}`);
  console.log(`${wrong.length === 0 ? "  ok  " : "  FAIL"} ${what}${wrong.length ? `: ${wrong[0]}` : ""}`);
}

const CLOSED = ["FILLED", "PARTIAL", "REFUNDED", "EXPIRED", "FAILED"];
/** The promise that holds even in the moment after a crash. */
function never(): string[] {
  const out = db.faults();
  for (const o of db.rows("crossChainIntent")) {
    const key = (k: string) => db.rows("ledgerTransfer", { idempotencyKey: `${k}:${o.id}` }).length > 0;
    if (CLOSED.includes(String(o.state)) && key("lock") && !key("unlock")) {
      out.push(`${o.state} and its dollars are still reserved`);
    }
    if (!CLOSED.includes(String(o.state)) && key("unlock")) out.push(`${o.state} and already paid out`);
  }
  return out;
}

async function main() {
  const { advanceIntent, bringUpToDate, catchUp, sweepIntent } = await import("./advanceIntent");
  const { lockForIntent } = await import("./settlement");
  const { postTransfer } = await import("@/lib/ledger/postTransfer");
  const { externalWorldAccount, userAccount } = await import("@/lib/ledger/accounts");
  const { creditSolanaArrivals, finalizePendingSolana, ledgerAccountOf, readLanded } = await import("@/lib/ledger/solanaArrivals");
  const { chainHead } = await import("./landedScan");
  const { creditDepositPending, finalizeDeposit } = await import("@/lib/ledger/deposits");
  const { caip2For } = await import("@/lib/wallets/chains");
  const { assetFor } = await import("@/lib/ledger/assets");

  const client = db.client() as unknown as typeof import("@/lib/prisma").prisma;
  const SOLANA = caip2For("solana");
  const USDC = assetFor("solana").address;
  const dollars = new PublicKey(ledgerAccountOf(USDC, WALLET.toBase58()));
  const shares = new PublicKey(ledgerAccountOf(STOCK, WALLET.toBase58()));

  let placed = 0;
  /** An order as the quote route leaves it, its dollars reserved. */
  async function place(over: Record<string, unknown>, reserve = true): Promise<string> {
    const { id } = await client.crossChainIntent.create({
      data: {
        userId: USER,
        state: "SIGNING",
        provider: "RELAY",
        sellCaip2: SOLANA,
        sellToken: USDC,
        sellDecimals: 6,
        sellRaw: usd(10),
        notionalMicroUsd: usd(10),
        feeMicroUsd: usd(0.07),
        buyCaip2: SOLANA,
        buyToken: STOCK,
        buyDecimals: 8,
        buyMinRaw: 5_000_000n,
        providerOrderId: `req-${placed}`,
        quote: {},
        quoteExpiresAt: new Date(Date.now() - 1_000),
        lastValidBlockHeight: 1_150n,
        idempotencyKey: `order-${++placed}`,
        ...over,
        ...(reserve ? { state: "SIGNING" } : {}),
      } as never,
    });
    if (reserve) {
      const o = (await client.crossChainIntent.findUnique({ where: { id } }))!;
      const lock = await lockForIntent(o);
      if (!lock.ok) throw new Error("setup: could not reserve");
      if (over.state) await client.crossChainIntent.updateMany({ where: { id }, data: { state: over.state as never } });
    }
    return id;
  }

  /** $100 in the balance, and a second order of the same user holding $5.035.
   *  Its bytes stay good throughout, so nothing here may touch it. */
  async function start() {
    db.reset();
    chain.landed.clear();
    chain.height = 1_000;
    chain.behind = 0;
    chain.down = false;
    chain.reads = 0;
    relaySays = "pending";
    await client.wallet.create({ data: { userId: USER, caip2: SOLANA, address: WALLET.toBase58() } as never });
    await postTransfer({
      kind: "SEED",
      idempotencyKey: "seed",
      legs: [
        { accountId: await userAccount(USER, "USER_AVAILABLE"), direction: "DEBIT", amountMicroUsd: usd(100) },
        { accountId: await externalWorldAccount("solana"), direction: "CREDIT", amountMicroUsd: usd(100) },
      ],
    });
    await place({
      sellRaw: usd(5),
      notionalMicroUsd: usd(5),
      feeMicroUsd: usd(0.035),
      builtMessageHash: "sibling",
      lastValidBlockHeight: 1_000_000n,
    });
  }

  /** What the deposit watcher does with a transaction it has come across. */
  const watcherCredits = async (signature: string) => {
    const landed = (await readLanded(connection, signature))!;
    await creditSolanaArrivals(landed.balances, {
      signature, mint: USDC, owner: WALLET.toBase58(), ata: dollars.toBase58(), userId: USER,
    });
  };

  const row = async (id: string) => (await client.crossChainIntent.findUnique({ where: { id } })) as CrossChainIntent;
  const bring = async (id: string, signature?: string) => bringUpToDate(await row(id), connection, { signature });

  type End = {
    state: string;
    code?: string;
    available: number;
    /** On top of the sibling's $5.035. */
    locked?: number;
    pending?: number;
    /** How much of the $100 the books say is no longer in the wallet. */
    left?: number;
    /** Sigma's, and still in the wallet. */
    fees?: number;
    /** Sigma's, and gone to the treasury with the order. */
    collected?: number;
    filled?: bigint;
    tx?: string;
  };
  function ended(id: string, want: End): string[] {
    const out = never();
    const o = db.rows("crossChainIntent", { id })[0]!;
    const same = (what: string, got: unknown, must: unknown) => {
      if (got !== must) out.push(`${what} is ${String(got)}, not ${String(must)}`);
    };
    same("the order", o.state, want.state);
    if (want.code) same("its reason", o.failureCode, want.code);
    if (want.filled !== undefined) same("what arrived", o.buyFilledRaw, want.filled);
    if (want.tx) same("its transaction", o.destTxId, want.tx);
    same("the balance", db.balance({ kind: "USER_AVAILABLE" }), usd(want.available));
    same("reserved", db.balance({ kind: "USER_LOCKED" }), usd(5.035 + (want.locked ?? 0)));
    same("pending", db.balance({ kind: "USER_PENDING" }), usd(want.pending ?? 0));
    same("custody", db.balance({ kind: "EXTERNAL_WORLD" }), usd((want.left ?? 0) - 100));
    same("Sigma's fee", db.balance({ kind: "PLATFORM_FEE" }), usd(want.fees ?? 0));
    const gone = db.rows("ledgerEntry", { direction: "CREDIT", account: { kind: "PLATFORM_FEE" } });
    same("what the treasury has of it", gone.reduce((s, x) => s + (x.amountMicroUsd as bigint), 0n), usd(want.collected ?? 0));
    if (CLOSED.includes(want.state) && !o.terminalAt) out.push("it is closed without a time");
    return out;
  }

  const FREE = 100 - 5.035;
  const bought = () => {
    const built = build([dollars, shares]);
    return { built, over: { state: "SOURCE_SUBMITTED", builtMessageHash: built.hash } };
  };
  const buyMoves = (stock: bigint): Moved[] => [
    { account: dollars, mint: USDC, from: usd(95), to: usd(85) },
    { account: shares, mint: STOCK, from: 0n, to: stock },
  ];
  /** The note of an order whose own transaction pays the fee too (feeLeg.ts). */
  const paysFee = (fee: number) => ({
    quote: { feeLeg: { v: 1, status: "embedded", raw: String(usd(fee)), treasuryAccount: TREASURY } },
  });
  const sale = () => {
    const built = build([shares, dollars]);
    return {
      built,
      moves: [
        { account: shares, mint: STOCK, from: 12_000_000n, to: 0n },
        { account: dollars, mint: USDC, from: usd(95), to: usd(119) },
      ] as Moved[],
      over: {
        sellToken: STOCK, sellDecimals: 8, sellRaw: 12_000_000n, notionalMicroUsd: usd(24), feeMicroUsd: usd(0.168),
        buyToken: USDC, buyDecimals: 6, buyMinRaw: usd(23.5),
        builtMessageHash: built.hash,
      },
    };
  };

  /** The same two, with Sigma's fee in the same bytes. */
  const withFee = (stock: bigint): Moved[] => [{ ...buyMoves(stock)[0], to: usd(84.93) }, buyMoves(stock)[1]];
  const saleWithFee: Moved[] = [
    { account: shares, mint: STOCK, from: 12_000_000n, to: 0n },
    { account: dollars, mint: USDC, from: usd(95), to: usd(118.832) },
  ];

  type Story = { name: string; set: () => Promise<{ run: () => Promise<unknown>; end: () => string[] }> };
  const stories: Story[] = [
    {
      name: "a purchase that landed is filled, and pays its fee",
      set: async () => {
        const { built, over } = bought();
        const tx = land(built, buyMoves(5_100_000n));
        const id = await place({ ...over, sourceTxId: tx });
        return {
          run: () => bring(id),
          end: () => ended(id, { state: "FILLED", available: FREE - 10.07, left: 10, fees: 0.07, filled: 5_100_000n, tx }),
        };
      },
    },
    {
      name: "a purchase that failed on chain gives everything back",
      set: async () => {
        const { built, over } = bought();
        const id = await place({ ...over, sourceTxId: land(built, buyMoves(1n), { failed: true }) });
        return { run: () => bring(id), end: () => ended(id, { state: "FAILED", code: "SOURCE_TX_REVERTED", available: FREE }) };
      },
    },
    {
      name: "a purchase that never landed gives everything back once it cannot any more",
      set: async () => {
        const { over } = bought();
        const id = await place({ ...over, sourceTxId: bs58.encode(randomBytes(64)) });
        chain.height = 1_151;
        return { run: () => bring(id), end: () => ended(id, { state: "FAILED", code: "SOURCE_TX_DROPPED", available: FREE }) };
      },
    },
    {
      name: "a purchase that could still land keeps its dollars",
      set: async () => {
        const { over } = bought();
        const id = await place({ ...over, sourceTxId: bs58.encode(randomBytes(64)) });
        chain.height = 1_150;
        return { run: () => bring(id), end: () => ended(id, { state: "SOURCE_SUBMITTED", available: FREE - 10.07, locked: 10.07 }) };
      },
    },
    {
      name: "a purchase that landed under another signature is found and filled",
      set: async () => {
        const { built, over } = bought();
        const tx = land(built, buyMoves(5_100_000n));
        const id = await place({ ...over, sourceTxId: bs58.encode(randomBytes(64)) });
        chain.height = 1_151;
        return {
          run: async () => {
            await bring(id);
            await bring(id);
          },
          end: () => ended(id, { state: "FILLED", available: FREE - 10.07, left: 10, fees: 0.07, tx }),
        };
      },
    },
    {
      name: "somebody else's transaction settles nothing and gives nothing back",
      set: async () => {
        const { over } = bought();
        const id = await place({ ...over, sourceTxId: land(build([dollars]), buyMoves(9n)) });
        return {
          run: () => bring(id),
          end: () => ended(id, { state: "NEEDS_REVIEW", code: "SIGNATURE_DOES_NOT_MATCH_INTENT", available: FREE - 10.07, locked: 10.07 }),
        };
      },
    },
    {
      name: "a purchase that brought too little is marked, with the books square",
      set: async () => {
        const { built, over } = bought();
        const id = await place({ ...over, sourceTxId: land(built, buyMoves(4_000_000n)) });
        return {
          run: () => bring(id),
          end: () => ended(id, { state: "PARTIAL", available: FREE - 10.07, left: 10, fees: 0.07, filled: 4_000_000n }),
        };
      },
    },
    {
      name: "SOL that was bought is counted without the network fee",
      set: async () => {
        const { built, over } = bought();
        const tx = land(built, [{ account: dollars, mint: USDC, from: usd(95), to: usd(85) }], { lamports: 60_000_000n });
        const id = await place({ ...over, buyToken: SOL, buyDecimals: 9, buyMinRaw: 60_000_000n, sourceTxId: tx });
        return {
          run: () => bring(id),
          end: () => ended(id, { state: "FILLED", available: FREE - 10.07, left: 10, fees: 0.07, filled: 60_000_000n, tx }),
        };
      },
    },
    {
      name: "an endpoint that cannot answer changes nothing",
      set: async () => {
        const { built, over } = bought();
        const id = await place({ ...over, sourceTxId: land(built, buyMoves(5_100_000n)) });
        chain.down = true;
        return {
          run: () => bring(id).catch((e) => { if (e instanceof Stopped) throw e; }),
          end: () => ended(id, { state: "SOURCE_SUBMITTED", available: FREE - 10.07, locked: 10.07 }),
        };
      },
    },
    {
      name: "an order nobody signed is released once its bytes are dead",
      set: async () => {
        const id = await place({ builtMessageHash: bought().built.hash });
        chain.height = 1_151;
        return { run: () => bring(id), end: () => ended(id, { state: "EXPIRED", code: "ABANDONED_BEFORE_SIGNING", available: FREE }) };
      },
    },
    {
      name: "and not a block earlier",
      set: async () => {
        const id = await place({ builtMessageHash: bought().built.hash });
        chain.height = 1_150;
        return { run: () => bring(id), end: () => ended(id, { state: "SIGNING", available: FREE - 10.07, locked: 10.07 }) };
      },
    },
    {
      name: "bytes that are dead are released, whatever the quote's own clock says",
      set: async () => {
        const id = await place({ builtMessageHash: bought().built.hash, quoteExpiresAt: new Date(Date.now() + 60_000) });
        chain.height = 1_151;
        return { run: () => bring(id), end: () => ended(id, { state: "EXPIRED", available: FREE }) };
      },
    },
    {
      name: "what somebody else sends the wallet stops no release, in any format",
      set: async () => {
        const id = await place({ builtMessageHash: bought().built.hash });
        land(build([dollars]), [], { height: 1_100, newer: true });
        land(build([dollars]), [], { height: 1_120 });
        chain.height = 1_151;
        return { run: () => bring(id), end: () => ended(id, { state: "EXPIRED", available: FREE }) };
      },
    },
    {
      name: "a release reads the wallet's history only as far as it can matter",
      set: async () => {
        const id = await place({ builtMessageHash: bought().built.hash });
        for (let i = 0; i < 40; i++) land(build([dollars]), [], { height: 1_300 });
        chain.height = 1_400;
        return {
          run: () => bring(id),
          end: () => [
            ...ended(id, { state: "EXPIRED", available: FREE }),
            ...(chain.reads > 0 ? [`it read ${chain.reads} transactions that came too late to be ours`] : []),
          ],
        };
      },
    },
    ...[1_151, 1_400].map((height) => ({
      name: `one that landed in the very last block it could is found, ${height === 1_151 ? "at once" : "however much later"}`,
      set: async () => {
        const { built } = bought();
        const id = await place({ builtMessageHash: built.hash });
        const tx = land(built, buyMoves(5_100_000n), { height: 1_151 });
        chain.height = height;
        return { run: () => bring(id), end: () => ended(id, { state: "FILLED", available: FREE - 10.07, left: 10, fees: 0.07, tx }) };
      },
    })),
    {
      name: "a node that is behind is not believed when it finds nothing",
      set: async () => {
        const { built } = bought();
        const id = await place({ builtMessageHash: built.hash });
        const tx = land(built, buyMoves(5_100_000n), { height: 1_150 });
        chain.height = 1_151;
        chain.behind = 3;
        return {
          run: async () => {
            await bring(id);
            chain.behind = 0;
            await bring(id);
          },
          end: () => ended(id, { state: "FILLED", available: FREE - 10.07, left: 10, fees: 0.07, tx }),
        };
      },
    },
    {
      name: "nor for an order that was sent",
      set: async () => {
        const { built, over } = bought();
        const tx = land(built, buyMoves(5_100_000n), { height: 1_150 });
        const id = await place({ ...over, sourceTxId: tx });
        chain.height = 1_151;
        chain.behind = 3;
        return {
          run: async () => {
            await bring(id);
            chain.behind = 0;
            await bring(id);
          },
          end: () => ended(id, { state: "FILLED", available: FREE - 10.07, left: 10, fees: 0.07, tx }),
        };
      },
    },
    {
      name: "a reported transaction in a format we never build waits for a person",
      set: async () => {
        const { over } = bought();
        const id = await place({ ...over, sourceTxId: land(build([dollars]), [], { newer: true }) });
        return {
          run: () => bring(id),
          end: () => ended(id, { state: "NEEDS_REVIEW", code: "SIGNATURE_DOES_NOT_MATCH_INTENT", available: FREE - 10.07, locked: 10.07 }),
        };
      },
    },
    {
      name: "cancelling gives the dollars back as soon as that is safe",
      set: async () => {
        const id = await place({ builtMessageHash: bought().built.hash, quoteExpiresAt: new Date(Date.now() + 60_000) });
        chain.height = 1_151;
        return {
          run: async () =>
            sweepIntent(await row(id), connection, await chainHead(connection), { state: "EXPIRED", failureCode: "USER_CANCELLED" }),
          end: () => ended(id, { state: "EXPIRED", code: "USER_CANCELLED", available: FREE }),
        };
      },
    },
    {
      name: "an order sent behind our back is filled, never given back",
      set: async () => {
        const { built } = bought();
        const tx = land(built, buyMoves(5_100_000n));
        const id = await place({ builtMessageHash: built.hash });
        chain.height = 1_151;
        return { run: () => bring(id), end: () => ended(id, { state: "FILLED", available: FREE - 10.07, left: 10, fees: 0.07, tx }) };
      },
    },
    {
      name: "an order its owner names the transaction of is filled at once",
      set: async () => {
        const { built } = bought();
        const tx = land(built, buyMoves(5_100_000n));
        const id = await place({ builtMessageHash: built.hash, quoteExpiresAt: new Date(Date.now() + 60_000) });
        return { run: () => bring(id, tx), end: () => ended(id, { state: "FILLED", available: FREE - 10.07, left: 10, fees: 0.07, tx }) };
      },
    },
    {
      name: "naming somebody else's transaction moves nothing",
      set: async () => {
        const id = await place({ builtMessageHash: bought().built.hash, quoteExpiresAt: new Date(Date.now() + 60_000) });
        const theirs = land(build([dollars]), buyMoves(9n));
        return { run: () => bring(id, theirs), end: () => ended(id, { state: "SIGNING", available: FREE - 10.07, locked: 10.07 }) };
      },
    },
    {
      name: "a sale that landed is in the balance once it is final, less its fee",
      set: async () => {
        const { built, moves, over } = sale();
        const tx = land(built, moves);
        const id = await place({ ...over, state: "SOURCE_SUBMITTED", sourceTxId: tx }, false);
        return {
          run: async () => {
            await bring(id);
            chain.landed.get(tx)!.final = true;
            await bring(id);
          },
          end: () => ended(id, { state: "FILLED", available: FREE + 24 - 0.168, left: -24, fees: 0.168, filled: usd(24), tx }),
        };
      },
    },
    {
      name: "before that it is shown as on its way",
      set: async () => {
        const { built, moves, over } = sale();
        const tx = land(built, moves);
        const id = await place({ ...over, state: "SOURCE_SUBMITTED", sourceTxId: tx }, false);
        return {
          run: async () => {
            await bring(id);
            await bring(id);
          },
          end: () => ended(id, { state: "FILLED", available: FREE, pending: 24, left: -24, filled: usd(24), tx }),
        };
      },
    },
    {
      name: "a sale the deposit watcher found first is credited once, with its fee",
      set: async () => {
        const { built, moves, over } = sale();
        const tx = land(built, moves);
        chain.landed.get(tx)!.final = true;
        const id = await place({ ...over, state: "SOURCE_SUBMITTED", sourceTxId: tx }, false);
        return {
          run: async () => {
            await watcherCredits(tx);
            await finalizePendingSolana(USER, connection);
            await bring(id);
          },
          end: () => ended(id, { state: "FILLED", available: FREE + 24 - 0.168, left: -24, fees: 0.168, tx }),
        };
      },
    },
    {
      name: "and even before the order has heard that it landed",
      set: async () => {
        const { built, moves, over } = sale();
        const tx = land(built, moves, { final: true });
        const id = await place(over, false);
        chain.height = 1_151;
        return {
          run: async () => {
            await watcherCredits(tx);
            await finalizePendingSolana(USER, connection);
            await bring(id);
          },
          end: () => ended(id, { state: "FILLED", available: FREE + 24 - 0.168, left: -24, fees: 0.168, tx }),
        };
      },
    },
    {
      name: "an order that names somebody else's sale does not pay in its place",
      set: async () => {
        const { built, moves, over } = sale();
        const tx = land(built, moves, { final: true });
        await place({ ...sale().over, feeMicroUsd: 1n, state: "SOURCE_SUBMITTED", sourceTxId: tx }, false);
        const id = await place({ ...over, state: "SOURCE_SUBMITTED", sourceTxId: tx }, false);
        return {
          run: async () => {
            await bring(id);
            await bring(id);
          },
          end: () => ended(id, { state: "FILLED", available: FREE + 24 - 0.168, left: -24, fees: 0.168, tx }),
        };
      },
    },
    {
      name: "a fee is never more than the sale brought",
      set: async () => {
        const { built, moves, over } = sale();
        const tx = land(built, moves);
        const id = await place({ ...over, feeMicroUsd: usd(30), state: "SOURCE_SUBMITTED", sourceTxId: tx }, false);
        return {
          run: async () => {
            await bring(id);
            chain.landed.get(tx)!.final = true;
            await bring(id);
          },
          end: () => ended(id, { state: "FILLED", available: FREE, left: -24, fees: 24, tx }),
        };
      },
    },
    {
      name: "a sale that failed on chain moves nothing",
      set: async () => {
        const { built, moves, over } = sale();
        const id = await place({ ...over, state: "SOURCE_SUBMITTED", sourceTxId: land(built, moves, { failed: true }) }, false);
        return { run: () => bring(id), end: () => ended(id, { state: "FAILED", code: "SOURCE_TX_REVERTED", available: FREE }) };
      },
    },
    {
      name: "a sale nobody signed moves nothing",
      set: async () => {
        const id = await place(sale().over, false);
        chain.height = 1_151;
        return { run: () => bring(id), end: () => ended(id, { state: "EXPIRED", available: FREE }) };
      },
    },
    {
      name: "a plain deposit pays no fee",
      set: async () => {
        const { built, moves } = sale();
        const tx = land(built, moves);
        chain.landed.get(tx)!.final = true;
        const id = await place({ builtMessageHash: "another", quoteExpiresAt: new Date(Date.now() + 60_000) });
        return {
          run: async () => {
            await watcherCredits(tx);
            await finalizePendingSolana(USER, connection);
          },
          end: () => ended(id, { state: "SIGNING", available: FREE - 10.07 + 24, locked: 10.07, left: -24 }),
        };
      },
    },
    {
      name: "a deposit is credited in whatever format it was sent",
      set: async () => {
        const { built, moves } = sale();
        const tx = land(built, moves, { final: true, newer: true });
        const id = await place({ builtMessageHash: "another", quoteExpiresAt: new Date(Date.now() + 60_000) });
        return {
          run: async () => {
            await watcherCredits(tx);
            await finalizePendingSolana(USER, connection);
          },
          end: () => ended(id, { state: "SIGNING", available: FREE - 10.07 + 24, locked: 10.07, left: -24 }),
        };
      },
    },
    {
      name: "sixty finished deposits do not hide the one that is still waiting",
      set: async () => {
        const id = await place({ builtMessageHash: "another", quoteExpiresAt: new Date(Date.now() + 60_000) });
        await watcherCredits(land(build([dollars]), [{ account: dollars, mint: USDC, from: 0n, to: usd(3) }], { final: true }));
        for (let i = 0; i < 60; i++) {
          const done = { chain: "solana" as const, userId: USER, txId: `done-${i}`, index: 1, rawAmount: usd(1), blockNumber: 7n };
          await creditDepositPending(done);
          await finalizeDeposit(done);
        }
        return {
          run: () => finalizePendingSolana(USER, connection),
          end: () => ended(id, { state: "SIGNING", available: FREE - 10.07 + 63, locked: 10.07, left: -63 }),
        };
      },
    },
    {
      name: "dollars the rail returned are in the balance again",
      set: async () => {
        const { built, over } = bought();
        const paid = land(built, buyMoves(0n));
        const id = await place({
          ...over, sourceTxId: paid, buyCaip2: caip2For("base"), buyToken: "0xcoin", buyDecimals: 18,
        });
        land(build([dollars]), [{ account: dollars, mint: USDC, from: usd(85), to: usd(95) }], { final: true, newer: true });
        relaySays = "refund";
        return {
          run: async () => {
            await bring(id);
            await bring(id);
          },
          end: () => ended(id, { state: "REFUNDED", available: FREE }),
        };
      },
    },
    {
      name: "and the order waits for them when the rail is quicker than the chain",
      set: async () => {
        const { built, over } = bought();
        const paid = land(built, buyMoves(0n));
        const id = await place({
          ...over, sourceTxId: paid, buyCaip2: caip2For("base"), buyToken: "0xcoin", buyDecimals: 18,
        });
        land(build([dollars]), [{ account: dollars, mint: USDC, from: usd(85), to: usd(86) }], { final: true });
        relaySays = "refund";
        return {
          run: () => bring(id),
          end: () => ended(id, { state: "BRIDGE_PENDING", available: FREE - 10.07, locked: 10.07, pending: 1, left: -1 }),
        };
      },
    },
    ...(["success", "refund", "gave up", "failure", "pending"] as const).map((said): Story => ({
      name: {
        success: "a bridge order the rail delivered is filled",
        refund: "one that was returned half an hour ago is closed even if nothing was seen to come back",
        "gave up": "a bridge order the rail gave up on waits for a person",
        failure: "one that failed stays open until its dollars are returned",
        pending: "a bridge order on its way stays open",
      }[said],
      set: async () => {
        const { built, over } = bought();
        const id = await place({
          ...over, sourceTxId: land(built, buyMoves(0n)), buyCaip2: caip2For("base"), buyToken: "0xcoin", buyDecimals: 18,
          createdAt: new Date(Date.now() - (said === "refund" ? 31 : 1) * 60_000),
        });
        relaySays = said;
        const end: End = {
          success: { state: "FILLED", available: FREE - 10.07, left: 10, fees: 0.07, tx: "0xdestination" },
          refund: { state: "REFUNDED", available: FREE - 10, left: 10 },
          "gave up": { state: "NEEDS_REVIEW", available: FREE - 10.07, locked: 10.07 },
          failure: { state: "BRIDGE_PENDING", available: FREE - 10.07, locked: 10.07 },
          pending: { state: "BRIDGE_PENDING", available: FREE - 10.07, locked: 10.07 },
        }[said];
        return { run: async () => advanceIntent(await row(id), connection), end: () => ended(id, end) };
      },
    })),
    {
      name: "dollars moved to another chain pay their fee once",
      set: async () => {
        const { built, over } = bought();
        const base = assetFor("base");
        const id = await place({
          ...over, sourceTxId: land(built, buyMoves(0n)), buyCaip2: caip2For("base"), buyToken: base.address, buyDecimals: 6,
        });
        relaySays = "success";
        const arrived = {
          chain: "base" as const, userId: USER, txId: "0xdestination", index: 3, rawAmount: usd(9.98), blockNumber: 7n,
        };
        return {
          run: async () => {
            await advanceIntent(await row(id), connection);
            await creditDepositPending(arrived);
            await finalizeDeposit(arrived);
          },
          end: () => ended(id, { state: "FILLED", available: FREE - 10.07 + 9.98, left: 10 - 9.98, fees: 0.07 }),
        };
      },
    },
    {
      name: "a purchase that took its fee along leaves nothing of it in the wallet",
      set: async () => {
        const { built, over } = bought();
        const tx = land(built, withFee(5_100_000n));
        const id = await place({ ...over, ...paysFee(0.07), sourceTxId: tx });
        return {
          run: () => bring(id),
          end: () => ended(id, { state: "FILLED", available: FREE - 10.07, left: 10.07, collected: 0.07, filled: 5_100_000n, tx }),
        };
      },
    },
    {
      name: "one that failed on chain paid no fee either",
      set: async () => {
        const { built, over } = bought();
        const id = await place({ ...over, ...paysFee(0.07), sourceTxId: land(built, withFee(1n), { failed: true }) });
        return { run: () => bring(id), end: () => ended(id, { state: "FAILED", code: "SOURCE_TX_REVERTED", available: FREE }) };
      },
    },
    {
      name: "nor did one that nobody signed",
      set: async () => {
        const id = await place({ builtMessageHash: bought().built.hash, ...paysFee(0.07) });
        chain.height = 1_151;
        return { run: () => bring(id), end: () => ended(id, { state: "EXPIRED", available: FREE }) };
      },
    },
    {
      name: "a note that names another fee than the order's is not believed",
      set: async () => {
        const { built, over } = bought();
        const tx = land(built, buyMoves(5_100_000n));
        const id = await place({ ...over, ...paysFee(0.06), sourceTxId: tx });
        return { run: () => bring(id), end: () => ended(id, { state: "FILLED", available: FREE - 10.07, left: 10, fees: 0.07, tx }) };
      },
    },
    {
      name: "a bridge order that took its fee along, and was returned: the order comes back, the fee is the treasury's",
      set: async () => {
        const { built, over } = bought();
        const paid = land(built, withFee(0n));
        const id = await place({
          ...over, ...paysFee(0.07), sourceTxId: paid, buyCaip2: caip2For("base"), buyToken: "0xcoin", buyDecimals: 18,
        });
        land(build([dollars]), [{ account: dollars, mint: USDC, from: usd(84.93), to: usd(94.93) }], { final: true });
        relaySays = "refund";
        return {
          run: async () => {
            await bring(id);
            await bring(id);
          },
          end: () => ended(id, { state: "REFUNDED", available: FREE - 0.07, left: 0.07, collected: 0.07 }),
        };
      },
    },
    {
      name: "a sale that took its fee along: the rest is in the balance once it is final",
      set: async () => {
        const { built, over } = sale();
        const tx = land(built, saleWithFee);
        const id = await place({ ...over, ...paysFee(0.168), state: "SOURCE_SUBMITTED", sourceTxId: tx }, false);
        return {
          run: async () => {
            await bring(id);
            chain.landed.get(tx)!.final = true;
            await bring(id);
          },
          end: () => ended(id, { state: "FILLED", available: FREE + 23.832, left: -23.832, collected: 0.168, filled: usd(24), tx }),
        };
      },
    },
    {
      name: "one that the deposit watcher found first pays it no second time",
      set: async () => {
        const { built, over } = sale();
        const tx = land(built, saleWithFee, { final: true });
        const id = await place({ ...over, ...paysFee(0.168) }, false);
        chain.height = 1_151;
        return {
          run: async () => {
            await watcherCredits(tx);
            await finalizePendingSolana(USER, connection);
            await bring(id);
          },
          end: () => ended(id, { state: "FILLED", available: FREE + 23.832, left: -23.832, collected: 0.168, filled: usd(24), tx }),
        };
      },
    },
    {
      name: "an order that went out while it was being closed keeps its dollars reserved",
      set: async () => {
        const { over } = bought();
        const id = await place({ builtMessageHash: over.builtMessageHash });
        const before = await row(id);
        await client.crossChainIntent.updateMany({
          where: { id, state: "SIGNING" },
          data: { state: "SOURCE_SUBMITTED", sourceTxId: "sent" },
        });
        chain.height = 1_151;
        return {
          run: async () => sweepIntent(before, connection, await chainHead(connection)),
          end: () => ended(id, { state: "SOURCE_SUBMITTED", available: FREE - 10.07, locked: 10.07 }),
        };
      },
    },
    {
      name: "an order closed while its dollars are being reserved keeps none of them",
      set: async () => {
        const id = await place({ builtMessageHash: bought().built.hash }, false);
        chain.height = 1_151;
        const o = await row(id);
        return {
          run: async () => {
            const both = await Promise.allSettled([lockForIntent(o), bring(id)]);
            for (const b of both) if (b.status === "rejected") throw b.reason;
          },
          end: () => ended(id, { state: "EXPIRED", available: FREE }),
        };
      },
    },
    {
      name: "one look brings everything of one user up to date",
      set: async () => {
        const buy = bought();
        const buyTx = land(buy.built, buyMoves(5_100_000n));
        const a = await place({ ...buy.over, sourceTxId: buyTx });
        const b = await place({ builtMessageHash: bought().built.hash });
        const s = sale();
        const saleTx = land(s.built, s.moves);
        chain.landed.get(saleTx)!.final = true;
        const c = await place({ ...s.over, state: "SOURCE_SUBMITTED", sourceTxId: saleTx }, false);
        chain.height = 1_151;
        const books = { available: FREE - 10.07 + 24 - 0.168, left: 10 - 24, fees: 0.07 + 0.168 };
        return {
          run: () => catchUp(USER, connection),
          end: () => [
            ...ended(a, { state: "FILLED", ...books }),
            ...ended(b, { state: "EXPIRED", ...books }),
            ...ended(c, { state: "FILLED", ...books }),
          ],
        };
      },
    },
  ];

  /** Two callers' statements, shuffled the same way for the same seed. */
  const shuffled = (seed: number) => {
    let x = seed * 2_654_435_761;
    return async () => {
      x = (Math.imul(x, 1_664_525) + 1_013_904_223) | 0;
      for (let n = (x >>> 24) % 4; n > 0; n--) await new Promise((r) => setImmediate(r));
    };
  };

  for (const story of stories) {
    console.log(`\n${story.name}`);
    const play = async (o: { stopBefore?: number; seed?: number } = {}) => {
      await start();
      const { run, end } = await story.set();
      db.statements = 0;
      if (o.stopBefore) {
        db.stopBefore = o.stopBefore;
        await run().catch((e) => {
          if (!(e instanceof Stopped)) throw e;
        });
        db.stopBefore = Infinity;
        const crashed = never();
        if (crashed.length) return crashed;
        await run();
      } else if (o.seed) {
        db.turn = shuffled(o.seed);
        await Promise.all([run(), run()]);
      } else {
        await run();
      }
      return end();
    };

    check("undisturbed", await play());
    const statements = db.statements;
    const crashes: string[] = [];
    for (let n = 1; n <= statements && !crashes.length; n++) {
      crashes.push(...(await play({ stopBefore: n })).map((w) => `stopped before statement ${n}: ${w}`));
    }
    check(`stopped before each of its ${statements} statements, then started over`, crashes);
    const races: string[] = [];
    for (let seed = 1; seed <= 60 && !races.length; seed++) {
      races.push(...(await play({ seed })).map((w) => `shuffle ${seed}: ${w}`));
    }
    check("two callers at once, 60 shuffles", races);
  }

  process.stdout.write(`\n${passed} passed, ${failed.length} failed\n`);
  for (const f of failed) process.stdout.write(`  ${f}\n`);
  process.exit(failed.length ? 1 : 0);
}

void main();
