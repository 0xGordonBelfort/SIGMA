// Self-check for the two small tables of orders that fill by themselves:
// permitStore.ts, statement for statement, against the in-memory ones
// (permit/memory.ts).
// Run:
//   npx tsx src/lib/orders/server/permitStore.check.ts
// One drawn story again, by itself (one that fails says its seed):
//   npx tsx src/lib/orders/server/permitStore.check.ts 1234
//
// NO DATABASE, NO NETWORK, NO KEY. `@/lib/prisma` is a stand-in kept in this
// file's memory, with the tables' columns and their four CHECKs read from the SQL
// file (prisma/sql/2026-12-29-spot-order-permits.sql). Another request can be cut
// in before any statement: what is there then, and what each was answered, must be
// what one after the other would have given.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { Try, TryStore } from "../hand/ports";
import { createMemoryPermitStore, createMemoryTryStore } from "../permit/memory";
import type { PermitRow, PermitStore } from "../permit/ports";
import type { Grant, PermitWallet } from "../permit/types";

process.env.DATABASE_URL = "postgresql://nobody@orders-check.invalid:1/none";
process.env.DIRECT_URL = process.env.DATABASE_URL;

let pass = 0;
let fail = 0;
let finished = false;
process.on("exit", () => {
  if (finished) return;
  console.error("FAIL the check stopped in the middle");
  process.exitCode = 1;
});
function check(name: string, ok: boolean, got?: unknown) {
  if (ok) pass += 1;
  else {
    fail += 1;
    if (fail < 20) console.error(`FAIL ${name}${got === undefined ? "" : `: ${show(got)}`}`);
  }
}
const show = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x));
const eq = (a: unknown, b: unknown) => isDeepStrictEqual(a, b);
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ─────────────────────────── the tables, from the SQL file ───────────────────────────

const SQL = readFileSync(join(__dirname, "../../../../prisma/sql/2026-12-29-spot-order-permits.sql"), "utf8").replace(/^\s*--.*$/gm, "");
type Row = Record<string, unknown>;
interface Column {
  type: string;
  notNull: boolean;
  fallback: unknown;
}
function columnsOf(table: string): Map<string, Column> {
  const body = new RegExp(`CREATE TABLE "${table}" \\(([\\s\\S]*?)\\n\\);`).exec(SQL)?.[1] ?? "";
  const out = new Map<string, Column>();
  for (const line of body.split("\n")) {
    const m = /^\s*"(\w+)" (.+?),?\s*$/.exec(line);
    if (!m) continue;
    const said = / DEFAULT (.+)$/.exec(m[2])?.[1];
    out.set(m[1], {
      type: m[2].split(" NOT NULL")[0].split(" DEFAULT")[0].trim(),
      notNull: / NOT NULL/.test(m[2]),
      fallback: said === undefined ? undefined : said === "CURRENT_TIMESTAMP" ? new Date(0) : said === "false" ? false : Number(said),
    });
  }
  return out;
}
/** The four CHECKs, each beside its own words in the file: were those to change,
 *  the first check below says so. */
const RULES: { table: string; name: string; says: string; holds: (r: Row) => boolean }[] = [
  {
    table: "SpotOrderPermit",
    name: "SpotOrderPermit_seen_is_whole_check",
    says: `"verifiedAt" IS NULL OR ("privyWalletId" IS NOT NULL AND "listId" IS NOT NULL AND "signerId" IS NOT NULL AND "grants" IS NOT NULL)`,
    holds: (r) => r.verifiedAt === null || (r.privyWalletId !== null && r.listId !== null && r.signerId !== null && r.grants !== null),
  },
  {
    table: "SpotOrderPermit",
    name: "SpotOrderPermit_ask_is_whole_check",
    says: `(("askId" IS NULL) = ("askGrants" IS NULL)) AND (("askId" IS NULL) = ("askExpiresAt" IS NULL)) AND ("askTakenAt" IS NULL OR "askId" IS NOT NULL)`,
    holds: (r) => (r.askId === null) === (r.askGrants === null) && (r.askId === null) === (r.askExpiresAt === null) && (r.askTakenAt === null || r.askId !== null),
  },
  { table: "SpotOrderTry", name: "SpotOrderTry_counts_check", says: `"tries" >= 0 AND "slide" >= 0`, holds: (r) => (r.tries as number) >= 0 && (r.slide as number) >= 0 },
  {
    table: "SpotOrderTry",
    name: "SpotOrderTry_sent_is_whole_check",
    says: `(("ref" IS NULL) = ("signed" IS NULL)) AND ("ref" IS NULL OR (("lastBlock" IS NULL) <> ("deadline" IS NULL) AND NOT "settled"))`,
    holds: (r) => (r.ref === null) === (r.signed === null) && (r.ref === null || ((r.lastBlock === null) !== (r.deadline === null) && r.settled === false)),
  },
];

// ─────────────────────────── the stand-in ───────────────────────────

/** What a statement is until it is awaited, or handed to a transaction. */
interface Lazy<T> extends PromiseLike<T> {
  run(): T;
}
const DB_NULL = Symbol("Prisma.DbNull");

class Table {
  readonly rows: Row[] = [];
  private made = 0;
  constructor(
    private readonly db: Database,
    private readonly name: string,
    private readonly key: string,
    private readonly unique: string[]
  ) {}
  private get columns() {
    const its = columnsOf(this.name);
    if (its.size === 0) throw new Error(`check: no table ${this.name} in the file`);
    return its;
  }
  private kept(name: string, value: unknown): unknown {
    const c = this.columns.get(name);
    if (!c) throw new Error(`check: ${this.name} has no column ${name}`);
    if (value === DB_NULL || value === null) {
      if (c.notNull) throw new Error(`check: ${name} was left empty`);
      return null;
    }
    const fits =
      c.type === "TEXT" ? typeof value === "string" && value.length > 0
      : c.type === "INTEGER" ? Number.isInteger(value) && Math.abs(value as number) < 2 ** 31
      : c.type === "BIGINT" ? typeof value === "bigint"
      : c.type === "BOOLEAN" ? typeof value === "boolean"
      : c.type === "JSONB" ? typeof value === "object"
      : c.type === "TIMESTAMP(3)" ? value instanceof Date && Number.isFinite(value.getTime())
      : false;
    if (!fits) throw new Error(`check: ${name} (${c.type}) was given ${show(value)}`);
    // (JSON comes back as JSON: an undefined in it is gone.)
    return c.type === "JSONB" ? JSON.parse(JSON.stringify(value)) : value;
  }
  private held(row: Row) {
    for (const r of RULES) if (r.table === this.name && !r.holds(row)) throw new Error(`${r.name} refuses ${show(row)}`);
  }
  private matches(row: Row, where: Row): boolean {
    return Object.entries(where).every(([name, want]) => {
      if (name === "OR") return (want as Row[]).some((w) => this.matches(row, w));
      if (name === "AND") return (want as Row[]).every((w) => this.matches(row, w));
      if (!this.columns.has(name)) throw new Error(`check: ${this.name} has no column ${name}`);
      const is = row[name];
      const plain = (v: unknown) => (v instanceof Date ? v.getTime() : v);
      if (want === null || typeof want !== "object" || want instanceof Date) return want === null ? is === null : is !== null && plain(is) === plain(want);
      return Object.entries(want).every(([op, value]) => {
        if (op === "not" && value === null) return is !== null;
        if (op === "in") return is !== null && (value as unknown[]).includes(is);
        // (A comparison with nothing is not true.)
        if (is === null) return false;
        const [a, b] = [plain(is) as number, plain(value) as number];
        if (op === "lte") return a <= b;
        if (op === "lt") return a < b;
        if (op === "gt") return a > b;
        throw new Error(`check: "${op}" is not modelled`);
      });
    });
  }
  private statement<T>(op: string, run: () => T): Lazy<T> {
    return {
      run,
      then: (ok, no) =>
        this.db
          .step(`${this.name}.${op}`)
          .then(run)
          .then(ok, no),
    };
  }
  findMany = ({ where }: { where: Row }) => this.statement("findMany", () => this.rows.filter((r) => this.matches(r, where)).map((r) => ({ ...r })));
  findUnique = ({ where }: { where: Row }) =>
    this.statement("findUnique", () => {
      const [name, value] = Object.entries(where)[0];
      const by = name === this.key ? { [name]: value } : (value as Row);
      const row = this.rows.find((r) => this.matches(r, by));
      return row ? { ...row } : null;
    });
  updateMany = ({ where, data }: { where: Row; data: Row }) =>
    this.statement("updateMany", () => {
      const found = this.rows.filter((r) => this.matches(r, where));
      for (const row of found) {
        const next = { ...row };
        for (const [name, value] of Object.entries(data)) if (value !== undefined) next[name] = this.kept(name, value);
        this.held(next);
        Object.assign(row, next);
      }
      return { count: found.length };
    });
  createMany = ({ data, skipDuplicates }: { data: Row[]; skipDuplicates?: boolean }) =>
    this.statement("createMany", () => {
      let count = 0;
      for (const one of data) {
        const row: Row = {};
        for (const [name, c] of this.columns) {
          const given = name in one ? one[name] : name === "id" ? `permit-${this.made + 1}` : name === "updatedAt" ? new Date(0) : c.fallback;
          row[name] = given === undefined || given === null ? this.kept(name, null) : this.kept(name, given);
        }
        this.held(row);
        const twin = this.rows.some((r) => this.unique.every((u) => r[u] === row[u]));
        if (twin && !skipDuplicates) throw new Error("unique");
        if (twin) continue;
        this.made += 1;
        this.rows.push(row);
        count += 1;
      }
      return { count };
    });
}

class Database {
  readonly spotOrderPermit = new Table(this, "SpotOrderPermit", "id", ["userId", "chain", "network", "wallet"]);
  readonly spotOrderTry = new Table(this, "SpotOrderTry", "orderId", ["orderId"]);
  /** Before which statement something is cut in, and what. */
  private cut: { left: number; run: () => Promise<void> } | null = null;
  statements = 0;
  /** The last one, for whoever has to find out where a story went wrong. */
  at = "";
  async step(op: string): Promise<void> {
    this.at = op;
    this.statements += 1;
    if (this.cut === null || (this.cut.left -= 1) >= 0) return;
    const { run } = this.cut;
    this.cut = null;
    await run();
  }
  before(nth: number, run: () => Promise<void>) {
    this.cut = { left: nth, run };
  }
  disarm(): boolean {
    const unused = this.cut !== null;
    this.cut = null;
    return unused;
  }
  /** All of them, with nobody in between. (Each write in it guards itself, and
   *  the pair is one: the rows it makes and the rows it changes.) */
  $transaction = async (work: Lazy<unknown>[]) => {
    await this.step("transaction");
    return work.map((w) => w.run());
  };
}

const door: { prisma: Database | null } = { prisma: null };
function load(): { permits: () => PermitStore; tries: () => TryStore } {
  const stub = (id: string, exports: unknown) => {
    const path = require.resolve(id);
    require.cache[path] = { id: path, filename: path, loaded: true, exports, children: [], paths: [] } as unknown as NodeJS.Module;
  };
  const resolve = (module as unknown as { constructor: { _resolveFilename: (r: string, ...rest: unknown[]) => string } }).constructor;
  const was = resolve._resolveFilename;
  const empty = join(__dirname, "permitStore.check.empty.js");
  resolve._resolveFilename = function (request: string, ...rest: unknown[]) {
    return request === "server-only" ? empty : was.call(this, request, ...rest);
  };
  require.cache[empty] = { id: empty, filename: empty, loaded: true, exports: {}, children: [], paths: [] } as unknown as NodeJS.Module;
  stub("../../prisma.ts", new Proxy({}, { get: (_t, key) => (key === "prisma" ? new Proxy({}, { get: (_x, k) => Reflect.get(door.prisma as object, k) }) : undefined) }));
  const client = require.resolve("@prisma/client");
  require.cache[client] = { id: client, filename: client, loaded: true, exports: { Prisma: { DbNull: DB_NULL } }, children: [], paths: [] } as unknown as NodeJS.Module;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const made = require("./permitStore") as typeof import("./permitStore");
  return { permits: made.createPrismaPermitStore, tries: made.createPrismaTryStore };
}

// ─────────────────────────── the stories ───────────────────────────

const T0 = Date.UTC(2026, 11, 29, 12);
const WALLETS: PermitWallet[] = [
  { chain: "solana", network: "devnet", address: "WaLLetOne" },
  { chain: "robinhood", network: "46630", address: "0x01" },
  { chain: "solana", network: "mainnet-beta", address: "WaLLetOne" },
];
const NETWORKS = [WALLETS[0], WALLETS[1]];
const grant = (n: number): Grant => ({ order: `o${n}`, token: "MemeMint", side: "buy", most: "10", least: "5", until: 1_800_000_000 + n, curve: true, pool: null, program: n % 2 ? "prog" : null });
type Call = (s: PermitStore, now: number) => Promise<unknown>;

let asked = 0;
function drawn(r: () => number, rows: readonly PermitRow[]): { label: string; call: Call } {
  const pick = <T>(of: readonly T[]): T => of[Math.floor(r() * of.length)];
  const user = pick(["ann", "bob"]);
  const wallets = WALLETS.filter(() => r() < 0.6);
  // (Mostly the same few, or two at once would hardly ever meet.)
  const row = r() < 0.7 ? rows[0] : pick(rows);
  const id = r() < 0.05 || !row ? "nobody" : row.id;
  // An ask's id is given out once. What is taken, seen or dropped is mostly the
  // one that is out.
  const fresh = `ask-${(asked += 1)}`;
  const ask = (r() < 0.8 ? row?.ask?.id : null) ?? `ask-${asked - 1 - Math.floor(r() * 6)}`;
  const n = Math.floor(r() * 9);
  const forMs = pick([-1, 5_000, 120_000]);
  const was = pick([null, "list-0", "list-1"]);
  const is = { walletId: "w", listId: `list-${n % 2}`, signerId: `key-${n % 3}` };
  const verified: [string, Call] = [`verified ${id} ${ask}`, (s, now) => s.verified(id, ask, n, now)];
  // (What an owner said is on its way for a while, and can come in after something
  // that they said later.)
  const ago = pick([0, 0, 1, 20_000, 90_000]);
  const seen = r() < 0.8 ? (row?.verifiedAt ?? null) : pick([null, T0]);
  const all: [string, Call][] = [
    [`allow ${user} ${wallets.length} ${ago}`, (s, now) => s.allow(user, wallets, now - ago)],
    [`allow ${user} ${wallets.length} ${ago}`, (s, now) => s.allow(user, wallets, now - ago)],
    [`turnOff ${user} ${wallets.length} ${ago}`, (s, now) => s.turnOff(user, wallets, now - ago)],
    [`add ${user} ${wallets.length}`, (s) => s.add(user, wallets)],
    [`setList ${id} ${was}→${is.listId}`, (s, now) => s.setList(id, was, is, now)],
    [`setAsk ${id} ${fresh}`, (s, now) => s.setAsk(id, { id: fresh, grants: [grant(n)], expiresAt: now + forMs }, now)],
    [`setAsk ${id} ${fresh}`, (s, now) => s.setAsk(id, { id: fresh, grants: n === 0 ? [] : [grant(n), grant(n + 1)], expiresAt: now + forMs }, now)],
    [`takeAsk ${id} ${ask}`, (s, now) => s.takeAsk(id, ask, now)],
    [`takeAsk ${id} ${ask}`, (s, now) => s.takeAsk(id, ask, now)],
    verified,
    verified,
    verified,
    [`dropAsk ${id} ${ask}`, (s, now) => s.dropAsk(id, ask, now)],
    [`signerGone ${id}`, (s, now) => s.signerGone(id, now)],
    [`doubt ${id} ${seen}`, (s) => s.doubt(id, seen)],
  ];
  const [label, call] = pick(all);
  return { label, call };
}
const everything = async (s: PermitStore): Promise<PermitRow[]> => (await s.ofAccount("ann", WALLETS)).concat(await s.ofAccount("bob", WALLETS)).sort((a, b) => (a.id < b.id ? -1 : 1));

/** The memory's rows, as they are now, in a store of their own. */
function copyOf(from: ReturnType<typeof createMemoryPermitStore>) {
  const s = createMemoryPermitStore();
  s.rows.push(...structuredClone(from.rows));
  return s;
}

async function story(make: () => PermitStore, seed: number, tell = false) {
  const r = rng(seed);
  asked = 0;
  door.prisma = new Database();
  const db = door.prisma;
  const real = make();
  let ref = createMemoryPermitStore();
  let now = T0;
  const met = { cuts: 0, either: 0, said: new Set<string>() };
  for (let i = 0; i < 60; i += 1) {
    now += Math.floor(r() * 40_000);
    const one = drawn(r, ref.rows);
    const where = `story ${seed}, call ${i} (${one.label})`;
    if (r() < 0.35) {
      // Another request, cut in before one of this one's statements.
      const two = drawn(r, ref.rows);
      let second: unknown;
      db.before(Math.floor(r() * 4), async () => {
        second = await two.call(real, now);
      });
      const first = await one.call(real, now);
      if (db.disarm()) second = await two.call(real, now);
      met.cuts += 1;
      const is = await everything(real);
      const [ab, ba] = [copyOf(ref), copyOf(ref)];
      const abSaid = [await one.call(ab, now), await two.call(ab, now)];
      const second2 = await two.call(ba, now);
      const baSaid = [await one.call(ba, now), second2];
      const asAb = eq(is, await everything(ab)) && eq([first, second], abSaid);
      const asBa = eq(is, await everything(ba)) && eq([first, second], baSaid);
      if (asAb && asBa) met.either += 1;
      check(`${where} with ${two.label} cut in: as one after the other`, asAb || asBa, { is, ab: ab.rows, ba: ba.rows, first, second });
      ref = asAb ? ab : ba;
      if (!asAb && !asBa) return met;
    } else {
      const [a, b] = [await one.call(real, now), await one.call(ref, now)];
      if (a !== null && a !== false) met.said.add(one.label.split(" ")[0]);
      check(`${where}: the same answer`, eq(a, b), [a, b]);
      const [x, y] = [await everything(real), await everything(ref)];
      check(`${where}: the same rows`, eq(x, y), [x, y]);
      if (!eq(x, y)) return met;
    }
    if (tell) console.log(`${i} ${one.label}: ${show(await everything(real))}`);
  }
  return met;
}

async function tries(make: () => TryStore) {
  door.prisma = new Database();
  const db = door.prisma;
  const s = make();
  const one = (over: Partial<Try> = {}): Try => ({ orderId: "o1", readyAt: T0, tries: 0, nextAt: null, slide: 1, sent: null, settled: false, ...over });
  const sol = one({ sent: { ref: "sig:1", bytes: "AAA=", lastBlock: 300_000_123, deadline: null } });
  await s.put(sol, T0);
  check("a trade of Solana's comes back as it was written", eq((await s.of(["o1", "o2"])).get("o1"), sol) && !(await s.of(["o1", "o2"])).has("o2"));
  const evm = one({ slide: 2, tries: 1, nextAt: T0 + 5, sent: { ref: "0x2", bytes: "0x02", lastBlock: null, deadline: T0 + 60_000 } });
  await s.put(evm, T0);
  check("... and one of Robinhood's, in its place", eq((await s.of(["o1"])).get("o1"), evm) && db.spotOrderTry.rows.length === 1);
  const over = one({ slide: 2, tries: 2, settled: true, nextAt: T0 + 9 });
  await s.put(over, T0);
  check("over, nothing of it is left", eq((await s.of(["o1"])).get("o1"), over));
  await s.put(sol, T0);
  check("a word of an earlier slide changes nothing", eq((await s.of(["o1"])).get("o1"), over));
  check("nothing is asked of nobody", (await s.of([])).size === 0);
  // Two that write the first one at the same moment: whichever slide is later stays.
  for (const [mine, theirs] of [[1, 2], [2, 1], [3, 3]]) {
    for (let nth = 0; nth < 3; nth += 1) {
      door.prisma = new Database();
      const at = make();
      const a = one({ slide: mine, tries: 10 });
      const b = one({ slide: theirs, tries: 20 });
      door.prisma.before(nth, () => at.put(b, T0));
      await at.put(a, T0);
      if (door.prisma.disarm()) await at.put(b, T0);
      const is = (await at.of(["o1"])).get("o1");
      check(`two at once (${mine} and ${theirs}, at ${nth}): the later slide's stays`, mine === theirs ? eq(is, a) || eq(is, b) : eq(is, mine > theirs ? a : b), is);
    }
  }
  const mem = createMemoryTryStore();
  await mem.put(over, T0);
  await mem.put(sol, T0);
  check("the one in memory goes by the same rule", eq((await mem.of(["o1"])).get("o1"), over));
}

(async () => {
  const flat = SQL.replace(/\s+/g, " ").replace(/\( /g, "(").replace(/ \)/g, ")");
  const named = [...flat.matchAll(/ADD CONSTRAINT "(\w+_check)" CHECK \((.+?)\);/g)].map((m) => [m[1], m[2]]);
  check("the four CHECKs of the file are the four that are held here", eq(named, RULES.map((r) => [r.name, r.says])), named);

  const { permits, tries: tryStore } = load();
  const only = Number(process.argv[2]);
  if (only) {
    await story(permits, only, true);
  } else {
    await tries(tryStore);
    let [cuts, either] = [0, 0];
    const often = new Map<string, number>();
    for (let seed = 1; seed <= 400; seed += 1) {
      const met = await story(permits, seed);
      cuts += met.cuts;
      either += met.either;
      for (const what of met.said) often.set(what, (often.get(what) ?? 0) + 1);
    }
    check("asked, taken and seen, each in many of them", ["setList", "setAsk", "takeAsk", "verified"].every((what) => (often.get(what) ?? 0) >= 60), [...often]);
    check("many were cut in, and the order of two mattered in many of them", cuts > 5_000 && cuts - either > 200, [cuts, either]);

    // What was kept in a form nobody can read.
    door.prisma = new Database();
    const s = permits();
    await s.allow("ann", [WALLETS[0]], T0);
    const [row] = await s.ofAccount("ann", NETWORKS);
    await s.setList(row.id, null, { walletId: "w", listId: "l", signerId: "k" }, T0);
    await s.setAsk(row.id, { id: "a", grants: [grant(1)], expiresAt: T0 + 1_000 }, T0);
    await s.takeAsk(row.id, "a", T0);
    await s.verified(row.id, "a", 1, T0);
    const seen = await s.ofWallet("ann", WALLETS[0]);
    check("what was seen is there", seen !== null && eq(seen.grants, [grant(1)]) && seen.verifiedAt === T0 && seen.signerId === "k" && seen.rulesVersion === 1, seen);
    door.prisma.spotOrderPermit.rows[0].grants = [{ order: 5 }];
    const odd = await s.ofWallet("ann", WALLETS[0]);
    check("grants that cannot be read were never seen", odd?.grants === null && odd.verifiedAt === null, odd);
    check("a wallet with no row has none", (await s.ofWallet("ann", WALLETS[1])) === null && (await s.ofWallet("bob", WALLETS[0])) === null);
    // What they said last holds, whatever comes in last.
    const off = async () => (await s.ofAccount("ann", NETWORKS)).map((r) => r.offAt);
    await s.turnOff("ann", [WALLETS[0]], T0 + 500);
    check("off since they said so, and what was seen is not relied on", eq(await off(), [T0 + 500]) && (await s.ofWallet("ann", WALLETS[0]))?.verifiedAt === null);
    await s.allow("ann", NETWORKS, T0 + 400);
    check("a yes from before that: it stays off", eq(await off(), [T0 + 500, null]));
    await s.turnOff("ann", NETWORKS, T0 + 450);
    await s.add("ann", NETWORKS);
    check("the same no once more, and a wallet that is there already, change nothing on it", eq(await off(), [T0 + 500, T0 + 450]));
    await s.allow("ann", NETWORKS, T0 + 501);
    check("a yes from after it", eq(await off(), [null, null]));
    check("an account's are those of the networks asked for", eq((await s.ofAccount("ann", [WALLETS[2]])).length, 0) && (await s.ofAccount("ann", [])).length === 0);
  }
  finished = true;
  console.log(`permits: ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exitCode = 1;
})().catch((e) => {
  finished = true;
  console.error(`FAIL the check stopped: ${(e as Error).stack ?? e}`);
  process.exitCode = 1;
});
