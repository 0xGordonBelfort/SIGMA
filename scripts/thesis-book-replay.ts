// thesis-book-replay — replays a file in the shared format of
// test/vectors/thesis-book.json through the TypeScript port of the thesis
// order book (src/lib/thesis/book) and compares every figure the file records.
//
// Each scenario's market is rebuilt from its own terms, whatever rates and
// config they hold: no default is assumed, and the recorded rates need only
// come back unchanged through ratesForMarket's fold for their author and
// creator. Each step's inputs (op, t, key, kind, price, qty, tif, amount,
// target) go through the port, and the port's answer is compared with the
// step's record field by field: result or refusal name, order id, each fill
// (maker id and key, maker kind, type, x, qty, maker and taker value and rake,
// maker_left), pulled, paid, rested, lock, outcome, ended orders, and the
// state after it — status, sets, each leg, both flags, vault, next_id, the
// bids and asks in priority order, and every position tuple including R12's
// stored window. After every step the port's market must pass R11, and a
// refused step must leave it untouched; an accepted placement must equal
// `quote` run on the state before it, and the keys that quote names must be
// the ones the placement booked. Then the settlements (payouts, legs, rule,
// total, and the total against the vault), the file's value/rake/lock/seed
// tables, its constants, and the coverage counters in its about block,
// recomputed.
//
// A malformed figure, an unknown name or a missing field is a mismatch, never
// a crash: an input the port cannot run ends that scenario's replay there.
//
//   npx tsx scripts/thesis-book-replay.ts [--file <path>] [--scenario <name>]... [--max <n>]
//
// Prints counts; exits 1 on any mismatch (2 on a bad argument). `replayFile`
// and `replayDocument` are exported for the gate.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as B from "../src/lib/thesis/book";

export const DEFAULT_FILE = join(__dirname, "..", "test", "vectors", "thesis-book.json");

/** One figure the port and the file disagree on. */
export interface Mismatch {
  /** A scenario's name, or a section: constants, value, rake.fills,
   *  rake.splits, lock, seed, coverage, file. */
  where: string;
  /** Within a scenario: "terms", "step" or "settlement"; else the section. */
  part: string;
  /** The step's index in its scenario (the create is 0), the settlement's,
   *  or the entry's in its section; -1 for none. */
  index: number;
  path: string;
  engine: string;
  file: string;
}

export interface ReplayOptions {
  /** Replay only these scenarios (by exact name); coverage is then skipped. */
  scenarios?: readonly string[];
}

export interface ReplayReport {
  scenarios: number;
  steps: number;
  settlements: number;
  sections: Record<"constants" | "value" | "rake.fills" | "rake.splits" | "lock" | "seed", number>;
  coverageCounters: number;
  /** Steps after which R11 was checked on the port's market. */
  invariantSteps: number;
  checks: number;
  mismatchCount: number;
  /** The first 10,000 mismatches, in replay order. */
  mismatches: Mismatch[];
}

type J = string | boolean | J[] | { [k: string]: J };
type Obj = Record<string, unknown>;

const MISMATCHES_KEPT = 10_000;
const DEC = /^(0|[1-9][0-9]*)$/;
const SIGNED = /^(0|-?[1-9][0-9]*)$/;
const U8 = 0xffn;
const U16 = 0xffffn;
const U32 = 0xffff_ffffn;

function isObj(x: unknown): x is Obj {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

function field(o: Obj, k: string): unknown {
  return Object.hasOwn(o, k) ? o[k] : undefined;
}

/** A value in full, bigints marked, for equality. */
function exact(x: unknown): string {
  return JSON.stringify(x, (_k, v) => (typeof v === "bigint" ? `${v}n` : v));
}

function show(x: unknown): string {
  if (x === undefined) return "(absent)";
  const s = typeof x === "string" ? JSON.stringify(x) : JSON.stringify(x, (_k, v) => (typeof v === "bigint" ? `${v}` : v));
  if (s === undefined) return String(x);
  return s.length > 160 ? `${s.slice(0, 157)}...` : s;
}

class Checker {
  checks = 0;
  count = 0;
  readonly kept: Mismatch[] = [];

  miss(at: Omit<Mismatch, "path" | "engine" | "file">, path: string, engine: string, file: string): void {
    this.count += 1;
    if (this.kept.length < MISMATCHES_KEPT) this.kept.push({ ...at, path, engine, file });
  }

  /** Compare the port's record `got` with the file's `want`, leaf by leaf. */
  diff(at: Omit<Mismatch, "path" | "engine" | "file">, path: string, got: J, want: unknown): void {
    const sub = (k: string | number) => (typeof k === "number" ? `${path}[${k}]` : path ? `${path}.${k}` : k);
    if (Array.isArray(got)) {
      this.checks += 1;
      if (!Array.isArray(want)) return this.miss(at, path, `an array of ${got.length}`, show(want));
      if (got.length !== want.length) this.miss(at, `${path}.length`, String(got.length), String(want.length));
      for (let i = 0; i < Math.min(got.length, want.length); i++) this.diff(at, sub(i), got[i], want[i]);
      return;
    }
    if (typeof got === "object") {
      this.checks += 1;
      if (!isObj(want)) return this.miss(at, path, "an object", show(want));
      for (const k of Object.keys(got)) this.diff(at, sub(k), got[k], field(want, k));
      for (const k of Object.keys(want)) if (!Object.hasOwn(got, k)) this.miss(at, sub(k), "(no such field)", show(want[k]));
      return;
    }
    this.checks += 1;
    if (got !== want) this.miss(at, path, show(got), show(want));
  }
}

/* ── reading the file's figures ── */

function uint(x: unknown, max: bigint): bigint | null {
  if (typeof x !== "string" || !DEC.test(x)) return null;
  const v = BigInt(x);
  return v <= max ? v : null;
}

function i64(x: unknown): bigint | null {
  if (typeof x !== "string" || !SIGNED.test(x)) return null;
  const v = BigInt(x);
  return v >= B.I64_MIN && v <= B.I64_MAX ? v : null;
}

const RATE_SETS: Record<string, B.Rates> = { creator_is_author: B.CREATOR_IS_AUTHOR, three_one_one: B.THREE_ONE_ONE };

function ratesName(r: B.Rates): string {
  for (const [name, set] of Object.entries(RATE_SETS)) {
    if (set.rakeBps === r.rakeBps && set.authorBps === r.authorBps && set.creatorBps === r.creatorBps) return name;
  }
  return "other";
}

/** A market's rates as ratesForMarket gives them back from their own legs
 *  (Sigma's being the total less the two others) for this author and
 *  creator, as "total/author/creator"; or why it cannot. */
function refolded(r: B.Rates, authorCreates: boolean): string {
  const sigma = r.rakeBps - r.authorBps - r.creatorBps;
  if (sigma < 0) return "legs over their total";
  try {
    const f = B.ratesForMarket(sigma, r.authorBps, r.creatorBps, authorCreates);
    return `${f.rakeBps}/${f.authorBps}/${f.creatorBps}`;
  } catch (e) {
    if (e instanceof B.BookError) return e.code;
    throw e;
  }
}

/* ── the port's records, in the file's shape ── */

const s = (x: bigint | number): string => x.toString();

function fillJ(f: B.Fill): J {
  return {
    maker_id: s(f.makerId),
    maker: f.maker,
    maker_kind: f.makerKind,
    type: f.fillType,
    x: s(f.x),
    qty: s(f.qty),
    maker_value: s(f.makerValue),
    maker_rake: s(f.makerRake),
    taker_value: s(f.takerValue),
    taker_rake: s(f.takerRake),
    maker_left: s(f.makerLeft),
  };
}

function endedJ(r: B.Returned, reason: B.EndReason): J {
  return { id: s(r.id), key: r.owner, kind: r.kind, price: s(r.price), left: s(r.left), lock: s(r.lock), reason };
}

function stateJ(sim: B.Sim): J {
  const side = (sd: B.Side): J =>
    sim.book.orders(sd).map((i) => {
      const sl = sim.book.slot(i);
      const k = sim.book.kind(i);
      return [s(B.axis(k, sl.price)), s(sl.id), sl.owner, k, s(sl.price), s(sl.left), s(sl.lock)];
    });
  const m = sim.m;
  return {
    status: m.status === "open" ? "open" : "voided",
    sets: s(m.sets),
    leg_sigma: s(m.legs.sigma),
    leg_author: s(m.legs.author),
    leg_creator: s(m.legs.creator),
    any_fill: m.anyFill,
    any_transfer: m.anyTransfer,
    vault: s(sim.vault),
    next_id: s(m.nextId),
    bids: side("bid"),
    asks: side("ask"),
    positions: sim.keys.map((k) => {
      const p = sim.position(k);
      const money = [sim.moneyIn.get(k) ?? 0n, sim.moneyOut.get(k) ?? 0n];
      return [k, ...[p.yes, p.no, p.paidValue, p.rakePaid, p.credit, ...money, p.window.start, p.window.count].map(s)];
    }),
  };
}

interface Inputs {
  key: string;
  kind: string;
  price: string;
  qty: string;
  tif: string;
  amount: string;
  target: string;
}

/** A step's outputs; any left out is "0" ("" for the outcome). */
type StepOut = Partial<Record<"id" | "pulled" | "paid" | "rested" | "lock" | "outcome", string>>;

function stepJ(op: string, t: bigint, inputs: Inputs, result: string, out: StepOut, fills: J[], ended: J[], state: J): J {
  return {
    op,
    t: s(t),
    ...inputs,
    result,
    id: out.id ?? "0",
    fills,
    pulled: out.pulled ?? "0",
    paid: out.paid ?? "0",
    rested: out.rested ?? "0",
    lock: out.lock ?? "0",
    outcome: out.outcome ?? "",
    ended,
    state,
  };
}

/* ── coverage, as the generator tallies it ── */

class Tally {
  steps = 0;
  fills = new Map<string, number>(B.FILL_TYPES.map((t) => [t, 0]));
  outcomes = new Map<string, number>(B.OUTCOMES.map((o) => [o, 0]));
  evictions = 0;
  refusals = new Map<string, number>();
  voids = { refund: 0, half: 0 };
  seedCancels = 0;
  seedEvictions = 0;
  partyNoOrders = 0;
  creatorsNotAuthor = 0;
  fullExits = 0;
  fullExitsUnderMin = 0;
  halts = 0;
  exitsRefusedResting = 0;
  partialsRefused = 0;
  haltSwitches = 0;
  windowRestarts = 0;
  clockedSteps = 0;
  overFreeRefused = 0;
  twoSmallSellsStates = 0;
  exitsAfterEviction = 0;
  exitsEvictingOwn = 0;
  haltedWhileLimited = 0;

  json(): Record<string, J> {
    const n = (x: number) => String(x);
    const map = (m: Map<string, number>) => Object.fromEntries([...m].map(([k, v]) => [k, n(v)]));
    return {
      steps: n(this.steps),
      fills: map(this.fills),
      outcomes: map(this.outcomes),
      evictions: n(this.evictions),
      refusals: Object.fromEntries([...this.refusals].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, n(v)])),
      voids: { refund: n(this.voids.refund), half: n(this.voids.half) },
      seed_cancels: n(this.seedCancels),
      seed_evictions: n(this.seedEvictions),
      author_or_creator_no_orders: n(this.partyNoOrders),
      random_creators_not_author: n(this.creatorsNotAuthor),
      full_exits: n(this.fullExits),
      full_exits_under_min_trade: n(this.fullExitsUnderMin),
      halts: n(this.halts),
      full_exits_refused_while_a_sell_rests: n(this.exitsRefusedResting),
      partial_sells_under_min_trade_refused: n(this.partialsRefused),
      halt_switches: n(this.haltSwitches),
      window_restarts: n(this.windowRestarts),
      steps_after_t0: n(this.clockedSteps),
      sells_over_the_free_balance_under_min_trade_refused: n(this.overFreeRefused),
      states_with_two_sells_under_min_trade_on_one_side: n(this.twoSmallSellsStates),
      full_exits_after_the_keys_sell_was_evicted: n(this.exitsAfterEviction),
      full_exits_evicting_the_keys_own_order: n(this.exitsEvictingOwn),
      feed_halted_buys_by_rate_limited_keys: n(this.haltedWhileLimited),
    };
  }
}

/** Risk 13's state: a key resting two or more sells of one kind, each worth
 *  under min_trade at its own price and left. */
function twoSmallSells(sim: B.Sim): boolean {
  const n = new Map<string, number>();
  for (const sl of sim.book.slots) {
    const k = B.kindFromCode(sl.kind);
    if (k === null || B.isBuy(k) || B.value(sl.left, sl.price) >= sim.m.minTrade) continue;
    const at = `${sl.owner}\u0000${sl.kind}`;
    n.set(at, (n.get(at) ?? 0) + 1);
  }
  return [...n.values()].some((c) => c >= 2);
}

/** Everything a refusal must leave as it was. */
function fingerprint(sim: B.Sim): string {
  const b = sim.book;
  const snapshot = { m: sim.m, count: b.count, head: b.head, tail: b.tail, slots: b.slots, pos: [...sim.pos], in: [...sim.moneyIn], out: [...sim.moneyOut], vault: sim.vault, now: sim.now, closed: sim.closed };
  return JSON.stringify(snapshot, (_k, v) => (typeof v === "bigint" ? `${v}n` : v));
}

/* ── one scenario ── */

const SCENARIO_FIELDS = ["name", "about", "rates", "rake_bps", "author_bps", "creator_bps", "author", "creator", "keys", "sells", "side_cap", "fill_cap", "min_trade", "min_seed", "max_seed", "rate_max", "rate_window", "closes_at", "steps", "settlements"];
const OPS = ["create", "place", "cancel", "cancel_market", "withdraw", "close", "halt"];
const NO_INPUTS: Inputs = { key: "", kind: "", price: "0", qty: "0", tif: "", amount: "0", target: "0" };

interface Counts {
  steps: number;
  settlements: number;
  invariantSteps: number;
}

function replayScenario(c: Checker, raw: unknown, index: number, tally: Tally | null, counts: Counts): void {
  const name = isObj(raw) && typeof raw.name === "string" ? raw.name : `scenarios[${index}]`;
  const terms = { where: name, part: "terms", index: -1 };
  if (!isObj(raw)) return c.miss(terms, "", "a scenario object", show(raw));
  const sc = raw;
  for (const k of Object.keys(sc)) if (!SCENARIO_FIELDS.includes(k)) c.miss(terms, k, "(no such field)", show(sc[k]));
  for (const k of SCENARIO_FIELDS) if (!Object.hasOwn(sc, k)) c.miss(terms, k, "a field", "(absent)");
  if (typeof field(sc, "about") !== "string") c.miss(terms, "about", "a string", show(field(sc, "about")));

  // The terms: any malformed one ends the scenario here.
  const bad = (path: string, want: string) => {
    c.miss(terms, path, want, show(field(sc, path)));
    return null;
  };
  const keysRaw = field(sc, "keys");
  const keys = Array.isArray(keysRaw) && keysRaw.every((k) => typeof k === "string" && k !== "") ? (keysRaw as string[]) : bad("keys", "a list of names");
  const a = field(sc, "author");
  const cr = field(sc, "creator");
  const author = typeof a === "string" && keys?.includes(a) ? a : bad("author", "one of the keys");
  const creator = typeof cr === "string" && keys?.includes(cr) ? cr : bad("creator", "one of the keys");
  const num = (k: string, max: bigint) => uint(field(sc, k), max) ?? bad(k, `a decimal under ${max + 1n}`);
  const rakeBps = num("rake_bps", U16);
  const authorBps = num("author_bps", U16);
  const creatorBps = num("creator_bps", U16);
  const sideCap = num("side_cap", U16);
  const fillCap = num("fill_cap", U8);
  const minTrade = num("min_trade", B.U64_MAX);
  const minSeed = num("min_seed", B.U64_MAX);
  const maxSeed = num("max_seed", B.U64_MAX);
  const rateMax = num("rate_max", U16);
  const rateWindow = num("rate_window", U32);
  const closesAt = i64(field(sc, "closes_at")) ?? bad("closes_at", "an i64");
  const sellsRaw = field(sc, "sells");
  const sells = typeof sellsRaw === "boolean" ? sellsRaw : bad("sells", "true or false");
  const stepsRaw = field(sc, "steps");
  const steps = Array.isArray(stepsRaw) && stepsRaw.length > 0 ? (stepsRaw as unknown[]) : bad("steps", "a non-empty list");
  const settlementsRaw = field(sc, "settlements");
  const settlements = Array.isArray(settlementsRaw) ? (settlementsRaw as unknown[]) : bad("settlements", "a list");
  if (keys !== null && new Set(keys).size !== keys.length) c.miss(terms, "keys", "each name once", show(keys));
  if (
    keys === null || author === null || creator === null || rakeBps === null || authorBps === null || creatorBps === null ||
    sideCap === null || fillCap === null || minTrade === null || minSeed === null || maxSeed === null || rateMax === null ||
    rateWindow === null || closesAt === null || sells === null || steps === null || settlements === null || new Set(keys).size !== keys.length
  ) {
    return;
  }
  const rates: B.Rates = { rakeBps: Number(rakeBps), authorBps: Number(authorBps), creatorBps: Number(creatorBps) };
  // The rates' name, and their fold: the scenario's own legs, run back
  // through ratesForMarket for this author and creator, come back unchanged
  // (book.rs folds the creator's leg into the author's when one key is both,
  // so such a market has no creator leg). No config's legs are assumed: a
  // file whose markets use other rates replays as recorded.
  c.diff(terms, "rates", ratesName(rates), field(sc, "rates"));
  c.diff(terms, "rake_bps/author_bps/creator_bps", refolded(rates, author === creator), `${rakeBps}/${authorBps}/${creatorBps}`);
  if (tally !== null && name.startsWith("random") && author !== creator) tally.creatorsNotAuthor += 1;

  // Step 0: the create, which posts the seed.
  const at = (i: number) => ({ where: name, part: "step", index: i });
  const st0 = steps[0];
  if (!isObj(st0) || st0.op !== "create") return c.miss(at(0), "op", '"create"', show(isObj(st0) ? st0.op : st0));
  const price = uint(st0.price, U8);
  const amount = uint(st0.amount, B.U64_MAX);
  if (price === null || amount === null) return c.miss(at(0), price === null ? "price" : "amount", "a decimal figure", show(price === null ? st0.price : st0.amount));
  let sim: B.Sim;
  let seeded: B.Seeded;
  try {
    ({ sim, seeded } = B.Sim.create(
      { keys, author, creator, rates, minTrade, sideCap: Number(sideCap), fillCap: Number(fillCap), sells, minSeed, maxSeed, rateMax: Number(rateMax), rateWindow: Number(rateWindow), closesAt },
      amount,
      Number(price),
    ));
  } catch (e) {
    return c.miss(at(0), "result", e instanceof Error ? (e instanceof B.BookError ? e.code : e.message) : String(e), show(st0.result));
  }
  const seedInputs: Inputs = { ...NO_INPUTS, key: creator, kind: "BUY_YES", price: s(price), qty: s(seeded.qty), tif: "GTC", amount: s(amount) };
  const seedOut = { id: s(B.SEED_ID), pulled: s(seeded.pulled), rested: s(seeded.qty), lock: s(seeded.pulled), outcome: "rest" };
  c.diff(at(0), "", stepJ("create", 0n, seedInputs, "ok", seedOut, [], [], stateJ(sim)), st0);
  counts.steps += 1;
  if (tally !== null) {
    tally.steps += 1;
    tally.twoSmallSellsStates += Number(twoSmallSells(sim));
  }
  for (const v of sim.check()) c.miss(at(0), "R11", v, "holds");
  counts.invariantSteps += 1;

  const evictedSells: string[] = [];
  for (let i = 1; i < steps.length; i++) {
    const st = steps[i];
    const loc = at(i);
    if (!isObj(st)) return c.miss(loc, "", "a step object", show(st));
    const opName = st.op;
    if (typeof opName !== "string" || !OPS.includes(opName) || opName === "create") {
      return c.miss(loc, "op", "place, cancel, cancel_market, withdraw, close or halt", show(opName));
    }
    // The inputs: an unknown name or a malformed figure ends the replay here.
    const key = st.key;
    const needsKey = opName !== "close" && opName !== "halt";
    if (needsKey && (typeof key !== "string" || !keys.includes(key))) return c.miss(loc, "key", "one of the keys", show(key));
    let op: B.Op;
    let inputs: Inputs = { ...NO_INPUTS, key: needsKey ? (key as string) : "" };
    if (opName === "place") {
      const kind = typeof st.kind === "string" && (B.KINDS as readonly string[]).includes(st.kind) ? (st.kind as B.Kind) : null;
      const tif = typeof st.tif === "string" && (B.TIFS as readonly string[]).includes(st.tif) ? (st.tif as B.Tif) : null;
      const p = uint(st.price, U8);
      const q = uint(st.qty, B.U64_MAX);
      if (kind === null) return c.miss(loc, "kind", "an order kind", show(st.kind));
      if (tif === null) return c.miss(loc, "tif", "GTC or IOC", show(st.tif));
      if (p === null) return c.miss(loc, "price", "a decimal under 256", show(st.price));
      if (q === null) return c.miss(loc, "qty", "a u64 decimal", show(st.qty));
      op = { op: "place", key: key as string, order: { kind, price: Number(p), qty: q, tif } };
      inputs = { ...inputs, kind, price: s(p), qty: s(q), tif };
    } else if (opName === "cancel") {
      const id = uint(st.target, B.U64_MAX);
      if (id === null) return c.miss(loc, "target", "a u64 decimal", show(st.target));
      op = { op: "cancel", key: key as string, id };
      inputs = { ...inputs, target: s(id) };
    } else if (opName === "cancel_market" || opName === "withdraw") {
      op = { op: opName, key: key as string };
    } else {
      op = { op: opName as "close" | "halt" };
    }
    // The clock: every step but the close is run at its own t. The close sets
    // its own (closes_at on an open market), which the record then compares.
    if (opName !== "close") {
      const t = i64(st.t);
      if (t === null) return c.miss(loc, "t", "an i64 decimal", show(st.t));
      if (t < sim.now) c.miss(loc, "t", `at least ${sim.now} (the clock never goes back)`, show(st.t));
      else sim.at(t);
    }

    const before = sim.clone();
    let done: B.Done | null = null;
    let refusal: B.BookErrorName | null = null;
    try {
      done = sim.run(op);
    } catch (e) {
      if (!(e instanceof B.BookError)) return c.miss(loc, "engine", `threw ${e instanceof Error ? e.message : String(e)}`, "a result");
      refusal = e.code;
    }
    if (refusal !== null && fingerprint(sim) !== fingerprint(before)) {
      c.miss(loc, "refusal", `${refusal} changed the market`, "a refusal changes nothing");
      sim = before;
    }

    let record: J;
    try {
      const out: StepOut = {};
      const fills: J[] = [];
      const ended: J[] = [];
      if (done?.done === "placed") {
        const p = done.placed;
        Object.assign(out, { id: s(p.id), pulled: s(p.pulled), paid: s(p.proceeds), rested: s(p.rested), lock: s(p.lock), outcome: p.outcome });
        fills.push(...p.fills.map(fillJ));
        if (p.evicted !== null) ended.push(endedJ(p.evicted, "evicted"));
      } else if (done?.done === "cancelled") {
        out.paid = s(done.paid);
        ended.push(endedJ(done.returned, "cancelled"));
      } else if (done?.done === "withdrew") {
        out.paid = s(done.paid);
      } else if (done?.done === "closed") {
        ended.push(...done.returned.map((r) => endedJ(r, "closed")));
      }
      record = stepJ(opName, sim.now, inputs, refusal ?? "ok", out, fills, ended, stateJ(sim));
    } catch (e) {
      return c.miss(loc, "state", `could not be read: ${e instanceof Error ? e.message : String(e)}`, "a state");
    }
    c.diff(loc, "", record, st);
    counts.steps += 1;
    for (const v of sim.check()) c.miss(loc, "R11", v, "holds");
    counts.invariantSteps += 1;
    if (done?.done === "placed" && op.op === "place") {
      // The quote made on the state before the step is the placement itself,
      // and the positions it names (Solana's remaining accounts) are the ones
      // the placement booked: each maker once, then a victim not the taker.
      const booked: string[] = [];
      for (const f of done.placed.fills) if (!booked.includes(f.maker)) booked.push(f.maker);
      const ev = done.placed.evicted;
      if (ev !== null && ev.owner !== op.key && !booked.includes(ev.owner)) booked.push(ev.owner);
      let named: string;
      let preview = "";
      try {
        // closes_at as the Sim reads it: its own while trading runs, and the
        // clock itself once the close step has passed (beforeClose false).
        const q = B.quote({ market: before.m, book: before.book, taker: op.key, position: before.position(op.key), order: op.order, now: before.now, closesAt: before.beforeClose() ? before.closesAt : before.now });
        named = q.parties.join(",");
        preview = exact(q.placed);
      } catch (e) {
        named = `threw ${e instanceof B.BookError ? e.code : String(e)}`;
      }
      c.checks += 2;
      if (named !== booked.join(",")) c.miss(loc, "parties", named, `the placement booked ${booked.join(",")}`);
      if (preview !== exact(done.placed)) c.miss(loc, "quote", show(preview || named), "the placement itself");
    }

    if (tally !== null) {
      tally.steps += 1;
      if (opName !== "close" && sim.now > 0n) tally.clockedSteps += 1;
      const k = op.op === "close" || op.op === "halt" ? null : op.key;
      const o = op.op === "place" ? op.order : null;
      if (refusal !== null) {
        tally.refusals.set(refusal, (tally.refusals.get(refusal) ?? 0) + 1);
        if (o !== null && k !== null && refusal === "BelowMinimum" && !B.isBuy(o.kind)) {
          const free = before.position(k).shares(B.isYes(o.kind));
          if (o.qty === free) tally.exitsRefusedResting += 1;
          else if (o.qty < free) tally.partialsRefused += 1;
          else tally.overFreeRefused += 1;
        }
        if (o !== null && k !== null && refusal === "FeedHalted") {
          // Would R12 have refused this buy with the feed live? R3 on the
          // market as it was, the halt lifted, then stops at R3.8.
          const live = before.clone();
          live.m.halted = false;
          try {
            B.plan(live.m, live.book, k, live.position(k), o, live.beforeClose(), live.now);
          } catch (e) {
            if (e instanceof B.BookError && e.code === "RateLimited") tally.haltedWhileLimited += 1;
          }
        }
      } else if (done !== null) {
        if (before.m.halted && !before.m.anyTransfer && sim.m.anyTransfer) tally.haltSwitches += 1;
        if (k !== null && (done.done === "placed" || done.done === "cancelled")) {
          const was = before.position(k).window;
          const now = sim.position(k).window;
          if (was.count > 0 && now.start !== was.start) tally.windowRestarts += 1;
        }
        if (done.done === "placed" && o !== null && k !== null) {
          const p = done.placed;
          for (const f of p.fills) tally.fills.set(f.fillType, (tally.fills.get(f.fillType) ?? 0) + 1);
          tally.outcomes.set(p.outcome, (tally.outcomes.get(p.outcome) ?? 0) + 1);
          if (!B.isYes(o.kind) && o.qty > 0n && (k === sim.m.author || k === sim.m.creator)) tally.partyNoOrders += 1;
          if (B.fullExit(before.book, k, before.position(k), o)) {
            tally.fullExits += 1;
            if (B.value(o.qty, o.price) < sim.m.minTrade) tally.fullExitsUnderMin += 1;
            if (p.evicted !== null && p.evicted.owner === k) tally.exitsEvictingOwn += 1;
            if (evictedSells.includes(`${k}\u0000${o.kind}`)) tally.exitsAfterEviction += 1;
          }
          if (p.evicted !== null) {
            tally.evictions += 1;
            if (p.evicted.id === B.SEED_ID) tally.seedEvictions += 1;
            if (!B.isBuy(p.evicted.kind)) evictedSells.push(`${p.evicted.owner}\u0000${p.evicted.kind}`);
          }
        } else if (done.done === "cancelled" && done.returned.id === B.SEED_ID) {
          tally.seedCancels += 1;
        } else if (done.done === "halted") {
          tally.halts += 1;
        }
      }
      tally.twoSmallSellsStates += Number(twoSmallSells(sim));
    }
  }

  // Each scenario ends closed, its book empty, then settles: YES, NO and VOID,
  // or VOID alone on a market voided by cancel_market.
  const end = { where: name, part: "settlement", index: -1 };
  if (!sim.closed || sim.book.slots.some((sl) => sl.kind !== 0)) c.miss(end, "close", "the scenario ends closed with an empty book", "steps that do not");
  const got: J[] = [];
  for (const ending of B.ENDINGS) {
    let st: B.Settlement;
    try {
      st = sim.settle(ending);
    } catch (e) {
      if (e instanceof B.BookError && e.code === "MarketNotOpen" && sim.m.status === "voided") continue;
      c.miss(end, ending, `threw ${e instanceof B.BookError ? e.code : String(e)}`, "a settlement");
      continue;
    }
    if (st.total !== sim.vault) c.miss(end, `${ending}.total`, `${st.total} (R11.6: the vault is ${sim.vault})`, "the vault");
    if (tally !== null && ending === "VOID") tally.voids[st.rule === "half" ? "half" : "refund"] += 1;
    got.push({
      ending,
      rule: st.rule,
      payouts: sim.keys.map((k, j) => ({ key: k, amount: s(st.payouts[j]) })),
      leg_sigma: s(st.legs.sigma),
      leg_author: s(st.legs.author),
      leg_creator: s(st.legs.creator),
      total: s(st.total),
    });
  }
  if (got.length !== settlements.length) c.miss(end, "settlements.length", String(got.length), String(settlements.length));
  for (let j = 0; j < Math.min(got.length, settlements.length); j++) c.diff({ where: name, part: "settlement", index: j }, "", got[j], settlements[j]);
  counts.settlements += Math.min(got.length, settlements.length);
}

/* ── the sections ── */

function constantsJ(): J {
  const rates = (r: B.Rates): J => ({ rake_bps: s(r.rakeBps), sigma_bps: s(B.sigmaBps(r)), author_bps: s(r.authorBps), creator_bps: s(r.creatorBps) });
  const d = B.DEFAULTS;
  return {
    LOT: s(B.LOT),
    MAX_QTY: s(B.MAX_QTY),
    PRICE_MIN: s(B.PRICE_MIN),
    PRICE_MAX: s(B.PRICE_MAX),
    BPS: s(B.BPS),
    SEED_ID: s(B.SEED_ID),
    SIDE_CAP_MIN: s(B.SIDE_CAP_MIN),
    SIDE_CAP_MAX: s(B.SIDE_CAP_MAX),
    FILL_CAP_MIN: s(B.FILL_CAP_MIN),
    FILL_CAP_MAX: s(B.FILL_CAP_MAX),
    MIN_TRADE_FLOOR: s(B.MIN_TRADE_FLOOR),
    RATE_MAX_MIN: s(B.RATE_MAX_MIN),
    RATE_MAX_MAX: s(B.RATE_MAX_MAX),
    RATE_WINDOW_MIN: s(B.RATE_WINDOW_MIN),
    RATE_WINDOW_MAX: s(B.RATE_WINDOW_MAX),
    rates: { creator_is_author: rates(B.CREATOR_IS_AUTHOR), three_one_one: rates(B.THREE_ONE_ONE) },
    defaults: {
      min_trade: s(d.minTrade),
      side_cap: s(d.sideCap),
      fill_cap: s(d.fillCap),
      min_seed: s(d.minSeed),
      max_seed: s(d.maxSeed),
      sells: d.sells,
      rate_max: s(d.rateMax),
      rate_window: s(d.rateWindow),
    },
  };
}

/** Run one section's entries: `entry` parses an entry's inputs (null: a
 *  malformed one, already reported) and gives the port's record of it. */
function section(c: Checker, name: string, list: unknown, entry: (e: Obj, at: Omit<Mismatch, "path" | "engine" | "file">) => J | null): number {
  if (!Array.isArray(list)) {
    c.miss({ where: name, part: name, index: -1 }, "", "a list", show(list));
    return 0;
  }
  list.forEach((e, i) => {
    const at = { where: name, part: name, index: i };
    if (!isObj(e)) return c.miss(at, "", "an object", show(e));
    let got: J | null;
    try {
      got = entry(e, at);
    } catch (err) {
      return c.miss(at, "", `threw ${err instanceof Error ? err.message : String(err)}`, "a figure");
    }
    if (got !== null) c.diff(at, "", got, e);
  });
  return list.length;
}

function sections(c: Checker, doc: Obj, report: ReplayReport): void {
  c.diff({ where: "constants", part: "constants", index: -1 }, "", constantsJ(), field(doc, "constants"));
  report.sections.constants = 1;

  const need = (at: Omit<Mismatch, "path" | "engine" | "file">, e: Obj, k: string, max: bigint): bigint | null => {
    const v = uint(field(e, k), max);
    if (v === null) c.miss(at, k, max === U8 ? "a decimal under 256" : "a u64 decimal", show(field(e, k)));
    return v;
  };
  const named = (at: Omit<Mismatch, "path" | "engine" | "file">, e: Obj): B.Rates | null => {
    const r = typeof e.rates === "string" && Object.hasOwn(RATE_SETS, e.rates) ? RATE_SETS[e.rates] : null;
    if (r === null) c.miss(at, "rates", "creator_is_author or three_one_one", show(e.rates));
    return r;
  };
  const tryJ = (at: Omit<Mismatch, "path" | "engine" | "file">, f: () => J): J | null => {
    try {
      return f();
    } catch (e) {
      c.miss(at, "", `threw ${e instanceof B.BookError ? e.code : String(e)}`, "a figure");
      return null;
    }
  };

  report.sections.value = section(c, "value", field(doc, "value"), (e, at) => {
    const q = need(at, e, "q", B.U64_MAX);
    const p = need(at, e, "p", U8);
    if (q === null || p === null) return null;
    return tryJ(at, () => ({ q: s(q), p: s(p), value: s(B.value(q, Number(p))) }));
  });

  const rake = field(doc, "rake");
  if (!isObj(rake)) c.miss({ where: "rake", part: "rake", index: -1 }, "", "an object with fills and splits", show(rake));
  const rakeObj = isObj(rake) ? rake : {};
  for (const k of Object.keys(rakeObj)) if (k !== "fills" && k !== "splits") c.miss({ where: "rake", part: "rake", index: -1 }, k, "(no such field)", show(rakeObj[k]));
  report.sections["rake.fills"] = section(c, "rake.fills", field(rakeObj, "fills"), (e, at) => {
    const rates = named(at, e);
    const vb = need(at, e, "V", B.U64_MAX);
    const v = need(at, e, "v", B.U64_MAX);
    if (rates === null || vb === null || v === null) return null;
    return tryJ(at, () => {
      const { r, legs } = B.fillRake(vb, v, rates);
      return { rates: ratesName(rates), V: s(vb), v: s(v), r: s(r), sigma: s(legs.sigma), author: s(legs.author), creator: s(legs.creator) };
    });
  });
  report.sections["rake.splits"] = section(c, "rake.splits", field(rakeObj, "splits"), (e, at) => {
    const rates = named(at, e);
    const raw = field(e, "values");
    const values = Array.isArray(raw) ? raw.map((x) => uint(x, B.U64_MAX)) : null;
    if (values === null || values.some((x) => x === null)) c.miss(at, "values", "a list of u64 decimals", show(raw));
    if (rates === null || values === null || values.some((x) => x === null)) return null;
    return tryJ(at, () => {
      let vb = 0n;
      const rakes: bigint[] = [];
      const sum = B.zeroLegs();
      for (const v of values as bigint[]) {
        const { r, legs } = B.fillRake(vb, v, rates);
        rakes.push(r);
        B.addLegs(sum, legs);
        vb = B.add(vb, v);
      }
      const total = rakes.reduce((a, b) => B.add(a, b), 0n);
      return {
        rates: ratesName(rates),
        values: (values as bigint[]).map(s),
        rakes: rakes.map(s),
        total_value: s(vb),
        total_rake: s(total),
        rk_total: s(B.rk(vb, rates.rakeBps)),
        sigma: s(sum.sigma),
        author: s(sum.author),
        creator: s(sum.creator),
      };
    });
  });
  report.sections.lock = section(c, "lock", field(doc, "lock"), (e, at) => {
    const rates = named(at, e);
    const left = need(at, e, "left", B.U64_MAX);
    const p = need(at, e, "p", U8);
    const vb = need(at, e, "V", B.U64_MAX);
    if (rates === null || left === null || p === null || vb === null) return null;
    return tryJ(at, () => ({ rates: ratesName(rates), left: s(left), p: s(p), V: s(vb), lock: s(B.lockFor(left, Number(p), vb, rates)) }));
  });
  report.sections.seed = section(c, "seed", field(doc, "seed"), (e, at) => {
    const rake = need(at, e, "rake_bps", U16);
    const amount = need(at, e, "amount", B.U64_MAX);
    const price = need(at, e, "price", U8);
    const minSeed = need(at, e, "min_seed", B.U64_MAX);
    const maxSeed = need(at, e, "max_seed", B.U64_MAX);
    if (rake === null || amount === null || price === null || minSeed === null || maxSeed === null) return null;
    // The seed's size reads only the rake's total, never its split.
    const rates: B.Rates = { rakeBps: Number(rake), authorBps: 0, creatorBps: 0 };
    let result = "ok";
    let qty = 0n;
    let pulled = 0n;
    try {
      ({ qty, pulled } = B.seedSize(amount, Number(price), minSeed, maxSeed, rates));
    } catch (err) {
      if (!(err instanceof B.BookError)) throw err;
      result = err.code;
    }
    return { rake_bps: s(rake), amount: s(amount), price: s(price), min_seed: s(minSeed), max_seed: s(maxSeed), result, qty: s(qty), pulled: s(pulled), kept: s(pulled > 0n ? amount - pulled : 0n) };
  });
}

/* ── the whole file ── */

const DOC_FIELDS = ["about", "constants", "value", "rake", "lock", "seed", "scenarios"];

export function replayDocument(doc: unknown, opts: ReplayOptions = {}): ReplayReport {
  const c = new Checker();
  const report: ReplayReport = {
    scenarios: 0,
    steps: 0,
    settlements: 0,
    sections: { constants: 0, value: 0, "rake.fills": 0, "rake.splits": 0, lock: 0, seed: 0 },
    coverageCounters: 0,
    invariantSteps: 0,
    checks: 0,
    mismatchCount: 0,
    mismatches: [],
  };
  const top = { where: "file", part: "file", index: -1 };
  if (!isObj(doc)) {
    c.miss(top, "", "a JSON object", show(doc));
  } else {
    for (const k of Object.keys(doc)) if (!DOC_FIELDS.includes(k)) c.miss(top, k, "(no such section)", show(doc[k]));
    for (const k of DOC_FIELDS) if (!Object.hasOwn(doc, k)) c.miss(top, k, "a section", "(absent)");
    sections(c, doc, report);

    const scenarios = Array.isArray(doc.scenarios) ? doc.scenarios : [];
    if (!Array.isArray(doc.scenarios)) c.miss(top, "scenarios", "a list", show(doc.scenarios));
    const only = opts.scenarios && opts.scenarios.length > 0 ? new Set(opts.scenarios) : null;
    const tally = only === null ? new Tally() : null;
    const counts: Counts = { steps: 0, settlements: 0, invariantSteps: 0 };
    const seen = new Set<string>();
    scenarios.forEach((sc, i) => {
      const name = isObj(sc) && typeof sc.name === "string" ? sc.name : `scenarios[${i}]`;
      if (seen.has(name)) c.miss({ where: name, part: "terms", index: -1 }, "name", "a name no other scenario has", show(name));
      seen.add(name);
      if (only !== null && !only.has(name)) return;
      report.scenarios += 1;
      try {
        replayScenario(c, sc, i, tally, counts);
      } catch (e) {
        // Never expected: every input is parsed before it reaches the port.
        c.miss({ where: name, part: "terms", index: -1 }, "replay", `threw ${e instanceof Error ? e.message : String(e)}`, "a replay");
      }
    });
    for (const name of only ?? []) if (!seen.has(name)) c.miss({ where: name, part: "terms", index: -1 }, "--scenario", "a scenario in the file", "(no such scenario)");
    Object.assign(report, counts);

    // The about block's coverage counters, recomputed over the whole file.
    if (tally !== null) {
      const about = field(doc, "about");
      const coverage = isObj(about) ? field(about, "coverage") : undefined;
      const at = { where: "coverage", part: "coverage", index: -1 };
      if (!isObj(coverage)) {
        c.miss(at, "", "about.coverage, an object", show(coverage));
      } else {
        const got = tally.json();
        for (const k of Object.keys(coverage)) {
          if (!Object.hasOwn(got, k)) c.miss(at, k, "(no such counter)", show(coverage[k]));
          else {
            c.diff(at, k, got[k], coverage[k]);
            report.coverageCounters += 1;
          }
        }
      }
    }
  }
  report.checks = c.checks;
  report.mismatchCount = c.count;
  report.mismatches = c.kept;
  return report;
}

export interface FileReport extends ReplayReport {
  path: string;
  bytes: number;
  sha256: string;
  seconds: number;
}

/** Read, parse and replay one file. An unreadable or unparsable file is a
 *  mismatch, never a throw. */
export function replayFile(path: string, opts: ReplayOptions = {}): FileReport {
  const t0 = process.hrtime.bigint();
  let bytes = 0;
  let sha256 = "";
  let report: ReplayReport;
  try {
    const raw = readFileSync(path);
    bytes = raw.length;
    sha256 = createHash("sha256").update(raw).digest("hex");
    report = replayDocument(JSON.parse(raw.toString("utf8")), opts);
  } catch (e) {
    report = replayDocument(undefined, opts);
    report.mismatches = [{ where: "file", part: "file", index: -1, path, engine: "a readable JSON file", file: e instanceof Error ? e.message : String(e) }];
    report.mismatchCount = 1;
  }
  const seconds = Number(process.hrtime.bigint() - t0) / 1e9;
  return { ...report, path, bytes, sha256, seconds };
}

export function formatMismatch(m: Mismatch): string {
  const where = m.part === "step" ? `${m.where} step ${m.index}` : m.part === "settlement" ? `${m.where} settlement ${m.index < 0 ? "" : m.index}`.trimEnd() : m.index >= 0 ? `${m.where}[${m.index}]` : m.where;
  return `${where}${m.path ? `: ${m.path}` : ""}: engine ${m.engine}, file ${m.file}`;
}

function main(argv: string[]): number {
  let file = DEFAULT_FILE;
  const scenarios: string[] = [];
  let max = 40;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = argv[i + 1];
    if (a === "--file" && next !== undefined) file = argv[++i];
    else if (a === "--scenario" && next !== undefined) scenarios.push(argv[++i]);
    else if (a === "--max" && next !== undefined && /^[0-9]+$/.test(next)) max = Number(argv[++i]);
    else {
      console.error(`usage: npx tsx scripts/thesis-book-replay.ts [--file <path>] [--scenario <name>]... [--max <n>] (bad argument: ${a})`);
      return 2;
    }
  }
  const r = replayFile(file, { scenarios });
  const n = (x: number) => x.toLocaleString("en-US");
  console.log(`thesis-book replay through src/lib/thesis/book: ${file}`);
  console.log(`  file        ${n(r.bytes)} bytes, sha256 ${r.sha256}`);
  console.log(`  sections    constants, value ${r.sections.value}, rake.fills ${r.sections["rake.fills"]}, rake.splits ${r.sections["rake.splits"]}, lock ${r.sections.lock}, seed ${r.sections.seed}`);
  console.log(`  scenarios   ${n(r.scenarios)}${scenarios.length ? ` (filtered: ${scenarios.join(", ")})` : ""}: ${n(r.steps)} steps, ${n(r.settlements)} settlements`);
  console.log(`  R11         checked after ${n(r.invariantSteps)} steps`);
  console.log(`  coverage    ${scenarios.length ? "skipped (filtered run)" : `${r.coverageCounters} counters recomputed`}`);
  console.log(`  checks      ${n(r.checks)}`);
  console.log(`  mismatches  ${n(r.mismatchCount)}`);
  console.log(`  time        ${r.seconds.toFixed(2)} s`);
  for (const m of r.mismatches.slice(0, max)) console.log(`  ✗ ${formatMismatch(m)}`);
  if (r.mismatchCount > max) console.log(`  … and ${n(r.mismatchCount - max)} more`);
  console.log(r.mismatchCount === 0 ? "✓ every figure agrees" : "✗ the port and the file disagree");
  return r.mismatchCount === 0 ? 0 : 1;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
