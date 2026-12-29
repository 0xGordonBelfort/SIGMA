// An imitation of the database, for checks of the money paths. The app never
// imports it.
//
// It keeps the tables an order touches in memory, and behaves like Postgres
// where that decides about money:
//
//  · a transaction commits whole or not at all, and a throw rolls it back;
//  · a write waits for the open transaction that holds its row or its unique
//    key, then looks at the row again; a read sees what is committed, and what
//    its own transaction has written;
//  · a unique index refuses the second row with Prisma's own P2002;
//  · a balance moves by the guarded UPDATE, which answers 0 at the floor;
//  · entries that do not balance never commit (the trigger in 003-ledger.sql).
//
// And it does two things no real database can be asked for: it stops its caller
// dead before the n-th statement, and it lets two callers take turns in any
// order a check likes.

import { Prisma } from "@prisma/client";

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

const TABLES = ["crossChainIntent", "ledgerAccount", "ledgerTransfer", "ledgerEntry", "wallet"] as const;
type Table = (typeof TABLES)[number];
type Tables = Record<Table, Map<string, Row>>;

const UNIQUE: Partial<Record<Table, string[]>> = {
  crossChainIntent: ["idempotencyKey"],
  ledgerTransfer: ["idempotencyKey"],
  ledgerAccount: ["ownerType", "ownerId", "kind", "currency", "caip2"],
};

const DEFAULTS: Partial<Record<Table, Row>> = {
  crossChainIntent: {
    buyFilledRaw: null, providerOrderId: null, lastValidBlockHeight: null, builtMessageHash: null,
    sourceTxId: null, destTxId: null, lockTransferId: null, settleTransferId: null, feeMicroUsd: 0n,
    strandedCaip2: null, strandedToken: null, strandedRaw: null, failureCode: null, terminalAt: null,
  },
  ledgerAccount: { currency: "USD", caip2: "", balanceMicroUsd: 0n, hasFloor: true },
  ledgerTransfer: { naturalKey: null, attempt: 0, status: "POSTED", reversalOfId: null, metadata: null },
};

const empty = (): Tables => Object.fromEntries(TABLES.map((t) => [t, new Map()])) as Tables;

/** The process that was talking to the database is gone. */
export class Stopped extends Error {
  constructor() {
    super("stopped here");
  }
}

/** One open transaction: what it wrote, and what others wait for. */
class Open {
  readonly wrote = empty();
  readonly holds = new Set<string>();
  finish!: () => void;
  readonly over = new Promise<void>((done) => (this.finish = done));
}

type FindArgs = {
  where?: Where;
  orderBy?: Record<string, "asc" | "desc">;
  skip?: number;
  take?: number;
};

export class ImitationDb {
  private tables = empty();
  private locks = new Map<string, Open>();
  private made = 0;

  /** Statements asked for so far, each COMMIT included. */
  statements = 0;
  /** Stop the caller before this one, counting from 1, and every one after. */
  stopBefore = Infinity;
  /** Awaited before every statement. A check puts its random waits here. */
  turn: () => Promise<void> = async () => {};

  reset() {
    this.tables = empty();
    this.locks.clear();
    this.statements = 0;
    this.stopBefore = Infinity;
    this.turn = async () => {};
  }

  /** What is committed, for a check to look at. Not a statement. */
  rows(table: Table, where: Where = {}): Row[] {
    return [...this.tables[table].values()].filter((r) => this.fits(table, r, where));
  }

  /* ───────────── statements ───────────── */

  private async statement() {
    await this.turn();
    if (++this.statements >= this.stopBefore) throw new Stopped();
  }

  private view(table: Table, tx?: Open): Row[] {
    const own = tx?.wrote[table];
    if (!own?.size) return [...this.tables[table].values()];
    return [...new Map([...this.tables[table], ...own]).values()];
  }

  private fits(table: Table, row: Row, where: Where, tx?: Open): boolean {
    return Object.entries(where).every(([key, want]) => {
      if (want === undefined) return true;
      if (key === "OR") return (want as Where[]).some((w) => this.fits(table, row, w, tx));
      if (key.includes("_")) return this.fits(table, row, want as Where, tx);
      if (key === "entries") {
        const some = (want as { some: Where }).some;
        return this.view("ledgerEntry", tx).some(
          (e) => e.transferId === row.id && this.fits("ledgerEntry", e, some, tx)
        );
      }
      const has = row[key] as never;
      if (want === null || typeof want !== "object" || want instanceof Date) return has === want;
      const f = want as { in?: unknown[]; lt?: never; startsWith?: string };
      if (f.in) return f.in.includes(has);
      if (f.lt !== undefined) return has < f.lt;
      if (f.startsWith !== undefined) return String(has).startsWith(f.startsWith);
      throw new Error(`imitation: no such filter on ${key}: ${JSON.stringify(want)}`);
    });
  }

  private async take(key: string, tx: Open) {
    const deadline = Date.now() + 5_000;
    for (let held = this.locks.get(key); held && held !== tx; held = this.locks.get(key)) {
      if (Date.now() > deadline) throw new Error(`imitation: deadlock on ${key}`);
      await held.over;
    }
    this.locks.set(key, tx);
    tx.holds.add(key);
  }

  private release(tx: Open) {
    for (const key of tx.holds) this.locks.delete(key);
    tx.finish();
  }

  private commit(tx: Open) {
    for (const t of tx.wrote.ledgerTransfer.values()) {
      if (this.tables.ledgerTransfer.has(String(t.id))) continue;
      const sum = this.view("ledgerEntry", tx)
        .filter((e) => e.transferId === t.id)
        .reduce((s, e) => s + signed(e), 0n);
      if (sum !== 0n) throw new Error(`imitation: transfer ${t.idempotencyKey} does not balance`);
    }
    for (const table of TABLES) {
      for (const [id, row] of tx.wrote[table]) this.tables[table].set(id, row);
    }
  }

  /** One statement on its own is a transaction of one statement. */
  private async write<T>(tx: Open | undefined, work: (tx: Open) => Promise<T>): Promise<T> {
    await this.statement();
    if (tx) return work(tx);
    const own = new Open();
    try {
      const out = await work(own);
      this.commit(own);
      return out;
    } finally {
      this.release(own);
    }
  }

  private async insert(table: Table, data: Row, tx: Open): Promise<Row> {
    const row: Row = {
      ...DEFAULTS[table],
      id: `${table}-${++this.made}`,
      createdAt: new Date(Date.now() + this.made),
      ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)),
    };
    const unique = UNIQUE[table];
    if (unique) {
      const same = Object.fromEntries(unique.map((k) => [k, row[k]]));
      await this.take(`${table}?${unique.map((k) => row[k]).join("|")}`, tx);
      if (this.view(table, tx).some((r) => this.fits(table, r, same))) {
        throw new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
          code: "P2002",
          clientVersion: "imitation",
          meta: { target: unique },
        });
      }
    }
    tx.wrote[table].set(String(row.id), row);
    return row;
  }

  private async change(table: Table, where: Where, data: Row, tx: Open): Promise<Row[]> {
    const changed: Row[] = [];
    for (const { id } of this.view(table, tx).filter((r) => this.fits(table, r, where, tx))) {
      await this.take(`${table}#${id}`, tx);
      const now = this.view(table, tx).find((r) => r.id === id);
      if (!now || !this.fits(table, now, where, tx)) continue;
      const row = {
        ...now,
        ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)),
      };
      tx.wrote[table].set(String(id), row);
      changed.push(row);
    }
    return changed;
  }

  /* ───────────── Prisma's face ───────────── */

  private model(table: Table, tx?: Open) {
    const find = async ({ where = {}, orderBy, skip = 0, take }: FindArgs = {}) => {
      await this.statement();
      const found = this.view(table, tx).filter((r) => this.fits(table, r, where, tx));
      const [by, way] = Object.entries(orderBy ?? {})[0] ?? [];
      if (by) {
        found.sort((a, b) => {
          const [x, y] = [a[by] as never, b[by] as never];
          return (x < y ? -1 : x > y ? 1 : 0) * (way === "desc" ? -1 : 1);
        });
      }
      return found.slice(skip, skip + (take ?? found.length)).map((r) => structuredClone(r));
    };
    return {
      findMany: find,
      findFirst: async (a?: FindArgs) => (await find(a))[0] ?? null,
      findUnique: async (a: FindArgs) => (await find(a))[0] ?? null,
      create: ({ data }: { data: Row }) =>
        this.write(tx, async (t) => structuredClone(await this.insert(table, data, t))),
      createMany: ({ data }: { data: Row[] }) =>
        this.write(tx, async (t) => {
          for (const d of data) await this.insert(table, d, t);
          return { count: data.length };
        }),
      updateMany: ({ where, data }: { where: Where; data: Row }) =>
        this.write(tx, async (t) => ({ count: (await this.change(table, where, data, t)).length })),
      update: ({ where, data }: { where: Where; data: Row }) =>
        this.write(tx, async (t) => {
          const [row] = await this.change(table, where, data, t);
          if (!row) throw new Error(`imitation: no ${table} to update`);
          return structuredClone(row);
        }),
      upsert: ({ where, create }: { where: Where; create: Row }) =>
        this.write(tx, async (t) => {
          await this.take(`${table}?${UNIQUE[table]!.map((k) => create[k]).join("|")}`, t);
          const there = this.view(table, t).find((r) => this.fits(table, r, where, t));
          return structuredClone(there ?? (await this.insert(table, create, t)));
        }),
    };
  }

  private face(tx?: Open) {
    return {
      ...Object.fromEntries(TABLES.map((t) => [t, this.model(t, tx)])),
      /** postTransfer's guarded balance move, the one raw statement there is. */
      $executeRaw: (sql: TemplateStringsArray, ...values: unknown[]) => {
        if (!sql[0]?.includes('UPDATE "LedgerAccount"')) throw new Error("imitation: unknown SQL");
        const [delta, id] = values as [bigint, string];
        return this.write(tx, async (t) => {
          await this.take(`ledgerAccount#${id}`, t);
          const row = this.view("ledgerAccount", t).find((r) => r.id === id);
          const next = row ? (row.balanceMicroUsd as bigint) + delta : 0n;
          if (!row || (row.hasFloor && next < 0n)) return 0;
          t.wrote.ledgerAccount.set(id, { ...row, balanceMicroUsd: next });
          return 1;
        });
      },
    };
  }

  /** What goes where the app expects its Prisma client. */
  client() {
    return {
      ...this.face(),
      $transaction: async <T>(work: (tx: unknown) => Promise<T>): Promise<T> => {
        const tx = new Open();
        try {
          const out = await work(this.face(tx));
          await this.statement(); // COMMIT can be the statement that never happens
          this.commit(tx);
          return out;
        } finally {
          this.release(tx);
        }
      },
    };
  }

  /* ───────────── the books ───────────── */

  balance(where: Where): bigint {
    return this.rows("ledgerAccount", where).reduce((s, a) => s + (a.balanceMicroUsd as bigint), 0n);
  }

  /** What is wrong with the books, whatever happened to them. Empty: nothing. */
  faults(): string[] {
    const out: string[] = [];
    const all = this.balance({});
    if (all !== 0n) out.push(`the balances add up to ${all}, not 0`);
    for (const a of this.rows("ledgerAccount")) {
      const sum = this.rows("ledgerEntry", { accountId: a.id }).reduce((s, e) => s + signed(e), 0n);
      if (sum !== a.balanceMicroUsd) out.push(`${a.kind} says ${a.balanceMicroUsd}, its entries ${sum}`);
      if (a.hasFloor && (a.balanceMicroUsd as bigint) < 0n) out.push(`${a.kind} is below zero`);
    }
    return out;
  }
}

function signed(entry: Row): bigint {
  const amount = entry.amountMicroUsd as bigint;
  return entry.direction === "DEBIT" ? amount : -amount;
}
