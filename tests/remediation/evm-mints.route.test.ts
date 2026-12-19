// EVM mints route (M3): a transaction that minted N tokens is N catalog rows,
// written together or not at all.
//
// The route's own source is transpiled and run here with every import replaced
// by a stand-in, so nothing real is loaded: no database client, no chain
// client, no network. (zod is the one real import: it is plain code.) An
// import this file has no stand-in for fails the test instead of loading the
// real module.
//
// The stand-in database keeps what the design leans on in the real tables
// (prisma/sql/2026-08-30-multichain-mint.sql, 2026-11-09-nft-royalty-bps.sql,
// 2026-08-30-collections.sql): the unique hash, one row per item index of a
// collection, the two CHECKs on a row, the counter's CHECK, and a transaction
// that is all or nothing and makes a second writer of the same key wait for
// the first.
//
// A single-token transaction must answer exactly as it did before this change.
// So every single-token case is run twice, through the route as it stands and
// through the route as it was at BASE (read with git), and the two runs are
// compared in full: the answers, the rows, the counter, the log and every call
// the route made, in order. The same cases are also checked against answers
// written out here, which is the half that still runs where git cannot read
// that commit. A later, deliberate change to what a single-token transaction is
// answered makes the comparison fail by design: the written-out answers are
// then the ones to bring up to date, and the comparison has done its job.
//
//   npx tsx --test tests/remediation/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import * as vm from "node:vm";
import * as ts from "typescript";
import * as zod from "zod";

const ROUTE = "src/app/api/collections/[id]/evm/mints/route.ts";
/** The commit this change started from. */
const BASE = "436b964b13c7eb1b8c0b2fbce819b6592de88ba9";

const NOW = readFileSync(ROUTE, "utf8");
/** The route before this change. Null where that commit cannot be read (a shallow clone). */
const BEFORE: string | null = (() => {
  try {
    return execFileSync("git", ["show", `${BASE}:${ROUTE}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
})();

/* ── the route, run from its source ───────────────────────────────────── */

type RouteModule = { POST: (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response> };
type Log = { warn: (...line: unknown[]) => void; error: (...line: unknown[]) => void };
type ModuleBody = (require: (name: string) => unknown, module: unknown, exports: unknown, console: Log) => void;

const compiled = new Map<string, ModuleBody>();

/** Runs the route module from its source with the given imports and log. */
function load(source: string, imports: Record<string, unknown>, log: Log): RouteModule {
  let body = compiled.get(source);
  if (!body) {
    const js = ts.transpileModule(source, {
      fileName: ROUTE,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    body = vm.compileFunction(js, ["require", "module", "exports", "console"], { filename: ROUTE }) as ModuleBody;
    compiled.set(source, body);
  }
  const mod: { exports: Record<string, unknown> } = { exports: {} };
  const requireStandIn = (name: string) => {
    assert.ok(name in imports, `the route imports "${name}", which this test has no stand-in for`);
    return imports[name];
  };
  body(requireStandIn, mod, mod.exports, log);
  return mod.exports as RouteModule;
}

/* ── the stand-in database ────────────────────────────────────────────── */

type MintRow = {
  id: string;
  collectionId: string;
  chain: string;
  tokenId: string | null;
  mintAddress: string | null;
  itemIndex: number | null;
  ownerWallet: string;
  priceMicroUsdAtMint: bigint;
  status: string;
  txHash: string | null;
};
type CollectionRow = {
  id: string;
  chain: string | null;
  contractAddress: string | null;
  deployStatus: string;
  supply: number;
  minted: number;
  status: string;
  mintPriceMicroUsd: bigint | null;
  royaltyBps: number;
  mintAuthority: string | null;
};
type Select = Record<string, boolean> | undefined;
type Statement = { op: string; args: unknown; inTransaction: boolean; nth: number };
/** One open transaction: what it has written and not yet committed. */
type Tx = {
  inserts: MintRow[];
  counters: Map<string, CollectionRow>;
  locks: Set<string>;
  settled: Promise<void>;
  settle: () => void;
  statements: number;
  spentMs: number;
  limitMs: number;
};

const pause = () => new Promise<void>((resolve) => setImmediate(resolve));
const MINT_COLUMNS = ["collectionId", "chain", "tokenId", "mintAddress", "itemIndex", "ownerWallet", "priceMicroUsdAtMint", "status", "txHash"];

/** A unique violation, with the code the database client gives it. */
const uniqueViolation = (fields: string) =>
  Object.assign(new Error(`Unique constraint failed on the fields: (${fields})`), { code: "P2002" });
/** A CHECK violation: an error that carries no code the route knows. */
const checkViolation = (name: string) => new Error(`new row violates check constraint "${name}"`);

function pick(row: object, select: Select): Record<string, unknown> {
  const columns = row as Record<string, unknown>;
  if (!select) return { ...columns };
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(select)) {
    assert.ok(key in columns, `stand-in database: no column "${key}"`);
    if (select[key]) out[key] = columns[key];
  }
  return out;
}

const uniqueKeys = (row: MintRow): string[] => [
  ...(row.txHash !== null ? [`txHash=${row.txHash}`] : []),
  ...(row.itemIndex !== null ? [`collectionId,itemIndex=${row.collectionId},${row.itemIndex}`] : []),
];

class StandInDatabase {
  /** Committed rows. */
  mints: MintRow[] = [];
  collections = new Map<string, CollectionRow>();
  /** Every transaction that was opened, with the options it was opened with. */
  transactions: { options: unknown; committed: boolean }[] = [];
  /** A test's hook, called before each statement runs. It may throw (a failing
   *  statement) or change the committed rows (another request getting there first). */
  before: ((statement: Statement) => void) | null = null;
  /** What one statement costs on its transaction's clock. */
  statementMs = 0;

  private open = new Set<Tx>();
  private ids = 0;

  constructor(private readonly trace: unknown[]) {}

  /** The client the route holds. */
  readonly client = { ...this.clientFor(null), $transaction: this.transaction.bind(this) };

  /** Writes rows as an earlier, finished request would have left them. */
  seedMints(rows: Partial<MintRow>[]): void {
    for (const row of rows) this.mints.push(this.row(row));
  }

  private row(data: Partial<MintRow>): MintRow {
    for (const key of Object.keys(data)) {
      assert.ok(MINT_COLUMNS.includes(key), `stand-in database: Mint has no column "${key}" a writer may set`);
    }
    const row: MintRow = {
      id: `mint_${++this.ids}`,
      collectionId: data.collectionId ?? "",
      chain: data.chain ?? "",
      tokenId: data.tokenId ?? null,
      mintAddress: data.mintAddress ?? null,
      itemIndex: data.itemIndex ?? null,
      ownerWallet: data.ownerWallet ?? "",
      priceMicroUsdAtMint: data.priceMicroUsdAtMint ?? -1n,
      status: data.status ?? "PENDING",
      txHash: data.txHash ?? null,
    };
    // Mint_asset_ref_matches_chain_ck
    const solana = row.chain === "SOLANA" && row.mintAddress !== null && row.tokenId === null;
    const evm = (row.chain === "ETHEREUM" || row.chain === "ROBINHOOD") && row.tokenId !== null && row.mintAddress === null;
    if (!solana && !evm) throw checkViolation("Mint_asset_ref_matches_chain_ck");
    // Mint_price_sane_ck
    if (row.priceMicroUsdAtMint < 0n) throw checkViolation("Mint_price_sane_ck");
    return row;
  }

  private async statement<T>(tx: Tx | null, op: string, args: unknown, work: () => T | Promise<T>): Promise<T> {
    await pause();
    const statement: Statement = { op, args, inTransaction: tx !== null, nth: tx ? ++tx.statements : 0 };
    this.trace.push([op, args, statement.inTransaction]);
    if (tx) {
      tx.spentMs += this.statementMs;
      if (tx.spentMs > tx.limitMs) {
        throw Object.assign(new Error(`Transaction already closed: its timeout was ${tx.limitMs} ms`), { code: "P2028" });
      }
    }
    this.before?.(statement);
    return work();
  }

  /** Both unique indexes. A key another open transaction has written makes
   *  this writer wait for it, then look again. */
  private async insert(tx: Tx | null, rows: MintRow[]): Promise<void> {
    for (;;) {
      const taken = new Set([...this.mints, ...(tx?.inserts ?? [])].flatMap(uniqueKeys));
      for (const row of rows) {
        for (const key of uniqueKeys(row)) {
          if (taken.has(key)) throw uniqueViolation(key.split("=")[0]);
          taken.add(key);
        }
      }
      const wanted = new Set(rows.flatMap(uniqueKeys));
      const holder = [...this.open].find((other) => other !== tx && other.inserts.flatMap(uniqueKeys).some((key) => wanted.has(key)));
      if (!holder) break;
      await holder.settled;
    }
    if (tx) tx.inserts.push(...rows);
    else this.mints.push(...rows);
  }

  /** A row lock: a second writer of the same collection row waits for the first. */
  private async lock(tx: Tx | null, id: string): Promise<void> {
    for (;;) {
      const holder = [...this.open].find((other) => other !== tx && other.locks.has(id));
      if (!holder) break;
      await holder.settled;
    }
    tx?.locks.add(id);
  }

  private writeCollection(tx: Tx | null, row: CollectionRow): void {
    // Collection_minted_within_supply_ck
    if (!(row.minted >= 0 && row.supply > 0 && row.minted <= row.supply)) throw checkViolation("Collection_minted_within_supply_ck");
    if (tx) tx.counters.set(row.id, row);
    else this.collections.set(row.id, row);
  }

  private clientFor(tx: Tx | null) {
    const readCollection = (id: string) => tx?.counters.get(id) ?? this.collections.get(id) ?? null;
    return {
      collection: {
        findUnique: (args: { where: { id: string }; select?: Select }) =>
          this.statement(tx, "collection.findUnique", args, () => {
            assert.deepEqual(Object.keys(args.where), ["id"], "stand-in database: collection.findUnique is by id");
            const row = readCollection(args.where.id);
            return row ? pick(row, args.select) : null;
          }),
        updateMany: (args: { where: { id: string; minted?: { lt: number }; status?: { not: string } }; data: { minted?: number; status?: string } }) =>
          this.statement(tx, "collection.updateMany", args, async () => {
            const { id, minted, status, ...others } = args.where;
            assert.deepEqual(others, {}, "stand-in database: collection.updateMany filters on id, minted and status");
            await this.lock(tx, id);
            const row = readCollection(id);
            if (!row) return { count: 0 };
            if (minted !== undefined && !(row.minted < minted.lt)) return { count: 0 };
            if (status !== undefined && !(row.status !== status.not)) return { count: 0 };
            this.writeCollection(tx, { ...row, ...args.data });
            return { count: 1 };
          }),
        update: (args: { where: { id: string }; data: { minted: { increment: number } }; select?: Select }) =>
          this.statement(tx, "collection.update", args, async () => {
            assert.deepEqual(Object.keys(args.data), ["minted"], "stand-in database: collection.update moves the counter only");
            await this.lock(tx, args.where.id);
            const row = readCollection(args.where.id);
            if (!row) throw Object.assign(new Error("Record to update not found."), { code: "P2025" });
            const next = { ...row, minted: row.minted + args.data.minted.increment };
            this.writeCollection(tx, next);
            return pick(next, args.select);
          }),
      },
      mint: {
        findUnique: (args: { where: { txHash: string }; select?: Select }) =>
          this.statement(tx, "mint.findUnique", args, () => {
            assert.deepEqual(Object.keys(args.where), ["txHash"], "stand-in database: mint.findUnique is by hash");
            const row = [...this.mints, ...(tx?.inserts ?? [])].find((m) => m.txHash === args.where.txHash);
            return row ? pick(row, args.select) : null;
          }),
        create: (args: { data: Partial<MintRow>; select?: Select }) =>
          this.statement(tx, "mint.create", args, async () => {
            const row = this.row(args.data);
            await this.insert(tx, [row]);
            return pick(row, args.select);
          }),
        createMany: (args: { data: Partial<MintRow>[] }) =>
          this.statement(tx, "mint.createMany", args, async () => {
            assert.deepEqual(Object.keys(args), ["data"], "stand-in database: createMany takes rows and no option (nothing may be skipped)");
            const rows = args.data.map((data) => this.row(data));
            await this.insert(tx, rows);
            return { count: rows.length };
          }),
      },
    };
  }

  /** All or nothing: what the callback wrote is added on return, dropped on a throw. */
  private async transaction<T>(work: (db: ReturnType<StandInDatabase["clientFor"]>) => Promise<T>, options?: { timeout?: number }): Promise<T> {
    await pause();
    const opened = { options, committed: false };
    this.transactions.push(opened);
    this.trace.push(["$transaction", options]);
    let settle = () => {};
    const settled = new Promise<void>((resolve) => (settle = resolve));
    const tx: Tx = { inserts: [], counters: new Map(), locks: new Set(), settled, settle, statements: 0, spentMs: 0, limitMs: options?.timeout ?? 5_000 };
    this.open.add(tx);
    try {
      const result = await work(this.clientFor(tx));
      this.mints.push(...tx.inserts);
      for (const [id, row] of tx.counters) this.collections.set(id, row);
      opened.committed = true;
      return result;
    } finally {
      this.open.delete(tx);
      settle();
    }
  }
}

/* ── the route on its stand-ins ───────────────────────────────────────── */

const COLLECTION = "col_1";
const CONTRACT = "0xC011Ec7100000000000000000000000000000001";
const CREATOR = "0xC4ea704200000000000000000000000000000002";
const TREASURY = "0x74ea504300000000000000000000000000000003";
/** Two wallets the caller has linked, as the chain spells them, and one that is someone else's. */
const MINE = "0xA11ceA11ceA11ceA11ceA11ceA11ceA11ceA11ce";
const MINE_TOO = "0xB0bB0bB0bB0bB0bB0bB0bB0bB0bB0bB0bB0bB0bB";
const SOMEONE_ELSE = "0xE1seE1seE1seE1seE1seE1seE1seE1seE1seE1se";
/** What each Minted event says was paid, and what the collection row says a mint costs. */
const PRICE_WEI = 1_000_000_000_000_000n;
const PRICE_MICRO_USD = 5_000_000n;

const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

type Minted = { to: string; tokenId: bigint; pricePaid: bigint };
type ReadResult = { ok: true; mints: Minted[]; from: string; value: bigint; blockNumber: bigint } | { ok: false; code: string; reasons: string[]; detail?: string };
type LiveResult = { ok: true; onChain: { totalMinted: unknown } } | { ok: false; code: string; reasons: string[]; detail?: string };
type Answer = { status: number; body: Record<string, unknown> };

function harness(source: string) {
  /** Every call the route made on a stand-in, in order. */
  const trace: unknown[] = [];
  /** What the route wrote to the server log. */
  const logged: string[] = [];
  const db = new StandInDatabase(trace);
  const world = {
    user: { id: "user_1" } as { id: string } | null,
    wallets: [MINE, MINE_TOO],
    treasury: TREASURY as string | null,
    limited: false,
    /** What the chain says each transaction did. */
    receipts: new Map<string, ReadResult>(),
    /** The contract's own count of minted tokens. */
    totalMinted: 0n as unknown,
    /** Set to make the contract check answer something other than "it is ours". */
    live: null as LiveResult | null,
  };
  db.collections.set(COLLECTION, {
    id: COLLECTION,
    chain: "ROBINHOOD",
    contractAddress: CONTRACT,
    deployStatus: "DEPLOYED",
    supply: 10,
    minted: 0,
    status: "LIVE",
    mintPriceMicroUsd: PRICE_MICRO_USD,
    royaltyBps: 250,
    mintAuthority: CREATOR,
  });

  const json = (body: unknown, init?: { status?: number }) =>
    new Response(JSON.stringify(body), { status: init?.status ?? 200, headers: { "content-type": "application/json" } });
  const log = (level: string) => (...line: unknown[]) => void logged.push(`${level}: ${line.map(String).join(" ")}`);

  const route = load(
    source,
    {
      "next/server": { NextResponse: { json } },
      zod,
      "@/lib/auth": {
        requireUser: async () => {
          if (!world.user) throw new Error("not signed in");
          return world.user;
        },
      },
      "@/lib/prisma": { prisma: db.client },
      "@/lib/rateLimit": {
        rateLimit: async (key: string, opts: unknown) => {
          trace.push(["rateLimit", key, opts]);
          await pause();
          return world.limited ? { ok: false, retryAfterMs: 1_000 } : { ok: true };
        },
        rateLimited: (retryAfterMs: number) => json({ error: "RATE_LIMITED", retryAfterMs, retryAfterSeconds: Math.ceil(retryAfterMs / 1000) }, { status: 429 }),
      },
      "@/lib/evm/nft/evmNftServer": {
        evmNftPublicClient: (chain: string) => ({ chain }),
        expectedEvmTreasury: () => world.treasury,
        readEvmMintsFromTx: async (client: unknown, txHash: string, contract: string): Promise<ReadResult> => {
          trace.push(["readEvmMintsFromTx", client, txHash, contract]);
          await pause();
          return world.receipts.get(txHash) ?? { ok: false, code: "TX_NOT_FOUND", reasons: ["The mint transaction is not confirmed yet."] };
        },
        checkDeployedCollection: async (client: unknown, contract: string, expected: unknown): Promise<LiveResult> => {
          trace.push(["checkDeployedCollection", client, contract, expected]);
          await pause();
          return world.live ?? { ok: true, onChain: { totalMinted: world.totalMinted } };
        },
        userEvmAddresses: async (userId: string) => {
          trace.push(["userEvmAddresses", userId]);
          await pause();
          return new Set(world.wallets.map((address) => address.toLowerCase()));
        },
      },
    },
    { warn: log("warn"), error: log("error") }
  );

  /** A transaction on the chain that minted these token ids, each to MINE unless it says otherwise. */
  const mintOnChain = (n: number, tokens: (number | { id: number; to: string })[]) => {
    const mints = tokens.map((t) => ({
      to: typeof t === "number" ? MINE : t.to,
      tokenId: BigInt(typeof t === "number" ? t : t.id),
      pricePaid: PRICE_WEI,
    }));
    world.receipts.set(hash(n), { ok: true, mints, from: MINE, value: PRICE_WEI * BigInt(mints.length), blockNumber: 1n });
    const highest = mints.reduce((max, m) => (m.tokenId > max ? m.tokenId : max), 0n);
    if (typeof world.totalMinted === "bigint" && highest > world.totalMinted) world.totalMinted = highest;
    return hash(n);
  };

  /** One POST, as a caller sees it. */
  const post = async (txHash: unknown, collectionId = COLLECTION): Promise<Answer> => {
    const req = new Request(`http://localhost/api/collections/${collectionId}/evm/mints`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof txHash === "string" && !txHash.startsWith("0x") ? txHash : JSON.stringify({ txHash }),
    });
    const res = await route.POST(req, { params: Promise.resolve({ id: collectionId }) });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  const collection = () => db.collections.get(COLLECTION) as CollectionRow;
  /** The catalog rows of the collection under test, lowest token first. */
  const rows = () => db.mints.filter((m) => m.collectionId === COLLECTION).sort((a, b) => Number(a.tokenId) - Number(b.tokenId));
  /** Everything a run leaves behind, for comparing two runs. */
  const observed = () => ({ mints: db.mints, collections: [...db.collections.values()], transactions: db.transactions, trace, logged });

  return { world, db, post, mintOnChain, collection, rows, observed, trace, logged };
}

type Harness = ReturnType<typeof harness>;

/* ── single-token transactions: the same as before ────────────────────── */

const RECORD_FAILED = {
  status: 500,
  body: { error: "RECORD_FAILED", message: "Your mint landed but couldn't be saved just now — press the button again to record it." },
};
const NOT_MATCHED = "That transaction couldn't be matched to a mint of this collection, so it wasn't recorded.";
const CHAIN_DOWN = { status: 502, body: { error: "READ_FAILED", message: "Reading this chain isn't available right now — try again shortly." } };
const NOT_OURS = {
  status: 409,
  body: { error: "NOT_SIGMA_COLLECTION", message: "This contract doesn't match the collection Sigma has on file, so the mint wasn't recorded." },
};
const NOT_ON_CHAIN = { status: 409, body: { error: "NOT_ON_CHAIN", message: "This collection is not deployed on an EVM chain." } };
const NOT_YOURS = { status: 403, body: { error: "NOT_YOUR_MINT", message: "That mint went to a wallet that is not yours." } };
const BEYOND_SUPPLY = {
  status: 409,
  body: { error: "TOKEN_BEYOND_SUPPLY", message: "That token is outside this collection's supply, so it wasn't recorded." },
};
/** The answer for one recorded token. */
const recorded = (mintId: string, tokenId: number, minted: number, supply = 10, ownerWallet = MINE): Answer => ({
  status: 200,
  body: { ok: true, mintId, tokenId: String(tokenId), itemIndex: tokenId - 1, ownerWallet, pricePaidWei: PRICE_WEI.toString(), minted, supply },
});
const alreadyRecorded = (tokenId: number, minted: number, supply = 10): Answer => ({
  status: 200,
  body: { ok: true, alreadyRecorded: true, tokenId: String(tokenId), itemIndex: tokenId - 1, minted, supply },
});
/** A statement that fails as a database error with no code the route knows. */
const failOn = (h: Harness, op: string) => {
  h.db.before = (statement) => {
    if (statement.inTransaction && statement.op === op) throw new Error("connection reset by peer");
  };
};

/** Every case posts transactions that minted ONE token. `expect` is what the caller is answered. */
const SINGLE_TOKEN: { name: string; run: (h: Harness) => Promise<Answer[]>; expect: Answer[] }[] = [
  {
    name: "a mint is recorded",
    run: async (h) => [await h.post(h.mintOnChain(1, [1]))],
    expect: [recorded("mint_1", 1, 1)],
  },
  {
    name: "the mint that sells the drop out",
    run: async (h) => {
      h.collection().minted = 9;
      return [await h.post(h.mintOnChain(1, [10]))];
    },
    expect: [recorded("mint_1", 10, 10)],
  },
  {
    name: "a collection on Ethereum with no price on file: the row says so",
    run: async (h) => {
      Object.assign(h.collection(), { chain: "ETHEREUM", mintPriceMicroUsd: null });
      return [await h.post(h.mintOnChain(1, [3]))];
    },
    expect: [recorded("mint_1", 3, 3)],
  },
  {
    name: "a count from the chain that is behind the stored one does not lower it",
    run: async (h) => {
      h.collection().minted = 7;
      const tx = h.mintOnChain(1, [4]);
      h.world.totalMinted = 4n;
      return [await h.post(tx)];
    },
    expect: [recorded("mint_1", 4, 7)],
  },
  {
    name: "the same hash posted again",
    run: async (h) => {
      const tx = h.mintOnChain(1, [1]);
      return [await h.post(tx), await h.post(tx), await h.post(tx)];
    },
    expect: [recorded("mint_1", 1, 1), alreadyRecorded(1, 1), alreadyRecorded(1, 1)],
  },
  {
    name: "the hash typed in capitals",
    run: async (h) => {
      h.world.receipts.set(`0x${"ab".repeat(32)}`, { ok: true, mints: [{ to: MINE, tokenId: 2n, pricePaid: PRICE_WEI }], from: MINE, value: PRICE_WEI, blockNumber: 1n });
      h.world.totalMinted = 2n;
      return [await h.post(`0x${"AB".repeat(32)}`), await h.post(`0x${"ab".repeat(32)}`)];
    },
    expect: [recorded("mint_1", 2, 2), alreadyRecorded(2, 2)],
  },
  {
    name: "a hash that is recorded on another collection",
    run: async (h) => {
      const tx = h.mintOnChain(1, [1]);
      h.db.seedMints([{ collectionId: "col_2", chain: "ROBINHOOD", tokenId: "1", itemIndex: 0, ownerWallet: MINE, priceMicroUsdAtMint: 0n, status: "CONFIRMED", txHash: tx }]);
      return [await h.post(tx)];
    },
    expect: [{ status: 409, body: { error: "TX_TAKEN", message: "That transaction is recorded on another collection." } }],
  },
  {
    name: "the token went to a wallet that is not the caller's",
    run: async (h) => [await h.post(h.mintOnChain(1, [{ id: 1, to: SOMEONE_ELSE }]))],
    expect: [NOT_YOURS],
  },
  {
    name: "a token id beyond the supply, and a token id of zero",
    run: async (h) => [await h.post(h.mintOnChain(1, [11])), await h.post(h.mintOnChain(2, [0]))],
    expect: [BEYOND_SUPPLY, BEYOND_SUPPLY],
  },
  {
    name: "the same transaction recorded by another request between this one's look and its write",
    run: async (h) => {
      const tx = h.mintOnChain(1, [1]);
      h.db.before = (statement) => {
        if (statement.op !== "mint.create") return;
        h.db.before = null;
        h.db.seedMints([{ collectionId: COLLECTION, chain: "ROBINHOOD", tokenId: "1", itemIndex: 0, ownerWallet: MINE, priceMicroUsdAtMint: PRICE_MICRO_USD, status: "CONFIRMED", txHash: tx }]);
        h.collection().minted = 1;
      };
      return [await h.post(tx)];
    },
    expect: [alreadyRecorded(1, 1)],
  },
  {
    name: "the same transaction posted twice at the same moment",
    run: async (h) => {
      const tx = h.mintOnChain(1, [1]);
      return Promise.all([h.post(tx), h.post(tx)]);
    },
    expect: [recorded("mint_1", 1, 1), alreadyRecorded(1, 1)],
  },
  {
    name: "the token is already in the catalog under a different transaction",
    run: async (h) => {
      h.db.seedMints([{ collectionId: COLLECTION, chain: "ROBINHOOD", tokenId: "1", itemIndex: 0, ownerWallet: MINE, priceMicroUsdAtMint: 0n, status: "CONFIRMED", txHash: hash(99) }]);
      return [await h.post(h.mintOnChain(1, [1]))];
    },
    expect: [{ status: 409, body: { error: "ALREADY_RECORDED", message: "That token is already recorded." } }],
  },
  {
    name: "the row cannot be written",
    run: async (h) => {
      failOn(h, "mint.create");
      return [await h.post(h.mintOnChain(1, [1]))];
    },
    expect: [RECORD_FAILED],
  },
  {
    name: "the row is written and the counter cannot be moved",
    run: async (h) => {
      failOn(h, "collection.updateMany");
      return [await h.post(h.mintOnChain(1, [1]))];
    },
    expect: [RECORD_FAILED],
  },
  {
    name: "the receipt cannot be read, is not there yet, reverted, or minted nothing here",
    run: async (h) => {
      const answers: Answer[] = [];
      for (const [n, code] of [[1, "READ_FAILED"], [2, "TX_NOT_FOUND"], [3, "TX_FAILED"], [4, "NO_MINTS"]] as const) {
        h.world.receipts.set(hash(n), { ok: false, code, reasons: ["a fixed sentence for the log"], ...(n === 1 ? { detail: "HttpRequestError: URL: https://node.example/key" } : {}) });
        answers.push(await h.post(hash(n)));
      }
      return answers;
    },
    expect: [
      CHAIN_DOWN,
      { status: 409, body: { error: "TX_NOT_FOUND", message: NOT_MATCHED } },
      { status: 409, body: { error: "TX_FAILED", message: NOT_MATCHED } },
      { status: 409, body: { error: "NO_MINTS", message: NOT_MATCHED } },
    ],
  },
  {
    name: "the contract is not the collection's, or cannot be read",
    run: async (h) => {
      const tx = h.mintOnChain(1, [1]);
      const answers: Answer[] = [];
      for (const code of ["NOT_SIGMA_NFT", "MISMATCH", "NO_CODE", "READ_FAILED"]) {
        h.world.live = { ok: false, code, reasons: ["a fixed sentence for the log"], ...(code === "READ_FAILED" ? { detail: "TimeoutError: took too long" } : {}) };
        answers.push(await h.post(tx));
      }
      return answers;
    },
    expect: [NOT_OURS, NOT_OURS, NOT_OURS, CHAIN_DOWN],
  },
  {
    name: "the contract's count is not a number: the counter moves by the one row written",
    run: async (h) => {
      h.collection().minted = 3;
      const tx = h.mintOnChain(1, [4]);
      h.world.totalMinted = undefined;
      return [await h.post(tx)];
    },
    expect: [recorded("mint_1", 4, 4)],
  },
  {
    name: "a caller who is signed out, a body that is not a hash, a collection that does not exist",
    run: async (h) => {
      const tx = h.mintOnChain(1, [1]);
      const answers = [await h.post("0x1234"), await h.post("not json"), await h.post(tx, "col_missing")];
      h.world.user = null;
      answers.push(await h.post(tx));
      return answers;
    },
    expect: [
      { status: 400, body: { error: "INVALID_BODY" } },
      { status: 400, body: { error: "INVALID_BODY" } },
      { status: 404, body: { error: "NOT_FOUND" } },
      { status: 401, body: { error: "UNAUTHORIZED" } },
    ],
  },
  {
    name: "a collection that is not a deployed EVM collection",
    run: async (h) => {
      const tx = h.mintOnChain(1, [1]);
      const answers: Answer[] = [];
      for (const change of [{ deployStatus: "NOT_DEPLOYED" }, { chain: "SOLANA" }, { chain: null }, { contractAddress: null }]) {
        const before = { ...h.collection() };
        Object.assign(h.collection(), change);
        answers.push(await h.post(tx));
        h.db.collections.set(COLLECTION, before);
      }
      return answers;
    },
    expect: [NOT_ON_CHAIN, NOT_ON_CHAIN, NOT_ON_CHAIN, NOT_ON_CHAIN],
  },
  {
    name: "no treasury set on the server, and a caller over the rate limit",
    run: async (h) => {
      const tx = h.mintOnChain(1, [1]);
      h.world.treasury = null;
      const noTreasury = await h.post(tx);
      h.world.treasury = TREASURY;
      h.world.limited = true;
      return [noTreasury, await h.post(tx)];
    },
    expect: [
      { status: 503, body: { error: "TREASURY_NOT_CONFIGURED", message: "Minting isn't available right now — try again shortly." } },
      { status: 429, body: { error: "RATE_LIMITED", retryAfterMs: 1_000, retryAfterSeconds: 1 } },
    ],
  },
];

test("M3: a single-token transaction is answered as before, case by case", async () => {
  for (const { name, run, expect } of SINGLE_TOKEN) {
    const h = harness(NOW);
    assert.deepEqual(await run(h), expect, name);
    for (const opened of h.db.transactions) {
      assert.equal(opened.options, undefined, `${name}: the write of one row is opened with the client's own limits`);
    }
    assert.ok(!h.trace.some((call) => Array.isArray(call) && call[0] === "mint.createMany"), `${name}: one row is one insert`);
  }
});

test(
  "M3: a single-token transaction runs exactly as it did before the change (answers, rows, counter, log, every call)",
  { skip: BEFORE === null && `commit ${BASE.slice(0, 8)} is not in this clone` },
  async () => {
    assert.notEqual(BEFORE, NOW, "the route at the base and the route as it stands are the same text: nothing is being compared");
    for (const { name, run } of SINGLE_TOKEN) {
      const before = harness(BEFORE as string);
      const now = harness(NOW);
      const answersBefore = await run(before);
      const answersNow = await run(now);
      assert.deepEqual(answersNow, answersBefore, `${name}: the answers`);
      assert.deepEqual(now.observed(), before.observed(), `${name}: what the run left behind and every call it made`);
    }
  }
);

/* ── transactions that minted more than one token ─────────────────────── */

test(
  "M3: before the change the same three-token post was refused and left no row",
  { skip: BEFORE === null && `commit ${BASE.slice(0, 8)} is not in this clone` },
  async () => {
    const h = harness(BEFORE as string);
    h.collection().minted = 4;
    const answer = await h.post(h.mintOnChain(1, [5, 6, 7]));
    assert.equal(answer.status, 409);
    assert.equal(answer.body.error, "MULTI_MINT_UNRECORDABLE");
    assert.deepEqual(h.db.mints, [], "three tokens on chain, none in the catalog");
    assert.equal(h.collection().minted, 7, "only the counter followed the chain");
  }
);

/** A drop of 10 with tokens 1..4 already counted, and one transaction that minted 5, 6 and 7. */
function threeTokens(to: [string, string, string] = [MINE, MINE, MINE]) {
  const h = harness(NOW);
  h.collection().minted = 4;
  const tx = h.mintOnChain(1, [{ id: 5, to: to[0] }, { id: 6, to: to[1] }, { id: 7, to: to[2] }]);
  return { h, tx };
}
const token = (tokenId: number, ownerWallet = MINE) => ({ tokenId: String(tokenId), itemIndex: tokenId - 1, ownerWallet, pricePaidWei: PRICE_WEI.toString() });
const ops = (h: Harness) => h.trace.filter((call): call is [string, ...unknown[]] => Array.isArray(call)).map((call) => call[0]);

test("M3: three tokens in one transaction are three rows, with the hash on the lowest id only", async () => {
  const { h, tx } = threeTokens();
  const answer = await h.post(tx);
  assert.deepEqual(answer, {
    status: 200,
    body: { ...recorded("mint_1", 5, 7).body, tokenCount: 3, tokens: [token(5), token(6), token(7)] },
  });
  assert.deepEqual(
    h.rows(),
    [5, 6, 7].map((id, i) => ({
      id: `mint_${i + 1}`,
      collectionId: COLLECTION,
      chain: "ROBINHOOD",
      tokenId: String(id),
      mintAddress: null,
      itemIndex: id - 1,
      ownerWallet: MINE,
      priceMicroUsdAtMint: PRICE_MICRO_USD,
      status: "CONFIRMED",
      txHash: id === 5 ? tx : null,
    }))
  );
  assert.equal(h.collection().minted, 7, "the counter is raised to the chain's count");
  assert.equal(h.collection().status, "LIVE");
  // One transaction holds every write: the hashed row, the rest in one insert, the counter.
  assert.deepEqual(h.db.transactions, [{ options: { timeout: 60_000 }, committed: true }]);
  const from = ops(h).indexOf("$transaction");
  assert.deepEqual(ops(h).slice(from), ["$transaction", "mint.create", "mint.createMany", "collection.updateMany", "collection.findUnique"]);
  assert.ok(h.trace.slice(from + 1).every((call) => Array.isArray(call) && call[2] === true), "no write outside the transaction");
});

test("M3: the lowest id carries the hash whatever order the chain's events arrive in, and each row keeps its own owner", async () => {
  const h = harness(NOW);
  h.collection().minted = 4;
  const tx = h.mintOnChain(1, [{ id: 7, to: MINE_TOO }, 5, { id: 6, to: MINE_TOO }]);
  const answer = await h.post(tx);
  assert.deepEqual(answer.body, { ...recorded("mint_1", 5, 7).body, tokenCount: 3, tokens: [token(5), token(6, MINE_TOO), token(7, MINE_TOO)] });
  assert.deepEqual(h.rows().map((r) => [r.tokenId, r.ownerWallet, r.txHash]), [["5", MINE, tx], ["6", MINE_TOO, null], ["7", MINE_TOO, null]]);
});

test("M3: one token of three to a wallet that is not the caller's refuses the whole post, and no row is written", async () => {
  for (const position of [0, 1, 2]) {
    const to: [string, string, string] = [MINE, MINE, MINE];
    to[position] = SOMEONE_ELSE;
    const { h, tx } = threeTokens(to);
    assert.deepEqual(await h.post(tx), NOT_YOURS, `the other wallet's token is number ${position + 1} of the three`);
    assert.deepEqual(h.db.mints, [], "no row, not even for the caller's own two tokens");
    assert.deepEqual(h.db.transactions, [], "the write was never started");
    // The tokens exist on chain, so the counter still follows the chain, as it
    // did when every multi-token post was refused.
    assert.equal(h.collection().minted, 7);
  }
});

test("M3: one token of three outside the supply refuses the whole post, and no row is written", async () => {
  for (const ids of [[9, 10, 11], [0, 1, 2]]) {
    const h = harness(NOW);
    const tx = h.mintOnChain(1, ids);
    h.world.totalMinted = 10n;
    assert.deepEqual(await h.post(tx), BEYOND_SUPPLY, `tokens ${ids.join(", ")} of a supply of 10`);
    assert.deepEqual(h.db.mints, []);
    assert.deepEqual(h.db.transactions, []);
    assert.equal(h.collection().minted, 10, "the counter follows the chain, capped at the supply");
  }
  // Both faults at once: the wallet is what the caller is told about.
  const h = harness(NOW);
  assert.deepEqual(await h.post(h.mintOnChain(1, [10, { id: 11, to: SOMEONE_ELSE }])), NOT_YOURS);
  assert.deepEqual(h.db.mints, []);
});

test("M3: a single-token post that is refused does not move the counter, as before", async () => {
  const refused: [{ id: number; to: string }, Answer][] = [
    [{ id: 5, to: SOMEONE_ELSE }, NOT_YOURS],
    [{ id: 11, to: MINE }, BEYOND_SUPPLY],
  ];
  for (const [minted, expected] of refused) {
    const h = harness(NOW);
    h.collection().minted = 4;
    assert.deepEqual(await h.post(h.mintOnChain(1, [minted])), expected);
    assert.equal(h.collection().minted, 4, `token ${minted.id}: the counter is where it was`);
    assert.deepEqual(ops(h).filter((op) => op.startsWith("collection.update")), [], `token ${minted.id}: no write to the collection`);
  }
});

test("M3: the hash of a recorded multi-token transaction posted again answers alreadyRecorded and writes nothing", async () => {
  const { h, tx } = threeTokens();
  await h.post(tx);
  const before = { rows: [...h.db.mints], calls: h.trace.length };
  for (let i = 0; i < 3; i++) assert.deepEqual(await h.post(tx), alreadyRecorded(5, 7), "the lowest token, as a single-token repeat answers");
  assert.deepEqual(h.db.mints, before.rows, "zero new rows");
  assert.equal(h.db.transactions.length, 1);
  assert.ok(!ops(h).slice(before.calls).some((op) => op === "readEvmMintsFromTx" || op === "rateLimit"), "a repeat is answered from the catalog alone");
});

test("M3: two posts of one multi-token transaction at once: one records it, the other answers alreadyRecorded", async () => {
  // Both in flight together. The second writer waits on the first's hashed row.
  const { h, tx } = threeTokens();
  const answers = await Promise.all([h.post(tx), h.post(tx)]);
  assert.deepEqual(answers, [
    { status: 200, body: { ...recorded("mint_1", 5, 7).body, tokenCount: 3, tokens: [token(5), token(6), token(7)] } },
    alreadyRecorded(5, 7),
  ]);
  assert.deepEqual(h.rows().map((r) => [r.tokenId, r.txHash]), [["5", tx], ["6", null], ["7", null]], "three rows, not six");
  assert.deepEqual(h.db.transactions.map((t) => t.committed), [true, false], "the loser's whole transaction was rolled back");
  assert.equal(h.collection().minted, 7);

  // The other request finishes between this one's look and its write.
  const late = threeTokens();
  late.h.db.before = (statement) => {
    if (statement.op !== "mint.create") return;
    late.h.db.before = null;
    late.h.db.seedMints(
      [5, 6, 7].map((id) => ({ collectionId: COLLECTION, chain: "ROBINHOOD", tokenId: String(id), itemIndex: id - 1, ownerWallet: MINE, priceMicroUsdAtMint: PRICE_MICRO_USD, status: "CONFIRMED", txHash: id === 5 ? late.tx : null }))
    );
    late.h.collection().minted = 7;
  };
  assert.deepEqual(await late.h.post(late.tx), alreadyRecorded(5, 7));
  assert.equal(late.h.db.mints.length, 3, "the loser added nothing");
  assert.deepEqual(late.h.db.transactions.map((t) => t.committed), [false]);
});

test("M3: a token of the transaction that is already in the catalog under another hash refuses the post and writes nothing", async () => {
  const { h, tx } = threeTokens();
  h.db.seedMints([{ collectionId: COLLECTION, chain: "ROBINHOOD", tokenId: "6", itemIndex: 5, ownerWallet: MINE, priceMicroUsdAtMint: 0n, status: "CONFIRMED", txHash: hash(99) }]);
  assert.deepEqual(await h.post(tx), { status: 409, body: { error: "ALREADY_RECORDED", message: "That token is already recorded." } });
  assert.deepEqual(h.db.mints.map((m) => m.txHash), [hash(99)], "tokens 5 and 7 were not written around it");
  assert.deepEqual(h.db.transactions.map((t) => t.committed), [false]);
  assert.equal(h.collection().minted, 7, "the tokens exist on chain, so the counter still follows the chain");
});

test("M3: a database failure at any statement of the write leaves zero rows, and the counter is then raised to the chain's count", async () => {
  // 2,500 tokens: the hashed row, three inserts of the rest, the counter, the read-back.
  const N = 2_500;
  const ids = Array.from({ length: N }, (_, i) => i + 1);
  const run = async (failAt: number) => {
    const h = harness(NOW);
    h.collection().supply = 3_000;
    const tx = h.mintOnChain(1, ids);
    h.db.before = (statement) => {
      if (statement.inTransaction && statement.nth === failAt) throw new Error("connection reset by peer");
    };
    return { h, answer: await h.post(tx) };
  };
  const clean = await run(0);
  assert.equal(clean.answer.status, 200);
  const from = ops(clean.h).indexOf("$transaction");
  const statements = ops(clean.h).slice(from + 1);
  assert.deepEqual(statements, ["mint.create", "mint.createMany", "mint.createMany", "mint.createMany", "collection.updateMany", "collection.findUnique"]);
  for (let failAt = 1; failAt <= statements.length; failAt++) {
    const { h, answer } = await run(failAt);
    assert.deepEqual(answer, RECORD_FAILED, `statement ${failAt} (${statements[failAt - 1]}) fails`);
    assert.deepEqual(h.db.mints, [], `statement ${failAt} fails: zero rows remain`);
    assert.deepEqual(h.db.transactions.map((t) => t.committed), [false]);
    assert.ok(h.logged.some((line) => line.includes("write failed") && line.includes("connection reset by peer")), "the database's own message goes to the server log");
    // The transaction's own counter write went with its rows. The tokens are
    // on chain all the same, so once the transaction is over the counter is
    // brought up to the chain's count, outside it: what every multi-token
    // post did before this change.
    assert.deepEqual(
      h.trace.slice(ops(h).indexOf("$transaction") + 1 + failAt),
      [
        ["collection.updateMany", { where: { id: COLLECTION, minted: { lt: N } }, data: { minted: N } }, false],
        ["collection.findUnique", { where: { id: COLLECTION }, select: { minted: true, supply: true } }, false],
      ],
      `statement ${failAt} fails: the counter is raised after the transaction, not inside it`
    );
    assert.equal(h.collection().minted, N, `statement ${failAt} fails: the counter is the chain's count`);
    // Nothing is left in the way: the same post then records all of it.
    h.db.before = null;
    assert.equal((await h.post(h.mintOnChain(1, ids))).body.tokenCount, N);
    assert.equal(h.db.mints.length, N);
    assert.equal(h.collection().minted, N);
  }
});

test("M3: a multi-token post whose write fails still raises the counter to the chain's count; a single-token one leaves it alone, as before", async () => {
  // Rows the database keeps refusing, try after try.
  const refused = threeTokens();
  refused.h.db.before = (statement) => {
    if (statement.inTransaction && statement.op === "mint.createMany") throw checkViolation("a_rule_this_test_does_not_know");
  };
  for (const attempt of ["first", "second"]) {
    assert.deepEqual(await refused.h.post(refused.tx), RECORD_FAILED, `${attempt} try`);
    assert.deepEqual(refused.h.db.mints, [], `${attempt} try: zero rows`);
    assert.equal(refused.h.collection().minted, 7, `${attempt} try: 4 counted before, 7 on chain`);
  }
  assert.deepEqual(refused.h.db.transactions.map((t) => t.committed), [false, false]);

  // The write runs past its time limit.
  const slow = threeTokens();
  slow.h.db.statementMs = 30_000;
  assert.deepEqual(await slow.h.post(slow.tx), RECORD_FAILED);
  assert.ok(slow.h.logged.some((line) => line.includes("write failed") && line.includes("60000 ms")), "cut off at the limit a multi-token write is given");
  assert.deepEqual(slow.h.db.mints, []);
  assert.equal(slow.h.collection().minted, 7);

  // The database goes away once the transaction has written its rows and its
  // counter. That counter write is taken back with the rows, and the raise
  // after it fails as well. The caller is still answered, and both failures
  // are in the server log.
  const gone = threeTokens();
  let down = false;
  gone.h.db.before = (statement) => {
    if (statement.inTransaction && statement.op === "collection.findUnique") down = true;
    if (down) throw new Error("connection reset by peer");
  };
  assert.deepEqual(await gone.h.post(gone.tx), RECORD_FAILED);
  assert.deepEqual(
    ops(gone.h).slice(ops(gone.h).indexOf("$transaction") + 1),
    ["mint.create", "mint.createMany", "collection.updateMany", "collection.findUnique", "collection.updateMany"],
    "the counter was written inside the transaction, the read-back failed, the raise after it was tried"
  );
  assert.deepEqual(gone.h.db.mints, []);
  assert.equal(gone.h.collection().minted, 4, "the counter write made inside the transaction went with its rows");
  assert.deepEqual(gone.h.logged, [
    "error: [collections/evm/mints] write failed: connection reset by peer",
    "error: [collections/evm/mints] counter update failed: connection reset by peer",
  ]);

  // One token: the counter is not touched when the write fails, as before.
  const one = harness(NOW);
  one.collection().minted = 4;
  failOn(one, "mint.create");
  assert.deepEqual(await one.post(one.mintOnChain(1, [5])), RECORD_FAILED);
  assert.equal(one.collection().minted, 4, "one token: the counter is where it was");
  assert.deepEqual(ops(one).filter((op) => op.startsWith("collection.update")), [], "one token: no write to the collection");
});

test("M3: 500 tokens in one transaction: 500 rows, one hash, the same two inserts", async () => {
  const N = 500;
  const h = harness(NOW);
  h.collection().supply = 500;
  const tx = h.mintOnChain(1, Array.from({ length: N }, (_, i) => N - i));
  const answer = await h.post(tx);
  assert.equal(answer.status, 200);
  assert.equal(answer.body.tokenCount, N);
  assert.deepEqual(answer.body.tokens, Array.from({ length: N }, (_, i) => token(i + 1)));
  assert.deepEqual({ ...answer.body, tokenCount: undefined, tokens: undefined }, { ...recorded("mint_1", 1, N, N).body, tokenCount: undefined, tokens: undefined });
  const rows = h.rows();
  assert.equal(rows.length, N);
  assert.deepEqual(rows.map((r) => r.itemIndex), Array.from({ length: N }, (_, i) => i), "every token has its own row and its own item index");
  assert.deepEqual(rows.filter((r) => r.txHash !== null).map((r) => r.tokenId), ["1"], "one row carries the hash: the lowest token's");
  const odd = rows.filter((r) => !(r.status === "CONFIRMED" && r.ownerWallet === MINE && r.priceMicroUsdAtMint === PRICE_MICRO_USD && r.mintAddress === null));
  assert.equal(odd.length, 0, "every row is confirmed, the caller's, at the collection's price");
  assert.equal(h.collection().minted, N);
  assert.equal(h.collection().status, "SOLD_OUT", "a mint that completes the supply marks the drop sold out");
  const from = ops(h).indexOf("$transaction");
  assert.deepEqual(ops(h).slice(from + 1), ["mint.create", "mint.createMany", "collection.updateMany", "collection.updateMany", "collection.findUnique"]);
  assert.deepEqual(await h.post(tx), alreadyRecorded(1, N, N));
});

test("M3: the size of a mint changes how many inserts are made, nothing else", async () => {
  const insertSizes = async (n: number) => {
    const h = harness(NOW);
    h.collection().supply = 100_000;
    const answer = await h.post(h.mintOnChain(1, Array.from({ length: n }, (_, i) => i + 1)));
    assert.equal(answer.status, 200, `${n} tokens`);
    assert.equal(h.db.mints.length, n, `${n} tokens are ${n} rows`);
    assert.equal(h.db.mints.filter((m) => m.txHash !== null).length, 1);
    assert.equal(h.collection().minted, n);
    assert.equal(h.db.transactions.length, 1, `${n} tokens are written in one transaction`);
    return h.trace.flatMap((call) => (Array.isArray(call) && call[0] === "mint.createMany" ? [(call[1] as { data: unknown[] }).data.length] : []));
  };
  assert.deepEqual(await insertSizes(2), [1]);
  assert.deepEqual(await insertSizes(1_001), [1_000]);
  assert.deepEqual(await insertSizes(1_002), [1_000, 1]);
  assert.deepEqual(await insertSizes(2_500), [1_000, 1_000, 499]);
  assert.deepEqual(await insertSizes(10_000), [...Array.from({ length: 9 }, () => 1_000), 999]);
});

test("M3: a large mint on a slow database is not cut off by the limit a single row is written under", async () => {
  // Each statement takes two seconds on the transaction's clock; the client's
  // own limit for a transaction is five.
  const slow = async (tokens: number[]) => {
    const h = harness(NOW);
    h.collection().supply = 3_000;
    h.db.statementMs = 2_000;
    return { h, answer: await h.post(h.mintOnChain(1, tokens)) };
  };
  const many = await slow(Array.from({ length: 2_500 }, (_, i) => i + 1));
  assert.equal(many.answer.status, 200, "six statements, twelve seconds: recorded");
  assert.equal(many.h.db.mints.length, 2_500);
  // The stand-in does cut a transaction off at its limit: the single row's
  // write, three statements at two seconds, is refused whole.
  const one = await slow([1]);
  assert.deepEqual(one.answer, RECORD_FAILED);
  assert.deepEqual(one.h.db.mints, []);
});

test("M3: when the contract's count is not a number, the counter moves by the number of rows written", async () => {
  const { h, tx } = threeTokens();
  h.world.totalMinted = undefined;
  const answer = await h.post(tx);
  assert.equal(answer.body.minted, 7, "4 counted before, 3 rows written");
  assert.equal(h.collection().minted, 7);
  assert.equal(h.db.mints.length, 3);
  assert.deepEqual(ops(h).filter((op) => op.startsWith("collection.update")), ["collection.update"], "one increment, by the rows written");
  // More rows than the supply has room for: the counter's own rule refuses the write, rows and all.
  const full = threeTokens();
  full.h.world.totalMinted = undefined;
  full.h.collection().minted = 9;
  assert.deepEqual(await full.h.post(full.tx), RECORD_FAILED);
  assert.deepEqual(full.h.db.mints, []);
  assert.equal(full.h.collection().minted, 9);
});

test("M3: a read that reports success with no mints is refused, never written", async () => {
  const h = harness(NOW);
  h.world.receipts.set(hash(1), { ok: true, mints: [], from: MINE, value: 0n, blockNumber: 1n });
  assert.deepEqual(await h.post(hash(1)), { status: 409, body: { error: "NO_MINTS", message: NOT_MATCHED } });
  assert.deepEqual(h.db.mints, []);
  assert.deepEqual(h.db.transactions, []);
});

test("M3: the stand-in database refuses what the real tables refuse", async () => {
  const h = harness(NOW);
  const evm = { collectionId: COLLECTION, chain: "ROBINHOOD", ownerWallet: MINE, priceMicroUsdAtMint: 0n, status: "CONFIRMED" };
  const write = (rows: Partial<MintRow>[]) => h.db.client.mint.createMany({ data: rows });
  // Many rows without a hash are allowed; a hash, and an item index within a collection, only once.
  await write([{ ...evm, tokenId: "1", itemIndex: 0, txHash: hash(1) }, { ...evm, tokenId: "2", itemIndex: 1 }, { ...evm, tokenId: "3", itemIndex: 2 }]);
  await assert.rejects(write([{ ...evm, tokenId: "4", itemIndex: 3, txHash: hash(1) }]), { code: "P2002" });
  await assert.rejects(write([{ ...evm, tokenId: "2", itemIndex: 1 }]), { code: "P2002" });
  await assert.rejects(write([{ ...evm, tokenId: "8", itemIndex: 7 }, { ...evm, tokenId: "8", itemIndex: 7 }]), { code: "P2002" });
  await write([{ ...evm, collectionId: "col_2", tokenId: "2", itemIndex: 1 }]);
  // The row's CHECKs: an EVM row names a token and no mint address; a price is not negative.
  await assert.rejects(write([{ ...evm, itemIndex: 5 }]), /Mint_asset_ref_matches_chain_ck/);
  await assert.rejects(write([{ ...evm, tokenId: "6", itemIndex: 5, mintAddress: "So1anaAddress" }]), /Mint_asset_ref_matches_chain_ck/);
  await assert.rejects(write([{ ...evm, tokenId: "6", itemIndex: 5, priceMicroUsdAtMint: -1n }]), /Mint_price_sane_ck/);
  assert.equal(h.db.mints.length, 4, "a refused insert leaves nothing behind");
  // The counter's CHECK, and a transaction that throws.
  await assert.rejects(h.db.client.collection.update({ where: { id: COLLECTION }, data: { minted: { increment: 11 } } }), /Collection_minted_within_supply_ck/);
  await assert.rejects(
    h.db.client.$transaction(async (db) => {
      await db.mint.create({ data: { ...evm, tokenId: "9", itemIndex: 8 } });
      await db.collection.update({ where: { id: COLLECTION }, data: { minted: { increment: 1 } } });
      throw new Error("after both writes");
    }),
    /after both writes/
  );
  assert.equal(h.db.mints.length, 4);
  assert.equal(h.collection().minted, 0);
});
