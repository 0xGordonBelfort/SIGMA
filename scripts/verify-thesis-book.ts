// verify-thesis-book — the thesis order book's TypeScript port (src/lib/thesis/
// book, the quote library) against the shared file and the rules, and its
// Solana account helper against thesis.rs and the IDL.
//
//   §A  the committed test/vectors/thesis-book.json replays through the port:
//       every recorded figure, 0 mismatches
//   §B  directed cases built with the port and checked against the spec's
//       figures: R3's check order (with R4's and R8's), R5's cumulative rake
//       and its legs (at 521 bps too, where rounding shows), R12's windows,
//       no key carved out, the seed, both void rules, buys at 99¢ on both
//       sides, the worked example and its two continuations
//   §C  R3.6 cases the shared file cannot tell apart from a shortcut, on the
//       YES side and the NO side
//   §D  the shared file is the one these rules produce, not an older one
//   §E  no retired refusal name in any source; neither old price cap (50¢
//       on YES, 95¢ on NO) in the engine sources (the search proves itself
//       on planted lines); the file's own accepted orders above both caps
//   §F  any script that deploys or configures thesis markets writes sells
//       on in the call itself (PENDING while no such script exists; the
//       scan proves itself on planted scripts and lookalikes)
//   §G  cargo test byte-compares the shared file with book.rs's output, and
//       program-tests runs it with nothing able to skip or soften it (the
//       checks prove themselves on planted bypasses)
//   §H  place_order's accounts: the program address, the PDAs and their
//       seeds, and the remaining accounts, read from a placement's result,
//       against a model of book_parties
//   §I  the port against book.rs where the file is silent: the BookError
//       roster, book.rs's config_bounds and trading_cutoff tables, the
//       crank's and settlement's refusals on an open market, book.rs's
//       integer edges, and R11's checker flagging planted broken markets
//   §J  the app's helpers: Position.from and the headline price
//
// Static checks read comment-stripped source (scripts/lib/strip-comments.mjs),
// so a comment can never satisfy one. No network, no chain, no keys.
//
//   npm run verify:thesis-book

import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, relative, resolve, sep } from "node:path";
import { PublicKey, type AccountMeta } from "@solana/web3.js";
import { stripComments } from "./lib/strip-comments.mjs";
import { DEFAULT_FILE, formatMismatch, replayDocument } from "./thesis-book-replay";
import * as B from "../src/lib/thesis/book";
import * as A from "../src/lib/thesis/book/accounts";

const ROOT = join(__dirname, "..");

/* ── the check helpers ── */

let current = "";
const results = new Map<string, { pass: number; fail: number }>();
let pending = 0;

function head(id: string, title: string): void {
  current = id;
  results.set(id, { pass: 0, fail: 0 });
  console.log(`\n§${id}  ${title}`);
}

function check(ok: boolean, label: string, detail?: string): void {
  const r = results.get(current);
  if (r === undefined) throw new Error("check() outside a section");
  if (ok) {
    r.pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    r.fail += 1;
    console.log(`  ✗ ${label}${detail ? `\n      ${detail.split("\n").join("\n      ")}` : ""}`);
  }
}

/** Run a block; anything it throws is one failure of the section, never a crash. */
function guard(label: string, f: () => void): void {
  try {
    f();
  } catch (e) {
    check(false, `${label}: threw`, e instanceof B.BookError ? `BookError ${e.code}` : e instanceof Error ? e.message : String(e));
  }
}

const fmt = (x: number | bigint) => x.toLocaleString("en-US");
const json = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === "bigint" ? `${v}` : v));

/* ── reading the tree ── */

const CODE_FILE = /\.(rs|ts|tsx|js|jsx|mjs|cjs|sol)$/;

function relPath(abs: string): string {
  return relative(ROOT, abs).split(sep).join("/");
}

function raw(rel: string): string {
  const p = join(ROOT, rel);
  return existsSync(p) ? readFileSync(p, "utf8") : "";
}

/** A source file with its comments removed ("" when missing). */
function code(rel: string): string {
  const s = raw(rel);
  return s ? stripComments(s, rel) : "";
}

/** Every regular file under `rel`, symlinks and build or package folders left out. */
function walk(rel: string): string[] {
  const out: string[] = [];
  const go = (abs: string) => {
    if (!existsSync(abs)) return;
    for (const name of readdirSync(abs).sort()) {
      const p = join(abs, name);
      const st = lstatSync(p);
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        if (name === "node_modules" || name === "target" || name === ".git") continue;
        go(p);
      } else if (st.isFile()) out.push(p);
    }
  };
  go(join(ROOT, rel));
  return out;
}

/** A file as the static checks read it: code without comments, anything else as is. */
function readForScan(abs: string): string {
  const s = readFileSync(abs, "utf8");
  return CODE_FILE.test(abs) ? stripComments(s, abs) : s;
}

function lineOf(text: string, index: number): number {
  let n = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) n += 1;
  return n;
}

/* ── market builders over the port's Sim ── */

const USD = 1_000_000n;
const SH = 1_000_000n; // one share, in share units
const CLOSES_AT = 86_400n;
const lots = (n: number) => BigInt(n) * B.LOT;

/** A dollar figure as printed ("-2,509.50") in USDC units. */
function U(s: string): bigint {
  const neg = s.startsWith("-");
  const [w, f = ""] = s.replace(/^[-+]/, "").replace(/,/g, "").split(".");
  const v = BigInt(w) * USD + BigInt((f + "000000").slice(0, 6));
  return neg ? -v : v;
}

interface Mk {
  author?: string;
  creator?: string;
  keys?: string[];
  rates?: B.Rates;
  sells?: boolean;
  sideCap?: number;
  fillCap?: number;
  rateMax?: number;
  rateWindow?: number;
  seed?: bigint;
  seedPrice?: number;
}

/** A market opened with the config's defaults unless told otherwise: the
 *  seed is $105 at 50¢ (200 shares), and R12 never binds (rate_max 1,000). */
function mk(o: Mk = {}): B.Sim {
  const d = B.DEFAULTS;
  const author = o.author ?? "author";
  const creator = o.creator ?? author;
  const keys = o.keys ?? [...new Set([author, creator, "t1", "t2", "t3", "t4", "t5", "t6"])];
  const rates = o.rates ?? B.ratesForMarket(d.sigmaBps, d.authorBps, d.creatorBps, author === creator);
  return B.Sim.create(
    {
      keys,
      author,
      creator,
      rates,
      minTrade: d.minTrade,
      sideCap: o.sideCap ?? d.sideCap,
      fillCap: o.fillCap ?? d.fillCap,
      sells: o.sells ?? true,
      minSeed: d.minSeed,
      maxSeed: d.maxSeed,
      rateMax: o.rateMax ?? B.RATE_MAX_MAX,
      rateWindow: o.rateWindow ?? d.rateWindow,
      closesAt: CLOSES_AT,
    },
    o.seed ?? 105n * USD,
    o.seedPrice ?? 50,
  ).sim;
}

const ord = (kind: B.Kind, price: number, qty: bigint, tif: B.Tif = "GTC"): B.NewOrder => ({ kind, price, qty, tif });

interface Tried {
  code: string;
  placed?: B.Placed;
}

/** Place an order; a refusal is its name, never a throw. */
function put(sim: B.Sim, key: string, kind: B.Kind, price: number, qty: bigint, tif: B.Tif = "GTC"): Tried {
  try {
    return { code: "ok", placed: sim.place(key, ord(kind, price, qty, tif)) };
  } catch (e) {
    if (e instanceof B.BookError) return { code: e.code };
    throw e;
  }
}

/** Place an order the case needs accepted. */
function must(sim: B.Sim, key: string, kind: B.Kind, price: number, qty: bigint, tif: B.Tif = "GTC"): B.Placed {
  const r = put(sim, key, kind, price, qty, tif);
  if (r.placed === undefined) throw new Error(`setup: ${key} ${kind} ${price}¢ × ${qty} was ${r.code}`);
  return r.placed;
}

function run(sim: B.Sim, op: B.Op): string {
  try {
    sim.run(op);
    return "ok";
  } catch (e) {
    if (e instanceof B.BookError) return e.code;
    throw e;
  }
}

/** What the app would pass `quote` for this order on this market: closes_at
 *  as the Sim reads it (its own while trading runs, the clock once the close
 *  step has passed). */
function quoteOf(sim: B.Sim, taker: string, order: B.NewOrder): B.QuoteRequest {
  return { market: sim.m, book: sim.book, taker, position: sim.position(taker), order, now: sim.now, closesAt: sim.beforeClose() ? sim.closesAt : sim.now };
}

/** The market and its book, to compare before and after a quote. */
function stateKey(sim: B.Sim): string {
  return json({ m: sim.m, count: sim.book.count, head: sim.book.head, tail: sim.book.tail, slots: sim.book.slots });
}

/** Each key's net for one ending: what it was paid during trading, plus its
 *  settlement payout and the legs it collects, less what it put in. "sigma"
 *  is Sigma's leg. */
function nets(sim: B.Sim, ending: B.Ending): { net: Map<string, bigint>; rule: string } {
  const st = sim.settle(ending);
  const net = new Map<string, bigint>();
  sim.keys.forEach((k, j) => {
    let legs = 0n;
    if (k === sim.m.author) legs += st.legs.author;
    if (k === sim.m.creator) legs += st.legs.creator;
    net.set(k, (sim.moneyOut.get(k) ?? 0n) + st.payouts[j] + legs - (sim.moneyIn.get(k) ?? 0n));
  });
  net.set("sigma", st.legs.sigma);
  return { net, rule: st.rule };
}

/** The spec's own formulas, kept apart from the port's: R1's Rk and R5's split. */
const RkRef = (v: bigint, rakeBps: number) => (v * BigInt(rakeBps) + 9_999n) / 10_000n;
function splitRef(r: bigint, rates: B.Rates): B.Legs {
  const author = (r * BigInt(rates.authorBps)) / BigInt(rates.rakeBps);
  const creator = (r * BigInt(rates.creatorBps)) / BigInt(rates.rakeBps);
  return { sigma: r - author - creator, author, creator };
}
const lockRef = (left: bigint, p: number, vBefore: bigint, rakeBps: number) => {
  const v = (left * BigInt(p)) / 100n;
  return v + RkRef(vBefore + v, rakeBps) - RkRef(vBefore, rakeBps);
};

/** splitmix64, as book.rs's test kit: deterministic draws for the property checks. */
class Mix {
  private s: bigint;
  constructor(seed: bigint) {
    this.s = seed;
  }
  next(): bigint {
    const M = (1n << 64n) - 1n;
    this.s = (this.s + 0x9e3779b97f4a7c15n) & M;
    let z = this.s;
    z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & M;
    z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & M;
    return z ^ (z >> 31n);
  }
  below(n: bigint): bigint {
    return this.next() % n;
  }
}

/* ── the shared file, as §D, §E and §H read it ── */

interface FileFill {
  maker: string;
  maker_kind: string;
  x: string;
}
interface FileStep {
  op: string;
  t: string;
  key: string;
  kind: string;
  price: string;
  qty: string;
  tif: string;
  amount: string;
  target: string;
  result: string;
  fills: FileFill[];
}
interface FileScenario {
  name: string;
  author: string;
  creator: string;
  keys: string[];
  rake_bps: string;
  author_bps: string;
  creator_bps: string;
  sells: boolean;
  side_cap: string;
  fill_cap: string;
  min_trade: string;
  min_seed: string;
  max_seed: string;
  rate_max: string;
  rate_window: string;
  closes_at: string;
  steps: FileStep[];
}
interface FileDoc {
  about: { errors: string; schema: Record<string, string>; coverage: { steps: string; refusals: Record<string, string> } & Record<string, unknown> };
  constants: unknown;
  lock: Record<string, string>[];
  seed: Record<string, string>[];
  scenarios: FileScenario[];
}

const FILE_REL = "test/vectors/thesis-book.json";
/** The fourth round's file, the one the port was verified against. A
 *  deliberate regeneration updates this pin along with the port. */
const FILE_SHA256 = "3bee29c56ebac30b5292275ee67406633c176a2e41958858354a62b3015b79f2";
const RETIRED = ["AuthorNoSide", "SeedLocked"];

let fileText = "";
let doc: FileDoc | null = null;

/* ══ §A ══════════════════════════════════════════════════════════════════ */

function sectionA(): void {
  head("A", "the committed shared file replays through the port");
  guard("§A", () => {
    check(resolve(DEFAULT_FILE) === resolve(join(ROOT, FILE_REL)), `the replay's default file is ${FILE_REL}`);
    const bytes = readFileSync(join(ROOT, FILE_REL));
    const sha = createHash("sha256").update(bytes).digest("hex");
    check(sha === FILE_SHA256, `it is the file the port was verified against: sha256 ${sha.slice(0, 8)}…, ${fmt(bytes.length)} bytes`, sha === FILE_SHA256 ? undefined : `sha256 ${sha}, pinned ${FILE_SHA256}`);
    fileText = bytes.toString("utf8");
    const parsed: unknown = JSON.parse(fileText);
    const r = replayDocument(parsed);
    doc = parsed as FileDoc;
    const mm = r.mismatches.slice(0, 12).map(formatMismatch).join("\n");
    check(r.mismatchCount === 0, `every figure agrees: ${fmt(r.mismatchCount)} mismatches in ${fmt(r.checks)} checks`, r.mismatchCount ? `${mm}${r.mismatchCount > 12 ? `\n… and ${fmt(r.mismatchCount - 12)} more` : ""}` : undefined);
    const steps = Number(doc.about.coverage.steps);
    check(
      r.scenarios === doc.scenarios.length && r.scenarios > 0 && r.steps === steps && r.steps > 0 && r.settlements > 0,
      `nothing skipped: ${fmt(r.scenarios)} of ${fmt(doc.scenarios.length)} scenarios, ${fmt(r.steps)} of ${fmt(steps)} steps, ${fmt(r.settlements)} settlements`,
    );
    check(r.invariantSteps === r.steps, `R11 checked after every one of the ${fmt(r.invariantSteps)} steps (a violation counts as a mismatch above)`);
    const counters = Object.keys(doc.about.coverage).length;
    const s = r.sections;
    check(
      r.coverageCounters === counters && s.constants === 1 && s.value > 0 && s["rake.fills"] > 0 && s["rake.splits"] > 0 && s.lock > 0 && s.seed > 0,
      `every section replayed (value ${s.value}, rake.fills ${s["rake.fills"]}, rake.splits ${s["rake.splits"]}, lock ${s.lock}, seed ${s.seed}, constants) and all ${counters} coverage counters recomputed`,
    );
  });
}

/* ══ §B ══════════════════════════════════════════════════════════════════ */

function sectionB(): void {
  head("B", "directed cases built with the port, against the spec's figures");

  console.log("  R3's checks in order, one case per adjacent pair (the order failing both gets the earlier)");
  guard("R3.1/R3.2", () => {
    const closed = mk();
    run(closed, { op: "halt" });
    closed.at(CLOSES_AT);
    const a = put(closed, "t1", "BUY_YES", 50, 10n * SH).code;
    const open = mk();
    run(open, { op: "halt" });
    const b = put(open, "t1", "BUY_YES", 50, 10n * SH).code;
    check(a === "TradingClosed" && b === "FeedHalted", `R3.1 before R3.2: a buy on a halted feed is TradingClosed at the close, FeedHalted before it (${a}, ${b})`);
  });
  guard("R3.2/R3.3", () => {
    const halted = mk();
    run(halted, { op: "halt" });
    const a = [0, 100].map((p) => put(halted, "t1", "BUY_NO", p, 10n * SH).code);
    const live = mk();
    const b = [0, 100].map((p) => put(live, "t1", "BUY_NO", p, 10n * SH).code);
    check(
      a.every((c) => c === "FeedHalted") && b.every((c) => c === "PriceOutOfRange"),
      `R3.2 before R3.3: a NO buy at 0¢ or 100¢ is FeedHalted on a halted feed, PriceOutOfRange on a live one (${a}; ${b})`,
    );
  });
  guard("R3.3/R3.4", () => {
    const s = mk();
    const a = [0n, 5_000n, B.MAX_QTY + B.LOT].map((q) => put(s, "t1", "BUY_YES", 100, q).code);
    const b = [0n, 5_000n, B.MAX_QTY + B.LOT].map((q) => put(s, "t1", "BUY_YES", 50, q).code);
    check(
      a.every((c) => c === "PriceOutOfRange") && b.every((c) => c === "BadQuantity"),
      `R3.3 before R3.4: a quantity of 0, half a lot or over MAX_QTY is PriceOutOfRange at 100¢, BadQuantity at 50¢ (${a}; ${b})`,
    );
  });
  guard("R3.4/R3.5", () => {
    const s = mk({ sells: false });
    const a = put(s, "t1", "SELL_YES", 50, 5_000n).code;
    const b = put(s, "t1", "SELL_YES", 50, 10n * SH).code;
    check(a === "BadQuantity" && b === "SellsClosed", `R3.4 before R3.5: on a sells-off market a sell of half a lot is BadQuantity, of 10 shares SellsClosed (${a}, ${b})`);
  });
  guard("R3.5/R3.6", () => {
    const a = put(mk({ sells: false }), "t1", "SELL_YES", 50, SH).code;
    const b = put(mk(), "t1", "SELL_YES", 50, SH).code;
    check(a === "SellsClosed" && b === "BelowMinimum", `R3.5 before R3.6: a 50¢ sell of one share by a key holding none is SellsClosed with sells off, BelowMinimum with sells on (${a}, ${b})`);
  });
  guard("R3.6/R3.7", () => {
    const s = mk();
    const a = put(s, "t1", "SELL_YES", 50, SH).code;
    const b = put(s, "t1", "SELL_YES", 50, 10n * SH).code;
    check(a === "BelowMinimum" && b === "NotEnoughShares", `R3.6 before R3.7: a key holding no YES sells $0.50 of it (BelowMinimum), then $5 of it (NotEnoughShares) (${a}, ${b})`);
  });
  guard("R3.7/R3.8", () => {
    const s = mk({ rateMax: 1 });
    must(s, "t1", "BUY_YES", 60, 10n * SH);
    must(s, "t2", "BUY_NO", 40, 10n * SH);
    const a = put(s, "t1", "SELL_YES", 50, 20n * SH).code;
    const b = put(s, "t1", "SELL_YES", 50, 5n * SH).code;
    check(a === "NotEnoughShares" && b === "RateLimited", `R3.7 before R3.8: a key at rate_max 1 sells 20 of its 10 YES (NotEnoughShares), then 5 (RateLimited) (${a}, ${b})`);
  });
  guard("R3.8/R4", () => {
    const s = mk({ rateMax: 1 });
    must(s, "t1", "BUY_YES", 60, 10n * SH);
    const a = put(s, "t1", "BUY_NO", 40, 10n * SH).code;
    s.at(60n);
    const b = put(s, "t1", "BUY_NO", 40, 10n * SH).code;
    check(a === "RateLimited" && b === "SelfTrade", `R3.8 before R4's SelfTrade: a key's NO crossing its own bid is RateLimited inside its window, SelfTrade once the window has run out (${a}, ${b})`);
  });

  console.log("  R4: the cap after the cross check, and before SelfTrade");
  guard("R4 cap", () => {
    const s = mk({ fillCap: 1 });
    must(s, "t1", "BUY_NO", 45, 100n * SH);
    const p = must(s, "t2", "BUY_YES", 55, 200n * SH);
    check(
      p.fills.length === 1 && p.outcome === "rest" && p.rested === 100n * SH && p.pulled === U("115.50"),
      `with fill_cap 1 and nothing more crossing, a 200-share YES bid fills once, keeps 100 shares resting and takes $115.50 (outcome rest, not fill_cap) (${p.fills.length}, ${p.outcome}, ${p.rested}, ${p.pulled})`,
    );
  });
  guard("R4 cap/SelfTrade", () => {
    const go = (cap: number) => {
      const s = mk({ fillCap: cap });
      must(s, "t1", "BUY_NO", 45, 10n * SH);
      must(s, "t2", "BUY_NO", 45, 10n * SH);
      const r = put(s, "t2", "BUY_YES", 55, 20n * SH);
      return r.placed?.outcome ?? r.code;
    };
    const a = go(1);
    const b = go(2);
    check(a === "fill_cap" && b === "SelfTrade", `a key's order whose next maker is its own: fill_cap when the cap comes first, SelfTrade when it does not (${a}, ${b})`);
  });

  console.log("  R8: cancel's checks and cancel_market's, in order");
  guard("R8.1/R8.2", () => {
    const s = mk();
    s.at(CLOSES_AT);
    const a = run(s, { op: "cancel", key: "t1", id: 999n });
    const b = run(mk(), { op: "cancel", key: "t1", id: 999n });
    check(a === "TradingClosed" && b === "NotResting", `R8.1 before R8.2: a cancel of an id that never existed is TradingClosed after the close, NotResting before it (${a}, ${b})`);
  });
  guard("R8.2/R8.3", () => {
    const s = mk();
    must(s, "t1", "BUY_YES", 55, 10n * SH);
    must(s, "t2", "BUY_NO", 45, 10n * SH);
    const a = run(s, { op: "cancel", key: "t3", id: 2n });
    const b = run(s, { op: "cancel", key: "t3", id: 1n });
    check(a === "NotResting" && b === "NotOrderOwner", `R8.2 before R8.3: another key cancels a filled order (NotResting), then the resting seed (NotOrderOwner) (${a}, ${b})`);
  });
  guard("R8.3/R8.4", () => {
    const s = mk({ rateMax: 1 });
    must(s, "t1", "BUY_YES", 40, 10n * SH);
    must(s, "t2", "BUY_YES", 41, 10n * SH);
    const a = run(s, { op: "cancel", key: "t2", id: 2n });
    const b = run(s, { op: "cancel", key: "t2", id: 3n });
    check(a === "NotOrderOwner" && b === "RateLimited", `R8.3 before R8.4: a key at rate_max 1 cancels another's order (NotOrderOwner), then its own (RateLimited) (${a}, ${b})`);
  });
  guard("cancel_market", () => {
    const v = mk({ creator: "creator" });
    const ok = run(v, { op: "cancel_market", key: "creator" });
    const a = run(v, { op: "cancel_market", key: "t1" });
    const b = run(mk({ creator: "creator" }), { op: "cancel_market", key: "t1" });
    const traded = mk({ creator: "creator" });
    must(traded, "t1", "BUY_YES", 55, 10n * SH);
    must(traded, "t2", "BUY_NO", 45, 10n * SH);
    const c = run(traded, { op: "cancel_market", key: "t1" });
    const d = run(traded, { op: "cancel_market", key: "creator" });
    check(
      ok === "ok" && a === "MarketNotOpen" && b === "NotCreator" && c === "NotCreator" && d === "MarketTraded",
      `cancel_market: MarketNotOpen before NotCreator before MarketTraded (voided ${a}; open ${b}; traded ${c}, by the creator ${d})`,
    );
  });

  console.log("  R5: the rake is cumulative per order, split per fill by the market's rates");
  for (const [name, rates] of [
    ["creator_is_author", B.CREATOR_IS_AUTHOR],
    ["three_one_one", B.THREE_ONE_ONE],
  ] as const) {
    guard(`R5 ${name}`, () => {
      const a = B.fillRake(0n, 1n, rates);
      const b = B.fillRake(1n, 1n, rates);
      check(
        a.r === 1n && a.legs.sigma === 1n && a.legs.author === 0n && a.legs.creator === 0n && b.r === 0n,
        `${name}: raw inputs round up: (V 0, v 1) owes 1 unit, Sigma's alone; (V 1, v 1) owes 0 (${a.r} ${json(a.legs)}, ${b.r})`,
      );
      const g = new Mix(name === "three_one_one" ? 311n : 32n);
      let fills = 0;
      let bad = "";
      for (let order = 0; order < 400 && !bad; order++) {
        let v = 0n;
        let sum = 0n;
        const n = 1 + Number(g.below(10n));
        for (let k = 0; k < n; k++) {
          // Raw values, lot-grid values and large ones.
          const pick = g.below(3n);
          const x = pick === 0n ? 1n + g.below(10_000n) : pick === 1n ? 100n * (1n + g.below(100_000n)) : 1n + g.below(10n ** 14n);
          const got = B.fillRake(v, x, rates);
          const r = RkRef(v + x, rates.rakeBps) - RkRef(v, rates.rakeBps);
          const legs = splitRef(r, rates);
          if (got.r !== r || json(got.legs) !== json(legs) || got.legs.sigma + got.legs.author + got.legs.creator !== got.r) bad = `V ${v}, v ${x}: ${got.r} ${json(got.legs)}, want ${r} ${json(legs)}`;
          sum += got.r;
          v += x;
          fills += 1;
        }
        if (!bad && sum !== RkRef(v, rates.rakeBps)) bad = `an order's fills sum to ${sum}, Rk(${v}) is ${RkRef(v, rates.rakeBps)}`;
      }
      check(bad === "", `${name}: ${fmt(fills)} fills in 400 orders: each r = Rk(V + v) − Rk(V), its legs floor the author's share and the creator's, Sigma keeping the remainder, and each order's pieces sum to Rk(its total)`, bad);
    });
  }
  guard("R5 engine", () => {
    // Through the engine at 521 bps, where rounding happens (at 500 bps every
    // lot-grid value divides exactly, so neither the scenarios nor the file's
    // lock section can tell a running total from a per-fill one). A taker's
    // three fills and a maker's three fills each pay Rk of the order's running
    // value, not Rk of each fill; a buy that rests after filling locks
    // value + Rk(V + value) − Rk(V) for its remainder, and a maker's lock
    // shrinks the same way until it runs out exactly. R11 after every step.
    const running = (vs: bigint[], rake: number) => {
      let v = 0n;
      return vs.map((x) => {
        const r = RkRef(v + x, rake) - RkRef(v, rake);
        v += x;
        return r;
      });
    };
    for (const [label, rates, author, creator] of [
      ["521 bps, 3/1/1-shaped", { rakeBps: 521, authorBps: 104, creatorBps: 104 }, "author", "creator"],
      ["521 bps, the author creating", { rakeBps: 521, authorBps: 208, creatorBps: 0 }, "author", "author"],
    ] as const) {
      const s = mk({ rates, author, creator });
      const r11: string[] = [];
      const placed: B.Placed[] = [];
      const step = (k: string, kind: B.Kind, price: number, qty: bigint): B.Placed => {
        const p = must(s, k, kind, price, qty);
        placed.push(p);
        r11.push(...s.check());
        return p;
      };
      for (const k of ["t1", "t2", "t3"]) step(k, "BUY_NO", 45, lots(303));
      // The taker fills three makers at x 55, then rests 91 lots.
      const taker = step("t4", "BUY_YES", 55, lots(1_000));
      const vt = value(lots(303), 55);
      const wantTaker = running([vt, vt, vt], rates.rakeBps);
      const restValue = value(lots(91), 55);
      const takerLock = lockRef(lots(91), 55, 3n * vt, rates.rakeBps);
      // The maker rests 909 lots at 56¢ and three takers fill it.
      step("t5", "BUY_YES", 56, lots(909));
      const vm = value(lots(303), 56);
      const wantMaker = running([vm, vm, vm], rates.rakeBps);
      const makerRakes: bigint[] = [];
      const makerLocks: string[] = [];
      ["t1", "t2", "t3"].forEach((k, j) => {
        const p = step(k, "BUY_NO", 44, lots(303));
        makerRakes.push(p.fills[0]?.makerRake ?? -1n);
        const sl = s.book.slots.find((x) => x.owner === "t5" && x.kind !== 0);
        if (j < 2) {
          const want = lockRef(lots(909 - 303 * (j + 1)), 56, vm * BigInt(j + 1), rates.rakeBps);
          if (sl?.lock !== want) makerLocks.push(`after fill ${j + 1} it locks ${sl?.lock}, not ${want}`);
        } else if (sl !== undefined) makerLocks.push(`it still rests after its last fill, locking ${sl.lock}`);
      });
      const perFill = (v: bigint) => [v, v, v].map((x) => RkRef(x, rates.rakeBps));
      const takerRakes = taker.fills.map((f) => f.takerRake);
      // Each fill's two rakes are split on their own by the market's rates.
      const legs = B.zeroLegs();
      for (const p of placed) for (const f of p.fills) for (const r of [f.makerRake, f.takerRake]) B.addLegs(legs, splitRef(r, rates));
      const discriminating = json(wantTaker) !== json(perFill(vt)) && json(wantMaker) !== json(perFill(vm)) && takerLock !== restValue + RkRef(restValue, rates.rakeBps);
      check(
        json(takerRakes) === json(wantTaker) &&
          taker.rested === lots(91) &&
          taker.lock === takerLock &&
          json(makerRakes) === json(wantMaker) &&
          makerLocks.length === 0 &&
          json(s.m.legs) === json(legs) &&
          discriminating &&
          r11.length === 0,
        `${label}: the taker's fills pay ${wantTaker.join(", ")} and it rests 91 lots locking ${takerLock}; the maker's pay ${wantMaker.join(", ")}, its lock tracking Rk(V + value) − Rk(V) down to exactly 0; the legs are each rake's own split (rounding each fill alone, or a lock blind to V, gives other figures)`,
        `taker ${takerRakes} rested ${taker.rested} lock ${taker.lock}; maker ${makerRakes}; ${makerLocks.join("; ")}; legs ${json(s.m.legs)} want ${json(legs)}; R11 ${r11.join("; ")}`,
      );
    }
  });

  console.log("  R12: windows are fixed and begin with each key's own first action, not on the clock");
  guard("R12", () => {
    // Each action is an IOC buy that crosses nothing: accepted and counted.
    const act = (s: B.Sim, t: bigint) => {
      s.at(t);
      return put(s, "t1", "BUY_YES", 10, 20n * SH, "IOC").code;
    };
    const a = mk({ rateMax: 3, rateWindow: 10 });
    const seqA = [2n, 15n, 16n, 17n, 22n, 25n].map((t) => act(a, t));
    const b = mk({ rateMax: 2, rateWindow: 60 });
    const seqB = [5n, 6n, 60n, 64n, 65n].map((t) => act(b, t));
    check(
      json(seqA) === json(["ok", "ok", "ok", "ok", "RateLimited", "ok"]) && json(seqB) === json(["ok", "ok", "RateLimited", "RateLimited", "ok"]),
      `rate_max 3 per 10 s, acting at t 2, then 15, 16 and 17: refused at t 22, free again at t 25; rate_max 2 per 60 s, acting at t 5 and 6: refused at t 60 and 64, free at t 65 (${seqA}; ${seqB})`,
    );
    const c = mk({ rateMax: 1, creator: "creator" });
    const seedCounted = c.position("creator").window.count;
    const refused = put(c, "t1", "BUY_YES", 10, lots(1), "IOC").code;
    const first = put(c, "t1", "BUY_YES", 10, 20n * SH, "IOC").code;
    const second = put(c, "t1", "BUY_YES", 10, 20n * SH, "IOC").code;
    check(
      seedCounted === 0 && refused === "BelowMinimum" && first === "ok" && second === "RateLimited",
      `the seed is not counted, and a refused order uses none of the count: at rate_max 1 a refusal, then an accepted order, then RateLimited (${seedCounted}, ${refused}, ${first}, ${second})`,
    );
  });

  console.log("  no key carved out of R3");
  guard("carve-out", () => {
    // Toast market: the author's key buys NO, sells NO, and cannot cross its own seed.
    const t = mk();
    const self = put(t, "author", "BUY_NO", 50, 10n * SH).code;
    const rest = put(t, "author", "BUY_NO", 45, 10n * SH);
    const fill = must(t, "t1", "BUY_YES", 55, 10n * SH);
    const held = t.position("author").no;
    must(t, "t2", "BUY_NO", 45, 10n * SH);
    const sell = put(t, "author", "SELL_NO", 45, held);
    check(
      self === "SelfTrade" && rest.code === "ok" && fill.fills.length === 1 && held === 10n * SH && sell.code === "ok" && sell.placed?.fills[0]?.fillType === "NORMAL_NO",
      `the author's key (toast case): NO crossing its own seed is SelfTrade; NO at 45¢ rests and fills; it sells that NO (${self}, ${rest.code}, holds ${held}, ${sell.code} ${sell.placed?.fills[0]?.fillType})`,
    );
    // Someone else opens it: the creator's key buys NO, the author's key sells NO.
    const o = mk({ creator: "creator" });
    must(o, "t1", "BUY_YES", 55, 10n * SH);
    const cNo = put(o, "creator", "BUY_NO", 45, 10n * SH);
    const cSelf = put(o, "creator", "BUY_NO", 50, 10n * SH).code;
    must(o, "t2", "BUY_YES", 56, 10n * SH);
    must(o, "author", "BUY_NO", 44, 10n * SH);
    must(o, "t3", "BUY_NO", 46, 10n * SH);
    const aSell = put(o, "author", "SELL_NO", 46, o.position("author").no);
    check(
      cNo.placed?.fills[0]?.fillType === "MINT" && cSelf === "SelfTrade" && aSell.placed?.fills[0]?.fillType === "NORMAL_NO" && json(o.m.rates) === json(B.THREE_ONE_ONE),
      `opened by a creator who is not the author (rates 3/1/1): that creator buys NO (${cNo.placed?.fills[0]?.fillType}) and is SelfTrade against its own seed (${cSelf}); the author sells NO (${aSell.placed?.fills[0]?.fillType})`,
    );
  });
  guard("carve-out symmetry", () => {
    // The author's, the creator's and a plain key's orders, from the same
    // position and with no order of theirs resting, plan identically.
    const s = mk({ creator: "creator", keys: ["author", "creator", "t1", "t2", "t3", "t9"] });
    run(s, { op: "cancel", key: "creator", id: 1n });
    must(s, "t1", "BUY_YES", 48, 10n * SH);
    must(s, "t2", "BUY_NO", 45, 10n * SH);
    must(s, "t3", "BUY_YES", 52, 5n * SH);
    must(s, "t3", "BUY_NO", 30, 5n * SH);
    const halted = s.clone();
    run(halted, { op: "halt" });
    const positions = [
      { yes: 10n * SH, no: 10n * SH, count: 0 },
      { yes: 0n, no: 0n, count: 0 },
      { yes: lots(7), no: lots(3), count: 0 },
      { yes: 10n * SH, no: 10n * SH, count: B.RATE_MAX_MAX },
    ];
    let probes = 0;
    let bad = "";
    for (const market of [s, halted]) {
      for (const pos of positions) {
        for (const kind of B.KINDS) {
          for (const price of [0, 1, 30, 45, 52, 55, 70, 99, 100]) {
            for (const qty of [lots(3), lots(7), SH, 10n * SH, 10n * SH + lots(1)]) {
              for (const tif of B.TIFS) {
                const seen = new Set<string>();
                for (const owner of ["author", "creator", "t9"]) {
                  const p = new B.Position();
                  p.yes = pos.yes;
                  p.no = pos.no;
                  p.window = { start: 0n, count: pos.count };
                  let out: string;
                  try {
                    const pl = B.plan(market.m, market.book, owner, p, ord(kind, price, qty, tif), true, 0n);
                    out = json({ ...pl, owner: "" });
                  } catch (e) {
                    if (!(e instanceof B.BookError)) throw e;
                    out = e.code;
                  }
                  seen.add(out);
                }
                probes += 1;
                if (seen.size !== 1 && !bad) bad = `${kind} ${price}¢ × ${qty} ${tif}: ${[...seen].join(" | ")}`;
              }
            }
          }
        }
      }
    }
    check(bad === "", `the author's, the creator's and a plain key's orders plan alike in ${fmt(probes)} probes (all kinds, prices 0–100¢, live and halted, free and rate-limited)`, bad);
  });

  console.log("  the seed: fee-inclusive size, raked, cancellable, evictable");
  guard("seed sizes", () => {
    const d = B.DEFAULTS;
    const r = B.CREATOR_IS_AUTHOR;
    const a = B.seedSize(U("1050"), 50, d.minSeed, d.maxSeed, r);
    const b = B.seedSize(U("1000"), 50, d.minSeed, d.maxSeed, r);
    const c = B.seedSize(U("100"), 33, d.minSeed, d.maxSeed, r);
    check(
      a.qty === 2_000n * SH && a.pulled === U("1050") && b.qty === U("1904.76") && b.pulled === U("999.999") && c.qty === U("288.60"),
      `seed sizes as printed: $1,050 @ 50¢ → 2,000 shares, every unit taken; $1,000 @ 50¢ → 1,904.76 shares, $999.999 taken; $100 @ 33¢ → 288.60 shares (${a.qty}/${a.pulled}, ${b.qty}/${b.pulled}, ${c.qty})`,
    );
    const g = new Mix(105n);
    let n = 0;
    let bad = "";
    for (let p = 1; p <= 99 && !bad; p++) {
      const per = 105n * BigInt(p);
      const amounts = [d.minSeed, d.maxSeed, d.minSeed + 1n, d.maxSeed - 1n];
      for (let k = 0; k < 40; k++) {
        const m = d.minSeed + g.below(d.maxSeed - d.minSeed);
        amounts.push(m, ((m / per) * per) - 1n, (m / per) * per, (m / per) * per + 1n);
      }
      for (const amount of amounts) {
        if (amount < d.minSeed || amount > d.maxSeed) continue;
        const got = B.seedSize(amount, p, d.minSeed, d.maxSeed, r);
        const L = amount / per;
        if (got.qty !== L * B.LOT || got.pulled !== L * per || got.pulled !== value(got.qty, p) + RkRef(value(got.qty, p), 500) || amount - got.pulled >= per) {
          bad = `${amount} at ${p}¢: ${got.qty}/${got.pulled}, want ${L * B.LOT}/${L * per}`;
          break;
        }
        n += 1;
      }
    }
    const odd: B.Rates = { rakeBps: 521, authorBps: 0, creatorBps: 0 };
    for (let k = 0; k < 2_000 && !bad; k++) {
      const p = 1 + Number(g.below(99n));
      const amount = d.minSeed + g.below(d.maxSeed - d.minSeed);
      const got = B.seedSize(amount, p, d.minSeed, d.maxSeed, odd);
      const lock = lockRef(got.qty, p, 0n, 521);
      if (got.pulled !== lock || lock > amount || lockRef(got.qty + B.LOT, p, 0n, 521) <= amount) bad = `${amount} at ${p}¢ and 521 bps: ${got.qty}/${got.pulled}`;
      n += 1;
    }
    check(bad === "", `${fmt(n)} more sizes: at 500 bps exactly floor(amount ÷ 105p) lots, taking value + rake and leaving less than one lot's lock behind; at 521 bps the most lots whose lock fits`, bad);
  });
  guard("seed raked", () => {
    const s = mk({ seed: U("1050") });
    must(s, "t1", "BUY_YES", 55, 400n * SH);
    const p = must(s, "t2", "BUY_NO", 50, 600n * SH);
    const f = p.fills.find((x) => x.makerId === B.SEED_ID);
    check(
      f !== undefined && f.qty === 200n * SH && f.makerValue === U("100") && f.makerRake === U("5") && s.position("author").rakePaid === U("5"),
      `the seed pays the rake on its fills like any buy: 200 shares at 50¢ cost its owner $100 + $5 (${f?.makerValue}/${f?.makerRake})`,
    );
  });
  guard("seed cancelled", () => {
    const s = mk({ creator: "creator" });
    const lock = s.book.slot(s.book.find(B.SEED_ID) ?? -1).lock;
    const other = run(s, { op: "cancel", key: "author", id: B.SEED_ID });
    const before = s.moneyOut.get("creator") ?? 0n;
    const own = run(s, { op: "cancel", key: "creator", id: B.SEED_ID });
    const paid = (s.moneyOut.get("creator") ?? 0n) - before;
    check(
      other === "NotOrderOwner" && own === "ok" && paid === lock && lock === U("105") && s.book.countOf("bid") === 0 && s.position("creator").window.count === 1,
      `the creator, who owns the seed, cancels it, is paid its whole $105 lock and has the cancel counted by R12; the author may not (${other}, ${own}, paid ${paid})`,
    );
  });
  guard("seed evicted", () => {
    const s = mk({ sideCap: 2 });
    must(s, "t1", "BUY_YES", 52, 10n * SH);
    const credit = s.position("author").credit;
    const p = must(s, "t2", "BUY_YES", 51, 10n * SH);
    const alone = p.evicted?.id === B.SEED_ID && s.position("author").credit - credit === U("105");
    const q = mk({ sideCap: 2 });
    must(q, "t1", "BUY_YES", 50, 10n * SH);
    const v = must(q, "t2", "BUY_YES", 51, 10n * SH).evicted;
    const eq = mk({ sideCap: 1 });
    const same = put(eq, "t1", "BUY_YES", 50, 10n * SH).placed?.outcome;
    const worse = put(eq, "t1", "BUY_YES", 49, 10n * SH).placed?.outcome;
    const better = must(eq, "t1", "BUY_YES", 51, 10n * SH).evicted?.id;
    check(
      alone && v?.owner === "t1" && v.id === 2n && same === "book_full" && worse === "book_full" && better === B.SEED_ID,
      `a better bid evicts the seed from a full side, its lock credited back; beside a newer order at its level the newer goes; an equal or worse bid is book_full (${p.evicted?.id}, ${v?.owner}#${v?.id}, ${same}, ${worse}, ${better})`,
    );
  });

  console.log("  both void rules, the rake always collected");
  guard("void refund", () => {
    const s = mk();
    must(s, "t1", "BUY_YES", 60, 10n * SH);
    must(s, "t2", "BUY_NO", 40, 10n * SH);
    run(s, { op: "close" });
    const st = s.settle("VOID");
    const pay = (k: string) => st.payouts[s.keys.indexOf(k)];
    check(
      st.rule === "refund" && pay("t1") === U("6") && pay("t2") === U("4") && pay("author") === U("105") && st.legs.sigma === U("0.30") && st.legs.author === U("0.20") && st.total === s.vault,
      `MINT fills only: the void refunds what each key paid for its fills ($6, $4; the untouched seed's $105 as credit), no rake back, and pays the legs ($0.30, $0.20) (${st.rule})`,
    );
  });
  guard("void half", () => {
    const build = () => {
      const s = mk();
      must(s, "t1", "BUY_YES", 60, 10n * SH);
      must(s, "t2", "BUY_NO", 40, 10n * SH);
      return s;
    };
    const normal = build();
    must(normal, "t1", "SELL_YES", 62, 4n * SH);
    const n1 = must(normal, "t3", "BUY_YES", 62, 4n * SH).fills[0]?.fillType;
    const normalNo = build();
    must(normalNo, "t2", "SELL_NO", 41, 4n * SH);
    const n2 = must(normalNo, "t3", "BUY_NO", 41, 4n * SH).fills[0]?.fillType;
    const merge = build();
    must(merge, "t1", "SELL_YES", 55, 10n * SH);
    const n3 = must(merge, "t2", "SELL_NO", 45, 10n * SH).fills[0]?.fillType;
    const rules = [normal, normalNo, merge].map((s) => {
      run(s, { op: "close" });
      const st = s.settle("VOID");
      const halfOf = (k: string) => (s.position(k).yes + s.position(k).no) / 2n + s.position(k).credit;
      return st.rule === "half" && s.keys.every((k, j) => st.payouts[j] === halfOf(k)) && st.total === s.vault ? "half" : `${st.rule}?`;
    });
    check(
      n1 === "NORMAL_YES" && n2 === "NORMAL_NO" && n3 === "MERGE" && rules.every((r) => r === "half"),
      `after a NORMAL_YES, a NORMAL_NO or a MERGE fill the void pays 50¢ a share plus credit (${n1} ${rules[0]}, ${n2} ${rules[1]}, ${n3} ${rules[2]})`,
    );
  });
  guard("void wash", () => {
    const s = mk();
    must(s, "t1", "BUY_YES", 60, 10n * SH);
    must(s, "t2", "BUY_NO", 40, 10n * SH);
    must(s, "t1", "BUY_YES", 55, 10n * SH);
    const wash = put(s, "t1", "SELL_YES", 55, 10n * SH).code;
    const any = s.m.anyTransfer;
    run(s, { op: "close" });
    const rule = s.settle("VOID").rule;
    check(wash === "SelfTrade" && !any && rule === "refund", `a key selling into its own bid is refused SelfTrade, so nothing changes hands and the void stays a refund (${wash}, ${rule})`);
  });

  console.log("  no 50¢ limit and no 95¢ ceiling");
  guard("99¢", () => {
    const yesAtOpen = put(mk(), "t1", "BUY_YES", 99, 10n * SH).placed?.outcome;
    const noSide = mk();
    run(noSide, { op: "cancel", key: "author", id: B.SEED_ID });
    const noAt99 = put(noSide, "t2", "BUY_NO", 99, 10n * SH).placed?.outcome;
    const n = mk();
    run(n, { op: "cancel", key: "author", id: B.SEED_ID });
    must(n, "t1", "BUY_YES", 2, 100n * SH);
    const noFill = must(n, "t2", "BUY_NO", 99, 100n * SH).fills[0];
    const y = mk();
    run(y, { op: "cancel", key: "author", id: B.SEED_ID });
    must(y, "t1", "BUY_NO", 1, 200n * SH);
    const yesFill = must(y, "t2", "BUY_YES", 99, 10n * SH).fills[0];
    const sellYes = put(n, "t1", "SELL_YES", 99, n.position("t1").yes).code;
    const sellNo = put(n, "t2", "SELL_NO", 99, n.position("t2").no).code;
    check(
      yesAtOpen === "rest" && noAt99 === "rest" && noFill?.x === 2 && noFill.takerValue === U("98") && yesFill?.x === 99 && yesFill.takerValue === U("9.90") && sellYes === "ok" && sellNo === "ok",
      `YES and NO bids at 99¢ are accepted (${yesAtOpen}, ${noAt99}); a NO buyer fills at 98¢ and a YES buyer at 99¢; sells of each at 99¢ are accepted (${sellYes}, ${sellNo})`,
    );
  });

  console.log("  the worked example, its sells continuation and its halt");
  const worked = (): { s: B.Sim; p: B.Placed[] } => {
    const s = mk({ seed: U("1050"), keys: ["author", "t1", "t2", "t3", "t4", "t5", "t6"] });
    const p = [
      must(s, "t1", "BUY_YES", 55, 400n * SH),
      must(s, "t2", "BUY_NO", 50, 600n * SH),
      must(s, "t3", "BUY_YES", 60, 500n * SH),
      must(s, "t4", "BUY_NO", 45, 1_000n * SH),
      must(s, "t5", "BUY_YES", 56, 300n * SH),
    ];
    return { s, p };
  };
  const netsMatch = (s: B.Sim, ending: B.Ending, want: Record<string, string>, rule: string): string => {
    const { net, rule: got } = nets(s, ending);
    let sum = 0n;
    for (const v of net.values()) sum += v;
    const off = Object.entries(want)
      .filter(([k, v]) => net.get(k) !== U(v))
      .map(([k, v]) => `${k} ${net.get(k)} not ${U(v)}`);
    if (got !== rule) off.push(`rule ${got} not ${rule}`);
    if (sum !== 0n) off.push(`the nets with Sigma's legs sum to ${sum}`);
    return off.join("; ");
  };
  guard("worked example", () => {
    const { s, p } = worked();
    const pulled = p.map((x) => x.pulled);
    const f3 = p[1].fills.map((f) => [f.makerId, f.fillType, f.x, f.qty, f.makerValue, f.makerRake, f.takerValue, f.takerRake]);
    const f5 = p[3].fills.map((f) => [f.makerId, f.fillType, f.x, f.qty, f.takerValue, f.takerRake]);
    const f6 = p[4].fills.map((f) => [f.makerId, f.fillType, f.x, f.qty, f.takerValue, f.takerRake, f.makerValue, f.makerRake]);
    check(
      json(pulled) === json(["231", "294", "315", "446.25", "173.25"].map(U)) &&
        json(f3) === json([
          [2n, "MINT", 55, 400n * SH, U("220"), U("11"), U("180"), U("9")],
          [1n, "MINT", 50, 200n * SH, U("100"), U("5"), U("100"), U("5")],
        ]) &&
        json(f5) === json([[4n, "MINT", 60, 500n * SH, U("200"), U("10")]]) &&
        p[3].rested === 500n * SH &&
        p[3].lock === U("236.25") &&
        json(f6) === json([[5n, "MINT", 55, 300n * SH, U("165"), U("8.25"), U("135"), U("6.75")]]),
      `orders 2–6 pull $231.00, $294.00, $315.00, $446.25 and $173.25, with the printed fills, rakes and T4's $225 + $11.25 lock`,
      `pulled ${json(pulled)}; #3 ${json(f3)}; #5 ${json(f5)}; #6 ${json(f6)}`,
    );
    const done = s.run({ op: "close" });
    const back = done.done === "closed" ? done.returned.map((r) => [r.id, r.left, r.lock]) : [];
    check(
      json(back) === json([
        [1n, 1_800n * SH, U("945")],
        [5n, 200n * SH, U("94.50")],
      ]) &&
        s.m.sets === 1_400n * SH &&
        s.m.legs.sigma === U("42") &&
        s.m.legs.author === U("28") &&
        s.m.legs.creator === 0n &&
        s.vault === U("2509.50"),
      `the close returns the seed's 1,800 shares ($945.00) and T4's 200 ($94.50); 1,400 sets, rake $42.00 + $28.00, vault $2,509.50`,
      `${json(back)}, sets ${s.m.sets}, legs ${json(s.m.legs)}, vault ${s.vault}`,
    );
    const table = {
      YES: { author: "123", t1: "169", t2: "-294", t3: "185", t4: "-351.75", t5: "126.75", t6: "0" },
      NO: { author: "-77", t1: "-231", t2: "306", t3: "-315", t4: "448.25", t5: "-173.25", t6: "0" },
      VOID: { author: "23", t1: "-11", t2: "-14", t3: "-15", t4: "-16.75", t5: "-8.25", t6: "0", sigma: "42" },
    };
    const off = (["YES", "NO", "VOID"] as const).map((e) => netsMatch(s, e, table[e], e === "VOID" ? "refund" : "")).filter(Boolean);
    check(off.length === 0, `every key's net if YES wins, if NO wins and on the void (a refund: no share changed hands) is as printed, and each column sums to zero with Sigma's legs`, off.join("\n"));
  });
  guard("sells continuation", () => {
    const { s } = worked();
    const list = must(s, "t1", "SELL_YES", 54, 100n * SH);
    const take = must(s, "t6", "BUY_YES", 54, 100n * SH);
    const f = take.fills[0];
    const rake = s.m.legs.sigma + s.m.legs.author;
    check(
      list.outcome === "rest" &&
        list.fills.length === 0 &&
        take.fills.length === 1 &&
        f.fillType === "NORMAL_YES" &&
        f.makerId === list.id &&
        take.pulled === U("56.70") &&
        f.makerValue === U("54") &&
        rake === U("72.70") &&
        s.m.legs.sigma === U("43.62") &&
        s.m.legs.author === U("29.08") &&
        s.vault === U("2566.20"),
      `T1 lists 100 YES at 54¢ (it rests) and T6 takes them: NORMAL_YES, $54 + $2.70; rake $72.70 ($43.62, $29.08); vault before the close $2,566.20`,
      `${list.outcome}, ${f?.fillType}, pulled ${take.pulled}, legs ${json(s.m.legs)}, vault ${s.vault}`,
    );
    run(s, { op: "close" });
    const table = {
      YES: { t6: "43.30", t1: "123", author: "124.08" },
      NO: { t6: "-56.70", t1: "-177", author: "-75.92" },
      VOID: { author: "24.08", t1: "-27", t3: "-65", t5: "-23.25", t6: "-6.70", t2: "6", t4: "48.25", sigma: "43.62" },
    };
    const off = (["YES", "NO", "VOID"] as const).map((e) => netsMatch(s, e, table[e], e === "VOID" ? "half" : "")).filter(Boolean);
    check(off.length === 0, `after the sale the nets are as printed for YES and NO, and the void pays 50¢ a share (half), each column summing to zero with Sigma's legs`, off.join("\n"));
  });
  guard("halt switch", () => {
    const { s } = worked();
    run(s, { op: "halt" });
    const buy = put(s, "t6", "BUY_YES", 50, 10n * SH).code;
    const sale = put(s, "t1", "SELL_YES", 50, 2n * SH);
    run(s, { op: "close" });
    const off = netsMatch(s, "VOID", { t2: "6", t3: "-65", t4: "48.25", t5: "-23.25" }, "half");
    check(
      buy === "FeedHalted" && sale.placed?.fills[0]?.fillType === "NORMAL_YES" && sale.placed.fills[0].makerId === B.SEED_ID && off === "",
      `after a halt a buy is FeedHalted, and T1's $1 sale into the seed is accepted, so the void switches to 50/50: T2 +$6.00, T3 −$65.00, T4 +$48.25, T5 −$23.25`,
      `${buy}, ${sale.code} ${sale.placed?.fills[0]?.fillType}; ${off}`,
    );
  });
}

function value(q: bigint, p: number): bigint {
  return (q * BigInt(p)) / 100n;
}

/* ══ §C ══════════════════════════════════════════════════════════════════ */

function sectionC(): void {
  head("C", "R3.6 cases the shared file cannot separate from a shortcut");
  /** A market where t1 holds `n` shares of YES (or NO), minted against t2 at
   *  x 60 (each order worth at least $1 at its own limit from 2 shares up). */
  const holding = (side: "YES" | "NO", n: bigint): B.Sim => {
    const s = mk();
    if (side === "YES") {
      must(s, "t1", "BUY_YES", 60, n);
      must(s, "t2", "BUY_NO", 50, n);
    } else {
      must(s, "t2", "BUY_YES", 60, n);
      must(s, "t1", "BUY_NO", 50, n);
    }
    if (s.position("t1")[side === "YES" ? "yes" : "no"] !== n) throw new Error(`setup: t1 holds the wrong ${side}`);
    return s;
  };

  guard("C1", () => {
    // Two sells resting; a fill empties one. Exactly one still rests, so a
    // whole-balance sell under $1 is not a full exit (a count lowered twice
    // by that fill would read zero and let it through).
    const s = holding("YES", 4n * SH);
    const keep = must(s, "t1", "SELL_YES", 90, lots(120));
    const gone = must(s, "t1", "SELL_YES", 80, lots(150));
    const fill = must(s, "t4", "BUY_YES", 80, lots(150)).fills[0];
    const free = s.position("t1").yes;
    const a = put(s, "t1", "SELL_YES", 30, free).code;
    const c = run(s, { op: "cancel", key: "t1", id: keep.id });
    const b = put(s, "t1", "SELL_YES", 30, s.position("t1").yes);
    check(
      fill?.makerId === gone.id && fill.makerLeft === 0n && free === lots(130) && a === "BelowMinimum" && c === "ok" && b.code === "ok" && b.placed?.fills[0]?.fillType === "NORMAL_YES",
      `one of two resting sells emptied by a fill: the whole free 1.30 YES at 30¢ stays BelowMinimum until the other one is cancelled, then goes through as a full exit (${a}, ${b.code})`,
    );
  });
  guard("C2", () => {
    // The key's resting sell is the oldest, the newest, or neither, at its
    // level; R3.6 must see it wherever it stands.
    const at = (order: ("t1" | "t3" | "t5")[]) => {
      const s = holding("YES", 3n * SH);
      for (const k of order) {
        if (k === "t1") must(s, "t1", "SELL_YES", 55, 2n * SH);
        else must(s, k, "BUY_NO", 45, 3n * SH);
      }
      const level = s.book.orders("ask").map((i) => s.book.slot(i).owner);
      return { level, code: put(s, "t1", "SELL_YES", 40, s.position("t1").yes).code };
    };
    const oldest = at(["t1", "t3"]);
    const newest = at(["t3", "t1"]);
    const middle = at(["t3", "t1", "t5"]);
    check(
      json(oldest.level) === json(["t1", "t3"]) && oldest.code === "BelowMinimum",
      `the key's sell is the oldest at its level, another key's behind it: the whole free YES under $1 is BelowMinimum (${oldest.code}; reading only each level's newest order would miss it)`,
    );
    check(
      json(newest.level) === json(["t3", "t1"]) && newest.code === "BelowMinimum",
      `the key's sell is the newest at its level, behind another key's: BelowMinimum (${newest.code}; reading only each level's oldest order would miss it)`,
    );
    check(json(middle.level) === json(["t3", "t1", "t5"]) && middle.code === "BelowMinimum", `the key's sell is neither the oldest nor the newest at its level: BelowMinimum (${middle.code})`);
  });
  // The same two on the NO side: SELL_NO orders rest on the bid side, so a
  // read of one side's levels for SELL_YES and the other's for SELL_NO can
  // go wrong for one kind alone.
  guard("C1 NO", () => {
    // The seed (a bid at x 50) would take a NO buyer at x 20 first, so the
    // author cancels it; t1's two SELL_NOs then lead the bids.
    const s = holding("NO", 4n * SH);
    if (run(s, { op: "cancel", key: "author", id: B.SEED_ID }) !== "ok") throw new Error("setup: the seed did not cancel");
    const keep = must(s, "t1", "SELL_NO", 90, lots(120));
    const gone = must(s, "t1", "SELL_NO", 80, lots(150));
    const fill = must(s, "t4", "BUY_NO", 80, lots(150)).fills[0];
    const free = s.position("t1").no;
    const a = put(s, "t1", "SELL_NO", 30, free).code;
    const c = run(s, { op: "cancel", key: "t1", id: keep.id });
    const b = put(s, "t1", "SELL_NO", 30, s.position("t1").no);
    check(
      fill?.makerId === gone.id && fill.fillType === "NORMAL_NO" && fill.makerLeft === 0n && free === lots(130) && a === "BelowMinimum" && c === "ok" && b.code === "ok" && b.placed?.rested === lots(250),
      `NO side: one of two resting SELL_NOs emptied by a fill: the whole free 1.30 NO at 30¢ stays BelowMinimum until the other one is cancelled, then rests as a full exit (${a}, ${b.code})`,
    );
  });
  guard("C2 NO", () => {
    // t1's SELL_NO at 55¢ rests at bid x 45 beside other keys' YES bids at 45¢.
    const at = (order: ("t1" | "t3" | "t5")[]) => {
      const s = holding("NO", 3n * SH);
      for (const k of order) {
        if (k === "t1") must(s, "t1", "SELL_NO", 55, 2n * SH);
        else must(s, k, "BUY_YES", 45, 3n * SH);
      }
      const level = s.book.orders("bid").filter((i) => s.book.x(i) === 45).map((i) => s.book.slot(i).owner);
      return { level, code: put(s, "t1", "SELL_NO", 40, s.position("t1").no).code };
    };
    const oldest = at(["t1", "t3"]);
    const newest = at(["t3", "t1"]);
    const middle = at(["t3", "t1", "t5"]);
    check(
      json(oldest.level) === json(["t1", "t3"]) && oldest.code === "BelowMinimum",
      `NO side: the key's SELL_NO is the oldest at its bid level: the whole free NO under $1 is BelowMinimum (${oldest.code}; reading only each level's newest order would miss it)`,
    );
    check(
      json(newest.level) === json(["t3", "t1"]) && newest.code === "BelowMinimum",
      `NO side: the key's SELL_NO is the newest at its bid level: BelowMinimum (${newest.code}; reading only each level's oldest order would miss it)`,
    );
    check(json(middle.level) === json(["t3", "t1", "t5"]) && middle.code === "BelowMinimum", `NO side: the key's SELL_NO is neither the oldest nor the newest at its level: BelowMinimum (${middle.code})`);
  });
  guard("C3", () => {
    // A whole balance at a price out of range: the price check comes first.
    const no = holding("NO", 2n * SH);
    const yes = holding("YES", 2n * SH);
    const a = [100, 0].map((p) => put(no, "t1", "SELL_NO", p, 2n * SH).code);
    const b = [100, 0, 255].map((p) => put(yes, "t1", "SELL_YES", p, 2n * SH).code);
    const okNo = put(no, "t1", "SELL_NO", 40, 2n * SH).code;
    const okYes = put(yes, "t1", "SELL_YES", 45, 2n * SH).code;
    check(
      [...a, ...b].every((c) => c === "PriceOutOfRange") && okNo === "ok" && okYes === "ok",
      `a whole balance of NO or YES offered at 0¢, 100¢ or 255¢ is PriceOutOfRange, though the same sell in range is a full exit (${a}; ${b}; ${okNo}, ${okYes})`,
    );
  });
  guard("C4", () => {
    const s = holding("NO", 2n * SH);
    run(s, { op: "close" });
    const a = put(s, "t1", "SELL_NO", 40, s.position("t1").no).code;
    const b = put(s, "t1", "SELL_NO", 60, s.position("t1").no).code;
    check(a === "TradingClosed" && b === "TradingClosed", `a whole balance offered after the close is TradingClosed, under $1 or not (${a}, ${b})`);
  });
  guard("C5", () => {
    const s = mk();
    must(s, "t1", "BUY_YES", 1, B.MAX_QTY);
    must(s, "t2", "BUY_NO", 99, B.MAX_QTY);
    must(s, "t1", "BUY_YES", 1, B.MAX_QTY);
    must(s, "t2", "BUY_NO", 99, B.MAX_QTY);
    const free = s.position("t1").yes;
    const a = put(s, "t1", "SELL_YES", 50, free).code;
    check(free > B.MAX_QTY && a === "BadQuantity", `a whole balance over MAX_QTY (${fmt(free / SH)} shares) is BadQuantity (${a})`);
  });
}

/* ══ §D ══════════════════════════════════════════════════════════════════ */

function sectionD(): void {
  head("D", "the shared file is the one the current rules produce");
  const d = doc;
  if (d === null) {
    check(false, "the shared file could not be read (see §A)");
    return;
  }
  guard("roster", () => {
    const fromSteps = new Set<string>();
    for (const sc of d.scenarios) for (const st of sc.steps) if (st.result !== "ok") fromSteps.add(st.result);
    const fromSeed = new Set(d.seed.map((e) => e.result).filter((r) => r !== "ok"));
    const fromCoverage = new Set(Object.keys(d.about.coverage.refusals));
    const fromAbout = new Set(d.about.errors.match(/\b[A-Z][a-z]+(?:[A-Z][a-z]+)+\b/g) ?? []);
    const all = new Set([...fromSteps, ...fromSeed, ...fromCoverage, ...fromAbout]);
    const named = RETIRED.filter((r) => all.has(r) || fileText.includes(r));
    check(named.length === 0, `no AuthorNoSide or SeedLocked anywhere in the file: not a step's result, a seed's, a coverage counter or the roster in its about block`, named.join(", "));
    const known = new Set<string>(B.BOOK_ERRORS);
    const unknown = [...all].filter((r) => !known.has(r));
    check(unknown.length === 0 && fromAbout.size > 0, `every refusal the file names (${all.size}) is one of the port's BookError variants`, unknown.join(", "));
    const missing = [...fromSteps, ...fromSeed].filter((r) => !fromAbout.has(r));
    check(
      missing.length === 0 && json([...fromSteps].sort()) === json([...fromCoverage].sort()),
      `the about block's roster names every refusal the steps and seeds record, and the coverage counters count exactly the steps' refusals`,
      `${missing.join(", ")} ${json([...fromSteps].sort())} ${json([...fromCoverage].sort())}`,
    );
  });
  guard("lock", () => {
    const inputs = (d.about.schema.lock ?? "").split("->")[0].trim();
    const shapes = new Set(d.lock.map((e) => Object.keys(e).join(",")));
    let bad = "";
    for (const e of d.lock) {
      const rates = e.rates === "three_one_one" ? B.THREE_ONE_ONE : B.CREATOR_IS_AUTHOR;
      if (BigInt(e.lock) !== lockRef(BigInt(e.left), Number(e.p), BigInt(e.V), rates.rakeBps)) bad = json(e);
    }
    check(
      inputs === "rates, left, p, V" && json([...shapes]) === json(["rates,left,p,V,lock"]) && !bad && d.lock.length > 0,
      `no lock entry has a seed input: all ${d.lock.length} take only rates, left, p and V, and give value + Rk(V + value) − Rk(V)`,
      `${inputs} ${json([...shapes])} ${bad}`,
    );
  });
  guard("seed", () => {
    let ok = 0;
    let bad = "";
    for (const e of d.seed) {
      const amount = BigInt(e.amount);
      const qty = BigInt(e.qty);
      const pulled = BigInt(e.pulled);
      const p = Number(e.price);
      const rake = Number(e.rake_bps);
      if (e.result !== "ok") {
        if (qty !== 0n || pulled !== 0n || e.kept !== "0") bad = json(e);
        continue;
      }
      const v = value(qty, p);
      const next = qty + B.LOT;
      if (pulled !== v + RkRef(v, rake) || BigInt(e.kept) !== amount - pulled || pulled > amount || (next <= B.MAX_QTY && lockRef(next, p, 0n, rake) <= amount)) bad = json(e);
      ok += 1;
    }
    const has = (amount: string, price: string, qty: string, pulled?: string) =>
      d.seed.some((e) => e.amount === amount && e.price === price && e.rake_bps === "500" && e.result === "ok" && e.qty === qty && (pulled === undefined || e.pulled === pulled));
    const printed = has("1050000000", "50", "2000000000", "1050000000") && has("1000000000", "50", "1904760000", "999999000") && has("100000000", "33", "288600000");
    check(
      !bad && ok > 0 && printed,
      `the seed section pulls the lock, value + Rk(value), for the most lots that fit (${ok} sized entries, the refusals sizing nothing), and holds the spec's three examples`,
      bad || `printed examples present: ${printed}`,
    );
  });
  guard("constants", () => {
    const want = {
      LOT: `${B.LOT}`,
      MAX_QTY: `${B.MAX_QTY}`,
      PRICE_MIN: `${B.PRICE_MIN}`,
      PRICE_MAX: `${B.PRICE_MAX}`,
      BPS: `${B.BPS}`,
      SEED_ID: `${B.SEED_ID}`,
      SIDE_CAP_MIN: `${B.SIDE_CAP_MIN}`,
      SIDE_CAP_MAX: `${B.SIDE_CAP_MAX}`,
      FILL_CAP_MIN: `${B.FILL_CAP_MIN}`,
      FILL_CAP_MAX: `${B.FILL_CAP_MAX}`,
      MIN_TRADE_FLOOR: `${B.MIN_TRADE_FLOOR}`,
      RATE_MAX_MIN: `${B.RATE_MAX_MIN}`,
      RATE_MAX_MAX: `${B.RATE_MAX_MAX}`,
      RATE_WINDOW_MIN: `${B.RATE_WINDOW_MIN}`,
      RATE_WINDOW_MAX: `${B.RATE_WINDOW_MAX}`,
      rates: Object.fromEntries(
        ([
          ["creator_is_author", B.CREATOR_IS_AUTHOR],
          ["three_one_one", B.THREE_ONE_ONE],
        ] as const).map(([k, r]) => [k, { rake_bps: `${r.rakeBps}`, sigma_bps: `${B.sigmaBps(r)}`, author_bps: `${r.authorBps}`, creator_bps: `${r.creatorBps}` }]),
      ),
      defaults: {
        min_trade: `${B.DEFAULTS.minTrade}`,
        side_cap: `${B.DEFAULTS.sideCap}`,
        fill_cap: `${B.DEFAULTS.fillCap}`,
        min_seed: `${B.DEFAULTS.minSeed}`,
        max_seed: `${B.DEFAULTS.maxSeed}`,
        sells: B.DEFAULTS.sells,
        rate_max: `${B.DEFAULTS.rateMax}`,
        rate_window: `${B.DEFAULTS.rateWindow}`,
      },
    };
    const sorted = (x: unknown): unknown =>
      x !== null && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)])) : x;
    check(json(sorted(d.constants)) === json(sorted(want)), `its constants equal the port's compiled constants, rates and defaults`, `${json(d.constants)}\n${json(want)}`);
    // And the port's equal book.rs's, read from source.
    const rs = code("programs/prediction-escrow/src/book.rs");
    const consts = new Map<string, string>();
    for (const m of rs.matchAll(/pub const ([A-Z_]+): (?:u8|u16|u32|u64|i64|usize) = ([0-9_]+);/g)) consts.set(m[1], m[2].replace(/_/g, ""));
    const names = ["LOT", "MAX_QTY", "PRICE_MIN", "PRICE_MAX", "BPS", "SIDE_CAP_MIN", "SIDE_CAP_MAX", "FILL_CAP_MIN", "FILL_CAP_MAX", "SEED_ID", "MIN_TRADE_FLOOR", "RATE_MAX_MIN", "RATE_MAX_MAX", "RATE_WINDOW_MIN", "RATE_WINDOW_MAX", "RATE_MAX_DEFAULT", "RATE_WINDOW_DEFAULT", "CLOSE_LEAD_MIN_SECS", "CLOSE_LEAD_MAX_SECS", "LEVELS"];
    const port = B as unknown as Record<string, unknown>;
    const off = names.filter((n) => consts.get(n) === undefined || `${port[n]}` !== consts.get(n));
    check(off.length === 0, `and the port's ${names.length} compiled constants equal book.rs's`, off.map((n) => `${n}: book.rs ${consts.get(n)}, port ${port[n]}`).join("; "));
  });
}

/* ══ §E ══════════════════════════════════════════════════════════════════ */

/** After these characters, or after one of REGEX_KEYWORDS, a `/` in
 *  TypeScript begins a regex literal rather than a division (strip-comments'
 *  rule, with `>` added for an arrow function's body). */
const REGEX_BEFORE = new Set(["(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "~", "^", ">"]);
const REGEX_KEYWORDS = new Set(["return", "typeof", "case", "do", "else", "in", "of", "new", "delete", "void", "throw", "yield", "await"]);

/** The end (exclusive) of a regex literal whose opening `/` is at `start`, its
 *  flags included, or -1 when no regex closes on that line (a division). */
function regexEnd(src: string, start: number): number {
  let inClass = false;
  for (let i = start + 1; i < src.length; i++) {
    const c = src[i];
    if (c === "\\") {
      i += 1;
      continue;
    }
    if (c === "\n") return -1;
    if (c === "[") inClass = true;
    else if (c === "]") inClass = false;
    else if (c === "/" && !inClass) {
      let j = i + 1;
      while (j < src.length && /[A-Za-z]/.test(src[j])) j += 1;
      return j;
    }
  }
  return -1;
}

/**
 * Blank the inside of string literals in comment-stripped source, keeping
 * newlines and the quotes: "..." in every language, '...' in TypeScript and
 * Solidity, `...` in TypeScript with each ${...} kept as code. Rust char
 * literals are blanked; a Rust lifetime is left alone. With `regex`, the
 * body of each TypeScript regex literal is blanked too (§F reads scripts
 * that way; §E's scan keeps regex text). The result has the source's
 * length, so an index into one is an index into the other. When `strings`
 * is given, each string literal's contents are pushed to it.
 */
export function blankStrings(src: string, lang: "rs" | "ts" | "sol", opts: { regex?: boolean; strings?: string[] } = {}): string {
  const strings = opts.strings;
  let out = "";
  let i = 0;
  const n = src.length;
  const quoted = (q: string, multiline: boolean) => {
    const from = i + 1;
    out += q;
    i += 1;
    while (i < n && src[i] !== q) {
      if (src[i] === "\n" && !multiline) {
        strings?.push(src.slice(from, i));
        return;
      }
      if (src[i] === "\\" && i + 1 < n) {
        out += src[i + 1] === "\n" ? " \n" : "  ";
        i += 2;
        continue;
      }
      out += src[i] === "\n" ? "\n" : " ";
      i += 1;
    }
    strings?.push(src.slice(from, i));
    if (i < n) {
      out += q;
      i += 1;
    }
  };
  const lastMeaningful = (): { char: string; word: string } => {
    let k = out.length - 1;
    while (k >= 0 && /\s/.test(out[k])) k -= 1;
    if (k < 0) return { char: "{", word: "" };
    let w = k;
    while (w >= 0 && /[\w$]/.test(out[w])) w -= 1;
    return { char: out[k], word: out.slice(w + 1, k + 1) };
  };
  const code = (inTemplateExpr: boolean): void => {
    let depth = 0;
    while (i < n) {
      const c = src[i];
      if (inTemplateExpr && c === "}" && depth === 0) return;
      if (c === "{") depth += 1;
      else if (c === "}") depth -= 1;
      if (lang === "rs" && c === "'") {
        const m = /^'(?:\\(?:x[0-9a-fA-F]{2}|u\{[0-9a-fA-F]{1,6}\}|.)|[^\\'\n])'/.exec(src.slice(i, i + 12));
        if (m) {
          out += `'${" ".repeat(m[0].length - 2)}'`;
          i += m[0].length;
        } else {
          out += c;
          i += 1;
        }
        continue;
      }
      if (c === '"') {
        quoted('"', lang === "rs");
        continue;
      }
      if (c === "'" && lang !== "rs") {
        quoted("'", false);
        continue;
      }
      if (c === "/" && lang === "ts" && opts.regex === true) {
        const before = lastMeaningful();
        const end = REGEX_BEFORE.has(before.char) || REGEX_KEYWORDS.has(before.word) ? regexEnd(src, i) : -1;
        if (end > 0) {
          const close = src.lastIndexOf("/", end - 1);
          out += `/${" ".repeat(close - i - 1)}${src.slice(close, end)}`;
          i = end;
          continue;
        }
      }
      if (c === "`" && lang === "ts") {
        const from = i + 1;
        out += c;
        i += 1;
        while (i < n && src[i] !== "`") {
          if (src[i] === "\\" && i + 1 < n) {
            out += "  ";
            i += 2;
          } else if (src[i] === "$" && src[i + 1] === "{") {
            out += "${";
            i += 2;
            code(true);
            if (i < n) {
              out += "}";
              i += 1;
            }
          } else {
            out += src[i] === "\n" ? "\n" : " ";
            i += 1;
          }
        }
        strings?.push(src.slice(from, i));
        if (i < n) {
          out += "`";
          i += 1;
        }
        continue;
      }
      out += c;
      i += 1;
    }
  };
  code(false);
  return out;
}

// What counts as a surviving 50¢ limit or 95¢ ceiling (§E). The engine
// sources are read comment-stripped and with string contents blanked, and a
// line is flagged when it:
//   (a) compares a price-like operand with 50 or 95 by <, <=, > or >=, either
//       way round. The literal is decimal (with or without `_`) or hex, with
//       an optional Rust integer suffix or JS `n`, and not part of a longer
//       number. Price-like: an identifier path, optionally called, whose last
//       segment is p, x, mx, px, cents, limit or axis, or ends in "price"
//       (any case);
//   (b) uses 50 or 95 as a range bound (`..50`, `..=95`, `50..`);
//   (c) defines a named constant (Rust const or static, TS const, Solidity
//       constant) whose value is 50 or 95 (cents), 5,000 or 9,500 (bps) or
//       500,000 or 950,000 (USDC units a share), when its name carries a
//       price or cap word (PRICE_WORDS, CAP_WORDS), or when the constant is
//       used against a price in any engine source: compared with a
//       price-like operand as in (a), a Rust range bound as in (b), or
//       clamped with one (min, max, clamp). A constant of such a value that
//       is neither, like the OP escrow's MAX_DISTANCE_BPS = 5_000 (how close
//       a threshold may sit to the oracle's price), is no price cap;
//   (d) names an identifier whose words (split at `_` and case changes) pair
//       cap, ceil or ceiling with yes, no, price, cent or cents; or contain
//       fifty, or yes with room (the AMM era's PRICE_CAP_RATIO,
//       PriceCapExceeded and yes_room among them).
const SUFFIX = String.raw`(?:_?(?:u8|u16|u32|u64|u128|usize|i8|i16|i32|i64|i128|isize)|n)?`;
const INT = String.raw`(?:0[xX][0-9a-fA-F_]+|[0-9][0-9_]*)${SUFFIX}(?![\w.])`;
const OPERAND = String.raw`[A-Za-z_$][\w$]*(?:\s*(?:\.|::)\s*[A-Za-z_$][\w$]*)*(?:\([^()]*\))?`;
const REL = String.raw`(?:<=|>=|<(?![<=])|>(?![>=]))`;
const CMP_RIGHT = new RegExp(String.raw`(${OPERAND})\s*(${REL})\s*(${INT})`, "g");
const CMP_LEFT = new RegExp(String.raw`(?<![\w.$])(${INT})\s*(${REL})\s*(${OPERAND})`, "g");
const RANGE = new RegExp(String.raw`\.\.=?\s*(${INT})|(?<![\w.$])(${INT})\s*\.\.`, "g");
const CONSTS = [
  new RegExp(String.raw`\b(?:const|static)\s+([A-Za-z_]\w*)\s*:[^=;]+=\s*(${INT})\s*;`, "g"),
  new RegExp(String.raw`\bconst\s+([A-Za-z_$][\w$]*)\s*(?::[^=;]+)?=\s*(${INT})\s*(?:;|$)`, "gm"),
  new RegExp(String.raw`\bconstant\s+([A-Za-z_]\w*)\s*=\s*(${INT})\s*;`, "g"),
];
const CAP_CENTS = new Set([50n, 95n]);
const CAP_CONSTS = new Set([50n, 95n, 5_000n, 9_500n, 500_000n, 950_000n]);
/** Rule (c): words in a constant's name that make it a price figure or a cap. */
const PRICE_WORDS = new Set(["price", "prices", "pricing", "cent", "cents", "dollar", "dollars", "half", "fifty", "ninety", "odds", "prob", "probability", "chance", "yes", "no"]);
const CAP_WORDS = new Set(["cap", "caps", "capped", "ceil", "ceiling", "limit", "limits", "floor", "threshold", "bound", "bounds"]);
const OPERAND_ONLY = new RegExp(String.raw`^${OPERAND}$`);

function intValue(lit: string): bigint {
  const t = lit.replace(/_?(?:u8|u16|u32|u64|u128|usize|i8|i16|i32|i64|i128|isize)$/, "").replace(/n$/, "").replace(/_/g, "");
  return BigInt(t);
}

function priceLike(operand: string): boolean {
  const last = operand.replace(/\([^()]*\)$/, "").split(/\s*(?:\.|::)\s*/).pop() ?? "";
  return /^(?:p|x|mx|px|cents|limit|axis)$/i.test(last) || /price$/i.test(last);
}

function words(id: string): string[] {
  return id
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .split(/_+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}

export interface CapSource {
  rel: string;
  text: string;
  lang: "rs" | "ts" | "sol";
}

/** Where a constant named `name` is used against a price in these sources
 *  (blanked), as "file:line", or "" when nowhere: compared with a price-like
 *  operand, a Rust range bound, or clamped with a price-like operand. */
function priceUse(sources: (CapSource & { src: string })[], name: string): string {
  const id = name.replace(/\$/g, "\\$");
  const ref = String.raw`(?:[A-Za-z_$][\w$]*\s*(?:\.|::)\s*)*${id}(?![\w$])`;
  const isRef = (s: string) => new RegExp(String.raw`^${ref}$`).test(s.trim().replace(/^[&*]+\s*/, ""));
  const isPrice = (s: string) => {
    const t = s.trim().replace(/^[&*]+\s*/, "");
    return OPERAND_ONLY.test(t) && priceLike(t);
  };
  const args = (s: string) => s.split(",");
  for (const s of sources) {
    const where = (idx: number) => `${s.rel || "the source"}:${lineOf(s.src, idx)}`;
    for (const m of s.src.matchAll(new RegExp(String.raw`(${OPERAND})\s*${REL}\s*${ref}`, "g"))) if (priceLike(m[1])) return where(m.index ?? 0);
    for (const m of s.src.matchAll(new RegExp(String.raw`(?<![\w.$])${ref}\s*${REL}\s*(${OPERAND})`, "g"))) if (priceLike(m[1])) return where(m.index ?? 0);
    if (s.lang === "rs") {
      const range = new RegExp(String.raw`(?<!\.)\.\.=?\s*${ref}|(?<![\w.$])${ref}\s*\.\.(?!\.)`, "g");
      for (const m of s.src.matchAll(range)) return where(m.index ?? 0);
    }
    for (const m of s.src.matchAll(new RegExp(String.raw`(${OPERAND})\s*\.\s*(?:min|max|clamp)\s*\(([^()]*)\)`, "g"))) {
      if ((isPrice(m[1]) && args(m[2]).some(isRef)) || (isRef(m[1]) && args(m[2]).some(isPrice))) return where(m.index ?? 0);
    }
    for (const m of s.src.matchAll(/(?<![\w$])(?:min|max|clamp)\s*\(([^()]*)\)/g)) {
      const a = args(m[1]);
      if (a.some(isRef) && a.some(isPrice)) return where(m.index ?? 0);
    }
  }
  return "";
}

/** Every flagged line of these sources (comment-stripped; strings blanked
 *  here), as "file line N (rule): text". Rule (c) reads every source for
 *  a constant's uses, so a constant defined in one file and compared in
 *  another is still found. */
export function priceCapScan(sources: CapSource[]): string[] {
  const blanked = sources.map((s) => ({ ...s, src: blankStrings(s.text, s.lang) }));
  const hits: string[] = [];
  for (const s of blanked) {
    const at = (idx: number, rule: string, note = "") => {
      const line = lineOf(s.src, idx);
      const body = s.text.split("\n")[line - 1]?.trim() ?? "";
      hits.push(`${s.rel ? `${s.rel} ` : ""}line ${line} (${rule}): ${body.length > 140 ? `${body.slice(0, 137)}...` : body}${note}`);
    };
    const src = s.src;
    for (const m of src.matchAll(CMP_RIGHT)) if (CAP_CENTS.has(intValue(m[3])) && priceLike(m[1])) at(m.index ?? 0, "a");
    for (const m of src.matchAll(CMP_LEFT)) if (CAP_CENTS.has(intValue(m[1])) && priceLike(m[3])) at(m.index ?? 0, "a");
    for (const m of src.matchAll(RANGE)) if (CAP_CENTS.has(intValue(m[1] ?? m[2]))) at(m.index ?? 0, "b");
    for (const re of CONSTS) {
      for (const m of src.matchAll(re)) {
        if (!CAP_CONSTS.has(intValue(m[2]))) continue;
        const named = words(m[1]).some((w) => PRICE_WORDS.has(w) || CAP_WORDS.has(w));
        const use = named ? "" : priceUse(blanked, m[1]);
        if (named) at(m.index ?? 0, "c");
        else if (use) at(m.index ?? 0, "c", ` (used against a price at ${use})`);
      }
    }
    for (const m of src.matchAll(/[A-Za-z_$][\w$]*/g)) {
      const w = words(m[0]);
      const cap = w.some((x) => x === "cap" || x === "ceil" || x === "ceiling");
      const side = w.some((x) => ["yes", "no", "price", "prices", "cent", "cents"].includes(x));
      if ((cap && side) || w.includes("fifty") || (w.includes("yes") && w.includes("room"))) at(m.index ?? 0, "d");
    }
  }
  return [...new Set(hits)];
}

/** One source's flagged lines. */
export function priceCapHits(text: string, lang: "rs" | "ts" | "sol"): string[] {
  return priceCapScan([{ rel: "", text, lang }]);
}

/** The thesis engine sources: the Solana engine and its handlers, the port,
 *  and the OP book and escrow when they are on the branch. */
function engineSources(): { rel: string; lang: "rs" | "ts" | "sol" }[] {
  const out: { rel: string; lang: "rs" | "ts" | "sol" }[] = [
    { rel: "programs/prediction-escrow/src/book.rs", lang: "rs" },
    { rel: "programs/prediction-escrow/src/thesis.rs", lang: "rs" },
  ];
  for (const p of walk("src/lib/thesis/book")) if (/\.ts$/.test(p)) out.push({ rel: relPath(p), lang: "ts" });
  for (const p of walk("contracts/evm")) if (/\/SigmaThesis[^/]*\.sol$/.test(relPath(p))) out.push({ rel: relPath(p), lang: "sol" });
  return out;
}

/** Planted lines for §E's search: each source of a plant is read together,
 *  as the engine sources are. */
const PLANTED: { what?: string; srcs: { lang: "rs" | "ts" | "sol"; src: string }[]; hit: boolean }[] = [
  ...(
    [
      ["rs", "if o.kind == Kind::BuyYes && o.price > 50 { return Err(PriceOutOfRange); }"],
      ["rs", "if !(PRICE_MIN..=95).contains(&o.price) { return Err(PriceOutOfRange); }"],
      ["rs", "pub const NO_PRICE_CEILING: u8 = 95;"],
      ["rs", "pub const YES_LIMIT: u8 = 50;"],
      ["rs", "if 95u8 < price { return Err(PriceOutOfRange); }"],
      ["rs", "pub const PRICE_CAP_RATIO: u128 = 19;"],
      ["ts", 'if (o.kind === "BUY_NO" && o.price > 95) throw new BookError("PriceOutOfRange");'],
      ["ts", "if (axis(o.kind, o.price) >= 50) return;"],
      ["ts", "export const HALF_A_DOLLAR = 500_000n;"],
      ["ts", "const yesRoom = rk(v, 500);"],
      ["sol", "if (price > 95) revert PriceOutOfRange();"],
      ["sol", "uint8 internal constant YES_CAP = 50;"],
      // Rule (c) by name: an odds word; by use: a comparison, a range bound,
      // a clamp, each with a name that says nothing.
      ["sol", "uint16 internal constant MAX_ODDS_BPS = 9_500;"],
      ["rs", "pub const UPPER_THRESHOLD: u8 = 95;"],
      ["rs", "pub const Q: u8 = 95;\nfn f(o: &NewOrder) -> bool { o.price > Q }"],
      ["sol", "uint8 internal constant T = 50;\nfunction f(uint8 p) pure { if (T <= p) revert PriceOutOfRange(); }"],
      ["rs", "const TOP: u8 = 95;\nif !(PRICE_MIN..=TOP).contains(&price) { return Err(PriceOutOfRange); }"],
      ["ts", "const LIM = 95;\nconst p = Math.min(o.price, LIM);"],
      ["rs", "const TOP: u8 = 50;\nlet p = o.price.min(TOP);"],
    ] as const
  ).map(([lang, src]) => ({ srcs: [{ lang, src }], hit: true })),
  {
    what: "a constant defined in one source and compared with a price in another",
    srcs: [
      { lang: "ts", src: "export const STOP = 95;" },
      { lang: "ts", src: 'import { STOP } from "./types";\nif (o.price > STOP) throw new BookError("PriceOutOfRange");' },
    ],
    hit: true,
  },
  ...(
    [
      ["rs", 'assert!(exits_refused_resting > 50 && exits_beside_other_orders > 30, "{x} > 50");'],
      ["rs", "// if o.price > 50 { return Err(PriceOutOfRange); }"],
      ["ts", 'throw new Error("o.price > 50 is no longer refused");'],
      ["ts", "const msg = `price > ${95}`;"],
      ["rs", "pub const PRICE_MAX: u8 = 99;\npub const SIDE_CAP_MAX: u16 = 64;"],
      ["ts", "if (fills.length === m.fillCap) { if (o.price > 500) return; }"],
      // The OP escrow's own bound, as it stands at SigmaThesisEscrow.sol:140
      // and :1185: a 5,000 bps cap on how close a threshold may sit to the
      // oracle's price, which is not a YES or NO price.
      ["sol", "uint16 public constant MAX_DISTANCE_BPS = 5_000;\nfunction _checkLimits(Limits memory l) internal pure {\n    if (l.minDistanceBps > MAX_DISTANCE_BPS) revert InvalidLimits();\n}"],
      ["ts", "const WINDOW_MS = 5_000;\nif (elapsed > WINDOW_MS) return;"],
      ["rs", "pub const MAX_BIDS: u16 = 50;\nif book.count_of(Side::Bid) > MAX_BIDS { return Err(BookFull); }"],
    ] as const
  ).map(([lang, src]) => ({ srcs: [{ lang, src }], hit: false })),
];

function sectionE(): void {
  head("E", "static: no retired refusal names; neither old price cap");
  guard("retired names", () => {
    const re = new RegExp(RETIRED.join("|"), "g");
    const found = (text: string) => [...text.matchAll(re)].map((m) => lineOf(text, m.index ?? 0));
    // The search proves itself first: a name in code or a string is found; one in a comment is not.
    const control = found(stripComments("const a = AuthorNoSide;\n// SeedLocked\nconst b = 'SeedLocked';\n", "x.ts"));
    check(json(control) === json([1, 3]), `the search finds a planted name in code and in a string, and not in a comment (lines ${control})`);
    const roots = ["programs/prediction-escrow", "contracts/evm", "test", "src"];
    let files = 0;
    const hits: string[] = [];
    for (const r of roots) {
      for (const p of walk(r)) {
        files += 1;
        for (const line of found(readForScan(p))) hits.push(`${relPath(p)}:${line}`);
      }
    }
    check(hits.length === 0 && files > 1_000, `no file under ${roots.join(", ")} names AuthorNoSide or SeedLocked outside a comment (${fmt(files)} files)`, hits.join("\n"));
  });
  guard("price caps", () => {
    const ext = { rs: "x.rs", sol: "x.sol", ts: "x.ts" } as const;
    const wrong = PLANTED.filter((c) => (priceCapScan(c.srcs.map((s, j) => ({ rel: `plant${j}`, text: stripComments(s.src, ext[s.lang]), lang: s.lang }))).length > 0) !== c.hit);
    check(
      wrong.length === 0,
      `the search finds each of ${PLANTED.filter((c) => c.hit).length} planted limits (Rust, TypeScript, Solidity; constants by name and by use, across files) and none of ${PLANTED.filter((c) => !c.hit).length} lookalikes (a count over 50, a comment, strings, the real bounds, a 500, the OP escrow's MAX_DISTANCE_BPS, a 5,000 ms window, a count of 50 bids)`,
      wrong.map((c) => `${c.hit ? "missed" : "flagged"}: ${c.what ?? c.srcs.map((s) => s.src).join(" | ")}`).join("\n"),
    );
    const sources = engineSources();
    const hits: string[] = [];
    const texts: CapSource[] = [];
    for (const s of sources) {
      const text = code(s.rel);
      if (!text) hits.push(`${s.rel}: missing`);
      texts.push({ rel: s.rel, text, lang: s.lang });
    }
    hits.push(...priceCapScan(texts));
    const ports = sources.filter((s) => s.lang === "ts").length;
    const op = sources.filter((s) => s.lang === "sol").length;
    check(
      hits.length === 0 && ports >= 8,
      `none in the thesis engine sources: book.rs, thesis.rs, the port's ${ports} files${op ? ` and ${op} OP contracts` : " (no SigmaThesis*.sol on this branch)"}`,
      hits.join("\n"),
    );
    const rs = code("programs/prediction-escrow/src/book.rs");
    const ts = code("src/lib/thesis/book/types.ts");
    check(
      /pub const PRICE_MIN: u8 = 1;/.test(rs) && /pub const PRICE_MAX: u8 = 99;/.test(rs) && /export const PRICE_MIN = 1;/.test(ts) && /export const PRICE_MAX = 99;/.test(ts) && B.PRICE_MIN === 1 && B.PRICE_MAX === 99,
      `the price bounds are 1¢ and 99¢ in book.rs and in the port`,
    );
  });
  guard("the file's orders", () => {
    const d = doc;
    if (d === null) throw new Error("the shared file could not be read (see §A)");
    let yes = 0;
    let no = 0;
    let noFill = 0;
    let yesFill = 0;
    for (const sc of d.scenarios) {
      for (const st of sc.steps) {
        if (st.op !== "place" || st.result !== "ok") continue;
        if (st.kind === "BUY_YES" && Number(st.price) > 95) yes += 1;
        if (st.kind === "BUY_NO" && Number(st.price) > 95) no += 1;
        for (const f of st.fills) {
          const x = Number(f.x);
          if ((st.kind === "BUY_NO" || f.maker_kind === "BUY_NO") && 100 - x > 95) noFill += 1;
          if ((st.kind === "BUY_YES" || f.maker_kind === "BUY_YES") && x > 50) yesFill += 1;
        }
      }
    }
    check(
      yes > 0 && no > 0 && noFill > 0 && yesFill > 0,
      `book.rs's own file accepts YES and NO buys above 95¢ (${yes}, ${no}) and fills NO buyers above 95¢ (${noFill}) and YES buyers above 50¢ (${fmt(yesFill)})`,
    );
  });
}

/* ══ §F ══════════════════════════════════════════════════════════════════ */

type DeployKind = "init" | "deploy" | "update";

/** A script as §F reads it: `text` without comments (strings kept), and
 *  `code`, the same with string and regex contents blanked (same length).
 *  `strings` holds the string literals' contents. */
export interface ScriptText {
  lang: "ts" | "sol" | "rs" | "sh" | "other";
  text: string;
  code: string;
  strings: string[];
}

export function readScript(raw: string, file: string): ScriptText {
  const lang = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(file) ? "ts" : /\.sol$/.test(file) ? "sol" : /\.rs$/.test(file) ? "rs" : /\.(?:sh|bash|zsh)$/.test(file) ? "sh" : "other";
  if (lang === "sh") {
    // A comment line, or a # after whitespace, to the end of the line.
    const text = raw
      .split("\n")
      .map((l) => (/^\s*#/.test(l) ? "" : l.replace(/\s#.*$/, "")))
      .join("\n");
    return { lang, text, code: text, strings: [] };
  }
  if (lang === "other") return { lang, text: raw, code: raw, strings: [] };
  const text = stripComments(raw, file);
  const strings: string[] = [];
  return { lang, text, code: blankStrings(text, lang, { regex: true, strings }), strings };
}

interface Discs {
  init: number[];
  update: number[];
}

/** The shape of a deployment, read from code with its strings and regex
 *  literals blanked: viem's deployContract or encodeDeployData, an ethers
 *  ContractFactory or its deploy(), a Solidity `new SigmaThesisMarkets(`;
 *  forge create as a shell command, a command string or forge's argv; or the
 *  repo's deploy-script convention, a file named deploy-*. A gate or a test
 *  runner that names the contract in a string or a regex is none of these. */
const DEPLOY_CALL = /(?<![\w$])(?:deployContract|encodeDeployData)\s*\(|(?<![\w$])(?:get)?ContractFactory(?![\w$])|\.\s*deploy\s*\(|(?<![\w$])new\s+SigmaThesisMarkets\s*\(/;

function deployShape(s: ScriptText, file: string): boolean {
  if (DEPLOY_CALL.test(s.code)) return true;
  if (s.lang === "sh" && /\bforge\s+create\b/.test(s.code)) return true;
  if (s.strings.some((x) => /\bforge\s+create\b/.test(x) && /\bSigmaThesisMarkets\b/.test(x))) return true;
  if (/["'`]forge["'`]\s*,\s*\[\s*["'`]create["'`]/.test(s.text)) return true;
  return /^deploy(?:[-_.]|$)/i.test(basename(file));
}

/** What a script does to thesis markets' limits, if anything: initialises the
 *  Solana thesis config (by instruction name, read with strings kept because
 *  scripts name instructions in strings, or by its pasted discriminator),
 *  deploys the OP escrow SigmaThesisMarkets (the name anywhere, a deployment's
 *  shape in code), or updates the Solana config. */
export function deployKind(s: ScriptText, file: string, discs: Discs): DeployKind | null {
  const disc = (d: number[]) => d.length > 0 && new RegExp(`\\[\\s*${d.join(String.raw`\s*,\s*`)}\\s*\\]`).test(s.text);
  if (/\b(?:init_thesis_config|initThesisConfig)\b|init-thesis-config/.test(s.text) || disc(discs.init)) return "init";
  if (/\bSigmaThesisMarkets\b/.test(s.text) && deployShape(s, file)) return "deploy";
  if (/\b(?:update_thesis_config|updateThesisConfig)\b|update-thesis-config/.test(s.text) || disc(discs.update)) return "update";
  return null;
}

/** The index of the `)` closing the `(` at `open`, by the blanked code's
 *  brackets, or -1. */
function closingParen(code: string, open: number): number {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === "(") depth += 1;
    else if (code[i] === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** A parameter list with type annotations (`args: Record<...>`) at its top
 *  level: a signature, never a call's arguments. */
function typedParams(args: string): boolean {
  let depth = 0;
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if (c === "(" || c === "[" || c === "{") depth += 1;
    else if (c === ")" || c === "]" || c === "}") depth -= 1;
    else if (c === ":" && depth === 0 && args[i + 1] !== ":" && args[i - 1] !== ":" && /[A-Za-z_$][\w$]*\??\s*$/.test(args.slice(0, i))) return true;
  }
  return false;
}

/** The values written for a `sells` key anywhere in a call's arguments, read
 *  with strings blanked, so a string never supplies one. A quoted key
 *  ("sells": ...) counts as the key. */
export function sellsValues(args: string, lang: "ts" | "sol" | "rs"): string[] {
  const keyed = args.replace(/(["'])sells\1(\s*:)/g, (_m, _q: string, colon: string) => ` sells ${colon}`);
  const code = blankStrings(keyed, lang, { regex: true });
  const out: string[] = [];
  for (const m of code.matchAll(/(?<![\w$.])sells\s*:(?!:)/g)) {
    const from = (m.index ?? 0) + m[0].length;
    let depth = 0;
    let j = from;
    for (; j < code.length; j++) {
      const c = code[j];
      if (c === "(" || c === "[" || c === "{") depth += 1;
      else if (c === ")" || c === "]" || c === "}") {
        if (depth === 0) break;
        depth -= 1;
      } else if (c === "," && depth === 0) break;
    }
    out.push(code.slice(from, j).trim().replace(/\s+/g, " "));
  }
  return out;
}

/** A shell command's sells flags: --sells VALUE, --sells=VALUE, a bare
 *  --sells (on) and --no-sells (off). */
function cliSells(line: string): string[] {
  const out: string[] = [...line.matchAll(/(?:^|\s)--no-sells(?=\s|$)/g)].map(() => "false");
  for (const m of line.matchAll(/(?:^|\s)--sells(?:=(\S*)|\s+(?!-)(\S+)|(?=\s|$))/g)) out.push((m[1] ?? m[2] ?? "true").replace(/^(["'])(.*)\1$/, "$2"));
  return out;
}

const literalTrue = (v: string) => /^(?:true|Some\(\s*true\s*\))$/.test(v);

const CALLS: Record<DeployKind, RegExp> = {
  init: /(?<![\w$])(?:initThesisConfig|init_thesis_config)\s*\(/g,
  update: /(?<![\w$])(?:updateThesisConfig|update_thesis_config)\s*\(/g,
  deploy: /(?<![\w$])(?:deployContract|encodeDeployData)\s*\(|\.\s*deploy\s*\(|(?<![\w$])new\s+SigmaThesisMarkets\s*\(/g,
};
const COMMANDS: Record<DeployKind, RegExp> = {
  init: /\binit-thesis-config\b/,
  update: /\bupdate-thesis-config\b/,
  deploy: /\bforge\s+create\b/,
};

/** Each init, update or deploy call in the script (a signature or a function
 *  declaration is not one), with the sells values its own arguments write; in
 *  a shell script, each command line (continuations joined) that runs one. */
function callSites(s: ScriptText, kind: DeployKind): { where: string; values: string[] }[] {
  const out: { where: string; values: string[] }[] = [];
  if (s.lang === "sh") {
    s.text
      .replace(/\\\n/g, " ")
      .split("\n")
      .forEach((line, j) => {
        if (COMMANDS[kind].test(line)) out.push({ where: `the command on line ${j + 1}`, values: kind === "deploy" ? [] : cliSells(line) });
      });
    return out;
  }
  if (s.lang === "other") return out;
  for (const m of s.code.matchAll(CALLS[kind])) {
    const start = m.index ?? 0;
    const open = start + m[0].length - 1;
    const close = closingParen(s.code, open);
    if (close < 0) continue;
    const declared = /(?:\bfunction\s*\*?|\bfn|\bdef)\s*$/.test(s.code.slice(Math.max(0, start - 16), start)) || /^\s*(?:=>|\{|:)/.test(s.code.slice(close + 1, close + 40)) || typedParams(s.code.slice(open + 1, close));
    if (!declared) out.push({ where: `the call on line ${lineOf(s.code, start)}`, values: sellsValues(s.text.slice(open + 1, close), s.lang) });
  }
  return out;
}

/**
 * "" when the script writes the sells flag as §F requires, else why not. The
 * flag is read only inside the init, deploy or update call's own arguments,
 * with strings blanked, so a log line, a help text or an unused defaults
 * object never supplies it. Every init call must set sells to a literal true;
 * a deploy must set it literally true in its deploy call (other contracts'
 * deploy calls may say nothing); an update may leave sells out or set a
 * literal true. Any other value (an env read, a variable, a string, false)
 * fails, and so does a script whose call §F cannot read.
 */
export function sellsProblem(s: ScriptText, kind: DeployKind): string {
  const sites = callSites(s, kind);
  const call = kind === "init" ? "initThesisConfig" : kind === "update" ? "updateThesisConfig" : "deploy";
  if (sites.length === 0) return `no ${call} call whose own arguments §F can read: write the call with sells${kind === "update" ? " left out or" : ""} set to true in its argument object`;
  const bad: string[] = [];
  let written = 0;
  for (const site of sites) {
    if (kind === "init" && site.values.length === 0) bad.push(`${site.where} does not write sells`);
    for (const v of site.values) {
      written += 1;
      if (!literalTrue(v)) bad.push(`${site.where} sets sells to ${v || "(nothing)"}, not a literal true`);
    }
  }
  if (kind === "deploy" && written === 0) bad.push("no deploy call writes sells: true in its arguments");
  return bad.join("; ");
}

export function sellsOk(s: ScriptText, kind: DeployKind): boolean {
  return sellsProblem(s, kind) === "";
}

/** Planted scripts for §F's self-test: the kind each must be read as, and
 *  whether its sells flag passes. */
function fPlants(discs: Discs): { what: string; file: string; raw: string; kind: DeployKind | null; ok: boolean }[] {
  const ts = "scripts/plant.ts";
  return [
    { what: "an init writing sells: true", file: ts, raw: "await program.methods.initThesisConfig({ sellsOff: 1, sells: true }).rpc();", kind: "init", ok: true },
    { what: "an init built from its discriminator", file: ts, raw: `const ix = { data: Uint8Array.from([${discs.init.join(", ")}]), sells: false };`, kind: "init", ok: false },
    { what: "an init that never names sells", file: ts, raw: "await program.methods.initThesisConfig({ minTrade, sideCap }).rpc();", kind: "init", ok: false },
    { what: "an OP deploy that never names sells", file: ts, raw: "const c = await deployContract('SigmaThesisMarkets', [limits]);", kind: "deploy", ok: false },
    { what: "an update leaving sells alone", file: ts, raw: "await program.methods.updateThesisConfig({ sigmaBps: 300 }).rpc();", kind: "update", ok: true },
    { what: "an update turning sells off", file: ts, raw: "await program.methods.updateThesisConfig({ sells: false }).rpc();", kind: "update", ok: false },
    { what: "the parimutuel config's init", file: ts, raw: "await program.methods.initializeConfig({ sells: false }).rpc();", kind: null, ok: true },
    // The review's: a flag that only a string or another expression says is on.
    { what: "(a) an init reading sells from the environment beside a log line saying sells: true", file: ts, raw: 'console.log("expected config: sells: true, side_cap 64");\nawait program.methods.initThesisConfig({ minTrade, sideCap, sells: process.env.SELLS === "1" }).rpc();', kind: "init", ok: false },
    { what: "(b) an update through a constant that is false", file: ts, raw: "const SELLS = false;\nawait program.methods.updateThesisConfig({ sells: SELLS }).rpc();", kind: "update", ok: false },
    { what: "an init passing a flag beside an unused defaults object with sells: true", file: ts, raw: 'const DEFAULTS = { sells: true, sideCap: 64 };\nconst sellsFlag = process.argv.includes("--sells");\nawait program.methods.initThesisConfig({ minTrade, sideCap, sells: sellsFlag }).rpc();', kind: "init", ok: false },
    { what: "an update with a quoted key set false", file: ts, raw: 'await program.methods.updateThesisConfig({ "sells": false }).rpc();', kind: "update", ok: false },
    { what: "an init whose usage line names the default", file: ts, raw: 'const USAGE = "usage: init-thesis-config [--no-sells]   (default sells: true)";\nawait program.methods.initThesisConfig({ minTrade, sideCap, sells: !argv.includes("--no-sells") }).rpc();', kind: "init", ok: false },
    { what: "an init in the house style: positional arguments, the instruction named in a string", file: "scripts/plant.mjs", raw: 'const SELLS = process.env.THESIS_SELLS === "1";\nexport const THESIS = { ix: "init_thesis_config", args: () => [bool(SELLS)] };\nconsole.log("limits: sells: true");', kind: "init", ok: false },
    { what: "a shell update turning sells off with a flag", file: "scripts/plant.sh", raw: "#!/usr/bin/env bash\nnpx tsx scripts/thesis-admin.ts update-thesis-config --sells false\n", kind: "update", ok: false },
    { what: "an init with a quoted key set true", file: ts, raw: 'await program.methods.initThesisConfig({ minTrade, "sells": true }).rpc();', kind: "init", ok: true },
    { what: "an init whose error text mentions sells: false, the call writing true", file: ts, raw: 'if (sideCap <= 0) throw new Error("note sells: false is never allowed");\nawait program.methods.initThesisConfig({ minTrade, sideCap, sells: true }).rpc();', kind: "init", ok: true },
    { what: "an init typed through its method's signature", file: ts, raw: "type Program = { methods: { initThesisConfig(args: Record<string, unknown>): Rpc } };\nawait program.methods.initThesisConfig({ minTrade, sideCap, sells: true }).rpc();", kind: "init", ok: true },
    { what: "a shell init turning sells on with a flag", file: "scripts/plant.sh", raw: "npx tsx scripts/thesis-admin.ts init-thesis-config \\\n  --min-trade 1000000 --sells true\n", kind: "init", ok: true },
    // OP deploys, by their shape.
    { what: "a viem deploy of SigmaThesisMarkets writing sells: true", file: "scripts/evm/plant.ts", raw: 'const a = await attestedArtifact("SigmaThesisMarkets");\nconst hash = await walletClient.deployContract({ abi: a.abi, bytecode: a.bytecode, args: [authority, overrideKey, treasury, usdc, uptime, { minTrade: 1_000_000n, sideCap: 64, fillCap: 8, sells: true, rateMax: 30, rateWindow: 60 }, feeds] });', kind: "deploy", ok: true },
    { what: "the same deploy reading sells from the environment", file: "scripts/evm/plant.ts", raw: 'const a = await attestedArtifact("SigmaThesisMarkets");\nconst hash = await walletClient.deployContract({ abi: a.abi, bytecode: a.bytecode, args: [authority, { minTrade: 1_000_000n, sells: process.env.SELLS !== "0" }, feeds] });', kind: "deploy", ok: false },
    { what: "an ethers ContractFactory deploy writing sells: true", file: "scripts/evm/plant.ts", raw: 'const f = await ethers.getContractFactory("SigmaThesisMarkets");\nconst c = await f.deploy(authority, overrideKey, treasury, usdc, uptime, { minTrade: 1000000, sideCap: 64, fillCap: 8, sells: true }, feeds);', kind: "deploy", ok: true },
    { what: "a Solidity script's new SigmaThesisMarkets writing sells: true", file: "script/Plant.s.sol", raw: "SigmaThesisMarkets m = new SigmaThesisMarkets(a, o, t, u, s, SigmaThesisEscrow.Limits({ minWindow: 1 hours, sideCap: 64, fillCap: 8, sells: true, rateMax: 30, rateWindow: 60 }), feeds);", kind: "deploy", ok: true },
    { what: "a forge create deploy, whose constructor arguments cannot show sells", file: "scripts/evm/plant.sh", raw: "forge create contracts/evm/SigmaThesisMarkets.sol:SigmaThesisMarkets --constructor-args $ARGS\n", kind: "deploy", ok: false },
    { what: "a forge create command string naming SigmaThesisMarkets", file: "scripts/evm/plant.ts", raw: 'execSync(`forge create contracts/evm/SigmaThesisMarkets.sol:SigmaThesisMarkets --constructor-args ${args}`);', kind: "deploy", ok: false },
    { what: "a deploy-*.ts that sends SigmaThesisMarkets through a CREATE2 proxy", file: "scripts/evm/deploy-thesis-markets.ts", raw: 'const a = await attestedArtifact("SigmaThesisMarkets");\nawait walletClient.sendTransaction({ to: proxy, data: concat([salt, a.bytecode]) });', kind: "deploy", ok: false },
    // Gate scripts and test runners are not deploys.
    { what: "a Foundry runner guarding its suite (scripts/evm/forge-test.mjs's shape)", file: "scripts/evm/forge-test.mjs", raw: 'const suite = files.some(({ src }) => /\\bnew\\s+SigmaThesisMarkets\\s*\\(/.test(src));\nif (!suite) console.error("SigmaThesisMarkets exists but no offline Foundry suite deploys it.");\nconst run = spawnSync(forge, ["test"], { cwd: ROOT, stdio: "inherit" });', kind: null, ok: true },
    { what: "a bytecode-size gate (scripts/evm/verify-market-sizes.mjs's shape)", file: "scripts/evm/verify-market-sizes.mjs", raw: 'const TABLE = ["SigmaPool", "SigmaThesisMarkets", "SigmaThesisBook"];\nconst DEPLOYER_MARGIN = 512;\nfor (const name of TABLE) {\n  const deployedBytecode = artifact(name).deployedBytecode;\n  check(deployedBytecode.length / 2 + DEPLOYER_MARGIN <= 24_576, `${name} deploys under the limit`);\n}', kind: null, ok: true },
  ];
}

function sectionF(idl: Idl): void {
  head("F", "scripts that deploy or configure thesis markets write sells on");
  guard("§F", () => {
    const disc = (n: string) => idl.instructions.find((ix) => ix.name === n)?.discriminator ?? [];
    const discs = { init: disc("init_thesis_config"), update: disc("update_thesis_config") };
    check(discs.init.length === 8 && discs.update.length === 8, `the IDL gives init_thesis_config's and update_thesis_config's discriminators`);
    // The scan proves itself on planted scripts first.
    const plants = fPlants(discs);
    const wrong = plants.filter((p) => {
      const s = readScript(p.raw, p.file);
      const kind = deployKind(s, p.file, discs);
      return kind !== p.kind || (kind !== null && sellsOk(s, kind) !== p.ok);
    });
    const counts = (k: DeployKind | null) => plants.filter((p) => p.kind === k).length;
    check(
      wrong.length === 0,
      `the scan sorts ${plants.length} planted scripts (${counts("init")} inits, ${counts("update")} updates, ${counts("deploy")} OP deploys, ${counts(null)} that are none: the parimutuel init, a Foundry runner, a size gate) and judges each one's sells flag from its call's own arguments`,
      wrong.map((p) => `${p.what}: read as ${deployKind(readScript(p.raw, p.file), p.file, discs)}, ${p.kind === null ? "" : sellsProblem(readScript(p.raw, p.file), p.kind) || "passes"}`).join("\n"),
    );
    // Deploy and init scripts live in scripts/ here; Foundry's script/ and
    // Anchor's migrations/ are read too, should one ever be added.
    const found: { rel: string; kind: DeployKind; s: ScriptText }[] = [];
    let files = 0;
    for (const root of ["scripts", "script", "migrations"]) {
      for (const p of walk(root)) {
        const rel = relPath(p);
        if (rel === "scripts/verify-thesis-book.ts") continue;
        const s = readScript(readFileSync(p, "utf8"), rel);
        files += 1;
        const kind = deployKind(s, rel, discs);
        if (kind !== null) found.push({ rel, kind, s });
      }
    }
    for (const f of found) {
      const problem = sellsProblem(f.s, f.kind);
      check(
        problem === "",
        f.kind === "update" ? `${f.rel} (an update of the thesis config) leaves sells alone or writes it true` : `${f.rel} (${f.kind === "init" ? "the thesis config's init" : "a SigmaThesisMarkets deploy"}) writes sells: true in its call`,
        problem,
      );
    }
    if (found.length === 0) {
      pending += 1;
      console.log(`  ◌ PENDING: no script under scripts/, script/ or migrations/ (${fmt(files)} files) initialises or updates the thesis config or deploys SigmaThesisMarkets yet; when one lands, this section requires its call to write sells on. Not a failure.`);
    }
  });
}

/* ══ §G ══════════════════════════════════════════════════════════════════ */

/** The text of the brace-delimited block that starts at or after `from`. */
function block(text: string, from: number): string {
  const blanked = blankStrings(text, "rs");
  const open = blanked.indexOf("{", from);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < blanked.length; i++) {
    if (blanked[i] === "{") depth += 1;
    else if (blanked[i] === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(open, i + 1);
    }
  }
  return "";
}

/** What §G reads: book_vectors.rs, lib.rs and the workflow as they are, and
 *  any .cargo config that could set the test's environment. */
interface ByteCompareFiles {
  bookVectors: string;
  lib: string;
  workflow: string;
  cargo: { rel: string; text: string }[];
}

/** The byte-compare test's body, as it must stand: generate first, write only
 *  under THESIS_BOOK_VECTORS=write, read PATH, assert the two are equal. The
 *  assert's message (MESSAGE) is free; everything else is pinned. */
const BYTE_COMPARE_BODY = `{
  let generated = generate();
  if std::env::var("THESIS_BOOK_VECTORS").as_deref() == Ok("write") {
    let path = std::path::Path::new(PATH);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, &generated).unwrap();
  }
  let on_disk = std::fs::read_to_string(PATH).unwrap_or_default();
  assert!(on_disk == generated, MESSAGE);
}`;

/** Rust or YAML with its whitespace kept only between two words. */
function squeeze(s: string): string {
  return s
    .replace(/\s+/g, " ")
    .replace(/ ?([^\w ]) ?/g, "$1")
    .trim();
}

/** The body with its assert!'s message, everything after its first argument,
 *  replaced by MESSAGE. */
function elideAssertMessage(body: string): string {
  const c = blankStrings(body, "rs");
  const at = c.search(/assert!\s*\(/);
  if (at < 0) return body;
  const open = c.indexOf("(", at);
  const close = closingParen(c, open);
  let depth = 0;
  for (let i = open + 1; i < close; i++) {
    const ch = c[i];
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
    else if (ch === "," && depth === 0) return `${body.slice(0, i + 1)} MESSAGE${body.slice(close)}`;
  }
  return body;
}

/** The attributes (and anything else) between the item before `at` and `at`,
 *  in comment-stripped Rust: the text after the last `}` or `;` before it. */
function itemPrefix(rs: string, at: number): string {
  const c = blankStrings(rs, "rs");
  return squeeze(rs.slice(Math.max(c.lastIndexOf("}", at), c.lastIndexOf(";", at)) + 1, at));
}

/** §G's checks over its inputs (comment-stripped Rust, the raw workflow). */
function byteCompareChecks(f: ByteCompareFiles): { label: string; ok: boolean; detail?: string }[] {
  const out: { label: string; ok: boolean; detail?: string }[] = [];
  const rs = f.bookVectors;
  const rsCode = blankStrings(rs, "rs");
  const path = /const PATH: &str = concat!\(env!\("CARGO_MANIFEST_DIR"\), "([^"]+)"\);/.exec(rs);
  const crate = join(ROOT, "programs/prediction-escrow");
  const target = path ? resolve(crate + path[1]) : "";
  out.push({
    label: `book_vectors.rs's PATH is the crate's ../../${FILE_REL}: the committed file §A replays`,
    ok: path !== null && existsSync(join(crate, "Cargo.toml")) && target === resolve(join(ROOT, FILE_REL)) && target === resolve(DEFAULT_FILE),
    detail: path ? `${path[1]} resolves to ${relPath(target)}` : "no PATH constant",
  });
  const fns = [...rsCode.matchAll(/\bfn\s+the_vectors_file_is_book_rs_output\s*\(\s*\)/g)];
  const at = fns.length === 1 ? (fns[0].index ?? -1) : -1;
  const attrs = at >= 0 ? itemPrefix(rs, at) : "";
  out.push({
    label: "fn the_vectors_file_is_book_rs_output is defined once, with exactly #[test] before it (no ignore, cfg or cfg_attr, however written)",
    ok: at >= 0 && attrs === "#[test]",
    detail: `${fns.length} definitions; before it: ${attrs || "(nothing)"}`,
  });
  const body = at >= 0 ? block(rs, at) : "";
  const shape = squeeze(elideAssertMessage(body));
  out.push({
    label: "its body is exactly the generate-and-compare: generate() first, the write only under THESIS_BOOK_VECTORS=write, then read PATH and assert the two equal (no return, no step before it, no second binding; the message is free)",
    ok: body !== "" && shape === squeeze(BYTE_COMPARE_BODY),
    detail: shape,
  });
  const lib = f.lib;
  const mods = [...blankStrings(lib, "rs").matchAll(/\bmod\s+book_vectors\s*;/g)];
  const modPrefix = mods.length === 1 ? itemPrefix(lib, mods[0].index ?? 0) : "";
  out.push({
    label: "book_vectors.rs has no inner attribute, and lib.rs declares mod book_vectors once, under #[cfg(test)] alone",
    ok: !/#!\s*\[/.test(rsCode) && mods.length === 1 && modPrefix === "#[cfg(test)]",
    detail: `inner attribute: ${/#!\s*\[/.test(rsCode)}; ${mods.length} declarations; before it: ${modPrefix || "(nothing)"}`,
  });
  const wf = f.workflow;
  const job = /\n {2}program-tests:\n([\s\S]*?)(?=\n {2}[A-Za-z][\w-]*:\n|$)/.exec(wf)?.[1] ?? "";
  // YAML comments aside: a # at a line's start or after whitespace.
  const lines = job.split("\n").map((l) => l.replace(/(^|\s)#.*$/, "$1"));
  const runs = lines.filter((l) => /^\s*(?:-\s+)?run\s*:.*\bcargo\s+test\b/.test(l)).map((l) => l.replace(/^\s*(?:-\s+)?run\s*:\s*/, "").trim());
  out.push({
    label: "the program-tests job's cargo test takes -p arguments only (no filter, --, ||, ; or &&), prediction-escrow among them",
    ok: runs.length > 0 && runs.every((r) => /^cargo\s+test(?:\s+-p\s+[A-Za-z0-9_-]+)+$/.test(r)) && runs.some((r) => /\s-p\s+prediction-escrow(?:\s|$)/.test(r)),
    detail: runs.join("\n") || "no cargo test step in program-tests",
  });
  const soft = lines.filter((l) => /^\s*(?:-\s+)?["']?(?:if|continue-on-error|needs|shell|defaults)["']?\s*:/.test(l));
  const wfDefaults = /^["']?defaults["']?\s*:/m.test(wf);
  out.push({
    label: "nothing can skip or soften program-tests: no if:, continue-on-error, needs, shell or defaults in the job, and no workflow-wide defaults",
    ok: job !== "" && soft.length === 0 && !wfDefaults,
    detail: [...soft.map((l) => l.trim()), wfDefaults ? "workflow defaults:" : ""].filter(Boolean).join("\n"),
  });
  const named = [f.workflow, ...f.cargo.map((c) => c.text)].filter((t) => /THESIS_BOOK_VECTORS/.test(t)).length;
  out.push({
    label: "THESIS_BOOK_VECTORS appears nowhere in the workflow or a .cargo config, so CI never rewrites the file it compares",
    ok: named === 0,
    detail: [/THESIS_BOOK_VECTORS/.test(f.workflow) ? "the workflow" : "", ...f.cargo.filter((c) => /THESIS_BOOK_VECTORS/.test(c.text)).map((c) => c.rel)].filter(Boolean).join(", "),
  });
  return out;
}

/** Edits that switch the byte-compare off or make it pass on a stale file
 *  (each must fail §G), and harmless ones (each must pass). An edit whose
 *  anchor is gone returns null: the planted set is then out of date. */
function gPlants(): { what: string; bypass: boolean; edit: (f: ByteCompareFiles) => ByteCompareFiles | null }[] {
  const FN = /(\n)(#\[test\]\nfn the_vectors_file_is_book_rs_output\(\) \{\n)/;
  const FIRST = /(fn the_vectors_file_is_book_rs_output\(\) \{\n)(\s*let generated = generate\(\);\n)/;
  const ON_DISK = /(\n\s*let on_disk = std::fs::read_to_string\(PATH\)\.unwrap_or_default\(\);\n)/;
  const RUN = /\n( +)(run: cargo test [^\n]*-p prediction-escrow[^\n]*)/;
  const JOB = /(\n {2}program-tests:\n)/;
  const JOB_ENV = /(\n {2}program-tests:\n(?: {4}[^\n]*\n)*? {4}env:\n)/;
  const MOD = /(\n)(#\[cfg\(test\)\]\nmod book_vectors;)/;
  // Each anchor must occur exactly once, so an edit lands where it is meant to.
  const sub = (key: "bookVectors" | "lib" | "workflow", re: RegExp, to: string) => (f: ByteCompareFiles) =>
    [...f[key].matchAll(new RegExp(re.source, `${re.flags}g`))].length === 1 ? { ...f, [key]: f[key].replace(re, to) } : null;
  const bv = (re: RegExp, to: string) => sub("bookVectors", re, to);
  const wf = (re: RegExp, to: string) => sub("workflow", re, to);
  return [
    // The review's five.
    { what: "#[cfg_attr(all(), ignore)] on the test", bypass: true, edit: bv(FN, "$1#[cfg_attr(all(), ignore)]\n$2") },
    { what: "#[cfg(any())] on the test", bypass: true, edit: bv(FN, "$1#[cfg(any())]\n$2") },
    { what: "an early return before the generate", bypass: true, edit: bv(FIRST, "$1    if true { return; }\n$2") },
    { what: "THESIS_BOOK_VECTORS: write in program-tests' env", bypass: true, edit: wf(JOB_ENV, "$1      THESIS_BOOK_VECTORS: write\n") },
    { what: "if: ${{ false }} on the cargo test step", bypass: true, edit: wf(RUN, "\n$1if: ${{ false }}\n$1$2") },
    // The checks they slipped past, and more ways to the same end.
    { what: "#[ignore] on the test", bypass: true, edit: bv(FN, "$1#[ignore]\n$2") },
    { what: "# [ignore] on the test", bypass: true, edit: bv(FN, "$1# [ignore]\n$2") },
    { what: "#[ ignore ] on the test", bypass: true, edit: bv(FN, "$1#[ ignore ]\n$2") },
    { what: '#[cfg_attr(not(feature = "vectors"), ignore)] on the test', bypass: true, edit: bv(FN, '$1#[cfg_attr(not(feature = "vectors"), ignore)]\n$2') },
    { what: "#![cfg(any())] atop book_vectors.rs", bypass: true, edit: (f) => ({ ...f, bookVectors: `#![cfg(any())]\n${f.bookVectors}` }) },
    { what: "#[cfg(any())] on lib.rs's mod book_vectors", bypass: true, edit: sub("lib", MOD, "$1#[cfg(any())]\n$2") },
    { what: "on_disk bound a second time, to the generated text", bypass: true, edit: bv(ON_DISK, "$1    let on_disk = generated.clone();\n") },
    { what: "the test's assert turned into a discarded comparison", bypass: true, edit: bv(/assert!\((\s*on_disk == generated,)/, "let _ = ($1") },
    { what: "PATH pointed at another file", bypass: true, edit: bv(/"\/\.\.\/\.\.\/test\/vectors\/thesis-book\.json"/, '"/../../test/vectors/thesis-book.old.json"') },
    { what: "if: false on the cargo test step", bypass: true, edit: wf(RUN, "\n$1if: false\n$1$2") },
    { what: "if: 'false' on the cargo test step", bypass: true, edit: wf(RUN, "\n$1if: 'false'\n$1$2") },
    { what: "if: ${{ false }} on the program-tests job", bypass: true, edit: wf(JOB, "$1    if: ${{ false }}\n") },
    { what: "continue-on-error: true on the cargo test step", bypass: true, edit: wf(RUN, "\n$1continue-on-error: true\n$1$2") },
    { what: "continue-on-error: ${{ true }} on the cargo test step", bypass: true, edit: wf(RUN, "\n$1continue-on-error: ${{ true }}\n$1$2") },
    { what: "needs: on the program-tests job", bypass: true, edit: wf(JOB, "$1    needs: [never]\n") },
    { what: "defaults: run: shell: on the program-tests job", bypass: true, edit: wf(JOB, "$1    defaults:\n      run:\n        shell: 'true {0}'\n") },
    { what: "-- --skip book_vectors on the cargo test line", bypass: true, edit: wf(RUN, "\n$1$2 -- --skip book_vectors") },
    { what: "-- --ignored on the cargo test line", bypass: true, edit: wf(RUN, "\n$1$2 -- --ignored") },
    { what: "|| true after cargo test", bypass: true, edit: wf(RUN, "\n$1$2 || true") },
    { what: "prediction-escrow dropped from the cargo test line", bypass: true, edit: wf(/ -p prediction-escrow(?= )/, "") },
    { what: "THESIS_BOOK_VECTORS: write in the workflow's env", bypass: true, edit: wf(/(\njobs:\n)/, "\nenv:\n  THESIS_BOOK_VECTORS: write\n$1") },
    { what: "THESIS_BOOK_VECTORS: write in the cargo test step's env", bypass: true, edit: wf(RUN, "\n$1$2\n$1env:\n$1  THESIS_BOOK_VECTORS: write") },
    { what: "THESIS_BOOK_VECTORS=write written to $GITHUB_ENV by an earlier step", bypass: true, edit: wf(RUN, '\n$1run: echo "THESIS_BOOK_VECTORS=write" >> "$GITHUB_ENV"\n      - name: cargo test\n$1$2') },
    { what: "a .cargo/config.toml [env] setting THESIS_BOOK_VECTORS", bypass: true, edit: (f) => ({ ...f, cargo: [...f.cargo, { rel: ".cargo/config.toml", text: '[env]\nTHESIS_BOOK_VECTORS = "write"\n' }] }) },
    // Harmless: comments, and the assert's wording.
    { what: "#[ignore] inside a comment above the test", bypass: false, edit: bv(FN, "$1/* #[ignore] */\n$2") },
    { what: "if: false inside a YAML comment on the step", bypass: false, edit: wf(RUN, "\n$1# if: false\n$1$2") },
    { what: "a comment line inside the test's body", bypass: false, edit: bv(FIRST, "$1    // the file is book.rs's output\n$2") },
    { what: "the assert's message reworded", bypass: false, edit: (f) => (/does not match book\.rs/.test(f.bookVectors) ? { ...f, bookVectors: f.bookVectors.replace(/does not match book\.rs/, "differs from book.rs's output") } : null) },
  ];
}

function sectionG(): void {
  head("G", "the file's byte-compare lives in cargo test, run by program-tests, and nothing can switch it off");
  guard("§G", () => {
    const files: ByteCompareFiles = {
      bookVectors: raw("programs/prediction-escrow/src/book_vectors.rs"),
      lib: raw("programs/prediction-escrow/src/lib.rs"),
      workflow: raw(".github/workflows/launchpad-gates.yml"),
      cargo: [".cargo/config.toml", ".cargo/config", "programs/prediction-escrow/.cargo/config.toml", "programs/prediction-escrow/.cargo/config"].filter((r) => existsSync(join(ROOT, r))).map((r) => ({ rel: r, text: raw(r) })),
    };
    // The Rust is read comment-stripped; comments cannot satisfy or fail a check.
    const strip = (f: ByteCompareFiles): ByteCompareFiles => ({ ...f, bookVectors: stripComments(f.bookVectors, "x.rs"), lib: stripComments(f.lib, "x.rs") });
    for (const c of byteCompareChecks(strip(files))) check(c.ok, c.label, c.detail);
    const plants = gPlants();
    const wrong: string[] = [];
    for (const p of plants) {
      const edited = p.edit(files);
      if (edited === null) {
        wrong.push(`${p.what}: its anchor is gone from the files (update the plant)`);
        continue;
      }
      const failed = byteCompareChecks(strip(edited)).filter((c) => !c.ok).length;
      if (p.bypass !== failed > 0) wrong.push(`${p.what}: ${failed} checks fail`);
    }
    check(
      wrong.length === 0,
      `the checks above fail on each of ${plants.filter((p) => p.bypass).length} planted bypasses (the review's five among them) and pass ${plants.filter((p) => !p.bypass).length} harmless edits`,
      wrong.join("\n"),
    );
  });
}

/* ══ §H ══════════════════════════════════════════════════════════════════ */

interface IdlSeed {
  kind: "const" | "account" | "arg";
  value?: number[];
  path?: string;
  account?: string;
}
interface IdlAccount {
  name: string;
  writable?: boolean;
  signer?: boolean;
  pda?: { seeds: IdlSeed[] };
}
interface IdlField {
  name: string;
  type: unknown;
}
interface Idl {
  address: string;
  instructions: { name: string; discriminator: number[]; accounts: IdlAccount[]; args: IdlField[] }[];
  types: { name: string; type: { kind: string; fields?: IdlField[] } }[];
}

const SEEDS = {
  market: A.THESIS_MARKET_SEED,
  book: A.THESIS_BOOK_SEED,
  position: A.THESIS_POSITION_SEED,
  feed: A.THESIS_FEED_SEED,
} as const;

/** Encode a seed value as Anchor does for its declared IDL type, by the gate's
 *  own hand (a u64 is 8 bytes, least significant first), never the helper's. */
function encodeSeed(type: unknown, v: bigint | Uint8Array | PublicKey): Uint8Array {
  if (type === "u64" && typeof v === "bigint" && v >= 0n && v <= B.U64_MAX) {
    const out = new Uint8Array(8);
    for (let i = 0, x = v; i < 8; i++, x >>= 8n) out[i] = Number(x & 0xffn);
    return out;
  }
  if (type === "pubkey" && v instanceof PublicKey) return v.toBytes();
  if (json(type) === json({ array: ["u8", 32] }) && v instanceof Uint8Array && v.length === 32) return v;
  throw new Error(`cannot encode ${json(type)} from ${v instanceof PublicKey ? "a key" : typeof v}`);
}

/** Derive an account's PDA from the IDL's own seed recipe and sample values. */
function idlPda(idl: Idl, ix: string, account: string, ctx: { accounts: Record<string, PublicKey>; fields: Record<string, bigint | Uint8Array | PublicKey>; args: Record<string, Uint8Array> }): PublicKey {
  const ins = idl.instructions.find((i) => i.name === ix);
  const seeds = ins?.accounts.find((a) => a.name === account)?.pda?.seeds;
  if (ins === undefined || seeds === undefined) throw new Error(`the IDL declares no seeds for ${ix}.${account}`);
  const field = (typeName: string, name: string) => idl.types.find((t) => t.name === typeName)?.type.fields?.find((f) => f.name === name)?.type;
  const parts = seeds.map((s) => {
    if (s.kind === "const") return Uint8Array.from(s.value ?? []);
    const path = s.path ?? "";
    if (s.kind === "account") {
      if (!path.includes(".")) {
        const k = ctx.accounts[path];
        if (k === undefined) throw new Error(`no sample for account ${path}`);
        return k.toBytes();
      }
      const [, f] = path.split(".");
      const v = ctx.fields[path];
      if (v === undefined || s.account === undefined) throw new Error(`no sample for ${path}`);
      return encodeSeed(field(s.account, f), v);
    }
    const v = ctx.args[path];
    if (v === undefined) throw new Error(`no sample for arg ${path}`);
    const [head0, rest] = path.split(".");
    const type = rest === undefined ? ins.args.find((a) => a.name === head0)?.type : (() => {
      const def = ins.args.find((a) => a.name === head0)?.type as { defined?: { name: string } } | undefined;
      return def?.defined ? field(def.defined.name, rest) : undefined;
    })();
    return encodeSeed(type, v);
  });
  return PublicKey.findProgramAddressSync(parts, new PublicKey(idl.address))[0];
}

/** thesis.rs's book_parties, as a model: does this list of remaining
 *  accounts land every fill and every other key's eviction? `positions` maps
 *  each position address of the market to the owner it records. */
function bookPartiesLands(rem: AccountMeta[], positions: Map<string, string>, takerPosition: string, taker: string, placed: B.Placed): boolean {
  let landed = 0;
  const seen: string[] = [];
  for (const meta of rem) {
    const addr = meta.pubkey.toBase58();
    const repeat = seen.includes(addr);
    seen.push(addr);
    if (addr === takerPosition || !meta.isWritable || repeat) continue;
    const who = positions.get(addr);
    if (who === undefined) continue;
    landed += placed.fills.filter((f) => f.maker === who).length;
    if (placed.evicted !== null && placed.evicted.owner === who && who !== taker) landed += 1;
  }
  const others = placed.fills.length + (placed.evicted !== null && placed.evicted.owner !== taker ? 1 : 0);
  return landed === others;
}

/** A key name as a base58 address, the same every run. */
const addressOf = (name: string) => new PublicKey(createHash("sha256").update(`verify-thesis-book/${name}`).digest()).toBase58();

/** Each key's position address in one market, mapped to the key. */
function positionsOf(market: PublicKey, keys: readonly string[]): Map<string, string> {
  return new Map(keys.map((k) => [A.thesisPositionPda(market, new PublicKey(k))[0].toBase58(), k]));
}

/** One placement's list, judged: book_parties lands everything on it, no
 *  account could be dropped, and it names neither the taker's own position
 *  nor any position twice, every account writable and signing nothing. "" when
 *  all of that holds. */
function judgeList(rem: AccountMeta[], positions: Map<string, string>, taker: string, placed: B.Placed): string {
  const takerPosition = [...positions].find(([, k]) => k === taker)?.[0] ?? "";
  const addrs = rem.map((m) => m.pubkey.toBase58());
  if (!bookPartiesLands(rem, positions, takerPosition, taker, placed)) return "book_parties would refuse it (MakerAccountMismatch)";
  const spare = rem.findIndex((_, i) => bookPartiesLands(rem.filter((__, j) => j !== i), positions, takerPosition, taker, placed));
  if (spare >= 0) return `account ${spare} is not needed`;
  if (addrs.includes(takerPosition)) return "it names the taker's own position";
  if (new Set(addrs).size !== addrs.length) return "it names a position twice";
  if (rem.some((m) => !m.isWritable || m.isSigner)) return "an account is read-only or a signer";
  return "";
}

function sectionH(idl: Idl): void {
  head("H", "place_order's accounts: the program, the PDAs, the remaining accounts");
  const rs = code("programs/prediction-escrow/src/thesis.rs");
  const consts = new Map<string, string>();
  for (const m of rs.matchAll(/pub const (THESIS_[A-Z]+_SEED): &\[u8\] = b"([^"]*)";/g)) consts.set(m[1], m[2]);
  guard("program", () => {
    const declared = /declare_id!\("([1-9A-HJ-NP-Za-km-z]+)"\)/.exec(code("programs/prediction-escrow/src/lib.rs"))?.[1];
    check(
      A.THESIS_PROGRAM_ID.toBase58() === idl.address && declared === idl.address,
      `the helper's program is the IDL copy's address, which is lib.rs's declare_id! (${idl.address})`,
      `helper ${A.THESIS_PROGRAM_ID.toBase58()}, IDL ${idl.address}, lib.rs ${declared}`,
    );
  });
  guard("seeds", () => {
    const pairs: [string, string][] = [
      ["THESIS_MARKET_SEED", SEEDS.market],
      ["THESIS_BOOK_SEED", SEEDS.book],
      ["THESIS_POSITION_SEED", SEEDS.position],
      ["THESIS_FEED_SEED", SEEDS.feed],
    ];
    check(pairs.every(([k, v]) => consts.get(k) === v), `the helper's four seed prefixes are thesis.rs's constants`, pairs.map(([k, v]) => `${k}: thesis.rs ${consts.get(k)}, helper ${v}`).join("; "));
    const uses = [...rs.matchAll(/seeds\s*=\s*\[(THESIS_(?:MARKET|BOOK|POSITION|FEED)_SEED)\s*,([^\]]*)\]/g)].map((m) => [m[1], m[2].replace(/\s+/g, " ").trim()] as const);
    const allowed: Record<string, RegExp> = {
      THESIS_MARKET_SEED: /^&(?:market\.id|config\.market_count)\.to_le_bytes\(\)$/,
      THESIS_BOOK_SEED: /^market\.key\(\)\.as_ref\(\)$/,
      THESIS_POSITION_SEED: /^market\.key\(\)\.as_ref\(\), (?:owner\.key\(\)|creator\.key\(\)|position\.owner)\.as_ref\(\)$/,
      THESIS_FEED_SEED: /^(?:feed_id|args\.feed_id|market\.feed_id)\.as_ref\(\)$/,
    };
    const odd = uses.filter(([k, rest]) => !allowed[k].test(rest));
    const kinds = new Set(uses.map(([k]) => k));
    check(
      odd.length === 0 && kinds.size === 4 && uses.length >= 20,
      `every one of thesis.rs's ${uses.length} account seeds on those prefixes is the market id as a u64 little-endian, the market's key, the market and an owner's key, or a 32-byte feed id`,
      odd.map(([k, r]) => `${k}, ${r}`).join("\n"),
    );
    const signer = /let id = market\.id\.to_le_bytes\(\);\s*let seeds: &\[&\[u8\]\] = &\[THESIS_MARKET_SEED, &id, &\[market\.bump\]\];/.test(rs);
    check(signer, `the market signs with the same little-endian id seed`);
  });
  guard("IDL seeds", () => {
    // Every thesis prefix the IDL declares is one of thesis.rs's constants; the
    // derivations below then prove the helper's four give the IDL's addresses.
    const rsSeeds = new Set(consts.values());
    let declared = 0;
    let bad = "";
    for (const ix of idl.instructions) {
      for (const a of ix.accounts) {
        const first = a.pda?.seeds[0];
        if (first?.kind !== "const" || first.value === undefined) continue;
        const name = new TextDecoder().decode(Uint8Array.from(first.value));
        if (!name.startsWith("thesis_")) continue;
        declared += 1;
        if (!rsSeeds.has(name)) bad += `${ix.name}.${a.name}: ${name}\n`;
      }
    }
    check(!bad && declared >= 40 && rsSeeds.size >= 6, `the IDL declares ${declared} thesis PDA seed lists, each on one of thesis.rs's ${rsSeeds.size} seed constants`, bad);
    const g = new Mix(7n);
    const ids = [0n, 1n, 255n, 256n, (1n << 32n) + 5n, B.U64_MAX, g.next(), g.next()];
    let compared = 0;
    let off = "";
    for (const id of ids) {
      const market = A.thesisMarketPda(id)[0];
      const owner = new PublicKey(createHash("sha256").update(`owner/${id}`).digest());
      const feed = Uint8Array.from(createHash("sha256").update(`feed/${id}`).digest());
      const ctx = {
        accounts: { market, owner, creator: owner },
        fields: { "market.id": id, "config.market_count": id, "market.feed_id": feed, "position.owner": owner },
        args: { "args.feed_id": feed, feed_id: feed },
      };
      const want: [string, string, PublicKey][] = [
        ["place_order", "market", market],
        ["create_thesis_market", "market", market],
        ["place_order", "book", A.thesisBookPda(market)[0]],
        ["create_thesis_market", "book", A.thesisBookPda(market)[0]],
        ["place_order", "position", A.thesisPositionPda(market, owner)[0]],
        ["cancel_order", "position", A.thesisPositionPda(market, owner)[0]],
        ["create_thesis_market", "creator_position", A.thesisPositionPda(market, owner)[0]],
        ["claim_thesis", "position", A.thesisPositionPda(market, owner)[0]],
        ["place_order", "feed", A.thesisFeedPda(feed)[0]],
        ["create_thesis_market", "feed", A.thesisFeedPda(feed)[0]],
        ["set_thesis_feed", "feed", A.thesisFeedPda(feed)[0]],
      ];
      for (const [ix, acct, pk] of want) {
        compared += 1;
        const got = idlPda(idl, ix, acct, ctx);
        if (!got.equals(pk)) off += `${ix}.${acct} for id ${id}: IDL ${got.toBase58()}, helper ${pk.toBase58()}\n`;
      }
    }
    check(!off, `the helper's PDAs equal the IDL's own recipes in ${compared} derivations (market ids 0 to 2^64 − 1, place_order, create, cancel, claim and set_thesis_feed)`, off);
    let threw = "";
    try {
      A.thesisFeedPda(new Uint8Array(31));
      threw = "a 31-byte feed id was accepted";
    } catch (e) {
      if (!(e instanceof RangeError)) threw = String(e);
    }
    try {
      A.thesisMarketPda(-1n);
      threw = "a negative market id was accepted";
    } catch (e) {
      if (!(e instanceof RangeError)) threw = String(e);
    }
    check(!threw, `a feed id that is not 32 bytes, or a market id that is not a u64, is a RangeError`, threw);
  });
  guard("remaining accounts", () => {
    // thesis.rs's own case: K fills twice and is evicted, M fills once.
    const k = (n: string) => addressOf(n);
    const keys = ["author", "K", "M", "taker"].map(k);
    const s = B.Sim.create(
      { keys, author: keys[0], creator: keys[0], rates: B.CREATOR_IS_AUTHOR, minTrade: B.DEFAULTS.minTrade, sideCap: 3, fillCap: 8, sells: true, minSeed: B.DEFAULTS.minSeed, maxSeed: B.DEFAULTS.maxSeed, rateMax: 30, rateWindow: 60, closesAt: CLOSES_AT },
      105n * USD,
      50,
    ).sim;
    must(s, keys[1], "BUY_YES", 46, 10n * SH);
    must(s, keys[2], "BUY_YES", 48, 10n * SH);
    must(s, keys[1], "BUY_NO", 45, 10n * SH);
    must(s, keys[2], "BUY_NO", 44, 10n * SH);
    must(s, keys[1], "BUY_NO", 43, 10n * SH);
    const market = A.thesisMarketPda(3n)[0];
    const o = ord("BUY_YES", 57, 40n * SH);
    const q = A.quotePlaceOrder(market, quoteOf(s, keys[3], o));
    const rem = q.remainingAccounts;
    const placed = s.place(keys[3], o);
    const want = [keys[1], keys[2]].map((x) => A.thesisPositionPda(market, new PublicKey(x))[0].toBase58());
    const verdict = judgeList(rem, positionsOf(market, keys), keys[3], placed);
    const after = A.remainingAccountsFor(market, placed, keys[3]).map((m) => m.pubkey.toBase58());
    check(
      json(rem.map((m) => m.pubkey.toBase58())) === json(want) && json(after) === json(want) && json(q.placed) === json(placed) && placed.fills.length === 3 && placed.evicted?.owner === keys[1] && verdict === "",
      `thesis.rs's case (K fills twice and is evicted, M fills once): the quote's list, and the list read from the placement itself, are K's position then M's, once each, writable, accepted by book_parties and none to spare`,
      `${json(rem.map((m) => m.pubkey.toBase58()))} after ${json(after)} want ${json(want)}; ${verdict}`,
    );
    // More shapes, with names as addresses.
    const cases: { label: string; build: () => { s: B.Sim; taker: string; o: B.NewOrder }; want: string[] }[] = [
      {
        label: "a plain rest names nothing",
        build: () => ({ s: mk({ keys: ["author", "t1", "t2"].map(k) , author: k("author") }), taker: k("t1"), o: ord("BUY_YES", 40, 10n * SH) }),
        want: [],
      },
      {
        label: "one maker filled three times is named once",
        build: () => {
          const m = mk({ keys: ["author", "t1", "t2"].map(k), author: k("author") });
          for (const p of [45, 44, 43]) must(m, k("t2"), "BUY_NO", p, 10n * SH);
          return { s: m, taker: k("t1"), o: ord("BUY_YES", 57, 30n * SH) };
        },
        want: ["t2"],
      },
      {
        label: "a taker evicting its own order names no account for it",
        build: () => {
          const m = mk({ keys: ["author", "t1", "t2"].map(k), author: k("author"), sideCap: 2 });
          must(m, k("t1"), "BUY_YES", 48, 10n * SH);
          must(m, k("t2"), "BUY_NO", 45, 5n * SH);
          return { s: m, taker: k("t1"), o: ord("BUY_YES", 56, 10n * SH) };
        },
        want: ["t2"],
      },
      {
        label: "another key's eviction with no fill names the victim",
        build: () => {
          const m = mk({ keys: ["author", "t1", "t2"].map(k), author: k("author"), sideCap: 2 });
          must(m, k("t2"), "BUY_YES", 48, 10n * SH);
          return { s: m, taker: k("t1"), o: ord("BUY_YES", 49, 10n * SH) };
        },
        want: ["t2"],
      },
      {
        label: "makers in fill order, then the victim, the seed's owner included",
        build: () => {
          const m = mk({ keys: ["author", "t1", "t2", "t3", "t4"].map(k), author: k("author"), sideCap: 2 });
          must(m, k("t4"), "BUY_YES", 52, 10n * SH);
          must(m, k("t3"), "BUY_NO", 44, 10n * SH);
          must(m, k("t2"), "BUY_NO", 45, 10n * SH);
          return { s: m, taker: k("t1"), o: ord("BUY_YES", 57, 30n * SH) };
        },
        want: ["t2", "t3", "author"],
      },
      {
        label: "an IOC stopped at the cap names only the makers it filled",
        build: () => {
          const m = mk({ keys: ["author", "t1", "t2", "t3"].map(k), author: k("author"), fillCap: 1 });
          must(m, k("t2"), "BUY_NO", 45, 10n * SH);
          must(m, k("t3"), "BUY_NO", 45, 10n * SH);
          return { s: m, taker: k("t1"), o: ord("BUY_YES", 55, 20n * SH, "IOC") };
        },
        want: ["t2"],
      },
    ];
    for (const c of cases) {
      const { s: m, taker, o: order } = c.build();
      const mkt = A.thesisMarketPda(9n)[0];
      const q2 = A.quotePlaceOrder(mkt, quoteOf(m, taker, order));
      const list = q2.remainingAccounts;
      const placed2 = m.place(taker, order);
      const expect = c.want.map((x) => A.thesisPositionPda(mkt, new PublicKey(k(x)))[0].toBase58());
      const v = judgeList(list, positionsOf(mkt, m.keys), taker, placed2);
      const after2 = A.remainingAccountsFor(mkt, placed2, taker).map((x) => x.pubkey.toBase58());
      check(json(list.map((x) => x.pubkey.toBase58())) === json(expect) && json(after2) === json(expect) && json(q2.placed) === json(placed2) && v === "", c.label, `${list.length} accounts, want ${expect.length}; after ${after2.length}; ${v}`);
    }
  });
  guard("from the result", () => {
    // The review's demo: the seed rests in slot 0 and t2's NO bid in slot 1;
    // t1's YES bid fills t2's 10 shares and rests 10, in slot 1. Previewing
    // first (apply on copies) and then naming the accounts used to read slot
    // 1's new owner, t1 itself; read from the result, it is t2.
    const [author, t1, t2] = ["author", "t1", "t2"].map((n) => addressOf(`demo/${n}`));
    const s = B.Sim.create(
      { keys: [author, t1, t2], author, creator: author, rates: B.CREATOR_IS_AUTHOR, minTrade: B.DEFAULTS.minTrade, sideCap: 64, fillCap: 8, sells: true, minSeed: B.DEFAULTS.minSeed, maxSeed: 0n, rateMax: 30, rateWindow: 60, closesAt: CLOSES_AT },
      105n * USD,
      50,
    ).sim;
    must(s, t2, "BUY_NO", 45, 10n * SH);
    const market = A.thesisMarketPda(7n)[0];
    const pos = (x: string) => A.thesisPositionPda(market, new PublicKey(x))[0].toBase58();
    const preview = (qty: bigint) => {
      const m = B.cloneMarket(s.m);
      const book = s.book.clone();
      const placed = B.apply(m, book, B.plan(m, book, t1, s.position(t1), ord("BUY_YES", 56, qty), true, 0n));
      return { placed, book, list: A.remainingAccountsFor(market, placed, t1).map((x) => x.pubkey.toBase58()) };
    };
    const rest = preview(20n * SH);
    const full = preview(10n * SH);
    const slot1 = rest.book.slot(1).owner;
    check(
      json(rest.list) === json([pos(t2)]) && slot1 === t1 && rest.placed.outcome === "rest" && json(full.list) === json([pos(t2)]) && full.placed.outcome === "filled" && full.book.slot(1).kind === 0,
      `previewed first, then named: t1's bid that fills t2's 10 shares and rests 10 in t2's old slot names t2's position, not t1's; a full fill, which empties the slot, names t2's too (no throw)`,
      `${json(rest.list)}, slot 1 now ${slot1 === t1 ? "t1" : slot1}; full fill ${json(full.list)}`,
    );
    // quote() runs on copies: the market and the book are as they were.
    const before = json({ m: s.m, book: s.book });
    const q = A.quotePlaceOrder(market, quoteOf(s, t1, ord("BUY_YES", 56, 20n * SH)));
    const unchanged = json({ m: s.m, book: s.book }) === before;
    const placed = s.place(t1, ord("BUY_YES", 56, 20n * SH));
    check(
      unchanged && json(q.placed) === json(placed) && json(q.parties) === json([t2]) && json(q.remainingAccounts.map((x) => x.pubkey.toBase58())) === json([pos(t2)]),
      `quotePlaceOrder previews on copies (the market and book unchanged), equals the placement made after it, and names t2 alone`,
    );
    // The slot-index helpers are gone: nothing names accounts from a plan.
    const exported = [...Object.keys(B), ...Object.keys(A)];
    check(!exported.includes("parties") && !exported.includes("placeOrderRemainingAccounts"), `the library exports no account helper that reads a plan's slots (parties, placeOrderRemainingAccounts are gone)`);
  });
  guard("typed errors", () => {
    const t = addressOf("typed/taker");
    const fill = (maker: string): B.Placed => ({
      id: 9n,
      fills: [{ makerId: 2n, maker, makerKind: "BUY_NO", fillType: "MINT", x: 55, qty: SH, makerValue: U("0.45"), makerRake: 0n, makerLegs: B.zeroLegs(), takerValue: U("0.55"), takerRake: 0n, takerLegs: B.zeroLegs(), makerLeft: 0n }],
      pulled: 0n,
      proceeds: 0n,
      sharesIn: 0n,
      rested: 0n,
      lock: 0n,
      outcome: "filled",
      evicted: null,
      window: { start: 0n, count: 1 },
    });
    const market = A.thesisMarketPda(1n)[0];
    const codeOf = (f: () => unknown) => {
      try {
        f();
        return "no error";
      } catch (e) {
        return e instanceof A.ThesisAccountError && e instanceof RangeError ? e.code : `${e instanceof Error ? e.constructor.name : typeof e}: ${String(e)}`;
      }
    };
    const empty = codeOf(() => A.remainingAccountsFor(market, fill(""), t));
    const bad = codeOf(() => A.remainingAccountsFor(market, fill("t1"), t));
    const noTaker = codeOf(() => A.remainingAccountsFor(market, fill(addressOf("typed/maker")), ""));
    check(
      empty === "EmptyOwner" && bad === "BadOwner" && noTaker === "EmptyOwner",
      `an owner that names no account is a ThesisAccountError (a RangeError), never @solana/web3.js's plain Error: an empty maker (${empty}), a maker that is not an address (${bad}), an empty taker (${noTaker})`,
    );
  });
  guard("stale plan", () => {
    // A plan made on a book that then changes (t2 cancels; t3's bid takes the
    // freed slot) is refused by apply before anything moves.
    const s = mk();
    must(s, "t2", "BUY_NO", 45, 10n * SH);
    const plan = B.plan(s.m, s.book, "t1", s.position("t1"), ord("BUY_YES", 56, 10n * SH), true, 0n);
    run(s, { op: "cancel", key: "t2", id: 2n });
    must(s, "t3", "BUY_NO", 40, 10n * SH);
    const slotNow = s.book.slot(plan.fills[0]?.slot ?? -1).owner;
    const before = json({ m: s.m, book: s.book });
    let threw = "no error";
    try {
      B.apply(s.m, s.book, plan);
    } catch (e) {
      threw = e instanceof RangeError ? "RangeError" : String(e);
    }
    check(
      slotNow === "t3" && threw === "RangeError" && json({ m: s.m, book: s.book }) === before,
      `apply refuses a plan whose slot now holds another order (t3's in t2's), a RangeError thrown before anything changes (${threw})`,
    );
  });
  guard("over the file", () => {
    const d = doc;
    if (d === null) throw new Error("the shared file could not be read (see §A)");
    let placements = 0;
    let named = 0;
    let longest = 0;
    let bad = "";
    d.scenarios.forEach((sc, si) => {
      if (bad) return;
      const name = (x: string) => addressOf(`${sc.name}/${x}`);
      const keys = sc.keys.map(name);
      const st0 = sc.steps[0];
      const sim = B.Sim.create(
        {
          keys,
          author: name(sc.author),
          creator: name(sc.creator),
          rates: { rakeBps: Number(sc.rake_bps), authorBps: Number(sc.author_bps), creatorBps: Number(sc.creator_bps) },
          minTrade: BigInt(sc.min_trade),
          sideCap: Number(sc.side_cap),
          fillCap: Number(sc.fill_cap),
          sells: sc.sells,
          minSeed: BigInt(sc.min_seed),
          maxSeed: BigInt(sc.max_seed),
          rateMax: Number(sc.rate_max),
          rateWindow: Number(sc.rate_window),
          closesAt: BigInt(sc.closes_at),
        },
        BigInt(st0.amount),
        Number(st0.price),
      ).sim;
      const market = A.thesisMarketPda(BigInt(si))[0];
      const positions = positionsOf(market, keys);
      for (const st of sc.steps.slice(1)) {
        if (st.op !== "close") sim.at(BigInt(st.t));
        if (st.op === "place") {
          const owner = name(st.key);
          const o = ord(st.kind as B.Kind, Number(st.price), BigInt(st.qty), st.tif as B.Tif);
          const was = stateKey(sim);
          let q: A.PlaceOrderQuote;
          try {
            q = A.quotePlaceOrder(market, quoteOf(sim, owner, o));
          } catch (e) {
            if (!(e instanceof B.BookError)) throw e;
            if (stateKey(sim) !== was && !bad) bad = `${sc.name} step ${sc.steps.indexOf(st)}: a refused quote changed the market`;
            continue;
          }
          const list = q.remainingAccounts;
          if (stateKey(sim) !== was && !bad) bad = `${sc.name} step ${sc.steps.indexOf(st)}: the quote changed the market or its book`;
          const placed = sim.place(owner, o);
          const v = judgeList(list, positions, owner, placed) || (json(q.placed) !== json(placed) ? "the quote is not the placement" : "") || (json(A.remainingAccountsFor(market, placed, owner)) !== json(list) ? "the list read from the placement differs" : "");
          if (v && !bad) bad = `${sc.name} step ${sc.steps.indexOf(st)}: ${v}`;
          placements += 1;
          named += list.length;
          longest = Math.max(longest, list.length);
        } else {
          const op: B.Op =
            st.op === "cancel"
              ? { op: "cancel", key: name(st.key), id: BigInt(st.target) }
              : st.op === "cancel_market" || st.op === "withdraw"
                ? { op: st.op, key: name(st.key) }
                : { op: st.op as "close" | "halt" };
          run(sim, op);
        }
      }
    });
    check(
      !bad && placements > 1_000,
      `every accepted placement in the file (${fmt(placements)}): its quote, made on copies, is the placement; book_parties lands all its fills and evictions on the quote's list, none spare, and the list read from the placement is the same (${fmt(named)} accounts, at most ${longest} in one)`,
      bad,
    );
  });
}

/* ══ §I ══════════════════════════════════════════════════════════════════ */

/** Split at `sep` where no bracket is open; empty pieces dropped. */
function splitTop(s: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let last = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "(" || c === "[" || c === "{") depth += 1;
    else if (c === ")" || c === "]" || c === "}") depth -= 1;
    else if (c === sep && depth === 0) {
      out.push(s.slice(last, i).trim());
      last = i + 1;
    }
  }
  out.push(s.slice(last).trim());
  return out.filter((x) => x !== "");
}

type RustValue = bigint | boolean | B.Rates | "key" | RustValue[];

/** One expression of book.rs's test tables: a literal, one of book.rs's
 *  constants, a `Rates` value, a key, a tuple, or a sum or difference of
 *  those. Anything else throws, so a row the gate cannot read fails it. */
function rustValue(expr: string, env: Map<string, RustValue>, consts: Map<string, string>, rates: Map<string, B.Rates>): RustValue {
  const e = expr.trim();
  const tuple = /^\((.*)\)$/.exec(e);
  if (tuple) {
    const parts = splitTop(tuple[1], ",");
    return parts.length === 1 ? rustValue(parts[0], env, consts, rates) : parts.map((p) => rustValue(p, env, consts, rates));
  }
  if (/^[0-9][0-9_]*$/.test(e)) return BigInt(e.replace(/_/g, ""));
  const max = /^(u8|u16|u32|u64)::MAX$/.exec(e);
  if (max) return (1n << BigInt(max[1].slice(1))) - 1n;
  if (e === "true" || e === "false") return e === "true";
  const bound = env.get(e);
  if (bound !== undefined) return bound;
  const c = consts.get(e);
  if (c !== undefined) return BigInt(c);
  const named = /^Rates::([A-Z_]+)$/.exec(e);
  if (named && rates.has(named[1])) return rates.get(named[1]) as B.Rates;
  const lit = /^Rates\s*\{(.*)\}$/.exec(e);
  if (lit) return ratesLiteral(lit[1]);
  const sum = /^(.+?)\s*([-+])\s*([A-Za-z0-9_]+)$/.exec(e);
  if (sum) {
    const a = rustValue(sum[1], env, consts, rates);
    const b = rustValue(sum[3], env, consts, rates);
    if (typeof a === "bigint" && typeof b === "bigint") return sum[2] === "-" ? a - b : a + b;
  }
  throw new Error(`cannot read ${e}`);
}

/** `rake_bps: 100, author_bps: 80, creator_bps: 30` as Rates. */
function ratesLiteral(fields: string): B.Rates {
  const f = new Map(splitTop(fields, ",").map((x) => x.split(":").map((y) => y.trim()) as [string, string]));
  const n = (k: string) => {
    const v = f.get(k);
    if (v === undefined || !/^[0-9][0-9_]*$/.test(v)) throw new Error(`Rates without ${k}`);
    return Number(v.replace(/_/g, ""));
  };
  if (f.size !== 3) throw new Error(`Rates with ${f.size} fields`);
  return { rakeBps: n("rake_bps"), authorBps: n("author_bps"), creatorBps: n("creator_bps") };
}

/** A Result as book.rs's tests write it: Ok(()) as "ok", Err(BookError::X) as X. */
function rustResult(e: string): string {
  const t = e.trim();
  if (/^Ok\(\s*\(\s*\)\s*\)$/.test(t)) return "ok";
  const err = /^Err\(\s*BookError::(\w+)\s*\)$/.exec(t);
  if (err) return err[1];
  throw new Error(`cannot read the result ${t}`);
}

/** The `assert_eq!(left, right)` statements of one of book.rs's tests, and
 *  the count of its statements that are not `let` bindings (each must be an
 *  assertion the gate reads). */
function testAssertions(rs: string, name: string): { lets: string[]; asserts: { left: string; right: string }[]; others: string[] } {
  const at = rs.search(new RegExp(String.raw`\bfn\s+${name}\s*\(\s*\)`));
  if (at < 0) throw new Error(`book.rs has no fn ${name}`);
  const body = block(rs, at).replace(/\s+/g, " ");
  const statements = splitTop(body.slice(1, -1), ";");
  const lets: string[] = [];
  const asserts: { left: string; right: string }[] = [];
  const others: string[] = [];
  for (const st of statements) {
    if (st.startsWith("let ")) lets.push(st);
    else {
      const m = /^assert_eq!\s*\((.*)\)$/.exec(st);
      const args = m ? splitTop(m[1], ",") : [];
      if (args.length === 2) asserts.push({ left: args[0], right: args[1] });
      else others.push(st);
    }
  }
  return { lets, asserts, others };
}

/** How newMarket answers terms: "ok", the BookError's name, or the throw. */
function newMarketAnswer(t: B.MarketTerms): string {
  try {
    B.newMarket(t);
    return "ok";
  } catch (e) {
    return e instanceof B.BookError ? e.code : `threw ${e instanceof Error ? e.constructor.name : typeof e}`;
  }
}

function sectionI(): void {
  head("I", "the port against book.rs where the shared file is silent");
  const rs = code("programs/prediction-escrow/src/book.rs");
  const consts = new Map<string, string>();
  for (const m of rs.matchAll(/pub const ([A-Z_]+): (?:u8|u16|u32|u64|i64|usize) = ([0-9_]+);/g)) consts.set(m[1], m[2].replace(/_/g, ""));
  const rates = new Map<string, B.Rates>();
  for (const m of rs.matchAll(/pub const ([A-Z_]+): Rates = Rates \{([^}]*)\};/g)) rates.set(m[1], ratesLiteral(m[2]));
  guard("roster", () => {
    // Five of these never occur in the file, so only book.rs itself pins them.
    const en = /\bpub enum BookError\s*\{([^}]*)\}/.exec(rs);
    const variants = en ? splitTop(en[1], ",") : [];
    const named = variants.every((v) => /^[A-Z]\w*$/.test(v));
    check(
      en !== null && named && variants.length >= 20 && json(variants) === json(B.BOOK_ERRORS),
      `BOOK_ERRORS is book.rs's enum BookError, read from its source: all ${variants.length} variants, in order (TradingOpen, NotSettled, Overflow, Corrupt and BadConfig, which the file never names, among them)`,
      `book.rs ${json(variants)}\nport    ${json(B.BOOK_ERRORS)}`,
    );
  });
  guard("config_bounds", () => {
    // book.rs's own table, run through newMarket: each closure's Market::new
    // arguments, the rows' values substituted.
    const t = testAssertions(rs, "config_bounds");
    const closures = new Map<string, { params: string[]; args: string[] }>();
    const env = new Map<string, RustValue>();
    for (const l of t.lets) {
      const c = /^let (\w+) = \|([^|]*)\| \{ Market::new\((.*)\)\.map\(\|_\| \(\)\) \}$/.exec(l);
      const k = /^let (\w+) = key\(\d+\)$/.exec(l);
      if (c) closures.set(c[1], { params: splitTop(c[2], ","), args: splitTop(c[3], ",") });
      else if (k) env.set(k[1], "key");
      else t.others.push(l);
    }
    const terms = (args: RustValue[]): B.MarketTerms => {
      const [author, creator, r, minTrade, sideCap, fillCap, sells, rateMax, rateWindow] = args;
      if (author !== "key" || creator !== "key" || typeof r !== "object" || Array.isArray(r) || typeof sells !== "boolean" || ![minTrade, sideCap, fillCap, rateMax, rateWindow].every((x) => typeof x === "bigint")) throw new Error(`Market::new(${json(args)})`);
      return { author: "k", creator: "k", rates: r, minTrade: minTrade as bigint, sideCap: Number(sideCap), fillCap: Number(fillCap), sells, rateMax: Number(rateMax), rateWindow: Number(rateWindow) };
    };
    const call = (name: string, actual: string[], outer: Map<string, RustValue>): string => {
      const c = closures.get(name);
      if (c === undefined || c.params.length !== actual.length) throw new Error(`no closure ${name}/${actual.length}`);
      const scope = new Map(env);
      c.params.forEach((p, j) => scope.set(p, rustValue(actual[j], outer, consts, rates)));
      return newMarketAnswer(terms(c.args.map((a) => rustValue(a, scope, consts, rates))));
    };
    const rows: string[] = [];
    let wrong = "";
    for (const a of t.asserts) {
      const direct = /^(\w+)\((.*)\)$/.exec(a.left);
      const mapped = /^\[(.*)\]\.map\(\|(\w+)\| (\w+)\((.*)\)\)$/.exec(a.left);
      if (direct && closures.has(direct[1])) {
        const got = call(direct[1], splitTop(direct[2], ","), env);
        const want = rustResult(a.right);
        rows.push(`${a.left} ${got}`);
        if (got !== want && !wrong) wrong = `${a.left}: port ${got}, book.rs ${want}`;
      } else if (mapped) {
        const values = splitTop(mapped[1], ",");
        const arr = /^\[(.*);\s*(\d+)\]$/.exec(a.right);
        const wants = arr ? Array.from({ length: Number(arr[2]) }, () => rustResult(arr[1])) : splitTop(a.right.replace(/^\[|\]$/g, ""), ",").map(rustResult);
        if (wants.length !== values.length) throw new Error(`${a.left}: ${values.length} values, ${wants.length} results`);
        values.forEach((v, j) => {
          const got = call(mapped[3], splitTop(mapped[4], ","), new Map([...env, [mapped[2], rustValue(v, env, consts, rates)]]));
          rows.push(`${mapped[3]}(${mapped[2]} = ${v}) ${got}`);
          if (got !== wants[j] && !wrong) wrong = `${mapped[3]} with ${mapped[2]} = ${v}: port ${got}, book.rs ${wants[j]}`;
        });
      } else {
        // A plain value equality: the defaults row.
        const l = rustValue(a.left, env, consts, rates);
        const r = rustValue(a.right, env, consts, rates);
        rows.push(`${a.left} == ${a.right}`);
        if (json(l) !== json(r) && !wrong) wrong = `${a.left} is ${json(l)}, not ${json(r)}`;
      }
    }
    check(
      t.others.length === 0 && rows.length >= 16 && closures.size >= 2 && !wrong,
      `book.rs's config_bounds table, read from its source, through newMarket: all ${rows.length} rows answer as in book.rs (side_cap 0, 65 and 257, fill_cap 0 and 33, a 0 bps rake, author + creator over the total, min_trade under $1, rate_max 0 and 1,001, rate_window 0 and 3,601 are BadConfig; the edges are accepted)`,
      wrong || t.others.map((x) => `a statement the gate cannot read: ${x}`).join("\n"),
    );
  });
  guard("trading_cutoff", () => {
    const t = testAssertions(rs, "trading_cutoff");
    let wrong = "";
    const rows: string[] = [];
    for (const a of t.asserts) {
      const m = /^closes_at\((.*)\)$/.exec(a.left);
      const args = m ? splitTop(m[1], ",") : [];
      if (args.length !== 2) {
        wrong ||= `a row the gate cannot read: ${a.left}`;
        continue;
      }
      const [created, resolves] = args.map((x) => rustValue(x, new Map(), consts, rates));
      const some = /^Some\((.*)\)$/.exec(a.right.trim());
      const want = some ? rustValue(some[1], new Map(), consts, rates) : a.right.trim() === "None" ? null : undefined;
      if (typeof created !== "bigint" || typeof resolves !== "bigint" || want === undefined) {
        wrong ||= `a row the gate cannot read: ${a.left}, ${a.right}`;
        continue;
      }
      const got = B.closesAt(created, resolves);
      rows.push(`closes_at(${created}, ${resolves}) = ${got}`);
      if (got !== want) wrong ||= `closes_at(${created}, ${resolves}): port ${got}, book.rs ${String(want)}`;
    }
    check(
      t.others.length === 0 && t.lets.length === 0 && rows.length >= 4 && !wrong,
      `book.rs's trading_cutoff table, read from its source, through closesAt: all ${rows.length} rows (a 300 s window closes at 240, the 60 s floor; 3,600 s at 3,240; a week at 601,200, the 1 h ceiling; an empty window is none)`,
      wrong || t.others.join("\n"),
    );
  });
  guard("crank", () => {
    const s = mk();
    let open = "no error";
    try {
      B.closeNext(s.m, s.book, true);
    } catch (e) {
      open = e instanceof B.BookError ? e.code : String(e);
    }
    const atClose = B.closeNext(B.cloneMarket(s.m), s.book.clone(), false)?.id;
    const v = mk({ creator: "creator" });
    B.cancelMarket(v.m, "creator");
    const cancelled = B.closeNext(v.m, v.book, true)?.id;
    check(
      open === "TradingOpen" && atClose === B.SEED_ID && cancelled === B.SEED_ID,
      `the close crank answers TradingOpen while the market trades (${open}); it gives orders back once closes_at comes, and straight away after cancel_market (order ${atClose}, order ${cancelled})`,
    );
  });
  guard("payout", () => {
    const s = mk();
    must(s, "t1", "BUY_YES", 60, 10n * SH);
    must(s, "t2", "BUY_NO", 40, 10n * SH);
    let open = "no error";
    try {
      B.payout(s.m, s.position("t1"));
    } catch (e) {
      open = e instanceof B.BookError ? e.code : String(e);
    }
    const m = B.cloneMarket(s.m);
    B.resolve(m, true);
    const paid = B.payout(m, s.position("t1"));
    check(open === "NotSettled" && paid === 10n * SH, `a payout on an open market is NotSettled (${open}); once YES wins it pays the 10 YES shares (${paid})`);
  });
  guard("type edges", () => {
    // Where book.rs's integer types decide, on inputs no live market reaches:
    // value's u64::try_from (Overflow), rk's `as u64` after div_ceil, R12's
    // saturating_add at i64::MAX, and the half void's integer division.
    const two64 = 1n << 64n;
    let overflow = "no error";
    try {
      B.value(B.U64_MAX, 255);
    } catch (e) {
      overflow = e instanceof B.BookError ? e.code : String(e);
    }
    const exact = B.value(B.U64_MAX, 100) === B.U64_MAX;
    const rkWide = B.rk(B.U64_MAX, 65_535) === ((B.U64_MAX * 65_535n + 9_999n) / 10_000n) % two64;
    const m = B.newMarket({ author: "a", creator: "a", rates: B.THREE_ONE_ONE, minTrade: B.DEFAULTS.minTrade, sideCap: 64, fillCap: 8, sells: true, rateMax: 1, rateWindow: 60 });
    const late = B.Position.from({ yes: 0n, no: 0n, paidValue: 0n, rakePaid: 0n, credit: 0n, windowStart: B.I64_MAX - 10n, windowCount: 1 });
    const fresh = B.rateNext(m, late, B.I64_MAX);
    let held = "no error";
    try {
      B.rateNext(m, late, B.I64_MAX - 1n);
    } catch (e) {
      held = e instanceof B.BookError ? e.code : String(e);
    }
    const v = B.cloneMarket(m);
    B.voidMarket(v);
    v.anyTransfer = true;
    const odd = [1n, 3n].map((yes) => B.payout(v, B.Position.from({ yes, no: 0n, paidValue: 0n, rakePaid: 0n, credit: 0n, windowStart: 0n, windowCount: 0 })));
    check(
      overflow === "Overflow" && exact && rkWide && fresh.start === B.I64_MAX && fresh.count === 1 && held === "RateLimited" && json(odd) === json([0n, 1n]),
      `book.rs's integer edges: value past u64 is Overflow (${overflow}) and exactly u64::MAX is not; Rk past u64 wraps as Rust's \`as u64\`; a window running past i64::MAX saturates, so a key is free again at i64::MAX itself and not a second before (${held}); a half void of 1 and 3 units pays ${json(odd)}`,
    );
  });
  guard("R11 checker", () => {
    // A market with bids, asks, both kinds of sell, a credit and a full bid
    // side (side_cap 3); then one broken state at a time, each of which
    // R11's checker, and Sim.check over it, must flag by its own rule alone.
    const base = mk({ sideCap: 3 });
    must(base, "t1", "BUY_YES", 55, 10n * SH);
    must(base, "t2", "BUY_NO", 45, 4n * SH);
    must(base, "t1", "SELL_YES", 70, 2n * SH);
    must(base, "t2", "SELL_NO", 40, 3n * SH);
    must(base, "t3", "BUY_NO", 25, 5n * SH);
    must(base, "t5", "BUY_NO", 25, 5n * SH);
    must(base, "t4", "BUY_YES", 70, 2n * SH);
    const slotOf = (c: B.Sim, owner: string, kind: B.Kind) => c.book.slots.findIndex((x) => x.owner === owner && x.kind === B.kindCode(kind));
    const pay = (c: B.Sim, owner: string, amount: bigint) => {
      c.vault += amount;
      c.moneyIn.set(owner, (c.moneyIn.get(owner) ?? 0n) + amount);
    };
    const restRaw = (c: B.Sim, owner: string, kind: B.Kind, price: number, left: bigint) => {
      const lock = B.isBuy(kind) ? B.lockFor(left, price, 0n, c.m.rates) : 0n;
      c.book.rest({ owner, id: c.m.nextId, left, valueFilled: 0n, lock, next: 0, prev: 0, kind: B.kindCode(kind), price });
      c.m.nextId += 1n;
      pay(c, owner, lock);
    };
    const plants: { what: string; rule: RegExp; money?: boolean; plant: (c: B.Sim) => void }[] = [
      { what: "YES held one lot over sets", rule: /^R11\.1:/, plant: (c) => (c.position("t1").yes += B.LOT) },
      { what: "the vault one unit over", rule: /^R11\.2:/, plant: (c) => pay(c, "t1", 1n) },
      { what: "a crossed book (an ask at x 55 under the best bid at x 60)", rule: /^R11\.3:/, plant: (c) => restRaw(c, "t6", "BUY_NO", 45, 2n * SH) },
      {
        what: "a resting buy's lock one unit wrong",
        rule: /^R11\.4:/,
        plant: (c) => {
          c.book.slot(slotOf(c, "t1", "BUY_YES")).lock += 1n;
          pay(c, "t1", 1n);
        },
      },
      { what: "a side over side_cap (a fourth bid)", rule: /^R11\.5:/, plant: (c) => restRaw(c, "t6", "BUY_YES", 40, 2n * SH) },
      { what: "a side's count off its list", rule: /^R11\.5:/, plant: (c) => (c.book.count[0] += 1) },
      { what: "a count over rate_max", rule: /^R11\.7:/, plant: (c) => (c.position("t3").window = { start: 0n, count: c.m.rateMax + 1 }) },
      {
        what: "a remainder that is not a whole lot (its lock and the vault kept true)",
        rule: /^order 1 rests with /,
        plant: (c) => {
          const s = c.book.slot(c.book.find(B.SEED_ID) ?? -1);
          s.left -= 1n;
          const lock = B.lockFor(s.left, s.price, s.valueFilled, c.m.rates);
          pay(c, "author", lock - s.lock);
          s.lock = lock;
        },
      },
      {
        what: "two orders at one level out of time priority",
        rule: /priority is broken/,
        plant: (c) => {
          const [i, j] = [slotOf(c, "t3", "BUY_NO"), slotOf(c, "t5", "BUY_NO")];
          [c.book.slots[i].id, c.book.slots[j].id] = [c.book.slots[j].id, c.book.slots[i].id];
        },
      },
      {
        what: "a used slot on no list",
        rule: /slots are used but/,
        plant: (c) => {
          const i = c.book.slots.findIndex((x) => x.kind === 0);
          c.book.slots[i] = { ...c.book.slots[i], owner: "t6", id: 999n, left: B.LOT, kind: B.kindCode("SELL_YES"), price: 80 };
        },
      },
      { what: "USDC pulled one unit over what the vault holds (Sim.check's own rule)", rule: /^USDC pulled less USDC paid/, money: true, plant: (c) => c.moneyIn.set("t1", (c.moneyIn.get("t1") ?? 0n) + 1n) },
    ];
    const view = (c: B.Sim) => B.checkInvariants({ m: c.m, book: c.book, positions: c.keys.map((k) => c.position(k)), vault: c.vault });
    const clean = view(base).length === 0 && base.check().length === 0;
    const wrong: string[] = [];
    for (const p of plants) {
      const c = base.clone();
      p.plant(c);
      const inv = view(c);
      const all = c.check();
      const ok = p.money ? inv.length === 0 && all.length === 1 && p.rule.test(all[0]) : inv.length === 1 && p.rule.test(inv[0]) && json(all) === json(inv);
      if (!ok) wrong.push(`${p.what}: checkInvariants ${json(inv)}; Sim.check ${json(all)}`);
    }
    check(
      clean && wrong.length === 0,
      `R11's checker and Sim.check pass a sound market and flag each of ${plants.length} planted broken ones by its own rule alone: YES off sets, the vault off by 1, a crossed book, a wrong lock, a side over side_cap, a count off its list, a count over rate_max, a part lot, priority, an unlisted slot, and money in less out off the vault`,
      `${clean ? "" : `the sound market: ${json(view(base))} ${json(base.check())}\n`}${wrong.join("\n")}`,
    );
  });
}

/* ══ §J ══════════════════════════════════════════════════════════════════ */

function sectionJ(): void {
  head("J", "the app's helpers: Position.from and the headline price");
  guard("Position.from", () => {
    const s = mk({ rateMax: 30 });
    must(s, "t1", "BUY_YES", 60, 10n * SH);
    must(s, "t2", "BUY_NO", 40, 10n * SH);
    must(s, "t1", "SELL_YES", 70, 4n * SH);
    must(s, "t3", "BUY_YES", 70, 4n * SH);
    const p = s.position("t1");
    const fields: B.PositionFields = { yes: p.yes, no: p.no, paidValue: p.paidValue, rakePaid: p.rakePaid, credit: p.credit, windowStart: p.window.start, windowCount: p.window.count };
    const q = B.Position.from(fields);
    const planned = (pos: B.Position) => {
      try {
        return json(B.plan(s.m, s.book, "t1", pos, ord("SELL_YES", 65, pos.yes), true, s.now));
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
    };
    check(
      q instanceof B.Position && json(q) === json(p) && planned(q) === planned(p) && p.credit > 0n && p.window.count > 0 && p.paidValue > 0n,
      `Position.from builds a Position from a decoded account's seven fields: the same figures (credit and R12 window included) and the same plan as the position it was read from`,
    );
    const bad: [string, B.PositionFields][] = [
      ["yes -1", { ...fields, yes: -1n }],
      ["credit 2^64", { ...fields, credit: B.U64_MAX + 1n }],
      ["window_start 2^63", { ...fields, windowStart: B.I64_MAX + 1n }],
      ["window_count 65,536", { ...fields, windowCount: 65_536 }],
      ["window_count 1.5", { ...fields, windowCount: 1.5 }],
      ["paid_value as a number", { ...fields, paidValue: 5 as unknown as bigint }],
    ];
    const accepted = bad.filter(([, f]) => {
      try {
        B.Position.from(f);
        return true;
      } catch (e) {
        return !(e instanceof RangeError);
      }
    });
    check(accepted.length === 0, `and refuses, with a RangeError, any figure its Rust type could not hold (${bad.map(([w]) => w).join(", ")})`, accepted.map(([w]) => w).join(", "));
  });
  guard("headline", () => {
    const h = (s: B.Sim, last: number | null, seed = 50) => {
      const r = B.headlinePrice(s.book, last, seed);
      return `${r.cents} ${r.source}`;
    };
    // Before any trade.
    const open = mk();
    const tight = mk();
    must(tight, "t2", "BUY_NO", 45, 10n * SH);
    const ten = mk();
    must(ten, "t2", "BUY_NO", 40, 10n * SH);
    const wide = mk();
    must(wide, "t2", "BUY_NO", 39, 10n * SH);
    const odd = mk({ seedPrice: 33 });
    must(odd, "t2", "BUY_NO", 39, 10n * SH);
    const gone = mk();
    run(gone, { op: "cancel", key: "author", id: B.SEED_ID });
    must(gone, "t2", "BUY_NO", 45, 10n * SH);
    const before = [h(open, null), h(tight, null), h(ten, null), h(wide, null), h(odd, null, 33), h(gone, null)];
    check(
      json(before) === json(["50 seed", "52.5 midpoint", "55 midpoint", "50 seed", "33 seed", "50 seed"]),
      `before any trade: the seed's 50¢ with one side only; the midpoint at a 5¢ spread (52.5¢) and at exactly 10¢ (55¢); the seed's price at 11¢ (50¢), for a seed opened at 33¢ (33¢), and once the seed is cancelled (${before.join("; ")})`,
    );
    // After a trade at x 58.
    const traded = mk();
    must(traded, "t2", "BUY_NO", 42, 10n * SH);
    const x = must(traded, "t1", "BUY_YES", 58, 10n * SH).fills[0]?.x ?? 0;
    const oneSide = h(traded, x);
    must(traded, "t3", "BUY_NO", 30, 10n * SH);
    const wideAfter = h(traded, x);
    must(traded, "t4", "BUY_NO", 45, 10n * SH);
    const tightAfter = h(traded, x);
    const empty = mk();
    must(empty, "t2", "BUY_NO", 42, 10n * SH);
    const y = must(empty, "t1", "BUY_YES", 58, 10n * SH).fills[0]?.x ?? 0;
    run(empty, { op: "cancel", key: "author", id: B.SEED_ID });
    const none = h(empty, y);
    const after = [oneSide, wideAfter, tightAfter, none];
    check(
      x === 58 && json(after) === json(["58 last_trade", "58 last_trade", "52.5 midpoint", "58 last_trade"]),
      `after a trade at 58¢: the last trade with one side only, at a 20¢ spread and on an empty book; the midpoint once the spread is 5¢ (${after.join("; ")})`,
    );
    const refused = (
      [
        [0, 50],
        [100, 50],
        [50.5, 50],
        [null, 0],
        [null, 100],
      ] as const
    ).filter(([last, seed]) => {
      try {
        B.headlinePrice(open.book, last, seed);
        return true;
      } catch (e) {
        return !(e instanceof RangeError);
      }
    });
    check(refused.length === 0, `a last trade or a seed price that is not a whole 1–99¢ is a RangeError`, json(refused));
  });
}

/* ══ main ════════════════════════════════════════════════════════════════ */

function main(): number {
  console.log("verify-thesis-book: the thesis order book's TypeScript port, its shared file and its Solana accounts");
  const idl = JSON.parse(raw("src/lib/escrow/prediction_escrow.json") || "null") as Idl | null;
  sectionA();
  sectionB();
  sectionC();
  sectionD();
  sectionE();
  if (idl === null) {
    head("F", "scripts that deploy or configure thesis markets turn sells on");
    check(false, "src/lib/escrow/prediction_escrow.json could not be read");
    head("H", "place_order's accounts");
    check(false, "src/lib/escrow/prediction_escrow.json could not be read");
  } else sectionF(idl);
  sectionG();
  if (idl !== null) sectionH(idl);
  sectionI();
  sectionJ();

  let pass = 0;
  let fail = 0;
  const failed: string[] = [];
  for (const [id, r] of results) {
    pass += r.pass;
    fail += r.fail;
    if (r.fail) failed.push(`§${id} ${r.fail}`);
  }
  const tail = pending ? `, ${pending} pending` : "";
  if (fail) {
    console.log(`\nverify-thesis-book: ${fail} failed (${failed.join(", ")}), ${pass} passed${tail}`);
    return 1;
  }
  console.log(`\nverify-thesis-book: all ${pass} checks passed${tail}`);
  return 0;
}

if (require.main === module) process.exit(main());
