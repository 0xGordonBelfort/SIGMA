// Self-check for the database store of spot orders: prismaStore.ts, and the
// mapping it stands on, prismaRows.ts.
// Run:
//   npx tsx src/lib/orders/server/prismaStore.check.ts
// One drawn world again, by itself (a world that fails prints its seed):
//   npx tsx src/lib/orders/server/prismaStore.check.ts --seed 7 --calls 4000
//
// NO DATABASE, NO NETWORK, NO KEY. The orders tables do not exist anywhere
// yet, so nothing here could be run against one even if it were allowed to.
//
// ── A. THE PURE PIECES (prismaRows.ts), called directly ──
// Names, numbers, the text columns, a row read and written, the rows a
// deployment owns, what a move's write compares, and how the database says a
// value is taken.
//
// ── B. THE STORE ITSELF, statement for statement ──
// prismaStore.ts is loaded with `@/lib/prisma` swapped for a stand-in kept in
// this file's memory (the house pattern: scripts/verify-viewer-copy.ts), and
// every method is run against it. Its answers are compared, call for call,
// with the in-memory store's (memoryStore.ts), which is the reference for what
// a store answers:
//   1. a scripted life of every kind of order;
//   2. the races: another request commits BETWEEN two of this store's own
//      statements (or just before the only one a call makes), and of the two
//      exactly one wins;
//   3. a walk over the watcher's pages while orders come, move and go;
//   4. every call with each of its statements failing in turn (nothing of it
//      is kept), and with a reader at each (nobody sees half of it);
//   5. thousands of calls drawn from a seeded generator, many of them with
//      another call cut in as in 2.
//
// WHAT THE STAND-IN IS. The part of PostgreSQL this store's answers depend
// on, written down so that the store can be run at all before its tables
// exist:
//   • the two tables' columns, read from the SQL FILE ITSELF: their sizes
//     (a figure too long for its column raises what PostgreSQL raises; one
//     the column would have to round FAILS the check, because the store's
//     promise is that nothing is left to round), NOT NULL, the defaults, the
//     three enums;
//   • the tables' RULES, read from the same file and run as they are written
//     there, NULLs and all: the ten CHECKs, the unique keys, the two partial
//     unique indexes. (The foreign keys are written down here by hand.);
//   • a transaction: its writes undone by a throw; every statement after a
//     failed one refused; its rows shown to nobody else until it commits; and
//     another request committing between two of its statements, which is all
//     that READ COMMITTED lets a race be;
//   • the account lock and a row's lock, as "the other one would wait";
//   • one connection to a call: a statement made beside the call's own open
//     transaction wants a second one, and is written down against the store.
// WHAT IT IS NOT. The SQL the client writes for a call, a planner, two
// transactions truly at once (a real wait, a deadlock, a timeout, a commit
// whose answer was lost), the pooler, the server's own way of ordering text.
// A pass here says the store asks for the right rows, in the right order, and
// answers as the reference does. It does not say the SQL file has been applied
// or that a real server agrees; that is the read-back in the SQL file's own
// header.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import type { SpotOrder, SpotOrderCoin, SpotOrderSwap } from "@prisma/client";
import { Decimal, PrismaClientKnownRequestError, PrismaClientUnknownRequestError } from "@prisma/client/runtime/library";

import { SWAP_FOR_MS } from "../constants";
import type { InShares } from "../evaluate";
import { isHeld, outlives } from "../exits";
import { MOVES, MOVE_EVENT, canMove, isLate, movePatch, type MoveInput, type MoveName } from "../machine";
import { createMemoryOrderStore, type MemoryOrderStore } from "../memoryStore";
import type { BookChange, CoinBook, CoinPlace, CoinSwap, MoveGuard, NetworkScope, NewOrder, OrderStore, PlaceArgs } from "../ports";
import { askedAgain } from "../rules";
import {
  LIVE_STATUSES,
  ONE_PER_ASSET,
  ORDER_KINDS,
  ORDER_SIDE,
  ORDER_STATUSES,
  isLive,
  type OrderKind,
  type OrderRecord,
  type OrderStatus,
} from "../types";
import {
  ASSET_KIND_FROM_ROW,
  ASSET_KIND_TO_ROW,
  HELD_ROWS,
  KIND_FROM_ROW,
  KIND_TO_ROW,
  LIVE_ROW_STATUSES,
  MAY_OUTLIVE,
  PRICE_COLUMN,
  RAW_COLUMN,
  SIZE_PCT_COLUMN,
  SIZE_USD_COLUMN,
  SL_PCT_COLUMN,
  STATUS_FROM_ROW,
  STATUS_TO_ROW,
  TOKENS_COLUMN,
  TP_PCT_COLUMN,
  WATCHED_ROW_STATUSES,
  askedSince,
  assetWhere,
  attentionOf,
  booksWhere,
  buysEndedBy,
  checkedRow,
  closeReasonOf,
  eventRow,
  exactFigure,
  executorOf,
  fitsColumn,
  isTime,
  keepable,
  moveLine,
  moveStartsFrom,
  moveWhere,
  msOf,
  newOrderRow,
  noPendingRow,
  notNewerThan,
  numberOf,
  partnerKinds,
  patchToRow,
  pendingRow,
  placeRow,
  placedPrice,
  rawAmount,
  rawOf,
  rowToRecord,
  rowsToBook,
  salesAskedAgain,
  salesThatTook,
  scopeWhere,
  seenPrice,
  sharesText,
  swapsWhere,
  takeOf,
  timeOf,
  toUnits,
  uniqueViolation,
  unitsText,
  violatesUnique,
  type DecimalColumn,
} from "./prismaRows";

// This process is given nowhere to connect to. Nothing below builds a
// database client; if something ever did, this is where it would end up.
process.env.DATABASE_URL = "postgresql://nobody@orders-check.invalid:1/none";
process.env.DIRECT_URL = process.env.DATABASE_URL;

let passed = 0;
let failed = 0;
/** A scene that waits for something that never comes would end this file in the
 *  middle, with nothing said and no error. */
let last = "nothing";
let finished = false;
process.on("exit", () => {
  if (finished) return;
  console.log(`FAIL the check stopped in the middle, after: ${last}`);
  process.exitCode = 1;
});
function check(name: string, ok: boolean, got?: unknown): void {
  last = name;
  if (ok) {
    passed += 1;
    return;
  }
  failed += 1;
  console.log(`FAIL  ${name}${got === undefined ? "" : `\n      got: ${typeof got === "string" ? got : print(got)}`}`);
}
const print = (value: unknown): string =>
  JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? `${v}n` : v instanceof Decimal ? v.toFixed() : v));
const same = (a: unknown, b: unknown): boolean => isDeepStrictEqual(a, b);
function throws(fn: () => unknown): boolean {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}
async function rejects(fn: () => Promise<unknown>): Promise<boolean> {
  try {
    await fn();
    return false;
  } catch {
    return true;
  }
}
/** A small seeded generator, so that a failure can be run again. */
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

const ROOT = join(__dirname, "../../../..");
const SQL = readFileSync(join(ROOT, "prisma/sql/2026-12-23-spot-orders.sql"), "utf8").replace(/^\s*--.*$/gm, "");
/** The same, on one line, for the statements that are written over several. */
const FLAT = SQL.replace(/\s+/g, " ");
/** The bell's new type, from its own one-statement file. */
const BELL_TYPE =
  /ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS '(\w+)'/.exec(
    readFileSync(join(ROOT, "prisma/sql/2026-12-23-spot-orders-notification-type.sql"), "utf8").replace(/^\s*--.*$/gm, "")
  )?.[1] ?? "";

/** "The database's own clock": a default the store must never lean on. */
const DATABASE_CLOCK = Symbol("CURRENT_TIMESTAMP");

interface Column {
  name: string;
  type: string;
  notNull: boolean;
  fallback: unknown;
  decimal: DecimalColumn | null;
}

function tableColumns(table: string): Column[] {
  const body = new RegExp(`CREATE TABLE "${table}" \\(([\\s\\S]*?)\\n\\);`).exec(SQL)?.[1] ?? "";
  const out: Column[] = [];
  for (const line of body.split("\n")) {
    const m = /^\s*"(\w+)" (.+?),?\s*$/.exec(line);
    if (!m) continue;
    const rest = m[2];
    const type = rest.split(" NOT NULL")[0].split(" DEFAULT")[0].trim();
    const fallback = / DEFAULT (.+)$/.exec(rest)?.[1];
    const decimal = /^DECIMAL\((\d+),(\d+)\)$/.exec(type);
    out.push({
      name: m[1],
      type,
      notNull: / NOT NULL/.test(rest),
      fallback:
        fallback === undefined
          ? undefined
          : fallback === "CURRENT_TIMESTAMP"
            ? DATABASE_CLOCK
            : /^'.*'$/.test(fallback)
              ? fallback.slice(1, -1)
              : fallback === "false" || fallback === "true"
                ? fallback === "true"
                : Number(fallback),
      decimal: decimal ? { precision: Number(decimal[1]), scale: Number(decimal[2]) } : null,
    });
  }
  return out;
}

const listOf = (text: string): string[] =>
  text
    .split(",")
    .map((v) => v.trim().replace(/^['"]|['"]$/g, ""))
    .filter(Boolean);

function enumValues(name: string): string[] {
  return listOf(new RegExp(`CREATE TYPE "${name}" AS ENUM \\(([^)]*)\\)`).exec(SQL)?.[1] ?? "");
}

const ORDER_COLUMNS = tableColumns("SpotOrder");
const EVENT_COLUMNS = tableColumns("SpotOrderEvent");
/** What a wallet's coin is for, and the swaps of it. */
const BOOK_COLUMNS = { SpotOrderCoin: tableColumns("SpotOrderCoin"), SpotOrderSwap: tableColumns("SpotOrderSwap") };
type BookTable = keyof typeof BOOK_COLUMNS;
const ENUMS: Record<string, string[]> = {
  SpotOrderKind: enumValues("SpotOrderKind"),
  SpotOrderStatus: enumValues("SpotOrderStatus"),
  SpotOrderAssetKind: enumValues("SpotOrderAssetKind"),
};

// ─────────────────────────── the tables' rules, from the SQL file ───────────────────────────

type Row = Record<string, unknown>;
/** A piece of SQL, as what it is of a row. NULL is null, and a test on it is
 *  null too, neither true nor false: a CHECK lets such a row by, and an
 *  index's WHERE leaves it out. */
type Term = (row: Row) => unknown;

/** Two values of one kind, in order: figures by their size, words by their
 *  letters, false before true. */
function ordered(a: unknown, b: unknown): number {
  const figure = (v: unknown): v is number | Decimal => typeof v === "number" || v instanceof Decimal;
  if (figure(a) && figure(b)) return new Decimal(a).cmp(b);
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  if (typeof a === "string" && typeof b === "string") return a === b ? 0 : a < b ? -1 : 1;
  throw new Error(`check: the SQL file compares a ${typeof a} with a ${typeof b}`);
}

/**
 * One condition or one key of the SQL file, ready to be asked of a row. Read
 * from the file's own text and never written out here a second time, so the
 * stand-in cannot hold the store to a rule the tables will not have, or miss
 * one they will. It reads what the file uses and refuses anything else.
 */
function sqlTerm(text: string): Term {
  const tokens = text.match(/"\w+"|'[^']*'|-?\d+|<>|<=|>=|[=<>(),]|[A-Za-z]+/g) ?? [];
  if (tokens.join("") !== text.replace(/\s+/g, "")) throw new Error(`check: this rule has something in it that is not read here: ${text}`);
  let at = 0;
  const word = (w: string): boolean => {
    if (tokens[at]?.toUpperCase() !== w) return false;
    at += 1;
    return true;
  };
  const must = (w: string): void => {
    if (!word(w)) throw new Error(`check: "${w}" was expected where this rule has "${tokens[at] ?? ""}": ${text}`);
  };
  /** One true settles an OR and one false an AND, whatever else is NULL. */
  const joined = (part: () => Term, by: "OR" | "AND"): Term => {
    const parts = [part()];
    while (word(by)) parts.push(part());
    if (parts.length === 1) return parts[0];
    const settles = by === "OR";
    return (row) => {
      const values = parts.map((p) => p(row));
      return values.includes(settles) ? settles : values.includes(null) ? null : !settles;
    };
  };
  const list = (of: () => Term): Term[] => {
    must("(");
    const out = [of()];
    while (word(",")) out.push(of());
    must(")");
    return out;
  };
  const either = (): Term => joined(all, "OR");
  const all = (): Term => joined(test, "AND");
  const test = (): Term => {
    const left = value();
    if (word("IS")) {
      const not = word("NOT");
      must("NULL");
      return (row) => (left(row) === null) !== not;
    }
    if (word("IN")) {
      const these = list(value);
      return (row) => {
        const v = left(row);
        return v === null ? null : these.some((t) => ordered(v, t(row)) === 0);
      };
    }
    const sign = ["=", "<>", "<=", ">=", "<", ">"].find((s) => word(s));
    if (!sign) return left;
    const right = value();
    return (row) => {
      const a = left(row);
      const b = right(row);
      if (a === null || b === null) return null;
      const c = ordered(a, b);
      if (sign === "=") return c === 0;
      if (sign === "<>") return c !== 0;
      if (sign === "<=") return c <= 0;
      if (sign === ">=") return c >= 0;
      return sign === "<" ? c < 0 : c > 0;
    };
  };
  const value = (): Term => {
    if (word("(")) {
      const inside = either();
      must(")");
      return inside;
    }
    if (word("COALESCE")) {
      const from = list(either);
      return (row) => {
        for (const f of from) {
          const v = f(row);
          if (v !== null) return v;
        }
        return null;
      };
    }
    const token = tokens[at] ?? "";
    at += 1;
    if (token.startsWith('"')) {
      const name = token.slice(1, -1);
      return (row) => {
        if (!(name in row)) throw new Error(`check: a rule names "${name}", which the row does not have`);
        return row[name];
      };
    }
    if (token.startsWith("'")) return () => token.slice(1, -1);
    if (/^-?\d+$/.test(token)) return () => Number(token);
    throw new Error(`check: "${token}" is not read here: ${text}`);
  };
  const whole = either();
  if (at !== tokens.length) throw new Error(`check: this rule was read only as far as "${tokens[at]}": ${text}`);
  return whole;
}

/** The CHECKs, by the table they are on. */
const CHECKS = [...FLAT.matchAll(/ALTER TABLE "(\w+)" ADD CONSTRAINT "(\w+)" CHECK \((.+?)\);/g)].map((m) => ({
  table: m[1],
  name: m[2],
  holds: sqlTerm(m[3]),
}));
/** The ten that an order is held to. */
const CHECK_RULES = CHECKS.filter((c) => c.table === "SpotOrder");

/** The CHECK a row breaks, by name. Broken is FALSE: NULL is let by. */
const brokenCheck = (row: Row, table = "SpotOrder"): string | null => CHECKS.find((c) => c.table === table && c.holds(row) === false)?.name ?? null;

interface UniqueRule {
  name: string;
  table: string;
  /** The key as PostgreSQL's own message spells it: quotes only where a name
   *  needs them, a constant with its type. */
  keyText: string;
  key: Term[];
  /** Which rows it counts at all; null for every row. */
  counts: Term | null;
}

/** An index's key, cut at the commas that are its own. */
function keyParts(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "(") depth += 1;
    else if (text[i] === ")") depth -= 1;
    else if (text[i] === "," && depth === 0) {
      out.push(text.slice(from, i).trim());
      from = i + 1;
    }
  }
  return [...out, text.slice(from).trim()];
}

/** Every unique index of the file, in the order they are made (which is the
 *  order the server asks them in); and before them the primary key of the one
 *  table whose key is several columns. (An id is made anew for every row.) */
const UNIQUE_RULES: UniqueRule[] = [
  ...[...FLAT.matchAll(/CONSTRAINT "(\w+)_pkey" PRIMARY KEY \(("\w+"(?:, ?"\w+")+)\)/g)].map((m): [string, string, string, undefined] => [`${m[1]}_pkey`, m[1], m[2].replace(/, ?/g, ", "), undefined]),
  ...[...FLAT.matchAll(/CREATE UNIQUE INDEX "(\w+)" ON "(\w+)" ?\((.+?)\)(?: WHERE ([^;]+))?;/g)].map((m): [string, string, string, string | undefined] => [m[1], m[2], m[3], m[4]]),
].map(([name, table, key, counts]) => ({
  name,
  table,
  keyText: key.replace(/"([a-z_]+)"/g, "$1").replace(/''/g, "''::text"),
  key: keyParts(key).map(sqlTerm),
  counts: counts === undefined ? null : sqlTerm(counts),
}));

/** What an index holds of a row: its key, or null when the index does not
 *  count the row, or its key has a NULL in it (two NULLs are never the same
 *  value to a unique index). */
function indexEntry(rule: UniqueRule, row: Row): string | null {
  if (rule.counts && rule.counts(row) !== true) return null;
  const values = rule.key.map((k) => k(row));
  return values.includes(null) ? null : print(values);
}

function uniqueRule(name: string): UniqueRule {
  const rule = UNIQUE_RULES.find((r) => r.name === name);
  if (!rule) throw new Error(`check: the SQL file has no unique index "${name}"`);
  return rule;
}
const EXIT_RULE = uniqueRule("SpotOrder_one_live_exit_uq");
const TRADE_RULE = uniqueRule("SpotOrder_fillRef_uq");

// ─────────────────────────── what the client throws ───────────────────────────

const CLIENT_VERSION = "5.22.0";

/** An error PostgreSQL raised that the client has no code for, worded as the
 *  engine words it. */
function pgError(code: string, message: string, detail?: string): Error {
  const quoted = (s: string) => s.replace(/"/g, '\\"');
  return new PrismaClientUnknownRequestError(
    `\nInvalid \`prisma.spotOrder\` invocation:\n\n\nError occurred during query execution:\nConnectorError(ConnectorError { user_facing_error: None, kind: QueryError(PostgresError { code: "${code}", message: "${quoted(message)}", severity: "ERROR", detail: ${detail === undefined ? "None" : `Some("${quoted(detail)}")`}, column: None, hint: None }), transient: false })`,
    { clientVersion: CLIENT_VERSION }
  );
}

/** The three ways a refused unique rule can arrive (prismaRows.ts
 *  `uniqueViolation`). "known" is what the engine does for a model call. */
type UniqueShape = "known" | "unclassified" | "unnamed";
const SHAPES: readonly UniqueShape[] = ["known", "unclassified", "unnamed"];

function uniqueError(shape: UniqueShape, rule: Pick<UniqueRule, "name" | "table" | "keyText">): Error {
  if (shape === "unclassified") {
    return pgError("23505", `duplicate key value violates unique constraint "${rule.name}"`, `Key (${rule.keyText})=(a value) already exists.`);
  }
  if (shape === "unnamed") {
    return new PrismaClientKnownRequestError("Unique constraint failed on the (not available)", {
      code: "P2002",
      clientVersion: CLIENT_VERSION,
      meta: { modelName: rule.table, target: "(not available)" },
    });
  }
  // The engine's own reading of the detail line: the text between "Key ("
  // and ")=(", its quotes dropped, cut at every ", ". For the index over an
  // expression that leaves pieces of the expression in the list.
  const target = rule.keyText.replace(/"/g, "").split(", ");
  return new PrismaClientKnownRequestError(
    `Unique constraint failed on the fields: (${target.map((t) => `\`${t}\``).join(",")})`,
    { code: "P2002", clientVersion: CLIENT_VERSION, meta: { modelName: rule.table, target } }
  );
}

function foreignKeyError(model: string, rule: string): Error {
  return new PrismaClientKnownRequestError(`Foreign key constraint failed on the field: \`${rule} (index)\``, {
    code: "P2003",
    clientVersion: CLIENT_VERSION,
    meta: { modelName: model, field_name: `${rule} (index)` },
  });
}

// ─────────────────────────── the stand-in ───────────────────────────

type Stored = Row & { id: string };
type Where = Record<string, unknown>;

function fieldMatches(value: unknown, condition: unknown): boolean {
  if (condition === null) return value === null;
  const test = condition instanceof Date || typeof condition !== "object" ? { equals: condition } : (condition as Record<string, unknown>);
  for (const [op, arg] of Object.entries(test)) {
    // `not: null` is IS NOT NULL. Nothing else asked of a NULL is ever true.
    if (value === null) return false;
    if (op === "not" && arg === null) continue;
    // An exact figure is an object here: "===" would call two of them different.
    // It is asked for by its digits, never by a number that may have lost some.
    if (value instanceof Decimal) {
      if (op !== "equals" || typeof arg !== "string") throw new Error("check: an exact figure is asked for by its text, and only for being equal");
      if (!value.equals(new Decimal(arg))) return false;
      continue;
    }
    if (op === "equals") {
      if (arg instanceof Date ? !(value instanceof Date) || value.getTime() !== arg.getTime() : value !== arg) return false;
    } else if (op === "in") {
      if (!(arg as unknown[]).includes(value)) return false;
    } else if (op === "notIn") {
      if ((arg as unknown[]).includes(value)) return false;
    } else if (op === "not") {
      if (typeof arg === "object") throw new Error('check: "not" of anything but a plain value is not modelled');
      if (value === arg) return false;
    } else if (op === "gt" && arg instanceof Date) {
      if (!(value instanceof Date) || !(value.getTime() > arg.getTime())) return false;
    } else if (op === "gt") {
      // Text by its code units, which for an id (letters and digits and
      // nothing else) is what COLLATE "C" does. A server may order text some
      // other way. A walk needs only that the list's ORDER BY and its ">" go
      // by the same one, and they do: both are the column's own.
      if (typeof arg !== "string") throw new Error('check: "gt" is modelled for text and times only');
      if (typeof value !== "string" || !(value > arg)) return false;
    } else if (op === "gte") {
      if (!(arg instanceof Date)) throw new Error('check: "gte" is modelled for times only');
      if (!(value instanceof Date) || value.getTime() < arg.getTime()) return false;
    } else if (op === "lte" || op === "lt") {
      if (!(arg instanceof Date)) throw new Error(`check: "${op}" is modelled for times only`);
      if (!(value instanceof Date) || value.getTime() > arg.getTime() || (op === "lt" && value.getTime() === arg.getTime())) return false;
    } else {
      throw new Error(`check: the filter "${op}" is not modelled`);
    }
  }
  return true;
}

function matches(row: Row, where: Where): boolean {
  for (const [key, condition] of Object.entries(where)) {
    // The client leaves out a condition that is `undefined`, as if it had
    // never been written. So does this, or a guard lost that way would pass.
    if (condition === undefined) continue;
    if (key === "AND") {
      if (!(condition as Where[]).every((w) => matches(row, w))) return false;
    } else if (key === "OR") {
      if (!(condition as Where[]).some((w) => matches(row, w))) return false;
    } else {
      if (!(key in row)) throw new Error(`check: a filter names "${key}", which is not a column`);
      if (!fieldMatches(row[key], condition)) return false;
    }
  }
  return true;
}

function sorted(rows: Stored[], orderBy: unknown): Stored[] {
  const keys = (Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []).map((o) => {
    const entries = Object.entries(o as Record<string, unknown>);
    if (entries.length !== 1) throw new Error("check: one entry of an orderBy names one column");
    const [field, spec] = entries[0];
    const sort = typeof spec === "string" ? spec : (spec as { sort: string }).sort;
    // PostgreSQL's own default: NULLs last going up, first going down.
    const nulls = (typeof spec === "string" ? undefined : (spec as { nulls?: string }).nulls) ?? (sort === "asc" ? "last" : "first");
    return { field, sort, nulls };
  });
  const rank = (v: unknown): number | string => (v instanceof Date ? v.getTime() : (v as number | string));
  return [...rows].sort((a, b) => {
    for (const k of keys) {
      const x = a[k.field];
      const y = b[k.field];
      if (x === null && y === null) continue;
      if (x === null) return k.nulls === "first" ? -1 : 1;
      if (y === null) return k.nulls === "first" ? 1 : -1;
      const p = rank(x);
      const q = rank(y);
      if (p === q) continue;
      return (p < q ? -1 : 1) * (k.sort === "asc" ? 1 : -1);
    }
    return 0;
  });
}

/** A value as its column keeps it. THROWS what PostgreSQL would raise, or a
 *  plain "check:" error for what the store must never send at all. */
function kept(table: string, column: Column, value: unknown): unknown {
  if (column.decimal) {
    if (typeof value !== "string") {
      throw new Error(`check: "${column.name}" was sent as a ${typeof value}; the store sends exact decimal text`);
    }
    if (!/^-?\d+(\.\d+)?$/.test(value)) throw pgError("22P02", `invalid input syntax for type numeric: "${value}"`);
    const [whole, places = ""] = value.replace("-", "").split(".");
    const { precision, scale } = column.decimal;
    if (places.length > scale) {
      throw new Error(`check: "${column.name}" = ${value} has more places than its column keeps, so it would be rounded`);
    }
    if (whole.replace(/^0+/, "").length > precision - scale) {
      throw pgError(
        "22003",
        "numeric field overflow",
        `A field with precision ${precision}, scale ${scale} must round to an absolute value less than 10^${precision - scale}.`
      );
    }
    return new Decimal(value);
  }
  if (column.type === "TIMESTAMP(3)") {
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
      throw new Error(`check: "${column.name}" was not sent as a date`);
    }
    return new Date(value.getTime());
  }
  if (column.type === "INTEGER") {
    if (typeof value !== "number" || !Number.isInteger(value)) throw new Error(`check: "${column.name}" is not a whole number`);
    if (Math.abs(value) > 2_147_483_647) throw pgError("22003", "integer out of range");
    return value;
  }
  if (column.type === "BOOLEAN") {
    if (typeof value !== "boolean") throw new Error(`check: "${column.name}" was sent as a ${typeof value}`);
    return value;
  }
  if (column.type === "TEXT") {
    if (typeof value !== "string") throw new Error(`check: "${column.name}" was sent as a ${typeof value}`);
    return value;
  }
  const values = ENUMS[column.type.replace(/"/g, "")];
  if (!values) throw new Error(`check: ${table}."${column.name}" has a type this stand-in does not know: ${column.type}`);
  if (typeof value !== "string" || !values.includes(value)) {
    throw pgError("22P02", `invalid input value for enum ${column.type}: "${String(value)}"`);
  }
  return value;
}

const LIVE_ROWS = ["OPEN", "TRIGGERED", "FILLING"];

/** The two statements the store writes by hand, and what each is called here:
 *  how long anything in this transaction may wait for a lock, and the lock on
 *  an account. */
const RAW_STATEMENTS: Record<string, string> = {
  "SELECT set_config('lock_timeout', ?, true)": "wait at most",
  "SELECT pg_advisory_xact_lock(hashtext(?))": "lock",
};

class Connection {
  readonly log: string[] = [];
  /** The history lines written on it, by their names. */
  readonly lines: string[] = [];
  /** One entry for each row written, and how to take that write back. */
  readonly undo: (() => void)[] = [];
  aborted = false;
  busy = false;
  open = true;
  constructor(readonly inTransaction: boolean) {}
}

/** A row an open transaction has written: whose it is, and the row as it
 *  still is for everybody else (null: to them it is not there yet). */
interface RowLock {
  by: Connection;
  was: Stored | null;
}

class FakeDatabase {
  readonly orders: Stored[] = [];
  readonly events: Stored[] = [];
  readonly bells: Stored[] = [];
  /** What a wallet's coin is for, and the swaps of it. (A book has no id of its
   *  own: the one it has here is this stand-in's, and nobody is shown it.) */
  readonly books: Record<BookTable, Stored[]> = { SpotOrderCoin: [], SpotOrderSwap: [] };
  readonly users = new Set<string>();
  readonly transactions: { options: unknown; log: string[]; lines: string[]; committed: boolean }[] = [];
  /** What the store did that a real database or client would not forgive, and
   *  anything it asked for that this stand-in does not model. Must end empty. */
  readonly problems: string[] = [];
  uniqueShape: UniqueShape = "known";
  /** The bell's new type has not been applied: its row cannot be written. */
  bellRefuses = false;
  /** An order's id, from how many rows there have been. The plain form rises
   *  with every order placed. A real id nearly does and need not: two servers
   *  make them, each by its own clock. */
  orderId = (n: number): string => `o${String(n).padStart(6, "0")}`;
  /** Rows written and committed, and how many of those another request wrote
   *  that was cut in between two statements. */
  written = 0;
  writtenByOthers = 0;
  /** How many statements have been made, and the most ids one of them named. */
  statements = 0;
  longestList = 0;
  private breakIn: number | null = null;
  private breakOp: string | null = null;
  /** Transactions open now, and how many of those were open already when the
   *  request that is running now came in. */
  private running = 0;
  private alreadyRunning = 0;
  private serial = 0;
  private betweens: { op: string; skip: number; run: () => Promise<void> | void }[] = [];
  private rowLocks = new Map<string, RowLock>();
  private accountLocks = new Map<string, Connection>();

  /** Run `run` once, as another request that commits, just before the store's
   *  next `op` statement ("*": its next statement of any kind), after letting
   *  `skip` of them by. In a transaction or by itself: a call that is meant to
   *  be one statement and first reads what it is about to write is caught by
   *  the same means as a race inside a transaction. */
  between(op: string, run: () => Promise<void> | void, skip = 0): void {
    this.betweens.push({ op, skip, run });
  }
  armed(): number {
    return this.betweens.length;
  }
  disarm(): void {
    this.betweens.length = 0;
  }
  /** Fail the statement after the next `n`, or the next `op` statement, as a
   *  connection that dropped. */
  breakAfter(n: number): void {
    this.breakIn = n;
  }
  breakOn(op: string): void {
    this.breakOp = op;
  }
  /** Everything in the tables, as text: what "nothing was written" is asked of. */
  dump(): string {
    return print([this.orders, this.events, this.bells, this.books]);
  }

  private problem(what: string): Error {
    this.problems.push(what);
    return new Error(`check: ${what}`);
  }

  private nextId(prefix: string): string {
    this.serial += 1;
    return prefix === "o" ? this.orderId(this.serial) : `${prefix}${String(this.serial).padStart(6, "0")}`;
  }

  // ── connections ──

  private release(conn: Connection): void {
    conn.open = false;
    for (const [id, lock] of this.rowLocks) if (lock.by === conn) this.rowLocks.delete(id);
    for (const [key, holder] of this.accountLocks) if (holder === conn) this.accountLocks.delete(key);
  }
  private commit(conn: Connection): void {
    this.written += conn.undo.length;
    this.release(conn);
  }
  private rollback(conn: Connection): void {
    for (let i = conn.undo.length - 1; i >= 0; i -= 1) conn.undo[i]();
    this.release(conn);
  }

  /** Another request, let in before this statement if one was armed for it. */
  private async cutIn(op: string): Promise<void> {
    const i = this.betweens.findIndex((b) => b.op === op || b.op === "*");
    if (i === -1) return;
    if (this.betweens[i].skip > 0) {
      this.betweens[i].skip -= 1;
      return;
    }
    const [between] = this.betweens.splice(i, 1);
    const before = this.written;
    await this.asAnother(async () => void (await between.run()));
    this.writtenByOthers += this.written - before;
  }
  /** Another request, on a connection of its own, while whatever is open now
   *  stays open. */
  async asAnother<T>(run: () => Promise<T>): Promise<T> {
    const was = this.alreadyRunning;
    this.alreadyRunning = this.running;
    try {
      return await run();
    } finally {
      this.alreadyRunning = was;
    }
  }

  private async statement<T>(tx: Connection | null, op: string, body: (conn: Connection) => T): Promise<T> {
    const conn = tx ?? new Connection(false);
    await this.cutIn(op);
    if (!tx && this.running > this.alreadyRunning) this.problem(`a statement beside a transaction of the same call that is still open (${op}): it wants a second connection, and there may be one`);
    if (conn.busy) this.problem(`two statements at once on one connection (${op})`);
    if (!conn.open) throw this.problem(`a statement on a transaction that has ended (${op})`);
    if (conn.aborted) {
      this.problem(`a statement after one had failed in the same transaction (${op})`);
      throw pgError("25P02", "current transaction is aborted, commands ignored until end of transaction block");
    }
    conn.busy = true;
    conn.log.push(op);
    this.statements += 1;
    try {
      await Promise.resolve();
      if (this.breakIn !== null) this.breakIn -= 1;
      if (this.breakOp === op || (this.breakIn !== null && this.breakIn < 0)) {
        this.breakIn = null;
        this.breakOp = null;
        throw pgError("57P01", "terminating connection due to administrator command");
      }
      const out = body(conn);
      if (!conn.inTransaction) this.commit(conn);
      return out;
    } catch (e) {
      if (conn.inTransaction) conn.aborted = true;
      else this.rollback(conn);
      if (e instanceof Error && e.message.startsWith("check: ") && !this.problems.includes(e.message.slice(7))) {
        this.problems.push(e.message.slice(7));
      }
      throw e;
    } finally {
      conn.busy = false;
    }
  }

  private async transaction<T>(fn: (tx: unknown) => Promise<T>, options: unknown): Promise<T> {
    if (this.running > this.alreadyRunning) this.problem("a transaction begun inside another of the same call: it wants a second connection, and there may be one");
    const conn = new Connection(true);
    const record = { options, log: conn.log, lines: conn.lines, committed: false };
    this.transactions.push(record);
    this.running += 1;
    try {
      const result = await fn(this.facade(conn));
      if (conn.aborted) {
        // PostgreSQL answers COMMIT with ROLLBACK here, and the client would
        // hand back the callback's result as if it had been kept.
        throw this.problem("a transaction was carried to its end after one of its statements had failed");
      }
      record.committed = true;
      this.commit(conn);
      return result;
    } catch (e) {
      if (conn.open) this.rollback(conn);
      throw e;
    } finally {
      this.running -= 1;
    }
  }

  /** The rows as this connection sees them. Its own writes; and of anybody
   *  else's, only what is committed: a row another open transaction has
   *  written is still, to everyone but it, the row it was. */
  private seen(conn: Connection, rows: Stored[] = this.orders): Stored[] {
    if (this.rowLocks.size === 0) return rows;
    const out: Stored[] = [];
    for (const row of rows) {
      const lock = this.rowLocks.get(row.id);
      if (!lock || lock.by === conn) out.push(row);
      else if (lock.was) out.push(lock.was);
    }
    return out;
  }

  /** A write takes its row's lock until its transaction ends. Another open
   *  transaction's write to that row would wait for it, which a stand-in
   *  that runs one thing at a time cannot do: the scenario is wrong. */
  private holdRow(conn: Connection, id: string, was: Stored | null): void {
    const lock = this.rowLocks.get(id);
    if (lock && lock.by !== conn) throw this.problem("not modelled: a write that waits on a row another open transaction has written");
    if (!lock) this.rowLocks.set(id, { by: conn, was });
  }

  // ── the client's surface, and nothing beyond what the store may call ──

  client(): unknown {
    return this.facade(null);
  }

  private guarded(name: string, members: Record<string, unknown>): unknown {
    return new Proxy(members, {
      get: (target, key) => {
        if (typeof key === "symbol" || key === "then") return undefined;
        if (key in target) return target[key];
        throw this.problem(`not modelled: ${name}.${key}`);
      },
    });
  }

  private facade(tx: Connection | null): unknown {
    type Args = { where?: Where; data?: Row; orderBy?: unknown; take?: number; select?: unknown };
    /** A book as the store is shown it. */
    const shown = (row: Stored): Row => Object.fromEntries(Object.entries(row).filter(([name]) => name !== "id"));
    /** `takes`: what this call may be given. Anything else (a `skip`, a
     *  `cursor`) would be left out here in silence, and is refused instead. */
    const on =
      <T>(op: string, takes: readonly string[], body: (conn: Connection, args: Args) => T) =>
      (args: Args = {}) =>
        this.statement(tx, op, (conn) => {
          for (const name of Object.keys(args)) if (!takes.includes(name)) throw this.problem(`not modelled: "${name}" given to ${op}`);
          return body(conn, args);
        });
    const members: Record<string, unknown> = {
      spotOrder: this.guarded("spotOrder", {
        findUnique: on("spotOrder.findUnique", ["where"], (c, a) => this.findUnique(c, a.where ?? {})),
        findFirst: on("spotOrder.findFirst", ["where", "orderBy"], (c, a) => this.findMany(c, a)[0] ?? null),
        findMany: on("spotOrder.findMany", ["where", "orderBy", "take"], (c, a) => this.findMany(c, a)),
        count: on("spotOrder.count", ["where"], (c, a) => this.findMany(c, { where: a.where }).length),
        create: on("spotOrder.create", ["data"], (c, a) => this.insertOn(c, a.data ?? {})),
        updateMany: on("spotOrder.updateMany", ["where", "data"], (c, a) => ({ count: this.updateOn(c, a.where ?? {}, a.data ?? {}) })),
      }),
      spotOrderEvent: this.guarded("spotOrderEvent", {
        create: on("spotOrderEvent.create", ["data"], (c, a) => this.insertEventOn(c, a.data ?? {})),
        createMany: on("spotOrderEvent.createMany", ["data"], (c, a) => {
          const rows = a.data as unknown as Row[];
          if (!Array.isArray(rows) || rows.length === 0) throw this.problem("history lines were written, and there were none");
          rows.forEach((row) => this.insertEventOn(c, row));
          return { count: rows.length };
        }),
        findMany: on("spotOrderEvent.findMany", ["where", "select"], (_c, a) => this.events.filter((line) => matches(line, a.where ?? {}))),
        // The one filter that names the order a line belongs to.
        findFirst: on("spotOrderEvent.findFirst", ["where", "select"], (c, a) => {
          const { order, ...its } = a.where ?? {};
          if (order === undefined) throw this.problem("a history line was looked for in any order at all");
          const orders = this.seen(c).filter((row) => matches(row, order as Where));
          return this.events.find((line) => matches(line, its) && orders.some((row) => row.id === line.orderId)) ?? null;
        }),
      }),
      spotOrderCoin: this.guarded("spotOrderCoin", {
        findUnique: on("spotOrderCoin.findUnique", ["where"], (c, a) => {
          const row = this.bookAt(c, a.where ?? {});
          return row ? shown(row) : null;
        }),
        findMany: on("spotOrderCoin.findMany", ["where"], (c, a) => this.findMany(c, a, this.books.SpotOrderCoin).map(shown)),
        create: on("spotOrderCoin.create", ["data"], (c, a) => shown(this.insertBookOn(c, "SpotOrderCoin", a.data ?? {}))),
        updateMany: on("spotOrderCoin.updateMany", ["where", "data"], (c, a) => ({ count: this.updateBooksOn(c, "SpotOrderCoin", a.where ?? {}, a.data ?? {}).length })),
        update: on("spotOrderCoin.update", ["where", "data"], (c, a) => shown(this.theOne(this.updateBooksOn(c, "SpotOrderCoin", this.bookKey(a.where ?? {}), a.data ?? {})))),
      }),
      spotOrderSwap: this.guarded("spotOrderSwap", {
        findUnique: on("spotOrderSwap.findUnique", ["where"], (c, a) => this.findMany(c, { where: this.idOnly(a.where ?? {}) }, this.books.SpotOrderSwap)[0] ?? null),
        findMany: on("spotOrderSwap.findMany", ["where", "orderBy"], (c, a) => this.findMany(c, a, this.books.SpotOrderSwap)),
        create: on("spotOrderSwap.create", ["data"], (c, a) => this.insertBookOn(c, "SpotOrderSwap", a.data ?? {})),
        update: on("spotOrderSwap.update", ["where", "data"], (c, a) => this.theOne(this.updateBooksOn(c, "SpotOrderSwap", this.idOnly(a.where ?? {}), a.data ?? {}))),
      }),
      notification: this.guarded("notification", {
        create: on("notification.create", ["data", "select"], (c, a) => this.insertBellOn(c, a.data ?? {})),
      }),
      $executeRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
        const sql = strings.join("?").replace(/\s+/g, " ").trim();
        return this.statement(tx, RAW_STATEMENTS[sql] ?? "$executeRaw", (conn) => this.raw(conn, sql, values));
      },
    };
    if (!tx) {
      members.$transaction = (fn: (tx: unknown) => Promise<unknown>, options: unknown) => this.transaction(fn, options);
    }
    return this.guarded("the client", members);
  }

  private raw(conn: Connection, sql: string, values: unknown[]): number {
    const what = RAW_STATEMENTS[sql];
    const [value] = values;
    if (!what || values.length !== 1 || typeof value !== "string") throw this.problem(`not modelled: the raw statement ${sql}`);
    // Both of them last as long as their transaction, and outside one are over
    // as soon as they are made.
    if (!conn.inTransaction) this.problem(`"${what}" was asked for outside a transaction, where it holds nothing`);
    conn.log[conn.log.length - 1] = `${what} ${value}`;
    if (what === "lock") {
      const holder = this.accountLocks.get(value);
      if (holder && holder !== conn) throw this.problem("not modelled: a wait for an account lock another open transaction holds");
      this.accountLocks.set(value, conn);
    } else if (!/^\d+(ms|s|min)?$/.test(value)) {
      throw pgError("22023", `invalid value for parameter "lock_timeout": "${value}"`);
    } else if (Number.parseInt(value, 10) === 0) {
      this.problem("a limit of nothing on a wait is no limit at all");
    }
    return 1;
  }

  private findUnique(conn: Connection, where: Where): Stored | null {
    const keys = Object.keys(where);
    const by = keys[0];
    if (keys.length !== 1 || (by !== "id" && by !== "idempotencyKey")) {
      throw this.problem(`not modelled: findUnique by ${keys.join()}`);
    }
    // The client refuses this one out loud; it does not leave it out.
    if (typeof where[by] !== "string") throw this.problem(`a findUnique by ${by} was given no ${by}`);
    const row = this.seen(conn).find((r) => r[by] === where[by]);
    return row ? { ...row } : null;
  }

  private findMany(conn: Connection, args: { where?: Where; orderBy?: unknown; take?: number }, table: Stored[] = this.orders): Stored[] {
    const where = args.where ?? {};
    const those = this.seen(conn, table).filter((r) => matches(r, where));
    // (Where no order is asked for, a database promises none: here the last comes first.)
    let rows = args.orderBy ? sorted(those, args.orderBy) : those.reverse();
    if (args.take !== undefined) {
      if (!Number.isInteger(args.take) || args.take < 0) throw this.problem(`a list was asked for ${String(args.take)} rows`);
      rows = rows.slice(0, args.take);
    }
    return rows.map((r) => ({ ...r }));
  }

  /** The unique rule a row would break, against the table as it would stand.
   *  `was`: the row before this write; an index whose entry for it does not
   *  change has nothing new to refuse. */
  private taken(conn: Connection, table: string, rows: Stored[], next: Stored, was: Stored | null): Error | null {
    for (const rule of UNIQUE_RULES) {
      if (rule.table !== table) continue;
      const entry = indexEntry(rule, next);
      if (entry === null || (was && indexEntry(rule, was) === entry)) continue;
      for (const other of rows) {
        if (other.id === next.id) continue;
        const lock = this.rowLocks.get(other.id);
        const theirs = lock !== undefined && lock.by !== conn;
        // An index holds both forms of a row somebody is changing, and the
        // server waits to see which one is kept.
        const met = indexEntry(rule, other) === entry || (theirs && lock.was !== null && indexEntry(rule, lock.was) === entry);
        if (!met) continue;
        if (theirs) throw this.problem("not modelled: a unique rule met by a row another open transaction has written");
        return uniqueError(this.uniqueShape, rule);
      }
    }
    return null;
  }

  private insertOn(conn: Connection, data: Row): Stored {
    for (const name of Object.keys(data)) {
      if (!ORDER_COLUMNS.some((c) => c.name === name)) throw this.problem(`the store wrote "${name}", which is not a column`);
    }
    const row = {} as Stored;
    for (const column of ORDER_COLUMNS) {
      let value = data[column.name];
      if (value === undefined) {
        if (column.name === "id") value = this.nextId("o");
        else if (column.fallback === DATABASE_CLOCK || column.name === "updatedAt") {
          this.problem(`a new order left "${column.name}" to a clock that is not the service's`);
          value = new Date(0);
        } else value = column.fallback === undefined ? null : column.fallback;
      }
      row[column.name] = this.cell("SpotOrder", column, value);
    }
    // In the server's order: the CHECKs, then the indexes, then the keys that
    // point at other tables.
    const broken = brokenCheck(row);
    if (broken) throw pgError("23514", `new row for relation "SpotOrder" violates check constraint "${broken}"`);
    const refused = this.taken(conn, "SpotOrder", this.orders, row, null);
    if (refused) throw refused;
    if (!this.users.has(row.userId as string)) throw foreignKeyError("SpotOrder", "SpotOrder_userId_fkey");
    this.holdRow(conn, row.id, null);
    this.orders.push(row);
    conn.undo.push(() => void this.orders.splice(this.orders.indexOf(row), 1));
    return { ...row };
  }

  private cell(table: string, column: Column, value: unknown): unknown {
    const out = value === null ? null : kept(table, column, value);
    if (out === null && column.notNull) {
      throw pgError("23502", `null value in column "${column.name}" of relation "${table}" violates not-null constraint`);
    }
    return out;
  }

  private updateOn(conn: Connection, where: Where, data: Row): number {
    const named = (where.id as { in?: unknown[] } | undefined)?.in;
    if (Array.isArray(named)) this.longestList = Math.max(this.longestList, named.length);
    if (data.updatedAt === undefined) this.problem(`an update left "updatedAt" to the client's own clock`);
    const targets = this.seen(conn).filter((r) => matches(r, where));
    const next = targets.map((r) => {
      const n: Stored = { ...r };
      for (const [name, value] of Object.entries(data)) {
        if (value === undefined) continue;
        const column = ORDER_COLUMNS.find((c) => c.name === name);
        if (!column) throw this.problem(`the store wrote "${name}", which is not a column`);
        n[name] = this.cell("SpotOrder", column, value);
      }
      return n;
    });
    for (const r of targets) this.holdRow(conn, r.id, r);
    const after = this.orders.map((r) => next[targets.indexOf(r)] ?? r);
    next.forEach((n, i) => {
      const broken = brokenCheck(n);
      if (broken) throw pgError("23514", `new row for relation "SpotOrder" violates check constraint "${broken}"`);
      const refused = this.taken(conn, "SpotOrder", after, n, targets[i]);
      if (refused) throw refused;
    });
    targets.forEach((r, i) => {
      this.orders[this.orders.indexOf(r)] = next[i];
      conn.undo.push(() => void (this.orders[this.orders.indexOf(next[i])] = r));
    });
    return targets.length;
  }

  // ── the books, and the swaps in them ──

  /** The four columns a book is found by, all of them, as text. */
  private bookKey(where: Where): Where {
    const { userId_chain_network_wallet: key, ...more } = where;
    const its = (typeof key === "object" && key !== null ? key : {}) as Where;
    if (Object.keys(more).length > 0 || Object.keys(its).sort().join() !== "chain,network,userId,wallet" || !Object.values(its).every((v) => typeof v === "string")) {
      throw this.problem(`a wallet's book was asked for by ${print(where)}`);
    }
    return its;
  }
  private bookAt(conn: Connection, where: Where): Stored | null {
    return this.findMany(conn, { where: this.bookKey(where) }, this.books.SpotOrderCoin)[0] ?? null;
  }
  private idOnly(where: Where): Where {
    if (Object.keys(where).join() !== "id" || typeof where.id !== "string") throw this.problem(`a swap was asked for by ${print(where)}`);
    return where;
  }
  /** `update` is of one row that is there, and throws where there is none. */
  private theOne(rows: Stored[]): Stored {
    if (rows.length !== 1) throw new PrismaClientKnownRequestError("An operation failed because it depends on one or more records that were required but not found. Record to update not found.", { code: "P2025", clientVersion: CLIENT_VERSION });
    return rows[0];
  }

  /** Every write of a book is made in a transaction, behind its account's lock.
   *  (But for a check's own, straight at the table.) */
  private behindItsLock(conn: Connection, table: BookTable, row: Stored): void {
    if (conn.log.length === 0) return;
    if (this.accountLocks.get(`orders:place:${String(row.userId)}`) !== conn) this.problem(`a row of "${table}" was written without its account's lock`);
  }

  private insertBookOn(conn: Connection, table: BookTable, data: Row): Stored {
    const columns = BOOK_COLUMNS[table];
    for (const name of Object.keys(data)) {
      if (!columns.some((c) => c.name === name)) throw this.problem(`the store wrote "${name}", which is not a column of "${table}"`);
    }
    const row = { id: this.nextId(table === "SpotOrderCoin" ? "c" : "s") } as Stored;
    for (const column of columns) {
      let value = data[column.name];
      if (column.name === "id") {
        if (value !== undefined) throw this.problem("a swap was given an id of the store's own");
        continue;
      }
      if (value === undefined) {
        if (column.fallback === DATABASE_CLOCK || column.name === "updatedAt") {
          this.problem(`a new row of "${table}" left "${column.name}" to a clock that is not the service's`);
          value = new Date(0);
        } else if (column.fallback !== undefined) throw this.problem(`a new row of "${table}" does not say its "${column.name}"`);
        else value = null;
      }
      row[column.name] = this.cell(table, column, value);
    }
    const broken = brokenCheck(row, table);
    if (broken) throw pgError("23514", `new row for relation "${table}" violates check constraint "${broken}"`);
    const refused = this.taken(conn, table, this.books[table], row, null);
    if (refused) throw refused;
    if (!this.users.has(row.userId as string)) throw foreignKeyError(table, `${table}_userId_fkey`);
    this.behindItsLock(conn, table, row);
    this.holdRow(conn, row.id, null);
    this.books[table].push(row);
    conn.undo.push(() => void this.books[table].splice(this.books[table].indexOf(row), 1));
    return { ...row };
  }

  private updateBooksOn(conn: Connection, table: BookTable, where: Where, data: Row): Stored[] {
    const columns = BOOK_COLUMNS[table];
    if (columns.some((c) => c.name === "updatedAt") && data.updatedAt === undefined) this.problem(`an update left "updatedAt" to the client's own clock`);
    return this.seen(conn, this.books[table]).filter((r) => matches(r, where)).map((was) => {
      const next: Stored = { ...was };
      for (const [name, value] of Object.entries(data)) {
        if (value === undefined) continue;
        const column = columns.find((c) => c.name === name);
        if (!column || ["id", "userId", "chain", "network", "wallet", "back", "unitsRaw", "begunAt"].includes(name)) throw this.problem(`the store wrote "${name}" anew in a row of "${table}"`);
        next[name] = this.cell(table, column, value);
      }
      const broken = brokenCheck(next, table);
      if (broken) throw pgError("23514", `new row for relation "${table}" violates check constraint "${broken}"`);
      this.behindItsLock(conn, table, was);
      this.holdRow(conn, was.id, was);
      this.books[table][this.books[table].indexOf(was)] = next;
      conn.undo.push(() => void (this.books[table][this.books[table].indexOf(next)] = was));
      return { ...next };
    });
  }

  private insertEventOn(conn: Connection, data: Row): Stored {
    for (const name of Object.keys(data)) {
      if (!EVENT_COLUMNS.some((c) => c.name === name)) throw this.problem(`the store wrote "${name}", which is not a column of a history line`);
    }
    const row = {} as Stored;
    for (const column of EVENT_COLUMNS) {
      let value = data[column.name];
      if (value === undefined) {
        if (column.name === "id") value = this.nextId("e");
        else if (column.fallback === DATABASE_CLOCK) {
          this.problem(`a history line left "${column.name}" to a clock that is not the service's`);
          value = new Date(0);
        } else value = null;
      }
      row[column.name] = this.cell("SpotOrderEvent", column, value);
    }
    const refused = this.taken(conn, "SpotOrderEvent", this.events, row, null);
    if (refused) throw refused;
    if (!this.orders.some((o) => o.id === row.orderId)) throw foreignKeyError("SpotOrderEvent", "SpotOrderEvent_orderId_fkey");
    if (row.notificationId !== null && !this.bells.some((b) => b.id === row.notificationId)) {
      throw foreignKeyError("SpotOrderEvent", "SpotOrderEvent_notificationId_fkey");
    }
    this.events.push(row);
    conn.lines.push(row.type as string);
    conn.undo.push(() => void this.events.splice(this.events.indexOf(row), 1));
    return { ...row };
  }

  private insertBellOn(conn: Connection, data: Row): Stored {
    const extra = Object.keys(data).filter((name) => !["recipientId", "actorId", "type"].includes(name));
    if (extra.length > 0) throw this.problem(`a bell row was given ${extra.join()}, which this file does not know to be a column`);
    if (this.bellRefuses || data.type !== BELL_TYPE) throw pgError("22P02", `invalid input value for enum "NotificationType": "${String(data.type)}"`);
    const row = { id: this.nextId("n"), recipientId: data.recipientId, actorId: data.actorId, type: data.type } as Stored;
    if (!this.users.has(row.recipientId as string) || !this.users.has(row.actorId as string)) {
      throw this.problem("a bell row for an account that does not exist");
    }
    this.bells.push(row);
    conn.undo.push(() => void this.bells.splice(this.bells.indexOf(row), 1));
    return { id: row.id };
  }

  // ── straight at the tables, as another connection that commits at once ──

  private direct<T>(body: (conn: Connection) => T): T {
    const conn = new Connection(false);
    try {
      const out = body(conn);
      this.commit(conn);
      return out;
    } catch (e) {
      this.rollback(conn);
      throw e;
    }
  }
  insert(data: Row): Stored {
    return this.direct((c) => this.insertOn(c, data));
  }
  update(where: Where, data: Row): number {
    return this.direct((c) => this.updateOn(c, where, data));
  }
  insertEvent(data: Row): Stored {
    return this.direct((c) => this.insertEventOn(c, data));
  }
  insertBook(table: BookTable, data: Row): Stored {
    return this.direct((c) => this.insertBookOn(c, table, data));
  }
  updateBooks(table: BookTable, where: Where, data: Row): number {
    return this.direct((c) => this.updateBooksOn(c, table, where, data).length);
  }
  row(id: string): Stored | undefined {
    return this.orders.find((r) => r.id === id);
  }
}

// ─────────────────────────── what the checks place ───────────────────────────

const T0 = 1_800_000_000_000;
const U1 = "user-a";
const U2 = "user-b";
const U3 = "user-c";

type Asset = Pick<NewOrder, "assetKind" | "chain" | "address" | "evmChainId" | "cluster" | "label">;
const MEME: Asset = { assetKind: "launch", chain: "solana", address: "MemeMint1111", evmChainId: null, cluster: "devnet", label: "MEME" };
/** The same address on the other cluster: another asset, and another deployment's. */
const MEME_MAIN: Asset = { ...MEME, cluster: "mainnet-beta" };
const RH: Asset = { assetKind: "launch", chain: "robinhood", address: "0xabc0", evmChainId: 46630, cluster: null, label: "HOOD" };
const RH_MAIN: Asset = { ...RH, evmChainId: 4663 };
const NVDA: Asset = { assetKind: "stock", chain: "solana", address: "NvdaMint1111", evmChainId: null, cluster: null, label: "NVDAX" };
const ASSETS = [MEME, MEME_MAIN, RH, RH_MAIN, NVDA];

const SCOPE: NetworkScope = { evmChainId: 46630, cluster: "devnet" };
const OTHER_SCOPE: NetworkScope = { evmChainId: 4663, cluster: "mainnet-beta" };
const NO_ROBINHOOD: NetworkScope = { evmChainId: null, cluster: "devnet" };
const ROOMY = { perUser: 1_000, limitsPerAsset: 1_000 };

/** The deployment an order is placed through: the one whose network it is on. */
const scopeFor = (asset: Pick<NewOrder, "evmChainId" | "cluster">): NetworkScope =>
  asset.cluster === OTHER_SCOPE.cluster || asset.evmChainId === OTHER_SCOPE.evmChainId ? OTHER_SCOPE : SCOPE;

/** Is this order one of that deployment's? The rule in words, written apart
 *  from the store's own (scopeWhere) and the reference's. */
const ours = (o: Pick<OrderRecord, "assetKind" | "chain" | "evmChainId" | "cluster">, scope: NetworkScope): boolean =>
  o.assetKind === "stock" ||
  (o.chain === "solana" && o.cluster === scope.cluster) ||
  (o.chain === "robinhood" && scope.evmChainId !== null && o.evmChainId === scope.evmChainId);

const onAsset = (o: Pick<OrderRecord, "chain" | "address" | "evmChainId" | "cluster">, asset: Pick<OrderRecord, "chain" | "address" | "evmChainId" | "cluster">): boolean =>
  o.chain === asset.chain && o.address === asset.address && o.evmChainId === asset.evmChainId && o.cluster === asset.cluster;

/** An order to be placed. When it was asked for is said by whoever places it,
 *  as it does, unless the scene is about that. */
type Draft = Omit<NewOrder, "askedAt"> & { askedAt?: number };
const askedBy = (now: number, order: Draft): NewOrder => ({ askedAt: now, ...order });

/** Can one of these take the place of the other? A limit buy and a limit sell
 *  share theirs; a take profit has its own, and so has a stop. */
const sharesPlace = (a: OrderKind, b: OrderKind): boolean => a === b || (!ONE_PER_ASSET[a] && !ONE_PER_ASSET[b]);

function newOrder(userId: string, asset: Asset, kind: OrderKind, more: Partial<NewOrder> = {}): Draft {
  const size =
    kind === "limit-buy"
      ? { sizeUsd: 100, sizePct: null }
      : kind === "limit-sell"
        ? { sizeUsd: null, sizePct: 25 }
        : { sizeUsd: null, sizePct: 100 };
  return {
    userId,
    ...asset,
    kind,
    levelUsd: kind === "limit-buy" || kind === "stop-loss" ? 0.5 : 2,
    ...size,
    // What pays for it, in its chain's coin: only a launch's limit buy says so.
    payMostRaw: kind === "limit-buy" && asset.assetKind === "launch" ? 500_000_000n : null,
    swappedRaw: null,
    sizeTokens: null,
    tpPct: null,
    slPct: null,
    parentId: null,
    slippageBps: 100,
    // The wallet a launch's order is for. A stock's is for none.
    wallet: asset.assetKind === "stock" ? null : "w1",
    placedPriceUsd: 1,
    // One token of the stock stands for eight shares; a launch has none.
    sharesPerToken: asset.assetKind === "stock" ? 8 : null,
    placedPriceAt: T0 - 3_600_000,
    executor: "notify",
    expiresAt: null,
    ...more,
  };
}

// ═══════════════════════════ A. the pure pieces ═══════════════════════════

function names(): void {
  check("every kind goes to the table and comes back", ORDER_KINDS.every((k) => KIND_FROM_ROW[KIND_TO_ROW[k]] === k));
  check("the kinds are the SQL file's own", same(Object.values(KIND_TO_ROW).sort(), [...ENUMS.SpotOrderKind].sort()), ENUMS.SpotOrderKind);
  check("every status goes to the table and comes back", ORDER_STATUSES.every((s) => STATUS_FROM_ROW[STATUS_TO_ROW[s]] === s));
  check("the statuses are the SQL file's own", same(Object.values(STATUS_TO_ROW).sort(), [...ENUMS.SpotOrderStatus].sort()), ENUMS.SpotOrderStatus);
  check(
    "both kinds of asset, and they are the SQL file's own",
    ASSET_KIND_FROM_ROW[ASSET_KIND_TO_ROW.launch] === "launch" &&
      ASSET_KIND_FROM_ROW[ASSET_KIND_TO_ROW.stock] === "stock" &&
      same(Object.values(ASSET_KIND_TO_ROW).sort(), [...ENUMS.SpotOrderAssetKind].sort())
  );
  check("live, as the table spells it", same(LIVE_ROW_STATUSES, LIVE_STATUSES.map((s) => STATUS_TO_ROW[s])) && same(LIVE_ROW_STATUSES, LIVE_ROWS));
  check("what a look at several orders may stamp: the live ones, less the ones mid-fill", same(WATCHED_ROW_STATUSES, LIVE_ROWS.filter((s) => s !== "FILLING")), WATCHED_ROW_STATUSES);
  for (const move of Object.keys(MOVES) as MoveName[]) {
    check(`${move} starts where the machine says`, same(moveStartsFrom(move), MOVES[move].from.map((s) => STATUS_TO_ROW[s])));
  }
  check(
    "a take profit's partner is the stop loss, and the other way; a limit order has none",
    same(partnerKinds("take-profit"), ["STOP_LOSS"]) &&
      same(partnerKinds("stop-loss"), ["TAKE_PROFIT"]) &&
      partnerKinds("limit-buy").length === 0 &&
      partnerKinds("limit-sell").length === 0
  );

  // What the SQL file holds, so that a column, a rule or an index that comes
  // or goes there is met here and not by the store in production.
  check("the tables were read from the SQL file: 63 columns and 7", ORDER_COLUMNS.length === 63 && EVENT_COLUMNS.length === 7, [ORDER_COLUMNS.length, EVENT_COLUMNS.length]);
  check("... and 8 of a book, and 12 of a swap", BOOK_COLUMNS.SpotOrderCoin.length === 8 && BOOK_COLUMNS.SpotOrderSwap.length === 12, [BOOK_COLUMNS.SpotOrderCoin.length, BOOK_COLUMNS.SpotOrderSwap.length]);
  check(
    "and its ten CHECKs",
    same(
      CHECK_RULES.map((c) => c.name).sort(),
      [
        "SpotOrder_exits_check",
        "SpotOrder_filled_has_proof_check",
        "SpotOrder_filling_has_claim_check",
        "SpotOrder_level_check",
        "SpotOrder_placed_price_check",
        "SpotOrder_put_away_check",
        "SpotOrder_set_aside_check",
        "SpotOrder_shares_check",
        "SpotOrder_size_check",
        "SpotOrder_slippage_check",
      ]
    ),
    CHECK_RULES.map((c) => c.name)
  );
  check("... and one on a wallet's swaps", same(CHECKS.filter((c) => c.table !== "SpotOrder").map((c) => `${c.table} ${c.name}`), ["SpotOrderSwap SpotOrderSwap_moved_check"]), CHECKS.map((c) => c.table));
  check(
    "and its four unique indexes and the books' own key, each on what it says it is on",
    same(
      UNIQUE_RULES.map((r) => `${r.name} (${r.keyText})${r.counts ? " of some rows" : ""}`),
      [
        'SpotOrderCoin_pkey ("userId", chain, network, wallet)',
        'SpotOrder_idempotencyKey_key ("idempotencyKey")',
        'SpotOrderEvent_notificationId_key ("notificationId")',
        `SpotOrder_one_live_exit_uq ("userId", chain, address, kind, COALESCE("evmChainId", 0), COALESCE(cluster, ''::text)) of some rows`,
        'SpotOrder_fillRef_uq ("fillRef") of some rows',
      ]
    ),
    UNIQUE_RULES.map((r) => `${r.name} (${r.keyText})`)
  );
  check(
    "the SQL file writes no CHECK, no unique rule and no foreign key that is not read or modelled here",
    (SQL.match(/\bCHECK\b/g) ?? []).length === CHECKS.length &&
      (SQL.match(/\bUNIQUE\b/g) ?? []).length === UNIQUE_RULES.length - 1 &&
      (SQL.match(/\bPRIMARY KEY\b/g) ?? []).length === 4 &&
      same([...SQL.matchAll(/ADD CONSTRAINT "(\w+)" FOREIGN KEY/g)].map((m) => m[1]).sort(), ["SpotOrderCoin_userId_fkey", "SpotOrderEvent_notificationId_fkey", "SpotOrderEvent_orderId_fkey", "SpotOrderSwap_userId_fkey", "SpotOrder_userId_fkey"])
  );

  // Four of the foreign keys lock a table that is in use, and a lock is kept
  // until COMMIT: whatever the file does after them, the app waits for.
  const statements = SQL.split(";").map((s) => s.trim()).filter(Boolean);
  check(
    "the foreign keys are the last thing the SQL file does before it commits",
    statements.length > 20 && statements[statements.length - 1] === "COMMIT" && statements.slice(-6, -1).every((s) => /FOREIGN KEY/.test(s)) && !/FOREIGN KEY|REFERENCES/.test(statements.slice(0, -6).join(";")),
    statements.slice(-7)
  );

  // The index that holds "one live exit per asset" must count exactly the
  // rows the store's own lookup counts, or a placement the store allows
  // would be refused by the table (or the other way about). An exit that a
  // limit buy carried is that buy's, and is never counted: with it counted, a
  // buy whose owner has a stop on the asset already could not fill.
  const miscounted = ORDER_KINDS.flatMap((k) =>
    [null, "a-buy"].flatMap((parentId) =>
      ORDER_STATUSES.filter((s) => (EXIT_RULE.counts?.({ kind: KIND_TO_ROW[k], status: STATUS_TO_ROW[s], parentId }) === true) !== (ONE_PER_ASSET[k] && isLive(s) && parentId === null)).map((s) => `${k} ${s} ${parentId}`)
    )
  );
  check("the one-live-exit index counts exactly the live orders of the kinds that are one to an asset, and no buy's own", miscounted.length === 0, miscounted);

  // A held buy, as the table's filter has it and as the rest of the code does.
  const differs = ORDER_KINDS.flatMap((kind) =>
    (["launch", "stock"] as const).flatMap((assetKind) =>
      ORDER_STATUSES.flatMap((status) =>
        [null, T0].filter(
          (putAwayAt) =>
            matches({ kind: KIND_TO_ROW[kind], assetKind: ASSET_KIND_TO_ROW[assetKind], status: STATUS_TO_ROW[status], putAwayAt: putAwayAt === null ? null : new Date(putAwayAt) }, HELD_ROWS as Where) !==
            isHeld({ kind, assetKind, status, putAwayAt })
        ).map((putAwayAt) => `${kind} ${assetKind} ${status} ${putAwayAt}`)
      )
    )
  );
  check("a held buy is the same rows to the table as to the rest of the code", differs.length === 0 && isHeld({ kind: "limit-buy", assetKind: "launch", status: "filled", putAwayAt: null }), differs);
  check(
    "the trade's index counts exactly the rows that hold a trade, and what a browser said holds none",
    TRADE_RULE.counts?.({ fillRef: "sig:a" }) === true && TRADE_RULE.counts({ fillRef: null }) === false && !UNIQUE_RULES.some((r) => /Reported/.test(r.keyText))
  );

  // The watcher stamps every live order at every look. A column that an index
  // is made on would make each of those stamps rewrite every index of the row.
  const indexes = [...FLAT.matchAll(/CREATE (?:UNIQUE )?INDEX "(\w+)" ON "SpotOrder" ?\((.+?)\)(?: WHERE ([^;]+))?;/g)];
  const plain = new Map(indexes.map((m) => [m[1], listOf(m[2])]));
  const stamped = Object.keys({ ...checkedRow(T0, { priceUsd: 1, observedAt: T0 }), ...pendingRow(T0, 1, T0), ...noPendingRow(T0) });
  check("the watcher's index is on the status alone", same(plain.get("SpotOrder_status_idx"), ["status"]) && indexes.length === 7, [...plain]);
  check(
    `no index is made on, or limited by, a column that a look writes (${stamped.join(", ")})`,
    stamped.length === 6 && stamped.every((c) => ORDER_COLUMNS.some((o) => o.name === c) && !indexes.some((m) => m[0].includes(`"${c}"`))),
    indexes.map((m) => m[0]).filter((text) => stamped.some((c) => text.includes(`"${c}"`)))
  );
}

function numbers(): void {
  const text = (n: number, scale = 18): string | null => {
    const units = toUnits(n, scale);
    return units === null ? null : unitsText(units, scale);
  };
  check("0.1 is kept as 0.1, not as its binary expansion", text(0.1) === "0.100000000000000000", text(0.1));
  check("a sub-cent level keeps its digits", text(0.00000031) === "0.000000310000000000", text(0.00000031));
  check("the smallest level the rules allow", text(1e-12) === "0.000000000001000000", text(1e-12));
  check("just under the largest level the rules allow", text(99999999999.99998) === "99999999999.999980000000000000", text(99999999999.99998));
  check("a whole number", text(1400) === "1400.000000000000000000" && text(1400, 0) === "1400");
  check(
    "half rounds away from zero, as PostgreSQL rounds a numeric",
    text(1.5e-18) === "0.000000000000000002" && text(-1.5e-18) === "-0.000000000000000002" && text(5e-19) === "0.000000000000000001" && text(0.005, 2) === "0.01",
    [text(1.5e-18), text(-1.5e-18), text(5e-19), text(0.005, 2)]
  );
  check("under half of the last place is nothing", text(4.9e-19) === "0.000000000000000000" && text(-4.9e-19) === "0.000000000000000000");
  check("dollars to the millionth, a share to the hundredth", text(2.5, 6) === "2.500000" && text(33.33, 2) === "33.33" && text(100, 2) === "100.00");
  check("zero, and what is not a number", text(0) === "0.000000000000000000" && toUnits(Number.NaN, 18) === null && toUnits(Number.POSITIVE_INFINITY, 18) === null);
  check(
    "the largest and the smallest numbers there are do not break it",
    (text(Number.MAX_VALUE) ?? "").length > 300 && text(Number.MIN_VALUE) === "0.000000000000000000"
  );

  // The same digits Prisma's own Decimal gives for the number, so that what
  // this file sends as text is what the client would have sent from a
  // Decimal, at every scale in use.
  const rnd = rng(20261223);
  let agreed = 0;
  let compared = 0;
  const disagreements: string[] = [];
  for (let i = 0; i < 3000; i += 1) {
    const n = (rnd() < 0.5 ? 1 : -1) * rnd() * 10 ** Math.floor(rnd() * 34 - 20);
    for (const scale of [18, 6, 2, 0]) {
      compared += 1;
      const mine = text(n, scale);
      // decimal.js keeps the sign of a negative nothing; a column does not.
      const theirs = new Decimal(n).toDecimalPlaces(scale).toFixed(scale).replace(/^-(?=[0.]+$)/, "");
      if (mine === theirs) agreed += 1;
      else if (disagreements.length < 3) disagreements.push(`${n} at ${scale}: ${mine} vs ${theirs}`);
    }
  }
  check(`the digits Prisma's own Decimal gives, over ${compared} numbers and scales`, agreed === compared, disagreements);

  let readBack = 0;
  let levels = 0;
  for (let i = 0; i < 4000; i += 1) {
    const n = Number(`${Math.floor(rnd() * 10 ** (1 + Math.floor(rnd() * 15)))}e-${Math.floor(rnd() * 19)}`);
    if (!(n >= 1e-12) || n >= 1e11) continue;
    levels += 1;
    if (Number(exactFigure(n, PRICE_COLUMN, "a level")) === n) readBack += 1;
  }
  check(`a level of eighteen places or fewer reads back as the same number (${levels} levels)`, levels > 2000 && readBack === levels, [readBack, levels]);

  // How many shares a token stands for is a number off a chain, of any length.
  // What the column has of it is asked of the column again when the stock
  // splits, so it has to be the same text each time it is read and sent.
  const counts = [8, 1, 1.118751, 1.0028201234567891, 0.1, 1 / 3, 1 / 1_500, 0.0061234567890123456, 0.0098765432109876543, 1e6 / 7];
  for (let i = 0; i < 20_000; i += 1) counts.push(rnd() * 10 ** Math.floor(rnd() * 9 - 5));
  const lost = counts.filter((n) => {
    const column = sharesText(n);
    const read = numberOf(new Decimal(column)) as number;
    return sharesText(read) !== column || Math.abs(read - n) > Math.max(1e-18, n * 1e-14);
  });
  check(`a count of shares comes back from its column as it went in (${counts.length} counts)`, lost.length === 0, lost.slice(0, 4));
  check("eight shares are eight, and no count of shares is refused", sharesText(8) === "8.000000000000000000" && [0, -8, Number.NaN, Number.POSITIVE_INFINITY, 1e12].every((n) => throws(() => sharesText(n))));

  // What the owner asked for: exactly, or not at all.
  check("a level is kept exactly", exactFigure(0.00000031, PRICE_COLUMN, "a level") === "0.000000310000000000");
  check("the largest level the column holds is still kept", exactFigure(999999999999.9999, PRICE_COLUMN, "a level") === "999999999999.999900000000000000");
  check(
    "a level the column cannot hold is refused, never clipped to fit",
    [1e12, 1e30, 0, -1, Number.NaN, Number.POSITIVE_INFINITY, 4e-19].every((n) => throws(() => exactFigure(n, PRICE_COLUMN, "a level")))
  );
  check(
    "a size and a share, and what does not fit them",
    exactFigure(15000, SIZE_USD_COLUMN, "a size") === "15000.000000" &&
      exactFigure(100, SIZE_PCT_COLUMN, "a share") === "100.00" &&
      exactFigure(0.01, SIZE_PCT_COLUMN, "a share") === "0.01" &&
      throws(() => exactFigure(1000, SIZE_PCT_COLUMN, "a share")) &&
      throws(() => exactFigure(0.004, SIZE_PCT_COLUMN, "a share")) &&
      throws(() => exactFigure(1e14, SIZE_USD_COLUMN, "a size"))
  );

  // What the watcher saw: kept if it can be, left out if it cannot.
  check("a price the watcher saw is kept", seenPrice(1400.5) === "1400.500000000000000000");
  check("no price is no price, never zero", seenPrice(null) === null && seenPrice(undefined) === null);
  check(
    "an absurd price is left out, not sent to overflow the column",
    [1e12, 1e30, Number.POSITIVE_INFINITY, Number.NaN].every((n) => seenPrice(n) === null) && seenPrice(999999999999.9999) !== null
  );
  check("a price too small to keep is left out, never kept as zero", seenPrice(4e-19) === null && seenPrice(0) === null && seenPrice(-5) === null && seenPrice(5e-19) === "0.000000000000000001");
  check(
    "the placed price is held to its column, which takes no NULL",
    placedPrice(1.25) === "1.250000000000000000" && placedPrice(2e12) === "999999999999.999999999999999999" && placedPrice(1e-30) === "0.000000000000000001",
    [placedPrice(2e12), placedPrice(1e-30)]
  );
  check("a placement with no price at all is refused", [Number.NaN, 0, -1, Number.POSITIVE_INFINITY].every((n) => throws(() => placedPrice(n))));

  const U256 = 2n ** 256n - 1n;
  check("a raw amount, a chain's largest, and none", rawAmount(0n) === "0" && rawAmount(U256) === U256.toString() && rawAmount(null) === null && rawAmount(undefined) === null);
  check("the column's last number is kept and one past it is left out", rawAmount(10n ** 78n - 1n) === "9".repeat(78) && rawAmount(10n ** 78n) === null && fitsColumn(-(10n ** 78n) + 1n, RAW_COLUMN));
  check("a raw amount reads back whole, however long", rawOf(new Decimal(U256.toString())) === U256 && rawOf(new Decimal("0")) === 0n && rawOf(null) === null);
  check(
    "a decimal reads back as a number, and nothing reads back as null, never 0",
    numberOf(new Decimal("0.000000000001000000")) === 1e-12 && numberOf(new Decimal("0")) === 0 && numberOf(null) === null && numberOf(undefined) === null
  );

  const size = (name: string, columns = ORDER_COLUMNS) => columns.find((c) => c.name === name)?.decimal;
  check(
    "the column sizes used here are the SQL file's",
    ["levelUsd", "placedPriceUsd", "sharesPerToken", "pendingPriceUsd", "lastPriceUsd", "triggeredPriceUsd", "filledPriceUsd"].every((n) => same(size(n), PRICE_COLUMN)) &&
      same(size("sizeUsd"), SIZE_USD_COLUMN) &&
      same(size("sizePct"), SIZE_PCT_COLUMN) &&
      same(size("sizeTokens"), TOKENS_COLUMN) &&
      same(size("filledTokens"), TOKENS_COLUMN) &&
      same(size("tpPct"), TP_PCT_COLUMN) &&
      same(size("slPct"), SL_PCT_COLUMN) &&
      same(size("filledTokensRaw"), RAW_COLUMN) &&
      same(size("filledQuoteRaw"), RAW_COLUMN) &&
      same(size("priceUsd", EVENT_COLUMNS), PRICE_COLUMN)
  );
}

function words(): void {
  check("the reasons an order closes", (["user", "replaced", "partner-filled", "expired", "unconfirmed"] as const).every((r) => closeReasonOf(r) === r));
  check(
    "a reason this build does not know is null, and so is a word every object answers to",
    closeReasonOf("mystery") === null && closeReasonOf("constructor") === null && closeReasonOf("toString") === null && closeReasonOf("") === null && closeReasonOf(null) === null
  );
  check("attention", (["unconfirmed-attempt", "earlier-attempt"] as const).every((its) => attentionOf(its) === its) && attentionOf("???") === null && attentionOf(null) === null);
  check("each of the three that fill an order", (["notify", "signer", "handed"] as const).every((e) => executorOf(e) === e));
  check("an executor this build does not know reads as the one that only tells the owner", executorOf("robot") === "notify" && executorOf("valueOf") === "notify" && executorOf(null) === "notify");

  check("a time, there and back", timeOf(T0).getTime() === T0 && msOf(new Date(T0)) === T0 && msOf(null) === null && msOf(new Date(Number.NaN)) === null);
  check(
    "what is not a time is refused, not written as something else",
    [Number.NaN, Number.POSITIVE_INFINITY, -1, 253_402_300_800_000].every((t) => throws(() => timeOf(t))) && isTime(0) && isTime(253_402_300_799_999) && !isTime("1") && !isTime(null)
  );
  check(
    "a list's size, as the reference reads a limit; one past what the client can be handed is every row",
    takeOf(200) === 200 && takeOf(0) === 0 && takeOf(-5) === 0 && takeOf(2.9) === 2 && takeOf(0.5) === 0 && takeOf(Number.NaN) === 0 && takeOf(Number.POSITIVE_INFINITY) === 0 && takeOf(2_147_483_647) === 2_147_483_647 && takeOf(1e12) === null
  );

  const fill: MoveInput = { type: "fill", ref: "sig:x", at: Number.NaN, priceUsd: null, tokensRaw: null, quoteRaw: null, tokens: null, usd: null, wallet: null };
  const rearm: MoveInput = { type: "rearm" };
  check(
    "a fill whose proof has no usable time is kept at the time the proof was found; anything else is left as it came",
    (keepable(fill, T0) as { at: number }).at === T0 && (keepable({ ...fill, at: 5 }, T0) as { at: number }).at === 5 && keepable(rearm, T0) === rearm
  );
  check(
    "what each move's history line says",
    same(moveLine({ type: "trigger", priceUsd: 2, notify: true }), { priceUsd: 2, detail: null }) &&
      same(moveLine({ ...fill, priceUsd: 3 }), { priceUsd: 3, detail: "sig:x" }) &&
      same(moveLine({ type: "release", attention: "unconfirmed-attempt", endedAt: T0 }), { priceUsd: null, detail: "unconfirmed-attempt" }) &&
      same(moveLine({ type: "recover", claimId: "c", ref: "sig:late" }), { priceUsd: null, detail: "sig:late" }) &&
      same(moveLine({ type: "recover", claimId: "c", ref: null }), { priceUsd: null, detail: null }) &&
      same(moveLine({ type: "cancel", reason: "partner-filled" }), { priceUsd: null, detail: "partner-filled" }) &&
      same(moveLine({ type: "fail", reason: "unconfirmed", endedAt: T0 }), { priceUsd: null, detail: "unconfirmed" }) &&
      same(moveLine({ type: "expire" }), { priceUsd: null, detail: null }) &&
      same(moveLine({ type: "hand-back", executor: "handed", notify: true, why: "it holds too little" }), { priceUsd: null, detail: "handed: it holds too little" }) &&
      same(moveLine(rearm), { priceUsd: null, detail: null })
  );
  check(
    "a slide's line never carries its claim, nor does the line of one taken back",
    (["claim", "recover"] as const).every((type) => !print(moveLine({ type, claimId: "only-the-holder-knows", ref: null, attention: null })).includes("only-the-holder-knows"))
  );
  check(
    "a history line's row: the service's clock, and a price the column can hold or none",
    same(eventRow("o1", "triggered", T0, { priceUsd: 2, notificationId: "n1" }), {
      orderId: "o1",
      type: "triggered",
      priceUsd: "2.000000000000000000",
      detail: null,
      notificationId: "n1",
      createdAt: new Date(T0),
    }) && eventRow("o1", "triggered", T0, { priceUsd: 1e30 }).priceUsd === null
  );
  check(
    "the count's row, and the row that drops it",
    same(pendingRow(T0 - 5, 0.5, T0), { pendingSince: new Date(T0 - 5), pendingPriceUsd: "0.500000000000000000", updatedAt: new Date(T0) }) &&
      same(noPendingRow(T0), { pendingSince: null, pendingPriceUsd: null, updatedAt: new Date(T0) }) &&
      pendingRow(T0, 1e30, T0).pendingPriceUsd === null
  );
  check(
    "a stamp with a price writes the pair; with none, leaves the older pair alone",
    same(checkedRow(T0, { priceUsd: 2, observedAt: T0 - 9 }), {
      lastCheckedAt: new Date(T0),
      updatedAt: new Date(T0),
      lastPriceUsd: "2.000000000000000000",
      lastPriceAt: new Date(T0 - 9),
    }) && same(Object.keys(checkedRow(T0, null)).sort(), ["lastCheckedAt", "updatedAt"])
  );
  const absurd = checkedRow(T0, { priceUsd: 1e30, observedAt: T0 - 9 });
  check("a stamp whose price cannot be kept still says when the order was judged", absurd.lastPriceUsd === null && same(absurd.lastPriceAt, new Date(T0 - 9)));
  check("a stamp whose reading has no time leaves the older pair alone", !("lastPriceAt" in checkedRow(T0, { priceUsd: 1, observedAt: Number.NaN })));
}

async function rows(): Promise<void> {
  const db = new FakeDatabase();
  db.users.add(U1);
  const twin = createMemoryOrderStore();
  const read = (id: string): OrderRecord => rowToRecord(db.row(id) as unknown as SpotOrder);

  // A new order comes back as the reference keeps it, for every kind, with
  // the nulls each kind leaves, a tiny level, an end date and a link.
  const made: Record<string, string> = {};
  for (const kind of ORDER_KINDS) {
    for (const variant of ["plain", "fine"] as const) {
      const asset = kind === "limit-buy" ? NVDA : variant === "plain" ? MEME : RH;
      const more: Partial<NewOrder> =
        variant === "plain"
          ? {}
          : { expiresAt: T0 + 3_600_000, levelUsd: 0.00000031, ...(kind === "limit-sell" ? { sizeUsd: 250.5, sizePct: null } : {}) };
      const order = askedBy(T0 - 700, newOrder(U1, asset, kind, more));
      const key = `${U1}:new-${kind}-${variant}`;
      const linkId = kind === "stop-loss" ? "link-1" : null;
      const row = db.insert(newOrderRow(order, key, linkId, T0) as Row);
      made[`${kind}:${variant}`] = row.id;
      const out = await twin.place({ order, idempotencyKey: key, caps: ROOMY, scope: SCOPE, now: T0 });
      const back = read(row.id);
      check(`a new ${kind} (${variant}) comes back as the reference keeps it`, out.ok && same(back, { ...out.order, id: row.id, linkId }), back);
      check(
        `a new ${kind} (${variant}): what it did not set comes back as null, never as 0`,
        back.pendingPriceUsd === null &&
          back.lastCheckedAt === null &&
          back.lastPriceUsd === order.placedPriceUsd &&
          back.lastPriceAt === order.placedPriceAt &&
          back.filledTokensRaw === null &&
          back.triggeredAt === null &&
          back.fillStartedAt === null &&
          back.fillEndedAt === null &&
          back.fillReportedAt === null &&
          back.fillReportedRef === null &&
          back.sizeUsd === order.sizeUsd &&
          back.sizePct === order.sizePct &&
          back.evmChainId === asset.evmChainId &&
          back.cluster === asset.cluster,
        back
      );
    }
  }

  // A buy that carries exits, and an exit as a fill starts it: the gains, the
  // loss under zero, and a size in tokens at the end of the column's places.
  const carrying = askedBy(T0, newOrder(U1, MEME, "limit-buy", { tpPct: 50, slPct: -12.5 }));
  const carrier = db.insert(newOrderRow(carrying, `${U1}:carrying`, null, T0) as Row);
  const twinCarrier = await twin.place({ order: carrying, idempotencyKey: `${U1}:carrying`, caps: ROOMY, scope: SCOPE, now: T0 });
  check("a buy that carries a take profit and a stop comes back as the reference keeps it", twinCarrier.ok && same(read(carrier.id), { ...twinCarrier.order, id: carrier.id }) && read(carrier.id).slPct === -12.5, read(carrier.id));
  const swapped = askedBy(T0, newOrder(U1, RH, "limit-buy", { payMostRaw: 10n ** 40n + 7n, swappedRaw: 10n ** 40n + 1n }));
  const swappedRow = db.insert(newOrderRow(swapped, `${U1}:swapped`, null, T0) as Row);
  check("what is set aside for a buy, and what was swapped for it, come back to the last unit", read(swappedRow.id).payMostRaw === 10n ** 40n + 7n && read(swappedRow.id).swappedRaw === 10n ** 40n + 1n && !read(swappedRow.id).filledAway && read(swappedRow.id).bookedAt === null, read(swappedRow.id));
  // A wallet's book, and the swaps in it.
  const book: CoinPlace = { userId: U1, chain: "robinhood", network: "46630", wallet: "0xAbC" };
  const paged = db.insertBook("SpotOrderCoin", { ...book, turn: 3, restRaw: String(10n ** 77n + 1n), createdAt: new Date(T0), updatedAt: new Date(T0) });
  const told = db.insertBook("SpotOrderSwap", { ...book, back: true, unitsRaw: String(10n ** 77n + 3n), needsRaw: null, askKey: null, begunAt: new Date(T0), endedAt: new Date(T0 + 5), movedRaw: "0" });
  const goes = db.insertBook("SpotOrderSwap", { ...book, back: false, unitsRaw: "7", needsRaw: String(10n ** 60n + 9n), askKey: "ask-1", begunAt: new Date(T0 + 1) });
  const kept = rowsToBook(paged as unknown as SpotOrderCoin, [told, goes] as unknown as SpotOrderSwap[]);
  check(
    "a wallet's book and its swaps come back to the last unit, and a swap that nobody has told the end of as one",
    same(kept, {
      turn: 3,
      rest: 10n ** 77n + 1n,
      swaps: [
        { key: told.id, back: true, units: 10n ** 77n + 3n, needs: null, askKey: null, begunAt: T0, endedAt: T0 + 5, moved: 0n },
        { key: goes.id, back: false, units: 7n, needs: 10n ** 60n + 9n, askKey: "ask-1", begunAt: T0 + 1, endedAt: null, moved: null },
      ],
    }),
    kept
  );
  check("... and what an order was counted on before anybody told of it, with its sign", rowsToBook({ ...paged, restRaw: new Decimal(String(-(10n ** 77n) - 1n)) } as unknown as SpotOrderCoin, []).rest === -(10n ** 77n) - 1n);
  check("one that nobody has written in is its first page", same(rowsToBook(null, []), { turn: 0, rest: 0n, swaps: [] }));
  check("where it is, and nothing else of whoever asks", same(placeRow({ ...book, more: 1 } as CoinPlace), book));
  check("... the loss is written with its sign, and both exact", newOrderRow(carrying, "k", null, T0).slPct === "-12.50" && newOrderRow(carrying, "k", null, T0).tpPct === "50.00", [carrier.tpPct, carrier.slPct]);
  const begun = askedBy(T0, newOrder(U1, MEME, "stop-loss", { sizePct: null, sizeTokens: 0.277777777777777778, parentId: carrier.id }));
  const exitRow = db.insert(newOrderRow(begun, `exit:${carrier.id}:stop-loss`, "link-9", T0) as Row);
  check(
    "an exit that a fill starts keeps its tokens and the buy it is of, and no other size",
    read(exitRow.id).sizeTokens === begun.sizeTokens && read(exitRow.id).parentId === carrier.id && read(exitRow.id).sizeUsd === null && read(exitRow.id).sizePct === null && read(exitRow.id).linkId === "link-9",
    read(exitRow.id)
  );

  // Every move, as the reference applies it (the patch laid over the order)
  // and as the table keeps it (the patch's columns written to the row). The
  // stand-in holds every CHECK on the way, so a move that left a row the SQL
  // file forbids would be refused here.
  let now = T0;
  const step = (id: string, input: MoveInput, label: string): void => {
    now += 1_000;
    const before = read(id);
    const patch = movePatch(before, input, now);
    let count = 0;
    let refused: unknown = null;
    try {
      count = db.update(moveWhere(id, input.type, {}, before) as Where, patchToRow(patch) as Row);
    } catch (e) {
      refused = e;
    }
    check(`${label}: the table takes the write`, refused === null && count === 1, refused instanceof Error ? refused.message.slice(0, 200) : count);
    check(`${label}: the row reads back as the reference's order`, same(read(id), { ...before, ...patch }), read(id));
  };
  /** What a browser says of the slide in flight, as the store writes it. */
  const said = (id: string, ref: string | null): void => {
    now += 1_000;
    db.update({ id }, { fillReportedAt: new Date(now), ...(ref === null ? {} : { fillReportedRef: ref }), updatedAt: new Date(now) });
  };
  const buy = made["limit-buy:plain"];
  db.update({ id: buy }, pendingRow(now, 0.49, now) as Row);
  step(buy, { type: "trigger", priceUsd: 0.49, notify: true }, "ready, and told");
  check("becoming ready drops the count it was confirmed by", read(buy).pendingSince === null && read(buy).pendingPriceUsd === null && read(buy).lastNotifiedAt === now);
  step(buy, { type: "rearm" }, "waiting again");
  step(buy, { type: "trigger", priceUsd: 0.5, notify: false }, "ready again, not told twice");
  step(buy, { type: "claim", claimId: "claim-1", attention: null }, "a slide");
  const slidAt = now;
  check("a slide's row is FILLING with its claim and its start, and no end", db.row(buy)?.status === "FILLING" && db.row(buy)?.fillClaimId === "claim-1" && read(buy).fillStartedAt === slidAt && read(buy).fillEndedAt === null);
  said(buy, "sig:first");
  check(
    "what the browser said reads back beside the proof's own column, which stays empty",
    read(buy).fillReportedAt === now && read(buy).fillReportedRef === "sig:first" && read(buy).fillRef === null
  );
  step(buy, { type: "release", attention: "unconfirmed-attempt", endedAt: slidAt + 400 }, "let go, flagged");
  check(
    "a released order holds no claim and nothing of what was said of it, keeps when its slide began, and says when it was over: as it was told, not when it was let go",
    read(buy).fillClaimId === null &&
      read(buy).fillEndedAt === slidAt + 400 &&
      read(buy).fillReportedAt === null &&
      read(buy).fillReportedRef === null &&
      read(buy).fillRef === null &&
      read(buy).fillStartedAt === slidAt &&
      read(buy).attention === "unconfirmed-attempt",
    read(buy)
  );
  step(buy, { type: "claim", claimId: "claim-2", attention: "unconfirmed-attempt" }, "a second slide, the first not settled");
  check("a second slide begins afresh: its own time, no end, nothing said", read(buy).fillStartedAt === now && read(buy).fillEndedAt === null && read(buy).fillReportedAt === null && read(buy).fillAttempts === 2);
  check("and the warning about the first stands through it, for the slide was told that it does", read(buy).status === "filling" && read(buy).attention === "unconfirmed-attempt");
  said(buy, "sig:said");
  const saidAt = now;
  step(buy, { type: "fill", ref: "sig:second", at: now - 4_000, priceUsd: 0.48, tokensRaw: 2n ** 200n, quoteRaw: 123_456_789n, tokens: 1234.000000000000000001, usd: null, wallet: "wallet-1", away: true }, "filled, from proof");
  check(
    "a filled row names its trade and its time, keeps the raw amounts whole, and warns of nothing",
    read(buy).fillRef === "sig:second" && read(buy).filledAt !== null && read(buy).filledTokensRaw === 2n ** 200n && read(buy).filledQuoteRaw === 123_456_789n && read(buy).filledTokens === 1234 && read(buy).attention === null
  );
  check("... and which wallet made it, and that nobody had slid for it. A buy never sold everything", read(buy).filledWallet === "wallet-1" && read(buy).filledAway === true && read(buy).soldAll === false);
  db.update({ id: exitRow.id }, { expiresAt: new Date(now), updatedAt: new Date(now) });
  step(exitRow.id, { type: "expire" }, "a buy's own exit, over with its buy");
  check("it says that its buy is over, and not that a date had come", read(exitRow.id).status === "expired" && read(exitRow.id).closeReason === "partner-filled");
  check("the trade it names is the proof's, and what the browser said stays beside it", read(buy).fillReportedRef === "sig:said" && read(buy).fillReportedAt === saidAt);
  check("a slide that filled has its proof's time, and no end of this kind", read(buy).fillEndedAt === null);

  step(made["limit-buy:fine"], { type: "expire" }, "an order with an end date, expired");
  step(made["limit-sell:plain"], { type: "cancel", reason: "user" }, "cancelled by its owner");
  // A slide that was let go is taken back, from ready and from waiting: its
  // trade turned up after all.
  const late = made["limit-sell:fine"];
  step(late, { type: "trigger", priceUsd: 2.2, notify: true }, "a sell, ready, and told");
  const lateTold = now;
  step(late, { type: "claim", claimId: "claim-late", attention: null }, "a sell, sliding");
  const lateSlid = now;
  const lateEnded = lateSlid + 400;
  step(late, { type: "release", attention: "unconfirmed-attempt", endedAt: lateEnded, notify: true }, "the slide let go by the server, and its owner told");
  check("the time its level's bell rang is left alone: the quiet minute is counted from that, not from this", lateTold < now && read(late).lastNotifiedAt === lateTold);
  step(late, { type: "recover", claimId: "claim-back", ref: "sig:late" }, "taken back, by the trade a late report named");
  check(
    "a slide taken back keeps when it began and when it was over, and its count, and carries the trade's name as what was said of it, not as proof",
    read(late).fillStartedAt === lateSlid && read(late).fillEndedAt === lateEnded && read(late).fillAttempts === 1 && read(late).fillClaimId === "claim-back" && read(late).fillReportedRef === "sig:late" && read(late).fillReportedAt === now && read(late).fillRef === null,
    read(late)
  );
  step(late, { type: "release", attention: null, endedAt: now }, "let go again");
  check("let go a second time, it was over when it first was: a later end would let in what its owner did by hand meanwhile", read(late).fillEndedAt === lateEnded);
  step(late, { type: "rearm" }, "and waiting again");
  db.update({ id: late }, pendingRow(now, 2.1, now) as Row);
  step(late, { type: "recover", claimId: "claim-found", ref: null }, "taken back from waiting, by a trade the server found");
  check("with no name, no sighting left waiting, and still that slide's two times", read(late).fillStartedAt === lateSlid && read(late).fillEndedAt === lateEnded && read(late).fillReportedRef === null && read(late).fillReportedAt === now && read(late).pendingSince === null);
  step(late, { type: "release", attention: null, endedAt: now }, "let go once more");
  step(late, { type: "cancel", reason: "replaced" }, "cancelled as replaced");
  // One taken back and then proved, and one taken back and then given up on.
  const proved = made["take-profit:fine"];
  const tp = made["take-profit:plain"];
  const overAt: Record<string, number> = {};
  for (const [o, name] of [[proved, "a take profit"], [tp, "another"]] as const) {
    step(o, { type: "trigger", priceUsd: 2.1, notify: true }, `${name}, ready`);
    step(o, { type: "claim", claimId: `claim-3-${o}`, attention: null }, `${name}, sliding`);
    overAt[o] = now + 300;
    step(o, { type: "release", attention: "unconfirmed-attempt", endedAt: overAt[o] }, `${name}, let go`);
    step(o, { type: "claim", claimId: `claim-3a-${o}`, attention: null }, `${name}, slid on again, the first settled`);
    check(`the warning is gone, and the first one's end with it (${name})`, read(o).attention === null && read(o).fillEndedAt === null);
    overAt[o] = now + 300;
    step(o, { type: "release", attention: "unconfirmed-attempt", endedAt: overAt[o] }, `${name}, let go again`);
    step(o, { type: "recover", claimId: `claim-3b-${o}`, ref: null }, `${name}, taken back`);
    check(`a slide taken back keeps its warning until it is settled (${name})`, read(o).attention === "unconfirmed-attempt");
  }
  step(proved, { type: "fill", ref: "sig:taken-back", at: now - 9_000, priceUsd: null, tokensRaw: null, quoteRaw: null, tokens: null, usd: null, wallet: null, soldAll: true }, "taken back, and filled by its proof");
  check("a sale that left nothing says so; and a wallet that nobody could name is none; and it was its owner's own", read(proved).soldAll === true && read(proved).filledWallet === null && read(proved).filledAway === false);
  check("filled, and still says when its slide was over", read(proved).status === "filled" && read(proved).fillEndedAt === overAt[proved]);
  said(tp, "sig:never-found");
  step(tp, { type: "fail", reason: "unconfirmed", endedAt: now }, "ended unconfirmed");
  check("and so does one given up on", read(tp).status === "failed" && read(tp).fillEndedAt === overAt[tp] && overAt[tp] < now);
  check(
    "an order that ended unconfirmed keeps what was said of it as its record, and holds no trade by it",
    read(tp).fillReportedRef === "sig:never-found" && read(tp).fillRef === null && read(tp).fillClaimId === null && indexEntry(TRADE_RULE, db.row(tp) as Stored) === null
  );
  step(made["stop-loss:plain"], { type: "cancel", reason: "partner-filled" }, "cancelled because its partner filled");
  check(
    "the reasons came back as they were written",
    read(made["limit-buy:fine"]).closeReason === "expired" &&
      read(made["limit-sell:plain"]).closeReason === "user" &&
      read(late).closeReason === "replaced" &&
      read(tp).closeReason === "unconfirmed" &&
      read(made["stop-loss:plain"]).closeReason === "partner-filled"
  );

  // A row that another build wrote.
  const odd = db.row(made["stop-loss:fine"]) as Stored;
  const oddRecord = rowToRecord({ ...odd, closeReason: "a-reason-from-the-future", attention: "something-new", executor: "a-newer-one" } as unknown as SpotOrder);
  check(
    "a row with words this build does not know still reads: they are null, and the executor is notify",
    oddRecord.closeReason === null && oddRecord.attention === null && oddRecord.executor === "notify" && oddRecord.kind === "stop-loss" && oddRecord.linkId === "link-1"
  );

  // What a move may and may not write.
  const sample = read(buy);
  const FIXED = ["id", "userId", "assetKind", "chain", "evmChainId", "cluster", "address", "label", "kind", "levelUsd", "sizeUsd", "sizePct", "sizeTokens", "tpPct", "slPct", "parentId", "slippageBps", "wallet", "payMostRaw", "swappedRaw", "placedPriceUsd", "sharesPerToken", "createdAt"] as const;
  check(
    "an order has a field for every column but the key it was placed under, and no field without a column",
    same(Object.keys(sample).sort(), ORDER_COLUMNS.map((c) => c.name).filter((c) => c !== "idempotencyKey").sort()),
    Object.keys(sample).length
  );
  check("a move cannot rewrite what an order is", FIXED.every((f) => throws(() => patchToRow({ [f]: sample[f] ?? 1 }))));
  const written = (Object.keys(sample) as (keyof OrderRecord)[]).filter((f) => !(FIXED as readonly string[]).includes(f));
  check(
    `every other field of an order has a column it is written to (${written.length} of them)`,
    written.length === 39 && written.every((f) => Object.keys(patchToRow({ [f]: sample[f] })).join() === f),
    written.filter((f) => Object.keys(patchToRow({ [f]: sample[f] })).join() !== f)
  );
  check("a field no column is written for is refused, never dropped", throws(() => patchToRow({ mystery: 1 } as unknown as Partial<OrderRecord>)));
  check("a field a patch leaves out is left alone, and one it nulls is written as NULL", same(patchToRow({ fillRef: null, status: undefined }), { fillRef: null }));
  check("a time that is not a time stops a patch", (["triggeredAt", "updatedAt", "fillEndedAt"] as const).every((f) => throws(() => patchToRow({ [f]: Number.NaN }))));

  const good = askedBy(T0, newOrder(U1, MEME, "limit-buy"));
  check(
    "an order whose figures its columns cannot hold is refused before any statement",
    throws(() => newOrderRow({ ...good, levelUsd: 1e12 }, "k", null, T0)) &&
      throws(() => newOrderRow({ ...good, sizeUsd: 1e14 }, "k", null, T0)) &&
      throws(() => newOrderRow({ ...good, payMostRaw: 10n ** 78n }, "k", null, T0)) &&
      throws(() => newOrderRow({ ...good, swappedRaw: 10n ** 78n }, "k", null, T0)) &&
      throws(() => newOrderRow(good, "k", null, Number.NaN))
  );
  // What the table's own checks would turn away: refused here, and by the
  // reference, both before anything is read or written.
  const sell = askedBy(T0, newOrder(U1, MEME, "limit-sell"));
  const exit = askedBy(T0, newOrder(U1, MEME, "stop-loss"));
  const stockBuy = askedBy(T0, newOrder(U1, NVDA, "limit-buy"));
  const unkeepable: [string, NewOrder][] = [
    ["a level of nothing", { ...good, levelUsd: 0 }],
    ["a level under nothing", { ...good, levelUsd: -1 }],
    ["a level that is not a number", { ...good, levelUsd: Number.NaN }],
    ["a buy with no dollars", { ...good, sizeUsd: null }],
    ["a buy of no dollars", { ...good, sizeUsd: 0 }],
    ["a buy sized as a share", { ...good, sizeUsd: null, sizePct: 50 }],
    ["a buy sized both ways", { ...good, sizePct: 50 }],
    ["a sell sized both ways", { ...sell, sizeUsd: 10 }],
    ["a sell with no size", { ...sell, sizePct: null }],
    ["a stop sized in dollars", { ...exit, sizeUsd: 10, sizePct: null }],
    ["a stop with no size", { ...exit, sizePct: null }],
    ["a share over the whole", { ...exit, sizePct: 100.5 }],
    ["a share of nothing", { ...exit, sizePct: 0 }],
    ["no price to have been placed against", { ...good, placedPriceUsd: Number.NaN }],
    ["a placed price of nothing", { ...good, placedPriceUsd: 0 }],
    ["slippage under nothing", { ...good, slippageBps: -1 }],
    ["slippage that is not whole", { ...good, slippageBps: 1.5 }],
    ["a network of 0", { ...good, evmChainId: 0 }],
    ["a network of nothing", { ...good, cluster: "" }],
    ["a buy sized in tokens", { ...good, sizeUsd: null, sizeTokens: 3 }],
    ["a stop in tokens that is no buy's", { ...exit, sizePct: null, sizeTokens: 3 }],
    ["an exit of no tokens", { ...exit, sizePct: null, sizeTokens: 0, parentId: "a-buy" }],
    ["an exit of a share, though it is a buy's", { ...exit, parentId: "a-buy" }],
    ["a sell that carries a stop", { ...sell, slPct: -5 }],
    ["a gain of nothing", { ...good, tpPct: 0 }],
    ["a loss of all of it", { ...good, slPct: -100 }],
    ["a loss that is a gain", { ...good, slPct: 5 }],
    ["a stock that does not say its shares", { ...stockBuy, sharesPerToken: null }],
    ["a stock whose token stands for no share", { ...stockBuy, sharesPerToken: 0 }],
    ["a stock whose shares are no number", { ...stockBuy, sharesPerToken: Number.NaN }],
    ["a launch that says it has shares", { ...good, sharesPerToken: 8 }],
    ["a launch's buy with nothing set aside for it", { ...good, payMostRaw: null }],
    ["... with none of it set aside", { ...good, payMostRaw: 0n }],
    ["a sell that sets some of the coin aside", { ...sell, payMostRaw: 1n }],
    ["a buy that none was swapped for, and says so", { ...good, swappedRaw: 0n }],
    ["a buy that more was swapped for than it sets aside", { ...good, payMostRaw: 5n, swappedRaw: 6n }],
    ["a stock's buy that some of a coin was swapped for", { ...stockBuy, swappedRaw: 1n }],
    ["a sell that some was swapped for", { ...sell, swappedRaw: 1n }],
  ];
  const refusedByTwin = (order: NewOrder): Promise<boolean> => rejects(() => twin.place({ order, idempotencyKey: `${U1}:unkeepable`, caps: ROOMY, scope: SCOPE, now: T0 }));
  for (const [what, order] of unkeepable) {
    const here = throws(() => newOrderRow(order, "k", null, T0));
    const there = await refusedByTwin(order);
    check(`${what}: refused before any statement, as the reference refuses it`, here && there, { here, there });
  }
  // The other way round: over every size an order could be given, the table's
  // own rule, the store and the reference turn away the same ones. The table
  // is asked about the bare row, as if nothing had stood in front of it.
  const SIZES = [null, -1, 0, 0.5, 100, 101];
  const bare = db.row(made["limit-buy:plain"]) as Stored;
  const figure = (n: number | null): Decimal | null => (n === null ? null : new Decimal(n));
  const split: unknown[] = [];
  let sizes = 0;
  let keptSizes = 0;
  for (const kind of ORDER_KINDS) {
    for (const sizeUsd of SIZES) {
      for (const sizePct of SIZES) {
        const order = askedBy(T0, newOrder(U1, MEME, kind, { sizeUsd, sizePct }));
        const table = brokenCheck({ ...bare, kind: KIND_TO_ROW[kind], sizeUsd: figure(sizeUsd), sizePct: figure(sizePct) }) !== null;
        const store = throws(() => newOrderRow(order, "k", null, T0));
        const reference = await rejects(() => createMemoryOrderStore().place({ order, idempotencyKey: `${U1}:size`, caps: ROOMY, scope: SCOPE, now: T0 }));
        sizes += 1;
        if (!table) keptSizes += 1;
        if (table !== store || store !== reference) split.push({ kind, sizeUsd, sizePct, table, store, reference });
      }
    }
  }
  check(`over ${sizes} sizes, the ${keptSizes} the table would keep are the ones the store and the reference keep`, split.length === 0 && sizes === 144 && keptSizes === 12, split.length ? split : keptSizes);
  // Tokens and the buy they are of; and the two gains a buy carries. (The
  // reference turns away EVERY order that names a buy, once its figures have
  // passed: such an order is kept by that buy's fill, and never placed. So
  // what it says of the figures is read from its words.)
  const wrongFigures = async (order: NewOrder): Promise<boolean> => {
    try {
      await createMemoryOrderStore().place({ order, idempotencyKey: `${U1}:size`, caps: ROOMY, scope: SCOPE, now: T0 });
      return false;
    } catch (e) {
      return !/never placed/.test((e as Error).message);
    }
  };
  const [apart, carried]: [unknown[], unknown[]] = [[], []];
  let [tried, taken] = [0, 0];
  for (const kind of ORDER_KINDS) {
    for (const [sizeUsd, sizePct] of [[null, null], [100, null], [null, 50], [100, 50]] as const) {
      for (const sizeTokens of [null, -1, 0, 0.5, 1e9]) {
        for (const parentId of [null, "a-buy"]) {
          const order = askedBy(T0, newOrder(U1, MEME, kind, { sizeUsd, sizePct, sizeTokens, parentId }));
          const answers = [
            brokenCheck({ ...bare, kind: KIND_TO_ROW[kind], sizeUsd: figure(sizeUsd), sizePct: figure(sizePct), sizeTokens: figure(sizeTokens), parentId }) !== null,
            throws(() => newOrderRow(order, "k", null, T0)),
            await wrongFigures(order),
          ];
          tried += 1;
          if (!answers[0]) taken += 1;
          if (new Set(answers).size > 1) apart.push({ kind, sizeUsd, sizePct, sizeTokens, parentId, answers });
        }
      }
    }
    for (const tpPct of [null, -5, 0, 0.01, 400]) {
      for (const slPct of [null, -100.01, -100, -99.99, -0.01, 0, 5]) {
        const order = askedBy(T0, newOrder(U1, MEME, kind, { tpPct, slPct }));
        const answers = [
          brokenCheck({ ...bare, kind: KIND_TO_ROW[kind], sizeUsd: figure(order.sizeUsd), sizePct: figure(order.sizePct), tpPct: figure(tpPct), slPct: figure(slPct) }) !== null,
          throws(() => newOrderRow(order, "k", null, T0)),
          await wrongFigures(order),
        ];
        if (new Set(answers).size > 1) carried.push({ kind, tpPct, slPct, answers });
        // Said in words as well: a limit buy may carry a gain, and a loss of
        // less than all of it; nothing else carries either.
        const lawful = (tpPct === null || (kind === "limit-buy" && tpPct > 0)) && (slPct === null || (kind === "limit-buy" && slPct > -100 && slPct < 0));
        if (answers[0] === lawful) carried.push({ kind, tpPct, slPct, lawful });
      }
    }
  }
  check(`over ${tried} sizes in tokens and otherwise, of a buy's or of nobody's, the ${taken} the table would keep are the ones the store and the reference keep`, apart.length === 0 && tried === 160 && taken === 9, apart.length ? apart.slice(0, 4) : taken);
  check("the gains a buy may carry are the same to all three, and to the rule in words", carried.length === 0, carried.slice(0, 4));
  const units = (n: bigint | null): Decimal | null => (n === null ? null : new Decimal(n.toString()));
  const amiss: unknown[] = [];
  let [weighed, lawfulOnes] = [0, 0];
  for (const asset of [MEME, RH, NVDA]) {
    for (const kind of ORDER_KINDS) {
      for (const payMostRaw of [null, -1n, 0n, 1n, 10n ** 60n]) {
        for (const swappedRaw of [null, -1n, 0n, 1n, 10n ** 60n, 10n ** 61n]) {
          const order = askedBy(T0, newOrder(U1, asset, kind, { payMostRaw, swappedRaw }));
          const answers = [
            brokenCheck({ ...bare, assetKind: ASSET_KIND_TO_ROW[asset.assetKind], sharesPerToken: figure(order.sharesPerToken), kind: KIND_TO_ROW[kind], sizeUsd: figure(order.sizeUsd), sizePct: figure(order.sizePct), payMostRaw: units(payMostRaw), swappedRaw: units(swappedRaw) }) !== null,
            throws(() => newOrderRow(order, "k", null, T0)),
            await rejects(() => createMemoryOrderStore().place({ order, idempotencyKey: `${U1}:aside`, caps: ROOMY, scope: SCOPE, now: T0 })),
          ];
          // In words: a launch's limit buy sets some aside, nothing that sells does, and
          // only of what is set aside can some have been swapped for it.
          const some = (n: bigint | null) => n !== null && n > 0n;
          const lawful = (payMostRaw === null ? kind !== "limit-buy" || asset.assetKind === "stock" : kind === "limit-buy" && some(payMostRaw)) && (swappedRaw === null || (payMostRaw !== null && some(swappedRaw) && swappedRaw <= payMostRaw));
          weighed += 1;
          if (lawful) lawfulOnes += 1;
          if (answers.some((a) => a === lawful)) amiss.push({ asset: asset.label, kind, payMostRaw, swappedRaw, lawful, answers });
        }
      }
    }
  }
  check(`over ${weighed} amounts set aside and swapped, the ${lawfulOnes} the table would keep are the ones the store and the reference keep, and the rule in words`, amiss.length === 0 && weighed === 360 && lawfulOnes === 25, amiss.length ? amiss.slice(0, 4) : lawfulOnes);
  const uneven: unknown[] = [];
  for (const asset of [MEME, RH, NVDA]) {
    for (const sharesPerToken of [null, -1, 0, 0.5, 8]) {
      const order = askedBy(T0, newOrder(U1, asset, "limit-buy", { sharesPerToken }));
      const lawful = asset === NVDA ? sharesPerToken !== null && sharesPerToken > 0 : sharesPerToken === null;
      const answers = [
        brokenCheck({ ...bare, assetKind: ASSET_KIND_TO_ROW[asset.assetKind], sharesPerToken: figure(sharesPerToken), payMostRaw: units(order.payMostRaw) }) === null,
        !throws(() => newOrderRow(order, "k", null, T0)),
        !(await rejects(() => createMemoryOrderStore().place({ order, idempotencyKey: `${U1}:shares`, caps: ROOMY, scope: SCOPE, now: T0 }))),
      ];
      if (answers.some((a) => a !== lawful)) uneven.push({ asset: asset.label, sharesPerToken, answers });
    }
  }
  check("a stock's order says how many shares a token stands for and no other does: to the table, to the store, to the reference, and in words", uneven.length === 0, uneven);
  check("a new row's two times are the service's clock", same(newOrderRow(good, "k", null, T0).createdAt, new Date(T0)) && same(newOrderRow(good, "k", null, T0).updatedAt, new Date(T0)));
  check("the stand-in wrote down nothing against these rows", db.problems.length === 0, db.problems);
}

function wheres(): void {
  type Net = { assetKind: string; chain: string; cluster: string | null; evmChainId: number | null };
  const stock: Net = { assetKind: "STOCK", chain: "base", cluster: null, evmChainId: null };
  const solHere: Net = { assetKind: "LAUNCH", chain: "solana", cluster: "devnet", evmChainId: null };
  const solThere: Net = { ...solHere, cluster: "mainnet-beta" };
  const rhHere: Net = { assetKind: "LAUNCH", chain: "robinhood", cluster: null, evmChainId: 46630 };
  const rhThere: Net = { ...rhHere, evmChainId: 4663 };
  const rhUnknown: Net = { ...rhHere, evmChainId: null };
  const elsewhere: Net = { assetKind: "LAUNCH", chain: "base", cluster: null, evmChainId: null };
  const owns = (row: Net, scope: NetworkScope) => matches(row, scopeWhere(scope) as Where);

  check("a stock is every deployment's", [SCOPE, OTHER_SCOPE, NO_ROBINHOOD].every((s) => owns(stock, s) && owns({ ...stock, chain: "solana" }, s)));
  check("a Solana order is this deployment's only on its cluster", owns(solHere, SCOPE) && !owns(solThere, SCOPE) && owns(solThere, OTHER_SCOPE) && !owns(solHere, OTHER_SCOPE));
  check("a Robinhood order only on its Robinhood network", owns(rhHere, SCOPE) && !owns(rhThere, SCOPE) && owns(rhThere, OTHER_SCOPE) && !owns(rhHere, OTHER_SCOPE));
  check(
    "with no Robinhood network here, no Robinhood order is this deployment's, not even one of unknown network",
    !owns(rhHere, NO_ROBINHOOD) && !owns(rhThere, NO_ROBINHOOD) && !owns(rhUnknown, NO_ROBINHOOD) && !owns(rhUnknown, SCOPE) && owns(solHere, NO_ROBINHOOD)
  );
  check("an order on any other chain is nobody's here", !owns(elsewhere, SCOPE) && !owns(elsewhere, NO_ROBINHOOD));
  check("the scope is one OR, to be laid under an AND", Object.keys(scopeWhere(SCOPE)).join() === "OR" && Object.keys(scopeWhere(NO_ROBINHOOD)).join() === "OR");
  const nets = [stock, solHere, solThere, rhHere, rhThere, rhUnknown, elsewhere];
  check(
    "and it is the same set the rule in words gives, for every deployment",
    [SCOPE, OTHER_SCOPE, NO_ROBINHOOD].every((s) => nets.every((n) => owns(n, s) === ours({ ...n, assetKind: n.assetKind === "STOCK" ? "stock" : "launch" }, s)))
  );

  // The books of a deployment are the ones of the networks that are here.
  const nets2 = [["solana", "devnet"], ["solana", "mainnet-beta"], ["robinhood", "46630"], ["robinhood", "4663"], ["base", "8453"], ["solana", "46630"], ["robinhood", "devnet"]];
  const booksOf = (scope: NetworkScope): string => nets2.filter(([chain, network]) => matches({ chain, network }, booksWhere(scope) as Where)).map((n) => n.join(" ")).join(", ");
  check(
    "a book is of this deployment where its network is, by its chain and its name together",
    booksOf(SCOPE) === "solana devnet, robinhood 46630" && booksOf(OTHER_SCOPE) === "solana mainnet-beta, robinhood 4663" && booksOf(NO_ROBINHOOD) === "solana devnet",
    [SCOPE, OTHER_SCOPE, NO_ROBINHOOD].map(booksOf)
  );
  // And the swaps it is read with: said here in words.
  const minute = 60_000;
  const times = [0, 1, 5 * minute, 10 * minute - 1, 10 * minute, 10 * minute + 1, 7 * 86_400_000 - 1, 7 * 86_400_000, 8 * 86_400_000];
  const misread = times.flatMap((begun) =>
    [null, ...times.filter((t) => t <= begun)].filter((ended) => {
      const row = { begunAt: new Date(T0 - begun), endedAt: ended === null ? null : new Date(T0 - ended) };
      return matches(row, swapsWhere(T0) as Where) !== (ended === null || ended < 10 * minute);
    }).map((ended) => [begun, ended])
  );
  check("a swap is read however long ago it began while nobody has told its end, and for ten minutes once it is told", misread.length === 0, misread);

  // "This asset" to the store's lookups is "this asset" to the index.
  const networks: [number | null, string | null][] = [[null, null], [null, "devnet"], [null, "mainnet-beta"], [46630, null], [4663, null]];
  const assets = networks.flatMap(([evmChainId, cluster]) =>
    ["solana", "robinhood"].flatMap((chain) => ["A", "B"].map((address) => ({ userId: U1, kind: "TAKE_PROFIT", status: "OPEN", parentId: null, chain, address, evmChainId, cluster })))
  );
  let agree = 0;
  for (const a of assets) for (const b of assets) if (matches(a, assetWhere(b) as Where) === (indexEntry(EXIT_RULE, a) === indexEntry(EXIT_RULE, b))) agree += 1;
  check(`two rows are one asset to the store exactly when they are one asset to the index (${assets.length ** 2} pairs)`, agree === assets.length ** 2, agree);

  // Which held buys a fill ends: the one that carried the exit that filled;
  // and, for a sale that left nothing, those on this asset whose own trade was
  // before it, out of the same wallet as far as both are known. Asked of rows,
  // one of which differs in one thing. And the same from the other side: of a
  // buy that is proved only now, which sale took what it brought in.
  const heldRow: Row = { id: "b1", kind: "LIMIT_BUY", assetKind: "LAUNCH", status: "FILLED", putAwayAt: null, chain: MEME.chain, address: MEME.address, evmChainId: null, cluster: "devnet", filledAt: new Date(T0 - 1), filledWallet: "w1" };
  const part = { parentId: null, chain: MEME.chain, address: MEME.address, evmChainId: null, cluster: "devnet", soldAll: false, filledAt: T0, filledWallet: "w1" };
  const whole = { ...part, soldAll: true };
  const ends = (row: Row, by: Parameters<typeof buysEndedBy>[0]): boolean => {
    const which = buysEndedBy(by);
    return which !== null && matches(row, which as Where);
  };
  check("a sale of a part ends no buy", buysEndedBy(part) === null);
  check("a sale that left nothing ends a buy held on that asset, made before it", ends(heldRow, whole));
  check(
    "and none made at that moment or after it, on another asset or another network, put away already, or not filled",
    [{ filledAt: new Date(T0) }, { filledAt: new Date(T0 + 1) }, { address: "Other" }, { cluster: "mainnet-beta" }, { chain: "robinhood" }, { putAwayAt: new Date(T0) }, { status: "TRIGGERED" }, { assetKind: "STOCK" }].every(
      (one) => !ends({ ...heldRow, ...one }, whole)
    )
  );
  check(
    "nor one that was bought into another wallet; where either's is not known, it is ended",
    !ends({ ...heldRow, filledWallet: "w2" }, whole) && ends({ ...heldRow, filledWallet: null }, whole) && ends(heldRow, { ...whole, filledWallet: null }) && ends({ ...heldRow, filledWallet: "w2" }, { ...whole, filledWallet: null })
  );
  check(
    "an exit's own fill ends its buy, whenever that was made, and no other",
    ends(heldRow, { ...part, parentId: "b1" }) && ends({ ...heldRow, filledAt: new Date(T0 + 9) }, { ...part, parentId: "b1" }) && !ends({ ...heldRow, id: "b2" }, { ...part, parentId: "b1" }) && !ends({ ...heldRow, putAwayAt: new Date(T0) }, { ...part, parentId: "b1" })
  );
  check("... unless it left nothing: then the others go too", ends({ ...heldRow, id: "b2" }, { ...whole, parentId: "b1" }));

  const saleRow: Row = { id: "s1", status: "FILLED", soldAll: true, chain: MEME.chain, address: MEME.address, evmChainId: null, cluster: "devnet", filledAt: new Date(T0), filledWallet: "w1" };
  const lateBuy = { assetKind: "launch", kind: "limit-buy", status: "filled", chain: MEME.chain, address: MEME.address, evmChainId: null, cluster: "devnet", filledAt: T0 - 1, filledWallet: "w1" } as const;
  const took = (row: Row, buy: Parameters<typeof salesThatTook>[0]): boolean => {
    const which = salesThatTook(buy);
    return which !== null && matches(row, which as Where);
  };
  check("what a buy brought in was taken by a sale made after it that left nothing", took(saleRow, lateBuy));
  check(
    "not by one that left some, one that has not filled, one made at that moment or before it, one of another asset or network, or one out of another wallet",
    [{ soldAll: false }, { status: "FILLING" }, { filledAt: new Date(T0 - 1) }, { filledAt: new Date(T0 - 2) }, { address: "Other" }, { cluster: "mainnet-beta" }, { filledWallet: "w2" }].every((one) => !took({ ...saleRow, ...one }, lateBuy))
  );
  check("a wallet that is not known on either side is no other wallet", took({ ...saleRow, filledWallet: null }, lateBuy) && took({ ...saleRow, filledWallet: "w2" }, { ...lateBuy, filledWallet: null }));
  check("and there is nothing to ask of a sell, of a stock's buy, or of one that has not filled", [{ kind: "limit-sell" as const }, { assetKind: "stock" as const }, { status: "filling" as const }, { filledAt: null }].every((one) => salesThatTook({ ...lateBuy, ...one }) === null));

  // The buys that may outlive a sale: every one that does is among the ones
  // asked for, whatever the sale.
  {
    const missed: unknown[] = [];
    let found = 0;
    for (const kind of ORDER_KINDS) {
      for (const assetKind of ["launch", "stock"] as const) {
        for (const status of ORDER_STATUSES) {
          for (const putAwayAt of [null, T0]) {
            const buy = { id: "b", kind, assetKind, status, putAwayAt, filledAt: T0, filledWallet: "w1" };
            const lives = outlives(buy, { parentId: null, soldAll: true, filledAt: T0 - 1, filledWallet: "w1" });
            const among = matches({ kind: KIND_TO_ROW[kind], assetKind: ASSET_KIND_TO_ROW[assetKind], status: STATUS_TO_ROW[status], putAwayAt: putAwayAt === null ? null : new Date(putAwayAt) }, MAY_OUTLIVE as Where);
            // (One that is mid-slide has never been put away.)
            if (lives !== among && !(status === "filling" && putAwayAt !== null)) missed.push([kind, assetKind, status, putAwayAt]);
            if (lives) found += 1;
          }
        }
      }
    }
    check("the buys that may have outlived a sale are asked for, and no others", missed.length === 0 && found >= 2, [found, missed]);
  }
  // The sales that are asked about once more as a slide comes to its end.
  {
    const slid = { assetKind: "launch", kind: "limit-buy", status: "triggered", soldAll: false, attention: null, fillStartedAt: T0, chain: MEME.chain, address: MEME.address, evmChainId: null, cluster: "devnet" } as const;
    const row: Row = { status: "FILLED", soldAll: true, closedAt: new Date(T0), chain: MEME.chain, address: MEME.address, evmChainId: null, cluster: "devnet" };
    const asked = (one: Row = {}) => matches({ ...row, ...one }, salesAskedAgain(slid) as Where);
    check("a sale of everything that was written since it began, or by a request that was at work as it did", asked() && asked({ closedAt: new Date(T0 + 600_000) }) && asked({ closedAt: new Date(T0 - 60_000) }));
    check(
      "and none from before that, none that left some, none that has not filled, and none on another asset or network",
      [{ closedAt: new Date(T0 - 60_001) }, { closedAt: null }, { soldAll: false }, { status: "FILLING" }, { address: "Other" }, { cluster: "mainnet-beta" }].every((one) => !asked(one))
    );
    check("nothing is asked of one that may have traded, for all anybody knows", salesAskedAgain({ ...slid, attention: "unconfirmed-attempt" }) === null);
  }
  // What an owner has asked for since: the pure rule, asked of rows.
  {
    const mine = { kind: "stop-loss", chain: MEME.chain, address: MEME.address, evmChainId: null, cluster: "devnet", askedAt: T0 } as const;
    const row: Row = { kind: "STOP_LOSS", parentId: null, chain: MEME.chain, address: MEME.address, evmChainId: null, cluster: "devnet", askedAt: new Date(T0 + 60_000) };
    const since = (one: Row = {}) => matches({ ...row, ...one }, askedSince(mine) as Where);
    check("an order of its kind there that was asked for later", since());
    check(
      "and none of another kind, of a buy's own, on another asset or on another network",
      [{ kind: "TAKE_PROFIT" }, { kind: "LIMIT_SELL" }, { parentId: "b1" }, { address: "Other" }, { cluster: "mainnet-beta" }, { chain: "robinhood" }].every((one) => !since(one))
    );
    const apart = [-60_000, -1, 0, 1, 1_999, 2_000, 2_001, 2_002, 60_000];
    check("told apart as the rule tells them apart, to the millisecond", apart.every((ms) => since({ askedAt: new Date(T0 + ms) }) === askedAgain(mine, { askedAt: T0 + ms })) && apart.filter((ms) => since({ askedAt: new Date(T0 + ms) })).length === 6);
  }

  const seen = { triggerCount: 3, fillAttempts: 2, fillClaimId: "c-read" };
  check("a move's write compares the order and where the move starts from", same(moveWhere("o1", "cancel", {}, seen), { id: "o1", status: { in: ["OPEN", "TRIGGERED"] } }));
  check(
    "the account and the claim, only when the guard names them",
    same(moveWhere("o1", "release", { userId: "u", claimId: "c" }, seen), { id: "o1", status: { in: ["FILLING"] }, userId: "u", fillClaimId: "c" }) &&
      same(moveWhere("o1", "fail", { userId: undefined, claimId: undefined, pendingSince: undefined, triggerCount: undefined, fillAttempts: undefined, reportedAt: undefined }, seen), { id: "o1", status: { in: ["FILLING"] } })
  );
  check(
    "and a release that names no slide is held to the one it read: the end it writes back is that slide's",
    same(moveWhere("o1", "release", {}, seen), { id: "o1", status: { in: ["FILLING"] }, fillClaimId: "c-read" }) && moveWhere("o1", "release", { claimId: "c" }, seen).fillClaimId === "c"
  );
  check("a claim of nothing is still a claim to compare, and matches no slide", moveWhere("o1", "fill", { claimId: "" }, seen).fillClaimId === "");
  check(
    "the sighting a trigger was decided on, and what a release saw of the browser's report: a time, or that there was none",
    same(moveWhere("o1", "trigger", { pendingSince: T0 }, seen).pendingSince, new Date(T0)) &&
      moveWhere("o1", "trigger", { pendingSince: null }, seen).pendingSince === null &&
      same(moveWhere("o1", "release", { reportedAt: T0 }, seen).fillReportedAt, new Date(T0)) &&
      moveWhere("o1", "fail", { reportedAt: null }, seen).fillReportedAt === null
  );
  // Asked of a row, for a filter that says the right words and means nothing
  // would pass the check above.
  const waiting = { id: "o1", status: "OPEN", triggerCount: 3, pendingSince: null as Date | null };
  const sliding = { id: "o1", status: "FILLING", fillClaimId: "c-read", fillReportedAt: null as Date | null };
  const lands = (row: Row, move: MoveName, guard: MoveGuard) => matches(row, moveWhere("o1", move, guard, seen) as Where);
  check(
    "so a trigger lands only on the sighting it was decided on",
    lands({ ...waiting, pendingSince: new Date(T0) }, "trigger", { pendingSince: T0 }) &&
      !lands(waiting, "trigger", { pendingSince: T0 }) &&
      !lands({ ...waiting, pendingSince: new Date(T0 + 1) }, "trigger", { pendingSince: T0 }) &&
      lands(waiting, "trigger", { pendingSince: null }) &&
      !lands({ ...waiting, pendingSince: new Date(T0) }, "trigger", { pendingSince: null })
  );
  check(
    "and a release only while the browser has said no more than the decision saw",
    lands(sliding, "release", { reportedAt: null }) &&
      !lands({ ...sliding, fillReportedAt: new Date(T0) }, "release", { reportedAt: null }) &&
      lands({ ...sliding, fillReportedAt: new Date(T0) }, "fail", { reportedAt: T0 }) &&
      !lands({ ...sliding, fillReportedAt: new Date(T0 + 1) }, "fail", { reportedAt: T0 })
  );
  check(
    "going back to waiting compares the times the order had become ready when that was decided, never a count of nothing left out",
    same(moveWhere("o1", "rearm", { triggerCount: 3 }, seen), { id: "o1", status: { in: ["TRIGGERED"] }, triggerCount: 3 }) &&
      moveWhere("o1", "rearm", { triggerCount: 0 }, seen).triggerCount === 0 &&
      lands({ id: "o1", status: "TRIGGERED", triggerCount: 3 }, "rearm", { triggerCount: 3 }) &&
      !lands({ id: "o1", status: "TRIGGERED", triggerCount: 4 }, "rearm", { triggerCount: 3 })
  );
  const older = (row: Row, observedAt: number) => matches(row, notNewerThan(observedAt) as Where);
  check(
    "a reading is laid only over an older one, one of the same moment, or none",
    older({ lastPriceAt: null }, T0) && older({ lastPriceAt: new Date(T0 - 1) }, T0) && older({ lastPriceAt: new Date(T0) }, T0) && !older({ lastPriceAt: new Date(T0 + 1) }, T0) && Object.keys(notNewerThan(T0)).join() === "OR"
  );
  check(
    "becoming ready compares the count it read, and a slide, or one taken back, the slides it read",
    same(moveWhere("o1", "trigger", {}, seen), { id: "o1", status: { in: ["OPEN"] }, triggerCount: 3 }) &&
      same(moveWhere("o1", "claim", {}, seen), { id: "o1", status: { in: ["TRIGGERED"] }, fillAttempts: 2 }) &&
      same(moveWhere("o1", "recover", {}, seen), { id: "o1", status: { in: ["OPEN", "TRIGGERED"] }, fillAttempts: 2 })
  );
  const told = { id: "o1", status: "TRIGGERED", triggerCount: 3, lastNotifiedAt: null as Date | null };
  check(
    "an order is handed back once: only as often ready as it was seen to be, and only while its owner was last told what was seen",
    lands(told, "hand-back", { triggerCount: 3, notifiedAt: null }) &&
      !lands({ ...told, lastNotifiedAt: new Date(T0) }, "hand-back", { triggerCount: 3, notifiedAt: null }) &&
      lands({ ...told, lastNotifiedAt: new Date(T0) }, "hand-back", { triggerCount: 3, notifiedAt: T0 }) &&
      !lands({ ...told, lastNotifiedAt: new Date(T0 + 1) }, "hand-back", { triggerCount: 3, notifiedAt: T0 }) &&
      !lands({ ...told, triggerCount: 4 }, "hand-back", { triggerCount: 3, notifiedAt: null })
  );
  const once = { id: "o1", status: "TRIGGERED", fillAttempts: 1 };
  check(
    "a slide decided on some number of slides lands only on an order that has had that many, none included",
    moveWhere("o1", "claim", { fillAttempts: 1 }, seen).fillAttempts === 1 &&
      moveWhere("o1", "claim", { fillAttempts: 0 }, seen).fillAttempts === 0 &&
      lands(once, "claim", { fillAttempts: 1 }) &&
      !lands(once, "claim", { fillAttempts: 0 }) &&
      !lands({ ...once, fillAttempts: 2 }, "claim", { fillAttempts: 1 })
  );
  const every = Object.keys(MOVES) as MoveName[];
  check(
    "no other move compares a counter it was not asked to, and none a warning",
    every.every((m) => !("attention" in moveWhere("o1", m, {}, seen))) &&
      every.filter((m) => m !== "trigger" && m !== "claim" && m !== "recover").every((m) => {
        const w = moveWhere("o1", m, {}, seen);
        return !("triggerCount" in w) && !("fillAttempts" in w);
      })
  );
  const NAMED: [MoveGuard, Row][] = [
    [{ userId: "u" }, { userId: "u" }],
    [{ claimId: "c" }, { fillClaimId: "c" }],
    [{ pendingSince: null }, { pendingSince: null }],
    [{ triggerCount: 3 }, { triggerCount: 3 }],
    [{ fillAttempts: 2 }, { fillAttempts: 2 }],
    [{ attention: null }, { attention: null }],
    [{ reportedAt: null }, { fillReportedAt: null }],
    [{ notifiedAt: null }, { lastNotifiedAt: null }],
  ];
  check(
    "but whichever move it is, each thing its guard names is compared in the write itself",
    every.every((m) => NAMED.every(([guard, column]) => same(moveWhere("o1", m, guard, seen), { ...moveWhere("o1", m, {}, seen), ...column })))
  );
  check(
    "a slide decided on a warning, or on there being none, lands only while that is what the order says",
    moveWhere("o1", "claim", { attention: "unconfirmed-attempt" }, seen).attention === "unconfirmed-attempt" &&
      lands({ ...once, fillAttempts: 2, attention: null }, "claim", { attention: null }) &&
      !lands({ ...once, fillAttempts: 2, attention: "unconfirmed-attempt" }, "claim", { attention: null }) &&
      !lands({ ...once, fillAttempts: 2, attention: null }, "claim", { attention: "unconfirmed-attempt" })
  );
}

function refusals(): void {
  const known = uniqueError("known", TRADE_RULE);
  const unclassified = uniqueError("unclassified", TRADE_RULE);
  const unnamed = uniqueError("unnamed", TRADE_RULE);
  const exit = uniqueError("known", EXIT_RULE);

  check("shape 1: a known error with the columns of the key", same(uniqueViolation(known), { names: ["fillRef"] }) && violatesUnique(known, "fillRef") && !violatesUnique(known, "idempotencyKey"));
  check(
    "shape 1, the index over an expression: the engine's cut-up key is still a unique refusal, and is not the trade's",
    uniqueViolation(exit) !== null && !violatesUnique(exit, "fillRef") && violatesUnique(exit, "kind"),
    uniqueViolation(exit)
  );
  check(
    "shape 1 with a rule's name for a target",
    violatesUnique(new PrismaClientKnownRequestError("Unique constraint failed on the constraint: `SpotOrder_fillRef_uq`", { code: "P2002", clientVersion: CLIENT_VERSION, meta: { target: "SpotOrder_fillRef_uq" } }), "fillRef")
  );
  check("shape 1 with nothing readable is taken as the rule asked about", same(uniqueViolation(unnamed), { names: null }) && violatesUnique(unnamed, "fillRef"));
  check(
    "shape 1 with no meta at all",
    same(uniqueViolation(new PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: CLIENT_VERSION })), { names: null })
  );
  const raw = new PrismaClientKnownRequestError("Raw query failed. Code: `23505`. Message: `ERROR: duplicate key value violates unique constraint \"SpotOrder_fillRef_uq\"`", {
    code: "P2010",
    clientVersion: CLIENT_VERSION,
    meta: { code: "23505", message: 'ERROR: duplicate key value violates unique constraint "SpotOrder_fillRef_uq"\nDETAIL: Key ("fillRef")=(sig:abc) already exists.' },
  });
  check("shape 2: a raw statement's refusal, by PostgreSQL's code", violatesUnique(raw, "fillRef") && !violatesUnique(raw, "idempotencyKey"), uniqueViolation(raw));
  check(
    "shape 3: an error the client could not classify, by PostgreSQL's words and its code",
    violatesUnique(unclassified, "fillRef") && !violatesUnique(unclassified, "idempotencyKey") && same(uniqueViolation(unclassified), { names: ["SpotOrder_fillRef_uq", "fillRef"] }),
    uniqueViolation(unclassified)
  );
  check("shape 3 with only the code", uniqueViolation(new PrismaClientUnknownRequestError('kind: QueryError(PostgresError { code: "23505", message: "", detail: None })', { clientVersion: CLIENT_VERSION })) !== null);
  // A fill can only ever meet the trade's rule. The others, however they
  // arrive, must not be taken for it: the answer would be "that trade is
  // another order's", and it is not.
  const others = UNIQUE_RULES.filter((r) => r !== TRADE_RULE);
  check(
    "no other unique rule of the tables is taken for the trade's, in either shape that says which it was",
    others.length === 4 && others.every((r) => !violatesUnique(uniqueError("known", r), "fillRef") && !violatesUnique(uniqueError("unclassified", r), "fillRef"))
  );
  check(
    "what is not a unique refusal is not read as one",
    [
      pgError("22003", "numeric field overflow"),
      pgError("23514", 'new row for relation "SpotOrder" violates check constraint "SpotOrder_size_check"'),
      pgError("23514", 'new row for relation "SpotOrder" violates check constraint "SpotOrder_filled_has_proof_check"', "Failing row contains (o1, sig:23505, fillRef)."),
      pgError("23503", "insert or update violates foreign key constraint"),
      pgError("40P01", "deadlock detected"),
      new PrismaClientKnownRequestError("Transaction failed due to a write conflict or a deadlock", { code: "P2034", clientVersion: CLIENT_VERSION }),
      new PrismaClientKnownRequestError("Transaction API error: Transaction already closed", { code: "P2028", clientVersion: CLIENT_VERSION }),
      new PrismaClientKnownRequestError("Foreign key constraint failed", { code: "P2003", clientVersion: CLIENT_VERSION }),
      new Error("the order 1723505123 could not be read"),
      new Error("23505 widgets"),
      null,
      undefined,
      "P2002",
      { code: "P2010", meta: { code: "40001" } },
    ].every((e) => uniqueViolation(e) === null && !violatesUnique(e, "fillRef"))
  );
}

/** The stand-in refuses what the SQL file refuses. Without this a pass in
 *  the rest of the file could mean only that the stand-in forgives anything. */
async function standIn(): Promise<void> {
  const db = new FakeDatabase();
  db.users.add(U1);
  db.users.add(U2);
  const refusedWith = (fn: () => unknown, pattern: RegExp): boolean => {
    try {
      fn();
      return false;
    } catch (e) {
      return e instanceof Error && pattern.test(`${e.message} ${print((e as { meta?: unknown }).meta ?? null)}`);
    }
  };

  // The reader of the SQL file's rules, on NULLs first of all.
  const of = (text: string, row: Row): unknown => sqlTerm(text)(row);
  check(
    "the SQL's own logic: a test on NULL is neither true nor false, one true settles an OR and one false an AND",
    of('"a" > 0', { a: null }) === null &&
      of('"a" > 0 OR "b" = 1', { a: null, b: 1 }) === true &&
      of('"a" > 0 OR "b" = 1', { a: null, b: 0 }) === null &&
      of('"a" > 0 AND "b" = 1', { a: null, b: 0 }) === false &&
      of('"a" > 0 AND "b" = 1', { a: null, b: 1 }) === null &&
      of(`"a" IN ('x', 'y')`, { a: null }) === null &&
      of(`"a" IN ('x', 'y')`, { a: "y" }) === true
  );
  check(
    "AND before OR, brackets first, COALESCE, and exact figures by their size",
    of('"a" = 1 OR "b" = 1 AND "c" = 1', { a: 1, b: 0, c: 0 }) === true &&
      of('("a" = 1 OR "b" = 1) AND "c" = 1', { a: 1, b: 0, c: 0 }) === false &&
      of('("a" IS NULL) <> ("b" IS NULL)', { a: null, b: 1 }) === true &&
      of('("a" IS NULL) <> ("b" IS NULL)', { a: 1, b: 1 }) === false &&
      of(`COALESCE("a", 0)`, { a: null }) === 0 &&
      of(`COALESCE("a", '')`, { a: "x" }) === "x" &&
      of('"a" > 0 AND "a" <= 100', { a: new Decimal("100.00") }) === true &&
      of('"a" > 0', { a: new Decimal("0.000000000000000000") }) === false &&
      of('"a" > -100 AND "a" < 0', { a: new Decimal("-99.99") }) === true &&
      of('"a" > -100', { a: new Decimal("-100.00") }) === false
  );
  check("a rule it cannot read is refused, not guessed at", ['"a" LIKE 1', 'NOT "a" = 1', '"a" = 1 "b"', "lower(\"a\") = 'x'", '"a" = 1 + 1', '"a" = - 1'].every((text) => throws(() => of(text, { a: 1, b: 1 }))));

  const at = new Date(T0);
  const tp = newOrderRow(askedBy(T0, newOrder(U1, MEME, "take-profit")), `${U1}:1`, null, T0) as Row;
  const buy = newOrderRow(askedBy(T0, newOrder(U1, MEME, "limit-buy")), `${U1}:2`, null, T0) as Row;
  const first = db.insert(tp);
  const second = db.insert(buy);

  check("the stand-in: a key is used once", refusedWith(() => db.insert(tp), /idempotencyKey/));
  check("the stand-in: one live take profit per account per asset", refusedWith(() => db.insert({ ...tp, idempotencyKey: `${U1}:3` }), /COALESCE/));
  check(
    "the stand-in: but a stop loss beside it, another account's, and the other network's are all let in",
    !throws(() => db.insert({ ...tp, idempotencyKey: `${U1}:4`, kind: "STOP_LOSS" })) &&
      !throws(() => db.insert({ ...tp, idempotencyKey: `${U2}:5`, userId: U2 })) &&
      !throws(() => db.insert({ ...tp, idempotencyKey: `${U1}:6`, cluster: "mainnet-beta" }))
  );
  db.insert({ ...tp, idempotencyKey: `${U1}:7`, cluster: null, evmChainId: null, address: "Z" });
  check("the stand-in: no network and a network of 0 are one asset to the index", refusedWith(() => db.insert({ ...tp, idempotencyKey: `${U1}:8`, cluster: null, evmChainId: 0, address: "Z" }), /COALESCE/));
  check("the stand-in: a buy's own take profit stands beside the asset's, and beside another buy's", !throws(() => db.insert({ ...tp, idempotencyKey: `${U1}:8a`, sizePct: null, sizeTokens: "3.000000000000000000", parentId: "b1" })) && !throws(() => db.insert({ ...tp, idempotencyKey: `${U1}:8b`, sizePct: null, sizeTokens: "3.000000000000000000", parentId: "b2" })));
  check("the stand-in: a take profit that has ended does not block the next", db.update({ id: first.id }, { status: "CANCELLED", updatedAt: at }) === 1 && !throws(() => db.insert({ ...tp, idempotencyKey: `${U1}:9` })));
  check("the stand-in: the size fits the kind", refusedWith(() => db.insert({ ...buy, idempotencyKey: `${U1}:10`, sizeUsd: null, sizePct: "50.00" }), /SpotOrder_size_check/) && refusedWith(() => db.insert({ ...tp, idempotencyKey: `${U1}:11`, address: "Y", sizePct: "100.01" }), /SpotOrder_size_check/));
  check("the stand-in: a level is over zero", refusedWith(() => db.insert({ ...buy, idempotencyKey: `${U1}:12`, levelUsd: "0.000000000000000000" }), /SpotOrder_level_check/));
  check("the stand-in: and so is the price it was placed at", refusedWith(() => db.insert({ ...buy, idempotencyKey: `${U1}:12`, placedPriceUsd: "0.000000000000000000" }), /SpotOrder_placed_price_check/));
  check("the stand-in: a launch has no shares", refusedWith(() => db.insert({ ...buy, idempotencyKey: `${U1}:12`, sharesPerToken: "8.000000000000000000" }), /SpotOrder_shares_check/));
  check("the stand-in: slippage is not under nothing", refusedWith(() => db.insert({ ...buy, idempotencyKey: `${U1}:12`, slippageBps: -1 }), /SpotOrder_slippage_check/));
  check("the stand-in: a figure too long for its column overflows, as PostgreSQL says it", refusedWith(() => db.insert({ ...buy, idempotencyKey: `${U1}:13`, levelUsd: "1000000000000.000000000000000000" }), /22003/));
  check("the stand-in: a figure the column would round fails the check", refusedWith(() => db.insert({ ...buy, idempotencyKey: `${U1}:14`, levelUsd: "0.1234567890123456789" }), /would be rounded/));
  check("the stand-in: a float where exact text is due fails the check", refusedWith(() => db.insert({ ...buy, idempotencyKey: `${U1}:15`, levelUsd: 0.5 }), /exact decimal text/));

  // FILLED and FILLING, over every mix of what they are held to. The rule is
  // said here in words; the stand-in runs the SQL file's.
  const wrong: unknown[] = [];
  let mixes = 0;
  for (const status of ENUMS.SpotOrderStatus) {
    for (const fillRef of [null, "", "sig:a"]) {
      for (const filledAt of [null, at]) {
        for (const fillClaimId of [null, "c"]) {
          for (const fillStartedAt of [null, at]) {
            mixes += 1;
            const lawful =
              status === "FILLED" ? !!fillRef && filledAt !== null : status === "FILLING" ? fillClaimId !== null && fillStartedAt !== null : true;
            const broken = brokenCheck({ ...second, status, fillRef, filledAt, fillClaimId, fillStartedAt });
            if ((broken === null) !== lawful) wrong.push({ status, fillRef, filledAt, fillClaimId, fillStartedAt, broken });
          }
        }
      }
    }
  }
  check(`the stand-in: over ${mixes} mixes, FILLED needs a trade with a name and its time, FILLING a claim and its start, and nothing else needs either`, mixes === 168 && wrong.length === 0, wrong.slice(0, 3));
  check(
    "the stand-in: put away is only ever a limit buy that filled",
    ORDER_KINDS.every((k) => ORDER_STATUSES.every((st) => (brokenCheck({ ...second, kind: KIND_TO_ROW[k], sizeUsd: k === "limit-buy" ? new Decimal(1) : null, sizePct: k === "limit-buy" ? null : new Decimal(50), status: STATUS_TO_ROW[st], fillRef: "sig:a", filledAt: at, fillClaimId: "c", fillStartedAt: at, putAwayAt: at }) === null) === (k === "limit-buy" && st === "filled")))
  );
  check("the stand-in: filled only with its trade and its time", refusedWith(() => db.update({ id: second.id }, { status: "FILLED", updatedAt: at }), /SpotOrder_filled_has_proof_check/) && refusedWith(() => db.update({ id: second.id }, { status: "FILLED", fillRef: "sig:a", updatedAt: at }), /SpotOrder_filled_has_proof_check/));
  check("the stand-in: a trade with no name is no trade", refusedWith(() => db.update({ id: second.id }, { status: "FILLED", fillRef: "", filledAt: at, updatedAt: at }), /SpotOrder_filled_has_proof_check/));
  check("the stand-in: filling only while a slide holds it", refusedWith(() => db.update({ id: second.id }, { status: "FILLING", updatedAt: at }), /SpotOrder_filling_has_claim_check/) && refusedWith(() => db.update({ id: second.id }, { status: "FILLING", fillClaimId: "c", updatedAt: at }), /SpotOrder_filling_has_claim_check/));
  check(
    "the stand-in: one trade proves one order, whatever became of the first",
    db.update({ id: second.id }, { status: "FILLED", fillRef: "sig:a", filledAt: at, updatedAt: at }) === 1 && refusedWith(() => db.update({ id: first.id }, { fillRef: "sig:a", updatedAt: at }), /fillRef/)
  );
  check(
    "the stand-in: but any number of orders can be told of one trade, one that is filled by it among them",
    db.orders.length > 3 && db.update({}, { fillReportedAt: at, fillReportedRef: "sig:a", updatedAt: at }) === db.orders.length && db.orders.every((o) => o.fillReportedRef === "sig:a")
  );
  check("the stand-in: a status the table does not have", refusedWith(() => db.update({ id: first.id }, { status: "PAUSED", updatedAt: at }), /22P02/));
  check("the stand-in: a line of history only for an order that exists", refusedWith(() => db.insertEvent({ orderId: "nobody", type: "placed", createdAt: at }), /P2003|Foreign key/) && !throws(() => db.insertEvent({ orderId: first.id, type: "placed", createdAt: at })));
  check("the stand-in: an order only for an account that exists", refusedWith(() => db.insert({ ...buy, idempotencyKey: "stranger:1", userId: "stranger" }), /Foreign key/));
  check("the stand-in: a column that is not there", refusedWith(() => db.insert({ ...buy, idempotencyKey: `${U1}:16`, orderNote: "x" }), /not a column/));
  const noted = db.problems.length;
  db.update({ id: first.id }, { attention: null });
  check("the stand-in: a write that leaves updatedAt to another clock is written down against the store", db.problems.length === noted + 1 && /updatedAt/.test(db.problems[noted]), db.problems);

  // The books, and the swaps in them.
  const page: Row = { userId: U1, chain: "solana", network: "devnet", wallet: "w1", turn: 1, restRaw: "5", createdAt: at, updatedAt: at };
  const swap: Row = { userId: U1, chain: "solana", network: "devnet", wallet: "w1", back: true, unitsRaw: "5", needsRaw: null, askKey: null, begunAt: at };
  db.insertBook("SpotOrderCoin", page);
  const open = db.insertBook("SpotOrderSwap", swap);
  check(
    "the stand-in: one book to a wallet, on each network and of each account",
    refusedWith(() => db.insertBook("SpotOrderCoin", page), /P2002|Unique constraint/) && [{ wallet: "w2" }, { network: "mainnet-beta" }, { chain: "robinhood" }, { userId: U2 }].every((other) => !throws(() => db.insertBook("SpotOrderCoin", { ...page, ...other })))
  );
  const swaps: unknown[] = [];
  for (const unitsRaw of ["-1", "0", "1"]) for (const endedAt of [null, at]) for (const movedRaw of [null, "-1", "0", "1"]) {
    const lawful = unitsRaw === "1" && (endedAt === null) === (movedRaw === null) && movedRaw !== "-1";
    if (throws(() => db.insertBook("SpotOrderSwap", { ...swap, unitsRaw, endedAt, movedRaw })) === lawful) swaps.push([unitsRaw, endedAt, movedRaw]);
  }
  check("the stand-in: a swap is of some of the coin, and over exactly where it is known how much of it moved", swaps.length === 0, swaps);
  check("the stand-in: both only for an account that exists", (["SpotOrderCoin", "SpotOrderSwap"] as const).every((t) => refusedWith(() => db.insertBook(t, { ...(t === "SpotOrderCoin" ? page : swap), userId: "stranger" }), /Foreign key/)));
  const books = db.problems.length;
  check("the stand-in: what a swap is does not change", throws(() => db.updateBooks("SpotOrderSwap", { id: open.id }, { unitsRaw: "6" })) && db.problems.length === books + 1);
  type Books = { spotOrderCoin: Record<"findUnique" | "update" | "updateMany", (args: unknown) => Promise<unknown>>; spotOrderSwap: Record<"findUnique" | "update" | "create", (args: unknown) => Promise<unknown>>; $transaction: (fn: (tx: Books) => Promise<unknown>, options: unknown) => Promise<unknown>; $executeRaw: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown> };
  const clerk = db.client() as Books;
  const key = { userId_chain_network_wallet: { userId: U1, chain: "solana", network: "devnet", wallet: "w1" } };
  const found = (await clerk.spotOrderCoin.findUnique({ where: key })) as Row;
  check("the stand-in: a book is found by its wallet, and has no id", found.turn === 1 && !("id" in found) && (await clerk.spotOrderCoin.findUnique({ where: { userId_chain_network_wallet: { ...key.userId_chain_network_wallet, wallet: "w8" } } })) === null);
  const unlocked = db.problems.length;
  await clerk.spotOrderCoin.updateMany({ where: key.userId_chain_network_wallet, data: { turn: 2, updatedAt: at } });
  await clerk.$transaction(async (tx) => tx.spotOrderSwap.create({ data: swap }), {});
  await clerk.$transaction(async (tx) => void [await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`orders:place:${U2}`}))`, await tx.spotOrderSwap.create({ data: swap })], {});
  await clerk.$transaction(async (tx) => void [await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`orders:place:${U1}`}))`, await tx.spotOrderSwap.create({ data: swap })], {});
  check("the stand-in: a write in one without its account's lock is written down, and one behind it is not", db.problems.length === unlocked + 3 && db.problems.slice(unlocked).every((p) => /without its account's lock/.test(p)), db.problems.slice(unlocked));
  check("the stand-in: an update of one row that is not there is refused", await rejects(() => clerk.spotOrderSwap.update({ where: { id: "nobody" }, data: { movedRaw: "1" } })));

  // What a filter means, for the ones the store writes.
  const row: Row = { id: "o5", linkId: null, pendingSince: at, cluster: null };
  check(
    "the stand-in: after an id, not among these, neither of a NULL, a NULL equal to none, and a condition left undefined left out",
    matches(row, { id: { gt: "o4" } }) &&
      !matches(row, { id: { gt: "o5" } }) &&
      matches(row, { id: { notIn: ["o4", "o6"] } }) &&
      !matches(row, { id: { notIn: ["o5"] } }) &&
      matches(row, { id: { notIn: [] } }) &&
      !matches(row, { linkId: { notIn: ["l1"] } }) &&
      !matches(row, { linkId: { gt: "" } }) &&
      !matches(row, { linkId: { not: "l1" } }) &&
      !matches(row, { linkId: { not: null } }) &&
      matches(row, { linkId: null }) &&
      matches(row, { pendingSince: new Date(T0) }) &&
      !matches(row, { pendingSince: null }) &&
      matches(row, { pendingSince: { lte: new Date(T0) } }) &&
      !matches(row, { pendingSince: { lte: new Date(T0 - 1) } }) &&
      matches(row, { pendingSince: { gte: new Date(T0) } }) &&
      !matches(row, { pendingSince: { gte: new Date(T0 + 1) } }) &&
      matches(row, { pendingSince: { lt: new Date(T0 + 1) } }) &&
      !matches(row, { pendingSince: { lt: new Date(T0) } }) &&
      !matches(row, { linkId: { lte: new Date(T0) } }) &&
      matches(row, { linkId: undefined }) &&
      matches(row, { AND: [{ OR: [{ cluster: "devnet" }, { cluster: null }] }], id: "o5" })
  );
  check("the stand-in: a filter it does not model is refused, not let by", throws(() => matches(row, { id: { startsWith: "o" } })) && throws(() => matches(row, { mystery: 1 })));

  // Two requests at once: what READ COMMITTED shows one of the other.
  type Tx = { spotOrder: Record<"findUnique" | "findMany" | "updateMany", (args: unknown) => Promise<unknown>>; $transaction: (fn: (tx: Tx) => Promise<unknown>, options: unknown) => Promise<unknown> };
  const here = db.client() as Tx;
  const theOther = db.client() as Tx;
  const one = { where: { id: second.id } };
  const label = async (client: Tx): Promise<unknown> => ((await client.spotOrder.findUnique(one)) as Row).label;
  let during: unknown = null;
  let mine: unknown = null;
  let counted = 0;
  const rolledBack = await rejects(() =>
    here.$transaction(async (tx) => {
      await tx.spotOrder.updateMany({ ...one, data: { label: "HALF", updatedAt: at } });
      mine = await label(tx);
      during = await db.asAnother(() => label(theOther));
      counted = ((await db.asAnother(() => theOther.spotOrder.findMany({ where: { label: "HALF" } }))) as unknown[]).length;
      throw new Error("given up");
    }, {})
  );
  check(
    "the stand-in: a write is its own transaction's alone until it commits, and is gone if it does not",
    rolledBack && mine === "HALF" && during === "MEME" && counted === 0 && (await label(theOther)) === "MEME"
  );
  const problems = db.problems.length;
  await rejects(() =>
    here.$transaction(async (tx) => {
      await tx.spotOrder.updateMany({ ...one, data: { label: "MINE", updatedAt: at } });
      await db.asAnother(() => theOther.spotOrder.updateMany({ ...one, data: { label: "THEIRS", updatedAt: at } }));
    }, {})
  );
  check("the stand-in: a write that would have to wait for another is written down as one it cannot make", db.problems.length > problems && /waits on a row/.test(db.problems[db.problems.length - 1]) && (await label(here)) === "MEME");
  const afterFailure = db.problems.length;
  await rejects(() =>
    here.$transaction(async (tx) => {
      await tx.spotOrder.updateMany({ ...one, data: { status: "PAUSED", updatedAt: at } }).catch(() => undefined);
      return tx.spotOrder.findUnique(one);
    }, {})
  );
  check("the stand-in: nothing can be asked of a transaction once one of its statements has failed", db.problems.slice(afterFailure).some((p) => /after one had failed/.test(p)));
  const beside = db.problems.length;
  await here.$transaction(async () => label(here), {});
  await here.$transaction(async () => here.$transaction(async (tx) => label(tx), {}), {});
  check(
    "the stand-in: a call that asks something beside its own open transaction, or opens another inside it, is written down: it wants a second connection",
    db.problems.length === beside + 2 && db.problems.slice(beside).every((p) => /a second connection/.test(p)),
    db.problems.slice(beside)
  );
  // The two statements written by hand.
  type Raw = { $executeRaw: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>; $transaction: (fn: (tx: Raw) => Promise<unknown>, options: unknown) => Promise<unknown> };
  const hand = db.client() as Raw;
  const wait = (tx: Raw, most: string) => tx.$executeRaw`SELECT set_config('lock_timeout', ${most}, true)`;
  const lock = (tx: Raw, key: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
  const byHand = db.problems.length;
  await hand.$transaction(async (tx) => void [await wait(tx, "5s"), await lock(tx, "a"), await lock(tx, "a"), await lock(tx, "b")], {});
  check("the stand-in: a transaction may bound its waits, and hold an account's lock twice, or two accounts'", db.problems.length === byHand && same(db.transactions[db.transactions.length - 1].log, ["wait at most 5s", "lock a", "lock a", "lock b"]), db.problems.slice(byHand));
  const waited = await rejects(() => hand.$transaction(async (tx) => void [await lock(tx, "a"), await db.asAnother(() => hand.$transaction(async (their) => void (await lock(their, "a")), {}))], {}));
  check("the stand-in: a lock somebody else holds is a wait, and is given back when they are done", waited && /a wait for an account lock/.test(db.problems[byHand] ?? "") && db.problems.length === byHand + 1 && !(await rejects(() => hand.$transaction(async (tx) => void (await lock(tx, "a")), {}))), db.problems.slice(byHand));
  const spoken = db.problems.length;
  await hand.$transaction(async (tx) => void (await wait(tx, "0")), {});
  await lock(hand, "a");
  const refused = [
    await rejects(() => hand.$transaction(async (tx) => void (await wait(tx, "soon")), {})),
    await rejects(() => hand.$transaction(async (tx) => void (await tx.$executeRaw`SELECT pg_advisory_lock(hashtext(${"a"}))`), {})),
  ];
  check(
    "the stand-in: a limit that is none, a lock outside a transaction and any other statement by hand are written down, and a limit that cannot be read is refused",
    same(refused, [true, true]) && db.problems.length === spoken + 3 && [/no limit at all/, /outside a transaction/, /the raw statement/].every((p, i) => p.test(db.problems[spoken + i])),
    db.problems.slice(spoken)
  );
}

// ═══════════════════════════ B. the store itself ═══════════════════════════

/** What `@/lib/prisma` hands the store: whichever stand-in is in use. */
const door: { prisma: unknown } = { prisma: null };

function loadStore(): () => OrderStore {
  const stub = (request: string, exports: Record<string, unknown>): void => {
    const path = require.resolve(request);
    require.cache[path] = { id: path, filename: path, loaded: true, exports } as unknown as NodeJS.Module;
  };
  // The marker throws outside React's server build; it guards a bundle, and
  // there is none here.
  stub("server-only", {});
  // Asked of the resolver itself, so the stub sits under the very name the
  // store's own import resolves to and the real client can never load.
  stub("@/lib/prisma", door);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const swapped = require("@/lib/prisma") as { prisma: unknown };
  if (swapped !== door) throw new Error("the stand-in is not what the store would import; nothing further is run");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const store = require("./prismaStore") as typeof import("./prismaStore");
  check("the table's name, for whoever asks whether it is there", store.SPOT_ORDER_TABLE === "SpotOrder" && SQL.includes(`CREATE TABLE "${store.SPOT_ORDER_TABLE}"`));
  return store.createPrismaOrderStore;
}

interface Side {
  label: "reference" | "database";
  store: OrderStore;
  /** An order's ordinal (the order it was placed in) to its id on this side. */
  ids: string[];
  names: Map<string, string>;
  links: Map<string, string>;
  /** A swap's ordinal (the order they were begun in) to its key on this side. */
  swaps: string[];
}

interface World {
  db: FakeDatabase;
  twin: MemoryOrderStore;
  reference: Side;
  database: Side;
  /** A second store on the same database: another request. */
  other: OrderStore;
  now: number;
  keys: number;
  /** Calls that answered no, or that they had been made before, and wrote to
   *  the database all the same. Must end empty. */
  wroteAfterNo: string[];
  /** Moves that rang when they should not have, or did not when they should. */
  misrung: string[];
  /** The slides begun, let go and given up on in the database, by the line of
   *  history that each wrote (`lineKey`). The line does not say all that the
   *  move did. */
  moved: Map<string, MoveInput>;
  /** ... and when a look last ended an order's warning, of which no line says anything. */
  settled: Map<string, number>;
}

let createStore: () => OrderStore = () => {
  throw new Error("the store was not loaded");
};

const lineKey = (orderId: unknown, type: unknown, at: number): string => `${String(orderId)} ${String(type)} at ${at}`;

function world(): World {
  const db = new FakeDatabase();
  for (const user of [U1, U2, U3]) db.users.add(user);
  door.prisma = db.client();
  const twin = createMemoryOrderStore();
  const side = (label: Side["label"], store: OrderStore): Side => ({ label, store, ids: [], names: new Map(), links: new Map(), swaps: [] });
  // Heard at the door of both of the database's stores: every scene's moves,
  // and those that were cut into them.
  const moved = new Map<string, MoveInput>();
  const settled = new Map<string, number>();
  const heard = (store: OrderStore): OrderStore => ({
    ...store,
    move: async (orderId, input, now, guard) => {
      const out = await store.move(orderId, input, now, guard);
      if (out.ok && (input.type === "claim" || input.type === "recover" || input.type === "release" || input.type === "fail")) moved.set(lineKey(orderId, MOVE_EVENT[input.type], now), input);
      return out;
    },
    stampSearched: async (orderId, now, none) => {
      const warned = (): boolean => (db.row(orderId)?.attention ?? null) !== null;
      const was = warned();
      await store.stampSearched(orderId, now, none);
      if (was && !warned()) settled.set(orderId, now);
    },
  });
  return { db, twin, reference: side("reference", twin), database: side("database", heard(createStore())), other: heard(createStore()), now: T0, keys: 0, wroteAfterNo: [], misrung: [], moved, settled };
}

const isOrder = (v: Record<string, unknown>): boolean => typeof v.levelUsd === "number" && typeof v.status === "string" && typeof v.id === "string";
const isSwap = (v: Record<string, unknown>): boolean => typeof v.key === "string" && typeof v.back === "boolean" && typeof v.units === "bigint";

/**
 * An answer with the only things that legitimately differ between the two
 * stores taken out: an order's id, its link's id and a swap's key become the
 * order they were first seen in, and a bell row's id becomes whether there is
 * one. Everything else is compared as it stands, `updatedAt` included.
 */
function shown(side: Side, value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => shown(side, v));
  const o = value as Record<string, unknown>;
  if (isOrder(o)) {
    const copy: Record<string, unknown> = { ...o };
    copy.id = side.names.get(o.id as string) ?? `unknown ${String(o.id)}`;
    if (typeof o.parentId === "string") copy.parentId = side.names.get(o.parentId) ?? `unknown ${o.parentId}`;
    if (typeof o.linkId === "string") {
      if (!side.links.has(o.linkId)) side.links.set(o.linkId, `link ${side.links.size + 1}`);
      copy.linkId = side.links.get(o.linkId);
    }
    return copy;
  }
  if (isSwap(o)) return { ...o, key: `swap ${side.swaps.indexOf(o.key as string) + 1}` };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) out[k] = k === "notificationId" ? v !== null : shown(side, v);
  return out;
}

/** An order an answer is the first to name: one that was placed, or that a
 *  buy's fill has started. And a swap that has just been begun. */
function register(side: Side, value: unknown): void {
  const v = value as { ok?: boolean; replayed?: boolean; order?: OrderRecord; startedExits?: OrderRecord[]; key?: string } | null;
  if (v && typeof v === "object" && isSwap(v as Record<string, unknown>) && !side.swaps.includes(v.key as string)) side.swaps.push(v.key as string);
  if (!v || typeof v !== "object" || v.ok !== true) return;
  for (const o of [...(v.replayed === false && v.order ? [v.order] : []), ...(v.startedExits ?? [])]) {
    if (side.names.has(o.id)) continue;
    side.ids.push(o.id);
    side.names.set(o.id, `#${side.ids.length}`);
  }
}

/** The parts of an answer the scenes ask about, whichever call it is of. */
interface Answer {
  ok?: boolean;
  code?: string;
  by?: string;
  replayed?: boolean;
  threw?: boolean;
  tradeUsed?: boolean;
  order?: OrderRecord;
  replaced?: OrderRecord | null;
  held?: OrderRecord[];
  current?: OrderRecord | null;
  cancelledPartners?: OrderRecord[];
  startedExits?: OrderRecord[];
  notificationId?: boolean | null;
}
const answerOf = (value: unknown): Answer => (typeof value === "object" && value !== null ? (value as Answer) : {});

/** "No", or "that was done before": an answer that goes with writing nothing. */
const saidNo = (value: unknown): boolean => {
  const a = answerOf(value);
  return value === false || a.ok === false || a.replayed === true || a.threw === true;
};

/** What this side's own calls have written, less what was cut in. */
const ownWrites = (w: World): number => w.db.written - w.db.writtenByOthers;

/** One call, made of both stores, and the two answers compared. */
async function both(w: World, label: string, call: (side: Side) => Promise<unknown>): Promise<unknown> {
  const answers: unknown[] = [];
  const errors: string[] = [];
  for (const side of [w.reference, w.database]) {
    const before = ownWrites(w);
    let answer: unknown;
    try {
      answer = await call(side);
    } catch (e) {
      answer = { threw: true };
      errors.push(`${side.label}: ${e instanceof Error ? e.message.replace(/\s+/g, " ").slice(0, 160) : String(e)}`);
    }
    if (saidNo(answer) && ownWrites(w) !== before) w.wroteAfterNo.push(label);
    register(side, answer);
    answers.push(shown(side, answer));
  }
  const agree = same(answers[0], answers[1]);
  check(label, agree, agree ? undefined : `reference ${print(answers[0])}\n      database  ${print(answers[1])}${errors.length ? `\n      ${errors.join("\n      ")}` : ""}`);
  return answers[1];
}

const tick = (w: World): number => (w.now += 1_000);
const id = (side: Side, n: number): string => side.ids[n] ?? `no-order-${n}`;
/** The ordinal of an order in an answer that has been through `shown`. */
const ordinalOf = (o: { id: string } | null | undefined): number => (o ? Number(o.id.slice(1)) - 1 : -1);
/** An order of the database's, as its table has it now. */
const rowOf = (w: World, n: number): Row => w.db.row(id(w.database, n)) ?? {};
const linesOf = (w: World, n: number, type?: string): Stored[] => w.db.events.filter((e) => e.orderId === id(w.database, n) && (type === undefined || e.type === type));

interface PlaceOptions {
  key?: string;
  /** The orders it is to take the place of, by their turn. */
  replaces?: number[];
  /** Those that were being filled when they were looked at. */
  sliding?: number[];
  /** Nothing is to be placed now: it only asks. */
  askOnly?: boolean;
  /** The money for it is not there. */
  short?: boolean;
  /** What is written of its wallet's coin with it. (The orders by their turn.) */
  coin?: { place: CoinPlace; change: Page };
  caps?: { perUser: number; limitsPerAsset: number };
  /** The deployment asked. By default the one whose network the order is on. */
  scope?: NetworkScope;
}

/** What is to be written in a book, with the orders by this side's ids. */
/** A page as it is written here: orders by their numbers. */
type Page = Omit<BookChange, "booked" | "lowered"> & { booked?: number[]; lowered?: [n: number, has: bigint][] };
const changeOn = (s: Side, { booked = [], lowered, ...change }: Page): BookChange => ({
  ...change,
  booked: booked.map((n) => id(s, n)),
  ...(lowered ? { lowered: lowered.map(([n, swappedRaw]) => ({ id: id(s, n), swappedRaw })) } : {}),
});

async function place(w: World, label: string, draft: Draft, opts: PlaceOptions = {}): Promise<{ n: number; out: Answer }> {
  const now = tick(w);
  const order = askedBy(now, draft);
  const args: PlaceArgs = {
    order,
    idempotencyKey: opts.key ?? `${order.userId}:key-${(w.keys += 1)}`,
    caps: opts.caps ?? ROOMY,
    scope: opts.scope ?? scopeFor(order),
    now,
  };
  const { replaces, sliding: slid, askOnly, short, coin } = opts;
  const byId = (s: Side) => ({
    ...(replaces ? { replaces: replaces.map((n) => id(s, n)) } : {}),
    ...(slid ? { sliding: slid.map((n) => id(s, n)) } : {}),
    ...(askOnly ? { askOnly } : {}),
    ...(short ? { short } : {}),
    ...(coin ? { coin: { place: coin.place, change: changeOn(s, coin.change) } } : {}),
  });
  const out = answerOf(await both(w, label, (s) => s.store.place({ ...args, ...byId(s) })));
  return { n: ordinalOf(out.order), out };
}

/** Which moves tell the owner, said in words here and not asked of the machine:
 *  an order that became ready, when the call says so; a slide that was let go,
 *  when the call says so and the order is ready again; a fill that ends
 *  unconfirmed, always; an order whose own end date has come, always, but for
 *  an exit that ends with its buy; a fill whose slide was over before it, or
 *  whose order was, or that nobody slid for; and an order that is handed back,
 *  when the call says so. Nothing else, ever. */
const tells = (input: MoveInput, order: OrderRecord | undefined, own = false): boolean => {
  if (input.type === "trigger" || input.type === "hand-back") return input.notify === true;
  if (input.type === "release") return input.notify === true && order?.status === "triggered";
  if (input.type === "fill") return input.late === true || (order?.fillEndedAt ?? null) !== null || own;
  return input.type === "fail" || (input.type === "expire" && order?.parentId === null);
};
/** Is there a buy of theirs that this sale of everything has not taken: held in
 *  another wallet or made since, or being made? (Said here in words of its own,
 *  not asked of exits.ts.) */
function spared(all: readonly OrderRecord[], sale: OrderRecord): boolean {
  return all.some((b) => {
    if (b.kind !== "limit-buy" || b.assetKind !== "launch" || b.userId !== sale.userId || !onAsset(b, sale)) return false;
    if (b.status === "filling") return true;
    if (b.status !== "filled" || b.putAwayAt !== null || b.id === sale.parentId) return false;
    return (b.filledAt ?? 0) >= (sale.filledAt ?? 0) || (b.filledWallet !== null && sale.filledWallet !== null && b.filledWallet !== sale.filledWallet);
  });
}
/** Was the last fill that this order was in Sigma's own trade? By its history:
 *  the order itself no longer says, once it is over. */
function nobodySlid(w: World, order: OrderRecord | undefined): boolean {
  const of = w.database.ids[ordinalOf(order)];
  const last = w.db.events.filter((e) => e.orderId === of && (e.type === "claimed" || e.type === "recovered")).pop();
  const by = last && w.moved.get(lineKey(of, last.type, (last.createdAt as Date).getTime()));
  return (by?.type === "claim" || by?.type === "recover") && by.claimId.startsWith("auto:");
}
function heardBell(w: World, label: string, input: MoveInput, out: Answer): void {
  if (out.ok === true && (out.notificationId === true) !== tells(input, out.order, input.type === "fill" && nobodySlid(w, out.order))) w.misrung.push(label);
}

async function move(w: World, label: string, n: number, input: MoveInput, guard?: MoveGuard): Promise<Answer> {
  const now = tick(w);
  const out = answerOf(await both(w, label, (s) => s.store.move(id(s, n), input, now, guard)));
  heardBell(w, label, input, out);
  return out;
}

/** The order of that account, kind and asset that has sold all there was, with
 *  this line in its history: by its turn, or null. */
async function soldWith(w: World, label: string, user: string, of: { chain: string; address: string; kind: OrderKind }, said: string): Promise<number | null> {
  const found = await both(w, label, async (s) => {
    const known = await s.store.soldAllSince(user, of, said);
    return known === null ? null : (s.names.get(known) ?? `unknown ${known}`);
  });
  return typeof found === "string" ? Number(found.slice(1)) - 1 : null;
}

const TRIGGER: MoveInput = { type: "trigger", priceUsd: 0.5, notify: false };
/** A slide, and the warning about the last one if that still stands. */
const aClaim = (claimId: string, attention: OrderRecord["attention"] = null): MoveInput => ({ type: "claim", claimId, attention });
/** A slide let go. It was over a little before that, as it is when the server
 *  comes to it: so that the one time can never pass for the other. */
const letGo = (now: number, attention: OrderRecord["attention"] = null, notify?: boolean): MoveInput => ({
  type: "release",
  attention,
  endedAt: now - 250,
  ...(notify === undefined ? {} : { notify }),
});
const proof = (ref: string, w: World): Extract<MoveInput, { type: "fill" }> => ({ type: "fill", ref, at: w.now - 2_000, priceUsd: 0.5, tokensRaw: 1_000_000n, quoteRaw: 500_000n, tokens: null, usd: null, wallet: null });

/** The account's live orders that a deployment owns, on one asset or on any. */
const liveFor = (w: World, user: string, scope: NetworkScope, asset?: Asset): OrderRecord[] =>
  w.twin.all().filter((o) => o.userId === user && isLive(o.status) && ours(o, scope) && (!asset || onAsset(o, asset)));

/** The history of one order, on each side, as the same plain lines. */
function history(w: World, n: number): [unknown, unknown] {
  const reference = w.twin.events
    .filter((e) => e.orderId === w.reference.ids[n])
    .map((e) => ({ type: e.type, detail: e.detail, priceUsd: e.priceUsd, at: e.at, bell: e.notificationId !== null }));
  const database = linesOf(w, n).map((e) => ({
    type: e.type,
    detail: e.detail,
    priceUsd: numberOf(e.priceUsd as Decimal | null),
    at: (e.createdAt as Date).getTime(),
    bell: e.notificationId !== null,
  }));
  return [reference, database];
}

/** Everything the two stores hold, compared at the end of a world. */
async function reckon(w: World, label: string): Promise<void> {
  let orders = 0;
  let histories = 0;
  const wrong: unknown[] = [];
  for (let n = 0; n < w.reference.ids.length; n += 1) {
    const a = shown(w.reference, await w.reference.store.get(id(w.reference, n)));
    const b = shown(w.database, await w.database.store.get(id(w.database, n)));
    if (same(a, b)) orders += 1;
    else if (wrong.length < 2) wrong.push({ order: n, reference: a, database: b });
    const [x, y] = history(w, n);
    if (same(x, y)) histories += 1;
    else if (wrong.length < 2) wrong.push({ order: n, reference: x, database: y });
  }
  // Every book there is, with every swap that was ever begun: read as of a time
  // when none of them had been over for long.
  for (const user of [U1, U2, U3]) {
    for (const scope of [SCOPE, OTHER_SCOPE]) {
      const [a, b] = [shown(w.reference, await w.reference.store.listBooks(user, scope, T0)), shown(w.database, await w.database.store.listBooks(user, scope, T0))];
      if (!same(a, b)) wrong.push({ books: user, reference: a, database: b });
    }
  }
  check(`${label}: the same books on both sides, and the same swaps in them`, wrong.length === 0 && w.db.books.SpotOrderSwap.length === w.reference.swaps.length, wrong.slice(0, 2));
  const total = w.reference.ids.length;
  check(`${label}: the same ${total} orders on both sides, each as the other has it`, w.database.ids.length === total && orders === total, wrong);
  check(`${label}: and the same history for each, line for line`, histories === total, wrong);
  // An order becoming ready may ring, and so may a slide that was let go and an
  // order that is handed back; one that ends unconfirmed always does, one whose
  // end date has come unless it is a buy's own exit, and one filled after its
  // slide was over, or with nobody there. Nothing else has a bell row.
  const RINGS = ["triggered", "handed-back", "released", "failed", "expired", "filled"];
  const bellsRight = w.db.bells.every((bell) => {
    const lines = w.db.events.filter((e) => e.notificationId === bell.id);
    const owner = lines.length === 1 ? w.db.row(lines[0].orderId as string)?.userId : undefined;
    return bell.type === "SPOT_ORDER" && bell.recipientId === owner && bell.actorId === owner && RINGS.includes(lines[0]?.type as string);
  });
  check(
    `${label}: as many bell rows, each to the order's own account and named by the one line that wrote it`,
    w.db.bells.length === w.twin.notifications.length && bellsRight,
    [w.db.bells.length, w.twin.notifications.length]
  );
  check(`${label}: no fill ended unconfirmed without telling its owner`, w.db.events.every((e) => e.type !== "failed" || e.notificationId !== null));
  check(`${label}: every move that was to tell its owner did, and no other`, w.misrung.length === 0, w.misrung.slice(0, 4));
  // A buy's own exits: of a buy that filled, one of each kind it carried,
  // under a key made of its own id; and gone, or on their way, with it.
  // (One whose level would be over the most a level may be is left out.) But a
  // buy whose tokens were sold before its own fill was written starts none,
  // and is over at once: by a sale made after it, that left nothing, out of
  // the same wallet as far as both are known.
  const writtenAs = (orderId: string): number => w.db.events.findIndex((e) => e.orderId === orderId && e.type === "filled");
  const goneBefore = (o: Stored): boolean =>
    w.db.orders.some(
      (sale) =>
        sale.status === "FILLED" &&
        sale.soldAll === true &&
        sale.userId === o.userId &&
        ["chain", "address", "evmChainId", "cluster"].every((c) => sale[c] === o[c]) &&
        (sale.filledAt as Date) > (o.filledAt as Date) &&
        (sale.filledWallet === null || o.filledWallet === null || sale.filledWallet === o.filledWallet) &&
        writtenAs(sale.id) < writtenAs(o.id)
    );
  const astray = w.db.orders.flatMap((o) => {
    const own = w.db.orders.filter((e) => e.parentId === o.id);
    const carries = (gain: unknown): boolean => gain !== null && Number(o.levelUsd) * (1 + Number(gain) / 100) < 1e11;
    const made = o.kind === "LIMIT_BUY" && o.assetKind === "LAUNCH" && o.status === "FILLED";
    const gone = made && goneBefore(o);
    const due = made && !gone ? [carries(o.tpPct) ? ["TAKE_PROFIT"] : [], carries(o.slPct) ? ["STOP_LOSS"] : []].flat() : [];
    const right =
      (!gone || msOf(o.putAwayAt as Date | null) === msOf(o.closedAt as Date | null)) &&
      same(own.map((e) => e.kind).sort(), due.sort()) &&
      own.every((e) => e.idempotencyKey === `exit:${o.id}:${e.kind === "TAKE_PROFIT" ? "take-profit" : "stop-loss"}`) &&
      (o.putAwayAt === null || own.every((e) => !["OPEN", "TRIGGERED"].includes(e.status as string) || e.expiresAt !== null));
    return right ? [] : [{ order: o.id, due, own: own.map((e) => [e.kind, e.status, e.idempotencyKey]) }];
  });
  check(`${label}: every buy that filled started what it carried, once, and what it started is over with it; and one whose tokens had been sold started nothing`, astray.length === 0, astray.slice(0, 3));
  // The quiet minute between two rings is counted from this time (executor.ts),
  // so a bell for a slide let go must not move it. (One that is handed back is
  // told of for the first time then.)
  const lastTold = (orderId: string): number | null =>
    w.db.events.reduce<number | null>((last, e) => (e.orderId === orderId && e.notificationId !== null && (e.type === "triggered" || e.type === "handed-back") ? Math.max(last ?? 0, (e.createdAt as Date).getTime()) : last), null);
  const untrue = w.db.orders.filter((o) => msOf(o.lastNotifiedAt as Date | null) !== lastTold(o.id)).map((o) => o.id);
  check(`${label}: each order says when its owner was last told that its level was reached, and no other bell moves that`, untrue.length === 0, untrue.slice(0, 4));
  // The same of its last slide. It began when the last claim said, and was over
  // when the first "released" after that was told it was, or the "failed" that
  // gave it up: taken back and let go again, it was over when it first was. The
  // warning is what the last of a claim and a release said, unless a look for its
  // trade has settled that since, and a fill leaves none. (Taken back on an order
  // that never had a slide, which only the generator does, it begins there and then.)
  type Slide = { began: number | null; over: number | null; warned: unknown };
  const slideOf = (orderId: string): Slide => {
    const word = w.db.events.filter((e) => e.orderId === orderId && (e.type === "claimed" || e.type === "released")).pop();
    const since = word !== undefined && (w.settled.get(orderId) ?? 0) >= (word.createdAt as Date).getTime();
    const slide = told(orderId);
    return since ? { ...slide, warned: null } : slide;
  };
  const told = (orderId: string): Slide =>
    w.db.events.reduce<Slide>((slide, e) => {
      if (e.orderId !== orderId) return slide;
      const at = (e.createdAt as Date).getTime();
      const by = w.moved.get(lineKey(orderId, e.type, at));
      if (e.type === "claimed") return by?.type === "claim" ? { began: by.startedAt ?? at, over: null, warned: by.attention } : { began: at, over: null, warned: "unheard" };
      if (e.type === "recovered") return { ...slide, began: slide.began ?? at };
      if (e.type === "released") return by?.type === "release" ? { ...slide, over: slide.over ?? by.endedAt, warned: by.attention } : { ...slide, warned: "unheard" };
      if (e.type === "failed") return by?.type === "fail" ? { ...slide, over: slide.over ?? by.endedAt } : { ...slide, warned: "unheard" };
      return e.type === "filled" ? { ...slide, warned: null } : slide;
    }, { began: null, over: null, warned: null });
  const misremembered = w.db.orders.flatMap((o) => {
    const has: Slide = { began: msOf(o.fillStartedAt as Date | null), over: msOf(o.fillEndedAt as Date | null), warned: o.attention };
    const history = slideOf(o.id);
    return same(has, history) ? [] : [{ order: o.id, has, history }];
  });
  check(`${label}: each order says when its last slide began, when it was over and whether it left a warning, as its history has them`, misremembered.length === 0, misremembered.slice(0, 3));
  check(
    `${label}: only a filled order holds a trade, only an order mid-fill a claim, and only a waiting one a count under way`,
    w.db.orders.every(
      (o) => (o.fillRef !== null) === (o.status === "FILLED") && (o.fillClaimId !== null) === (o.status === "FILLING") && (o.status === "OPEN" || (o.pendingSince === null && o.pendingPriceUsd === null))
    )
  );
  check(`${label}: no call that answered no, or that it had been made before, had written anything`, w.wroteAfterNo.length === 0, w.wroteAfterNo.slice(0, 4));
  const LIMITS = { maxWait: 5_000, timeout: 15_000, isolationLevel: "ReadCommitted" };
  check(
    `${label}: every transaction asked for READ COMMITTED and its two time limits`,
    w.db.transactions.length > 0 && w.db.transactions.every((t) => same(t.options, LIMITS)),
    w.db.transactions.find((t) => !same(t.options, LIMITS))?.options
  );
  type Told = (typeof w.db.transactions)[number];
  const all = (what: string, of: Told[], holds: (t: Told) => boolean): void => check(`${label}: ${what}`, of.length > 0 && of.every(holds), of.find((t) => !holds(t))?.log ?? "there was none");
  // A transaction that could wait for ever could hold what others wait for.
  const BOUND = "wait at most 5s";
  all("every transaction's first statement, before any lock or any read, says how long it may wait", w.db.transactions, (t) => t.log[0] === BOUND && t.log.lastIndexOf(BOUND) === 0);
  const LOCK = /^lock orders:place:user-[abc]$/;
  all(
    "and every placement's next is its account's lock",
    w.db.transactions.filter((t) => t.log.includes("spotOrder.count") || (t.log.includes("spotOrder.create") && t.lines[0] === "placed")),
    (t) => LOCK.test(t.log[1] ?? "")
  );
  // The lock before any row's own, always, or two of them could each hold what
  // the other waits for. A fill and a slide let go both take it: they are the
  // two ways a pair's other half is closed, and each must see the other. A
  // cancel does, for a placement reads what an owner has taken down.
  const WRITES = ["spotOrder.create", "spotOrder.updateMany", "spotOrderEvent.create", "spotOrderEvent.createMany", "notification.create", "spotOrderCoin.create", "spotOrderCoin.updateMany", "spotOrderCoin.update", "spotOrderSwap.create", "spotOrderSwap.update"];
  const lockAt = (t: Told): number => t.log.findIndex((s) => LOCK.test(s));
  const writeAt = (t: Told): number => t.log.findIndex((s) => WRITES.includes(s));
  all("wherever a lock is taken, nothing was written before it", w.db.transactions.filter((t) => lockAt(t) !== -1), (t) => writeAt(t) === -1 || lockAt(t) < writeAt(t));
  const settling = w.db.transactions.filter((t) => ["filled", "released", "put-away", "cancelled"].includes(t.lines[0]));
  check(`${label}: every fill, every slide let go, every buy put away and every cancel had its account's lock when it wrote`, settling.every((t) => lockAt(t) !== -1), settling.find((t) => lockAt(t) === -1)?.log);
  check(`${label}: nothing a database would not forgive, and nothing the stand-in does not model`, w.db.problems.length === 0, w.db.problems.slice(0, 4));
  check(`${label}: nothing armed was left unreached`, w.db.armed() === 0 && w.twin.armed() === 0, [w.db.armed(), w.twin.armed()]);
}

// ── B1. one scripted life of every kind of order ──

async function scripted(): Promise<void> {
  const w = world();
  const L = [...LIVE_STATUSES];

  const buy = (await place(w, "a limit buy is placed", newOrder(U1, MEME, "limit-buy"), { key: `${U1}:first-key` })).n;
  await place(w, "the same key again is the same order, whatever the request now says", newOrder(U1, MEME, "limit-buy", { levelUsd: 0.25 }), { key: `${U1}:first-key` });
  const sell = (await place(w, "a limit sell by share stands beside it", newOrder(U1, MEME, "limit-sell"))).n;
  const tp1 = (await place(w, "a take profit alone has no link", newOrder(U1, MEME, "take-profit"))).n;
  const sl = (await place(w, "a stop loss beside it shares a link with it", newOrder(U1, MEME, "stop-loss"))).n;
  await both(w, "and the take profit now carries that link too", (s) => s.store.get(id(s, tp1)));
  const second = await place(w, "a second take profit takes the first one's place, and keeps the stop's link", newOrder(U1, MEME, "take-profit", { levelUsd: 3 }));
  check("it says which it replaced", ordinalOf(second.out.replaced) === tp1 && second.out.replaced?.closeReason === "replaced" && second.out.order?.linkId === "link 1", second.out);
  await both(w, "the first take profit is cancelled as replaced", (s) => s.store.get(id(s, tp1)));
  const theirs = (await place(w, "another account's take profit on the same asset is its own", newOrder(U2, MEME, "take-profit"))).n;
  await place(w, "the same address on the other cluster is another asset", newOrder(U1, MEME_MAIN, "take-profit"));
  const stock = (await place(w, "a limit buy on a stock", newOrder(U1, NVDA, "limit-buy", { expiresAt: T0 + 86_400_000 }))).n;
  await place(w, "a limit buy on this Robinhood network", newOrder(U1, RH, "limit-buy"));
  await place(w, "and one on the other", newOrder(U1, RH_MAIN, "limit-buy"));

  await place(w, "an order no table would keep is refused by both, out loud", newOrder(U1, MEME, "limit-buy", { sizeUsd: null, sizePct: 50 }));
  await place(w, "and so is a key that names another account's order", newOrder(U2, MEME, "limit-buy"), { key: `${U1}:first-key` });

  // The caps. Counted over the live orders of the placement's own networks and
  // every stock, and never over the one that is about to be replaced.
  const here = liveFor(w, U1, SCOPE).length;
  const onMeme = liveFor(w, U1, SCOPE, MEME).length;
  const anywhere = w.twin.all().filter((o) => o.userId === U1 && isLive(o.status)).length;
  check("(this account's orders on the other networks would show, if they were counted)", here === 6 && onMeme === 4 && anywhere === 8, [here, onMeme, anywhere]);
  const over = await place(w, "at the account's cap a new order is refused", newOrder(U1, RH, "limit-sell"), { caps: { perUser: here, limitsPerAsset: 1_000 } });
  check("as one order too many", over.out.code === "TOO_MANY_ORDERS", over.out);
  const under = await place(w, "one under it is not, though the account has more than that over all networks", newOrder(U1, RH, "limit-sell"), { caps: { perUser: here + 1, limitsPerAsset: 1_000 } });
  check("it is placed", under.out.ok === true && here + 1 < anywhere + 1, under.out);
  // Of the four on that asset two are limit orders, and those are counted.
  const packed = await place(w, "at the asset's cap a new limit order on it is refused", newOrder(U1, MEME, "limit-buy"), { caps: { perUser: 1_000, limitsPerAsset: 2 } });
  check("as one too many on that asset", packed.out.code === "TOO_MANY_ON_ASSET", packed.out);
  const atCaps = { perUser: here + 1, limitsPerAsset: 2 };
  const third = await place(w, "at both caps, a take profit that only takes another's place is placed: it adds nothing", newOrder(U1, MEME, "take-profit", { levelUsd: 3.5 }), { caps: atCaps });
  const tp2 = third.n;
  check(
    "it took the place of the one before it, and the account has as many live orders as it had",
    third.out.ok === true && ordinalOf(third.out.replaced) === second.n && liveFor(w, U1, SCOPE).length === here + 1 && liveFor(w, U1, SCOPE, MEME).length === onMeme,
    third.out
  );
  const alone = await place(w, "at the account's cap, a take profit with none to take the place of is one more order", newOrder(U1, RH, "take-profit"), { caps: atCaps });
  check("and is refused as one", alone.out.code === "TOO_MANY_ORDERS", alone.out);
  const named = await place(w, "over both caps, the account's is the one named", newOrder(U1, MEME, "limit-buy"), { caps: { perUser: 1, limitsPerAsset: 1 } });
  check("the account's cap, not the asset's", named.out.code === "TOO_MANY_ORDERS", named.out);
  await place(w, "the other account is not held to this one's count", newOrder(U2, MEME, "limit-buy"), { caps: { perUser: 2, limitsPerAsset: 2 } });
  // The other deployment counts its own three: one on its cluster, one on its
  // Robinhood network, and the stock, which is everyone's.
  const there = await place(w, "the other deployment counts its own orders and the stock", newOrder(U1, RH_MAIN, "limit-sell"), { caps: { perUser: 3, limitsPerAsset: 1_000 } });
  check("three of them, and none of this one's", there.out.code === "TOO_MANY_ORDERS" && liveFor(w, U1, OTHER_SCOPE).length === 3, there.out);
  await place(w, "with room for a fourth it is placed there", newOrder(U1, RH_MAIN, "limit-sell"), { caps: { perUser: 4, limitsPerAsset: 1_000 } });

  // Lists.
  for (const [label, filter] of [
    ["an account's orders, newest first", { scope: SCOPE, limit: 200 }],
    ["on one asset", { scope: SCOPE, asset: { chain: MEME.chain, address: MEME.address }, limit: 200 }],
    ["only the live ones", { scope: SCOPE, statuses: L, limit: 200 }],
    ["only the cancelled ones", { scope: SCOPE, statuses: ["cancelled"] as OrderStatus[], limit: 200 }],
    ["the latest to have ended", { scope: SCOPE, statuses: ["filled", "cancelled", "expired", "failed"] as OrderStatus[], latest: "ended" as const, limit: 200 }],
    ["the latest one to have ended", { scope: SCOPE, statuses: ["filled", "cancelled", "expired", "failed"] as OrderStatus[], latest: "ended" as const, limit: 1 }],
    ["the latest to have ended, and then the rest", { scope: SCOPE, latest: "ended" as const, limit: 200 }],
    ["of no status at all", { scope: SCOPE, statuses: [] as OrderStatus[], limit: 200 }],
    ["the first two", { scope: SCOPE, limit: 2 }],
    ["none", { scope: SCOPE, limit: 0 }],
    ["a limit under nothing", { scope: SCOPE, limit: -3 }],
    ["a limit of no number", { scope: SCOPE, limit: Number.NaN }],
    ["a limit of no end", { scope: SCOPE, limit: Number.POSITIVE_INFINITY }],
    ["a limit past any table", { scope: SCOPE, limit: 1e12 }],
    ["as the other deployment sees them", { scope: OTHER_SCOPE, limit: 200 }],
    ["where there is no Robinhood network", { scope: NO_ROBINHOOD, limit: 200 }],
  ] as const) {
    await both(w, `list: ${label}`, (s) => s.store.listForUser(U1, filter));
  }
  await both(w, "list: another account sees its own and no one else's", (s) => s.store.listForUser(U2, { scope: SCOPE, limit: 200 }));
  await both(w, "list: an account with none", (s) => s.store.listForUser("user-nobody", { scope: SCOPE, limit: 200 }));

  // The watcher's list, whole and by pages.
  type Page = { id: string }[];
  const watched = async (label: string, limit: number, scope: NetworkScope, after?: number | null): Promise<number[]> =>
    ((await both(w, label, (s) => s.store.listLive(limit, scope, typeof after === "number" ? id(s, after) : after))) as Page).map(ordinalOf);
  const whole = await watched("the watcher's list: every live order of this deployment", 1_000, SCOPE);
  check(
    "all of them and no other, in the order of their ids",
    same(whole, w.twin.all().flatMap((o, n) => (isLive(o.status) && ours(o, SCOPE) ? [n] : []))) && whole.length > 6 && whole.includes(theirs),
    whole
  );
  await watched("the watcher's list on the other deployment", 1_000, OTHER_SCOPE);
  const page1 = await watched("its first three", 3, SCOPE);
  const page2 = await watched("the three after those", 3, SCOPE, page1[2]);
  const page3 = await watched("and the three after those", 3, SCOPE, page2[2]);
  check("page after page is the list itself, with no order twice and none left out", same([...page1, ...page2, ...page3], whole.slice(0, 9)), [page1, page2, page3, whole]);
  check("after its last order there is nothing", (await watched("a page after the last order", 3, SCOPE, whole[whole.length - 1])).length === 0);
  check("after no order at all, it begins at the start", same(await watched("a page after nothing", 3, SCOPE, null), page1));
  check("after an order that has ended, it goes on from where that one stood", same(await watched("a page after an ended order", 1_000, SCOPE, tp1), whole.filter((n) => n > tp1)));
  for (const limit of [0, -3, 2.9, Number.NaN, Number.POSITIVE_INFINITY, 1e12]) await watched(`the watcher's list with a limit of ${limit}`, limit, SCOPE);

  // The watcher's bookkeeping.
  let now = tick(w);
  await both(w, "a first sighting starts the count", (s) => s.store.setPending(id(s, buy), now - 400, 0.49, now));
  await both(w, "and the order shows it", (s) => s.store.get(id(s, buy)));
  await both(w, "no count is started on an order that is not waiting", (s) => s.store.setPending(id(s, tp1), now, 2, now));
  await both(w, "nor on one that does not exist", (s) => s.store.setPending("no-such-order", now, 2, now));
  now = tick(w);
  await both(w, "a look is stamped with the price it was judged against", (s) => s.store.stampChecked([id(s, buy), id(s, sell)], now, { priceUsd: 0.49, observedAt: now - 300 }));
  check("and moves no order in the watcher's list: it is by id, not by who was looked at last", same(await watched("the watcher's list after a look", 1_000, SCOPE), whole));
  now = tick(w);
  await both(w, "a look with no usable price keeps the older price and its time", (s) => s.store.stampChecked([id(s, buy)], now, null));
  await both(w, "as the order shows", (s) => s.store.get(id(s, buy)));
  now = tick(w);
  await both(w, "the count is dropped on the waiting ones named, and on no other", (s) => s.store.clearPending([id(s, buy), id(s, sell), id(s, tp1), "no-such-order"], now, now));
  await both(w, "as the order shows", (s) => s.store.get(id(s, buy)));
  await both(w, "nothing named is nothing done", (s) => s.store.clearPending([], now, now).then(() => s.store.stampChecked([], now, null)));
  // A look for the trade of a slide that was let go has a time of its own. It
  // is written on an order that can still be slid on, and says nothing of the
  // price; an order mid-fill is looked for at the pace of its settling, and
  // one that has ended is not looked for.
  const searched = async (label: string, n: number, stamps: boolean): Promise<void> => {
    const others = (row: Row): string => print({ ...row, fillSearchedAt: null, updatedAt: null });
    const was = rowOf(w, n);
    now = tick(w);
    await both(w, label, async (s) => {
      await s.store.stampSearched(id(s, n), now);
      return s.store.get(id(s, n));
    });
    const row = rowOf(w, n);
    check(
      `${label}: ${stamps ? "stamped, and nothing else of it written" : "nothing is written"}`,
      stamps ? msOf(row.fillSearchedAt as Date) === now && msOf(row.updatedAt as Date) === now && others(row) === others(was) : print(row) === print(was)
    );
  };
  await searched("a look for a slide's trade, on an order that is waiting", buy, true);
  await searched("a second one", buy, true);
  await searched("one on an order that was taken down", tp1, false);
  await both(w, "one on an order that does not exist", (s) => s.store.stampSearched("no-such-order", now));
  // Two looks can overlap, and the slower one's reading is the older one. It
  // is never laid over what the newer one saw.
  const judgedAt = msOf(rowOf(w, buy).lastPriceAt as Date) as number;
  const late = async (label: string, since: number): Promise<unknown> => {
    now = tick(w);
    return both(w, label, (s) => s.store.setPending(id(s, buy), since, 0.48, now));
  };
  check("it starts no count", (await late("a sighting from before the reading an order was last judged against", judgedAt - 1)) === false && rowOf(w, buy).pendingSince === null);
  check("it does", (await late("a sighting of that very moment", judgedAt)) === true && msOf(rowOf(w, buy).pendingSince as Date) === judgedAt);
  // Nor does it un-see what a newer one saw.
  const drop = async (label: string, observedAt: number): Promise<number | null> => {
    now = tick(w);
    await both(w, label, async (s) => {
      await s.store.clearPending([id(s, buy)], now, observedAt);
      return s.store.get(id(s, buy));
    });
    return msOf(rowOf(w, buy).pendingSince as Date | null);
  };
  check("the count stands", (await drop("a count is not dropped on a reading from before the sighting that began it", judgedAt - 1)) === judgedAt && rowOf(w, buy).pendingPriceUsd !== null);
  check("it is gone", (await drop("it is on a reading of that very moment", judgedAt)) === null && rowOf(w, buy).pendingPriceUsd === null);
  await late("(a count again, to drop)", judgedAt);
  check("it is gone too", (await drop("a reading with no time has nothing to be compared by, and the count is dropped", Number.NaN)) === null);
  const asItWas = print(rowOf(w, buy));
  now = tick(w);
  await both(w, "an older reading is stamped on the order never judged, and not on the one judged against a newer", (s) => s.store.stampChecked([id(s, buy), id(s, sl)], now, { priceUsd: 0.6, observedAt: judgedAt - 1 }));
  check("the one is left as it was, looked-at time and all", print(rowOf(w, buy)) === asItWas && msOf(rowOf(w, sl).lastPriceAt as Date) === judgedAt - 1 && msOf(rowOf(w, sl).lastCheckedAt as Date) === now);
  now = tick(w);
  await both(w, "a reading of the same moment is", (s) => s.store.stampChecked([id(s, buy)], now, { priceUsd: 0.49, observedAt: judgedAt }));
  check("it was looked at", msOf(rowOf(w, buy).lastCheckedAt as Date) === now);
  now = tick(w);
  await both(w, "a reading with no time is a look with no price", (s) => s.store.stampChecked([id(s, buy)], now, { priceUsd: 9, observedAt: Number.NaN }));
  check("stamped, with the older price kept", msOf(rowOf(w, buy).lastCheckedAt as Date) === now && msOf(rowOf(w, buy).lastPriceAt as Date) === judgedAt);

  // A stock splits: its figures go into the new shares in one write, with the
  // reading that showed it. Not into others, not twice, and not on a reading
  // that is no news.
  const doubled = { sharesPerToken: 16, levelUsd: 0.25, placedPriceUsd: 0.5, triggeredPriceUsd: null };
  const split = async (label: string, n: number, was: number, observedAt: number, next: InShares = doubled): Promise<OrderRecord | null> => {
    now = tick(w);
    const got = await both(w, label, async (s) => (await s.store.putInShares(id(s, n), was, next, { priceUsd: 0.3, observedAt }, now)) ?? false);
    return got === false ? null : (got as OrderRecord);
  };
  now = tick(w);
  const seenAt = now - 200;
  await both(w, "a stock's first sighting", (s) => s.store.setPending(id(s, stock), seenAt, 0.4, now));
  await both(w, "and a look at it", (s) => s.store.stampChecked([id(s, stock)], now, { priceUsd: 0.4, observedAt: seenAt }));
  const asPlaced = print(rowOf(w, stock));
  check("a split of an order in other shares than it is in: nothing", (await split("put in new shares from a count it does not have", stock, 4, now)) === null);
  check("one shown by a reading older than the last: nothing", (await split("put in new shares on an old reading", stock, 8, seenAt - 1)) === null);
  check("one of a launch: nothing", (await split("a launch put in new shares", buy, 8, now)) === null);
  check("one of an order that is not there: nothing", (await both(w, "nobody's order put in new shares", async (s) => (await s.store.putInShares("no-such-order", 8, doubled, { priceUsd: 0.3, observedAt: now }, now)) ?? false)) === false);
  check("a level that is no level: out loud, and nothing", answerOf(await both(w, "put in new shares at no level", (s) => s.store.putInShares(id(s, stock), 8, { ...doubled, levelUsd: Number.NaN }, { priceUsd: 0.3, observedAt: now }, now))).threw === true);
  check("... and none of them touched it", print(rowOf(w, stock)) === asPlaced && linesOf(w, stock, "split").length === 0);
  const halved = await split("a stock's token stands for twice as many shares: the level is half, on a reading of that very moment", stock, 8, seenAt);
  check(
    "the level, the price it was placed at and the count are the new ones, the reading is its last, and the sighting of the old level is gone",
    halved !== null && halved.sharesPerToken === 16 && halved.levelUsd === 0.25 && halved.placedPriceUsd === 0.5 && halved.lastPriceUsd === 0.3 && halved.lastPriceAt === seenAt && halved.pendingSince === null && halved.pendingPriceUsd === null && halved.status === "open" && halved.sizeUsd === 100,
    halved
  );
  check("its history has a line of it, with the level as it is now", linesOf(w, stock, "split").map((e) => `${String(e.detail)} at ${String(e.priceUsd)}`).join() === "8 to 16 shares to the token at 0.25", linesOf(w, stock, "split"));
  check("a second look that saw the same split: nothing", (await split("put in new shares twice", stock, 8, now)) === null && linesOf(w, stock, "split").length === 1);
  await move(w, "the stock's buy is ready", stock, { type: "trigger", priceUsd: 0.24, notify: true });
  const again = await split("a ready order is put in new shares as well, the price it was ready at with it", stock, 16, w.now, { sharesPerToken: 8, levelUsd: 0.5, placedPriceUsd: 1, triggeredPriceUsd: 0.48 });
  check("it stays ready", again?.status === "triggered" && again.triggeredPriceUsd === 0.48 && again.triggerCount === 1, again);
  await move(w, "its owner slides", stock, aClaim("claim-stock"), { userId: U1 });
  check("an order mid-slide is left as its slide found it", (await split("put in new shares mid-slide", stock, 8, w.now)) === null);
  await move(w, "nothing was sent", stock, letGo(w.now, null), { claimId: "claim-stock" });
  const takenDown = (await place(w, "another buy of that stock", newOrder(U1, NVDA, "limit-buy"))).n;
  await move(w, "it is taken down", takenDown, { type: "cancel", reason: "user" }, { userId: U1 });
  check("and so is one that has ended", (await split("put in new shares once it is over", takenDown, 8, w.now)) === null);

  // Ready, waiting again, ready. A trigger names the sighting it confirmed.
  const since = tick(w);
  await both(w, "a count again", (s) => s.store.setPending(id(s, buy), since, 0.5, since));
  const ring: MoveInput = { type: "trigger", priceUsd: 0.5, notify: true };
  const older = await move(w, "a level confirmed against an older sighting does not make the order ready", buy, ring, { pendingSince: since - 60_000 });
  const none = await move(w, "nor one confirmed against no sighting", buy, ring, { pendingSince: null });
  check("each is shown the order still waiting, its count as it was", [older, none].every((o) => o.ok === false && o.current?.status === "open" && o.current.pendingSince === since), [older, none]);
  await move(w, "nor one decided when it had been ready some other number of times", buy, ring, { pendingSince: since, triggerCount: 1 });
  await move(w, "the level is confirmed: ready, and the owner is told", buy, ring, { pendingSince: since, triggerCount: 0 });
  await move(w, "a second run of the watcher is told it already moved", buy, ring, { pendingSince: since, triggerCount: 0 });
  const notYet = await move(w, "a look that saw it before it was ready cannot send it back", buy, { type: "rearm" }, { triggerCount: 0 });
  check("it stays ready", notYet.ok === false && notYet.current?.status === "triggered" && notYet.current.triggerCount === 1, notYet);
  await move(w, "the price went back: waiting again", buy, { type: "rearm" }, { triggerCount: 1 });
  await move(w, "ready a second time, inside the quiet period: no second bell", buy, { type: "trigger", priceUsd: 0.5, notify: false }, { pendingSince: null, triggerCount: 1 });

  // The guards.
  await move(w, "another account cannot move it, and learns nothing of it", buy, { type: "cancel", reason: "user" }, { userId: U2 });
  now = tick(w);
  await both(w, "an order that does not exist is the same answer", (s) => s.store.move("no-such-order", { type: "cancel", reason: "user" }, now, { userId: U1 }));
  await move(w, "a guard that names nothing is no guard", sell, { type: "cancel", reason: "user" }, { userId: undefined, claimId: undefined, pendingSince: undefined, triggerCount: undefined, fillAttempts: undefined, reportedAt: undefined });
  await move(w, "a cancelled order cannot be cancelled again, and is shown as it stands", sell, { type: "cancel", reason: "user" }, { userId: U1 });

  // The slide.
  const another = await move(w, "a slide decided on a copy that had been slid on some other number of times is refused", buy, aClaim("claim-a"), { userId: U1, fillAttempts: 1 });
  check("and shown the order as it is", another.ok === false && another.current?.status === "triggered" && another.current.fillAttempts === 0, another);
  await move(w, "the owner slides: one fill in flight", buy, aClaim("claim-a"), { userId: U1, fillAttempts: 0 });
  await move(w, "a second slide is told a fill is in flight", buy, aClaim("claim-b"), { userId: U1 });
  await move(w, "a fill in flight cannot be cancelled", buy, { type: "cancel", reason: "user" }, { userId: U1 });
  check("the new slide has not been looked for yet", rowOf(w, buy).fillSearchedAt === null);
  await searched("a look for a slide's trade, on an order mid-fill", buy, false);
  await move(w, "nor expired", buy, { type: "expire" });

  // A look at an order mid-fill. By itself it is stamped, which is how the
  // server paces its search for the trade. Named with others it is passed
  // over: its row is a fill's, and a stamp that waited for that one while it
  // held the others could be what the fill is waiting for.
  now = tick(w);
  await both(w, "an order mid-fill, looked at by itself, is stamped", (s) => s.store.stampChecked([id(s, buy)], now, { priceUsd: 0.51, observedAt: now }));
  const midFill = print(rowOf(w, buy));
  check("with when it was looked at, and the price", msOf(rowOf(w, buy).lastCheckedAt as Date) === now && numberOf(rowOf(w, buy).lastPriceUsd as Decimal) === 0.51);
  for (const priced of [true, false]) {
    const how = priced ? "with a price" : "with no price";
    now = tick(w);
    await both(w, `one look at it and at another order, ${how}`, (s) => s.store.stampChecked([id(s, buy), id(s, sl)], now, priced ? { priceUsd: 0.52, observedAt: now } : null));
    check(`passes over the one mid-fill, and stamps the other (${how})`, print(rowOf(w, buy)) === midFill && msOf(rowOf(w, sl).lastCheckedAt as Date) === now);
  }
  now = tick(w);
  await both(w, "nor is it stamped when the others named do not exist", (s) => s.store.stampChecked([id(s, buy), "no-such-order"], now, null));
  check("it is as it was", print(rowOf(w, buy)) === midFill);

  // What a browser says of its slide. Kept beside the order, and never proof.
  const report = async (label: string, n: number, claim: string, ref: string | null, want: boolean, unsent = false): Promise<void> => {
    now = tick(w);
    const did = await both(w, label, (s) => s.store.keepReport(id(s, n), claim, ref, now, unsent));
    check(`${label}: ${want ? "kept" : "not kept"}`, did === want, did);
  };
  await report("a report against another claim", buy, "claim-b", "sig:AAA", false);
  await report("a report for an order that does not exist", -1, "claim-a", "sig:ZZZ", false);
  await report("a report that a trade went out, with no name for it", buy, "claim-a", null, true);
  const quietAt = now;
  await both(w, "the order shows when that was said, and no name", (s) => s.store.get(id(s, buy)));
  await report("a report that names the trade", buy, "claim-a", "sig:AAA", true);
  await report("a later one that names none", buy, "claim-a", null, true);
  check(
    "leaves the name the earlier one gave, moves the time, and proves nothing",
    rowOf(w, buy).fillReportedRef === "sig:AAA" && msOf(rowOf(w, buy).fillReportedAt as Date) === now && now > quietAt && rowOf(w, buy).fillRef === null && rowOf(w, buy).status === "FILLING"
  );
  await both(w, "a line of history that is not a move", (s) => s.store.note(id(s, buy), "reported", "sent from the phone", now));
  await both(w, "and one for an order that does not exist is refused", (s) => s.store.note("no-such-order", "reported", null, now));

  // One trade proves one order, and a report holds none.
  const twice = (await place(w, "a second order to slide", newOrder(U2, RH, "limit-buy"))).n;
  const toldAt = (await move(w, "it is ready, and its owner is told", twice, ring)).order?.lastNotifiedAt;
  await move(w, "it slides", twice, aClaim("claim-c"));
  await report("a trade another order was told of, told to this one too", twice, "claim-c", "sig:AAA", true);
  const heard = now;
  await move(w, "release under a claim that is not the one in flight is refused", twice, letGo(w.now), { claimId: "claim-a" });
  const early = await move(w, "a release decided before that report was kept is refused", twice, letGo(w.now, "unconfirmed-attempt"), { claimId: "claim-c", reportedAt: null });
  check("and is shown the report", early.ok === false && early.current?.status === "filling" && early.current.fillReportedAt === heard && early.current.fillReportedRef === "sig:AAA", early);
  const rungBefore = w.db.bells.length;
  const ended = w.now + 400;
  const gone = await move(w, "decided on what was said, the server lets it go, flagged: ready again, and its owner told", twice, { type: "release", attention: "unconfirmed-attempt", endedAt: ended, notify: true }, { claimId: "claim-c", reportedAt: heard });
  check(
    "the bell rang once more, and the time its level's bell rang stays: the next real fall is not silenced by this one",
    gone.notificationId === true && w.db.bells.length === rungBefore + 1 && typeof toldAt === "number" && gone.order?.lastNotifiedAt === toldAt && linesOf(w, twice, "released").length === 1,
    gone
  );
  check(
    "nothing of what was said is left on it; when its slide began is, and when it was over",
    gone.ok === true && gone.order?.fillEndedAt === ended && gone.order.fillReportedAt === null && gone.order.fillReportedRef === null && gone.order.fillClaimId === null && gone.order.fillStartedAt !== null && gone.order.attention === "unconfirmed-attempt",
    gone
  );
  await move(w, "its claim is spent", twice, letGo(w.now), { claimId: "claim-c" });
  await searched("a look for a slide's trade, on an order that is ready", twice, true);
  await report("a report under a claim that was let go", twice, "claim-c", "sig:late", false);

  // Proof.
  await move(w, "a fill under the wrong claim does not happen", buy, proof("sig:AAA", w), { claimId: "claim-b" });
  await move(w, "proof found: filled", buy, proof("sig:AAA", w), { claimId: "claim-a" });
  check("the fill took its account's lock before it wrote", (() => {
    const log = w.db.transactions[w.db.transactions.length - 1].log;
    return log.indexOf(`lock orders:place:${U1}`) !== -1 && log.indexOf(`lock orders:place:${U1}`) < log.indexOf("spotOrder.updateMany");
  })(), w.db.transactions[w.db.transactions.length - 1].log);
  await move(w, "a filled order goes nowhere", buy, { type: "cancel", reason: "user" }, { userId: U1 });
  // A line in the history of an order that sold all there was: a stop does.
  const SOLD: Asset = { ...MEME, address: "MemeSoldOut1" };
  const stop = (await place(w, "a stop", newOrder(U1, SOLD, "stop-loss"))).n;
  await move(w, "it is ready", stop, ring);
  await move(w, "it slides", stop, aClaim("claim-s"));
  await both(w, "(a line in its history)", (s) => s.store.note(id(s, stop), "reported", "sent from the phone", now));
  const ofStop = { chain: SOLD.chain, address: SOLD.address, kind: "stop-loss" as OrderKind };
  check("a line on an order that has not filled: it has not sold all there was", (await soldWith(w, "has it sold all", U1, ofStop, "sent from the phone")) === null);
  await move(w, "it sells everything", stop, { ...proof("sig:STOP", w), soldAll: true }, { claimId: "claim-s" });
  for (const [what, user, of, said, want] of [
    ["its owner's, by its asset, its kind and its words", U1, ofStop, "sent from the phone", true],
    ["another account's", U2, ofStop, "sent from the phone", false],
    ["of another kind", U1, { ...ofStop, kind: "take-profit" }, "sent from the phone", false],
    ["on another asset", U1, { ...ofStop, address: "MemeMint2222" }, "sent from the phone", false],
    ["on another chain", U1, { ...ofStop, chain: "robinhood" }, "sent from the phone", false],
    ["in other words", U1, ofStop, "sent from the", false],
    // (The buy that filled above has that line too, and sold nothing.)
    ["of one that filled and sold nothing", U1, { ...ofStop, address: MEME.address, kind: "limit-buy" }, "sent from the phone", false],
  ] as [string, string, typeof ofStop, string, boolean][]) {
    const there = await soldWith(w, `has it sold all, with that line, ${what}`, user, of, said);
    check(`a line on an order that sold all there was, ${what}: ${want ? "that order" : "none"}`, there === (want ? stop : null), there);
  }
  await searched("a look for a slide's trade, on an order that has filled", buy, false);
  await report("a report to an order that has filled", buy, "claim-a", "sig:other", false);
  // The other slide's trade turns up after all, named by a report that came
  // late. The slide is taken back: that slide, and not a new one.
  const slidAt = gone.order?.fillStartedAt ?? 0;
  await move(w, "(the price goes back first, and the order waits again)", twice, { type: "rearm" }, { triggerCount: 1 });
  await move(w, "another account cannot take a slide back", twice, { type: "recover", claimId: "claim-theirs", ref: "sig:AAA" }, { userId: U1 });
  const back = await move(w, "a slide that was let go is taken back, from waiting too", twice, { type: "recover", claimId: "claim-d", ref: "sig:AAA" }, { userId: U2 });
  check(
    "it is the slide it was: its two times and its one attempt, with the trade the report named",
    back.ok === true && slidAt > 0 && back.order?.fillStartedAt === slidAt && back.order.fillEndedAt === ended && back.order.fillAttempts === 1 && back.order.fillReportedRef === "sig:AAA" && back.order.fillRef === null && back.order.updatedAt > slidAt,
    back
  );
  await move(w, "one that is in flight is not there to be taken back", twice, { type: "recover", claimId: "claim-x", ref: null }, { userId: U2 });
  // The browser itself says nothing was sent: its owner knows, and is not told.
  const quiet = (await place(w, "(an order whose browser will say nothing was sent)", newOrder(U2, RH, "limit-sell"))).n;
  await move(w, "(it is ready, 2)", quiet, TRIGGER);
  await move(w, "(it slides, 2)", quiet, aClaim("claim-q"));
  const rung = w.db.bells.length;
  for (const [label, input] of [
    ["a slide its own browser reported as over is let go with no bell", letGo(w.now, "unconfirmed-attempt")],
    ["a slide made while the last one is not settled keeps the warning about it", aClaim("claim-q2", "unconfirmed-attempt")],
    ["and a slide that says so in as many words is let go with no bell too, the warning standing", letGo(w.now, "unconfirmed-attempt", false)],
    ["a slide made after the last one is settled has none", aClaim("claim-q3")],
    ["and leaves none", letGo(w.now)],
  ] as [string, MoveInput][]) {
    await move(w, label, quiet, input);
  }
  check("no bell rang for any of them, and none is said to have", w.db.bells.length === rung && rowOf(w, quiet).lastNotifiedAt === null && rowOf(w, quiet).status === "TRIGGERED");
  const used = await move(w, "a trade that already proves another order cannot prove this one", twice, proof("sig:AAA", w), { claimId: "claim-d" });
  check("and the answer says so, and shows the order still filling", used.ok === false && used.tradeUsed === true && used.current?.status === "filling" && used.current.fillClaimId === "claim-d", used);
  await both(w, "it is as it was, with nothing written", (s) => s.store.get(id(s, twice)));
  check("no line says it filled", linesOf(w, twice, "filled").length === 0);
  await move(w, "a trade of its own does", twice, proof("tx:0xbbb", w), { claimId: "claim-d" });

  // The pair: a stop that fills cancels the take profit it is linked to.
  await move(w, "the stop is ready", sl, { type: "trigger", priceUsd: 0.5, notify: true });
  await move(w, "the take profit is ready too", tp2, { type: "trigger", priceUsd: 3, notify: true });
  await move(w, "the stop slides", sl, aClaim("claim-e"), { userId: U1 });
  const blocked = await place(w, "a new stop while this one is mid-fill is refused", newOrder(U1, MEME, "stop-loss", { levelUsd: 0.4 }));
  const blockedAtCap = await place(w, "and refused by that name even at the caps", newOrder(U1, MEME, "stop-loss", { levelUsd: 0.4 }), { caps: { perUser: 1, limitsPerAsset: 1 } });
  check("because a fill is in progress", blocked.out.code === "FILL_IN_PROGRESS" && blockedAtCap.out.code === "FILL_IN_PROGRESS", [blocked.out, blockedAtCap.out]);
  await report("its trade", sl, "claim-e", "sig:CCC", true);
  const pairOut = await move(w, "the stop fills, and the take profit is cancelled with it", sl, proof("sig:CCC", w), { claimId: "claim-e" });
  check("the answer names the one it cancelled", pairOut.cancelledPartners?.length === 1 && ordinalOf(pairOut.cancelledPartners[0]) === tp2 && pairOut.cancelledPartners[0].closeReason === "partner-filled", pairOut);
  await both(w, "the take profit, as it stands", (s) => s.store.get(id(s, tp2)));
  const tp3 = (await place(w, "a take profit placed after that has no partner and no link", newOrder(U1, MEME, "take-profit", { levelUsd: 4 }))).n;
  const sl2 = (await place(w, "a new stop pairs with it under a new link", newOrder(U1, MEME, "stop-loss", { levelUsd: 0.3 }))).n;

  // A partner that is itself mid-fill is left alone.
  await move(w, "both of the new pair are ready (1)", tp3, { type: "trigger", priceUsd: 4, notify: false });
  await move(w, "both of the new pair are ready (2)", sl2, { type: "trigger", priceUsd: 0.3, notify: false });
  await move(w, "the take profit slides", tp3, aClaim("claim-f"));
  await move(w, "and so does the stop", sl2, aClaim("claim-g"));
  await move(w, "the take profit fills; the stop, mid-fill, is left alone", tp3, proof("sig:DDD", w), { claimId: "claim-f" });

  // A fill nobody could confirm. The owner is told, always; what was said of
  // the slide stays on the order, and holds the trade's name for nobody.
  await report("the stop's trade", sl2, "claim-g", "sig:EEE", true);
  const bells = w.db.bells.length;
  const unsure = await move(w, "the stop's fill ends unconfirmed", sl2, { type: "fail", reason: "unconfirmed", endedAt: now }, { claimId: "claim-g", reportedAt: now });
  check("its owner's bell rang with it", unsure.ok === true && unsure.notificationId === true && w.db.bells.length === bells + 1, unsure);
  check("it keeps what was said, and holds no trade by it", unsure.order?.fillReportedRef === "sig:EEE" && unsure.order.fillRef === null, unsure);
  const heir = (await place(w, "another order, on the same asset", newOrder(U1, MEME, "limit-sell"))).n;
  await move(w, "it is ready (3)", heir, TRIGGER);
  await move(w, "it slides (3)", heir, aClaim("claim-h"));
  const inherits = await move(w, "a trade that only a failed order was told of proves this one", heir, proof("sig:EEE", w), { claimId: "claim-h" });
  check("and fills it", inherits.ok === true && inherits.order?.fillRef === "sig:EEE", inherits);

  // Ends.
  await move(w, "the stock order's end date passes", stock, { type: "expire" });
  await move(w, "an expired order goes nowhere", stock, { type: "rearm" });
  await move(w, "not back to a slide either", stock, { type: "recover", claimId: "claim-y", ref: "sig:FFF" });
  await move(w, "the other account's take profit is taken down by its owner", theirs, { type: "cancel", reason: "user" }, { userId: U2 });
  await both(w, "a key's order, by its key", (s) => s.store.getByKey(`${U1}:first-key`));
  await both(w, "a key nobody used", (s) => s.store.getByKey(`${U1}:never`));
  await both(w, "an order nobody placed", (s) => s.store.get("no-such-order"));
  await both(w, "everything, at the end", (s) => s.store.listForUser(U1, { scope: SCOPE, limit: 200 }));
  await both(w, "the watcher's list, at the end", (s) => s.store.listLive(1_000, SCOPE));

  await reckon(w, "the scripted life");
}

/** What the table would turn away, or keep as something else, from a call the
 *  service never makes. The reference says of itself that it refuses what the
 *  table refuses. Each is asked in a world of its own, so that one difference
 *  shows as one. */
/** An order that takes the place of the one it names: how one is changed. */
async function changed(): Promise<void> {
  const w = world();
  const stand = (n: number): string => String(rowOf(w, n).status);
  const closed = (n: number): unknown => rowOf(w, n).closeReason ?? null;
  const live = (): number => liveFor(w, U1, SCOPE).length;
  const buyAt = (levelUsd: number): Draft => newOrder(U1, MEME, "limit-buy", { levelUsd });

  const first = (await place(w, "(a limit buy)", buyAt(0.5))).n;
  const beside = (await place(w, "(another beside it)", buyAt(0.4))).n;
  const sell = (await place(w, "(and a limit sell)", newOrder(U1, MEME, "limit-sell"))).n;
  const caps = { perUser: live(), limitsPerAsset: live() };
  const second = await place(w, "at both caps, a limit buy that names the first takes its place: it adds nothing", buyAt(0.45), { replaces: [first], caps, key: `${U1}:changed` });
  check("it says so, and the others stand", second.out.ok === true && ordinalOf(second.out.replaced) === first && stand(first) === "CANCELLED" && closed(first) === "replaced" && [beside, sell, second.n].every((n) => stand(n) === "OPEN") && live() === caps.perUser, second.out);
  await place(w, "the same request again is that order, though the one it names has ended by it", buyAt(0.45), { replaces: [first], caps, key: `${U1}:changed` });
  const none = await place(w, "at both caps, one that names nothing is one too many", buyAt(0.3), { caps });
  check("and nobody's place was taken", none.out.code === "TOO_MANY_ORDERS" && live() === caps.perUser, none.out);
  const twice = await place(w, "one that names an order that has been changed already", buyAt(0.35), { replaces: [first] });
  check("is not placed: two would stand where its owner wants one", twice.out.code === "CHANGED_SINCE" && live() === caps.perUser, twice.out);
  const ran = (await place(w, "(a limit buy with an end date)", newOrder(U1, MEME, "limit-buy", { levelUsd: 0.2, expiresAt: w.now + 60_000 }))).n;
  await move(w, "(which comes)", ran, { type: "expire" });
  const gone = await place(w, "one that names an order that has ended by itself is one more order", buyAt(0.35), { replaces: [ran] });
  check("placed, in nobody's place", gone.out.ok === true && gone.out.replaced === null && live() === caps.perUser + 1, gone.out);
  const full = await place(w, "and at the caps it is refused as one", buyAt(0.36), { replaces: [ran], caps });
  check("with the caps' own name", full.out.code === "TOO_MANY_ORDERS", full.out);

  // Whatever it names, a limit order is given the place of no order but one of
  // this account's limit orders on its own asset. (The service has said no to the
  // rest before: this is the table's own door.)
  const theirs = (await place(w, "(another account's limit buy)", newOrder(U2, MEME, "limit-buy"))).n;
  const other = (await place(w, "(one on another asset)", newOrder(U1, RH, "limit-buy"))).n;
  const main = (await place(w, "(one on the other cluster)", newOrder(U1, MEME_MAIN, "limit-buy"))).n;
  const stop = (await place(w, "(a stop loss)", newOrder(U1, MEME, "stop-loss"))).n;
  const held = await bought(w, { tpPct: 50, slPct: -20 }, U1, MEME);
  const own = w.twin.all().findIndex((o) => o.parentId !== null && o.kind === "take-profit");
  for (const [what, n, order] of [
    ["another account's", theirs, buyAt(0.31)],
    ["a stop loss, by a limit buy", stop, buyAt(0.32)],
    ["one on another asset", other, buyAt(0.33)],
    ["one on another network", main, buyAt(0.34)],
    ["an exit a limit buy carried", own, newOrder(U1, MEME, "take-profit", { levelUsd: 9 })],
    ["an order nobody placed", 999, buyAt(0.37)],
  ] as const) {
    const before = n === 999 ? "" : stand(n);
    const out = await place(w, `named by a new order: ${what}`, order, { replaces: [n] });
    check(`${what}: left as it was`, out.out.ok === true && out.out.replaced === null && (n === 999 || stand(n) === before), out.out);
  }
  check("(the buy whose exit that is)", held.n >= 0 && stand(own) === "OPEN");
  const turned = await place(w, "a limit sell is changed into a limit buy", buyAt(0.38), { replaces: [sell] });
  check("in one step: the two share a place", ordinalOf(turned.out.replaced) === sell && closed(sell) === "replaced" && rowOf(w, sell).closedAt?.valueOf() === rowOf(w, turned.n).createdAt?.valueOf(), turned.out);
  const back = await place(w, "... and that into a limit sell", newOrder(U1, MEME, "limit-sell"), { replaces: [turned.n] });
  check("so it is", ordinalOf(back.out.replaced) === turned.n && stand(turned.n) === "CANCELLED" && stand(back.n) === "OPEN", back.out);

  // One that is ready is taken down like one that waits; one mid-slide is not.
  const is = await ready(w, "limit-buy", U1, MEME);
  const from = await place(w, "one that is ready is replaced", buyAt(0.51), { replaces: [is] });
  check("so it was", ordinalOf(from.out.replaced) === is && closed(is) === "replaced", from.out);
  const flying = await sliding(w, "limit-buy", U1, MEME);
  const count = live();
  const no = await place(w, "one mid-slide is not", buyAt(0.52), { replaces: [flying.n] });
  check("the new one is refused, for its trade may be on its way", no.out.code === "FILL_IN_PROGRESS" && stand(flying.n) === "FILLING" && live() === count, no.out);
  await move(w, "(it fills)", flying.n, proof("sig:named", w), { claimId: flying.claimId });
  const done = await place(w, "one that has filled is not replaced either", buyAt(0.53), { replaces: [flying.n] });
  check("its owner would have bought twice", done.out.code === "ALREADY_FILLED" && live() === count - 1, done.out);
  const both2 = await place(w, "nor is one beside it, when both are named", buyAt(0.54), { replaces: [from.n, flying.n] });
  check("and nothing was taken down for it", both2.out.code === "ALREADY_FILLED" && stand(from.n) === "OPEN", both2.out);

  // A take profit or a stop takes the place of the one that stands without a
  // name. Named, one that has since sold all there was refuses the new one;
  // one that left something does not.
  for (const soldAll of [true, false]) {
    const asset: Asset = { ...MEME, address: soldAll ? "SoldAll1" : "LeftSome1" };
    const it = await sliding(w, "stop-loss", U1, asset);
    await move(w, `(a stop fills${soldAll ? ", and sold all" : ""})`, it.n, { ...proof(`sig:stop-${soldAll}`, w), ...(soldAll ? { soldAll: true as const } : {}) }, { claimId: it.claimId });
    const next = await place(w, `a new stop, named after one that ${soldAll ? "sold all there was" : "left something"}`, newOrder(U1, asset, "stop-loss", { levelUsd: 0.2 }), { replaces: [it.n] });
    check(soldAll ? "it would stand over nothing" : "it is placed", soldAll ? next.out.code === "ALREADY_FILLED" : next.out.ok === true && next.out.replaced === null, next.out);
    const unnamed = await place(w, "and one that names nothing is placed", newOrder(U1, asset, "stop-loss", { levelUsd: 0.1 }));
    check("it is", unnamed.out.ok === true, unnamed.out);
  }
  // The other one of its pair has sold: everything, and there is nothing left for
  // a new one; or not all of it. And a sale from before it was placed, by one that
  // shares its link, is no sale of what it is for.
  for (const soldAll of [true, false]) {
    const { tp, sl, claimId, asset } = await pair(w);
    await move(w, `(the stop fills${soldAll ? ", and sold all" : ""})`, sl, { ...proof(`sig:pair-${soldAll}`, w), ...(soldAll ? { soldAll: true as const } : {}) }, { claimId });
    const next = await place(w, `a take profit in the place of one whose stop ${soldAll ? "sold everything" : "left something"}`, newOrder(U1, asset, "take-profit", { levelUsd: 3 }), { replaces: [tp] });
    check(soldAll ? "refused, and it says which one sold it" : "placed", closed(tp) === "partner-filled" && (soldAll ? next.out.code === "ALREADY_FILLED" && next.out.by === "stop-loss" : next.out.ok === true), next.out);
    const other = await place(w, "a limit sell that names that take profit", newOrder(U1, asset, "limit-sell", { levelUsd: 3 }), { replaces: [tp] });
    check("placed: it is not of its kind, and is a sale of its own", other.out.ok === true && other.out.replaced === null, other.out);
  }
  {
    const { tp, sl, claimId, asset } = await pair(w);
    await move(w, "(the take profit slides too)", tp, aClaim("claim-of-both"), { userId: U1 });
    await move(w, "(and sells everything, its stop mid-slide)", tp, { ...proof("sig:pair-before", w), soldAll: true }, { claimId: "claim-of-both" });
    const later = await place(w, "(a take profit placed since, beside that stop)", newOrder(U1, asset, "take-profit", { levelUsd: 3 }));
    await move(w, "(the stop fills, and left something)", sl, proof("sig:pair-after", w), { claimId });
    const next = await place(w, "one in the place of that take profit", newOrder(U1, asset, "take-profit", { levelUsd: 4 }), { replaces: [later.n] });
    check("placed: what was sold before it was placed was not what it is for", closed(later.n) === "partner-filled" && next.out.ok === true, next.out);
  }
  await reckon(w, "the orders that were changed");
}

/** The asset's own take profit and stop are for the position: a sale that left
 *  nothing of it ends them, whichever of the account's orders made it. */
/** What a wallet's coin is for: a book to each wallet, and each page of it written by
 *  whoever has read the last one. */
async function booksKept(): Promise<void> {
  const w = world();
  const at = (userId = U1, asset: Asset = MEME, wallet = "w1"): CoinPlace => ({ userId, chain: asset.chain, network: asset.cluster ?? String(asset.evmChainId), wallet });
  const HERE = at();
  const read = async (label: string, where = HERE, now = w.now): Promise<CoinBook> => (await both(w, label, (s) => s.store.readBook(where, now))) as CoinBook;
  const write = (label: string, page: Page, where = HERE): Promise<unknown> => {
    const now = tick(w);
    return both(w, label, (s) => s.store.keepBook(where, changeOn(s, page), now));
  };
  const tell = async (label: string, ends: [number, bigint][], user = U1): Promise<void> => {
    const now = tick(w);
    await both(w, label, (s) => s.store.endSwaps(user, ends.map(([n, units]) => ({ key: s.swaps[n] ?? `no-swap-${n}`, units })), now));
  };
  const HUGE = 10n ** 40n + 1n;
  const into = (units: bigint, askKey = "ask-1"): Page["begins"] => ({ back: false, units, needs: units + 3n, askKey });
  const outOf = (units: bigint): Page["begins"] => ({ back: true, units, needs: null, askKey: null });

  check("a wallet that nobody has written of: its first page, with nothing on it", same(await read("a wallet nobody has written of"), { turn: 0, rest: 0n, swaps: [] }));
  check("... and none is listed", same(await both(w, "an account with no book", (s) => s.store.listBooks(U1, SCOPE, w.now)), []));
  check("a page that is not the next one is not written", (await write("a second page before the first", { turn: 1, rest: 5n })) === false && w.db.books.SpotOrderCoin.length === 0);
  check("the first page is", (await write("the first page", { turn: 0, rest: HUGE })) === null && same(await read("the first page, read"), { turn: 1, rest: HUGE, swaps: [] }));
  check("... once", (await write("the first page again", { turn: 0, rest: 1n })) === false && (await write("a page after the next", { turn: 2, rest: 1n })) === false && same(await read("as it was"), { turn: 1, rest: HUGE, swaps: [] }));
  const elsewhere = at(U1, MEME, "w7");
  check("a book can hold less than nothing, to the last unit", (await write("less than nothing", { turn: 0, rest: -HUGE }, elsewhere)) === null && (await read("(it does)", elsewhere)).rest === -HUGE);

  // A swap into the coin, from before it begins until it is told what came of it.
  const asked = (await write("a swap into the coin", { turn: 1, rest: HUGE, begins: into(HUGE + 2n) })) as CoinSwap;
  check("a swap has a key of its own, and begins now; what comes of it nobody knows yet", same(asked, { key: "swap 1", back: false, units: HUGE + 2n, needs: HUGE + 5n, askKey: "ask-1", begunAt: w.now, endedAt: null, moved: null }), asked);
  const open = await read("with a swap that is on its way");
  check("it is in the book", same(open, { turn: 2, rest: HUGE, swaps: [asked] }), open);
  await tell("somebody else's word on it", [[0, 7n]], U2);
  await tell("a word on one there is not", [[9, 7n]]);
  await tell("no word at all", []);
  check("nothing comes of any of these", same(await read("as it was before them"), open));
  check("nor is a swap of nothing begun", answerOf(await write("a swap of nothing", { turn: 2, rest: 0n, begins: into(0n) })).threw === true && same(await read("as it was before that"), open));
  await tell("what came in", [[0, HUGE + 4n]]);
  const over = await read("with a swap that is over");
  check("all that came in is in the rest, also where it is more than was missing", same(over, { turn: 3, rest: 2n * HUGE + 4n, swaps: [{ ...asked, endedAt: w.now, moved: HUGE + 4n }] }), over);
  await tell("another word on it", [[0, 1n]]);
  await tell("that none came", [[0, 0n]]);
  check("the first word stands, and no page is turned for another", same(await read("after another word"), over));

  // ... and one back.
  await write("one back: what is to go is off the rest", { turn: 3, rest: 60n, begins: outOf(40n) });
  await write("(and one more)", { turn: 4, rest: 35n, begins: outOf(25n) });
  await tell("one went in part, and of the other nothing", [[1, 30n], [2, 0n]]);
  const back = await read("both told");
  check("what did not go is in the rest again", back.rest === 35n + 10n + 25n && back.turn === 7 && back.swaps.length === 3 && back.swaps[1].moved === 30n && back.swaps[2].moved === 0n, back);
  await tell("it went after all", [[2, 99n]]);
  const late = await read("that one told once more");
  check("one that was said to have come to nothing may be told again; and no more went than was to go", late.rest === 45n && late.turn === 8 && late.swaps[2].moved === 25n, late);
  await write("(nothing is left there)", { turn: 8, rest: 0n, begins: into(5n, "ask-2") });
  await tell("that none came in, and at once that some did", [[3, 0n], [3, 5n]]);
  check("the same of one into the coin, in one telling", (await read("told twice at once")).rest === 5n);

  // Which swaps a book is read with.
  const began = await write("(a swap nobody tells the end of)", { turn: (await read("(the last page)")).turn, rest: 5n, begins: into(1n, "ask-3") }) as CoinSwap;
  const withIt = async (label: string, now: number): Promise<string[]> => (await read(label, HERE, now)).swaps.map((s) => s.key);
  const ended = (await read("(the ones that are over)")).swaps[3].endedAt as number;
  check("one that is over is read for ten minutes", (await withIt("just before", ended + 2 * SWAP_FOR_MS - 1)).includes("swap 4") && !(await withIt("ten minutes after", ended + 2 * SWAP_FOR_MS)).includes("swap 4"));
  check("one that nobody tells the end of, for as long as that is so", same(await withIt("two months on", began.begunAt + 60 * 86_400_000), ["swap 5"]));
  await tell("... and told of after that all the same", [[4, 1n]]);
  check("it is the book's then", (await read("with that one")).rest === 6n);

  // A book to each wallet, each network and each account.
  for (const [where, rest] of [[at(U1, MEME, "w2"), 21n], [at(U1, RH), 22n], [at(U1, MEME_MAIN), 23n], [at(U2), 24n], [at(U1, RH_MAIN), 25n]] as const) await write(`(a page of ${where.wallet} on ${where.network})`, { turn: 0, rest }, where);
  await write("(a swap in one of them)", { turn: 1, rest: 1n, begins: outOf(20n) }, at(U1, MEME, "w2"));
  type Listed = { place: CoinPlace; book: CoinBook }[];
  const list = async (label: string, user: string, scope: NetworkScope): Promise<[string, string, bigint, number][]> => ((await both(w, label, (s) => s.store.listBooks(user, scope, w.now))) as Listed).map(({ place: p, book }) => [p.network, p.wallet, book.rest, book.swaps.length]);
  const here = await list("all of an account's here", U1, SCOPE);
  check("an account's books on the networks that are here, each with its own swaps", same(here, [["46630", "w1", 22n, 0], ["devnet", "w1", 6n, 5], ["devnet", "w2", 1n, 1], ["devnet", "w7", -HUGE, 0]]), here);
  check("... on the others", same(await list("all of them there", U1, OTHER_SCOPE), [["4663", "w1", 25n, 0], ["mainnet-beta", "w1", 23n, 0]]));
  check("... where there is no Robinhood network, none of one", same((await list("without Robinhood", U1, NO_ROBINHOOD)).map(([net]) => net), ["devnet", "devnet", "devnet"]));
  check("... and no other account's", same(await list("another's", U2, SCOPE), [["devnet", "w1", 24n, 0]]));

  // The orders that are over and are to be put in it.
  const buys = (more: Partial<NewOrder> = {}, user = U1, asset: Asset = MEME) => newOrder(user, asset, "limit-buy", more);
  const unbooked = async (label: string, user = U1, scope = SCOPE, limit = 50): Promise<number[]> => ((await both(w, label, (s) => s.store.listUnbooked(user, scope, limit))) as { id: string }[]).map(ordinalOf);
  const first = (await place(w, "a buy that some was swapped for", buys({ swappedRaw: 100n }))).n;
  const plain = (await place(w, "one that none was swapped for", buys())).n;
  check("while they stand there is nothing to be put in", same(await unbooked("while they stand"), []));
  const second = (await place(w, "one in the place of the first", buys({ swappedRaw: 7n }), { replaces: [first] })).n;
  await move(w, "(the plain one is taken down)", plain, { type: "cancel", reason: "user" });
  const abroad = (await place(w, "(one on the other network)", buys({ swappedRaw: 9n }, U1, MEME_MAIN))).n;
  await move(w, "(... taken down)", abroad, { type: "cancel", reason: "user" });
  await move(w, "(and the second)", second, { type: "cancel", reason: "user" });
  check("those that some was swapped for, the ones that ended first first", same(await unbooked("what is over"), [first, second]));
  check("... as many as are asked for", same(await unbooked("one of them", U1, SCOPE, 1), [first]) && same(await unbooked("none of them", U1, SCOPE, 0), []));
  check("... of the account that asks, on the networks that are here", same(await unbooked("another account's", U2), []) && same(await unbooked("on the other networks", U1, OTHER_SCOPE), [abroad]));

  const page = async (): Promise<number> => (await read("(the page it is at)")).turn;
  const standing = (await place(w, "one that stands", buys({ swappedRaw: 3n }, U1, RH))).n;
  await write("a page that names one that stands, and one that is not there", { turn: await page(), rest: 50n, booked: [standing, 77] });
  check("the one that stands is not marked", rowOf(w, standing).bookedAt === null);
  await write("a page of somebody else's that names one", { turn: 1, rest: 1n, booked: [first] }, at(U2));
  check("nor is one that is not theirs", rowOf(w, first).bookedAt === null && same(await unbooked("as many as before"), [first, second]));
  await write("a page that has gone by, and names it", { turn: 0, rest: 1n, booked: [first] });
  check("nor on a page that is not written", rowOf(w, first).bookedAt === null);
  await write("the next page, that names both", { turn: await page(), rest: 51n, booked: [first, second] });
  const when = w.now;
  check("both are marked with it", [first, second].every((n) => (rowOf(w, n).bookedAt as Date | null)?.getTime() === when && (rowOf(w, n).updatedAt as Date).getTime() === when) && same(await unbooked("none any more"), []));
  await write("a page that names one of them again", { turn: await page(), rest: 51n, booked: [first] });
  check("each once, at the time it first was", (rowOf(w, first).bookedAt as Date).getTime() === when);

  // What the ones that wait have of their owner's dollars, where some of it was spent.
  const had = (n: number) => (rowOf(w, n).swappedRaw as Decimal | null)?.toFixed() ?? null;
  const [beside, lines] = [(await place(w, "another one that stands", buys({ payMostRaw: HUGE, swappedRaw: HUGE }))).n, w.db.events.length];
  const at60 = { rest: 60n, lowered: [[beside, 12n]] as [number, bigint][] };
  await write("a page that has gone by, on which one that waits has less", { turn: 0, ...at60 });
  await write("a page of somebody else's on which it has", { turn: 2, ...at60 }, at(U2));
  check("neither is what it has now", had(beside) === HUGE.toString(), [had(beside), had(standing), rowOf(w, beside).status]);
  await write("the next page, on which it has less", { turn: await page(), ...at60 });
  check("so much is what it has from then on, and nothing else of it is another", had(beside) === "12" && had(standing) === "3" && (rowOf(w, beside).updatedAt as Date).getTime() === w.now && rowOf(w, beside).status === "OPEN" && rowOf(w, beside).bookedAt === null, [had(beside), had(standing), rowOf(w, beside).status, rowOf(w, beside).bookedAt]);
  await write("... and none of it any more, and of another less", { turn: await page(), rest: 61n, lowered: [[beside, 0n], [standing, 1n]] });
  check("none is no figure at all", had(beside) === null && had(standing) === "1");
  check("... and it is no line in the history of either", w.db.events.length === lines);

  // A sale: only one that Sigma made itself. A buy that Sigma made is seen to for what
  // was swapped for it, and for nothing else.
  const BESIDE: Asset = { ...MEME, address: "MemeMint2222", label: "BESIDE" };
  const fills = async (label: string, kind: OrderKind, away: boolean, asset: Asset = BESIDE): Promise<number> => {
    const { n } = await place(w, `${label}: placed`, newOrder(U1, asset, kind, kind === "limit-buy" ? {} : { sizePct: 100 }));
    await move(w, `${label}: ready`, n, TRIGGER);
    await move(w, `${label}: taken up`, n, aClaim(`${away ? "auto:" : "claim-"}${label}`));
    await move(w, `${label}: filled`, n, { ...proof(`sig:${label}`, w), ...(away ? { away: true as const } : {}) });
    return n;
  };
  const own = await fills("a sale of its owner's", "limit-sell", false);
  const sold = await fills("a sale of Sigma's", "take-profit", true);
  const got = await fills("a buy of Sigma's", "limit-buy", true, RH);
  const is = await unbooked("what is over with those");
  check("what a sale of Sigma's brought in is to be put in, and no other's", same(is, [sold]), [own, sold, got, is]);

  // An order, and the page of its wallet's book that it was worked out on.
  const old = (await place(w, "a buy to be changed", buys({ swappedRaw: 100n }))).n;
  const was = await read("(its wallet's book)");
  const refused = await place(w, "changed, on a page that has gone by", buys({ levelUsd: 0.4 }), { replaces: [old], coin: { place: HERE, change: { turn: was.turn - 1, rest: 1n, booked: [old] } } });
  check("it is not placed, and the old one stands", refused.out.code === "BALANCE_UNAVAILABLE" && rowOf(w, old).status === "OPEN" && rowOf(w, old).bookedAt === null && same(await read("(the same page)"), was), refused.out);
  const asksOnly = await place(w, "one that only asks, on that page", buys(), { askOnly: true, coin: { place: HERE, change: { turn: was.turn - 1, rest: 1n } } });
  const shortOne = await place(w, "one that is short of its money, on that page", buys(), { short: true, coin: { place: HERE, change: { turn: was.turn - 1, rest: 1n } } });
  check("one that would not be placed anyway is told that", asksOnly.out.code === "BUSY" && shortOne.out.code === "BUSY", [asksOnly.out, shortOne.out]);
  const spent = (await place(w, "(one that stands beside it)", buys({ swappedRaw: 40n }))).n;
  await place(w, "one on a page that has gone by, where that one has less", buys(), { coin: { place: HERE, change: { turn: was.turn - 1, rest: 1n, lowered: [[spent, 4n]] } } });
  check("nor has another less by it", had(spent) === "40");
  const change = { place: HERE, change: { turn: was.turn, rest: 77n, booked: [old], lowered: [[spent, 4n]] as [number, bigint][] } };
  const changed = await place(w, "changed, on the page as it is", buys({ levelUsd: 0.4, swappedRaw: 60n }), { replaces: [old], key: `${U1}:changed`, coin: change });
  const next = await read("(the page after)");
  check(
    "it is placed, the page is turned with it, and what the old one left is on it",
    changed.out.ok === true && ordinalOf(changed.out.replaced) === old && next.turn === was.turn + 1 && next.rest === 77n && (rowOf(w, old).bookedAt as Date | null)?.getTime() === w.now && changed.out.order?.bookedAt === null,
    [changed.out, next]
  );
  check("... with what another has left", had(spent) === "4");
  const replay = await place(w, "the same request again", buys({ levelUsd: 0.4 }), { replaces: [old], key: `${U1}:changed`, coin: change });
  check("a replay turns none", replay.out.replayed === true && same(await read("(as it was)"), next), replay.out);
  const firstOf = await place(w, "the first there ever was of a wallet", buys({ wallet: "w9" }), { coin: { place: at(U1, MEME, "w9"), change: { turn: 0, rest: 0n } } });
  check("the first page may be an order's", firstOf.out.ok === true && (await read("(that wallet's)", at(U1, MEME, "w9"))).turn === 1);
  const sell = await place(w, "one that has no page to turn", newOrder(U1, MEME, "limit-sell"));
  check("one that says nothing of any book is placed whatever is in them", sell.out.ok === true && same(await read("(as it was, still)"), next));
  await reckon(w, "the books");
}

/** Two at once, in the same book. */
async function booksRaced(): Promise<void> {
  const w = world();
  const HERE: CoinPlace = { userId: U1, chain: "solana", network: "devnet", wallet: "w1" };
  const turn = async (): Promise<number> => ((await both(w, "(the page it is at)", (s) => s.store.readBook(HERE, w.now))) as CoinBook).turn;
  const rest = (): string => (w.db.books.SpotOrderCoin[0]?.restRaw as Decimal | undefined)?.toFixed() ?? "none";
  const write = (label: string, page: Omit<BookChange, "booked">): Promise<unknown> => {
    const now = tick(w);
    return both(w, label, (s) => s.store.keepBook(HERE, { ...page, booked: [] }, now));
  };
  const swap: BookChange["begins"] = { back: true, units: 4n, needs: null, askKey: null };

  let now = tick(w);
  let cut = meanwhile(w, "keepBook", "lock", null, (store) => store.keepBook(HERE, { turn: 0, rest: 5n, booked: [] }, now));
  let out = await write("two write the first page at once", { turn: 0, rest: 6n, begins: swap });
  check("the second is told so, and begins no swap", out === false && asLeft(w, cut) && rest() === "5" && w.db.books.SpotOrderSwap.length === 0, out);
  const page = await turn();
  now = tick(w);
  cut = meanwhile(w, "keepBook", "lock", null, (store) => store.keepBook(HERE, { turn: page, rest: 7n, begins: swap, booked: [] }, now));
  out = await write("two would send the same coin back at once", { turn: page, rest: 7n, begins: swap });
  check("one does", out === false && asLeft(w, cut) && w.db.books.SpotOrderSwap.length === 1, out);

  // Its end, told by two tabs; and told as somebody writes a page.
  const its = (s: Side, units: bigint) => [{ key: s.swaps[0], units }];
  now = tick(w);
  cut = meanwhile(w, "endSwaps", "lock", null, (store, s) => store.endSwaps(U1, its(s, 4n), now));
  const then = tick(w);
  await both(w, "two tell the end of one swap at once", (s) => s.store.endSwaps(U1, its(s, 1n), then));
  check("the first word is the one that is written", asLeft(w, cut) && rest() === "7" && (w.db.books.SpotOrderSwap[0].movedRaw as Decimal).toFixed() === "4");
  const before = await turn();
  await write("(a swap)", { turn: before, rest: 3n, begins: swap });
  now = tick(w);
  cut = meanwhile(w, "keepBook", "lock", null, (store, s) => store.endSwaps(U1, [{ key: s.swaps[1], units: 0n }], now));
  out = await write("a page worked out from before a swap's end was told", { turn: before + 1, rest: 0n });
  check("it is not written over what that swap gave back", out === false && asLeft(w, cut) && rest() === "7", out);

  // An order, worked out on a page that is turned as it is being placed.
  const old = (await place(w, "(a buy to be changed)", newOrder(U1, MEME, "limit-buy"))).n;
  const read = await turn();
  now = tick(w);
  cut = meanwhile(w, "place", "lock", null, (store) => store.keepBook(HERE, { turn: read, rest: 1n, booked: [] }, now));
  const got = await place(w, "an order whose wallet's book is written in as it is placed", newOrder(U1, MEME, "limit-buy"), { replaces: [old], coin: { place: HERE, change: { turn: read, rest: 0n } } });
  check("it is not placed: it was worked out on what is not so any more", got.out.code === "BALANCE_UNAVAILABLE" && rowOf(w, old).status === "OPEN", got.out);
  wroteNothing(w, "and nothing of it is kept, not even the old one's end", got.out, cut);
  await reckon(w, "two at once in one book");
}

async function soldOut(): Promise<void> {
  const w = world();
  /** An order for a price sells: everything or not, `ago` before it is written
   *  (or in the very moment in which that order was placed). */
  const sale = async (label: string, asset: Asset, soldAll: boolean, ago: number | { with: number } = 0, user = U1): Promise<Answer> => {
    const { n, claimId } = await sliding(w, "limit-sell", user, asset);
    const at = typeof ago === "number" ? w.now - ago : (rowOf(w, ago.with).createdAt as Date).getTime();
    return move(w, label, n, { ...proof(`sig:out-${n}`, w), at, ...(soldAll ? { soldAll: true as const } : {}) }, { claimId });
  };
  const asset: Asset = { ...MEME, address: "SoldOut1" };
  const tp = (await place(w, "(a take profit)", newOrder(U1, asset, "take-profit"))).n;
  const sl = (await place(w, "(and a stop)", newOrder(U1, asset, "stop-loss"))).n;
  const beside = (await place(w, "(a limit sell beside them)", newOrder(U1, asset, "limit-sell"))).n;
  const theirs = (await place(w, "(another account's take profit there)", newOrder(U2, asset, "take-profit"))).n;
  const elsewhere = (await place(w, "(a take profit on another asset)", newOrder(U1, { ...MEME, address: "SoldOut2" }, "take-profit"))).n;
  const some = await sale("a limit sell that left something ends nothing", asset, false);
  check("both of the pair stand", some.cancelledPartners?.length === 0 && stand(w, tp, sl) === "OPEN,OPEN", some);
  const before = await sale("nor does one that left nothing, made before they were placed", asset, true, 60 * 60_000);
  check("they are for what was held since", before.cancelledPartners?.length === 0 && stand(w, tp, sl) === "OPEN,OPEN", before);
  const then = await sale("nor one made in the very moment that the first of them was placed", asset, true, { with: tp });
  check("nor for that", then.cancelledPartners?.length === 0 && stand(w, tp, sl) === "OPEN,OPEN", then);
  const all = await sale("one that left nothing, made since, ends them both", asset, true);
  check(
    "each as its partner's fill would have, with a line of history; and nothing else there or anywhere",
    all.cancelledPartners?.length === 2 && stand(w, tp, sl, beside, theirs, elsewhere) === "CANCELLED,CANCELLED,OPEN,OPEN,OPEN" && [tp, sl].every((n) => rowOf(w, n).closeReason === "partner-filled" && linesOf(w, n, "cancelled").length === 1),
    all
  );
  const next = await place(w, "a new stop that names the one it ended", newOrder(U1, asset, "stop-loss", { levelUsd: 0.2 }), { replaces: [sl] });
  check("is refused, and told which order sold it", next.out.code === "ALREADY_FILLED" && next.out.by === "limit-sell", next.out);
  const afresh = await place(w, "one that names nothing is placed", newOrder(U1, asset, "stop-loss", { levelUsd: 0.2 }));
  check("so it is", afresh.out.ok === true, afresh.out);
  await move(w, "(its owner takes that one down)", afresh.n, { type: "cancel", reason: "user" }, { userId: U1 });
  await sale("(and sells everything once more)", asset, true);
  const moved = await place(w, "one that names it: everything was sold since it was placed", newOrder(U1, asset, "stop-loss", { levelUsd: 0.3 }), { replaces: [afresh.n] });
  check("refused too, whatever ended it", closed(afresh.n) === "user" && moved.out.code === "ALREADY_FILLED" && moved.out.by === "limit-sell", moved.out);

  // By the exit of one buy, where the rest was gone by then.
  const { sl: stop } = await bought(w, {}, U1, asset);
  const own = (await place(w, "(a take profit of the asset's own)", newOrder(U1, asset, "take-profit"))).n;
  await move(w, "(the buy's stop is ready)", stop, TRIGGER);
  await move(w, "(and slides)", stop, aClaim("claim-carried"));
  await move(w, "the stop of one buy leaves nothing", stop, { ...proof("sig:carried", w), at: w.now, soldAll: true }, { claimId: "claim-carried" });
  check("and the asset's own take profit is over with it", stand(w, own) === "CANCELLED" && closed(own) === "partner-filled");

  // One that is mid-slide as that sale is written is left to finish, and ends
  // with its slide, if that sale was made after it was placed.
  for (const [what, soldAll, ago, ends] of [
    ["everything is sold as it slides", true, 0, true],
    ["something is left", false, 0, false],
    ["everything was sold before it was placed", true, 60 * 60_000, false],
    ["everything was sold in the moment it was placed", true, "then", false],
  ] as const) {
    const flying = await sliding(w, "take-profit", U1, asset);
    const out = await sale(`(a limit sell: ${what})`, asset, soldAll, ago === "then" ? { with: flying.n } : ago);
    check(`a take profit mid-slide is left alone: ${what}`, out.cancelledPartners?.length === 0 && stand(w, flying.n) === "FILLING", out);
    const over = await move(w, `its slide is let go: ${what}`, flying.n, letGo(w.now, null, true), { claimId: flying.claimId });
    check(ends ? "it ends, and no bell rings" : "it is ready again", over.ok === true && over.order?.status === (ends ? "cancelled" : "triggered") && over.notificationId === !ends, over);
    if (!ends) await move(w, "(taken down)", flying.n, { type: "cancel", reason: "user" }, { userId: U1 });
  }

  // A sale is dated from before its proof was looked for. A stop placed in
  // those seconds ends with it, at a time from before it was placed.
  const last = await sliding(w, "take-profit", U1, asset);
  const from = tick(w);
  const quick = (await place(w, "(a stop, placed as its take profit's trade is being proved)", newOrder(U1, asset, "stop-loss", { levelUsd: 0.2 }))).n;
  const sold: MoveInput = { ...proof("sig:quick", w), at: from - 5_000, soldAll: true };
  await both(w, "(and that is written, by a request from before it)", (s) => s.store.move(id(s, last.n), sold, from, { claimId: last.claimId }));
  const after = await place(w, "a stop that names that one", newOrder(U1, asset, "stop-loss", { levelUsd: 0.1 }), { replaces: [quick] });
  check("is refused: it ended as everything was sold", closed(quick) === "partner-filled" && after.out.code === "ALREADY_FILLED" && after.out.by === "take-profit", after.out);

  // A page that shows neither of the pair names what else it shows for sale: an
  // exit that a buy carried, or a limit sell. That one keeps its place.
  const spot: Asset = { ...MEME, address: "SoldOut3" };
  const stop3 = () => newOrder(U1, spot, "stop-loss", { levelUsd: 0.2 });
  const { tp: gain } = await bought(w, {}, U1, spot);
  const price = (await place(w, "(a limit sell of everything)", newOrder(U1, spot, "limit-sell"))).n;
  const third = await place(w, "a stop that names an exit that a buy carried, and a limit sell, both standing", stop3(), { replaces: [gain, price] });
  check("is placed beside them, in nobody's place and linked to neither", third.out.ok === true && third.out.replaced === null && third.out.order?.linkId === null && stand(w, gain, price, third.n) === "OPEN,OPEN,OPEN", third.out);
  await move(w, "(its owner takes it down)", third.n, { type: "cancel", reason: "user" }, { userId: U1 });
  await sale("(a limit sell leaves something)", spot, false);
  const part = await place(w, "a stop that names both, as something is left", stop3(), { replaces: [gain, price] });
  check("is placed", part.out.ok === true, part.out);
  await move(w, "(taken down as well)", part.n, { type: "cancel", reason: "user" }, { userId: U1 });
  await sale("(another one leaves nothing)", spot, true);
  const late = await place(w, "a stop that names the exit that ended by it", stop3(), { replaces: [gain] });
  check("is refused, and told which order sold it", closed(gain) === "partner-filled" && late.out.code === "ALREADY_FILLED" && late.out.by === "limit-sell", late.out);
  await move(w, "(the limit sell that stood through it is taken down)", price, { type: "cancel", reason: "user" }, { userId: U1 });
  const alone = await place(w, "a limit sell answers for itself alone: a stop that names it", stop3(), { replaces: [price] });
  check("is placed", alone.out.ok === true, alone.out);
  await move(w, "(taken down once more)", alone.n, { type: "cancel", reason: "user" }, { userId: U1 });
  for (const soldAll of [true, false]) {
    const it = await sliding(w, "limit-sell", U1, spot);
    await move(w, `(a limit sell that ${soldAll ? "leaves nothing" : "leaves something"})`, it.n, { ...proof(`sig:named-out-${it.n}`, w), at: w.now, ...(soldAll ? { soldAll: true as const } : {}) }, { claimId: it.claimId });
    const by = await place(w, `a stop that names it: it ${soldAll ? "sold everything" : "left something"}`, stop3(), { replaces: [it.n] });
    check(soldAll ? "is refused" : "is placed", soldAll ? by.out.code === "ALREADY_FILLED" && by.out.by === "limit-sell" : by.out.ok === true, by.out);
  }

  // One that was mid-slide when it was looked at has not had its last look,
  // though its slide has been let go since.
  for (const kind of ["stop-loss", "limit-sell"] as const) {
    const it = await sliding(w, kind, U1, asset);
    await move(w, `(a ${kind}, let go since)`, it.n, letGo(w.now, "unconfirmed-attempt"), { claimId: it.claimId });
    const no = await place(w, `a new ${kind} in its place, looked at while that one slid`, newOrder(U1, asset, kind, { levelUsd: 0.15 }), { replaces: [it.n], sliding: [it.n] });
    check("is refused, and that one stands", no.out.code === "FILL_IN_PROGRESS" && stand(w, it.n) === "TRIGGERED", no.out);
    const yes = await place(w, "looked at once it was let go, it is replaced", newOrder(U1, asset, kind, { levelUsd: 0.15 }), { replaces: [it.n] });
    check("so it is, now", yes.out.ok === true && ordinalOf(yes.out.replaced) === it.n, yes.out);
  }
  await reckon(w, "positions that were sold out");

  function closed(n: number): unknown {
    return rowOf(w, n).closeReason ?? null;
  }
}

/** ... but not while a buy of theirs OUTLIVES that sale: one that is held in
 *  another of their wallets, was made since, or is being made. That is what the
 *  two are for then. */
async function outlived(): Promise<void> {
  const w = world();
  const on = (name: string): Asset => ({ ...MEME, address: `Outlived${name}` });
  const ownTwo = async (asset: Asset): Promise<[number, number]> => [
    (await place(w, "(the asset's own take profit)", newOrder(U1, asset, "take-profit"))).n,
    (await place(w, "(and its own stop)", newOrder(U1, asset, "stop-loss"))).n,
  ];
  type More = { at?: number; wallet?: string | null };
  /** A limit buy that has filled, into this wallet, at this time. */
  const buy = async (asset: Asset, more: More = {}): Promise<{ n: number; tp: number; sl: number }> => {
    const { n, claimId } = await carrying(w, {}, U1, asset);
    const out = await move(w, "(a buy fills)", n, { ...proof(`sig:W${n}`, w), ...more }, { claimId });
    const of = (kind: OrderKind): number => ordinalOf(out.startedExits?.find((o) => o.kind === kind));
    return { n, tp: of("take-profit"), sl: of("stop-loss") };
  };
  /** A limit sell that leaves nothing in this wallet, made at this time. */
  const sale = async (label: string, asset: Asset, more: More = {}): Promise<Answer> => {
    const { n, claimId } = await sliding(w, "limit-sell", U1, asset);
    return move(w, label, n, { ...proof(`sig:W${n}`, w), ...more, soldAll: true }, { claimId });
  };

  // Two wallets.
  {
    const asset = on("1");
    const one = await buy(asset, { wallet: "w1" });
    const two = await buy(asset, { wallet: "w2" });
    const own = await ownTwo(asset);
    const first = await sale("everything in one wallet is sold, and a buy is held in another", asset, { wallet: "w1" });
    check("the buy of that wallet is over with its own two", rowOf(w, one.n).putAwayAt !== null && stand(w, one.tp, one.sl) === "CANCELLED,CANCELLED" && first.cancelledPartners?.length === 2, first);
    check("the other buy is held, and the asset's own two stand for it", rowOf(w, two.n).putAwayAt === null && stand(w, two.tp, two.sl, ...own) === "OPEN,OPEN,OPEN,OPEN", first);
    // A new one that names what stood then is no order over nothing either.
    const next = await place(w, "a new stop that names the exit that ended by it", newOrder(U1, asset, "stop-loss", { levelUsd: 0.2 }), { replaces: [one.sl] });
    check("takes the place of the asset's own", next.out.ok === true && ordinalOf(next.out.replaced) === own[1], next.out);
    await move(w, "(its owner takes it down)", next.n, { type: "cancel", reason: "user" }, { userId: U1 });
    const again = await place(w, "another one, that names that one", newOrder(U1, asset, "stop-loss", { levelUsd: 0.2 }), { replaces: [next.n] });
    check("is placed as well", again.out.ok === true, again.out);
    const second = await sale("then everything in the other", asset, { wallet: "w2" });
    check("now there is nothing left, and all of them are over", rowOf(w, two.n).putAwayAt !== null && stand(w, two.tp, two.sl, own[0], again.n) === "CANCELLED,CANCELLED,CANCELLED,CANCELLED", second);
    const late = await place(w, "a new stop that names the exit that the first of the two ended", newOrder(U1, asset, "stop-loss", { levelUsd: 0.2 }), { replaces: [one.sl] });
    check("is refused now", late.out.code === "ALREADY_FILLED" && late.out.by === "limit-sell", late.out);
  }
  // A sale whose wallet its proof does not name says of every wallet that it is
  // empty; and so does one where the buy's is not known.
  for (const [what, bought, sold] of [["the sale's", "w2", null], ["the buy's", null, "w1"]] as const) {
    const asset = on(`2-${sold}`);
    const held = await buy(asset, { wallet: bought });
    const own = await ownTwo(asset);
    await sale(`everything is sold, and ${what} wallet is not known`, asset, { wallet: sold });
    check(`they are over: ${what} wallet is not known`, rowOf(w, held.n).putAwayAt !== null && stand(w, ...own) === "CANCELLED,CANCELLED");
  }

  // Made since: that sale is proved only after a buy that came after it.
  for (const [what, apart, stays] of [["made a second after it", 1_000, true], ["of the same second", 0, true], ["made a second before it", -1_000, false]] as const) {
    const asset = on(`3${apart}`);
    const own = await ownTwo(asset);
    const at = w.now + 500;
    const held = await buy(asset, { at: at + apart, wallet: "w1" });
    await sale(`everything is sold, and a buy ${what} has been proved`, asset, { at, wallet: "w1" });
    check(`the asset's own two ${stays ? "stand" : "are over"}: there is a buy ${what}`, (rowOf(w, held.n).putAwayAt === null) === stays && stand(w, ...own) === (stays ? "OPEN,OPEN" : "CANCELLED,CANCELLED"), [rowOf(w, held.n), rowOf(w, own[0])]);
    const next = await place(w, "a new take profit that names the asset's own", newOrder(U1, asset, "take-profit", { levelUsd: 3 }), { replaces: [own[0]] });
    check(stays ? "is placed" : "is refused", stays ? next.out.ok === true : next.out.code === "ALREADY_FILLED", next.out);
  }

  // Being made: its trade may be made after that sale, whenever its slide began
  // and whatever wallet it is from.
  const buying = async (asset: Asset, from: string | null = null): Promise<{ n: number; claimId: string; began: number }> => {
    const n = await ready(w, "limit-buy", U1, asset);
    const claimId = `claim-of-${n}`;
    await move(w, "(a buy slides)", n, { type: "claim", claimId, attention: null, ...(from === null ? {} : { wallet: from }) }, { userId: U1 });
    return { n, claimId, began: msOf(rowOf(w, n).fillStartedAt as Date | null) ?? 0 };
  };
  for (const [what, from, apart] of [
    ["began after it", null, -1_000],
    ["began as it was made", null, 0],
    ["began before it", null, 1_000],
    ["began before it, from the same wallet", "w1", 1_000],
    ["began before it, from another wallet", "w2", 1_000],
  ] as const) {
    const asset = on(`4${apart}${from}`);
    const own = await ownTwo(asset);
    const it = await buying(asset, from);
    const out = await sale(`everything is sold, and a buy is mid-slide that ${what}`, asset, { at: it.began + apart, wallet: "w1" });
    check(`the asset's own two stand: the slide ${what}`, stand(w, it.n, ...own) === "FILLING,OPEN,OPEN" && out.cancelledPartners?.length === 0, out);
  }
  // Then it is known what became of it, and that sale is asked about again.
  const known = (out: Answer, own: readonly number[]): boolean => same((out.cancelledPartners ?? []).map(ordinalOf), own) && own.every((n) => rowOf(w, n).closeReason === "partner-filled" && linesOf(w, n, "cancelled").length === 1);
  for (const [what, end, over] of [
    ["sent nothing", () => letGo(w.now, null, false), true],
    ["is let go, and may have traded", () => letGo(w.now, "unconfirmed-attempt", true), false],
    ["was made before that sale, in the same wallet", (at: number) => ({ at: at - 1, wallet: "w1" }), true],
    ["was made before it, in a wallet that nobody knows", (at: number) => ({ at: at - 1, wallet: null }), true],
    ["was made before it, in another wallet", (at: number) => ({ at: at - 1, wallet: "w2" }), false],
    ["was made as it was", (at: number) => ({ at, wallet: "w1" }), false],
    ["was made after it", (at: number) => ({ at: at + 1, wallet: "w1" }), false],
  ] as [string, (at: number) => MoveInput | More, boolean][]) {
    const asset = on(`Known${what.replace(/[^a-z]/g, "")}`);
    const own = await ownTwo(asset);
    const it = await buying(asset);
    const at = it.began + 1_000;
    await sale("(everything is sold as a buy is being made)", asset, { at, wallet: "w1" });
    check("(the asset's own two stand)", stand(w, ...own) === "OPEN,OPEN");
    const e = end(at);
    const out = await move(w, `everything was sold as a buy was being made, and it ${what}`, it.n, "type" in e ? e : { ...proof(`sig:W${it.n}`, w), ...e }, { claimId: it.claimId });
    check(over ? "the asset's own two are over with that sale" : "the asset's own two stand", over ? known(out, own) : out.ok === true && stand(w, ...own) === "OPEN,OPEN" && out.cancelledPartners?.length === 0, out);
    if (!what.startsWith("is let go")) continue;
    // One that nobody knew the end of is found later on, made before that sale.
    await move(w, "(it is taken back, for a trade that has turned up)", it.n, { type: "recover", claimId: "found", ref: null }, { userId: U1 });
    const found = await move(w, "it was made before that sale, as it turns out", it.n, { ...proof("sig:found", w), at: at - 1, wallet: "w1" }, { claimId: "found" });
    check("now the asset's own two are over", known(found, own) && rowOf(w, it.n).putAwayAt !== null, found);
  }
  {
    // ... after its owner has taken it down, for all that.
    const asset = on("Ended");
    const own = await ownTwo(asset);
    const it = await buying(asset);
    const at = it.began + 1_000;
    await sale("(everything is sold as a buy is being made)", asset, { at, wallet: "w1" });
    await move(w, "(the buy is let go)", it.n, letGo(w.now, "unconfirmed-attempt", true), { claimId: it.claimId });
    await move(w, "(and its owner takes it down)", it.n, { type: "cancel", reason: "user" }, { userId: U1 });
    check("(the asset's own two stand)", stand(w, it.n, ...own) === "CANCELLED,OPEN,OPEN");
    const out = await move(w, "it was made before that sale, as its owner's phone says at last", it.n, { ...proof("sig:at-last", w), at: at - 1, wallet: "w1", late: true } as MoveInput, { userId: U1 });
    check("the asset's own two are over", known(out, own), out);
  }
  // By the sales that were written since its slide began, give or take the
  // minute that a request may run: what let them stand before was another's.
  for (const [ago, over] of [[60_000, true], [60_001, false]] as const) {
    const asset = on(`Since${ago}`);
    const own = await ownTwo(asset);
    const { n: seller, claimId } = await sliding(w, "limit-sell", U1, asset);
    const it = await buying(asset);
    const made: MoveInput = { ...proof(`sig:since-${ago}`, w), at: it.began - 1, soldAll: true };
    await both(w, `everything is sold as a buy is being made, by a request that began ${ago} ms before its slide`, (s) => s.store.move(id(s, seller), made, it.began - ago, { claimId }));
    const out = await move(w, "it comes to nothing", it.n, letGo(w.now, null, false), { claimId: it.claimId });
    check(over ? "the asset's own two are over with that sale" : "the asset's own two stand", over ? known(out, own) : out.ok === true && stand(w, ...own) === "OPEN,OPEN", out);
  }
  {
    // One of the two that is mid-slide just then is left to that; and by the
    // time that is let go, the sale is from before it (exits.ts `overMeanwhile`).
    const asset = on("Both");
    const [tp, sl] = await ownTwo(asset);
    const it = await buying(asset);
    await sale("(everything is sold as a buy is being made)", asset, { at: it.began + 1_000, wallet: "w1" });
    await move(w, "(the take profit is ready)", tp, TRIGGER);
    w.now += 120_000;
    await move(w, "(and slides)", tp, aClaim("claim-both"), { userId: U1 });
    const out = await move(w, "the buy comes to nothing as the take profit slides", it.n, letGo(w.now, null, false), { claimId: it.claimId });
    check("the stop is over, and the take profit is left to its slide", known(out, [sl]) && stand(w, tp, sl) === "FILLING,CANCELLED", out);
    const after = await move(w, "that comes to nothing too", tp, letGo(w.now, null, false), { claimId: "claim-both" });
    check("it is ready again", after.order?.status === "triggered", after);
  }
  {
    // Two wallets, each sold out by an order of its own, and the first of the
    // two sales is known last. The asset's own two were placed between them.
    const asset = on("Late");
    await buy(asset, { wallet: "w1" });
    const there = await buy(asset, { wallet: "w2" });
    const { n: silent, claimId } = await sliding(w, "limit-sell", U1, asset);
    const at = w.now;
    w.now += 5_000;
    const own = await ownTwo(asset);
    await sale("everything in the first wallet is sold", asset, { wallet: "w1" });
    check("the asset's own two stand for what the second holds, as far as is known", rowOf(w, there.n).putAwayAt === null && stand(w, ...own) === "OPEN,OPEN");
    const out = await move(w, "and all that was in the second had been sold before they were placed", silent, { ...proof("sig:silent", w), at, wallet: "w2", soldAll: true }, { claimId });
    const ended = (out.cancelledPartners ?? []).map(ordinalOf).sort((a, b) => a - b);
    check("nothing is held any more: they are over, by the sale that was made after they were", rowOf(w, there.n).putAwayAt !== null && same(ended, [there.tp, there.sl, ...own].sort((a, b) => a - b)) && stand(w, ...own) === "CANCELLED,CANCELLED", out);
  }

  // The buy whose own exit made that sale is no buy that outlives it, though the
  // two were of one second.
  {
    const asset = on("5");
    const own = await ownTwo(asset);
    const at = w.now + 500;
    const held = await buy(asset, { at, wallet: "w1" });
    await move(w, "(its stop is ready)", held.sl, TRIGGER);
    await move(w, "(and slides)", held.sl, aClaim("claim-5"));
    await move(w, "a buy's own stop leaves nothing, in the second of the buy", held.sl, { ...proof("sig:own-exit", w), at, wallet: "w1", soldAll: true }, { claimId: "claim-5" });
    check("the asset's own two are over", stand(w, ...own) === "CANCELLED,CANCELLED");
  }
  // A buy that is not held, or is none of theirs there, is none either.
  for (const what of ["a buy that waits", "a buy put away", "another account's", "one on another asset", "a stock's"] as const) {
    const asset = on(`6${what.replace(/[^a-z]/g, "")}`);
    const own = await ownTwo(asset);
    if (what === "a buy that waits") await ready(w, "limit-buy", U1, asset);
    else if (what === "a buy put away") await putAway(w, "(put away)", (await buy(asset, { at: w.now + 60_000 })).n);
    else await bought(w, {}, what === "another account's" ? U2 : U1, what === "one on another asset" ? on("7") : what === "a stock's" ? { ...NVDA, address: asset.address } : asset);
    await sale(`everything is sold, and there is ${what}`, asset);
    check(`the asset's own two are over: there is only ${what}`, stand(w, ...own) === "CANCELLED,CANCELLED");
  }

  // One that is mid-slide as that sale is written is asked about when its slide
  // is let go; and by then only of the sales that were written meanwhile.
  for (const [what, holds, ends] of [["a buy is held in another wallet", true, false], ["nothing is held", false, true]] as const) {
    const asset = on(`8${ends}`);
    if (holds) await buy(asset, { wallet: "w2" });
    const flying = await sliding(w, "take-profit", U1, asset);
    await sale(`everything in one wallet is sold as a take profit slides, and ${what}`, asset, { wallet: "w1" });
    check(`it is left to its slide: ${what}`, stand(w, flying.n) === "FILLING");
    const out = await move(w, `its slide is let go: ${what}`, flying.n, letGo(w.now, null, true), { claimId: flying.claimId });
    check(ends ? "it is over, with no bell" : "it is ready again", out.order?.status === (ends ? "cancelled" : "triggered") && out.notificationId === !ends, out);
  }
  {
    // A buy outlived that sale as it was written, and is put away since. What
    // left the asset's own standing then does not end it now.
    const asset = on("9");
    const held = await buy(asset, { wallet: "w2" });
    const [tp] = await ownTwo(asset);
    await sale("everything in one wallet is sold, and a buy is held in another", asset, { wallet: "w1" });
    await putAway(w, "its owner puts that buy away", held.n);
    await move(w, "(the asset's own take profit is ready)", tp, TRIGGER);
    w.now += 60_000;
    await move(w, "(and slides, a minute later)", tp, aClaim("claim-9"), { userId: U1 });
    const out = await move(w, "its slide is let go", tp, letGo(w.now, null, true), { claimId: "claim-9" });
    check("it is ready again: that sale was from before its slide", out.order?.status === "triggered", out);
  }
  for (const [ago, ends] of [[60_000, true], [60_001, false]] as const) {
    // A fill is dated from when the request that writes it began, and a request
    // runs for a minute at most: the slide may have begun in between.
    const asset = on(`10${ends}`);
    const { n: seller, claimId } = await sliding(w, "limit-sell", U1, asset);
    const flying = await sliding(w, "take-profit", U1, asset);
    const began = msOf(rowOf(w, flying.n).fillStartedAt as Date | null) ?? 0;
    const created = msOf(rowOf(w, flying.n).createdAt as Date | null) ?? 0;
    const made: MoveInput = { ...proof(`sig:margin-${ends}`, w), at: created + 1, soldAll: true };
    await both(w, `a sale is written during a slide, by a request that began ${ago} ms before it`, (s) => s.store.move(id(s, seller), made, began - ago, { claimId }));
    const out = await move(w, "its slide is let go", flying.n, letGo(w.now, null, true), { claimId: flying.claimId });
    check(ends ? "it is over with it" : "it is ready again: no request runs for that long", out.order?.status === (ends ? "cancelled" : "triggered"), out);
  }
  await reckon(w, "sales that a buy outlived");
}

/** A request that was held up on its way does not undo what its owner has asked
 *  for since. */
async function askedLater(): Promise<void> {
  const w = world();
  const on = (name: string): Asset => ({ ...MEME, address: `Asked${name}` });
  const asks = (label: string, asset: Asset, kind: OrderKind, askedAt: number, opts: PlaceOptions = {}, user = U1) => place(w, label, newOrder(user, asset, kind, { askedAt, levelUsd: kind === "stop-loss" || kind === "limit-buy" ? 0.25 : 3 }), opts);
  const live = (asset: Asset, kind: OrderKind): number => w.twin.all().filter((o) => onAsset(o, asset) && o.kind === kind && isLive(o.status)).length;

  // A take profit or a stop: the one that was asked for last is the one there.
  for (const kind of ["take-profit", "stop-loss"] as const) {
    const asset = on(kind);
    w.now += 600_000;
    const T = w.now;
    const there = await asks(`(a ${kind})`, asset, kind, T);
    for (const [apart, stands] of [[1, true], [2_000, true], [60_000, true], [0, false]] as const) {
      const old = await asks(`a ${kind} that was asked for ${apart} ms before the one that is there`, asset, kind, T - apart);
      check(stands ? "is not placed, and that one stands" : "takes its place: the two are of one moment", stands ? old.out.code === "CHANGED_SINCE" && stand(w, there.n) === "OPEN" && live(asset, kind) === 1 : old.out.ok === true && old.out.replaced !== null, old.out);
      if (!stands) await asks("(and is replaced in its turn)", asset, kind, T);
    }
    // Whatever has become of that one by then.
    for (const [what, end] of [
      ["was taken down", { type: "cancel", reason: "user" }],
      ["ended with its position", { type: "cancel", reason: "partner-filled" }],
      ["ran out", { type: "expire" }],
    ] as [string, MoveInput][]) {
      const spot = on(`${kind}-${end.type}-${what.length}`);
      const now = w.now;
      const it = await asks(`(another ${kind})`, spot, kind, now);
      await move(w, `(it ${what})`, it.n, end);
      const old = await asks(`one asked for before one that ${what}`, spot, kind, now - 30_000);
      check(`is not placed: the later one ${what}`, old.out.code === "CHANGED_SINCE" && live(spot, kind) === 0, old.out);
      // ... and one that is asked for after it is, however that one ended.
      const next = await asks("one asked for since is", spot, kind, w.now);
      check("so it is", next.out.ok === true, next.out);
    }
    // Of something else it says nothing.
    const other = kind === "take-profit" ? "stop-loss" : "take-profit";
    for (const [what, of, user, asked] of [
      ["of the other kind", other, U1, asset],
      ["on another asset", kind, U1, on(`${kind}-elsewhere`)],
      ["on the other network", kind, U1, { ...asset, cluster: "mainnet-beta" }],
      ["of another account", kind, U2, asset],
    ] as [string, OrderKind, string, Asset][]) {
      const old = await asks(`an older one ${what}`, asked, of, T - 60_000, {}, user);
      check(`is placed: ${what}`, old.out.ok === true, old.out);
    }
    const carriedOn = on(`${kind}-carried`);
    await bought(w, {}, U1, carriedOn);
    const besides = await asks("an older one beside what a buy carried", carriedOn, kind, T - 60_000);
    check("is placed: that one is the buy's", besides.out.ok === true, besides.out);
  }

  // Taken down: what counts is when its owner ASKED for that, and not when the
  // server came to it.
  {
    w.now += 600_000;
    const T = w.now;
    const down = (n: number, askedAt?: number) => move(w, "(taken down, and that took a while to arrive)", n, { type: "cancel", reason: "user", ...(askedAt === undefined ? {} : { askedAt }) }, { userId: U1 });
    for (const [askedAt, stays] of [[T + 10_000, true], [T + 19_999, true], [T + 20_000, false], [T + 25_000, false]] as const) {
      const asset = on(`down-${askedAt - T}`);
      const it = await asks("(a stop)", asset, "stop-loss", T);
      w.now = T + 30_000;
      const gone = await down(it.n, T + 20_000);
      check("(and it says when that was asked for)", gone.order?.askedAt === T + 20_000 && (gone.order.closedAt ?? 0) > T + 30_000, gone);
      const next = await asks(`a stop that was asked for ${askedAt - T} ms after the first, which was taken down 20 seconds after it`, asset, "stop-loss", askedAt);
      check(stays ? "is not placed: its owner has thought again since" : "is placed: it is the later word, though the cancel arrived after it was asked for", stays ? next.out.code === "CHANGED_SINCE" : next.out.ok === true, next.out);
    }
    const asset = on("down-now");
    const it = await asks("(a stop)", asset, "stop-loss", T);
    const gone = await down(it.n);
    check("a cancel that does not say when is of now", gone.order?.askedAt === w.now, gone);
    const later = await asks("(another)", asset, "stop-loss", w.now + 5_000);
    const early = await down(later.n, w.now - 60_000);
    check("and none is of before the order itself was asked for", early.order?.askedAt === later.out.order?.askedAt && early.ok === true, early);
    // Any other end says nothing of when.
    const third = await asks("(a third)", on("down-other"), "stop-loss", T);
    const ended = await move(w, "one that ends with its position", third.n, { type: "cancel", reason: "partner-filled", askedAt: w.now });
    check("keeps the time that it was asked for", ended.order?.askedAt === T, ended);
  }

  // A limit order that is to take the place of one that it names.
  {
    w.now += 600_000;
    const T = w.now;
    for (const kind of ["limit-buy", "limit-sell"] as const) {
      const first = await asks(`(a ${kind})`, on(kind), kind, T);
      const second = await asks("(changed for another)", on(kind), kind, T + 5_000, { replaces: [first.n] });
      check("(so it was)", ordinalOf(second.out.replaced) === first.n, second.out);
      for (const askedAt of [T + 1_000, T + 60_000]) {
        const old = await asks(`one that names the first, asked for ${askedAt - T} ms after it`, on(kind), kind, askedAt, { replaces: [first.n] });
        check("is not placed: that one has been changed already, and two would stand", old.out.code === "CHANGED_SINCE" && live(on(kind), kind) === 1 && stand(w, second.n) === "OPEN", old.out);
      }
      const beside = await asks("one that names none is placed, however long ago it was asked for", on(kind), kind, T - 60_000);
      check("it is another order, for another price", beside.out.ok === true && live(on(kind), kind) === 2, beside.out);
      const theirs = await asks("nor is one that names another account's told anything of it", on(kind), kind, T, { replaces: [first.n] }, U2);
      check("it is placed, in nobody's place", theirs.out.ok === true && theirs.out.replaced === null, theirs.out);
    }
    for (const [what, end, apart, refused] of [
      ["taken down since", { type: "cancel", reason: "user", askedAt: T + 20_000 }, 10_000, true],
      ["taken down before", { type: "cancel", reason: "user", askedAt: T + 20_000 }, 25_000, false],
      ["taken down a moment since", { type: "cancel", reason: "user", askedAt: T + 20_000 }, 19_999, true],
      ["taken down in the same moment", { type: "cancel", reason: "user", askedAt: T + 20_000 }, 20_000, false],
      ["run out", { type: "expire" }, 0, false],
    ] as [string, MoveInput, number, boolean][]) {
      const asset = on(`named ${what}`);
      const it = await asks("(a limit buy)", asset, "limit-buy", T);
      w.now = Math.max(w.now, T + 30_000);
      await move(w, "(it ends)", it.n, end);
      const next = await asks(`a limit buy that names one that was ${what}`, asset, "limit-buy", T + apart, { replaces: [it.n] });
      check(refused ? "is not placed: its owner has given it up" : "is placed", refused ? next.out.code === "CHANGED_SINCE" && live(asset, "limit-buy") === 0 : next.out.ok === true && next.out.replaced === null, next.out);
    }
  }

  // Asked, and nothing to be placed: what is known is said, and else to try
  // again.
  {
    w.now += 600_000;
    const T = w.now;
    const asset = on("only");
    const ask = { askOnly: true } as const;
    const first = await asks("a stop that is only asked about, with nothing there", asset, "stop-loss", T, ask);
    check("is not placed", first.out.code === "BUSY" && live(asset, "stop-loss") === 0, first.out);
    const there = await asks("(a stop)", asset, "stop-loss", T + 60_000, { key: `${U1}:only-asked` });
    const known = await asks("one that was asked for before that one", asset, "stop-loss", T, ask);
    check("is told so", known.out.code === "CHANGED_SINCE", known.out);
    const same = await asks("the same request again is the same order, whatever is asked", asset, "stop-loss", T, { ...ask, key: `${U1}:only-asked` });
    check("that one", same.out.ok === true && same.out.replayed === true && ordinalOf(same.out.order) === there.n, same.out);
    await move(w, "(it is ready)", there.n, TRIGGER);
    await move(w, "(and slides)", there.n, aClaim("claim-only"));
    const mid = await asks("one that would take the place of one mid-slide", asset, "stop-loss", T + 70_000, ask);
    check("is told to try again, and not that it is being filled", mid.out.code === "BUSY", mid.out);
    await move(w, "(it sells everything)", there.n, { ...proof("sig:only", w), soldAll: true }, { claimId: "claim-only" });
    const sold = await asks("one that names it", asset, "stop-loss", T, { ...ask, replaces: [there.n] });
    check("is told that first: it sold everything", sold.out.code === "ALREADY_FILLED" && sold.out.by === "stop-loss", sold.out);
    const full = await asks("and one over the caps is told to try again", asset, "stop-loss", T + 70_000, { ...ask, caps: { perUser: 0, limitsPerAsset: 0 } });
    check("nothing is counted for it", full.out.code === "BUSY", full.out);
  }
  await reckon(w, "requests that were held up");
}

// ── B1c. one limit order to a chart ──

async function oneToAChart(): Promise<void> {
  const w = world();
  const ONE = { perUser: 1_000, limitsPerAsset: 1 };
  const status = (n: number): string => String(rowOf(w, n).status);
  const first = await place(w, "the first limit order on a chart", newOrder(U1, MEME, "limit-buy"), { caps: ONE });
  const beside = await place(w, "a limit sell beside it", newOrder(U1, MEME, "limit-sell"), { caps: ONE });
  check("is one too many, and no buy is held there", beside.out.code === "TOO_MANY_ON_ASSET" && !("held" in beside.out), beside.out);
  for (const kind of ["take-profit", "stop-loss"] as const) {
    const own = await place(w, `a ${kind} there`, newOrder(U1, MEME, kind), { caps: ONE });
    check("is not counted", own.out.ok === true, own.out);
  }
  const theirs = await place(w, "another account's on the same asset", newOrder(U2, MEME, "limit-buy"), { caps: ONE });
  const main = await place(w, "the same address on the other cluster", newOrder(U1, MEME_MAIN, "limit-sell"), { caps: ONE });
  check("have their own", theirs.out.ok === true && main.out.ok === true, [theirs.out, main.out]);

  const sell = await place(w, "the buy is changed into a sell", newOrder(U1, MEME, "limit-sell"), { caps: ONE, replaces: [first.n] });
  check("at the cap: it adds nothing", ordinalOf(sell.out.replaced) === first.n && status(first.n) === "CANCELLED", sell.out);
  const buy = await place(w, "and that into a buy with a take profit and a stop of its own", newOrder(U1, MEME, "limit-buy", { tpPct: 50, slPct: -20 }), { caps: ONE, replaces: [sell.n] });
  check("so it is", ordinalOf(buy.out.replaced) === sell.n && status(sell.n) === "CANCELLED", buy.out);

  // It fills, and is held: it keeps its place.
  await move(w, "(it is ready)", buy.n, TRIGGER);
  const ready = await place(w, "while it is ready", newOrder(U1, MEME, "limit-buy"), { caps: ONE });
  await move(w, "(it slides)", buy.n, aClaim("claim-one"), { userId: U1 });
  const mid = await place(w, "and mid-slide", newOrder(U1, MEME, "limit-buy"), { caps: ONE });
  check("there is no room, and nothing is held", [ready, mid].every(({ out }) => out.code === "TOO_MANY_ON_ASSET" && !("held" in out)), [ready.out, mid.out]);
  const filled = await move(w, "(it fills, and starts its two)", buy.n, { ...proof("sig:one", w), tokens: 200, usd: 100 } as MoveInput, { claimId: "claim-one" });
  check("(and says what it cost)", filled.order?.filledUsd === 100 && filled.order?.filledTokens === 200 && filled.startedExits?.length === 2 && filled.startedExits.every((o) => o.wallet === "w1"), filled);
  const next = await place(w, "filled, and what it bought is not sold", newOrder(U1, MEME, "limit-sell"), { caps: ONE });
  check("there is no room, and the buy that is held is handed back", next.out.code === "TOO_MANY_ON_ASSET" && next.out.held?.length === 1 && ordinalOf(next.out.held[0]) === buy.n, next.out);
  const late = await place(w, "it cannot be changed any more", newOrder(U1, MEME, "limit-sell"), { caps: ONE, replaces: [buy.n] });
  check("it has traded", late.out.code === "ALREADY_FILLED", late.out);
  const two = await place(w, "with room for two, one beside it is taken", newOrder(U1, MEME, "limit-sell"), { caps: { ...ONE, limitsPerAsset: 2 } });
  const three = await place(w, "and a third is not", newOrder(U1, MEME, "limit-buy"), { caps: { ...ONE, limitsPerAsset: 2 } });
  check("for the held one counts", two.out.ok === true && three.out.code === "TOO_MANY_ON_ASSET" && three.out.held?.length === 1, [two.out, three.out]);
  const change = await place(w, "the one that waits can be changed all the same, over the cap as it is", newOrder(U1, MEME, "limit-buy"), { caps: ONE, replaces: [two.n] });
  check("it adds nothing", ordinalOf(change.out.replaced) === two.n, change.out);
  const both2 = await place(w, "one live and one held, where one is the cap", newOrder(U1, MEME, "limit-buy"), { caps: ONE });
  check("it is the live one that is in the way, and no held one is named", both2.out.code === "TOO_MANY_ON_ASSET" && !("held" in both2.out), both2.out);
  await move(w, "(that one is taken down)", change.n, { type: "cancel", reason: "user" }, { userId: U1 });

  // What is said first: the account's cap, the asset's, and last the money.
  const over = await place(w, "over both caps, and short of its money", newOrder(U1, MEME, "limit-buy"), { caps: { perUser: 1, limitsPerAsset: 1 }, short: true });
  check("the account's cap is named", over.out.code === "TOO_MANY_ORDERS", over.out);
  const packed = await place(w, "over the asset's, and short of its money", newOrder(U1, MEME, "limit-buy"), { caps: ONE, short: true });
  check("the asset's is named, with the buy that is held", packed.out.code === "TOO_MANY_ON_ASSET" && packed.out.held?.length === 1, packed.out);
  const poor = await place(w, "short of its money, and else in order", newOrder(U1, RH, "limit-buy"), { caps: ONE, short: true, key: `${U1}:poor` });
  check("nothing is kept", poor.out.code === "BUSY" && w.db.orders.every((o) => o.idempotencyKey !== `${U1}:poor`), poor.out);
  const rich = await place(w, "the same request again, with the money there", newOrder(U1, RH, "limit-buy"), { caps: ONE, key: `${U1}:poor` });
  check("is placed: its key was never used", rich.out.ok === true && rich.out.replayed === false, rich.out);
  const dear = await place(w, "a change that is short of its money", newOrder(U1, RH, "limit-buy", { sizeUsd: 900 }), { caps: ONE, short: true, replaces: [rich.n] });
  check("leaves the old one as it stood", dear.out.code === "BUSY" && status(rich.n) === "OPEN", dear.out);
  const poorStop = await place(w, "a new stop that is short", newOrder(U1, MEME, "stop-loss", { levelUsd: 0.3 }), { caps: ONE, short: true });
  const stops = liveFor(w, U1, SCOPE, MEME).filter((o) => o.kind === "stop-loss" && o.parentId === null);
  check("leaves the stop that stands", poorStop.out.code === "BUSY" && stops.length === 1 && stops[0].levelUsd !== 0.3, poorStop.out);
  await place(w, "a request sent again is answered, whatever there is to spend by now", newOrder(U1, RH, "limit-buy"), { caps: ONE, short: true, key: `${U1}:poor` });

  // Put away, it gives its place up; and a stock's never has one once filled.
  await putAway(w, "(the buy is put away)", buy.n);
  const free = await place(w, "there is room again", newOrder(U1, MEME, "limit-sell"), { caps: ONE });
  check("for one", free.out.ok === true, free.out);
  const stock = await place(w, "(a stock's limit buy)", newOrder(U1, NVDA, "limit-buy"), { caps: ONE });
  const more = await place(w, "a second while it waits", newOrder(U1, NVDA, "limit-buy"), { caps: ONE });
  await move(w, "(the stock's is ready)", stock.n, TRIGGER);
  await move(w, "(it slides)", stock.n, aClaim("claim-stock"), { userId: U1 });
  await move(w, "(it fills)", stock.n, { ...proof("order:stock", w), usd: 100 } as MoveInput, { claimId: "claim-stock" });
  const again = await place(w, "and one once it has filled", newOrder(U1, NVDA, "limit-buy"), { caps: ONE });
  check("one while it waits, and none once it has filled: Sigma cannot sell it", more.out.code === "TOO_MANY_ON_ASSET" && again.out.ok === true, [more.out, again.out]);
  await reckon(w, "one limit order to a chart");
}

async function atTheEdges(): Promise<void> {
  const slid = async (): Promise<World> => {
    const w = world();
    const { n } = await place(w, "(an order)", newOrder(U1, RH, "limit-buy"));
    await move(w, "(ready)", n, TRIGGER);
    await move(w, "(sliding)", n, aClaim("claim"));
    return w;
  };
  let w = await slid();
  const nameless = await move(w, "a fill by a trade with no name is refused by both, out loud", 0, { ...proof("", w), type: "fill" } as MoveInput, { claimId: "claim" });
  check("and leaves the order mid-fill", nameless.threw === true && rowOf(w, 0).status === "FILLING" && rowOf(w, 0).fillRef === null, nameless);
  w = await slid();
  const far = await move(w, "a fill whose proof says a time past any calendar is kept at the time the proof was found, by both", 0, { ...proof("sig:far", w), at: 1e15 } as MoveInput, { claimId: "claim" });
  check("filled then", far.ok === true && far.order?.filledAt === w.now, far);
  w = await slid();
  let now = tick(w);
  await both(w, "a reading that says such a time is a look with no price, to both", async (s) => {
    await s.store.stampChecked([id(s, 0)], now, { priceUsd: 1, observedAt: 1e15 });
    return s.store.get(id(s, 0));
  });
  now = tick(w);
  await both(w, "and after it a reading with a real time is taken, by both", async (s) => {
    await s.store.stampChecked([id(s, 0)], now, { priceUsd: 1, observedAt: now });
    return s.store.get(id(s, 0));
  });
}

// ── B2. another request, between two statements ──

type Act = (store: OrderStore, side: Side) => Promise<unknown>;

/** Another request, committed in the middle of one call. */
interface Cut {
  /** What the database held the moment it had committed. */
  left: () => string;
}

/** The calls another request is cut into. */
type Raced = "move" | "place" | "putAway" | "putInShares" | "setPending" | "clearPending" | "stampChecked" | "stampSearched" | "keepReport" | "handTo" | "keepBook" | "endSwaps";

/**
 * The same thing done by another request on both sides: before the
 * reference's call does its work (it has no middle), and before the database
 * store's own `op` statement, after `skip` others of that kind.
 */
function meanwhile(w: World, method: Raced, op: string, n: number | null, act: Act, skip = 0): Cut {
  let left = "";
  w.twin.beforeNext(method, async () => register(w.reference, await act(w.twin, w.reference)), n === null ? {} : { orderId: id(w.reference, n) });
  w.db.between(
    op,
    async () => {
      register(w.database, await act(w.other, w.database));
      left = w.db.dump();
    },
    skip
  );
  return { left: () => left };
}

/** The database is as the other request left it: no order, no line, no bell
 *  and no count was touched after it. */
const asLeft = (w: World, cut: Cut): boolean => cut.left() !== "" && w.db.dump() === cut.left();
/** And the call said no. */
function wroteNothing(w: World, label: string, out: Answer, cut: Cut): void {
  check(label, saidNo(out) && asLeft(w, cut), out);
}

/** An order that is ready, and one that is mid-slide, to race over. */
async function ready(w: World, kind: OrderKind, user = U1, asset: Asset = MEME): Promise<number> {
  const { n } = await place(w, `(a ${kind} to race over)`, newOrder(user, asset, kind));
  await move(w, "(it is ready)", n, TRIGGER);
  return n;
}
async function sliding(w: World, kind: OrderKind, user = U1, asset: Asset = MEME): Promise<{ n: number; claimId: string }> {
  const n = await ready(w, kind, user, asset);
  const claimId = `claim-of-${n}`;
  await move(w, "(it slides)", n, aClaim(claimId), { userId: user });
  return { n, claimId };
}
/** A take profit and a stop loss of one account, linked, the stop mid-slide. */
async function pair(w: World, user = U1): Promise<{ tp: number; sl: number; claimId: string; asset: Asset }> {
  const asset: Asset = { ...MEME, address: `PairMint${(w.keys += 1)}` };
  const tp = await ready(w, "take-profit", user, asset);
  const { n: sl, claimId } = await sliding(w, "stop-loss", user, asset);
  return { tp, sl, claimId, asset };
}

/** A limit buy that carries a take profit and a stop, brought to its slide. */
async function carrying(w: World, more: Partial<NewOrder> = {}, user = U1, asset: Asset = MEME): Promise<{ n: number; claimId: string }> {
  const { n } = await place(w, "(a buy that carries exits)", newOrder(user, asset, "limit-buy", { tpPct: 50, slPct: -20, ...more }));
  await move(w, "(it is ready)", n, TRIGGER);
  const claimId = `claim-of-${n}`;
  await move(w, "(it slides)", n, aClaim(claimId), { userId: user });
  return { n, claimId };
}
/** ... and filled: the buy, and what it started. */
async function bought(w: World, more: Partial<NewOrder> = {}, user = U1, asset: Asset = MEME, tokens: number | null = 200): Promise<{ n: number; tp: number; sl: number; out: Answer }> {
  const { n, claimId } = await carrying(w, more, user, asset);
  const out = await move(w, "(it fills)", n, { ...proof(`sig:B${n}`, w), tokens } as MoveInput, { claimId });
  const of = (kind: OrderKind): number => ordinalOf(out.startedExits?.find((o) => o.kind === kind));
  return { n, tp: of("take-profit"), sl: of("stop-loss"), out };
}
const putAway = async (w: World, label: string, n: number, user = U1): Promise<Answer> => {
  const now = tick(w);
  return answerOf(await both(w, label, (s) => s.store.putAway(id(s, n), user, now)));
};
/** Where these orders stand, by the table. */
const stand = (w: World, ...ns: number[]): string => ns.map((n) => String(rowOf(w, n).status)).join();

// ── B1b. a limit buy that carries a take profit and a stop ──

async function carried(): Promise<void> {
  const w = world();
  const { n, tp, sl, out } = await bought(w);
  const [up, down] = out.startedExits ?? [];
  check(
    "a buy's fill starts what it carried: at its level and its two gains, of the tokens its proof gave, linked, with no end date",
    out.startedExits?.length === 2 &&
      up.kind === "take-profit" && up.levelUsd === 0.75 && down.kind === "stop-loss" && down.levelUsd === 0.4 &&
      [up, down].every((o) => o.sizeTokens === 200 && o.sizeUsd === null && o.sizePct === null && o.parentId === `#${n + 1}` && o.expiresAt === null && o.status === "open" && o.linkId === up.linkId && o.linkId !== null),
    out.startedExits
  );
  check("each is kept under a key of the buy's own id, with its first line of history", rowOf(w, tp).idempotencyKey === `exit:${id(w.database, n)}:take-profit` && linesOf(w, tp, "placed").length === 1 && linesOf(w, sl, "placed").length === 1);
  const again = await move(w, "the same fill again finds an order that has filled", n, proof("sig:B-again", w), { claimId: `claim-of-${n}` });
  check("and starts nothing", again.ok === false && w.db.orders.length === 3, again);

  // Beside the asset's own pair.
  const ownTp = await place(w, "the asset's own take profit is placed beside the buy's", newOrder(U1, MEME, "take-profit"));
  const ownSl = await place(w, "and its own stop", newOrder(U1, MEME, "stop-loss"));
  check("neither took anybody's place, and they are linked to each other", ownTp.out.replaced === null && ownSl.out.replaced === null && ownSl.out.order?.linkId !== null && ownSl.out.order?.linkId !== down.linkId, ownSl.out);
  const newer = await place(w, "a newer one takes the place of the asset's own, never of the buy's", newOrder(U1, MEME, "stop-loss", { levelUsd: 0.3 }));
  check("so it did", ordinalOf(newer.out.replaced) === ownSl.n && stand(w, sl, tp) === "OPEN,OPEN", newer.out);
  await move(w, "(the buy's stop is ready)", sl, { type: "trigger", priceUsd: 0.39, notify: true });
  await move(w, "(and mid-slide)", sl, aClaim("claim-own"));
  const beside = await place(w, "with the buy's stop mid-slide, the asset's own can still be replaced", newOrder(U1, MEME, "stop-loss", { levelUsd: 0.2 }));
  check("for that slide is not of it", beside.out.ok === true && ordinalOf(beside.out.replaced) === newer.n, beside.out);
  await move(w, "(let go)", sl, letGo(w.now));

  // One of them sells the buy.
  const sold = await move(w, "(slid on again)", sl, aClaim("claim-own-2"));
  check("(it slides)", sold.ok === true);
  const done = await move(w, "the buy's stop fills", sl, proof("sig:stop", w), { claimId: "claim-own-2" });
  check("its take profit is cancelled with it, the buy is put away, and the asset's own pair stands", stand(w, tp, sl, n, ownTp.n, beside.n) === "CANCELLED,FILLED,FILLED,OPEN,OPEN" && rowOf(w, n).putAwayAt !== null && done.cancelledPartners?.length === 1, done);
  check("the buy's history ends with it", linesOf(w, n).map((e) => e.type).pop() === "put-away", linesOf(w, n).map((e) => e.type));

  // What carries less, or could not be kept.
  const only = await bought(w, { tpPct: null }, U1, RH);
  check("a stop alone begins alone, and is linked to nothing", only.tp === -1 && only.out.startedExits?.length === 1 && only.out.startedExits[0].linkId === null, only.out);
  const none = await bought(w, { tpPct: null, slPct: null }, U1, RH);
  check("a buy that carries none starts none", none.out.startedExits?.length === 0);
  const unsaid = await bought(w, {}, U1, RH, null);
  check("where the proof gives no tokens, they are the dollars at the price of the fill", unsaid.out.startedExits?.every((o) => o.sizeTokens === 200) === true, unsaid.out);
  const thirds = await bought(w, { sizeUsd: 1 }, U2, RH, 1 / 3);
  check("tokens that never end are kept as the column keeps them", thirds.out.startedExits?.length === 2);
  for (const [what, tokens] of [["over a million tokens", 1_234_567.891234], ["most of a launch's supply", 987_654_321.123456], ["all of it", 1_000_000_000]] as const) {
    const many = await bought(w, { sizeUsd: 15_000 }, U2, RH, tokens);
    const said = [rowOf(w, many.n).filledTokens, rowOf(w, many.tp).sizeTokens, rowOf(w, many.sl).sizeTokens].map(String);
    check(`${what}: the buy and both its exits keep the count to the last place`, said.every((t) => t === String(tokens)), said);
  }
  const high = await bought(w, { levelUsd: 99_999_999_999, placedPriceUsd: 99_999_999_999 }, U2, RH);
  check("an exit whose level could not be kept is left out, and the fill stands with the other", high.out.ok === true && high.tp === -1 && high.sl !== -1, high.out);
  const share = await place(w, "(a stock's buy)", newOrder(U1, NVDA, "limit-buy", { tpPct: 50 }));
  await move(w, "(ready)", share.n, TRIGGER);
  await move(w, "(sliding)", share.n, aClaim("claim-stock"));
  const filledStock = await move(w, "a stock's buy starts nothing, whatever it says", share.n, proof("intent:stock", w), { claimId: "claim-stock" });
  check("nothing did", filledStock.ok === true && filledStock.startedExits?.length === 0, filledStock);
  const notHeld = await putAway(w, "and is not one to put away", share.n);
  check("it is over already", notHeld.ok === false && ordinalOf(notHeld.current) === share.n && rowOf(w, share.n).putAwayAt === null, notHeld);

  // Put away.
  await putAway(w, "somebody else's buy is nobody's", only.n, U2);
  await putAway(w, "nor is one that nobody placed there to put away", 9_999);
  const waits = await place(w, "(a buy that waits)", newOrder(U1, RH, "limit-buy", { slPct: -5 }));
  await putAway(w, "a buy that waits is not held", waits.n);
  await putAway(w, "nor is an exit", only.sl);
  const lines = w.db.events.length;
  const gone = await putAway(w, "a held buy is put away, and its stop with it", only.n);
  check("the stop is cancelled as its partner's fill would have", gone.ok === true && stand(w, only.sl) === "CANCELLED" && rowOf(w, only.sl).closeReason === "partner-filled" && w.db.events.length === lines + 2, gone);
  const was = w.db.dump();
  await putAway(w, "put away again is the same answer", only.n);
  check("and writes nothing", w.db.dump() === was);

  // One that is mid-slide when its buy is over.
  await move(w, "(an exit is ready)", unsaid.tp, { type: "trigger", priceUsd: 0.8, notify: true });
  await move(w, "(and mid-slide)", unsaid.tp, aClaim("claim-mid"));
  await putAway(w, "its buy is put away while it slides", unsaid.n);
  check("it is left mid-slide, with that moment as its end", stand(w, unsaid.tp, unsaid.sl) === "FILLING,CANCELLED" && msOf(rowOf(w, unsaid.tp).expiresAt as Date | null) === w.now, rowOf(w, unsaid.tp));
  const theirs = await both(w, "an order that is its owner's to fill has no trade of Sigma's named on it", (s) => s.store.keepReport(id(s, unsaid.tp), "claim-mid", null, w.now - 1, true));
  check("whatever time it has left", theirs === false);
  await both(w, "(it is one that fills by itself)", (s) => s.store.handTo(U1, [id(s, unsaid.tp)], "notify", "signer", w.now));
  const asItStands = print(rowOf(w, unsaid.tp));
  const unsentNow = await both(w, "a trade of Sigma's own is not named on it any more, and so is never sent", (s) => s.store.keepReport(id(s, unsaid.tp), "claim-mid", "sig:own-late", w.now, true));
  check("and leaves nothing on it", unsentNow === false && print(rowOf(w, unsaid.tp)) === asItStands, unsentNow);
  const before = await both(w, "(as it was a moment before its end)", (s) => s.store.keepReport(id(s, unsaid.tp), "claim-mid", null, w.now - 1, true));
  check("a moment before, it was", before === true);
  const saidNow = await both(w, "what its owner's browser says of a trade that is out is kept all the same", (s) => s.store.keepReport(id(s, unsaid.tp), "claim-mid", null, w.now));
  check("whatever the date", saidNow === true);
  const over = await move(w, "let go, it is over by that date, in the same write and with no bell, though one was asked for", unsaid.tp, letGo(w.now, null, true), { claimId: "claim-mid" });
  check("for the reason that its buy was", over.ok === true && over.order?.status === "expired" && over.order.closeReason === "partner-filled" && over.notificationId === false, over);
  check("and its history says both", linesOf(w, unsaid.tp).map((e) => e.type).slice(-2).join() === "released,expired", linesOf(w, unsaid.tp).map((e) => e.type));
  const dated = await place(w, "(an order with an end date)", newOrder(U1, RH, "limit-sell", { expiresAt: w.now + 1 }));
  const past = await move(w, "one whose own date has come tells its owner", dated.n, { type: "expire" });
  check("with a bell", past.notificationId === true && past.order?.closeReason === "expired", past);

  // The whole position is sold by an order that is nobody's exit. (The asset's
  // own take profit and stop were for it too.)
  const early = await bought(w);
  const alike = await bought(w, { slPct: null });
  const elsewhere = await bought(w, {}, U1, RH);
  const other = await bought(w, {}, U2);
  const seller = (await place(w, "(a sale of everything)", newOrder(U1, MEME, "limit-sell", { sizePct: 100 }))).n;
  await move(w, "(ready)", seller, TRIGGER);
  await move(w, "(sliding)", seller, aClaim("claim-all"));
  // Its trade was made after the first of the two and before the second.
  const between = (msOf(rowOf(w, alike.n).filledAt as Date | null) ?? 0) - 1;
  const all = await move(w, "it fills: the buy made before it is over, the one made after it is not", seller, { ...proof("sig:all", w), at: between, soldAll: true } as MoveInput, { claimId: "claim-all" });
  check(
    "with both exits of the one, and none of the other's, another asset's or another account's",
    all.cancelledPartners?.length === 2 && rowOf(w, early.n).putAwayAt !== null && stand(w, early.tp, early.sl, alike.tp, elsewhere.tp, elsewhere.sl, other.tp, other.sl) === "CANCELLED,CANCELLED,OPEN,OPEN,OPEN,OPEN,OPEN",
    all
  );
  check("the asset's own two stand: there is what the other one bought", stand(w, ownTp.n, beside.n) === "OPEN,OPEN", [rowOf(w, ownTp.n), rowOf(w, beside.n)]);
  const rest = (await place(w, "(a second sale of everything)", newOrder(U1, MEME, "limit-sell", { sizePct: 100 }))).n;
  await move(w, "(ready)", rest, TRIGGER);
  await move(w, "(sliding)", rest, aClaim("claim-rest"));
  const last = await move(w, "it fills, made after both", rest, { ...proof("sig:rest", w), soldAll: true } as MoveInput, { claimId: "claim-rest" });
  check(
    "the other one is over too, and the asset's own two with it",
    last.cancelledPartners?.length === 3 && rowOf(w, alike.n).putAwayAt !== null && stand(w, alike.tp, ownTp.n, beside.n, elsewhere.tp, other.tp) === "CANCELLED,CANCELLED,CANCELLED,OPEN,OPEN" && rowOf(w, beside.n).closeReason === "partner-filled",
    last
  );

  // Its trade is proved only after that sale was: what it brought in is gone.
  const behind = await carrying(w, {}, U1, RH);
  const away = await carrying(w, {}, U1, RH);
  const newer2 = await carrying(w, {}, U1, RH);
  const clears = (await place(w, "(another sale of everything)", newOrder(U1, RH, "limit-sell", { sizePct: 100 }))).n;
  await move(w, "(ready)", clears, TRIGGER);
  await move(w, "(sliding)", clears, aClaim("claim-clears"));
  const cleared = { ...proof("sig:clears", w), wallet: "w1", soldAll: true as const };
  await move(w, "it fills first", clears, cleared, { claimId: "claim-clears" });
  const orders = w.db.orders.length;
  const lateFill = await move(w, "a buy made before that sale is proved after it", behind.n, { ...proof("sig:behind", w), at: cleared.at - 1, tokens: 5, wallet: "w1" }, { claimId: behind.claimId });
  check(
    "it is filled, starts nothing, and is put away in the same write",
    lateFill.ok === true && lateFill.startedExits?.length === 0 && lateFill.cancelledPartners?.length === 0 && lateFill.order?.putAwayAt === w.now && w.db.orders.length === orders && same(linesOf(w, behind.n).map((e) => e.type).slice(-2), ["filled", "put-away"]),
    lateFill
  );
  const awayFill = await move(w, "one made before that sale, into another wallet", away.n, { ...proof("sig:away", w), at: cleared.at - 1, tokens: 5, wallet: "w2" }, { claimId: away.claimId });
  const newerFill = await move(w, "and one made after it", newer2.n, { ...proof("sig:newer", w), at: cleared.at, tokens: 5, wallet: "w1" }, { claimId: newer2.claimId });
  check("both have what they bought: each starts its two, and is held", [awayFill, newerFill].every((f) => f.ok === true && f.startedExits?.length === 2 && f.order?.putAwayAt === null), [awayFill, newerFill]);

  // Held, as a list asks for it.
  for (const [label, filter] of [
    ["every held buy", { scope: SCOPE, held: true, limit: 200 }],
    ["on one asset", { scope: SCOPE, held: true, asset: { chain: RH.chain, address: RH.address }, limit: 200 }],
    ["the newest one", { scope: SCOPE, held: true, limit: 1 }],
    ["of a status none of them has", { scope: SCOPE, held: true, statuses: ["open"] as OrderStatus[], limit: 200 }],
    ["as the other deployment sees them", { scope: OTHER_SCOPE, held: true, limit: 200 }],
  ] as const) {
    await both(w, `held: ${label}`, (s) => s.store.listForUser(U1, filter));
  }
  await reckon(w, "buys that carry exits");

  // However many a sale ends, it ends them in as many statements.
  const cost: number[] = [];
  for (const many of [1, 40]) {
    const crowded = world();
    for (let k = 0; k < many; k += 1) await bought(crowded);
    const one = (await place(crowded, "(a sale of everything)", newOrder(U1, MEME, "limit-sell", { sizePct: 100 }))).n;
    await move(crowded, "(ready)", one, TRIGGER);
    await move(crowded, "(sliding)", one, aClaim("claim-many"));
    const from = crowded.db.statements;
    const done = await move(crowded, `a sale of everything ends ${many}`, one, { ...proof("sig:many", crowded), soldAll: true }, { claimId: "claim-many" });
    cost.push(crowded.db.statements - from);
    check(`all ${many} of them, with their two exits each`, done.cancelledPartners?.length === many * 2 && crowded.db.orders.every((o) => o.kind !== "LIMIT_BUY" || o.putAwayAt !== null));
    await reckon(crowded, `a sale that ends ${many}`);
  }
  check("forty held buys are ended in as many statements as one", cost[0] === cost[1], cost);
}

/** ... and another request in the middle of what ends them. */
async function endsRaced(): Promise<void> {
  const w = world();
  type Held = Awaited<ReturnType<typeof bought>>;
  /** A held buy whose take profit is ready. */
  const reached = async (): Promise<Held> => {
    const b = await bought(w);
    await move(w, "(its take profit is ready)", b.tp, { type: "trigger", priceUsd: 0.8, notify: true });
    return b;
  };

  // Between the look at an exit and the write that ends it; and for what waits
  // its turn behind the account's lock, just before this call has that.
  for (const [what, act, comes, at] of [
    ["a slide on it begins", (b: Held, now: number): Act => (store, s) => store.move(id(s, b.tp), aClaim(`claim-in-${b.tp}`), now, { userId: U1 }), "FILLING", "spotOrder.updateMany"],
    ["its end date comes", (b: Held, now: number): Act => (store, s) => store.move(id(s, b.tp), { type: "expire" }, now), "EXPIRED", "spotOrder.updateMany"],
    ["it goes back to waiting", (b: Held, now: number): Act => (store, s) => store.move(id(s, b.tp), { type: "rearm" }, now), "CANCELLED", "spotOrder.updateMany"],
    ["its owner takes it down", (b: Held, now: number): Act => (store, s) => store.move(id(s, b.tp), { type: "cancel", reason: "user" }, now, { userId: U1 }), "CANCELLED", "lock"],
  ] as const) {
    const b = await reached();
    const now = tick(w);
    const cut = meanwhile(w, "putAway", at, b.n, act(b, now), at === "lock" ? 0 : 1);
    const out = await putAway(w, `a buy is put away, and ${what} in the middle of it`, b.n);
    check("however it was closed, that is written once", linesOf(w, b.tp, "cancelled").length === (comes === "CANCELLED" ? 1 : 0));
    check("the buy is over, and the exit is what that left it", out.ok === true && cut.left() !== "" && rowOf(w, b.n).putAwayAt !== null && rowOf(w, b.tp).status === comes && (comes !== "FILLING" || msOf(rowOf(w, b.tp).expiresAt as Date | null) === w.now), rowOf(w, b.tp));
  }

  // While it waits for the account's lock.
  let b = await reached();
  await move(w, "(mid-slide)", b.tp, aClaim("claim-first"));
  let now = tick(w);
  const sale: MoveInput = { ...proof("sig:first", w) } as MoveInput;
  meanwhile(w, "putAway", "lock", b.n, (store, s) => store.move(id(s, b.tp), sale, now, { claimId: "claim-first" }));
  let out = await putAway(w, "a buy is put away while its take profit's fill is being written", b.n);
  check("the fill ended it, and there was nothing left to do", out.ok === true && stand(w, b.tp, b.sl) === "FILLED,CANCELLED" && linesOf(w, b.n, "put-away").length === 1);

  b = await reached();
  await move(w, "(mid-slide)", b.tp, aClaim("claim-second"));
  now = tick(w);
  const [owned, at] = [b, now];
  meanwhile(w, "move", "lock", b.tp, (store, s) => store.putAway(id(s, owned.n), U1, at));
  out = await move(w, "a fill is written while its buy is being put away", b.tp, proof("sig:second", w), { claimId: "claim-second" });
  check("it fills all the same, and the buy was put away once", out.ok === true && stand(w, b.tp, b.sl) === "FILLED,CANCELLED" && linesOf(w, b.n, "put-away").length === 1, out);

  b = await reached();
  await move(w, "(mid-slide)", b.tp, aClaim("claim-third"));
  const [third, then] = [b, tick(w)];
  meanwhile(w, "move", "lock", b.tp, (store, s) => store.putAway(id(s, third.n), U1, then));
  out = await move(w, "a slide is let go while its buy is being put away", b.tp, letGo(w.now), { claimId: "claim-third" });
  check("the end it was given has come: it is over with its slide", out.ok === true && out.order?.status === "expired" && out.order.expiresAt === then && out.order.closeReason === "partner-filled", out);

  b = await reached();
  const [fourth, when] = [b, tick(w)];
  const cut = meanwhile(w, "move", "spotOrder.updateMany", b.tp, (store, s) => store.putAway(id(s, fourth.n), U1, when));
  out = await move(w, "a slide is begun while its buy is being put away", b.tp, aClaim("claim-fourth"), { userId: U1 });
  wroteNothing(w, "it is told that the order is closed, and nothing is prepared", out, cut);

  // A buy that fills while a sale of everything waits for the lock: it was
  // made before that sale, so it was sold by it.
  const late = await carrying(w);
  const seller = (await place(w, "(a sale of everything)", newOrder(U1, MEME, "limit-sell", { sizePct: 100 }))).n;
  await move(w, "(ready)", seller, TRIGGER);
  await move(w, "(sliding)", seller, aClaim("claim-all"));
  now = tick(w);
  const [made, moment] = [{ ...proof("sig:late", w), at: now - 9_000, tokens: 5 } as MoveInput, now];
  meanwhile(w, "move", "lock", seller, (store, s) => store.move(id(s, late.n), made, moment, { claimId: late.claimId }));
  out = await move(w, "a sale of everything is written while a buy made before it is", seller, { ...proof("sig:everything", w), soldAll: true } as MoveInput, { claimId: "claim-all" });
  check("that buy filled, and is over with what it had just started", stand(w, late.n) === "FILLED" && rowOf(w, late.n).putAwayAt !== null && w.db.orders.filter((o) => o.parentId === id(w.database, late.n)).every((o) => o.status === "CANCELLED"), out);

  // The other way about: the buy waits for the lock while that sale is written.
  const behind = await carrying(w);
  const second = (await place(w, "(another sale of everything)", newOrder(U1, MEME, "limit-sell", { sizePct: 100 }))).n;
  await move(w, "(ready)", second, TRIGGER);
  await move(w, "(sliding)", second, aClaim("claim-all-2"));
  now = tick(w);
  const [clears, instant] = [{ ...proof("sig:clears", w), soldAll: true } as MoveInput, now];
  meanwhile(w, "move", "lock", behind.n, (store, s) => store.move(id(s, second), clears, instant, { claimId: "claim-all-2" }));
  out = await move(w, "a buy is written while a sale of everything made after it is", behind.n, { ...proof("sig:behind", w), at: now - 9_000, tokens: 5 }, { claimId: behind.claimId });
  check("that buy is filled, over, and has started nothing", out.ok === true && out.startedExits?.length === 0 && rowOf(w, behind.n).putAwayAt !== null && !w.db.orders.some((o) => o.parentId === id(w.database, behind.n)), out);

  await reckon(w, "what ends a buy, raced");
}

async function races(): Promise<void> {
  const w = world();

  // A cancel lands between a slide's read and its write.
  let n = await ready(w, "limit-buy");
  let now = tick(w);
  let cut = meanwhile(w, "move", "spotOrder.updateMany", n, (store, s) => store.move(id(s, n), { type: "cancel", reason: "user" }, now, { userId: U1 }));
  let out = await move(w, "a cancel that landed first wins: the slide is told the order is closed", n, aClaim("claim-r1"), { userId: U1 });
  wroteNothing(w, "and the slide left nothing behind: no claim, no attempt, no line", out, cut);

  // Two runs of the watcher confirm the same level at once.
  n = (await place(w, "(an order two runs of the watcher will both see)", newOrder(U1, RH, "limit-buy"))).n;
  now = tick(w);
  const ring: MoveInput = { type: "trigger", priceUsd: 0.5, notify: true };
  cut = meanwhile(w, "move", "spotOrder.updateMany", n, (store, s) => store.move(id(s, n), ring, now));
  out = await move(w, "the second of two runs is told it moved", n, ring);
  wroteNothing(w, "and the owner was told once", out, cut);
  check("one bell row, one line, one time ready", linesOf(w, n, "triggered").length === 1 && w.db.bells.length === 1 && rowOf(w, n).triggerCount === 1);

  // A slide lands between a slide's read and its write.
  now = tick(w);
  cut = meanwhile(w, "move", "spotOrder.updateMany", n, (store, s) => store.move(id(s, n), aClaim("claim-first"), now, { userId: U1 }));
  out = await move(w, "of two slides one wins and the other is told a fill is in flight", n, aClaim("claim-second"), { userId: U1 });
  wroteNothing(w, "and the claim kept is the winner's", out, cut);
  check("the winner's, once", rowOf(w, n).fillClaimId === "claim-first" && rowOf(w, n).fillAttempts === 1);

  // The slide being settled is let go and made again between a settlement's
  // read and its write: the status is back where it was, the claim is not.
  // (Before the settlement has its account's lock. After that, whoever would
  // let the slide go has to wait: `inLine`.)
  ({ n } = await sliding(w, "limit-sell"));
  const old = `claim-of-${n}`;
  now = tick(w);
  cut = meanwhile(w, "move", "lock", n, async (store, s) => {
    await store.move(id(s, n), letGo(now), now, { claimId: old });
    await store.move(id(s, n), aClaim("claim-new-slide"), now);
  });
  out = await move(w, "settling a slide that has since been let go and made again does not touch the new one", n, letGo(w.now, "unconfirmed-attempt"), { claimId: old });
  wroteNothing(w, "the new slide still holds the order, unflagged", out, cut);
  now = tick(w);
  cut = meanwhile(w, "move", "lock", n, async (store, s) => {
    await store.move(id(s, n), letGo(now), now, { claimId: "claim-new-slide" });
    await store.move(id(s, n), aClaim("claim-newest-slide"), now);
  });
  out = await move(w, "nor does proof offered under the old claim fill the new slide", n, proof("sig:old-slide", w), { claimId: "claim-new-slide" });
  wroteNothing(w, "it is still filling, under the newest claim, with no trade named", out, cut);
  check("by the newest claim", rowOf(w, n).status === "FILLING" && rowOf(w, n).fillClaimId === "claim-newest-slide" && rowOf(w, n).fillRef === null);

  // The watcher stamps an order between a move's read and its write. The
  // move still happens (a stamp is not a move), and the order it answers
  // with carries the stamp: it is read back, not put together from the patch.
  n = (await place(w, "(an order the watcher stamps mid-move)", newOrder(U2, MEME, "limit-buy"))).n;
  now = tick(w);
  meanwhile(w, "move", "spotOrder.updateMany", n, async (store, s) => {
    await store.setPending(id(s, n), now - 700, 0.49, now);
    await store.stampChecked([id(s, n)], now, { priceUsd: 0.49, observedAt: now - 600 });
  });
  out = await move(w, "a stamp that lands mid-move does not stop the move, and shows in its answer", n, ring);
  check("the answer carries what the watcher wrote in between", out.ok === true && out.order?.lastCheckedAt === now && out.order.lastPriceUsd === 0.49 && out.order.status === "triggered" && out.order.pendingSince === null, out);

  // ── Decided on a copy of the order that has changed since ──

  // A level is confirmed against its first sighting. By the time of the write
  // another look, on a newer price, has done something about that sighting.
  let since = 0;
  const sighted = async (): Promise<void> => {
    n = (await place(w, "(an order seen at its level once)", newOrder(U1, RH, "limit-buy"))).n;
    since = tick(w);
    await both(w, "(its first sighting)", (s) => s.store.setPending(id(s, n), since, 0.49, since));
  };
  const dropped: [string, Act][] = [
    [
      "dropped it, on a newer price",
      async (store, s) => {
        await store.clearPending([id(s, n)], now, now);
        await store.stampChecked([id(s, n)], now, { priceUsd: 0.7, observedAt: now });
      },
    ],
    [
      "dropped it and begun another",
      async (store, s) => {
        await store.clearPending([id(s, n)], now, now - 200);
        await store.setPending(id(s, n), now - 100, 0.48, now);
      },
    ],
    [
      "made the order ready on it, and a third let it go back",
      async (store, s) => {
        await store.move(id(s, n), ring, now, { pendingSince: since, triggerCount: 0 });
        await store.move(id(s, n), { type: "rearm" }, now, { triggerCount: 1 });
      },
    ],
  ];
  for (const [what, act] of dropped) {
    await sighted();
    now = tick(w);
    cut = meanwhile(w, "move", "spotOrder.updateMany", n, act);
    out = await move(w, `a level confirmed against a sighting, after another look has ${what}: the order does not become ready`, n, ring, { pendingSince: since, triggerCount: 0 });
    wroteNothing(w, `it is left as that look left it: no line, no bell (${what})`, out, cut);
    check(`and the answer is the order as it is now, waiting (${what})`, out.current?.status === "open" && out.current.pendingSince !== since, out);
  }
  // The sighting is the very one it was, made again from the same reading (a
  // stock's price is the same answer for a minute). Only the count of times
  // ready tells the two orders apart.
  await sighted();
  now = tick(w);
  cut = meanwhile(w, "move", "spotOrder.updateMany", n, async (store, s) => {
    await store.move(id(s, n), ring, now, { pendingSince: since, triggerCount: 0 });
    await store.move(id(s, n), { type: "rearm" }, now, { triggerCount: 1 });
    await store.setPending(id(s, n), since, 0.49, now);
  });
  out = await move(w, "a level confirmed once already, on the same sighting, is not confirmed again by a slower look", n, ring, { pendingSince: since, triggerCount: 0 });
  wroteNothing(w, "it waits, with its one bell", out, cut);
  check("the same sighting stands on it", out.current?.status === "open" && out.current.pendingSince === since && out.current.triggerCount === 1 && linesOf(w, n, "triggered").length === 1, out);
  await sighted();
  now = tick(w);
  meanwhile(w, "move", "spotOrder.updateMany", n, (store, s) => store.stampChecked([id(s, n)], now, { priceUsd: 0.49, observedAt: now - 5 }));
  out = await move(w, "a look that only stamped the order leaves the sighting standing, and it becomes ready", n, ring, { pendingSince: since, triggerCount: 0 });
  check("ready, and told", out.ok === true && out.order?.status === "triggered" && out.notificationId === true && out.order.lastCheckedAt === now, out);

  // ── An older reading after a newer one ──
  // A slow look reads its orders and a price. Before it writes, another look
  // has judged one of them against a newer price. What the slow look saw is
  // laid over nothing newer, and still reaches the order the other did not.
  {
    const seen = (await place(w, "(an order both looks will judge)", newOrder(U2, MEME, "limit-buy"))).n;
    const alone = (await place(w, "(and one only the slow look will)", newOrder(U2, MEME, "limit-sell"))).n;
    const slow = tick(w);
    await both(w, "(the slow look reads its orders)", (s) => s.store.listLive(1_000, SCOPE));
    now = tick(w);
    const newer = now - 10;
    await both(w, "(the other look, on a newer price, stamps the one)", (s) => s.store.stampChecked([id(s, seen)], now, { priceUsd: 0.7, observedAt: newer }));
    const left = w.db.dump();
    now = tick(w);
    const begun = await both(w, "a slow look's sighting starts no count on an order judged since against a newer price", (s) => s.store.setPending(id(s, seen), slow, 0.49, now));
    check("it is told so, and nothing is written", begun === false && w.db.dump() === left);
    now = tick(w);
    await both(w, "nor is its reading stamped over the newer one", (s) => s.store.stampChecked([id(s, seen)], now, { priceUsd: 0.49, observedAt: slow }));
    check("nothing is written then either", w.db.dump() === left);
    now = tick(w);
    await both(w, "in one stamp of both, the order nobody else judged takes it", (s) => s.store.stampChecked([id(s, seen), id(s, alone)], now, { priceUsd: 0.49, observedAt: slow }));
    check(
      "each says the newest that was seen of it",
      msOf(rowOf(w, seen).lastPriceAt as Date) === newer && numberOf(rowOf(w, seen).lastPriceUsd as Decimal) === 0.7 && msOf(rowOf(w, alone).lastPriceAt as Date) === slow && msOf(rowOf(w, alone).lastCheckedAt as Date) === now
    );
    now = tick(w);
    const own = await both(w, "and a sighting of the slow look's own on it", (s) => s.store.setPending(id(s, alone), slow, 0.49, now));
    check("starts its count", own === true && msOf(rowOf(w, alone).pendingSince as Date) === slow);

    // The other way about. The slow look read a price that was away from the
    // level, and is about to drop the counts of both. Since then another look
    // has seen one of the two at its level, on a newer price: before it has
    // stamped the order, so nothing but the sighting itself says so.
    const away = tick(w);
    now = tick(w);
    const since = now - 10;
    await both(w, "(the other look sees one of the two at its level)", (s) => s.store.setPending(id(s, seen), since, 0.48, now));
    now = tick(w);
    await both(w, "a slow look drops the counts of both, on a price from before that", async (s) => {
      await s.store.clearPending([id(s, seen), id(s, alone)], now, away);
      return [await s.store.get(id(s, seen)), await s.store.get(id(s, alone))];
    });
    check(
      "the newer sighting is not un-seen, and the older one is",
      msOf(rowOf(w, seen).pendingSince as Date) === since && numberOf(rowOf(w, seen).pendingPriceUsd as Decimal) === 0.48 && rowOf(w, alone).pendingSince === null && rowOf(w, alone).pendingPriceUsd === null
    );
    out = await move(w, "so the next look confirms it", seen, ring, { pendingSince: since, triggerCount: 0 });
    check("one look later, and not two", out.ok === true && out.order?.status === "triggered", out);
  }

  // ── The calls that are one statement each ──
  // What commits just before that statement is what it meets. A call that
  // read the order first, and wrote on the strength of that, would write over
  // it here.
  const cancelled: Act = (store, s) => store.move(id(s, n), { type: "cancel", reason: "user" }, now);
  const madeReady: Act = (store, s) => store.move(id(s, n), ring, now);
  const judgedNewer: Act = (store, s) => store.stampChecked([id(s, n)], now, { priceUsd: 0.7, observedAt: now });
  /** The call under test meets what `first` did a moment before, and leaves
   *  all of it as it is. */
  const overtaken = async (what: string, method: Raced, first: Act, call: Act): Promise<void> => {
    now = tick(w);
    cut = meanwhile(w, method, "spotOrder.updateMany", n, first);
    const did = await both(w, `${what}: refused, or passed over`, (s) => call(s.store, s));
    check(`${what}: nothing is written over it`, did !== true && asLeft(w, cut), did);
  };
  for (const [what, first] of [["has judged against a newer price", judgedNewer], ["has made ready", madeReady], ["has seen taken down by its owner", cancelled]] as [string, Act][]) {
    n = (await place(w, "(an order about to be sighted)", newOrder(U1, RH, "limit-buy"))).n;
    await overtaken(`a sighting, from a moment ago, of an order that another request ${what}`, "setPending", first, (store, s) => store.setPending(id(s, n), now - 300, 0.49, now));
  }
  for (const [what, first] of [["has made ready", madeReady], ["has seen taken down by its owner", cancelled], ["has dropped the sighting of", (store, s) => store.clearPending([id(s, n)], now, now)],
    [
      "has seen at its level again, on a newer price",
      async (store, s) => {
        await store.clearPending([id(s, n)], now, now - 200);
        await store.setPending(id(s, n), now - 100, 0.48, now);
      },
    ],
  ] as [string, Act][]) {
    await sighted();
    await overtaken(`a sighting dropped, on a price from a moment ago, from an order that another request ${what}`, "clearPending", first, (store, s) => store.clearPending([id(s, n)], now, now - 150));
  }
  const slidOn: Act = async (store, s) => {
    await store.move(id(s, n), ring, now);
    await store.move(id(s, n), aClaim(`claim-looked-past-${n}`), now, { userId: U1 });
  };
  for (const [what, first] of [["has judged against a newer price", judgedNewer], ["has seen taken down by its owner", cancelled], ["has seen slid on by its owner", slidOn]] as [string, Act][]) {
    n = (await place(w, "(an order about to be looked at)", newOrder(U1, RH, "limit-buy"))).n;
    const beside = (await place(w, "(and one beside it)", newOrder(U1, RH, "limit-sell"))).n;
    let left = "";
    now = tick(w);
    meanwhile(w, "stampChecked", "spotOrder.updateMany", n, async (store, s) => {
      await first(store, s);
      if (s === w.database) left = print(rowOf(w, n));
    });
    await both(w, `one look stamped on two orders, one of which another request ${what} a moment before`, async (s) => {
      await s.store.stampChecked([id(s, n), id(s, beside)], now, { priceUsd: 0.49, observedAt: now - 300 });
      return [await s.store.get(id(s, n)), await s.store.get(id(s, beside))];
    });
    check(`that one is left as it is, and the other is stamped (${what})`, left !== "" && print(rowOf(w, n)) === left && msOf(rowOf(w, beside).lastCheckedAt as Date) === now);
  }
  for (const [what, first] of [
    [
      "let go, and made again",
      async (store, s) => {
        await store.move(id(s, n), letGo(now), now, { claimId: `claim-of-${n}` });
        await store.move(id(s, n), aClaim(`claim-anew-${n}`), now);
      },
    ],
    ["settled by its proof", (store, s) => store.move(id(s, n), proof(`sig:settled-${n}`, w), now, { claimId: `claim-of-${n}` })],
    ["given up on", (store, s) => store.move(id(s, n), { type: "fail", reason: "unconfirmed", endedAt: now }, now, { claimId: `claim-of-${n}` })],
  ] as [string, Act][]) {
    ({ n } = await sliding(w, "limit-buy", U2, RH));
    await overtaken(`a report of a slide that was ${what} a moment ago`, "keepReport", first, (store, s) => store.keepReport(id(s, n), `claim-of-${n}`, "sig:too-late", now));
  }

  // The same for sending an order back: a slow look read a price past the
  // band; since then the order has gone back, and become ready again.
  n = await ready(w, "limit-buy", U1, RH);
  now = tick(w);
  cut = meanwhile(w, "move", "spotOrder.updateMany", n, async (store, s) => {
    await store.move(id(s, n), { type: "rearm" }, now, { triggerCount: 1 });
    await store.move(id(s, n), ring, now, { triggerCount: 1 });
  });
  out = await move(w, "a slow look cannot send back an order that has become ready again since", n, { type: "rearm" }, { triggerCount: 1 });
  wroteNothing(w, "it stays ready, told once more by the look that saw it", out, cut);
  check("ready for the second time", out.current?.status === "triggered" && out.current.triggerCount === 2 && rowOf(w, n).status === "TRIGGERED", out);

  // And for who fills it: while a look is on its way with what it has read, the
  // owner's list comes to hold the order, or no longer does.
  for (const [what, was, to, input] of [
    ["read as its owner's to fill", "notify", "signer", { type: "rearm" }],
    ["read as left to its owner this once", "handed", "notify", { type: "rearm", executor: "signer" }],
    ["read as one that fills by itself", "signer", "notify", { type: "hand-back", executor: "handed", notify: true, why: "it could not be made" }],
  ] as [string, "notify" | "signer" | "handed", "notify" | "signer" | "handed", MoveInput][]) {
    n = await ready(w, "limit-buy", U1, RH);
    if (was !== "notify") await both(w, `(${what})`, (s) => s.store.handTo(U1, [id(s, n)], "notify", was, w.now));
    now = tick(w);
    cut = meanwhile(w, "move", "spotOrder.updateMany", n, (store, s) => store.handTo(U1, [id(s, n)], was, to, now));
    out = await move(w, `an order ${what} is not moved once it is another's`, n, input, { triggerCount: 1, executor: was });
    wroteNothing(w, `it stands as it was made over (${what})`, out, cut);
    check(`and is shown so (${what})`, out.current?.status === "triggered" && out.current.executor === to && rowOf(w, n).executor === to, out);
    out = await move(w, `nor on a copy from before (${what})`, n, input, { triggerCount: 1, executor: was });
    check(`refused, with nothing between the two (${what})`, out.ok === false && out.current?.executor === to, out);
    out = await move(w, `read anew, it is (${what})`, n, input, { triggerCount: 1, executor: to });
    check(`(${what}: it went)`, out.ok === true, out);
  }

  // A slide is begun on a copy of the order from before another came and went.
  // That one may have left a trade nobody has looked for: the status is back
  // where it was, and only the number of slides says so.
  {
    n = await ready(w, "limit-buy", U1, RH);
    now = tick(w);
    cut = meanwhile(w, "move", "spotOrder.updateMany", n, async (store, s) => {
      await store.move(id(s, n), aClaim("claim-in-between"), now, { userId: U1, fillAttempts: 0 });
      await store.move(id(s, n), letGo(now, "unconfirmed-attempt"), now, { claimId: "claim-in-between", reportedAt: null });
    });
    out = await move(w, "a slide begun on a copy from before another slide came and went is refused", n, aClaim("claim-on-an-old-copy"), { userId: U1, fillAttempts: 0 });
    wroteNothing(w, "it holds nothing, and counts for nothing", out, cut);
    check("it is shown the order with the other's warning on it", out.current?.status === "triggered" && out.current.attention === "unconfirmed-attempt" && out.current.fillAttempts === 1, out);
    out = await move(w, "begun again, on the order as it is now, it holds it", n, aClaim("claim-on-a-new-copy"), { userId: U1, fillAttempts: 1 });
    check("as the second slide", out.ok === true && out.order?.fillAttempts === 2 && out.order.fillClaimId === "claim-on-a-new-copy", out);
  }

  // The same number of slides, and a warning that nobody has read: the last one
  // was taken back, for its trade was named after all, and let go again.
  {
    const slide = await sliding(w, "limit-buy", U1, RH);
    n = slide.n;
    await move(w, "(it is let go, and nothing is left to settle)", n, letGo(w.now), { claimId: slide.claimId, reportedAt: null });
    now = tick(w);
    cut = meanwhile(w, "move", "spotOrder.updateMany", n, async (store, s) => {
      await store.move(id(s, n), { type: "recover", claimId: "claim-named-late", ref: "sig:named-late" }, now, { userId: U1 });
      await store.move(id(s, n), letGo(now, "unconfirmed-attempt", true), now, { claimId: "claim-named-late", reportedAt: now });
    });
    out = await move(w, "a slide begun on a copy from before a warning was left is refused", n, aClaim("claim-unwarned"), { userId: U1, fillAttempts: 1, attention: null });
    wroteNothing(w, "no second trade is let through, and the warning stands", out, cut);
    check("it is shown the order with the warning on it, after as many slides as it had", out.current?.status === "triggered" && out.current.attention === "unconfirmed-attempt" && out.current.fillAttempts === 1, out);
    out = await move(w, "nor is one that takes a warning for granted where there is none", await ready(w, "limit-buy", U1, RH), aClaim("claim-warned-of-nothing", "unconfirmed-attempt"), { userId: U1, fillAttempts: 0, attention: "unconfirmed-attempt" });
    check("refused, and shown an order with none", out.ok === false && out.current?.status === "triggered" && out.current.attention === null, out);
    out = await move(w, "begun again, the warning read and not settled, it holds the order", n, aClaim("claim-warned", "unconfirmed-attempt"), { userId: U1, fillAttempts: 1, attention: "unconfirmed-attempt" });
    check("as the second slide, the warning standing through it", out.ok === true && out.order?.fillAttempts === 2 && out.order.attention === "unconfirmed-attempt", out);
  }

  // The number of slides is compared for whichever move names it. An order
  // slid on and let go since it was read is ready as it was, and has had one
  // slide more than the decision knew of.
  for (const [what, input] of [
    ["cancelled", { type: "cancel", reason: "user" }],
    ["sent back to waiting", { type: "rearm" }],
    ["closed at its end date", { type: "expire" }],
  ] as [string, MoveInput][]) {
    n = await ready(w, "limit-buy", U1, RH);
    now = tick(w);
    // (A slide let go waits for the account's lock, and a cancel has it.)
    cut = meanwhile(w, "move", input.type === "cancel" ? "lock" : "spotOrder.updateMany", n, async (store, s) => {
      await store.move(id(s, n), aClaim("claim-unseen"), now, { userId: U1 });
      await store.move(id(s, n), letGo(now), now, { claimId: "claim-unseen" });
    });
    out = await move(w, `an order is not ${what} on a copy from before a slide, when the guard names how many there had been`, n, input, { userId: U1, fillAttempts: 0 });
    wroteNothing(w, `it is ready, as the slide left it (not ${what})`, out, cut);
    check(`and says it has had one (not ${what})`, out.current?.status === "triggered" && out.current.fillAttempts === 1, out);
    await move(w, "(taken down)", n, { type: "cancel", reason: "user" }, { userId: U1, fillAttempts: 1 });
  }

  // A slide that was let go is being taken back, and its owner acts first.
  for (const [what, act] of [
    ["slides again", (store, s) => store.move(id(s, n), aClaim("claim-again"), now, { userId: U1 })],
    ["cancels the order", (store, s) => store.move(id(s, n), { type: "cancel", reason: "user" }, now, { userId: U1 })],
  ] as [string, Act][]) {
    const slide = await sliding(w, "limit-buy", U1, RH);
    n = slide.n;
    await move(w, "(it is let go)", n, letGo(w.now, "unconfirmed-attempt"), { claimId: slide.claimId, reportedAt: null });
    now = tick(w);
    cut = meanwhile(w, "move", "spotOrder.updateMany", n, act);
    out = await move(w, `a slide is not taken back when its owner ${what} first`, n, { type: "recover", claimId: "claim-back", ref: "sig:back" }, { userId: U1 });
    wroteNothing(w, `the owner's move stands, with nothing said over it (${what})`, out, cut);
  }
  // And the other way about: taken back first, the owner's slide waits.
  {
    const slide = await sliding(w, "limit-buy", U1, RH);
    n = slide.n;
    await move(w, "(it is let go, 2)", n, letGo(w.now, "unconfirmed-attempt"), { claimId: slide.claimId, reportedAt: null });
    now = tick(w);
    cut = meanwhile(w, "move", "spotOrder.updateMany", n, (store, s) => store.move(id(s, n), { type: "recover", claimId: "claim-back", ref: "sig:back-2" }, now, { userId: U1 }));
    out = await move(w, "a slide begun while the last one is being taken back is told a fill is in flight", n, aClaim("claim-new"), { userId: U1 });
    wroteNothing(w, "no second trade is let through", out, cut);
    check("the one taken back holds it, with its trade's name", out.current?.status === "filling" && out.current.fillClaimId === "claim-back" && out.current.fillReportedRef === "sig:back-2", out);
  }

  // The server has looked for a slide's trade, found none, and is about to
  // let the slide go (or, at the cap, to give up on it). Or it has found one
  // that nobody named, and is about to fill the order by it. The browser's
  // report lands between that decision's read and its write. The report wins.
  const ENDS: [string, MoveInput][] = [
    ["let go", letGo(w.now, "unconfirmed-attempt", true)],
    ["given up on", { type: "fail", reason: "unconfirmed", endedAt: w.now }],
    ["filled by a trade the server found", proof("sig:found", w)],
  ];
  for (const [what, end] of ENDS) {
    for (const [how, ref] of [["by name", "sig:late"], ["without its name", null]] as const) {
      const slide = await sliding(w, "limit-buy", U2, RH);
      // Each finds a trade of its own.
      const input: MoveInput = end.type === "fill" ? { ...end, ref: `${end.ref}-${slide.n}` } : end;
      now = tick(w);
      cut = meanwhile(w, "move", "spotOrder.updateMany", slide.n, (store, s) => store.keepReport(id(s, slide.n), slide.claimId, ref, now));
      out = await move(w, `a slide about to be ${what} while its browser reports a trade ${how}: the report wins`, slide.n, input, { claimId: slide.claimId, reportedAt: null });
      wroteNothing(w, `nothing is written over it (${what}, ${how})`, out, cut);
      check(
        `the order is still mid-fill, and the answer carries what was said (${what}, ${how})`,
        out.current?.status === "filling" && out.current.fillClaimId === slide.claimId && out.current.fillReportedAt === now && out.current.fillReportedRef === ref,
        out
      );
      const heard = now;
      out = await move(w, `decided again, on what was said, it is ${what} (${how})`, slide.n, input, { claimId: slide.claimId, reportedAt: heard });
      const told = tells(input, out.order) ? 1 : 0;
      check(`and done, its owner told ${told ? "once" : "by nothing here"} (${what}, ${how})`, out.ok === true && out.notificationId === tells(input, out.order) && w.db.events.filter((e) => e.orderId === id(w.database, slide.n) && e.notificationId !== null).length === told, out);
    }
    // The decision had seen one report. A second, that names the trade, lands.
    const slide = await sliding(w, "limit-buy", U2, RH);
    const first = tick(w);
    await both(w, "(a trade went out, says the browser, with no name for it)", (s) => s.store.keepReport(id(s, slide.n), slide.claimId, null, first));
    now = tick(w);
    cut = meanwhile(w, "move", "spotOrder.updateMany", slide.n, (store, s) => store.keepReport(id(s, slide.n), slide.claimId, "sig:named-later", now));
    out = await move(w, `a slide about to be ${what} on a first report, while a second one names the trade: the second wins`, slide.n, end, { claimId: slide.claimId, reportedAt: first });
    wroteNothing(w, `the name is not lost (${what})`, out, cut);
    check(`it is on the order (${what})`, rowOf(w, slide.n).fillReportedRef === "sig:named-later" && rowOf(w, slide.n).status === "FILLING");
  }

  // Proof of the trade the browser NAMED is no decision about silence, and its
  // guard asks nothing of the reports: what is said meanwhile does not stop
  // it, and stays on the order.
  {
    const slide = await sliding(w, "limit-buy", U2, RH);
    now = tick(w);
    meanwhile(w, "move", "spotOrder.updateMany", slide.n, (store, s) => store.keepReport(id(s, slide.n), slide.claimId, "sig:said-meanwhile", now));
    out = await move(w, "a report that lands while the proof is being written does not stop the fill", slide.n, proof("sig:proved-anyway", w), { claimId: slide.claimId });
    check("filled by the proof, with what was said beside it", out.ok === true && out.order?.fillRef === "sig:proved-anyway" && out.order.fillReportedRef === "sig:said-meanwhile" && out.order.fillReportedAt === now, out);
  }

  // ── One trade, two orders ──
  // Both are mid-fill and one trade is offered as the proof of both. The
  // first commits between the second's statements: before the second has its
  // account's lock when they are one account's, after it when they are two's.
  // The table's own rule refuses the second, however that refusal is worded.
  for (const shape of SHAPES) {
    w.db.uniqueShape = shape;
    for (const [whose, user, op] of [["another account's", U2, "spotOrder.updateMany"], ["the same account's", U1, "lock"]] as const) {
      const { tp, sl, claimId } = await pair(w);
      const rival = await sliding(w, "limit-buy", user, RH);
      const ref = `sig:one-trade-${whose.replace(/\W/g, "-")}-${shape}`;
      now = tick(w);
      await both(w, "(both were told of it)", async (s) => [await s.store.keepReport(id(s, sl), claimId, ref, now), await s.store.keepReport(id(s, rival.n), rival.claimId, ref, now)]);
      const fill = proof(ref, w);
      now = tick(w);
      cut = meanwhile(w, "move", op, sl, (store, s) => store.move(id(s, rival.n), fill, now, { claimId: rival.claimId }));
      out = await move(w, `one trade offered to two orders at once, the first ${whose} (${shape}): the second is told it is used`, sl, fill, { claimId });
      check(`it says so, and shows the order still mid-fill (${whose}, ${shape})`, out.ok === false && out.tradeUsed === true && out.current?.status === "filling" && out.current.fillReportedRef === ref, out);
      wroteNothing(w, `nothing of the second fill is kept: no line, no partner cancelled (${whose}, ${shape})`, out, cut);
      check(
        `the first is filled, the second's partner still stands (${whose}, ${shape})`,
        rowOf(w, rival.n).status === "FILLED" && rowOf(w, rival.n).fillRef === ref && rowOf(w, sl).status === "FILLING" && rowOf(w, sl).fillRef === null && rowOf(w, tp).status === "TRIGGERED" && linesOf(w, sl, "filled").length === 0
      );
      out = await move(w, `(by a trade of its own it fills, and takes its partner down)`, sl, proof(`${ref}-its-own`, w), { claimId });
      check(`and nothing was left in its way (${whose}, ${shape})`, out.ok === true && out.cancelledPartners?.length === 1, out);
    }
  }
  w.db.uniqueShape = "known";

  // ── The pair, with the partner moving while the other fills ──
  // The in-between is before the fill's SECOND guarded write: the partner's.
  for (const [what, slid] of [
    ["slid", aClaim("claim-tp")],
    ["was taken back into its slide", { type: "recover", claimId: "claim-tp-back", ref: "sig:tp-late" }],
  ] as [string, MoveInput][]) {
    const { tp, sl, claimId } = await pair(w);
    now = tick(w);
    meanwhile(w, "move", "spotOrder.updateMany", sl, (store, s) => store.move(id(s, tp), slid, now, { userId: U1 }), 1);
    out = await move(w, `a partner that ${what} while this one was filling is left alone`, sl, proof(`sig:pair-${sl}`, w), { claimId });
    check(`it is mid-fill, not cancelled (${what})`, out.ok === true && out.cancelledPartners?.length === 0 && rowOf(w, tp).status === "FILLING", out);
  }
  {
    const { tp, sl, claimId } = await pair(w);
    now = tick(w);
    meanwhile(w, "move", "lock", sl, (store, s) => store.move(id(s, tp), { type: "cancel", reason: "user" }, now, { userId: U1 }));
    await move(w, "a partner its owner took down first is not cancelled a second time", sl, proof(`sig:pair-${sl}`, w), { claimId });
    check("its reason is its owner's", rowOf(w, tp).closeReason === "user" && linesOf(w, tp, "cancelled").length === 1);
  }
  {
    const { tp, sl, claimId } = await pair(w);
    now = tick(w);
    meanwhile(w, "move", "spotOrder.updateMany", sl, (store, s) => store.move(id(s, tp), { type: "expire" }, now), 1);
    await move(w, "nor is one whose end date came as this one was filling", sl, proof(`sig:pair-${sl}`, w), { claimId });
    check("it ended by itself", rowOf(w, tp).status === "EXPIRED" && linesOf(w, tp, "cancelled").length === 0 && linesOf(w, tp, "expired").length === 1);
  }
  {
    const { tp, sl, claimId } = await pair(w);
    now = tick(w);
    meanwhile(
      w,
      "move",
      "spotOrder.updateMany",
      sl,
      async (store, s) => {
        await store.move(id(s, tp), { type: "rearm" }, now);
        await store.stampChecked([id(s, tp)], now, { priceUsd: 1.9, observedAt: now });
      },
      1
    );
    out = await move(w, "a partner that went back to waiting meanwhile is cancelled as it is now", sl, proof(`sig:pair-${sl}`, w), { claimId });
    check("with what the watcher wrote on it", out.cancelledPartners?.[0]?.closeReason === "partner-filled" && out.cancelledPartners[0].triggeredAt === null && out.cancelledPartners[0].lastCheckedAt === now, out);
  }

  // Both halves are mid-slide. The take profit's fill leaves the stop alone,
  // for the stop's own trade may be on its way; and the stop ends with its own
  // slide if its partner has filled by then. Were neither to see the other, a
  // stop would be left standing beside its filled take profit. Whichever has
  // the account's lock second sees what the first did.
  {
    const { tp, sl, claimId } = await pair(w);
    await move(w, "(the take profit slides as well)", tp, aClaim(`claim-tp-${tp}`));
    now = tick(w);
    meanwhile(w, "move", "lock", tp, (store, s) => store.move(id(s, sl), letGo(now, "unconfirmed-attempt", true), now, { claimId, reportedAt: null }));
    out = await move(w, "a stop let go just before its take profit's fill has the lock is cancelled with it", tp, proof(`sig:both-${tp}`, w), { claimId: `claim-tp-${tp}` });
    check("the fill saw it ready again", out.ok === true && out.cancelledPartners?.length === 1 && ordinalOf(out.cancelledPartners[0]) === sl && rowOf(w, sl).closeReason === "partner-filled", out);
  }
  {
    const { tp, sl, claimId } = await pair(w);
    await move(w, "(the take profit slides as well, 2)", tp, aClaim(`claim-tp-${tp}`));
    now = tick(w);
    const proved = proof(`sig:both-${tp}`, w);
    meanwhile(w, "move", "lock", sl, (store, s) => store.move(id(s, tp), proved, now, { claimId: `claim-tp-${tp}` }));
    out = await move(w, "a stop let go just after its take profit filled is over, in the same write", sl, letGo(w.now, "unconfirmed-attempt", true), { claimId, reportedAt: null });
    check("closed with its partner, and nobody's bell rung", out.ok === true && out.order?.status === "cancelled" && out.order.closeReason === "partner-filled" && out.notificationId === false && rowOf(w, tp).status === "FILLED", out);
    check("its history says both", linesOf(w, sl).map((e) => e.type).slice(-2).join() === "released,cancelled", linesOf(w, sl).map((e) => e.type));
  }

  // A stop placed AFTER its take profit's slide was over is about what its
  // owner has held since. That slide's trade turns up: the fill does not take
  // the stop down, and the stop's own slide, let go, leaves it ready.
  for (const [what, ended, stands] of [
    ["was over before the stop was placed", -5_000, true],
    ["was over at the very moment the stop was placed", 0, false],
  ] as const) {
    const asset: Asset = { ...MEME, address: `Since${stands ? 1 : 2}` };
    const { n: tp, claimId: first } = await sliding(w, "take-profit", U1, asset);
    const placedAt = w.now + 2_000;
    await move(w, "(the take profit's slide is let go)", tp, { type: "release", attention: "unconfirmed-attempt", endedAt: placedAt + ended }, { claimId: first });
    const { n: sl } = await place(w, "(and a stop is placed after it)", newOrder(U1, asset, "stop-loss"));
    check("(at the time this is about, and the two are linked)", msOf(rowOf(w, sl).createdAt as Date) === placedAt && rowOf(w, sl).linkId !== null && rowOf(w, sl).linkId === rowOf(w, tp).linkId, [rowOf(w, sl).createdAt, placedAt]);
    await move(w, "(ready)", sl, TRIGGER);
    await move(w, "(the take profit is taken back)", tp, { type: "recover", claimId: `back-${tp}`, ref: null });
    if (!stands) await move(w, "(the stop slides)", sl, aClaim(`claim-since-${sl}`));
    const found = await move(w, `a take profit's trade turns up, and its slide ${what}`, tp, proof(`sig:since-${tp}`, w), { claimId: `back-${tp}` });
    check("it fills, its owner is told, and the stop is left as it is", found.ok === true && found.notificationId === true && found.cancelledPartners?.length === 0 && stand(w, sl) === (stands ? "TRIGGERED" : "FILLING"), found);
    if (stands) await move(w, "(the stop slides)", sl, aClaim(`claim-since-${sl}`));
    const after = await move(w, "and the stop's own slide is let go", sl, letGo(w.now, null, true), { claimId: `claim-since-${sl}` });
    check(stands ? "it stands, ready: that fill was not of what it is about" : "it is over: that fill sold what it is about", after.ok === true && after.order?.status === (stands ? "triggered" : "cancelled"), after);
  }

  // The other way round: a take profit placed once the last one had filled,
  // beside the stop that was mid-slide then and so still stands. The two are
  // linked, as the filled one and the stop were. That fill came before it, and
  // its own slide, let go, leaves it ready.
  {
    const { tp, sl, claimId, asset } = await pair(w);
    await move(w, "(the take profit slides as well, 3)", tp, aClaim(`claim-tp-${tp}`));
    await move(w, "(it fills, and the stop, mid-slide, is left)", tp, proof(`sig:before-${tp}`, w), { claimId: `claim-tp-${tp}` });
    const { n: next } = await place(w, "a new take profit beside a stop whose last partner has filled", newOrder(U1, asset, "take-profit"));
    check("it is linked with the stop, as the filled one was", rowOf(w, next).linkId !== null && rowOf(w, next).linkId === rowOf(w, sl).linkId && rowOf(w, sl).linkId === rowOf(w, tp).linkId);
    await move(w, "(ready, 2)", next, TRIGGER);
    await move(w, "(it slides, 4)", next, aClaim(`claim-next-${next}`));
    const after = await move(w, "and its slide is let go", next, letGo(w.now, null, true), { claimId: `claim-next-${next}` });
    check("it stands, ready: the fill before it sold nothing of what it is about", after.ok === true && after.order?.status === "triggered", after);
    const own = await move(w, "the stop's slide is let go as well", sl, letGo(w.now, null, true), { claimId });
    check("that one is over: the fill sold what it is about", own.ok === true && own.order?.status === "cancelled" && own.order.closeReason === "partner-filled", own);
  }

  // A look for a slide's trade, and a new slide begun just before its stamp:
  // the new one is not said to have been looked for.
  {
    const n = await ready(w, "limit-sell");
    now = tick(w);
    meanwhile(w, "stampSearched", "spotOrder.updateMany", n, (store, s) => store.move(id(s, n), aClaim(`claim-searched-${n}`), now));
    await both(w, "a look for the last slide's trade, stamped after a new slide began", (s) => s.store.stampSearched(id(s, n), now));
    check("the new slide has no such time", stand(w, n) === "FILLING" && rowOf(w, n).fillSearchedAt === null);
  }
  // ... and one that found out that this slide had traded nothing: that ends what is
  // noted of it, and of no other.
  {
    const { n, claimId } = await sliding(w, "limit-sell");
    await move(w, "(it is let go, and nobody knows what it did)", n, letGo(w.now, "unconfirmed-attempt"), { claimId });
    const its = rowOf(w, n).fillAttempts as number;
    const noted = () => rowOf(w, n).attention !== null;
    for (const [what, of, stays] of [
      ["a look that says nothing for good", undefined, true],
      ["one that says so of the slide before it", its - 1, true],
      ["one that says so of the next", its + 1, true],
      ["one that says so of it", its, false],
      ["and once more", its, false],
    ] as const) {
      now = tick(w);
      await both(w, what, async (s) => {
        await s.store.stampSearched(id(s, n), now, of);
        return s.store.get(id(s, n));
      });
      check(`${what}: what is noted of it ${stays ? "stands" : "is over"}, and the look is stamped`, noted() === stays && msOf(rowOf(w, n).fillSearchedAt as Date) === now, [rowOf(w, n).attention, its]);
    }
    // (Its history has no line of that. One more slide, with nothing to say of it.)
    await move(w, "(slid on once more)", n, aClaim(`claim-last-${n}`));
    await move(w, "(and let go)", n, letGo(w.now), { claimId: `claim-last-${n}` });
    const again = await sliding(w, "limit-sell");
    await move(w, "(let go)", again.n, letGo(w.now, "unconfirmed-attempt"), { claimId: again.claimId });
    now = tick(w);
    meanwhile(w, "stampSearched", "spotOrder.updateMany", again.n, async (store, s) => {
      await store.move(id(s, again.n), aClaim(`claim-anew-${again.n}`), now);
      return store.move(id(s, again.n), letGo(now, "unconfirmed-attempt"), now, { claimId: `claim-anew-${again.n}` });
    });
    await both(w, "and one that was slid on and let go just before that is written", async (s) => {
      await s.store.stampSearched(id(s, again.n), now, 1);
      return s.store.get(id(s, again.n));
    });
    check("... has a story of its own, which stands", rowOf(w, again.n).fillAttempts === 2 && rowOf(w, again.n).attention !== null, rowOf(w, again.n));
  }

  // A stock's split, and what another request did a moment before it is
  // written: a second look saw it as well, a newer reading came, the owner
  // slid, or took the order down. Whichever was first, the figures are never
  // moved twice, nor under a slide that is on its way.
  for (const [what, first, stays] of [
    ["another look that saw the same split", (store: OrderStore, orderId: string) => store.putInShares(orderId, 8, { sharesPerToken: 16, levelUsd: 0.25, placedPriceUsd: 0.5, triggeredPriceUsd: 0.25 }, { priceUsd: 0.2, observedAt: now }, now), "TRIGGERED at 0.25"],
    ["a newer reading", (store: OrderStore, orderId: string) => store.stampChecked([orderId], now, { priceUsd: 0.4, observedAt: now + 1 }), "TRIGGERED at 0.5"],
    ["a slide", (store: OrderStore, orderId: string) => store.move(orderId, aClaim("claim-at-a-split"), now), "FILLING at 0.5"],
    ["its owner, who took it down", (store: OrderStore, orderId: string) => store.move(orderId, { type: "cancel", reason: "user" }, now, { userId: U1 }), "CANCELLED at 0.5"],
  ] as const) {
    const n = await ready(w, "limit-buy", U1, NVDA);
    now = tick(w);
    const cut = meanwhile(w, "putInShares", "spotOrder.updateMany", n, (store, s) => first(store, id(s, n)));
    const put = await both(w, `a split written just after ${what}`, async (s) => (await s.store.putInShares(id(s, n), 8, { sharesPerToken: 16, levelUsd: 0.25, placedPriceUsd: 0.5, triggeredPriceUsd: 0.25 }, { priceUsd: 0.2, observedAt: now }, now)) ?? false);
    check(`... changes nothing (${what})`, put === false && asLeft(w, cut) && `${String(rowOf(w, n).status)} at ${String(rowOf(w, n).levelUsd)}` === stays, [put, rowOf(w, n).status, String(rowOf(w, n).levelUsd)]);
    if (rowOf(w, n).status === "FILLING") await move(w, "(let go)", n, letGo(w.now, null), { claimId: "claim-at-a-split" });
    if (rowOf(w, n).status !== "CANCELLED") await move(w, "(and taken down)", n, { type: "cancel", reason: "user" }, { userId: U1 });
  }

  // The partner itself comes, or is changed for another, while its stop is
  // being proved: after the fill read its order and before it has the lock.
  // The link is on the stop by the time it is written, and is read then.
  {
    const asset: Asset = { ...MEME, address: "LatePartner1" };
    const { n: sl, claimId } = await sliding(w, "stop-loss", U1, asset);
    const key = `${U1}:late-partner`;
    now = tick(w);
    const args: PlaceArgs = { order: askedBy(now, newOrder(U1, asset, "take-profit")), idempotencyKey: key, caps: ROOMY, scope: SCOPE, now };
    meanwhile(w, "move", "lock", sl, async (store, s) => register(s, await store.place(args)));
    out = await move(w, "a take profit placed while its stop is being proved is cancelled with it, never missed", sl, proof("sig:late-partner", w), { claimId });
    check("the two were linked, and the fill saw it", out.ok === true && out.cancelledPartners?.length === 1 && out.order?.linkId !== null && out.cancelledPartners[0].linkId === out.order?.linkId, out);
  }
  {
    const { tp, sl, claimId, asset } = await pair(w);
    now = tick(w);
    const args: PlaceArgs = { order: askedBy(now, newOrder(U1, asset, "take-profit", { levelUsd: 7 })), idempotencyKey: `${U1}:changed-partner`, caps: ROOMY, scope: SCOPE, now };
    meanwhile(w, "move", "lock", sl, async (store, s) => register(s, await store.place(args)));
    out = await move(w, "a take profit changed for another while its stop is being proved: it is the new one that is cancelled", sl, proof("sig:changed-partner", w), { claimId });
    check("the new one, once; the old one had been replaced", out.cancelledPartners?.length === 1 && out.cancelledPartners[0].levelUsd === 7 && rowOf(w, tp).closeReason === "replaced", out);
  }

  await reckon(w, "the races");
}

// ── B3. placements side by side ──

async function placements(): Promise<void> {
  const w = world();
  const live = (user: string, scope = SCOPE, asset?: Asset): number => liveFor(w, user, scope, asset).length;
  /** Another request that places an order: registered on its side as it is
   *  made, for the calls that follow name orders by their turn. */
  const placing =
    (args: PlaceArgs): Act =>
    async (store, s) => {
      const out = await store.place(args);
      register(s, out);
      return out;
    };
  const request = (draft: Draft, key: string, caps = ROOMY, scope = scopeFor(draft)): PlaceArgs => {
    const now = tick(w);
    return { order: askedBy(now, draft), idempotencyKey: key, caps, scope, now };
  };

  // The account's lock puts its placements in a line: whoever is second reads
  // everything after the first has committed. So the first is let in just
  // before the second's lock, and anything the second had read before that
  // would be stale.
  await place(w, "(one order here)", newOrder(U3, MEME, "limit-buy"));
  const TWO = { perUser: 2, limitsPerAsset: 1_000 };
  let cut = meanwhile(w, "place", "lock", null, placing(request(newOrder(U3, RH, "limit-sell"), `${U3}:first`, TWO)));
  let got = await place(w, "two placements at once and room for one: the second is refused", newOrder(U3, RH, "limit-buy"), { caps: TWO });
  check("as one too many", got.out.code === "TOO_MANY_ORDERS" && live(U3) === 2, got.out);
  wroteNothing(w, "and writes nothing", got.out, cut);

  cut = meanwhile(w, "place", "lock", null, placing(request(newOrder(U3, RH, "limit-sell"), `${U3}:second`, { perUser: 1_000, limitsPerAsset: 2 })));
  got = await place(w, "the same on one asset", newOrder(U3, RH, "limit-buy"), { caps: { perUser: 1_000, limitsPerAsset: 2 } });
  check("as one too many there", got.out.code === "TOO_MANY_ON_ASSET" && live(U3, SCOPE, RH) === 2, got.out);
  wroteNothing(w, "and writes nothing (2)", got.out, cut);

  // The first takes the last room there is. The second would only take its
  // place, which adds nothing.
  const FULL = { perUser: live(U3) + 1, limitsPerAsset: 2 };
  meanwhile(w, "place", "lock", null, placing(request(newOrder(U3, MEME, "take-profit"), `${U3}:tp-1`, FULL)));
  got = await place(w, "two take profits at once, the first in the last free place: the second takes its place", newOrder(U3, MEME, "take-profit", { levelUsd: 4 }), { caps: FULL });
  const standing = liveFor(w, U3, SCOPE, MEME).filter((o) => o.kind === "take-profit");
  check("there is one take profit, the second, and the caps are met and not passed", got.out.ok === true && got.out.replaced !== null && standing.length === 1 && standing[0].levelUsd === 4 && live(U3) === FULL.perUser, got.out);

  // One key, sent twice at once.
  cut = meanwhile(w, "place", "lock", null, placing(request(newOrder(U3, NVDA, "limit-buy"), `${U3}:twice`)));
  got = await place(w, "one key sent twice at once: the second is a replay of the first", newOrder(U3, NVDA, "limit-buy"), { key: `${U3}:twice` });
  check("and is told so", got.out.ok === true && got.out.replayed === true && got.out.replaced === null, got.out);
  wroteNothing(w, "and writes nothing (3)", got.out, cut);

  // At both caps, a take profit is replaced while something happens to the
  // one it replaces. The in-between is after that one was found and before
  // the orders are counted.
  const atCaps = () => ({ perUser: live(U3), limitsPerAsset: live(U3, SCOPE, MEME) });
  const tpNow = (): number => w.twin.all().findIndex((o) => o.userId === U3 && o.kind === "take-profit" && isLive(o.status) && onAsset(o, MEME));
  let old = tpNow();
  let now = tick(w);
  meanwhile(w, "place", "spotOrder.count", null, async (store, s) => {
    await store.move(id(s, old), { type: "trigger", priceUsd: 4, notify: true }, now);
    await store.stampChecked([id(s, old)], now, { priceUsd: 4, observedAt: now });
  });
  got = await place(w, "at both caps, a take profit that becomes ready while it is being replaced is replaced all the same", newOrder(U3, MEME, "take-profit", { levelUsd: 5 }), { caps: atCaps() });
  check("and is handed back as it stood at the end", got.out.ok === true && ordinalOf(got.out.replaced) === old && got.out.replaced?.triggeredAt === now && got.out.replaced.lastCheckedAt === now && got.out.replaced.closeReason === "replaced", got.out);

  old = tpNow();
  now = tick(w);
  meanwhile(w, "place", "lock", null, (store, s) => store.move(id(s, old), { type: "cancel", reason: "user" }, now, { userId: U3 }));
  got = await place(w, "at both caps, one its owner took down just now leaves nothing to replace, and the new one is placed", newOrder(U3, MEME, "take-profit", { levelUsd: 6 }), { caps: atCaps() });
  check("with nothing said to be replaced, and the old one its owner's to have closed", got.out.ok === true && got.out.replaced === null && rowOf(w, old).closeReason === "user" && linesOf(w, old, "cancelled").length === 1, got.out);

  old = tpNow();
  await move(w, "(it is ready to slide on)", old, { type: "trigger", priceUsd: 6, notify: false });
  now = tick(w);
  cut = meanwhile(w, "place", "spotOrder.count", null, (store, s) => store.move(id(s, old), aClaim("claim-old"), now, { userId: U3 }));
  got = await place(w, "at both caps, one its owner slid on just now cannot be replaced: the new one is refused", newOrder(U3, MEME, "take-profit", { levelUsd: 7 }), { caps: atCaps(), key: `${U3}:refused-key` });
  check("because a fill is in progress", got.out.code === "FILL_IN_PROGRESS" && rowOf(w, old).status === "FILLING", got.out);
  wroteNothing(w, "and nothing of the refused placement is kept: no order, no key, no line", got.out, cut);
  // The same, one statement later: after the counts, at the very write that
  // takes the old one down.
  const later = await ready(w, "stop-loss", U3, RH);
  now = tick(w);
  cut = meanwhile(w, "place", "spotOrder.updateMany", null, (store, s) => store.move(id(s, later), aClaim("claim-later"), now, { userId: U3 }));
  got = await place(w, "the same at the write that would take it down", newOrder(U3, RH, "stop-loss", { levelUsd: 0.4 }));
  check("refused by the same name", got.out.code === "FILL_IN_PROGRESS" && rowOf(w, later).status === "FILLING", got.out);
  wroteNothing(w, "with nothing kept", got.out, cut);

  // A limit order that is being CHANGED, and something happens to the one it
  // names. Before the lock: whatever happened, it is seen. After it, and after
  // that one was read (the count): its end date came, and there is
  // nothing to replace; or its owner slid on it, and it cannot be. (Taken down
  // it can only be before: `inLine`.)
  const named = async (kind: OrderKind, during: (n: number, claimId: string) => MoveInput, op: string, skip: number, label: string, from: "ready" | "sliding" = "ready") => {
    const it = from === "ready" ? { n: await ready(w, kind, U3, MEME), claimId: `claim-named-${(w.keys += 1)}` } : await sliding(w, kind, U3, MEME);
    const then = tick(w);
    const input = during(it.n, it.claimId);
    const it2 = meanwhile(w, "place", op, null, (store, s) => store.move(id(s, it.n), input, then, from === "sliding" ? { claimId: it.claimId } : { userId: U3 }), skip);
    const out = await place(w, label, newOrder(U3, MEME, kind, { levelUsd: kind === "limit-buy" ? 0.41 : 2.4 }), { replaces: [it.n], key: `${U3}:named-${it.n}` });
    return { ...out, was: it.n, cut: it2 };
  };
  let change = await named("limit-buy", () => ({ type: "expire" }), "spotOrder.count", 0, "a limit buy whose end date comes as it is being changed: the new one is placed");
  check("in nobody's place", change.out.ok === true && change.out.replaced === null && rowOf(w, change.was).status === "EXPIRED", change.out);
  change = await named("limit-buy", () => ({ type: "cancel", reason: "user" }), "lock", 0, "one that is taken down in the moment it is changed: so it is");
  check("in nobody's place either", change.out.ok === true && change.out.replaced === null && rowOf(w, change.was).closeReason === "user", change.out);
  change = await named("limit-buy", () => ({ type: "cancel", reason: "user", askedAt: w.now + 10_000 }), "lock", 0, "one that is taken down after the change was asked for, and before it has the lock: the new one is refused");
  check("for its owner has asked for something else since", change.out.code === "CHANGED_SINCE" && rowOf(w, change.was).closeReason === "user", change.out);
  wroteNothing(w, "and nothing of the older request is kept", change.out, change.cut);
  change = await named("limit-sell", (_, claimId) => aClaim(claimId), "spotOrder.count", 0, "a limit sell that is slid on as it is being changed: the new one is refused");
  check("for its trade may be on its way", change.out.code === "FILL_IN_PROGRESS" && rowOf(w, change.was).status === "FILLING", change.out);
  wroteNothing(w, "and nothing of the change is kept", change.out, change.cut);
  change = await named("limit-buy", (_, claimId) => aClaim(claimId), "spotOrder.updateMany", 0, "the same at the write that would take it down");
  check("refused by the same name (named)", change.out.code === "FILL_IN_PROGRESS" && rowOf(w, change.was).status === "FILLING", change.out);
  wroteNothing(w, "with nothing kept (named)", change.out, change.cut);
  change = await named("limit-buy", () => proof("sig:just-before", w), "lock", 0, "a limit buy that fills just before the change has the lock: the new one is refused", "sliding");
  check("for it has traded", change.out.code === "ALREADY_FILLED" && rowOf(w, change.was).status === "FILLED", change.out);
  wroteNothing(w, "and nothing of it is kept", change.out, change.cut);
  change = await named("limit-buy", () => letGo(w.now, null, false), "lock", 0, "one whose slide is let go just before that is replaced", "sliding");
  check("so it is", change.out.ok === true && ordinalOf(change.out.replaced) === change.was, change.out);

  // ── Another network ──
  // The account is at its cap on the other deployment, and one more order is
  // placed there just as one is placed here. The caps here count what this
  // deployment lists.
  for (const kind of ["limit-buy", "limit-sell"] as const) await place(w, `(a ${kind} on the other network)`, newOrder(U2, MEME_MAIN, kind));
  meanwhile(w, "place", "lock", null, placing(request(newOrder(U2, RH_MAIN, "limit-buy"), `${U2}:there`, { perUser: 3, limitsPerAsset: 2 })));
  got = await place(w, "an account at its cap on another network places its first order here", newOrder(U2, MEME, "limit-buy"), { caps: { perUser: 1, limitsPerAsset: 1 } });
  check("three there, one here", got.out.ok === true && live(U2, OTHER_SCOPE) === 3 && live(U2) === 1, got.out);
  got = await place(w, "and its second here is one too many here", newOrder(U2, MEME, "limit-sell"), { caps: { perUser: 1, limitsPerAsset: 1 } });
  check("counted here only", got.out.code === "TOO_MANY_ORDERS", got.out);
  await place(w, "(a stock, placed through this deployment)", newOrder(U2, NVDA, "limit-buy"));
  got = await place(w, "a stock is counted on both", newOrder(U2, RH_MAIN, "limit-sell"), { caps: { perUser: 4, limitsPerAsset: 1_000 } });
  check("three of the other network's, and the stock", got.out.code === "TOO_MANY_ORDERS" && live(U2, OTHER_SCOPE) === 4 && live(U2) === 2, got.out);
  const exits = await place(w, "(a take profit on the other network)", newOrder(U2, MEME_MAIN, "take-profit"));
  got = await place(w, "a take profit here is not the one on the other network's to replace", newOrder(U2, MEME, "take-profit"));
  check("both stand, unlinked", got.out.replaced === null && got.out.order?.linkId === null && rowOf(w, exits.n).status === "OPEN", got.out);

  // A stop fills just before its take profit's placement has the lock: the
  // pair is over, and the new one stands by itself.
  const asset: Asset = { ...MEME, address: "TooLate1" };
  const { n: stop, claimId } = await sliding(w, "stop-loss", U1, asset);
  now = tick(w);
  const done = proof("sig:too-late", w);
  meanwhile(w, "place", "lock", null, (store, s) => store.move(id(s, stop), done, now, { claimId }));
  got = await place(w, "a take profit placed just after its stop filled has no partner", newOrder(U1, asset, "take-profit"));
  check("it stands alone, and nothing cancels it", got.out.ok === true && got.out.order?.linkId === null && rowOf(w, stop).status === "FILLED", got.out);

  await reckon(w, "the placements");
}

/**
 * What the account's lock is for, asked straight. A placement, a fill and a
 * slide let go each read something about a SET of the account's orders that a
 * second one of the three, or a cancel, could change under it. So from the
 * moment one of the four has the lock until it commits, whichever of them
 * comes next for the same account has to wait, at every statement there is;
 * and another account's is never held up.
 *
 * (The stand-in runs one thing at a time. A call that would wait is stopped
 * where it would, and that is written down: which is what is asked for.)
 */
async function inLine(): Promise<void> {
  type Mine = { tp: string; sl: string };
  const CALLS: [string, (store: OrderStore, user: string, which: string, now: number) => Promise<{ ok: boolean }>][] = [
    ["a placement", (store, user, which, now) => store.place({ order: askedBy(now, newOrder(user, RH, "limit-buy")), idempotencyKey: `${user}:in-line-${which}`, caps: ROOMY, scope: SCOPE, now })],
    ["a fill", (store, _user, which, now) => store.move(which, { type: "fill", ref: `sig:${which}`, at: now, priceUsd: 1, tokensRaw: 1n, quoteRaw: 1n, tokens: null, usd: null, wallet: null }, now, { claimId: `claim-${which}` })],
    ["a slide let go", (store, _user, which, now) => store.move(which, letGo(now, null, true), now, { claimId: `claim-${which}`, reportedAt: null })],
    ["a cancel", (store, user, which, now) => store.move(which, { type: "cancel", reason: "user" }, now, { userId: user })],
  ];
  /** (What is cancelled is an order that waits. The others are mid-slide.) */
  const made = async (first: string, second = ""): Promise<{ w: World; mine: Mine; theirs: Mine }> => {
    const w = world();
    const both = async (user: string): Promise<Mine> => {
      const tp = (await put(w, newOrder(user, MEME, "take-profit"))).id;
      const sl = (await put(w, newOrder(user, MEME, "stop-loss"))).id;
      if (first !== "a cancel") await slide(w, tp, `claim-${tp}`);
      if (second !== "a cancel") await slide(w, sl, `claim-${sl}`);
      return { tp, sl };
    };
    return { w, mine: await both(U1), theirs: await both(U2) };
  };
  const WAITED = "not modelled: a wait for an account lock another open transaction holds";
  for (const [what, first] of CALLS) {
    // How long this one has the lock for, in statements.
    const plain = await made(what);
    await first(plain.w.database.store, U1, plain.mine.tp, tick(plain.w));
    const log = plain.w.db.transactions[plain.w.db.transactions.length - 1].log;
    const locked = log.findIndex((s) => s.startsWith("lock "));
    for (const [comes, second] of CALLS) {
      const wrong: unknown[] = [];
      for (let k = locked + 1; k < log.length; k += 1) {
        const { w, mine, theirs } = await made(what, comes);
        const now = tick(w);
        let stopped = false;
        let past = false;
        w.db.between("*", async () => {
          stopped = await rejects(() => second(w.other, U1, mine.sl, now));
          past = (await second(w.other, U2, theirs.sl, now)).ok;
        }, k);
        const done = await first(w.database.store, U1, mine.tp, now);
        const waits = w.db.problems.splice(0);
        // Made again once the first is done, it has its turn. (A fill that came
        // first has cancelled nothing here: the other half is mid-slide. Only
        // where it waits, and that is all a cancel is for, has it gone.)
        const after = await second(w.other, U1, mine.sl, tick(w));
        const gone = what === "a fill" && comes === "a cancel";
        if (!done.ok || !stopped || !past || !same(waits, [WAITED]) || after.ok === gone || w.db.problems.length > 0) wrong.push({ statement: k, done: done.ok, stopped, past, waits, after: after.ok, problems: w.db.problems });
      }
      check(`while ${what} has its account's lock, ${comes} for that account waits and another account's does not, at each of its ${log.length - locked - 1} statements`, locked > 0 && log.length - locked > 3 && wrong.length === 0, wrong.slice(0, 2));
    }
  }
}

// ── B4. a walk over the watcher's pages ──

/**
 * One look by the watcher, the way the service makes it: page after page,
 * each after the last order of the one before, until a page comes short. Other
 * requests commit between the pages. Whatever they do, an order that was live
 * the whole time is met exactly once, and no order is met twice: one met never
 * is a stop nobody is watching.
 */
async function walk(w: World, label: string, size: number, between: (page: number, met: ReadonlySet<number>) => Promise<void>, alike: boolean): Promise<number> {
  const standing = (): number[] => w.twin.all().flatMap((o, n) => (isLive(o.status) && ours(o, SCOPE) ? [n] : []));
  const before = standing();
  const placedBefore = w.twin.all().length;
  const sides = [w.reference, w.database].map((side) => ({ side, pages: [] as number[][], after: null as string | null, over: false, inOrder: true }));
  let page = 0;
  for (; sides.some((s) => !s.over) && page < 1_000; page += 1) {
    for (const s of sides) {
      if (s.over) continue;
      const got = await s.side.store.listLive(size, SCOPE, s.after);
      for (const o of got) {
        if (s.after !== null && !(o.id > s.after)) s.inOrder = false;
        s.after = o.id;
      }
      s.pages.push(got.map((o) => s.side.ids.indexOf(o.id)));
      s.over = got.length < size;
    }
    await between(page, new Set(sides[1].pages.flat()));
  }
  const after = new Set(standing());
  const through = before.filter((n) => after.has(n));
  for (const s of sides) {
    const met = s.pages.flat();
    const missed = through.filter((n) => !met.includes(n));
    const again = met.filter((n, i) => met.indexOf(n) !== i);
    // Ended before the walk began, or another network's.
    const strange = met.filter((n) => n < placedBefore && !before.includes(n));
    check(
      `${label}: on the ${s.side.label}, all ${through.length} orders that were live throughout were met, each once, in the order of their ids`,
      s.over && s.inOrder && missed.length === 0 && again.length === 0 && strange.length === 0,
      { missed, again, strange, pages: s.pages }
    );
  }
  if (alike) check(`${label}: the two stores gave the same pages`, same(sides[0].pages, sides[1].pages), sides.map((s) => s.pages));
  return page;
}

async function walks(): Promise<void> {
  for (const [ids, how] of [
    [null, "ids that rise as orders are placed"],
    // As two servers' would, a little: what is placed during the walk can
    // come before where the walk has got to, or after it.
    [(n: number) => `c${((n * 1_103_515_245) % 2_147_483_648).toString(36).padStart(6, "0")}`, "ids in no order at all"],
  ] as const) {
    const w = world();
    if (ids) w.db.orderId = ids;
    const placed: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const user = i % 2 === 0 ? U1 : U2;
      placed.push((await place(w, "(an order to walk past)", newOrder(user, i % 3 === 0 ? NVDA : i % 3 === 1 ? MEME : RH, "limit-buy"))).n);
      placed.push((await place(w, "(and another)", newOrder(user, { ...MEME, address: `Walk${i}` }, "take-profit"))).n);
      const elsewhere = await place(w, "(one of the other network's)", newOrder(user, i % 2 === 0 ? MEME_MAIN : RH_MAIN, "limit-sell"));
      const over = await place(w, "(one that ends before the walk)", newOrder(user, MEME, "limit-sell"));
      await move(w, "(its owner takes it down)", over.n, { type: "cancel", reason: "user" }, { userId: user });
      check("(neither is the walk's to meet)", elsewhere.out.ok === true && rowOf(w, over.n).status === "CANCELLED");
    }

    const SIZE = 3;
    const during: number[] = [];
    let ended = 0;
    const pages = await walk(
      w,
      `a walk by ${SIZE}s, with ${how}`,
      SIZE,
      async (page, met) => {
        if (page > 5) return;
        const now = tick(w);
        const live = placed.filter((n) => LIVE_ROWS.includes(rowOf(w, n).status as string));
        const toCome = live.filter((n) => !met.has(n));
        // The look stamps what it has just met, and an owner's open page has
        // two more looked at that the walk has not come to.
        const stamped = [...met, ...toCome.slice(0, 2)];
        await both(w, "(a look is stamped)", (s) => s.store.stampChecked(stamped.map((n) => id(s, n)), now, { priceUsd: 1, observedAt: now }));
        // One it has met is cancelled, and one it has yet to meet; another
        // that it has yet to meet becomes ready, and is slid on.
        for (const n of [live.find((m) => met.has(m)), toCome[toCome.length - 1]]) {
          if (page % 2 !== 0 || n === undefined) continue;
          if ((await move(w, "(one is cancelled)", n, { type: "cancel", reason: "user" })).ok) ended += 1;
        }
        if (toCome.length > 2) {
          await move(w, "(one becomes ready)", toCome[1], { type: "trigger", priceUsd: 1, notify: false });
          await move(w, "(and is slid on)", toCome[1], aClaim(`claim-walk-${page}`));
        }
        // Two are placed, and a take profit is changed for another.
        for (const kind of ["limit-buy", "limit-sell"] as const) during.push((await place(w, "(one is placed)", newOrder(U1, MEME, kind))).n);
        const tp = live.find((n) => w.twin.all()[n].kind === "take-profit" && w.twin.all()[n].status === "open");
        if (tp !== undefined) {
          const was = w.twin.all()[tp];
          during.push((await place(w, "(a take profit is changed)", { ...newOrder(was.userId, MEME, "take-profit", { levelUsd: 9 }), address: was.address })).n);
        }
      },
      ids === null
    );
    check(`(it took several pages, and orders came and went between them, with ${how})`, pages >= 5 && during.length > 8 && ended > 3, { pages, placed: during.length, ended });
    const given = w.db.orders.map((o) => o.id);
    check(`(and they were: ${how})`, same(given, [...given].sort()) === (ids === null) && new Set(given).size === given.length, given.slice(0, 5));
    await reckon(w, `the walk, with ${how}`);
  }
}

// ── B5. whichever statement fails, and whoever reads meanwhile ──

/** An order placed on the database's side alone, for what only that side has
 *  to hold. */
async function put(w: World, draft: Draft, key = `${draft.userId}:put-${(w.keys += 1)}`): Promise<OrderRecord> {
  const now = tick(w);
  const out = await w.database.store.place({ order: askedBy(now, draft), idempotencyKey: key, caps: ROOMY, scope: scopeFor(draft), now });
  if (!out.ok) throw new Error(`the check could not place an order: ${out.code}`);
  return out.order;
}
/** And brought to where a slide holds it. */
async function slide(w: World, orderId: string, claimId: string): Promise<void> {
  const ready = await w.database.store.move(orderId, TRIGGER, tick(w));
  const held = await w.database.store.move(orderId, aClaim(claimId), tick(w));
  if (!ready.ok || !held.ok) throw new Error("the check could not bring an order to its slide");
}

/**
 * What goes with a call goes with it whole. Every call the store makes is made
 * again and again, each time with the next of its statements failing: the call
 * must fail, leave the tables as they were, and go through when it is made
 * once more. And again with a reader at each statement: until the call is
 * committed the reader sees every order as it was.
 */
async function allOrNothing(): Promise<void> {
  type Scene = (w: World) => Promise<() => Promise<unknown>>;
  /** `ready`: what has to be there first. `call`: the one under test. */
  const scene =
    <T>(first: (w: World) => Promise<T>, call: (store: OrderStore, made: T, now: number) => Promise<unknown>): Scene =>
    async (w) => {
      const made = await first(w);
      const now = tick(w);
      return () => call(w.database.store, made, now);
    };
  const anOrder = async (w: World): Promise<string> => (await put(w, newOrder(U1, MEME, "limit-buy"))).id;
  const aSlide = async (w: World): Promise<string> => {
    const orderId = await anOrder(w);
    await slide(w, orderId, "claim");
    return orderId;
  };
  const aPair = async (w: World): Promise<{ tp: string; sl: string }> => {
    const tp = (await put(w, newOrder(U1, MEME, "take-profit"))).id;
    const sl = (await put(w, newOrder(U1, MEME, "stop-loss"))).id;
    return { tp, sl };
  };
  /** A buy that has filled, and the two exits it started. */
  const aHeld = async (w: World, name: string): Promise<{ buy: string; exits: string[] }> => {
    const buy = (await put(w, newOrder(U1, MEME, "limit-buy", { tpPct: 50, slPct: -20 }))).id;
    await slide(w, buy, `claim-buy-${name}`);
    const now = tick(w);
    const out = await w.database.store.move(buy, { type: "fill", ref: `sig:buy-${name}`, at: now - 500, priceUsd: 0.5, tokensRaw: 1n, quoteRaw: 1n, tokens: 7, usd: 3.5, wallet: "w1" }, now, { claimId: `claim-buy-${name}` });
    if (!out.ok || out.startedExits.length !== 2) throw new Error("the check could not fill a buy that carries exits");
    return { buy, exits: out.startedExits.map((o) => o.id) };
  };
  const HERE: CoinPlace = { userId: U1, chain: "solana", network: "devnet", wallet: "w1" };
  const placing = (kind: OrderKind) => (store: OrderStore, _made: unknown, now: number) =>
    store.place({ order: askedBy(now, newOrder(U1, MEME, kind, { levelUsd: 0.75 })), idempotencyKey: `${U1}:under-test`, caps: ROOMY, scope: SCOPE, now });

  const SCENES: [string, Scene][] = [
    ["an order becoming ready, with its bell", scene(anOrder, (store, o, now) => store.move(o, { type: "trigger", priceUsd: 0.5, notify: true }, now))],
    ["a slide", scene(async (w) => {
      const orderId = await anOrder(w);
      await w.database.store.move(orderId, TRIGGER, tick(w));
      return orderId;
    }, (store, o, now) => store.move(o, aClaim("claim"), now, { userId: U1 }))],
    ["a slide let go", scene(aSlide, (store, o, now) => store.move(o, letGo(now, "unconfirmed-attempt"), now, { claimId: "claim", reportedAt: null }))],
    ["a slide let go by the server, with its bell", scene(aSlide, (store, o, now) => store.move(o, letGo(now, "unconfirmed-attempt", true), now, { claimId: "claim", reportedAt: null }))],
    ["a slide taken back", scene(async (w) => {
      const orderId = await aSlide(w);
      await w.database.store.move(orderId, letGo(w.now, "unconfirmed-attempt"), tick(w));
      return orderId;
    }, (store, o, now) => store.move(o, { type: "recover", claimId: "claim-back", ref: "sig:late" }, now, { userId: U1 }))],
    ["a fill, with its partner taken down", scene(async (w) => {
      const { sl } = await aPair(w);
      await slide(w, sl, "claim");
      return sl;
    }, (store, sl, now) => store.move(sl, { type: "fill", ref: "sig:x", at: now, priceUsd: 0.5, tokensRaw: 1n, quoteRaw: 1n, tokens: null, usd: null, wallet: null }, now, { claimId: "claim" }))],
    ["a limit buy's fill, with the two exits it carried", scene(async (w) => {
      const buy = (await put(w, newOrder(U1, MEME, "limit-buy", { tpPct: 50, slPct: -20 }))).id;
      await slide(w, buy, "claim");
      return buy;
    }, (store, buy, now) => store.move(buy, { type: "fill", ref: "sig:x", at: now, priceUsd: 0.5, tokensRaw: 1n, quoteRaw: 1n, tokens: 7, usd: null, wallet: "w1" }, now, { claimId: "claim" }))],
    ["an exit's fill, which ends its buy and its partner", scene(async (w) => {
      const { exits } = await aHeld(w, "1");
      await slide(w, exits[0], "claim");
      return exits[0];
    }, (store, exit, now) => store.move(exit, { type: "fill", ref: "sig:x", at: now, priceUsd: 0.5, tokensRaw: 1n, quoteRaw: 1n, tokens: 7, usd: null, wallet: "w1" }, now, { claimId: "claim" }))],
    ["a sale of everything, which ends two buys", scene(async (w) => {
      await aHeld(w, "1");
      await aHeld(w, "2");
      const sale = (await put(w, newOrder(U1, MEME, "limit-sell", { sizePct: 100 }))).id;
      await slide(w, sale, "claim");
      return sale;
    }, (store, sale, now) => store.move(sale, { type: "fill", ref: "sig:x", at: now, priceUsd: 0.5, tokensRaw: 1n, quoteRaw: 1n, tokens: 7, usd: null, wallet: "w1", soldAll: true }, now, { claimId: "claim" }))],
    ["a buy's fill, once what it brought in was sold", scene(async (w) => {
      const buy = (await put(w, newOrder(U1, MEME, "limit-buy", { tpPct: 50, slPct: -20 }))).id;
      await slide(w, buy, "claim");
      const sale = (await put(w, newOrder(U1, MEME, "limit-sell", { sizePct: 100 }))).id;
      await slide(w, sale, "claim-of-the-sale");
      const now = tick(w);
      await w.database.store.move(sale, { ...proof("sig:the-sale", w), at: now + 60_000, soldAll: true }, now, { claimId: "claim-of-the-sale" });
      return buy;
    }, (store, buy, now) => store.move(buy, { type: "fill", ref: "sig:x", at: now - 500, priceUsd: 0.5, tokensRaw: 1n, quoteRaw: 1n, tokens: 7, usd: null, wallet: "w1" }, now, { claimId: "claim" }))],
    ["a buy put away, one of its exits mid-slide", scene(async (w) => {
      const { buy, exits } = await aHeld(w, "1");
      await slide(w, exits[1], "claim");
      return buy;
    }, (store, buy, now) => store.putAway(buy, U1, now))],
    ["a fill given up on, with its bell", scene(aSlide, (store, o, now) => store.move(o, { type: "fail", reason: "unconfirmed", endedAt: now }, now, { claimId: "claim", reportedAt: null }))],
    ["an order handed back to its owner, with its bell", scene(async (w) => {
      const orderId = await anOrder(w);
      await w.database.store.move(orderId, TRIGGER, tick(w));
      return orderId;
    }, (store, o, now) => store.move(o, { type: "hand-back", executor: "handed", notify: true, why: "it holds too little" }, now, { triggerCount: 1, notifiedAt: null }))],
    ["two orders that somebody else fills from now on", scene(aPair, async (store, { tp, sl }, now) => (await store.handTo(U1, [tp, sl], "notify", "signer", now)) === 2)],
    ["an order taken down", scene(anOrder, (store, o, now) => store.move(o, { type: "cancel", reason: "user" }, now, { userId: U1 }))],
    ["a placement", scene(async () => null, placing("limit-buy"))],
    ["a placement that takes another's place", scene(aPair, placing("take-profit"))],
    ["a placement that links a pair", scene(async (w) => (await put(w, newOrder(U1, MEME, "stop-loss"))).id, placing("take-profit"))],
    ["a report kept", scene(aSlide, (store, o, now) => store.keepReport(o, "claim", "sig:said", now))],
    ["a first sighting", scene(anOrder, (store, o, now) => store.setPending(o, now, 0.5, now))],
    ["a sighting dropped", scene(async (w) => {
      const orderId = await anOrder(w);
      await w.database.store.setPending(orderId, w.now, 0.5, tick(w));
      return orderId;
    }, (store, o, now) => store.clearPending([o], now, now))],
    ["a look stamped", scene(anOrder, (store, o, now) => store.stampChecked([o], now, { priceUsd: 1, observedAt: now }))],
    ["a stock's split", scene(async (w) => (await put(w, newOrder(U1, NVDA, "limit-buy"))).id, (store, o, now) => store.putInShares(o, 8, { sharesPerToken: 16, levelUsd: 0.25, placedPriceUsd: 0.5, triggeredPriceUsd: null }, { priceUsd: 0.3, observedAt: now }, now))],
    ["a look for a slide's trade stamped", scene(anOrder, (store, o, now) => store.stampSearched(o, now))],
    ["... and one that found that there was none", scene(async (w) => {
      const orderId = await aSlide(w);
      await w.database.store.move(orderId, letGo(w.now, "unconfirmed-attempt"), tick(w));
      return orderId;
    }, (store, o, now) => store.stampSearched(o, now, 1))],
    ["a line of history", scene(anOrder, (store, o, now) => store.note(o, "reported", "said", now))],
    ["a buy in another's place, with what that one left in its wallet's book", scene(async (w) => {
      await w.database.store.keepBook(HERE, { turn: 0, rest: 9n, booked: [] }, tick(w));
      return (await put(w, newOrder(U1, MEME, "limit-buy", { swappedRaw: 100n }))).id;
    }, (store, old, now) => store.place({ order: askedBy(now, newOrder(U1, MEME, "limit-buy", { swappedRaw: 5n })), idempotencyKey: `${U1}:under-test`, replaces: [old], coin: { place: HERE, change: { turn: 1, rest: 104n, booked: [old] } }, caps: ROOMY, scope: SCOPE, now }))],
    ["a book's first page, with what an order left, and a swap back that begins", scene(async (w) => {
      const old = (await put(w, newOrder(U1, MEME, "limit-buy", { swappedRaw: 100n }))).id;
      await w.database.store.move(old, { type: "cancel", reason: "user" }, tick(w));
      return old;
    }, (store, old, now) => store.keepBook(HERE, { turn: 0, rest: 1n, booked: [old], begins: { back: true, units: 99n, needs: null, askKey: null } }, now))],
    ["what came of two swaps, told", scene(async (w) => {
      const begun: string[] = [];
      for (const [turn, back] of [[0, false], [1, true]] as const) {
        const swap = await w.database.store.keepBook(HERE, { turn, rest: 5n, booked: [], begins: { back, units: 3n, needs: null, askKey: null } }, tick(w));
        if (!swap) throw new Error("the check could not begin a swap");
        begun.push(swap.key);
      }
      return begun;
    }, async (store, begun, now) => {
      await store.endSwaps(U1, begun.map((key) => ({ key, units: 2n })), now);
    })],
  ];
  const seenByAnother = async (w: World): Promise<string> => print([await w.other.listForUser(U1, { scope: SCOPE, limit: 100 }), await w.other.listBooks(U1, SCOPE, w.now)]);

  let tried = 0;
  for (const [what, make] of SCENES) {
    const once = world();
    const call = await make(once);
    const was = once.db.dump();
    const [from, transactions] = [once.db.statements, once.db.transactions.length];
    const done = await call();
    const count = once.db.statements - from;
    const inOne = once.db.transactions.length - transactions === 1;
    check(`${what}: made whole, it is done, ${inOne ? "in one transaction" : "in one statement"}`, !saidNo(done) && once.db.dump() !== was && (inOne || count === 1), { done, count });

    const kept: number[] = [];
    const stuck: number[] = [];
    const half: number[] = [];
    for (let k = 0; k < count; k += 1) {
      tried += 1;
      const w = world();
      const again = await make(w);
      const before = w.db.dump();
      w.db.breakAfter(k);
      if (!(await rejects(again)) || w.db.dump() !== before) kept.push(k);
      const second = await again().catch(() => false);
      if (saidNo(second) || w.db.dump() === before || w.db.problems.length > 0) stuck.push(k);
      if (!inOne) continue;
      const r = world();
      const watched = await make(r);
      const standing = await seenByAnother(r);
      let seen = "";
      r.db.between("*", async () => void (seen = await seenByAnother(r)), k);
      await watched();
      if (seen !== standing || (await seenByAnother(r)) === standing || r.db.problems.length > 0) half.push(k);
    }
    check(`${what}: whichever of its ${count} statements fails, it fails, and nothing of it is kept`, kept.length === 0, kept);
    check(`${what}: made once more after that, it goes through`, stuck.length === 0, stuck);
    if (inOne) check(`${what}: another request sees every order as it was until it is done, and then all of it`, half.length === 0, half);
  }
  check(`(statements made to fail, one at a time: ${tried})`, tried > 60, tried);
}

// ── B6. what only the database store has to hold ──

async function databaseOnly(): Promise<void> {
  const w = world();
  const store = w.database.store;

  // The bell cannot be written (its type has not been applied): the order
  // must not become ready, nor end unconfirmed, with nobody told.
  const a = await put(w, newOrder(U1, MEME, "limit-buy"), `${U1}:bell`);
  w.db.bellRefuses = true;
  let before = w.db.dump();
  check("a bell row that cannot be written stops the move", await rejects(() => store.move(a.id, { type: "trigger", priceUsd: 0.5, notify: true }, tick(w))));
  check("and undoes it whole: still waiting, never ready, no line, no bell", w.db.dump() === before && w.db.row(a.id)?.status === "OPEN" && w.db.bells.length === 0);
  const quiet = await store.move(a.id, { type: "trigger", priceUsd: 0.5, notify: false }, tick(w));
  check("a move that tells nobody does not need the bell", quiet.ok && quiet.notificationId === null);
  await store.move(a.id, aClaim("claim-bell"), tick(w));
  before = w.db.dump();
  for (const [what, input] of [
    ["given up on", { type: "fail", reason: "unconfirmed", endedAt: w.now }],
    ["let go by the server", letGo(w.now, "unconfirmed-attempt", true)],
  ] as [string, MoveInput][]) {
    check(
      `nor can a slide be ${what} in silence: it stays mid-fill until its owner can be told`,
      (await rejects(() => store.move(a.id, input, tick(w), { claimId: "claim-bell" }))) && w.db.dump() === before && w.db.row(a.id)?.status === "FILLING"
    );
  }
  w.db.bellRefuses = false;
  await store.move(a.id, letGo(w.now), tick(w), { claimId: "claim-bell" });
  await store.move(a.id, { type: "rearm" }, tick(w));
  const told = await store.move(a.id, { type: "trigger", priceUsd: 0.5, notify: true }, tick(w));
  const bellOf = (orderId: string, type: string): boolean => {
    const lines = w.db.events.filter((e) => e.orderId === orderId && e.type === type && e.notificationId !== null);
    const bell = w.db.bells.find((b) => b.id === lines[0]?.notificationId);
    return lines.length === 1 && !!bell && bell.recipientId === U1 && bell.actorId === U1 && bell.type === "SPOT_ORDER";
  };
  check("with the bell there: one row, to the owner from the owner, named by the move's own line", told.ok && told.notificationId === w.db.bells[0]?.id && w.db.bells.length === 1 && bellOf(a.id, "triggered"));
  await store.move(a.id, aClaim("claim-bell-2"), tick(w));
  const freed = await store.move(a.id, letGo(w.now, "unconfirmed-attempt", true), tick(w), { claimId: "claim-bell-2" });
  check("and one for a slide the server let go, in the same way", freed.ok && freed.notificationId === w.db.bells[1]?.id && w.db.bells.length === 2 && bellOf(a.id, "released") && told.ok && freed.order.lastNotifiedAt === told.order.lastNotifiedAt);
  await store.move(a.id, aClaim("claim-bell-3"), tick(w));
  const ended = await store.move(a.id, { type: "fail", reason: "unconfirmed", endedAt: w.now }, tick(w), { claimId: "claim-bell-3" });
  check("and one for a fill given up on", ended.ok && ended.notificationId === w.db.bells[2]?.id && w.db.bells.length === 3 && bellOf(a.id, "failed"));

  // An order that fills by itself: its bell is the fill's own, or the one that
  // hands it back to its owner.
  const itself = await put(w, newOrder(U1, MEME, "limit-sell", { executor: "signer" }), `${U1}:itself`);
  await store.move(itself.id, TRIGGER, tick(w));
  w.db.bellRefuses = true;
  before = w.db.dump();
  const handed: MoveInput = { type: "hand-back", executor: "handed", notify: true, why: "it holds too little" };
  check("an order cannot be handed back in silence either", (await rejects(() => store.move(itself.id, handed, tick(w), { triggerCount: 1, notifiedAt: null }))) && w.db.dump() === before && w.db.row(itself.id)?.executor === "signer");
  await store.move(itself.id, aClaim("auto:1"), tick(w));
  before = w.db.dump();
  check("... nor filled in silence, with nobody there", (await rejects(() => store.move(itself.id, proof("sig:itself", w), tick(w), { claimId: "auto:1" }))) && w.db.dump() === before && w.db.row(itself.id)?.status === "FILLING");
  w.db.bellRefuses = false;
  const done = await store.move(itself.id, proof("sig:itself", w), tick(w), { claimId: "auto:1" });
  check("with the bell there, the fill of one that nobody slid for tells its owner", done.ok && done.notificationId === w.db.bells[3]?.id && w.db.bells.length === 4 && bellOf(itself.id, "filled"));

  // An absurd reading must not undo the write it rides on. The stand-in
  // raises PostgreSQL's overflow if the figure is ever sent.
  const b = await put(w, newOrder(U1, RH, "limit-buy", { placedPriceUsd: 2e12 }), `${U1}:absurd`);
  check("an order placed against an absurd price is still placed, its placed price held to the column", b.placedPriceUsd === 1e12 && (w.db.row(b.id)?.placedPriceUsd as Decimal).toFixed() === "999999999999.999999999999999999", b.placedPriceUsd);
  const tiny = await put(w, newOrder(U1, RH, "limit-sell", { placedPriceUsd: 1e-30 }), `${U1}:tiny`);
  check("and one against a price under the column's last place keeps a price over zero", tiny.placedPriceUsd === 1e-18);
  check("a count started on an absurd price is still started", (await store.setPending(b.id, w.now, 1e30, tick(w))) && w.db.row(b.id)?.pendingSince !== null && w.db.row(b.id)?.pendingPriceUsd === null);
  await store.stampChecked([b.id], tick(w), { priceUsd: 1e30, observedAt: w.now - 100 });
  check("a look against an absurd price is still stamped, with when and without the figure", (w.db.row(b.id)?.lastCheckedAt as Date).getTime() === w.now && (w.db.row(b.id)?.lastPriceAt as Date).getTime() === w.now - 100 && w.db.row(b.id)?.lastPriceUsd === null);
  const absurd = await store.move(b.id, { type: "trigger", priceUsd: 1e30, notify: true }, tick(w));
  check(
    "an order becomes ready on an absurd price all the same: the move stands, the bell rings, the figure is left out",
    absurd.ok && absurd.order.status === "triggered" && absurd.order.triggeredPriceUsd === null && absurd.notificationId !== null && w.db.events.some((e) => e.orderId === b.id && e.type === "triggered" && e.priceUsd === null)
  );
  await store.move(b.id, aClaim("claim-b"), tick(w));
  const proved = await store.move(b.id, { type: "fill", ref: "sig:absurd", at: Number.NaN, priceUsd: 1e30, tokensRaw: 10n ** 78n, quoteRaw: 7n, tokens: null, usd: null, wallet: null }, tick(w), { claimId: "claim-b" });
  check(
    "a fill whose proof has no usable time, an absurd price and an amount longer than the column is still a fill",
    proved.ok && proved.order.status === "filled" && proved.order.filledAt === w.now && proved.order.filledPriceUsd === null && proved.order.filledTokensRaw === null && proved.order.filledQuoteRaw === 7n && proved.order.fillRef === "sig:absurd"
  );

  // Figures the column keeps to its own number of places.
  const fine = await put(w, newOrder(U1, MEME, "limit-sell", { levelUsd: 1.2345678901234567e-12 }), `${U1}:fine`);
  check("a level finer than the column is kept to the column's places, and the order says so", fine.levelUsd === 1.234568e-12 && (w.db.row(fine.id)?.levelUsd as Decimal).toFixed(18) === "0.000000000001234568", fine.levelUsd);
  const asked = w.db.statements;
  check(
    "an order whose level cannot be kept is refused before the database is asked anything",
    (await rejects(() => store.place({ order: askedBy(w.now, newOrder(U1, MEME, "limit-buy", { levelUsd: 1e12 })), idempotencyKey: `${U1}:too-big`, caps: ROOMY, scope: SCOPE, now: tick(w) }))) && w.db.statements === asked
  );

  // `updatedAt` is the service's clock on every write the store makes.
  const c = await put(w, newOrder(U2, MEME, "limit-buy"), `${U2}:clock`);
  const stamps: [string, boolean][] = [];
  const stamp = (what: string, at = w.now): void => void stamps.push([what, (w.db.row(c.id)?.updatedAt as Date).getTime() === at]);
  stamp("placed");
  await store.setPending(c.id, w.now, 0.5, tick(w));
  stamp("a first sighting");
  await store.stampChecked([c.id], tick(w), null);
  stamp("a look");
  const sightedAt = w.now;
  await store.clearPending([c.id], tick(w), 5);
  stamp("a count newer than the reading that would drop it is not written", sightedAt);
  await store.clearPending([c.id], tick(w), w.now);
  stamp("the count dropped");
  const untouched = w.now;
  await store.clearPending([c.id], tick(w), w.now);
  stamp("a count with nothing to drop is not written", untouched);
  await store.move(c.id, TRIGGER, tick(w));
  stamp("ready");
  await store.move(c.id, aClaim("claim-c"), tick(w));
  stamp("a slide");
  await store.keepReport(c.id, "claim-c", "sig:clock", tick(w));
  stamp("a report");
  const heard = w.now;
  await store.keepReport(c.id, "claim-x", "sig:clock", tick(w));
  stamp("a report under another claim is not written", heard);
  check("every write names the service's own time, and what changes nothing is not written", stamps.every(([, ok]) => ok), stamps.filter(([, ok]) => !ok));

  // A stamp does not reach an order that has ended.
  const d = await put(w, newOrder(U2, RH, "limit-buy"), `${U2}:ended`);
  await store.move(d.id, { type: "cancel", reason: "user" }, tick(w), { userId: U2 });
  await store.stampChecked([d.id], tick(w), { priceUsd: 1, observedAt: w.now });
  check("a look is not stamped on an order that has ended", w.db.row(d.id)?.lastCheckedAt === null && (w.db.row(d.id)?.lastPriceAt as Date).getTime() === T0 - 3_600_000, w.db.row(d.id));

  // A count that would have been lost: the order became ready and went back
  // between a move's read and its write. No guard names it; the count does.
  const e = await put(w, newOrder(U2, MEME, "limit-sell"), `${U2}:count`);
  const then = tick(w);
  w.db.between("spotOrder.updateMany", async () => {
    await w.other.move(e.id, TRIGGER, then);
    await w.other.move(e.id, { type: "rearm" }, then);
  });
  const stale = await store.move(e.id, TRIGGER, tick(w));
  check("a move computed from a count that has since moved is told so, and writes nothing over it", !stale.ok && stale.current?.status === "open" && stale.current.triggerCount === 1 && w.db.row(e.id)?.triggerCount === 1);
  await store.move(e.id, TRIGGER, tick(w));
  w.db.between("spotOrder.updateMany", async () => {
    await w.other.move(e.id, aClaim("claim-gone"), then);
    await w.other.move(e.id, letGo(then, "unconfirmed-attempt"), then);
  });
  const second = await store.move(e.id, aClaim("claim-stale"), tick(w));
  check(
    "and so is a slide taken on a copy from before another slide came and went, with its warning",
    !second.ok && second.current?.status === "triggered" && second.current.attention === "unconfirmed-attempt" && w.db.row(e.id)?.fillAttempts === 1 && w.db.row(e.id)?.fillClaimId === null
  );

  // Nor is a slide taken back on such a copy: what it writes as its beginning
  // is what it read, and it would lay the older slide's over the newer one's.
  let begun = 0;
  w.db.between("spotOrder.updateMany", async () => {
    begun = tick(w);
    await w.other.move(e.id, aClaim("claim-newer"), begun);
    await w.other.move(e.id, { type: "release", attention: "unconfirmed-attempt", endedAt: begun + 100 }, begun + 300);
  });
  const back = await store.move(e.id, { type: "recover", claimId: "claim-back", ref: "sig:older" }, tick(w), { userId: U2 });
  check(
    "and so is a slide taken back on one: the newer slide's times are not lost to it",
    !back.ok && back.current?.status === "triggered" && back.current.fillStartedAt === begun && back.current.fillEndedAt === begun + 100 && back.current.fillAttempts === 2 && msOf(w.db.row(e.id)?.fillStartedAt as Date) === begun && w.db.row(e.id)?.fillClaimId === null,
    back
  );
  const now3 = tick(w);
  const taken = await store.move(e.id, { type: "recover", claimId: "claim-back", ref: "sig:older" }, now3, { userId: U2 });
  check("asked again, on the order as it is, it is taken back as the slide it last was", taken.ok && taken.order.fillStartedAt === begun && taken.order.fillEndedAt === begun + 100 && taken.order.fillAttempts === 2, taken);

  // Nor does letting a slide go on a copy from before someone else did, even
  // when it names no slide. The end it would write is the one it read, and what
  // stands by then is another slide, or the same one taken back (an order of as
  // many slides as it read, so that the count alone would not tell).
  for (const again of [false, true]) {
    const what = again ? "the same slide, taken back," : "a newer slide";
    const f = await put(w, newOrder(U2, again ? NVDA : RH, "limit-sell"), `${U2}:old-copy-${again}`);
    await slide(w, f.id, "slide-1");
    if (!again) {
      // This one was let go once already, so there is an old end to write.
      await store.move(f.id, letGo(w.now), tick(w), { claimId: "slide-1" });
      await store.move(f.id, { type: "recover", claimId: "slide-1", ref: null }, tick(w));
    }
    let stands = "";
    w.db.between("lock", async () => {
      await w.other.move(f.id, letGo(w.now), tick(w), { claimId: "slide-1" });
      await w.other.move(f.id, again ? { type: "recover", claimId: "slide-2", ref: null } : aClaim("slide-2"), tick(w));
      stands = print(w.db.row(f.id));
    });
    const late = await store.move(f.id, letGo(w.now, "unconfirmed-attempt"), tick(w));
    check(`a slide let go on an old copy, naming none, leaves ${what} as it stands`, !late.ok && late.current?.fillClaimId === "slide-2" && stands !== "" && print(w.db.row(f.id)) === stands, late);
  }

  // A wallet's book, written in by somebody who was not in this account's line: a page
  // names the one that it is the next of as it is written, and not only before.
  const where: CoinPlace = { userId: U2, chain: MEME.chain, network: MEME.cluster as string, wallet: "w-in-line" };
  const turned = (turn: number) => w.db.between("spotOrderCoin.updateMany", () => void w.db.updateBooks("SpotOrderCoin", { wallet: where.wallet }, { turn, restRaw: "77", updatedAt: new Date(w.now) }));
  const stands = async (turn: number): Promise<boolean> => same(await store.readBook(where, w.now), { turn, rest: 77n, swaps: [] });
  await store.keepBook(where, { turn: 0, rest: 5n, booked: [] }, tick(w));
  turned(2);
  const over = await store.keepBook(where, { turn: 1, rest: 6n, booked: [], begins: { back: true, units: 5n, needs: null, askKey: null } }, tick(w));
  check("a book's page that was turned in that very moment is not written over, and no swap begins on it", over === false && (await stands(2)), over);
  const g = await put(w, newOrder(U2, MEME, "limit-buy"), `${U2}:on-a-page`);
  turned(3);
  const now4 = tick(w);
  const on = await store.place({ order: askedBy(now4, newOrder(U2, MEME, "limit-buy")), idempotencyKey: `${U2}:in-its-place`, replaces: [g.id], coin: { place: where, change: { turn: 2, rest: 6n, booked: [g.id] } }, caps: ROOMY, scope: SCOPE, now: now4 });
  check("... nor is an order placed on it, and the one it was to replace stands", !on.ok && on.code === "BALANCE_UNAVAILABLE" && (await stands(3)) && w.db.row(g.id)?.status === "OPEN" && w.db.row(g.id)?.bookedAt === null, on);

  // A swap begins in it between the two statements that a book is read by: either it is in
  // there, or the turn is the one from before it, and nothing that rests on that is written.
  const reads: [string, () => Promise<CoinBook | undefined>][] = [
    ["by itself", () => store.readBook(where, w.now)],
    ["among the others", async () => (await store.listBooks(U2, SCOPE, w.now)).find((b) => b.place.wallet === where.wallet)?.book],
  ];
  for (const [how, read] of reads) {
    const { turn } = await store.readBook(where, w.now);
    const begun: { key?: string } = {};
    w.db.between("*", async () => void Object.assign(begun, await w.other.keepBook(where, { turn, rest: 70n, booked: [], begins: { back: true, units: 7n, needs: null, askKey: null } }, tick(w))), 1);
    const is = await read();
    check(`a book read ${how} as a swap begins in it: that is in there, or its turn is over`, w.db.armed() === 0 && begun.key !== undefined && !!is && (is.turn === turn || is.swaps.some((s) => s.key === begun.key)), [turn, is, begun]);
  }

  // The tables' unique rules, however their refusal is worded.
  for (const shape of SHAPES) {
    w.db.uniqueShape = shape;
    // Two of them are reached the only way they can be here: by a writer that
    // was not in this account's line.
    const key = `${U1}:racing-${shape}`;
    const now = tick(w);
    const racing = askedBy(now, newOrder(U1, NVDA, "limit-buy"));
    w.db.between("spotOrder.create", () => void w.db.insert(newOrderRow(racing, key, null, now) as Row));
    const out = await store.place({ order: racing, idempotencyKey: key, caps: ROOMY, scope: SCOPE, now });
    check(`a key first used a moment ago, outside the lock's line, makes this request a replay of that order (${shape})`, out.ok && out.replayed && out.replaced === null && w.db.orders.filter((o) => o.idempotencyKey === key).length === 1 && out.order.id === w.db.orders.find((o) => o.idempotencyKey === key)?.id);

    const exit: Asset = { ...MEME, address: `ExitMint-${shape}` };
    const mineKey = `${U1}:exit-mine-${shape}`;
    const now2 = tick(w);
    w.db.between("spotOrder.create", () => void w.db.insert(newOrderRow(askedBy(now2, newOrder(U1, exit, "take-profit")), `${U1}:exit-theirs-${shape}`, null, now2) as Row));
    let refusal: unknown = null;
    try {
      await store.place({ order: askedBy(now2, newOrder(U1, exit, "take-profit")), idempotencyKey: mineKey, caps: ROOMY, scope: SCOPE, now: now2 });
    } catch (err) {
      refusal = err;
    }
    check(
      `a second live take profit is refused by the table itself; the store hands that refusal on and does not answer it as a replay (${shape})`,
      uniqueViolation(refusal) !== null && !w.db.orders.some((o) => o.idempotencyKey === mineKey) && w.db.orders.filter((o) => o.address === exit.address && LIVE_ROWS.includes(o.status as string)).length === 1,
      refusal instanceof Error ? refusal.message.slice(0, 160) : refusal
    );

    // One trade, two orders, one after the other: the first told of it is not
    // the one that has it, the first FILLED by it is.
    const used: Asset = { ...RH, address: `0xused-${shape}` };
    const x = await put(w, newOrder(U2, used, "limit-buy"), `${U2}:used-x-${shape}`);
    const y = await put(w, newOrder(U2, used, "limit-sell"), `${U2}:used-y-${shape}`);
    const trade = `sig:used-${shape}`;
    for (const o of [y, x]) await slide(w, o.id, `claim-${o.id}`);
    const said = [await store.keepReport(y.id, `claim-${y.id}`, trade, tick(w)), await store.keepReport(x.id, `claim-${x.id}`, trade, tick(w))];
    check(`two orders can be told of one trade (${shape})`, same(said, [true, true]) && w.db.row(x.id)?.fillReportedRef === trade && w.db.row(y.id)?.fillReportedRef === trade, said);
    const fillBy = (o: OrderRecord, ref: string) => store.move(o.id, { type: "fill", ref, at: w.now, priceUsd: null, tokensRaw: null, quoteRaw: null, tokens: null, usd: null, wallet: null }, tick(w), { claimId: `claim-${o.id}` });
    const first = await fillBy(x, trade);
    before = w.db.dump();
    const again = await fillBy(y, trade);
    check(
      `the one that is filled by it has it, and the other's fill answers that it is used, with the order as it stands (${shape})`,
      first.ok && !again.ok && again.tradeUsed === true && again.current?.id === y.id && again.current.status === "filling" && again.current.fillReportedRef === trade,
      again
    );
    check(`and is undone whole (${shape})`, w.db.dump() === before && w.db.transactions[w.db.transactions.length - 1].committed === false);
    check(`the other can then be filled by its own (${shape})`, (await fillBy(y, `${trade}-own`)).ok);
  }
  w.db.uniqueShape = "known";

  // A refusal that is not the trade's rule's is not explained away as it.
  const f = await put(w, newOrder(U2, MEME, "limit-sell"), `${U2}:broken`);
  await slide(w, f.id, "claim-f");
  before = w.db.dump();
  w.db.breakOn("spotOrder.updateMany");
  check(
    "a fill whose write fails for any other reason fails: it does not say that its trade is used",
    (await rejects(() => store.move(f.id, { type: "fill", ref: "sig:f", at: w.now, priceUsd: null, tokensRaw: null, quoteRaw: null, tokens: null, usd: null, wallet: null }, tick(w), { claimId: "claim-f" }))) && w.db.dump() === before
  );

  // A look can name more orders than one statement should. All of them are
  // reached, the last few included, and a thousand at a time is the most any
  // statement names. (Named with others: a chunk of one is still one of many.)
  const crowd = Array.from({ length: 2_001 }, (_, i) => `nobody-${i}`);
  const seated: [number, OrderRecord][] = [];
  for (const at of [0, 999, 1_000, 1_999]) seated.push([at, await put(w, newOrder(U1, { ...MEME, address: `Crowd${at}` }, "limit-buy"), `${U1}:crowd-${at}`)]);
  const last = await put(w, newOrder(U1, { ...MEME, address: "Crowd-last" }, "limit-buy"), `${U1}:crowd-last`);
  await slide(w, last.id, "claim-crowd");
  for (const [at, o] of [...seated, [2_000, last]] as [number, OrderRecord][]) crowd[at] = o.id;
  for (const [, o] of seated) await store.setPending(o.id, w.now, 0.5, w.now);
  const mid = print(w.db.row(last.id));
  const askedBefore = w.db.statements;
  await store.stampChecked(crowd, tick(w), { priceUsd: 0.5, observedAt: w.now });
  const stampedAll = seated.every(([, o]) => msOf(w.db.row(o.id)?.lastCheckedAt as Date | null) === w.now);
  await store.clearPending(crowd, tick(w), w.now);
  const droppedAll = seated.every(([, o]) => w.db.row(o.id)?.pendingSince === null);
  check(
    "a look at two thousand orders and one reaches every one it may write, a thousand to a statement",
    stampedAll && droppedAll && w.db.longestList === 1_000 && w.db.statements - askedBefore === 6,
    [stampedAll, droppedAll, w.db.longestList, w.db.statements - askedBefore]
  );
  check("and passes over the one mid-fill, though it is the only one its statement names", print(w.db.row(last.id)) === mid);

  // An account lock is asked for by the account's own name, in the form that
  // ends with the transaction.
  const locks = w.db.transactions.flatMap((t) => t.log.filter((s) => s.startsWith("lock ")));
  check("the lock is the account's, under the orders' own name", locks.length > 0 && locks.every((l) => /^lock orders:place:user-[abc]$/.test(l)), [...new Set(locks)]);

  // A stop's end date comes just as a take profit is being linked to it. The
  // link is then written to an order that has ended. That must change nothing:
  // the stop stays closed as it was closed, and the take profit pairs with the
  // next stop.
  const lonely: Asset = { ...MEME, address: "GonePartner1" };
  const oldStop = await put(w, newOrder(U1, lonely, "stop-loss"), `${U1}:lonely-1`);
  w.db.between("spotOrder.updateMany", async () => void (await w.other.move(oldStop.id, { type: "expire" }, w.now)));
  const target = await put(w, newOrder(U1, lonely, "take-profit"), `${U1}:lonely-2`);
  const newStop = await put(w, newOrder(U1, lonely, "stop-loss", { levelUsd: 0.4 }), `${U1}:lonely-3`);
  await slide(w, newStop.id, "claim-lonely");
  const settled = await store.move(newStop.id, { type: "fill", ref: "sig:lonely", at: w.now, priceUsd: null, tokensRaw: null, quoteRaw: null, tokens: null, usd: null, wallet: null }, tick(w), { claimId: "claim-lonely" });
  check(
    "an order linked to a partner that ended that very moment still pairs with the next one, and no other is touched",
    settled.ok && same(settled.cancelledPartners.map((p) => p.id), [target.id]) && w.db.row(oldStop.id)?.status === "EXPIRED" && w.db.events.filter((l) => l.orderId === oldStop.id && l.type === "expired").length === 1,
    settled
  );

  // A key is made from its account, so this cannot happen through the
  // service. If it ever did, the answer must not be another account's order.
  check(
    "a key that names another account's order is refused, never handed over as a replay",
    await rejects(() => store.place({ order: askedBy(w.now, newOrder(U2, MEME, "limit-buy")), idempotencyKey: `${U1}:bell`, caps: ROOMY, scope: SCOPE, now: tick(w) }))
  );

  check("nothing a database would not forgive, and nothing the stand-in does not model", w.db.problems.length === 0, w.db.problems.slice(0, 4));
  check("nothing armed was left unreached", w.db.armed() === 0);
}

// ── B7. several thousand calls from a seeded generator ──

/** A call the generator has drawn: the same thing to ask of either store. */
interface Drawn {
  kind: MoveName | "place" | "put away" | "handed over" | "report" | "sighting" | "drop" | "look" | "split" | "gone back and ready" | "a slide that came and went" | "a slide taken back and let go" | "page" | "told";
  what: string;
  /** The account whose lock it takes, if it takes one. */
  locks: string | null;
  run: (s: Side) => Promise<unknown>;
}

async function generated(seed: number, calls: number): Promise<void> {
  const w = world();
  const rnd = rng(seed);
  /** (What pays for an order, and the books: with numbers of their own.) */
  const coin = rng(seed ^ 0x5bd1e995);
  const draw = <T>(items: readonly T[]): T => items[Math.floor(coin() * items.length)];
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rnd() * items.length)];
  const chance = (p: number): boolean => rnd() < p;
  const before = failed;

  // Figures that are whole at their column's scale, so that the two stores
  // hold the same number and any difference found is a difference in what
  // the store DID.
  const LEVELS = [0.5, 1.25, 100, 0.000001, 12345.678, 0.00000031, 99999.99];
  const PRICES = [0.49, 1.3, 101, 0.0000012, 12000, 0.0000003, 2];
  // A legal move is drawn with these weights, so that orders go on to be
  // ready, slid on and proved more often than they are simply ended.
  const WEIGHT: Record<MoveName, number> = { trigger: 6, rearm: 2, "hand-back": 2, claim: 6, recover: 1, release: 4, fill: 6, fail: 1, cancel: 1, expire: 1 };
  // And where a slide has been let go already: it is taken back or slid on
  // anew, and let go once more.
  const AFTER_ONE: Partial<Record<MoveName, number>> = { claim: 10, recover: 5, release: 7 };
  const NAMES = Object.keys(MOVES) as MoveName[];
  const weighted = (moves: MoveName[], o: OrderRecord | null): MoveName => {
    const weight = (m: MoveName): number => (o?.fillEndedAt ? AFTER_ONE[m] : undefined) ?? WEIGHT[m];
    let at = rnd() * moves.reduce((sum, m) => sum + weight(m), 0);
    for (const m of moves) if ((at -= weight(m)) < 0) return m;
    return moves[moves.length - 1];
  };
  const CAPS = { perUser: 9, limitsPerAsset: 4 };
  const SCOPES = [SCOPE, OTHER_SCOPE, NO_ROBINHOOD];
  const keys: string[] = [];
  const claims: string[] = [];
  /** Every trade's name that any order was told of or filled by. */
  const trades: string[] = [];
  /** What this run came through. A run that never got anywhere would agree on
   *  everything and prove nothing. */
  const met = new Set<string>();
  let serial = 0;
  let made = 0;

  const standingAt = (n: number): Promise<OrderRecord | null> => w.twin.get(id(w.reference, n));
  /** Mostly an order that can still act, sometimes any there has been, and now
   *  and then one that nobody placed. */
  const anOrder = (): number => {
    const live = chance(0.7) ? w.twin.all().flatMap((o, n) => (isLive(o.status) ? [n] : [])) : [];
    return live.length > 0 ? pick(live) : Math.floor(rnd() * (w.reference.ids.length + (chance(0.1) ? 1 : 0)));
  };
  /** One whose level has been seen once, if there is one: the next thing the
   *  watcher does to such an order is to make it ready. */
  const aSighted = (): number => {
    const sighted = w.twin.all().flatMap((o, n) => (o.pendingSince !== null ? [n] : []));
    return sighted.length > 0 ? pick(sighted) : anOrder();
  };
  /** One that is waiting for its level, if there is one. */
  const aWaiting = (): number => {
    const waiting = w.twin.all().flatMap((o, n) => (o.status === "open" ? [n] : []));
    return waiting.length > 0 ? pick(waiting) : anOrder();
  };
  /** And one that is mid-slide, if there is one. */
  const aSliding = (): number => {
    const sliding = w.twin.all().flatMap((o, n) => (o.status === "filling" ? [n] : []));
    return sliding.length > 0 ? pick(sliding) : anOrder();
  };
  const some = (n?: number): number[] => [...Array.from({ length: Math.floor(rnd() * 5) }, anOrder), ...(n === undefined ? [] : [n])];
  /** Mostly a trade nobody has heard of, and sometimes one somebody has. */
  const aTrade = (): string => {
    if (trades.length > 0 && chance(0.25)) return pick(trades);
    serial += 1;
    const name = serial % 3 === 0 ? `tx:0xr${serial}` : serial % 3 === 1 ? `sig:R${serial}` : `intent:r${serial}-000000`;
    trades.push(name);
    return name;
  };

  const aMove = (n: number, o: OrderRecord | null, now: number): Drawn & { input: MoveInput; guard: MoveGuard | undefined } => {
    const legal = NAMES.filter((m) => o && canMove(o.status, m));
    const over = o !== null && canMove(o.status, "fill", true);
    const type = legal.length > 0 && chance(0.8) ? weighted(legal, o) : over && chance(0.4) ? "fill" : pick(NAMES);
    /** A fill that says its order had ended: as it had, mostly. */
    const late = type === "fill" && chance(over ? 0.85 : 0.04);
    let input: MoveInput;
    if (type === "trigger") input = { type, priceUsd: pick(PRICES), notify: chance(0.5) };
    else if (type === "claim") {
      // From a wallet, mostly; and dated from when its request came in.
      // (Now and then it is Sigma's own trade, that nobody slid for.)
      input = { type, claimId: `${chance(0.25) ? "auto:" : "claim-"}${(serial += 1)}`, attention: pick([null, "unconfirmed-attempt"] as const), wallet: pick([null, "w1", "w1", "w2"]), startedAt: now - pick([0, 0, 1, 700, 5_000, 90_000, 600_000]), ...(chance(0.3) ? { tokens: pick([0.277777777777777778, 7, 1234.5]) } : {}) };
      claims.push(input.claimId);
    } else if (type === "recover") {
      input = { type, claimId: `claim-${(serial += 1)}`, ref: chance(0.6) ? aTrade() : null };
      claims.push(input.claimId);
    } else if (type === "release") {
      // When it was over is the caller's word: just now, a while ago, or as
      // it began. It is kept as told, or not at all if there is one already.
      const endedAt = pick([now, now - 1, now - 45_000, o?.fillStartedAt ?? now]);
      input = { type, attention: chance(0.65) ? "unconfirmed-attempt" : null, endedAt, ...(chance(0.6) ? { notify: chance(0.7) } : {}) };
    }
    else if (type === "fill") {
      const heard = o?.fillReportedRef && chance(0.5) ? o.fillReportedRef : aTrade();
      // A sale beside a buy that is held: mostly from another wallet
      // than that one's, so that the buy outlives it.
      const beside = o && ORDER_SIDE[o.kind] === "sell" ? w.twin.all().find((b) => isHeld(b) && b.filledWallet !== null && b.userId === o.userId && onAsset(b, o) && b.id !== o.parentId) : undefined;
      input = {
        type,
        ref: heard,
        // Made just now, mostly; and some a while ago, and proved only now.
        at: chance(0.05) ? Number.NaN : now - pick([5_000, 5_000, 5_000, 90_000, 600_000]),
        priceUsd: chance(0.3) ? null : pick(PRICES),
        tokensRaw: chance(0.3) ? null : BigInt(Math.floor(rnd() * 1e15)) ** 4n,
        quoteRaw: chance(0.3) ? null : BigInt(Math.floor(rnd() * 1e12)),
        tokens: chance(0.3) ? null : Number((rnd() * 1e6).toFixed(9)),
        usd: chance(0.3) ? null : Number((rnd() * 1e5).toFixed(6)),
        wallet: beside && chance(0.75) ? (beside.filledWallet === "w1" ? "w2" : "w1") : pick([null, "w1", "w1", "w1", "w2"]),
        ...(o && ORDER_SIDE[o.kind] === "sell" && chance(0.8) ? { soldAll: true as const } : {}),
        ...(coin() < 0.4 ? { away: true as const } : {}),
        ...(late ? { late: true as const } : {}),
      };
    } else if (type === "fail") input = { type, reason: "unconfirmed", endedAt: now - pick([0, 1_000, 90_000]) };
    else if (type === "cancel") input = { type, reason: pick(["user", "replaced", "partner-filled"] as const), ...(chance(0.4) ? { askedAt: now - pick([0, 1_500, 9_000, 600_000]) } : {}) };
    else if (type === "hand-back") input = { type, executor: pick(["notify", "signer", "handed"] as const), notify: chance(0.6), why: pick(["no permission", "it holds too little"]) };
    else if (type === "rearm") input = { type, ...(chance(0.4) ? { executor: "signer" as const } : {}) };
    else input = { type };
    // Guarded as the service guards it, three times in four on the order as it
    // is, and otherwise on what it no longer is.
    const right = chance(0.75);
    const seen = (time: number | null): number | null => (right ? time : time === null ? now - 7_000 : chance(0.5) ? null : time - 1);
    const claimId = right ? (o?.fillClaimId ?? "no-claim") : claims.length > 0 ? pick(claims) : "stale";
    const triggerCount = (o?.triggerCount ?? 0) + (right || chance(0.5) ? 0 : 1);
    const fillAttempts = (o?.fillAttempts ?? 0) + (right ? 0 : chance(0.5) ? 1 : -1);
    const filler = chance(0.6) ? { executor: right && o ? o.executor : pick(["notify", "signer", "handed"] as const) } : {};
    const g = rnd();
    const guard: MoveGuard | undefined =
      g < 0.25
        ? undefined
        : g < 0.35 || (late && over && g < 0.9)
          ? { userId: o?.userId ?? U1 }
          : g < 0.4
            ? { userId: o?.userId === U1 ? U2 : U1 }
            : type === "trigger"
              ? { pendingSince: seen(o?.pendingSince ?? null), triggerCount }
              : type === "rearm"
                ? { triggerCount, ...filler }
              : type === "hand-back"
                ? { triggerCount, notifiedAt: seen(o?.lastNotifiedAt ?? null), ...filler }
              : type === "release" || type === "fail"
                ? { claimId: o?.fillClaimId ?? "no-claim", reportedAt: seen(o?.fillReportedAt ?? null) }
                : type === "fill"
                  ? // By a trade its browser named, or by one the server found.
                    { claimId, ...(chance(0.4) ? { reportedAt: seen(o?.fillReportedAt ?? null) } : {}) }
                  : type === "claim"
                    ? { userId: o?.userId ?? U1, fillAttempts, ...(chance(0.8) ? { attention: chance(0.85) ? (o?.attention ?? null) : o?.attention ? null : "unconfirmed-attempt" } : {}) }
                    : { userId: o?.userId ?? U1, ...(chance(0.3) ? { fillAttempts } : {}) };
    const locks = type === "fill" || type === "release" || type === "cancel" ? (o?.userId ?? null) : null;
    return { kind: type, what: `${type} #${n + 1}`, locks, input, guard, run: (s) => s.store.move(id(s, n), input, now, guard) };
  };

  // ── What the wallets' coin is for ──
  type Page = Omit<BookChange, "booked" | "lowered"> & { booked: number[]; lowered?: [n: number, has: bigint][] };
  const RESTS = [0n, 1n, 40n, 100n, 10n ** 30n, -40n, -(10n ** 30n)];
  /** One of an account's wallets, and a page for its book: mostly the next one there
   *  is, with some of its orders that are over. (And now and then one that is not.) */
  const aPage = async (user: string, on: Asset, now: number, wallet = coin() < 0.8 ? "w1" : "w2"): Promise<{ place: CoinPlace; change: Page }> => {
    const place = { userId: user, chain: on.chain, network: on.cluster ?? String(on.evmChainId), wallet };
    const { turn } = await w.twin.readBook(place, now);
    const over = w.twin.all().flatMap((o, n) => (o.userId === user && !isLive(o.status) ? [n] : [])).slice(-6);
    const booked = Array.from({ length: Math.floor(coin() * 3) }, () => (over.length > 0 && coin() < 0.85 ? draw(over) : Math.floor(coin() * (w.reference.ids.length + 1))));
    return { place, change: { turn: coin() < 0.85 ? turn : Math.max(0, turn + draw([-1, 1, 2])), rest: draw(RESTS), booked } };
  };
  const LAUNCHED = ASSETS.filter((a) => a.assetKind === "launch");
  const aWriting = async (now: number, user: string = draw([U1, U2]), place?: CoinPlace): Promise<Drawn & { place: CoinPlace }> => {
    const it = await aPage(user, place ? (LAUNCHED.find((a) => a.chain === place.chain && (a.cluster ?? String(a.evmChainId)) === place.network) as Asset) : draw(LAUNCHED), now, place?.wallet);
    const back = coin() < 0.5;
    const begins = coin() < 0.55 ? { back, units: draw([1n, 40n, 10n ** 30n]), needs: back ? null : draw([null, 41n, 10n ** 31n]), askKey: back ? null : draw([null, "ask-1", "ask-2"]) } : undefined;
    return { kind: "page", what: `a page of ${user}'s ${it.place.network} ${it.place.wallet}`, locks: user, place: it.place, run: (s) => s.store.keepBook(it.place, { ...changeOn(s, it.change), ...(begins ? { begins } : {}) }, now) };
  };
  /** What came of a swap or two, mostly told by its own account, and mostly of the last
   *  ones there are. */
  const aTelling = (now: number): Drawn & { ends: { n: number; units: bigint }[]; user: string } => {
    const all = w.db.books.SpotOrderSwap;
    const some = (): number => (all.length > 0 && coin() < 0.7 ? Math.max(0, all.length - 1 - Math.floor(coin() * 4)) : Math.floor(coin() * (all.length + 1)));
    const ends = Array.from({ length: 1 + Math.floor(coin() * 2) }, () => ({ n: some(), units: draw([0n, 0n, 1n, 40n, 41n, 10n ** 30n]) }));
    const its = all[ends[0].n]?.userId as string | undefined;
    const user = coin() < 0.9 ? (its ?? U1) : its === U1 ? U2 : U1;
    return { kind: "told", what: `what came of ${ends.map((e) => `swap ${e.n + 1}`).join(" and ")}`, locks: user, ends, user, run: (s) => s.store.endSwaps(user, ends.map(({ n, units }) => ({ key: s.swaps[n] ?? "no-swap", units })), now) };
  };
  const pagesOf = (): number => w.db.books.SpotOrderCoin.reduce((sum, row) => sum + (row.turn as number), 0);

  /** The books' own calls: a page written, a swap told, and what each of the lists says. */
  const books = async (): Promise<void> => {
    made += 1;
    const now = tick(w);
    const r = coin();
    const pages = pagesOf();
    if (r < 0.5) {
      const call = await aWriting(now);
      const cut = coin() < 0.35 ? (coin() < 0.6 ? await aWriting(now, call.place.userId, call.place) : aTelling(now)) : null;
      const marked = w.twin.all().filter((o) => o.bookedAt !== null).length;
      const { got, cutOut } = await make(call, "keepBook", null, "lock", cut);
      if (got === false) met.add(cut?.kind === "page" && !saidNo(cutOut) ? "a page turned by another in that moment" : cut?.kind === "told" ? "a page turned by a swap's end in that moment" : "a page that was not the next one");
      else met.add(got === null ? "a page written" : "a swap begun");
      if (cut === null) check(label("a page written turns one, and one that is not turns none"), pagesOf() - pages === (got === false ? 0 : 1), [got, pages, pagesOf()]);
      if (got !== false && w.twin.all().filter((o) => o.bookedAt !== null).length > marked) met.add("what an order left, put in a book");
    } else if (r < 0.8) {
      const call = aTelling(now);
      const known = call.ends.map(({ n }) => w.db.books.SpotOrderSwap[n]?.movedRaw as Decimal | null | undefined);
      const cut = coin() < 0.35 ? (coin() < 0.5 ? { ...aTelling(now), what: "the same swaps told by another", locks: call.user, run: (s: Side) => s.store.endSwaps(call.user, call.ends.map(({ n }) => ({ key: s.swaps[n] ?? "no-swap", units: 2n })), now) } : await aWriting(now, call.user)) : null;
      await make(call, "endSwaps", null, "lock", cut);
      const turned = pagesOf() - pages;
      if (cut !== null) return void met.add("the end of a swap, as another writes there");
      if (turned === 0) met.add("nothing new of a swap");
      else met.add(known.some((k) => k !== null && k !== undefined && k.isZero()) ? "a swap that had come to something after all" : "the end of a swap");
    } else {
      const [user, scope, most] = [draw([U1, U2]), draw(SCOPES), draw([0, 1, 3, 50, 50])];
      // (As of now, and now and then of a time when more of the swaps were read, or fewer.)
      const as = now + draw([0, 0, 0, -400_000, 400_000, 700_000_000]);
      const there = (await both(w, label("an account's books"), (s) => s.store.listBooks(user, scope, as))) as { place: CoinPlace; book: CoinBook }[];
      for (const { place, book } of there) check(label("a book is read alike by itself and among the others"), same(await both(w, label("one of them"), (s) => s.store.readBook(place, as)), book));
      const list = (await both(w, label("what is not in a book yet"), (s) => s.store.listUnbooked(user, scope, most))) as unknown[];
      if (there.some(({ book }) => book.swaps.length > 0)) met.add("a book with swaps in it");
      if (list.length > 0) met.add("something that an order left");
    }
  };

  const aPlacement = async (now: number): Promise<Drawn & { args: PlaceArgs; names: number[]; slid: number[]; page: { place: CoinPlace; change: Page } | null }> => {
    const user = pick([U1, U2] as const);
    const asset = pick(ASSETS);
    const kind = chance(0.25) ? "limit-buy" : pick(ORDER_KINDS);
    const size = kind === "limit-buy" ? { sizeUsd: pick([1, 2.5, 100, 15000]), sizePct: null } : kind === "limit-sell" && chance(0.5) ? { sizeUsd: pick([1, 250.5]), sizePct: null } : { sizeUsd: null, sizePct: pick([100, 50, 12.5, 0.01, 33.33]) };
    // A replay is of the account's OWN key: the service makes every key from
    // its account, and no store is ever handed another's.
    const own = keys.filter((k) => k.startsWith(`${user}:`));
    const replay = own.length > 0 && chance(0.12);
    const key = replay ? pick(own) : `${user}:g${(serial += 1)}`;
    if (!replay) keys.push(key);
    const carries = kind === "limit-buy" && chance(0.75) ? { tpPct: pick([null, 5, 50.25]), slPct: pick([null, -5, -33.33]) } : {};
    const most = draw([7n, 500_000_000n, 10n ** 30n]);
    const paid = kind === "limit-buy" && asset.assetKind === "launch" ? { payMostRaw: most, swappedRaw: draw([null, 1n, 7n, ...(most > 7n ? [40n, 100n, most] : [])]), wallet: coin() < 0.85 ? "w1" : draw(["w2", null]) } : {};
    const order = newOrder(user, asset, kind, { ...size, ...carries, ...paid, levelUsd: pick(LEVELS), placedPriceUsd: pick(PRICES), slippageBps: pick([10, 100, 500]), expiresAt: chance(0.3) ? now + 3_600_000 : null });
    // Asked for just now, mostly; and now and then a while ago.
    const asked = askedBy(chance(0.8) ? now : now - pick([1_500, 5_000, 30_000, 600_000]), order);
    const args: PlaceArgs = { order: asked, idempotencyKey: key, caps: { ...CAPS, limitsPerAsset: pick([1, 2, CAPS.limitsPerAsset]) }, scope: chance(0.9) ? scopeFor(asset) : pick(SCOPES), now, ...(chance(0.06) ? { askOnly: true } : {}), ...(chance(0.05) ? { short: true } : {}) };
    const page = asset.assetKind === "launch" && coin() < 0.6 ? await aPage(user, asset, now, order.wallet ?? "w1") : null;
    // The one it is to take the place of: mostly one of its own kind there, as
    // it stands or as it once stood, and now and then any order at all. (A take
    // profit or a stop names any that sells there, in nobody's place.)
    const any = ONE_PER_ASSET[kind] && chance(0.4);
    const kin = w.twin.all().flatMap((o, n) => (o.userId === user && (any ? ORDER_SIDE[o.kind] === "sell" : sharesPlace(o.kind, kind) && o.parentId === null) && onAsset(o, asset) ? [n] : [])).slice(-5);
    const names = chance(0.5) ? [chance(0.9) && kin.length > 0 ? pick(kin) : anOrder(), ...(chance(0.1) ? [anOrder()] : [])] : [];
    // ... and now and then one that was being filled when it was looked at.
    const slid = chance(0.12) ? [names[0] ?? (kin.length > 0 ? pick(kin) : anOrder())] : [];
    return {
      kind: "place",
      what: `place a ${kind}${names.length > 0 ? ` in the place of ${names.map((n) => `#${n + 1}`).join(" and ")}` : ""}`,
      locks: user,
      args,
      names,
      slid,
      page,
      run: (s) =>
        s.store.place({
          ...args,
          ...(names.length > 0 ? { replaces: names.map((n) => id(s, n)) } : {}),
          ...(slid.length > 0 ? { sliding: slid.map((n) => id(s, n)) } : {}),
          ...(page ? { coin: { place: page.place, change: changeOn(s, page.change) } } : {}),
        }),
    };
  };

  /** A buy that has filled: one that is held, or one that was put away. */
  const aBuy = (held: boolean): number => {
    const buys = w.twin.all().flatMap((o, n) => ((held ? isHeld(o) : o.putAwayAt !== null) ? [n] : []));
    return buys.length > 0 ? pick(buys) : anOrder();
  };
  /** An order whose fill would end a buy that is held, the furthest along of
   *  them if there are any: a buy's own exit, or a sell beside one. */
  const aSeller = (): number => {
    const all = w.twin.all();
    const held = all.filter(isHeld);
    const sells = all.flatMap((o, n) => (isLive(o.status) && ORDER_SIDE[o.kind] === "sell" && held.some((b) => b.id === o.parentId || (b.userId === o.userId && onAsset(b, o))) ? [{ o, n }] : []));
    const flying = sells.filter(({ o }) => o.status === "filling");
    return sells.length === 0 ? anOrder() : pick(flying.length > 0 && chance(0.7) ? flying : sells).n;
  };
  /** The exits of this order's that can still act. */
  const exitsOfIt = (o: OrderRecord | null): { e: OrderRecord; m: number }[] => (o === null ? [] : w.twin.all().flatMap((e, m) => (e.parentId === o.id && isLive(e.status) ? [{ e, m }] : [])));
  const aPutAway = (n: number, o: OrderRecord | null, now: number): Drawn & { user: string } => {
    const user = chance(0.88) ? (o?.userId ?? U1) : o?.userId === U1 ? U2 : U1;
    return { kind: "put away", what: `#${n + 1} put away`, locks: user, user, run: (s) => s.store.putAway(id(s, n), user, now) };
  };

  /** A report, mostly by the slide that holds the order. */
  const aReport = (n: number, o: OrderRecord | null, now: number, sure = 0.75): Drawn => {
    const claim = o?.fillClaimId && chance(sure) ? o.fillClaimId : claims.length > 0 ? pick(claims) : "stale";
    const ref = chance(0.3) ? null : aTrade();
    const unsent = chance(0.4);
    if (unsent && o?.expiresAt != null && claim === o.fillClaimId) met.add(now >= o.expiresAt ? "a trade named after its order's end" : "a trade named before its order's end");
    return { kind: "report", what: `a report on #${n + 1}${unsent ? ", of a trade not sent yet" : ""}`, locks: null, run: (s) => s.store.keepReport(id(s, n), claim, ref, now, unsent) };
  };
  /** The two calls that answer nothing are asked what they did: the orders
   *  they named, as they stand after it. */
  const andAfter = async (s: Side, ns: number[], done: Promise<void>): Promise<unknown> => {
    await done;
    const orders: unknown[] = [];
    for (const n of ns) orders.push(await s.store.get(id(s, n)));
    return orders;
  };
  /** When a reading was taken: mostly just now, and sometimes a slow look's,
   *  from before the one this order was last judged against. */
  const readAt = (o: OrderRecord | null, now: number): number =>
    o && o.lastPriceAt !== null && chance(0.5) ? o.lastPriceAt - pick([0, 1, 700, 1_000]) : now - pick([250, 500, 4_000, 90_000]);
  const aSighting = (n: number, o: OrderRecord | null, now: number): Drawn => {
    const price = pick(PRICES);
    const since = readAt(o, now);
    return { kind: "sighting", what: `a sighting of #${n + 1}`, locks: null, run: (s) => s.store.setPending(id(s, n), since, price, now) };
  };
  const aDrop = (ns: number[], now: number, observedAt = now): Drawn => ({ kind: "drop", what: "sightings dropped", locks: null, run: (s) => andAfter(s, ns, s.store.clearPending(ns.map((n) => id(s, n)), now, observedAt)) });
  /** The reading a sighting is dropped on: mostly newer than the sighting, and
   *  sometimes a slow look's, from before it. */
  const awayAt = (o: OrderRecord | null, now: number): number =>
    chance(0.03) ? Number.NaN : o && o.pendingSince !== null && chance(0.6) ? o.pendingSince - pick([0, 1, 700, 1_000]) : now - pick([250, 500, 4_000]);
  const aLook = (ns: number[], o: OrderRecord | null, now: number): Drawn => {
    // Any orders at all, ended ones and ones that do not exist included: a
    // look is recorded on the ones that can still act, and on no other.
    const price = chance(0.3) ? null : { priceUsd: pick(PRICES), observedAt: chance(0.03) ? Number.NaN : readAt(o, now) };
    return { kind: "look", what: "a look stamped", locks: null, run: (s) => andAfter(s, ns, s.store.stampChecked(ns.map((n) => id(s, n)), now, price)) };
  };
  /** Another look, on a price read this very moment. */
  const aNewerLook = (n: number, now: number): Drawn & { against: string } => {
    const price = { priceUsd: pick(PRICES), observedAt: now };
    return { kind: "look", what: `a newer look at #${n + 1}`, locks: null, against: "a newer reading", run: (s) => andAfter(s, [n], s.store.stampChecked([id(s, n)], now, price)) };
  };

  /** A stock put into other shares: mostly the ones it is in, and mostly on
   *  news. The figures are the caller's (evaluate.ts makes them). */
  const aSplit = (n: number, o: OrderRecord | null, now: number): Drawn => {
    const was = o?.sharesPerToken && chance(0.85) ? o.sharesPerToken : pick([8, 3]);
    const next: InShares = { sharesPerToken: pick([1, 2.5, 8, 16].filter((s) => s !== was)), levelUsd: pick(LEVELS), placedPriceUsd: pick(PRICES), triggeredPriceUsd: o?.triggeredPriceUsd ? pick(PRICES) : null };
    const price = { priceUsd: pick(PRICES), observedAt: readAt(o, now) };
    return { kind: "split", what: `#${n + 1} put in new shares`, locks: null, run: async (s) => (await s.store.putInShares(id(s, n), was, next, price, now)) ?? false };
  };
  /** Orders that somebody else fills from now on: mostly those that were the
   *  one's, and mostly the account's own. */
  const aHandover = (ns: number[], o: OrderRecord | null, now: number): Drawn => {
    const EXECUTORS = ["notify", "signer", "handed"] as const;
    const user = chance(0.88) ? (o?.userId ?? U1) : o?.userId === U1 ? U2 : U1;
    const from = o && chance(0.85) ? o.executor : pick(EXECUTORS);
    const to = pick(EXECUTORS.filter((e) => e !== from));
    return { kind: "handed over", what: `from ${from} to ${to}`, locks: null, run: (s) => s.store.handTo(user, ns.map((n) => id(s, n)), from, to, now) };
  };
  /** An order on a stock that can still act, if there is one. */
  const aStock = (): number => {
    const stocks = w.twin.all().flatMap((o, n) => (o.assetKind === "stock" && isLive(o.status) ? [n] : []));
    return stocks.length > 0 ? pick(stocks) : anOrder();
  };

  /** Something another request does to this order, or near it: more often than
   *  not the very thing that the call it is cut into has to notice. */
  const aCut = async (n: number, o: OrderRecord | null, into: Drawn & { input?: MoveInput; guard?: MoveGuard; page?: { place: CoinPlace } | null }, now: number): Promise<Drawn & { against?: string }> => {
    if (into.page && coin() < 0.4) return { ...(await aWriting(now, into.page.place.userId, into.page.place)), against: "another page" };
    if ((into.kind === "sighting" || into.kind === "look") && chance(0.5)) return aNewerLook(n, now);
    if (into.kind === "split" && chance(0.7)) return chance(0.5) ? { ...aSplit(n, o, now), against: "the same split" } : aNewerLook(n, now);
    if (into.kind === "drop" && chance(0.5)) {
      const price = pick(PRICES);
      return { kind: "sighting", what: `a newer sighting of #${n + 1}`, locks: null, against: "a newer sighting", run: (s) => s.store.setPending(id(s, n), now, price, now) };
    }
    if ((into.kind === "release" || into.kind === "fail" || (into.kind === "fill" && into.guard?.reportedAt !== undefined)) && chance(0.5)) return { ...aReport(n, o, now, 1), against: "a report" };
    if (into.kind === "trigger" && chance(0.8)) {
      return o?.pendingSince && chance(0.75) ? { ...aDrop([n], now), against: "a dropped sighting" } : { ...aSighting(n, o, now), against: "a new sighting" };
    }
    if ((into.kind === "rearm" || into.kind === "hand-back") && into.guard?.executor !== undefined && o && chance(0.5)) {
      const to = pick((["notify", "signer", "handed"] as const).filter((e) => e !== o.executor));
      return { kind: "handed over", what: `#${n + 1} from ${o.executor} to ${to}`, locks: null, against: "somebody else to fill it", run: (s) => s.store.handTo(o.userId, [id(s, n)], o.executor, to, now) };
    }
    if (into.kind === "rearm" && chance(0.75)) {
      // Gone back, and ready once more: the status it is looked for in, and
      // not the time.
      const again: MoveInput = { type: "trigger", priceUsd: pick(PRICES), notify: chance(0.5) };
      return { kind: "gone back and ready", what: `rearm and trigger #${n + 1}`, locks: null, against: "a new time ready", run: async (s) => [await s.store.move(id(s, n), { type: "rearm" }, now), await s.store.move(id(s, n), again, now)] };
    }
    if (into.kind === "claim" && into.guard?.attention !== undefined && o && chance(0.35)) {
      // The last slide taken back and let go, with another word about it than
      // the one that was read: as many slides as there were.
      const again = `claim-${(serial += 1)}`;
      claims.push(again);
      const gone = letGo(now, o.attention === null ? "unconfirmed-attempt" : null, chance(0.5));
      return {
        kind: "a slide taken back and let go",
        what: `recover and release #${n + 1}`,
        locks: o.userId,
        against: "another word about the last slide",
        run: async (s) => [await s.store.move(id(s, n), { type: "recover", claimId: again, ref: null }, now), await s.store.move(id(s, n), gone, now, { claimId: again })],
      };
    }
    if (into.kind === "claim" && into.guard?.fillAttempts !== undefined && o && chance(0.6)) {
      // Another slide, made and let go: the status it is looked for in, and
      // not the number of slides. (A slide that names no number is still
      // refused by the database's store, which compares the one it read; the
      // reference has no moment between its read and its write to lose it in.)
      const other = `claim-${(serial += 1)}`;
      claims.push(other);
      const gone = letGo(now, chance(0.5) ? "unconfirmed-attempt" : null, chance(0.5));
      return {
        kind: "a slide that came and went",
        what: `claim and release #${n + 1}`,
        locks: o.userId,
        against: "a slide that came and went",
        run: async (s) => [await s.store.move(id(s, n), aClaim(other), now), await s.store.move(id(s, n), gone, now, { claimId: other })],
      };
    }
    if (into.kind === "put away" && chance(0.8)) {
      const own = exitsOfIt(o);
      if (own.length > 0) {
        const { e, m } = pick(own);
        return aMove(m, e, now);
      }
    }
    if (into.input?.type === "fill" && o?.parentId && chance(0.5)) {
      const m = w.twin.all().findIndex((b) => b.id === o.parentId);
      return aPutAway(m, await standingAt(m), now);
    }
    if (into.input?.type === "fill" && o?.kind === "limit-buy" && chance(0.8)) {
      // A sale of everything there, made after it and written before it.
      const sales = w.twin.all().flatMap((e, m) => (e.status === "filling" && e.userId === o.userId && ORDER_SIDE[e.kind] === "sell" && onAsset(e, o) ? [{ e, m }] : []));
      if (sales.length > 0) {
        const { e, m } = pick(sales);
        const input: MoveInput = { type: "fill", ref: aTrade(), at: now - 500, priceUsd: 1, tokensRaw: null, quoteRaw: null, tokens: null, usd: null, wallet: null, soldAll: true };
        return { kind: "fill", what: `fill #${m + 1}, a sale of everything`, locks: e.userId, run: (s) => s.store.move(id(s, m), input, now, { claimId: e.fillClaimId ?? undefined }) };
      }
    }
    if (into.input?.type === "fill" && chance(0.4)) {
      // Another order mid-slide, offered the same trade.
      const ref = into.input.ref;
      const rivals = w.twin.all().flatMap((r, m) => (r.status === "filling" && m !== n ? [{ r, m }] : []));
      if (rivals.length > 0) {
        const { r, m } = pick(rivals);
        const input: MoveInput = { type: "fill", ref, at: now - 5_000, priceUsd: 1, tokensRaw: null, quoteRaw: null, tokens: null, usd: null, wallet: null };
        return { kind: "fill", what: `fill #${m + 1} by the same trade`, locks: r.userId, against: "the same trade", run: (s) => s.store.move(id(s, m), input, now, { claimId: r.fillClaimId ?? undefined }) };
      }
    }
    const m = chance(0.65) ? n : anOrder();
    const at = m === n ? o : await standingAt(m);
    const r = rnd();
    if (r < 0.55) return aMove(m, at, now);
    if (r < 0.62) return aHandover(some(m), at, now);
    if (r < 0.7) return aSighting(m, at, now);
    if (r < 0.8) return aDrop(some(m), now);
    if (r < 0.9) return aLook(some(m), at, now);
    return chance(0.5) ? aReport(m, at, now) : aPlacement(now);
  };

  const label = (what: string): string => `generated call ${made} (seed ${seed}): ${what}`;

  /** One drawn call, made of both, with another cut into it if one is given:
   *  before the reference's call, and before the database's `op` statement. */
  const make = async (call: Drawn, method: Raced, n: number | null, op: string, cut: Drawn | null, skip = 0): Promise<{ got: unknown; out: Answer; cutOut: unknown }> => {
    const answers: unknown[] = [];
    if (cut) {
      const during = async (s: Side): Promise<void> => {
        const answer = await cut.run(s).catch(() => ({ threw: true }));
        register(s, answer);
        answers.push(shown(s, answer));
      };
      w.twin.beforeNext(method, () => during(w.reference), n === null ? {} : { orderId: id(w.reference, n) });
      w.db.between(op, () => during(w.database), skip);
    }
    const got = await both(w, label(cut ? `${call.what}, with ${cut.what} cut in before its ${op}` : call.what), call.run);
    const out = answerOf(got);
    if (cut) {
      check(label(`${cut.what}, cut into ${call.what}, was reached on both sides and answered alike`), answers.length === 2 && same(answers[0], answers[1]), answers);
      met.add(saidNo(got) ? "a cut that made the call say no" : "a cut that the call went past");
      // One that was never reached would lie in wait for some later call.
      w.db.disarm();
      w.twin.disarm();
    }
    return { got, out, cutOut: answers[1] };
  };

  /** The asset's own take profit and stop that wait beside this order. */
  const ownBeside = (o: OrderRecord): OrderRecord[] =>
    w.twin.all().filter((e) => e.userId === o.userId && onAsset(e, o) && e.id !== o.id && ONE_PER_ASSET[e.kind] && e.parentId === null && (e.status === "open" || e.status === "triggered"));
  /** It is known what became of a buy, or that everything was sold (`o`: as that
   *  order stood before): neither of the two waits beside a sale that was
   *  written while that slide went on, was made after it was placed, and left
   *  nothing after all. */
  const nothingLeftOver = (n: number, o: OrderRecord, type: MoveName, out: Answer, pairBefore: readonly OrderRecord[]): void => {
    const is = out.order;
    const known = type === "fill" ? is?.soldAll || is?.kind === "limit-buy" : type === "release" && is?.kind === "limit-buy" && is.attention === null;
    if (!known || o.assetKind !== "launch") return;
    const all = w.twin.all();
    const sales = all.filter((e) => e.id !== o.id && e.userId === o.userId && onAsset(e, o) && e.status === "filled" && e.soldAll && (e.closedAt ?? 0) >= (o.fillStartedAt ?? 0) && !spared(all, e));
    const left = ownBeside(o).filter((e) => sales.some((sale) => (sale.filledAt ?? 0) > e.createdAt));
    check(label("no take profit or stop is left over nothing"), left.length === 0, [left, sales]);
    const by = all[n];
    const gone = pairBefore.map((e) => all.find((x) => x.id === e.id) as OrderRecord).filter((e) => e.closeReason === "partner-filled" && !(by.soldAll && (by.filledAt ?? 0) > e.createdAt) && !(e.linkId !== null && e.linkId === by.linkId && type === "fill"));
    if (gone.length > 0) met.add(type === "release" ? "a buy that came to nothing, and a sale of everything asked about again" : by.kind === "limit-buy" ? "a buy proved late, and a sale of everything asked about again" : "a sale proved late, and another one asked about again");
  };

  /** Now and then a story is told on one asset, with drawn calls between its
   *  lines: everything is sold while a buy is being made, or while another
   *  wallet's sale has not been heard of. Left to chance those are seldom told
   *  to their end. (One that a drawn call has spoiled is left where it is.) */
  const story = async (): Promise<void> => {
    const user = pick([U1, U2] as const);
    const asset = pick(ASSETS.filter((a) => a.assetKind === "launch"));
    const between = async (): Promise<void> => {
      for (let k = Math.floor(rnd() * 3); k > 0; k -= 1) await step();
    };
    const tell = async (n: number, input: MoveInput): Promise<boolean> => {
      const o = await standingAt(n);
      if (o === null) return false;
      const pairBefore = ownBeside(o);
      const out = await move(w, label(`${input.type} #${n + 1}, in a story`), n, input);
      if (out.ok) nothingLeftOver(n, o, input.type, out, pairBefore);
      return out.ok === true;
    };
    const places = (kind: OrderKind, more: Partial<NewOrder> = {}) => place(w, label(`a ${kind}, in a story`), newOrder(user, asset, kind, more));
    const slides = async (kind: OrderKind, wallet: string | null, more: Partial<NewOrder> = {}): Promise<number | null> => {
      const { n, out } = await places(kind, more);
      const claim: MoveInput = { type: "claim", claimId: `claim-${(serial += 1)}`, attention: null, wallet };
      return out.ok && (await tell(n, { ...TRIGGER })) && (await tell(n, claim)) ? n : null;
    };
    const trade = (at: number, wallet: string | null, more: { soldAll?: true } = {}): MoveInput => ({ type: "fill", ref: `sig:S${(serial += 1)}`, at, priceUsd: null, tokensRaw: null, quoteRaw: null, tokens: null, usd: null, wallet, ...more });
    const all = { sizePct: 100 };
    const own = pick(["take-profit", "stop-loss"] as const);
    if (chance(0.6)) {
      await places(own);
      const buy = await slides("limit-buy", pick([null, "w1", "w2"]), chance(0.5) ? { tpPct: 5 } : {});
      if (buy === null) return;
      await between();
      const sale = await slides("limit-sell", "w1", all);
      const at = w.now - 500;
      if (sale === null || !(await tell(sale, trade(at, "w1", { soldAll: true })))) return;
      await between();
      if (chance(0.4)) return void (await tell(buy, letGo(w.now, null, false)));
      if (chance(0.3)) {
        await tell(buy, letGo(w.now, "unconfirmed-attempt", true));
        await between();
        await tell(buy, { type: "recover", claimId: `claim-${(serial += 1)}`, ref: null });
      }
      await tell(buy, trade(at + pick([-1, -1, -1, 0, 1]), pick([null, "w1", "w1", "w2"])));
    } else {
      const [here, there] = [await slides("limit-buy", "w1"), await slides("limit-buy", "w2")];
      if (here === null || there === null || !(await tell(here, trade(w.now - 500, "w1"))) || !(await tell(there, trade(w.now - 500, "w2")))) return;
      const late = await slides("limit-sell", "w2", all);
      const at = w.now - 500;
      await between();
      await places(own);
      const sale = await slides("limit-sell", "w1", all);
      if (late === null || sale === null || !(await tell(sale, trade(w.now - 500, "w1", { soldAll: true })))) return;
      await between();
      await tell(late, trade(at, "w2", { soldAll: true }));
    }
  };

  const step = async (): Promise<void> => {
    made += 1;
    const now = tick(w);
    const r = rnd();
    if (r < 0.2 || w.reference.ids.length === 0) {
      const call = await aPlacement(now);
      const { order, idempotencyKey } = call.args;
      // Where the call will get to, asked of the reference before it is made:
      // a replay, and a refusal for a fill in progress, end before the counts.
      const onePer = ONE_PER_ASSET[order.kind];
      const all = w.twin.all();
      const olds = all.flatMap((o, n) => (o.userId === order.userId && isLive(o.status) && sharesPlace(o.kind, order.kind) && o.parentId === null && onAsset(o, order) && (onePer || call.names.includes(n)) ? [n] : []));
      const old = olds.length > 0 ? await standingAt(olds[0]) : null;
      const replay = (await w.twin.getByKey(idempotencyKey)) !== null;
      // One that is named is looked at by itself, before the rest is read: has
      // it ended, and has it traded, or everything been sold since it was
      // placed, or as it ended?
      const asks = call.names.length > 0;
      const tradedBy = call.names.some((n) => {
        const o = all[n];
        if (o === undefined || o.userId !== order.userId || o.closedAt === null) return false;
        const { createdAt, closedAt } = o;
        if (!onePer) return o.status === "filled";
        const by = all.filter((p) => p.userId === o.userId && onAsset(p, order) && p.status === "filled" && p.soldAll && p.closedAt !== null && (p === o || (ONE_PER_ASSET[o.kind] && (p.closedAt > createdAt || p.closedAt >= closedAt))));
        if (by.length > 0 && by.every((p) => spared(all, p))) met.add("a named one sold out, and a buy that outlived that");
        return by.some((p) => !spared(all, p));
      });
      // ... or has its owner asked for something else since?
      const since = (o: OrderRecord): boolean => o.askedAt > order.askedAt;
      const again = onePer
        ? all.some((o) => o.userId === order.userId && o.kind === order.kind && o.parentId === null && onAsset(o, order) && since(o))
        : call.names.some((n) => all[n]?.userId === order.userId && (all[n].closeReason === "replaced" || (all[n].closeReason === "user" && since(all[n]))));
      const midSlide = olds.some((n) => all[n].status === "filling" || call.slid.includes(n));
      const counted = !replay && !tradedBy && !again && !call.args.askOnly && !midSlide;
      const first = asks && !replay && chance(0.3);
      const op = first ? "spotOrder.findMany" : counted && chance(0.6) ? "spotOrder.count" : "lock";
      let cut: Drawn | null = null;
      if (w.reference.ids.length > 0 && chance(0.35)) {
        const n = olds[0] ?? anOrder();
        cut = await aCut(n, old ?? (await standingAt(n)), call, now);
        // The account's lock is this placement's by then, and whoever wants it
        // has to wait.
        if (op !== "lock" && cut.locks === order.userId) cut = null;
        // A slide that begins at that very moment on the order being replaced
        // is no difference of what is done, only of which of two refusals is
        // named, the cap or the slide. `placements` holds that one, by itself.
        else if (op === "spotOrder.count" && (cut.kind === "claim" || cut.kind === "recover")) cut = null;
      }
      const [pages, swaps] = [pagesOf(), w.db.books.SpotOrderSwap.length];
      const { out, cutOut } = await make(call, "place", null, op, cut);
      const placed = out.ok === true && !out.replayed;
      if (cut === null) check(label("an order that is placed turns its wallet's page, and one that is not turns none"), pagesOf() - pages === (placed && call.page ? 1 : 0) && w.db.books.SpotOrderSwap.length === swaps, [out, pages, pagesOf()]);
      if (call.page && placed) met.add(out.replaced ? "an order with its page, in another's place" : "an order with its page");
      if (out.code === "BALANCE_UNAVAILABLE") {
        met.add(cut?.kind === "page" && !saidNo(cutOut) ? "an order whose page was turned in that moment" : "an order on a page that has gone by");
        if (cut === null) check(label("such a one leaves the others as they were"), call.names.every((n) => same(all[n] ?? null, w.twin.all()[n] ?? null)));
      }
      met.add(out.ok ? (out.replayed ? "replayed" : out.replaced ? "replaced" : "placed") : (out.code ?? "a placement that failed"));
      if (out.by) met.add("a take profit or a stop for what had been sold");
      if (onePer && out.ok && !out.replayed) {
        for (const o of call.names.map((n) => all[n])) {
          if (o?.userId !== order.userId || !onAsset(o, order) || (ONE_PER_ASSET[o.kind] && o.parentId === null)) continue;
          met.add(o.parentId !== null ? "a take profit or a stop that named one that a buy carried" : `a take profit or a stop that named a ${o.kind}`);
        }
      }
      if (out.code === "FILL_IN_PROGRESS" && !olds.some((n) => all[n].status === "filling")) met.add("one that was mid-slide when it was looked at");
      if (!onePer && asks && out.ok && !out.replayed) met.add(out.replaced ? "a limit order that took another's place" : "a limit order that named one whose place it could not take");
      if (cut && asks && op !== "lock") met.add(first ? "a cut before the one named was looked at" : "a cut after the one named was looked at");
      const scope = call.args.scope;
      const theirs = w.twin.all().filter((o) => o.userId === order.userId && onAsset(o, order) && !ONE_PER_ASSET[o.kind]);
      const [waiting, held] = [theirs.filter((o) => isLive(o.status)).length, theirs.filter(isHeld).length];
      const room = call.args.caps.limitsPerAsset;
      if (out.ok && out.replaced && (liveFor(w, order.userId, scope).length === CAPS.perUser || (!onePer && waiting + held >= room))) met.add("replaced at a cap");
      // (In words, and by the orders as they stand once it is answered.)
      if (out.ok && !out.replayed && !out.replaced && !onePer && cut === null) check(label("a new limit order"), waiting + held <= room, [waiting, held, room]);
      if (out.code === "TOO_MANY_ON_ASSET" && cut === null) {
        check(label("one limit order too many"), !onePer && waiting + held >= room && (out.held === undefined) === waiting >= room && (out.held === undefined || out.held.length === held), [waiting, held, room, out.held?.length]);
        if (out.held) met.add("a buy that is held in a new one's way");
      }
      if (call.args.short && out.code === "BUSY" && !call.args.askOnly) met.add("short of its money");
    } else if (r < 0.62) {
      const n = chance(0.3) ? aSighted() : chance(0.4) ? aSeller() : anOrder();
      const o = await standingAt(n);
      const call = aMove(n, o, now);
      const g = call.guard ?? {};
      // The call gets as far as its write only if its own first look finds the
      // order where the move starts from and the guard true of it.
      const reaches =
        o !== null &&
        canMove(o.status, call.input.type, isLate(call.input)) &&
        (g.userId === undefined || g.userId === o.userId) &&
        (g.claimId === undefined || g.claimId === o.fillClaimId) &&
        (g.pendingSince === undefined || g.pendingSince === o.pendingSince) &&
        (g.triggerCount === undefined || g.triggerCount === o.triggerCount) &&
        (g.fillAttempts === undefined || g.fillAttempts === o.fillAttempts) &&
        (g.attention === undefined || g.attention === o.attention) &&
        (g.notifiedAt === undefined || g.notifiedAt === o.lastNotifiedAt) &&
        (g.executor === undefined || g.executor === o.executor) &&
        (g.reportedAt === undefined || g.reportedAt === o.fillReportedAt);
      const op = call.locks !== null && chance(0.5) ? "lock" : "spotOrder.updateMany";
      let cut = reaches && chance(0.5) ? await aCut(n, o, call, now) : null;
      // A fill, a slide let go or a cancel has its account's lock by the time it
      // writes.
      if (cut && op === "spotOrder.updateMany" && call.locks !== null && cut.locks === call.locks) cut = null;
      const heldBefore = w.twin.all().filter(isHeld).length;
      const pairBefore = o === null ? [] : ownBeside(o);
      const { out, cutOut } = await make(call, "move", n, op, cut);
      heardBell(w, label(call.what), call.input, out);
      if (out.startedExits?.length) met.add("a buy's own exits begun");
      if (out.ok && call.input.type === "fill" && o?.kind === "limit-buy" && out.order?.putAwayAt) met.add(cut ? "a buy's tokens sold as it was being written" : "a buy that was over as it filled");
      if (out.ok && call.input.type === "fill" && o?.parentId && cut?.kind !== "put away") met.add("a buy sold by its own exit");
      if (out.ok && call.input.type === "fill" && cut === null && o) {
        if (o.parentId === null && w.twin.all().filter(isHeld).length < heldBefore) met.add("buys ended by a sale of everything");
        // The asset's own two, placed before a sale of everything: over with
        // it, unless there is a buy that it did not take.
        const now = await standingAt(n);
        const theirs = pairBefore.filter((e) => now !== null && now.soldAll && e.createdAt < (now.filledAt ?? 0) && (e.linkId === null || e.linkId !== now.linkId));
        for (const e of theirs) {
          const stood = isLive((await w.twin.get(e.id))?.status ?? "cancelled");
          check(label(`${e.id} beside a sale of everything`), stood === spared(w.twin.all(), now as OrderRecord), [e, now]);
          met.add(stood ? "a sale of everything that a buy outlived" : "a sale of everything that ended the asset's own");
        }
      }
      if (out.ok && cut === null && o) nothingLeftOver(n, o, call.input.type, out, pairBefore);
      met.add(out.ok ? `${call.input.type}: done` : out.tradeUsed ? "a trade that was used" : out.current === null ? "nobody's order" : "a move that came too late");
      if (out.ok && isLate(call.input)) met.add("a trade that turned up after its order had ended");
      if (out.ok && call.input.type === "release" && out.order?.status !== "triggered") met.add("a slide let go that ended its order");
      else if (out.ok && call.input.type === "release") {
        met.add(out.notificationId ? "a slide let go, and its owner told" : "a slide let go, and nobody told");
        if (o?.fillEndedAt) met.add("a slide let go again, over when it first was");
      }
      if (out.ok && call.input.type === "claim" && o?.fillEndedAt) {
        met.add("a new slide, with the last one's end gone");
        if (o.attention !== null) met.add(call.input.attention === null ? "a new slide, the last one settled" : "a new slide, the last one's warning standing");
      }
      const against = (cut as { against?: string } | null)?.against;
      if (against && !saidNo(cutOut) && !out.ok) met.add(`${against} that won`);
    } else if (r < 0.7) {
      const n = chance(0.5) ? aWaiting() : anOrder();
      const o = await standingAt(n);
      const call = aSighting(n, o, now);
      const cut = chance(0.45) ? await aCut(n, o, call, now) : null;
      const { got } = await make(call, "setPending", n, "spotOrder.updateMany", cut);
      if (got === true) met.add("a sighting kept");
      else if (o?.status === "open") met.add(cut ? `${(cut as { against?: string }).against ?? "something else"} that won` : "a sighting older than the last reading");
    } else if (r < 0.74) {
      const n = chance(0.7) ? aSighted() : anOrder();
      const o = await standingAt(n);
      const call = aDrop(some(n), now, awayAt(o, now));
      const cut = chance(0.5) ? await aCut(n, o, call, now) : null;
      await make(call, "clearPending", n, "spotOrder.updateMany", cut);
      const is = await standingAt(n);
      if (is?.status !== "open") return;
      if (is.pendingSince === now) met.add("a newer sighting that won");
      else if (o?.pendingSince) met.add(is.pendingSince === null ? "a sighting dropped" : "a sighting newer than the reading that would drop it");
    } else if (r < 0.79) {
      const n = chance(0.35) ? aSliding() : anOrder();
      const o = await standingAt(n);
      const named = some(n);
      const call = aLook(named, o, now);
      const cut = chance(0.35) ? await aCut(n, o, call, now) : null;
      await make(call, "stampChecked", n, "spotOrder.updateMany", cut);
      if (o?.status === "filling" && cut === null) met.add(named.length > 1 ? "a look at several, one of them mid-fill" : "a look at one order, mid-fill");
    } else if (r < 0.83) {
      const n = chance(0.8) ? aBuy(chance(0.8)) : anOrder();
      const o = await standingAt(n);
      const call = aPutAway(n, o, now);
      const own = exitsOfIt(o);
      const reaches = o !== null && isHeld(o) && call.user === o.userId;
      // Before the lock; before the buy's own write; or before the write that
      // ends the first of its exits, once they have been looked at.
      const at = !reaches ? 0 : pick(own.length > 0 ? [0, 1, 2, 2, 2] : [0, 1]);
      let cut = chance(0.65) ? await aCut(n, o, call, now) : null;
      if (cut && at > 0 && cut.locks === call.locks) cut = null;
      const { out } = await make(call, "putAway", n, at === 0 ? "lock" : "spotOrder.updateMany", cut, at === 2 ? 1 : 0);
      if (!out.ok) met.add(out.current === null ? "nobody's order" : "not a buy that filled");
      else if (o?.putAwayAt) met.add("a buy put away again");
      else met.add(w.twin.all().some((e) => e.parentId === o?.id && e.status === "filling") ? "a buy put away, one of its exits mid-slide" : "a buy put away");
      if (at === 2 && cut) met.add("an exit that moved as its buy was put away");
    } else if (r < 0.89) {
      const n = anOrder();
      const o = await standingAt(n);
      const call = aReport(n, o, now);
      const { got } = await make(call, "keepReport", n, "spotOrder.updateMany", chance(0.35) ? await aCut(n, o, call, now) : null);
      met.add(got === true ? "a report kept" : "a report not kept");
    } else if (r < 0.905) {
      // (Often one whose last slide left a warning: a look may settle it.)
      const warned = w.twin.all().flatMap((o, m) => (o.attention !== null ? [m] : []));
      const n = warned.length > 0 && coin() < 0.4 ? draw(warned) : anOrder();
      const detail = chance(0.5) ? null : "from the browser";
      await both(w, label("note"), (s) => s.store.note(id(s, n), "reported", detail, now));
      const o = await standingAt(n);
      if (o) {
        const there = await soldWith(w, label("has it sold all, with that line"), o.userId, o, "from the browser");
        met.add(there !== null ? "a line found on an order that sold all" : "a line not on such an order");
      }
      const none = chance(0.5) ? undefined : (o?.fillAttempts ?? 0) - (chance(0.2) ? 1 : 0);
      await both(w, label("a look for its slide's trade, stamped"), (s) => andAfter(s, [n], s.store.stampSearched(id(s, n), now, none)));
      if (none !== undefined && o?.attention && (await standingAt(n))?.attention === null) met.add("a look that ended a warning");
      met.add(o && (o.status === "open" || o.status === "triggered") ? "a look for a trade stamped" : "a look for a trade that stamps nothing");
    } else if (r < 0.92) {
      const n = chance(0.9) ? aStock() : anOrder();
      const o = await standingAt(n);
      const call = aSplit(n, o, now);
      const cut = chance(0.45) ? await aCut(n, o, call, now) : null;
      const { got, cutOut } = await make(call, "putInShares", n, "spotOrder.updateMany", cut);
      const against = (cut as { against?: string } | null)?.against;
      if (got !== false) met.add(o?.status === "triggered" ? "a ready stock that split" : "a stock that split");
      else if (against && !saidNo(cutOut)) met.add(`${against} that won over a split`);
      else met.add(o?.status === "filling" ? "a split of an order mid-fill" : "a split that was none");
    } else if (r < 0.94) {
      const n = anOrder();
      const o = await standingAt(n);
      const call = aHandover([...new Set(some(n))], o, now);
      // (Before it has looked which there are: one that is somebody else's by
      // the time it is written is no longer one of them.)
      const { got } = await make(call, "handTo", n, "spotOrder.findMany", chance(0.4) ? await aCut(n, o, call, now) : null);
      met.add(got === 0 ? "nobody's to hand over" : Number(got) > 1 ? "several handed over" : "one handed over");
    } else if (r < 0.95) {
      const n = anOrder();
      const key = keys.length ? pick(keys) : "nobody:none";
      await both(w, label("get"), (s) => s.store.get(id(s, n)));
      await both(w, label("getByKey"), (s) => s.store.getByKey(key));
    } else {
      const scope = pick(SCOPES);
      const asset = chance(0.5) ? undefined : (({ chain, address }) => ({ chain, address }))(pick(ASSETS));
      const statuses = chance(0.5) ? undefined : ORDER_STATUSES.filter(() => chance(0.4));
      const limit = pick([0, 1, 3, 200, -1]);
      const user = pick([U1, U2]);
      const most = pick([0, 2, 5, 1_000]);
      const after = chance(0.3) ? null : anOrder();
      const held = chance(0.3) ? { held: true as const } : {};
      const latest = chance(0.4) ? { latest: "ended" as const } : {};
      await both(w, label("listForUser"), (s) => s.store.listForUser(user, { scope, asset, statuses, limit, ...held, ...latest }));
      await both(w, label("listLive"), (s) => s.store.listLive(most, scope, after === null ? null : id(s, after)));
    }
  };

  try {
    while (made < calls && failed - before < 5) {
      await step();
      if (coin() < 0.12) await books();
      if (chance(0.008)) await story();
      if (w.reference.ids.length > 10 && chance(0.01)) {
        // A look of the watcher's, with drawn calls between its pages.
        const pages = await walk(w, `a look with calls ${made} on cut in between its pages (seed ${seed})`, pick([2, 3, 5]), async () => {
          for (let k = Math.floor(rnd() * 4); k > 0; k -= 1) await step();
        }, true);
        if (pages > 2) met.add("a look of several pages");
      }
    }
  } catch (e) {
    check(`the generated calls ran to their end (seed ${seed}, stopped at call ${made})`, false, e instanceof Error ? (e.stack ?? e.message) : String(e));
  }

  const lines = new Set(w.db.events.map((e) => `${String(e.type)}${e.type === "cancelled" ? `:${String(e.detail)}` : ""}`));
  const EVERY_LINE = ["placed", "triggered", "rearmed", "handed-back", "handed", "claimed", "recovered", "reported", "released", "filled", "failed", "expired", "put-away", "split", "cancelled:user", "cancelled:replaced", "cancelled:partner-filled"];
  const EVERYTHING = [
    ...["placed", "replayed", "replaced", "replaced at a cap", "TOO_MANY_ORDERS", "TOO_MANY_ON_ASSET", "FILL_IN_PROGRESS", "ALREADY_FILLED", "CHANGED_SINCE", "BUSY", "a buy that is held in a new one's way", "short of its money"],
    ...["a sale of everything that a buy outlived", "a sale of everything that ended the asset's own", "a named one sold out, and a buy that outlived that"],
    ...["a buy that came to nothing, and a sale of everything asked about again", "a buy proved late, and a sale of everything asked about again", "a sale proved late, and another one asked about again"],
    ...["a limit order that took another's place", "a limit order that named one whose place it could not take", "a cut before the one named was looked at", "a cut after the one named was looked at", "a take profit or a stop for what had been sold", "a take profit or a stop that named one that a buy carried", "a take profit or a stop that named a limit-sell", "one that was mid-slide when it was looked at"],
    ...NAMES.map((m) => `${m}: done`),
    ...["a trade that was used", "nobody's order", "a move that came too late", "a report kept", "a report not kept", "a trade named before its order's end"],
    ...["a line found on an order that sold all", "a line not on such an order"],
    ...["a sighting kept", "a sighting older than the last reading", "a sighting dropped", "a sighting newer than the reading that would drop it"],
    ...["a cut that made the call say no", "a cut that the call went past"],
    ...["a slide let go, and its owner told", "a slide let go, and nobody told", "a slide let go again, over when it first was", "a new slide, with the last one's end gone", "a new slide, the last one settled", "a new slide, the last one's warning standing"],
    ...["a trade that turned up after its order had ended", "a slide let go that ended its order"],
    ...["a stock that split", "a ready stock that split", "a split that was none", "a split of an order mid-fill", "the same split that won over a split", "a newer reading that won over a split"],
    ...["a report that won", "a dropped sighting that won", "a new sighting that won", "a newer reading that won", "a newer sighting that won", "a new time ready that won", "the same trade that won", "a slide that came and went that won", "another word about the last slide that won", "somebody else to fill it that won"],
    ...["nobody's to hand over", "one handed over", "several handed over"],
    ...["a look at one order, mid-fill", "a look at several, one of them mid-fill", "a look for a trade stamped", "a look for a trade that stamps nothing", "a look that ended a warning"],
    ...["a buy's own exits begun", "a buy sold by its own exit", "buys ended by a sale of everything", "a buy that was over as it filled", "a buy's tokens sold as it was being written", "a buy put away", "a buy put away again", "a buy put away, one of its exits mid-slide", "an exit that moved as its buy was put away", "not a buy that filled"],
    ...["a page written", "a page that was not the next one", "a page turned by another in that moment", "a page turned by a swap's end in that moment", "a swap begun", "the end of a swap", "a swap that had come to something after all", "nothing new of a swap", "the end of a swap, as another writes there"],
    ...["an order with its page", "an order with its page, in another's place", "an order on a page that has gone by", "an order whose page was turned in that moment"],
    ...["something that an order left", "what an order left, put in a book", "a book with swaps in it"],
    "a look of several pages",
  ];
  // A short run, asked for by hand, need not have come through everything.
  if (calls >= 3_000 && failed === before) {
    check(
      `the generator wrote every line of history there is, linked a pair and rang the bell (seed ${seed})`,
      EVERY_LINE.every((l) => lines.has(l)) && w.db.orders.some((o) => o.linkId !== null) && w.db.bells.length > 0,
      EVERY_LINE.filter((l) => !lines.has(l))
    );
    // (What is rare may be missing from one world, and not from all of them.)
    unmet = unmet === null ? EVERYTHING.filter((m) => !met.has(m)) : unmet.filter((m) => !met.has(m));
  }
  await reckon(w, `the generated calls (seed ${seed}, ${w.reference.ids.length} orders)`);
  if (failed > before) {
    console.log(`      this world again, by itself: npx tsx src/lib/orders/server/prismaStore.check.ts --seed ${seed} --calls ${calls}`);
  }
}

/** What none of the worlds has come through yet; null until one was whole. */
let unmet: string[] | null = null;

/** `--seed 7 --calls 4000`: one drawn world, by itself. */
function askedFor(): { seed: number; calls: number } | null {
  const given = (name: string): number | null => {
    const i = process.argv.indexOf(name);
    const n = i === -1 ? Number.NaN : Number(process.argv[i + 1]);
    return Number.isInteger(n) && n >= 0 ? n : null;
  };
  const seed = given("--seed");
  // The reference numbers its rows in four digits; past ten thousand of them
  // its ids no longer rise, and the two stores' lists would differ by that.
  return seed === null ? null : { seed, calls: Math.min(given("--calls") ?? 4_000, 20_000) };
}

async function main(): Promise<void> {
  const only = askedFor();
  if (only) {
    createStore = loadStore();
    await generated(only.seed, only.calls);
    finished = true;
    console.log(`prismaStore: ${passed} passed, ${failed} failed`);
    if (failed > 0) process.exitCode = 1;
    return;
  }

  names();
  numbers();
  words();
  await rows();
  wheres();
  refusals();
  await standIn();

  createStore = loadStore();
  await scripted();
  await changed();
  await oneToAChart();
  await booksKept();
  await booksRaced();
  await soldOut();
  await outlived();
  await askedLater();
  await carried();
  await endsRaced();
  await atTheEdges();
  await races();
  await placements();
  await inLine();
  await walks();
  await allOrNothing();
  await databaseOnly();
  for (const seed of [20261223, 7, 1971]) await generated(seed, 4_000);
  check("the drawn worlds between them came through everything a store can answer, and every race", unmet !== null && (unmet as string[]).length === 0, unmet);

  finished = true;
  console.log(`prismaStore: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => {
  finished = true;
  console.log(`FAIL  the check itself threw: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
  console.log(`prismaStore: ${passed} passed, ${failed + 1} failed`);
  process.exitCode = 1;
});
