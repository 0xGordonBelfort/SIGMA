// verify-thesis-book — the thesis order book's TypeScript port (src/lib/thesis/
// book, the quote library) against the spec's rules and the shared file, and
// its Solana account helper against the IDL.
//
// What it guards, and what it takes as given:
// - It guards the PORT against regressions, and it pins the items the spec's
//   gate list names, by behaviour.
// - It takes test/vectors/thesis-book.json, the shared file, as given. Two
//   suites outside this gate tie that file to the chains: cargo's
//   byte-compare (book_vectors.rs, run by program-tests, a required check on
//   main) ties it to the Rust engine, and OP's replay of it ties it to OP. A
//   coordinated change that regenerates the file through the port and moves
//   FILE_SHA256 with it is therefore outside this gate, and a port mutant
//   that only survives such a change is out of scope here.
// - Except on the gate list's items: no key carved out of R3; the seed
//   treated as any other order; no 50¢ limit and no 95¢ ceiling; the order
//   of R3's checks; the rake running per order (R5) and its split into legs;
//   and both void rules. Each has the directed cases listed under §B, §C and
//   §E below, whose expected figures are written here from the spec's rules
//   (R1–R12 are its rule numbers) and never read from the file; R2's table
//   of kinds and book.rs's kind bytes are written here too, so an expected
//   figure never leans on the port's own helpers for them. A port that
//   breaks one of those items in a way those cases try fails here whatever
//   the file and its pin say, and so does a break of a rule off the list in
//   a shape §B, §H, §I or §J tries directly (R4's cap, R6's outcomes, R8,
//   R9's crank order, R12, the feed halt, Sim's close, R11's checker, the
//   account helper's typed errors and the headline price among them). A
//   break of a shape no directed case tries is pinned by §A alone (see
//   "Deliberately NOT policed").
// - The file's completeness is cargo's to pin as well. A file regenerated
//   with hand-written scenarios, a round, table entries or its about prose
//   dropped or changed, and the pin moved, passes here as long as every read
//   the gate makes of it still holds: §A's (the scenarios and each table
//   section non-empty, the step count and coverage counters in the about
//   block recomputed), §D's (the about block's refusal roster, the lock and
//   seed sections, the constants, the spec's printed cases), §E's (accepted
//   orders and fills of every kind over 50¢ and over 95¢) and §H's (over a
//   thousand accepted placements). Past those, the byte-compare against
//   book.rs's output is what refuses it.
//
// Static checks, each narrow: the retired names (§E); the file's pin, and
// cargo's test and lib.rs's `mod book_vectors;` found by name (§G); lib.rs's
// declare_id!, in the one form `anchor keys sync` reads (§H); book.rs's enum
// BookError, read tolerantly (§I); and reads of generated artifacts in place
// of Rust: the IDL (the app's copy under src/lib/escrow, which §H first
// holds to target/idl's content; then §F's ThesisConfigArgs keys, §H's
// place_order seeds and recipes and BookHead's shape) and the file's
// constants section, which book.rs's generator writes (§D). §E, §G, §H and
// §I split Rust into tokens with the gate's own lexer (nested block
// comments, raw strings, chars and lifetimes as rustc has them); §E reads
// every other code file, TypeScript, JavaScript or Solidity, through the
// shared comment stripper. Records are compared with their keys sorted,
// and JSON is read with any BOM forgiven: neither key order nor a BOM is
// part of any rule.
//
//   §A  the committed file replays through the port: every recorded figure,
//       0 mismatches, R11 after every step, nothing skipped, each table
//       section replayed and the about block's counters recomputed (the
//       replay assumes no config's legs: a scenario's rates need only come
//       back unchanged through ratesForMarket's fold)
//   §B  directed cases: R3's order for every kind, each adjacent pair it can
//       reach failed together and each check failed alone, at R3.3's and
//       R3.4's edges (0¢, 100¢, 255¢; q 0, half a lot, MAX_QTY + LOT), every
//       case as a GTC and as an IOC, and pairs further apart, GTC and IOC
//       too (R3.1 with R3.8 at closes_at; R3.1 before closes_at on a market
//       resolved either way or voided, for sells of both sides; R3.2 and
//       R3.1 each with R3.5 for sells; R3.2 with R3.6 for a buy under $1),
//       and a buy of exactly MAX_QTY accepted; R4's cap on both sides:
//       reached with nothing more crossing (the rest resting, or an IOC
//       ending ioc with that fill alone pulled), a key's own next maker
//       (fill_cap at the cap, SelfTrade before it) and a taker its last fill
//       empties (filled), GTC and IOC, and the cap counting fills, not
//       makers (one key's three crossing orders stop a taker after two at
//       fill_cap 2); R8's order for every kind of resting order
//       (ids 999 and 0 never resting); cancel_market's refusals and the void
//       it leaves (ids 999 and 0 refused there too); R5's rake: fillRake at
//       ten rate shapes, three probes each worked by hand (legs either way
//       round, the author's over Sigma's, no author leg, no Sigma leg,
//       totals of 1, 300, 400, 500 and 521 bps), each draw's lock too;
//       through the engine at 521 bps, MINT fills for a YES taker and a NO
//       taker, NORMAL fills for a YES buy and a NO buy as taker (its
//       remainder resting with its V, then filled) and as a maker whose lock
//       runs to exactly 0, and the seed filled in three odd pieces, each
//       fill's maker and taker legs checked with unequal legs, the buyer a
//       plain key, the author or the creator, and the legs every ending
//       pays; at 521 bps again, an IOC taker of two makers and a resting buy
//       filled by two IOCs (each side's rakes and legs), a taker whose fills
//       change type, one that fills, evicts and rests (its V and its lock),
//       two sales into the seed, and what a cancel, an eviction and the
//       crank give back of a buy filled in part, the seed among them; at
//       fill_cap 32 (521 and 299 bps), a taker's 32 fills and a maker's 32
//       pieces of odd sizes, drawn so that a V restarted at any one fill
//       shows, 8 equal pieces, and 32 equal pieces on which a V read as 0
//       for any single piece shows; R5's price rule and R7's money (a sell
//       taker paid at once, an IOC remainder never pulled); R12's windows,
//       what counts (every outcome and every key, cancels included) and what
//       never does, a count to rate_max 1,000 past what a byte holds, a
//       spent window that has run out replaced at the next action for every
//       key, and a stored window binding a quote whose clock is before its
//       start; no key carved out: the author's key, the creator's and a
//       plain key plan alike with the seed cancelled, and with it resting
//       (its owner on every order that cannot reach it), their buys as
//       takers pay the rake, the toast author reaching its own seed is
//       SelfTrade (an IOC too), and the author's NO bid at the worst level
//       is evicted as a plain key's is (by a better NO bid or YES sale,
//       whoever opened the market), as are the YES bids and YES sales of the
//       author's key and the creator's; the seed's checks, its size (at 500
//       and 521 bps and at rakes under 500), and its life as any other
//       order's (raked; cancellable, on a halted feed too; evictable, by its
//       own owner's better bid or sale too, and by a sale on a halted feed;
//       after a partial fill too, cancelled then on a halted feed too; its
//       money the creator's when the author did not open the market, each
//       key's position, money in and net for every ending worked by hand);
//       R6 on both sides and at each side's outermost level, and an IOC on a
//       full side ending ioc, after a fill too; R9's crank order, by
//       absolute ids, on a market voided before its crank too
//       (cancel_market; the override at closes_at); both void rules (a
//       refund after MINT fills only, after cancel_market, and after a halt
//       with no sale; 50/50 after a NORMAL or MERGE fill, each key's payout
//       worked by hand, after a fill of a resting exit under $1 and after
//       one of half a share, and after a sale made once halted); the halt
//       with the seed resting (every buy, GTC or IOC, FeedHalted and
//       changing nothing; IOC sales of YES and NO filling, and the void then
//       50/50, worked by hand); the worked example and its two continuations
//   §C  R3.6, directed, on the YES side and the NO side: a whole-balance exit
//       under min_trade against the key's resting sells wherever they stand
//       (at their level, among the key's own orders, in any slot, the last
//       of 128 too, behind another key's sell of the kind, priced above or
//       below the exit), after a fill or an eviction takes one of two,
//       resting after a partial fill as taker, beside the other side's sell,
//       the key's buys or another key's sell of the kind (no block), as an
//       IOC, on a halted feed (an IOC there too), counted by R12, the free
//       balance plus listed shares refused first by R3.6 (GTC and IOC),
//       before the price check, and after the close, over MAX_QTY and on a
//       sells-off market (each GTC and IOC); the toast author's key, both
//       the author's key and its creator's in a market another key opened,
//       and a plain key's, each blocked alike by its own listed sell of the
//       kind, and the seed's owner exiting a whole side while its seed
//       rests; a whole free balance of $1 or more beside the key's own sell
//       of the kind taken; and with no free shares of the side (never held,
//       all listed, all sold), a sell under $1 BelowMinimum and one of $1 or
//       more NotEnoughShares, GTC and IOC, on a halted feed too
//   §D  the shared file is this version's: no retired refusal, a lock
//       section with no seed input, a seed section pulling value + rake, its
//       constants section the port's, and the spec's printed cases (the
//       worked example, its sells continuation, the fill cap reached, R12's
//       windows) present, found by their orders
//   §E  the retired names, in code or in a string literal, in any file
//       below test/, contracts/evm or programs/prediction-escrow (static;
//       Rust read by the gate's lexer, a name in a comment passed over
//       whatever its shape, and the search first run on planted names);
//       no price cap (behaviour): every kind at every price from 1¢ to 99¢,
//       taking and then resting, for a plain key, the toast author, an author
//       who did not open the market and its creator, the takers GTC and IOC;
//       the seed at every price; every kind at 60¢, 96¢ and 98¢ resting
//       beside the other side's orders; a bid over 95¢ that fills and then
//       rests the rest (a NO bid at 96¢ taking the seed, a YES bid at 97¢
//       taking a NO bid at x 96); a key holding YES bidding NO at 96¢
//       to 99¢, and one holding NO bidding YES (resting, as an IOC, and
//       filling); and the shared file's accepted orders and fills of every
//       kind above both caps
//   §F  THESIS_DEPLOY_LIMITS (types.ts) and DEFAULTS against the spec's
//       Config written here: sells on, each figure, the IDL's config keys,
//       the compiled bounds
//   §G  the byte-compare: the committed file is the pinned one, byte for
//       byte (a copy written out again in another layout fails, and the
//       failure says cargo's byte-compare decides), and cargo's test that
//       compares it with book.rs's output exists by name
//   §H  place_order's accounts: the app's IDL copy holding what target/idl
//       holds (no other gate ties the two), the program address (the IDL's,
//       lib.rs's declare_id!("…")), the four PDAs against the IDL's const
//       seeds and recipes and under any program id given, the ids' bounds,
//       the remaining accounts read from a placement's result against a
//       model of book_parties (up to nine parties: five makers; eight and
//       another key's victim at fill_cap 8; nine makers at fill_cap 32), an
//       owner naming no address (empty, blank, not base58, padded; the
//       taker checked when no other key is named) a typed error,
//       quote's close (now < closes_at), the stale-plan guard on every
//       fill's slot and quantity (the second of two, the third of three)
//       and on the victim's, and the port's book shaped as the IDL's
//       BookHead. The helper, which imports the copy, loads only when §H
//       runs: a copy that is missing or does not parse fails §F and §H, and
//       every other section still runs
//   §I  the port against book.rs where the file is silent: the BookError
//       roster, the config bounds and closesAt (directed), ratesForMarket
//       with legs that differ, the figures the file holds at one value read
//       from the market (a min_trade over $1 in R3.6, an R12 window over a
//       minute, a closes_at off 86,400 s in Sim and quote, and Sim's last
//       second before it for a placement and a cancel), the crank's
//       TradingOpen while trading runs (a halted feed and an asks-only book
//       too) and its returns once it stops (closes_at; cancel_market, halted
//       or not), a payout on an open market and a resolved market's
//       refusals (resolving again, voiding, an order or a cancel), an input
//       outside its Rust type refused with a RangeError at every guarded
//       parameter of the engine's and the math's entry points, what quote
//       is handed (assertMarket and assertPosition, by type and by the
//       bounds every market is created within, on a market no longer open
//       too; the book's side_cap; now and closes_at) refused the same way
//       before any rule, the six exported
//       lists frozen with book.rs's kind bytes, book.rs's integer edges
//       (checked_add at u64::MAX and its error's name, a part lot's value
//       and a zero total's split among them), the library's own guards
//       (kind bytes, isBookError, a misshaped book, a rest past level 99,
//       the barrel without the Solana helper, Sim.clone, the order of
//       Sim.create's checks), and R11's checker on planted breaks of every
//       rule, both directions and both sides (YES and NO off sets together,
//       over and under, and before any set exists; the seed's lock and a NO
//       bid's filled in part; a lock moved with the vault left alone; the
//       seed half a lot short; one list's prices out of order), and on a
//       book it cannot list,
//       read by rule id; Sim.check's money too, before and after the close
//   §J  the app's helpers: Position.from at both ends of each Rust type, each
//       figure stored as given, and refused past either end or as the wrong
//       JS type; and the headline price at its edges before and after a
//       trade (sells at the top of the book, a midpoint far from the last
//       trade, a wide spread once the seed has gone, the seed's price always
//       checked)
//
// Deliberately NOT policed here:
// - CI and cargo configuration. program-tests runs cargo's byte-compare
//   (book_vectors) and the LiteSVM replay of the file through the committed
//   program (npm run verify:thesis-replay); OP's Foundry suite replays the
//   file on its branch. Whether CI still runs them, and whether cargo still
//   builds the test (a `[lib] test = false` in Cargo.toml, a runner in a
//   .cargo/config.toml), is review's to see: this gate only pins the file
//   and finds the test by name (§G).
// - Rules outside the directed cases, and breaks of a gate-list item in a
//   shape no directed case tries. §A's replay of the pinned file is their
//   only pin here, so a regeneration that moves the pin with them is
//   review's to see, as the threat model above says.
// - Deploy, init and update scripts. None exists on either branch yet; the
//   convention for those to come is that they take their limits from
//   THESIS_DEPLOY_LIMITS, which review enforces. No script is parsed (§F).
// - A price cap written into either chain's code. The shared file holds
//   accepted orders and fills of every kind above both old caps (§E), so a
//   cap fails that chain's replay of it: OP's Foundry suite; on Solana,
//   cargo's byte-compare for book.rs and the LiteSVM replay for the committed
//   program (a cap in thesis.rs once its .so is rebuilt). A cap in the port,
//   alone, only beside the other side's orders or only for a key holding
//   the other side, fails §E here.
// - Rust and Solidity source beyond the few names read here. Each chain's
//   suite pins its own code; thesis.rs's book_parties is only modelled in §H
//   (the LiteSVM replay names every party, the taker's own victim too), so a
//   change to it the account helper does not follow is review's to see. No
//   export name is banned: the account lists are judged by what they hold.
// - Source written to defeat either reader of the retired-name search: the
//   shared comment stripper (scripts/lib/strip-comments.mjs), which it reads
//   TypeScript, JavaScript and Solidity through, and the gate's Rust lexer,
//   which it reads Rust through. Each runs an unclosed comment or string to
//   the end of its file (Rust that rustc would refuse).
//
// No network, no chain, no keys.
//
//   npm run verify:thesis-book

import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { PublicKey, type AccountMeta } from "@solana/web3.js";
import { stripComments } from "./lib/strip-comments.mjs";
import { DEFAULT_FILE, formatMismatch, replayDocument } from "./thesis-book-replay";
import * as B from "../src/lib/thesis/book";

const ROOT = join(__dirname, "..");

/** The Solana account helper's exports. accounts.ts imports the app's IDL
 *  copy, so a copy that does not parse would throw while this gate loads,
 *  before any section runs. It is required when §H is about to run instead:
 *  a failure there is §H's to report, and every other section still runs. */
type Accounts = typeof import("../src/lib/thesis/book/accounts");

function loadAccounts(): { helper: Accounts | null; error: string } {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- a late load on purpose, so a broken IDL copy fails §H rather than the whole gate (see Accounts)
    return { helper: require("../src/lib/thesis/book/accounts") as Accounts, error: "" };
  } catch (e) {
    return { helper: null, error: e instanceof Error ? e.message : String(e) };
  }
}

/* ── the check helpers ── */

let current = "";
const results = new Map<string, { pass: number; fail: number }>();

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
/** `x` rebuilt with each object's keys in sorted order (toJSON applied first,
 *  arrays left in their order): no rule depends on the order a record lists
 *  its keys in, so no comparison here may either. */
const canon = (x: unknown): unknown => {
  if (Array.isArray(x)) return x.map(canon);
  if (x === null || typeof x !== "object") return x;
  const o = x as Record<string, unknown> & { toJSON?: () => unknown };
  if (typeof o.toJSON === "function") return canon(o.toJSON());
  return Object.fromEntries(Object.keys(o).sort().map((k) => [k, canon(o[k])]));
};
const bigints = (_k: string, v: unknown) => (typeof v === "bigint" ? `${v}` : v);
/** JSON for comparing two values: key order never counts. */
const json = (x: unknown) => JSON.stringify(canon(x), bigints);
/** JSON as written, for a before-and-after snapshot of one and the same object. */
const snap = (x: unknown) => JSON.stringify(x, bigints);

/* ── reading the tree ── */

const CODE_FILE = /\.(rs|ts|tsx|js|jsx|mjs|cjs|sol)$/;

function relPath(abs: string): string {
  return relative(ROOT, abs).split(sep).join("/");
}

function raw(rel: string): string {
  const p = join(ROOT, rel);
  return existsSync(p) ? readFileSync(p, "utf8") : "";
}

/** Text with a leading byte order mark dropped (JSON.parse refuses one). */
const noBom = (s: string) => (s.charCodeAt(0) === 0xfeff ? s.slice(1) : s);

/** A JSON file of the tree, parsed with any BOM forgiven; null when it is
 *  missing or does not parse. */
function readJson<T>(rel: string): T | null {
  const s = raw(rel);
  if (s === "") return null;
  try {
    return JSON.parse(noBom(s)) as T;
  } catch {
    return null;
  }
}

/** The app's IDL copy, which the account helper imports, and the IDL anchor
 *  generates from the program. */
const IDL_COPY = "src/lib/escrow/prediction_escrow.json";
const IDL_GENERATED = "target/idl/prediction_escrow.json";

/** Up to `max` paths where two parsed JSON values differ, key order aside:
 *  "path: this vs that". */
function jsonDiffs(a: unknown, b: unknown, path = "", out: string[] = [], max = 3): string[] {
  if (out.length >= max || json(a) === json(b)) return out;
  if (a !== null && b !== null && typeof a === "object" && typeof b === "object" && Array.isArray(a) === Array.isArray(b)) {
    const ra = a as Record<string, unknown>;
    const rb = b as Record<string, unknown>;
    for (const k of [...new Set([...Object.keys(ra), ...Object.keys(rb)])].sort()) jsonDiffs(ra[k], rb[k], `${path}/${k}`, out, max);
    return out;
  }
  const show = (x: unknown) => (x === undefined ? "nothing" : (json(x) ?? "").slice(0, 80));
  out.push(`${path || "/"}: ${show(a)} vs ${show(b)}`);
  return out;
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

/** Source as the retired-name search reads it: comments gone, strings kept.
 *  Rust goes through the gate's own lexer (below), as rustc reads it; other
 *  code through the shared stripper; anything else is taken as it is. */
function scanText(src: string, path: string): string {
  if (path.endsWith(".rs")) return rustStrip(src);
  return CODE_FILE.test(path) ? stripComments(src, path) : src;
}

/** A file of the tree as the retired-name search reads it (scanText). */
function readForScan(abs: string): string {
  return scanText(readFileSync(abs, "utf8"), abs);
}

function lineOf(text: string, index: number): number {
  let n = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) n += 1;
  return n;
}

/* ── Rust, read with the gate's own lexer ── */

// lib.rs, book.rs and book_vectors.rs are read for a few names and one enum,
// and §E's retired-name search reads every Rust file below its roots. They
// are split into tokens here, as rustc does, rather than through the shared
// comment stripper: block comments nest, a raw string has no escapes, '"' is
// a char and 'a a lifetime, and a `/` is only ever an operator. The names
// are then matched as tokens, so text inside a comment or a string literal
// never stands in for code; §E searches rustStrip's text, in which only the
// comments are blanked and every string stays.

interface RustToken {
  kind: "comment" | "string" | "char" | "lifetime" | "ident" | "number" | "punct";
  text: string;
  at: number;
}

/** r"…", r#"…"#, br"…", cr#"…"# and the like: no escapes inside. */
const RUST_RAW = /[bc]?r(#*)"/y;
const identStart = (c: string | undefined) => c !== undefined && /[\p{L}_]/u.test(c);
const identPart = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}_]/u.test(c);

function rustTokens(src: string): RustToken[] {
  const out: RustToken[] = [];
  let i = 0;
  const take = (kind: RustToken["kind"], end: number) => {
    const stop = Math.min(Math.max(end, i + 1), src.length);
    out.push({ kind, text: src.slice(i, stop), at: i });
    i = stop;
  };
  while (i < src.length) {
    const c = src[i];
    RUST_RAW.lastIndex = i;
    const rawString = identPart(src[i - 1]) ? null : RUST_RAW.exec(src);
    if (/\s/.test(c)) {
      i += 1;
    } else if (src.startsWith("//", i)) {
      const nl = src.indexOf("\n", i);
      take("comment", nl < 0 ? src.length : nl);
    } else if (src.startsWith("/*", i)) {
      let j = i + 2;
      for (let depth = 1; depth > 0 && j < src.length; ) {
        if (src.startsWith("/*", j)) {
          depth += 1;
          j += 2;
        } else if (src.startsWith("*/", j)) {
          depth -= 1;
          j += 2;
        } else j += 1;
      }
      take("comment", j);
    } else if (rawString !== null) {
      const fence = `"${rawString[1]}`;
      const close = src.indexOf(fence, i + rawString[0].length);
      take("string", close < 0 ? src.length : close + fence.length);
    } else if (c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') j += src[j] === "\\" ? 2 : 1;
      take("string", j + 1);
    } else if (c === "'") {
      // A char ('x', '"', '\'', '\u{2014}') ends at its closing quote; a
      // lifetime or a label ('a, 'static) is a quote and a name.
      let j = i + 1;
      if (src[j] === "\\") j = src[j + 1] === "u" && src[j + 2] === "{" ? src.indexOf("}", j) + 1 : src[j + 1] === "x" ? j + 4 : j + 2;
      else if (j < src.length) j += String.fromCodePoint(src.codePointAt(j) ?? 0).length;
      if (j > i + 1 && src[j] === "'") take("char", j + 1);
      else if (identStart(src[i + 1])) {
        j = i + 2;
        while (identPart(src[j])) j += 1;
        take("lifetime", j);
      } else take("punct", i + 1);
    } else if (identStart(c)) {
      // A raw identifier (r#type) is one name.
      let j = c === "r" && src[i + 1] === "#" && identStart(src[i + 2]) ? i + 3 : i + 1;
      while (identPart(src[j])) j += 1;
      take("ident", j);
    } else if (/[0-9]/.test(c)) {
      let j = i + 1;
      while (identPart(src[j])) j += 1;
      take("number", j);
    } else take("punct", i + 1);
  }
  return out;
}

/** Rust source with its comments blanked out, line breaks kept. */
function rustStrip(src: string): string {
  let out = "";
  let from = 0;
  for (const t of rustTokens(src)) {
    if (t.kind !== "comment") continue;
    out += src.slice(from, t.at) + t.text.replace(/[^\r\n]/g, " ");
    from = t.at + t.text.length;
  }
  return out + src.slice(from);
}

/** A Rust file of the tree as tokens, its comments dropped (none when missing). */
const rustCode = (rel: string) => rustTokens(raw(rel)).filter((t) => t.kind !== "comment");

const isPunct = (t: RustToken | undefined, chars: string) => t?.kind === "punct" && chars.includes(t.text);

/** Do these names and marks occur as consecutive tokens, outside any string
 *  or comment? */
const hasRun = (t: RustToken[], run: string[]) =>
  t.some((_, k) => run.every((w, j) => t[k + j] !== undefined && (t[k + j].kind === "ident" || t[k + j].kind === "punct") && t[k + j].text === w));

/** The id in `declare_id!("<id>")`, written with nothing between its tokens:
 *  the one form `anchor keys sync` finds and rewrites. */
function declaredId(t: RustToken[]): string | undefined {
  for (let k = 0; k + 4 < t.length; k++) {
    const run = t.slice(k, k + 5);
    const tight = run.every((x, j) => j === 0 || x.at === run[j - 1].at + run[j - 1].text.length);
    const id = /^"([1-9A-HJ-NP-Za-km-z]+)"$/.exec(run[3].kind === "string" ? run[3].text : "")?.[1];
    if (run[0].kind === "ident" && run[0].text === "declare_id" && isPunct(run[1], "!") && isPunct(run[2], "(") && isPunct(run[4], ")") && tight && id !== undefined) return id;
  }
  return undefined;
}

/** A variant's name: its first identifier once its attributes are passed. */
function variantName(part: RustToken[]): string | null {
  let k = 0;
  while (isPunct(part[k], "#")) {
    k += isPunct(part[k + 1], "!") ? 2 : 1;
    if (!isPunct(part[k], "[")) return null;
    for (let depth = 0; k < part.length; k++) {
      if (isPunct(part[k], "([{")) depth += 1;
      else if (isPunct(part[k], ")]}") && --depth === 0) break;
    }
    k += 1;
  }
  const t = part[k];
  return t?.kind === "ident" ? t.text.replace(/^r#/, "") : null;
}

/** The variant names of `enum <name>` in Rust source, in order; null when
 *  there is no such enum. Comments are gone before the enum is read;
 *  attributes (#[...]), tuple and struct payloads and `= n` discriminants are
 *  passed over, whatever strings they hold, and any visibility is allowed. */
function rustEnumVariants(src: string, name: string): string[] | null {
  const t = rustTokens(src).filter((x) => x.kind !== "comment");
  const start = t.findIndex((x, k) => x.kind === "ident" && x.text === "enum" && t[k + 1]?.kind === "ident" && t[k + 1].text === name && isPunct(t[k + 2], "{"));
  if (start < 0) return null;
  const parts: RustToken[][] = [[]];
  let depth = 0;
  for (let k = start + 3; k < t.length; k++) {
    if (isPunct(t[k], "([{")) depth += 1;
    else if (isPunct(t[k], ")]}")) {
      if (depth === 0) return parts.map(variantName).filter((v): v is string => v !== null);
      depth -= 1;
    } else if (depth === 0 && isPunct(t[k], ",")) {
      parts.push([]);
      continue;
    }
    parts[parts.length - 1].push(t[k]);
  }
  return null;
}

/* ── market builders over the port's Sim ── */

const USD = 1_000_000n;
const SH = 1_000_000n; // one share, in share units
const CLOSES_AT = 86_400n;
const lots = (n: number) => BigInt(n) * B.LOT;
/** book.rs's Kind::code: the byte a book slot keeps for each kind, 0 for an
 *  empty slot. Written here, not read from the port. */
const KIND_CODE: Readonly<Record<B.Kind, number>> = { BUY_YES: 1, BUY_NO: 2, SELL_YES: 3, SELL_NO: 4 };
/** R2's table, written here so that no expectation leans on the port's own
 *  helpers: which kinds deal in YES, which buy, which rest as bids, and a
 *  kind's place on the YES axis (its price for YES, 100 less it for NO). */
const dealsYes = (k: B.Kind) => k === "BUY_YES" || k === "SELL_YES";
const buys = (k: B.Kind) => k === "BUY_YES" || k === "BUY_NO";
const restsAsBid = (k: B.Kind) => k === "BUY_YES" || k === "SELL_NO";
const xOf = (k: B.Kind, p: number) => (dealsYes(k) ? p : 100 - p);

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
  minTrade?: bigint;
  closesAt?: bigint;
  seed?: bigint;
  seedPrice?: number;
}

/** A market opened with the config's defaults unless told otherwise: the
 *  seed is $105 at 50¢ (200 shares), R12 never binds (rate_max 1,000), and
 *  trading closes at CLOSES_AT. */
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
      minTrade: o.minTrade ?? d.minTrade,
      sideCap: o.sideCap ?? d.sideCap,
      fillCap: o.fillCap ?? d.fillCap,
      sells: o.sells ?? true,
      minSeed: d.minSeed,
      maxSeed: d.maxSeed,
      rateMax: o.rateMax ?? B.RATE_MAX_MAX,
      rateWindow: o.rateWindow ?? d.rateWindow,
      closesAt: o.closesAt ?? CLOSES_AT,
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

/** "ok", or the name of the BookError `f` throws (anything else is rethrown). */
function attempt(f: () => unknown): string {
  try {
    f();
    return "ok";
  } catch (e) {
    if (e instanceof B.BookError) return e.code;
    throw e;
  }
}

const run = (sim: B.Sim, op: B.Op): string => attempt(() => sim.run(op));

/** Does `f` throw a RangeError (a caller's bug, never a BookError)? */
function rangeError(f: () => unknown): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof RangeError;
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
  return snap({ m: sim.m, count: sim.book.count, head: sim.book.head, tail: sim.book.tail, slots: sim.book.slots });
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
/** The market's legs: each rake split alone by splitRef, summed here. */
function sumSplits(placed: B.Placed[], rates: B.Rates): B.Legs {
  let sigma = 0n;
  let author = 0n;
  let creator = 0n;
  for (const p of placed) {
    for (const f of p.fills) {
      for (const r of [f.makerRake, f.takerRake]) {
        const l = splitRef(r, rates);
        sigma += l.sigma;
        author += l.author;
        creator += l.creator;
      }
    }
  }
  return { sigma, author, creator };
}
const lockRef = (left: bigint, p: number, vBefore: bigint, rakeBps: number) => {
  const v = (left * BigInt(p)) / 100n;
  return v + RkRef(vBefore + v, rakeBps) - RkRef(vBefore, rakeBps);
};
/** R5's r for each of one order's fills of these values, in turn: Rk of the
 *  running total less Rk of the total before it. */
const running = (vs: bigint[], rake: number) => {
  let v = 0n;
  return vs.map((x) => {
    const r = RkRef(v + x, rake) - RkRef(v, rake);
    v += x;
    return r;
  });
};
/** "" when each fill's maker legs and taker legs are R5's split of that
 *  party's own rake; else the first fill that is not. */
function legsOff(placed: B.Placed[], rates: B.Rates): string {
  for (const p of placed) {
    for (const f of p.fills) {
      if (json(f.makerLegs) !== json(splitRef(f.makerRake, rates)) || json(f.takerLegs) !== json(splitRef(f.takerRake, rates))) {
        return `order ${p.id} filling order ${f.makerId}: maker legs ${json(f.makerLegs)} on ${f.makerRake}, taker legs ${json(f.takerLegs)} on ${f.takerRake}`;
      }
    }
  }
  return "";
}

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
  pulled: string;
  rested: string;
  state: { vault: string };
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
let fileSha = "";
let doc: FileDoc | null = null;
/** Did §A replay every figure of the file with no mismatch? */
let replayClean = false;

/* ══ §A ══════════════════════════════════════════════════════════════════ */

function sectionA(): void {
  head("A", "the committed shared file replays through the port");
  guard("§A", () => {
    check(resolve(DEFAULT_FILE) === resolve(join(ROOT, FILE_REL)), `the replay's default file is ${FILE_REL}`);
    const bytes = readFileSync(join(ROOT, FILE_REL));
    fileSha = createHash("sha256").update(bytes).digest("hex");
    fileText = bytes.toString("utf8");
    // The pin above is over the bytes as they are; the parse forgives a BOM.
    const parsed: unknown = JSON.parse(noBom(fileText));
    const r = replayDocument(parsed);
    replayClean = r.mismatchCount === 0;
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

  console.log("  R3's order for every kind: two adjacent checks failed together give the earlier refusal");
  // t1's order of `kind` after a setup that makes it fail exactly the checks
  // in `fail` (R3's numbers; 9 is R4's SelfTrade), on a market allowing one
  // counted action a minute: "ok" or the refusal. Each of t1's actions opens
  // a new window, so R12 binds only when 8 asks for it. `edge` picks R3.3's
  // bad price and R3.4's bad quantity (0¢ and half a lot unless given), and
  // the order's time in force.
  const R3_NAMES = ["", "TradingClosed", "FeedHalted", "PriceOutOfRange", "BadQuantity", "SellsClosed", "BelowMinimum", "NotEnoughShares", "RateLimited", "SelfTrade"];
  interface Edge {
    price?: number;
    qty?: bigint;
    tif?: B.Tif;
  }
  const r3 = (kind: B.Kind, fail: number[], edge: Edge = {}): string => {
    const f = new Set(fail);
    const s = mk({ sells: !f.has(5), rateMax: 1, rateWindow: 60 });
    run(s, { op: "cancel", key: "author", id: B.SEED_ID });
    let t = 0n;
    const tick = () => s.at((t += 60n));
    if (!buys(kind)) {
      // t1 holds 3 shares of the side it sells, minted against t2 at x 60.
      tick();
      must(s, dealsYes(kind) ? "t1" : "t2", "BUY_YES", 60, 3n * SH);
      must(s, dealsYes(kind) ? "t2" : "t1", "BUY_NO", 40, 3n * SH);
    }
    if (f.has(9)) {
      // t1's own order is the first the new one crosses.
      tick();
      must(s, "t1", restsAsBid(kind) ? "BUY_NO" : "BUY_YES", 55, 2n * SH);
    } else if (f.has(8) && buys(kind)) {
      tick();
      must(s, "t1", "BUY_YES", 10, 20n * SH, "IOC");
    }
    if (!f.has(8)) tick();
    if (f.has(2)) run(s, { op: "halt" });
    if (f.has(1)) s.at(CLOSES_AT);
    const qty = f.has(4) ? (edge.qty ?? B.LOT / 2n) : f.has(7) ? 4n * SH : f.has(6) ? SH : 2n * SH;
    return put(s, "t1", kind, f.has(3) ? (edge.price ?? 0) : f.has(6) && f.has(7) ? 20 : 50, qty, edge.tif).code;
  };
  // R3.3 at 0¢, 100¢ and 255¢; R3.4 at q 0, half a lot and MAX_QTY + LOT
  // (that one cannot also fail R3.6); every one of them as a GTC and as an
  // IOC, so an IOC path with its own order of checks shows. Every edge a
  // pair or a single check touches is run.
  const edgesOf = (fail: number[]): Edge[] => {
    const prices = fail.includes(3) ? [0, 100, 255] : [undefined];
    const qtys = fail.includes(4) ? [0n, B.LOT / 2n, ...(fail.includes(6) ? [] : [B.MAX_QTY + B.LOT])] : [undefined];
    return prices.flatMap((price) => qtys.flatMap((qty) => B.TIFS.map((tif) => ({ price, qty, tif }))));
  };
  const edgeName = (e: Edge) => [e.price !== undefined ? `${e.price}¢` : "", e.qty !== undefined ? `q ${e.qty}` : "", e.tif === "IOC" ? "IOC" : ""].filter(Boolean).join(", ");
  for (const kind of B.KINDS) {
    guard(`R3 ${kind}`, () => {
      const order = buys(kind) ? [1, 2, 3, 4, 6, 8, 9] : [1, 3, 4, 5, 6, 7, 8, 9];
      const off: string[] = [];
      let runs = 0;
      const want = (got: string, w: string, what: string) => {
        runs += 1;
        if (got !== w) off.push(`${what}: ${got}, want ${w}`);
      };
      for (const tif of B.TIFS) {
        want(r3(kind, [], { tif }), "ok", `failing nothing (${tif})`);
        // R3.2 asks only buys, R3.5 and R3.7 only sells.
        want(r3(kind, [buys(kind) ? 5 : 2], { tif }), "ok", `${buys(kind) ? "on a sells-off market" : "on a halted feed"} (${tif})`);
      }
      for (const e of edgesOf([order[0]])) want(r3(kind, [order[0]], e), R3_NAMES[order[0]], `failing R3.${order[0]} (${edgeName(e)})`);
      for (let i = 0; i + 1 < order.length; i++) {
        const [a, b] = [order[i], order[i + 1]];
        for (const e of edgesOf([a, b])) want(r3(kind, [a, b], e), R3_NAMES[a], `failing R3.${a} and R3.${b} (${edgeName(e)})`);
        for (const e of edgesOf([b])) want(r3(kind, [b], e), R3_NAMES[b], `failing R3.${b} (${edgeName(e)})`);
      }
      check(
        off.length === 0,
        `${kind}: ${order.map((n) => R3_NAMES[n]).join(" < ")}, each adjacent pair failed together giving the earlier and each check failed alone giving its own, at R3.3's edges 0¢, 100¢ and 255¢ and R3.4's q 0, half a lot and MAX_QTY + LOT, every case as a GTC and as an IOC (${runs} orders); ${buys(kind) ? "a sells-off market takes it" : "a halted feed takes it"}`,
        off.join("\n"),
      );
    });
  }
  guard("R3 pairs apart", () => {
    // Pairs the matrix above never fails at once (it pairs neighbours only),
    // each answer worked by hand, GTC and IOC alike. t1 holds 3 YES and t2 3
    // NO, minted at x 60, wherever a sell needs shares.
    const minted = (o: Mk = {}) => {
      const s = mk(o);
      must(s, "t1", "BUY_YES", 60, 3n * SH);
      must(s, "t2", "BUY_NO", 50, 3n * SH);
      return s;
    };
    const sells = (s: B.Sim, p: number, q: bigint) => B.TIFS.flatMap((tif) => [put(s, "t1", "SELL_YES", p, q, tif).code, put(s, "t2", "SELL_NO", p, q, tif).code]);
    const rows: [string, string[], string][] = [];
    // 1 with 8: t1 has spent its one action a minute at t 86,350, and at
    // closes_at itself, its window still running, trading is closed first.
    const late = mk({ rateMax: 1, rateWindow: 60 });
    late.at(86_350n);
    const spent = put(late, "t1", "BUY_YES", 10, 20n * SH, "IOC").code;
    late.at(CLOSES_AT);
    rows.push(["1 with 8 at closes_at", [spent, json(late.position("t1").window), ...B.TIFS.map((tif) => put(late, "t1", "BUY_YES", 40, 10n * SH, tif).code)], json(["ok", json({ start: 86_350n, count: 1 }), "TradingClosed", "TradingClosed"])]);
    // 1 on a market no longer open, long before closes_at: resolved for YES
    // or for NO, voided by the override, and voided by cancel_market (no
    // fill yet, so t1 holds nothing there: under $1 and over).
    for (const end of ["YES", "NO", "VOID"] as const) {
      const s = minted();
      if (end === "VOID") B.voidMarket(s.m);
      else B.resolve(s.m, end === "YES");
      rows.push([`1 on a market ended ${end}, its sells`, sells(s, 70, 3n * SH), json(Array(4).fill("TradingClosed"))]);
    }
    const voided = mk({ creator: "creator" });
    run(voided, { op: "cancel_market", key: "creator" });
    rows.push(["1 after cancel_market, sells of nothing", B.TIFS.flatMap((tif) => [put(voided, "t1", "SELL_YES", 50, SH, tif).code, put(voided, "t1", "SELL_NO", 50, 3n * SH, tif).code]), json(Array(4).fill("TradingClosed"))]);
    // 2 with 5, and 1 with 5: sells off (buys still minted the shares).
    const halted = minted({ sells: false });
    run(halted, { op: "halt" });
    rows.push(["2 with 5, its sells", sells(halted, 60, 2n * SH), json(Array(4).fill("SellsClosed"))]);
    const shut = minted({ sells: false });
    shut.at(CLOSES_AT);
    rows.push(["1 with 5, its sells", sells(shut, 60, 2n * SH), json(Array(4).fill("TradingClosed"))]);
    // 2 with 6: a buy worth 40¢ on a halted feed.
    const small = mk();
    run(small, { op: "halt" });
    rows.push(["2 with 6, buys of 40¢", B.TIFS.flatMap((tif) => [put(small, "t1", "BUY_YES", 40, SH, tif).code, put(small, "t1", "BUY_NO", 40, SH, tif).code]), json(Array(4).fill("FeedHalted"))]);
    // R3.4's accepted edge: exactly MAX_QTY at 1¢ ($10,000,000), crossing
    // nothing. The IOCs end ioc with nothing pulled, taking ids 2 and 3; the
    // GTC rests, locking $10,000,000 and its 5%.
    const big = mk();
    const edge = [put(big, "t1", "BUY_YES", 1, B.MAX_QTY, "IOC"), put(big, "t1", "BUY_NO", 1, B.MAX_QTY, "IOC"), put(big, "t1", "BUY_YES", 1, B.MAX_QTY)].map((r) => (r.placed === undefined ? r.code : json([r.placed.id, r.placed.outcome, r.placed.fills.length, r.placed.pulled, r.placed.rested, r.placed.lock])));
    rows.push(["MAX_QTY bought", edge, json([json([2n, "ioc", 0, 0n, 0n, 0n]), json([3n, "ioc", 0, 0n, 0n, 0n]), json([4n, "rest", 0, 10_500_000n * USD, B.MAX_QTY, 10_500_000n * USD])])]);
    const off = rows.filter(([, got, want]) => json(got) !== want).map(([what, got, want]) => `${what}: ${json(got)}, want ${want}`);
    check(
      off.length === 0,
      `R3's checks paired where the matrix never pairs them, GTC and IOC: at closes_at a key out of actions is TradingClosed; sells of YES and NO on a market resolved either way, voided by the override or cancelled are TradingClosed before closes_at; with sells off a sale is SellsClosed on a halted feed and TradingClosed at the close; a 40¢ buy on a halted feed is FeedHalted; and a buy of exactly MAX_QTY is accepted (ioc, or resting with its $10,500,000 lock)`,
      off.join("\n"),
    );
  });

  console.log("  R4: the cap after the cross check and before SelfTrade, for a bid taker and an ask taker");
  guard("R4", () => {
    const off: string[] = [];
    for (const [taker, maker, tp, mp, pulled, iocPulled] of [
      ["BUY_YES", "BUY_NO", 55, 45, "115.50", "57.75"],
      ["BUY_NO", "BUY_YES", 45, 55, "94.50", "47.25"],
    ] as const) {
      // fill_cap 1 and one maker crossing: one fill, and the remainder rests.
      const s = mk({ fillCap: 1 });
      must(s, "t1", maker, mp, 100n * SH);
      const p = must(s, "t2", taker, tp, 200n * SH);
      if (p.fills.length !== 1 || p.outcome !== "rest" || p.rested !== 100n * SH || p.pulled !== U(pulled)) off.push(`${taker} at fill_cap 1: ${p.fills.length} fills, ${p.outcome}, rested ${p.rested}, pulled ${p.pulled}`);
      // The same as an IOC: the cap is reached, but nothing more crosses, so
      // it ends as an IOC (ioc, not fill_cap), pulling the one fill alone.
      const si = mk({ fillCap: 1 });
      must(si, "t1", maker, mp, 100n * SH);
      const pi = must(si, "t2", taker, tp, 200n * SH, "IOC");
      if (pi.fills.length !== 1 || pi.outcome !== "ioc" || pi.rested !== 0n || pi.lock !== 0n || pi.pulled !== U(iocPulled)) off.push(`${taker} IOC at fill_cap 1: ${pi.fills.length} fills, ${pi.outcome}, rested ${pi.rested}, pulled ${pi.pulled}`);
      // The taker's next maker is its own: fill_cap when the cap comes first,
      // GTC or IOC alike.
      const go = (cap: number, tif: B.Tif) => {
        const c = mk({ fillCap: cap });
        must(c, "t1", maker, mp, 10n * SH);
        must(c, "t2", maker, mp, 10n * SH);
        const r = put(c, "t2", taker, tp, 20n * SH, tif);
        return r.placed?.outcome ?? r.code;
      };
      for (const tif of B.TIFS) {
        if (go(1, tif) !== "fill_cap" || go(2, tif) !== "SelfTrade") off.push(`${taker} ${tif} reaching its own order: ${go(1, tif)} at cap 1, ${go(2, tif)} at cap 2`);
        // Emptied by its last fill: filled, even at the cap and as an IOC.
        for (const cap of [1, 8]) {
          const c = mk({ fillCap: cap });
          must(c, "t1", maker, mp, 10n * SH);
          const r = put(c, "t2", taker, tp, 10n * SH, tif);
          if (r.placed?.outcome !== "filled" || r.placed.fills.length !== 1) off.push(`${taker} ${tif} filled by its one maker at fill_cap ${cap}: ${r.placed?.outcome ?? r.code}`);
        }
      }
    }
    check(
      off.length === 0,
      `a bid for YES and one for NO, each: at fill_cap 1 with nothing more crossing, one fill and the rest rests (the spec's $115.50, and $94.50), or as an IOC ends ioc with that one fill pulled ($57.75, and $47.25); a key's next maker its own is fill_cap at the cap and SelfTrade before it, GTC or IOC; a taker emptied by its one fill is filled, at fill_cap 1 too, GTC or IOC`,
      off.join("\n"),
    );
  });
  guard("R4 counts fills", () => {
    // fill_cap counts fills, whoever made the orders filled: at fill_cap 2,
    // one key's three orders all cross, and the taker stops after two. A 60¢
    // YES bid meets t2's NO bids at x 55, 56 and 57; a 50¢ NO bid (the seed
    // cancelled) meets t2's YES bids at x 57, 56 and 55. Worked by hand: 10
    // shares a fill at the maker's x, the taker's value at its own price
    // there and its running rake, nothing rested, the third order whole.
    const got: unknown[] = [];
    for (const tif of B.TIFS) {
      const a = mk({ fillCap: 2 });
      for (const p of [45, 44, 43]) must(a, "t2", "BUY_NO", p, 10n * SH);
      const yes = must(a, "t1", "BUY_YES", 60, 30n * SH, tif);
      const b = mk({ fillCap: 2 });
      run(b, { op: "cancel", key: "author", id: B.SEED_ID });
      for (const p of [55, 56, 57]) must(b, "t2", "BUY_YES", p, 10n * SH);
      const no = must(b, "t1", "BUY_NO", 50, 30n * SH, tif);
      for (const [p, s, third] of [
        [yes, a, 4n],
        [no, b, 2n],
      ] as const) {
        const whole = s.book.slots.find((x) => x.kind !== 0 && x.id === third)?.left ?? null;
        got.push([p.outcome, p.fills.map((f) => [f.makerId, f.maker, f.x, f.qty, f.takerValue, f.takerRake]), p.pulled, p.rested, p.lock, whole]);
      }
    }
    const yes = ["fill_cap", [[2n, "t2", 55, 10n * SH, U("5.50"), U("0.275")], [3n, "t2", 56, 10n * SH, U("5.60"), U("0.28")]], U("11.655"), 0n, 0n, 10n * SH];
    const no = ["fill_cap", [[4n, "t2", 57, 10n * SH, U("4.30"), U("0.215")], [3n, "t2", 56, 10n * SH, U("4.40"), U("0.22")]], U("9.135"), 0n, 0n, 10n * SH];
    check(
      json(got) === json([yes, no, yes, no]),
      `at fill_cap 2, one key's three crossing orders stop a taker after two fills, GTC or IOC: a YES bid takes t2's orders at x 55 and 56 ($11.655 pulled), a NO bid t2's at x 57 and 56 ($9.135), the third order left whole and nothing rested; the cap counts fills, not makers`,
      json(got),
    );
  });

  console.log("  R8: cancel's checks in order for every kind of resting order, and cancel_market's");
  for (const kind of B.KINDS) {
    guard(`R8 ${kind}`, () => {
      // t1's order of this kind rests; t2 has used its one action a minute.
      const s = mk({ rateMax: 1, rateWindow: 60 });
      if (!buys(kind)) {
        must(s, dealsYes(kind) ? "t1" : "t3", "BUY_YES", 60, 3n * SH);
        must(s, dealsYes(kind) ? "t3" : "t1", "BUY_NO", 40, 3n * SH);
      }
      s.at(60n);
      const id = must(s, "t1", kind, buys(kind) ? 40 : 70, buys(kind) ? 5n * SH : 2n * SH).id;
      const own = must(s, "t2", "BUY_YES", 30, 5n * SH).id;
      const got = [run(s, { op: "cancel", key: "t2", id }), run(s, { op: "cancel", key: "t2", id: own }), run(s, { op: "cancel", key: "t4", id })];
      s.at(120n);
      run(s, { op: "halt" });
      got.push(run(s, { op: "cancel", key: "t1", id }), run(s, { op: "cancel", key: "t4", id }), run(s, { op: "cancel", key: "t4", id: 999n }), run(s, { op: "cancel", key: "t4", id: 0n }));
      s.at(CLOSES_AT);
      got.push(run(s, { op: "cancel", key: "t4", id }), run(s, { op: "cancel", key: "t2", id: own }));
      const want = ["NotOrderOwner", "RateLimited", "NotOrderOwner", "ok", "NotResting", "NotResting", "NotResting", "TradingClosed", "TradingClosed"];
      check(
        json(got) === json(want),
        `a resting ${kind}: a rate-limited key cancelling it is NotOrderOwner, its own order RateLimited; on a halted feed its owner cancels it; then another key gets NotResting (as for an id never used, 999 or 0), and after the close TradingClosed (${got.join(", ")})`,
      );
    });
  }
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
      ok === "ok" && a === "MarketNotOpen" && b === "NotCreator" && c === "NotCreator" && d === "MarketTraded" && v.position("creator").window.count === 0,
      `cancel_market: MarketNotOpen before NotCreator before MarketTraded, and R12 never counts it (voided ${a}; open ${b}; traded ${c}, by the creator ${d})`,
    );
  });
  guard("cancel_market's void", () => {
    // Cancelled before any fill, a market is voided at once: before closes_at
    // it takes no order and no cancel, and, its orders returned by the crank
    // at once, it settles VOID alone, paying out the vault. The author
    // who did not create it may not cancel it; the creator may after the close.
    const s = mk({ creator: "creator" });
    const id = must(s, "t1", "BUY_YES", 40, 10n * SH).id;
    const byAuthor = run(s, { op: "cancel_market", key: "author" });
    const done = run(s, { op: "cancel_market", key: "creator" });
    const after = [
      put(s, "t2", "BUY_YES", 45, 10n * SH).code,
      put(s, "t2", "BUY_NO", 45, 10n * SH).code,
      run(s, { op: "cancel", key: "t1", id }),
      run(s, { op: "cancel", key: "creator", id: B.SEED_ID }),
      run(s, { op: "cancel", key: "t1", id: 999n }),
      run(s, { op: "cancel", key: "t1", id: 0n }),
    ];
    run(s, { op: "close" });
    const ends = B.ENDINGS.map((e) => attempt(() => s.settle(e)));
    const v = s.settle("VOID");
    const late = mk({ creator: "creator" });
    late.at(CLOSES_AT + 5n);
    const lateDone = run(late, { op: "cancel_market", key: "creator" });
    const lateEnds = B.ENDINGS.map((e) => attempt(() => late.settle(e)));
    const closed = Array(6).fill("TradingClosed");
    const voidOnly = ["MarketNotOpen", "MarketNotOpen", "ok"];
    check(
      byAuthor === "NotCreator" && done === "ok" && s.now < CLOSES_AT && json(after) === json(closed) && json(ends) === json(voidOnly) && v.rule === "refund" && v.total === s.vault && lateDone === "ok" && json(lateEnds) === json(voidOnly),
      `cancel_market by the author who did not create the market is NotCreator; by the creator it voids the market, which then refuses buys and cancels before closes_at (TradingClosed, for ids 999 and 0 too) and settles VOID alone (YES and NO MarketNotOpen); the creator cancels an untraded market after the close too (${byAuthor}, ${done}; ${after.join(", ")}; ${ends.join(", ")}; late ${lateDone}, ${lateEnds.join(", ")})`,
    );
  });

  console.log("  R5: the rake is cumulative per order, split per fill by the market's rates");
  // Rate shapes: the author creating (3/2/0), someone else creating (3/1/1),
  // unequal legs each way round (the creator's over the author's, and the
  // author's over Sigma's, where a leg capped by another's rate shows), and
  // totals under 500 bps and off the 100-bps grid, where rounding differs
  // from the file's 500. Each shape's three probes are worked by hand here:
  // [V, v, r, Sigma's leg, the author's, the creator's].
  type Probe = readonly [bigint, bigint, bigint, bigint, bigint, bigint];
  const shapes: readonly (readonly [string, B.Rates, bigint, readonly Probe[]])[] = [
    ["creator_is_author", B.CREATOR_IS_AUTHOR, 32n, [[0n, 1n, 1n, 1n, 0n, 0n], [1n, 1n, 0n, 0n, 0n, 0n], [0n, 20_000n, 1_000n, 600n, 400n, 0n]]],
    ["three_one_one", B.THREE_ONE_ONE, 311n, [[0n, 1n, 1n, 1n, 0n, 0n], [1n, 1n, 0n, 0n, 0n, 0n], [0n, 20_000n, 1_000n, 600n, 200n, 200n]]],
    ["legs 150/50 of 500", { rakeBps: 500, authorBps: 150, creatorBps: 50 }, 315n, [[0n, 1n, 1n, 1n, 0n, 0n], [1n, 1n, 0n, 0n, 0n, 0n], [0n, 20_000n, 1_000n, 600n, 300n, 100n]]],
    ["legs 50/150 of 500, the creator's the larger", { rakeBps: 500, authorBps: 50, creatorBps: 150 }, 515n, [[0n, 1n, 1n, 1n, 0n, 0n], [0n, 20_000n, 1_000n, 600n, 100n, 300n], [0n, 7_000n, 350n, 210n, 35n, 105n]]],
    ["legs 300/100 of 500, the author's over Sigma's", { rakeBps: 500, authorBps: 300, creatorBps: 100 }, 531n, [[0n, 1n, 1n, 1n, 0n, 0n], [0n, 20_000n, 1_000n, 200n, 600n, 200n], [0n, 7_000n, 350n, 70n, 210n, 70n]]],
    ["legs 150/50 of 300", { rakeBps: 300, authorBps: 150, creatorBps: 50 }, 303n, [[0n, 1n, 1n, 1n, 0n, 0n], [1n, 1n, 0n, 0n, 0n, 0n], [0n, 20_000n, 600n, 200n, 300n, 100n]]],
    ["a 1 bps total, all of it the author's", { rakeBps: 1, authorBps: 1, creatorBps: 0 }, 1n, [[0n, 1n, 1n, 0n, 1n, 0n], [1n, 1n, 0n, 0n, 0n, 0n], [0n, 20_000n, 2n, 0n, 2n, 0n]]],
    ["legs 150/50 of 521", { rakeBps: 521, authorBps: 150, creatorBps: 50 }, 521n, [[0n, 1n, 1n, 1n, 0n, 0n], [1n, 1n, 0n, 0n, 0n, 0n], [0n, 20_000n, 1_042n, 642n, 300n, 100n]]],
    // No author leg: the creator's still floors out of r. No Sigma leg: the
    // two floors leave a unit or two, and that remainder is Sigma's.
    ["legs 0/100 of 400, no author leg", { rakeBps: 400, authorBps: 0, creatorBps: 100 }, 401n, [[0n, 1n, 1n, 1n, 0n, 0n], [1n, 1n, 0n, 0n, 0n, 0n], [0n, 20_000n, 800n, 600n, 0n, 200n]]],
    ["legs 300/200 of 500, no Sigma leg", { rakeBps: 500, authorBps: 300, creatorBps: 200 }, 502n, [[0n, 1n, 1n, 1n, 0n, 0n], [0n, 140n, 7n, 1n, 4n, 2n], [0n, 20_000n, 1_000n, 0n, 600n, 400n]]],
  ];
  for (const [name, rates, seed, probes] of shapes) {
    guard(`R5 ${name}`, () => {
      const got = probes.map(([V, v]) => {
        const f = B.fillRake(V, v, rates);
        return [V, v, f.r, f.legs.sigma, f.legs.author, f.legs.creator];
      });
      check(json(got) === json(probes), `${name}: by hand, [V, v, r, Sigma, author, creator] is ${probes.map((p) => p.join("/")).join("; ")}`, `got ${got.map((p) => p.join("/")).join("; ")}`);
      const g = new Mix(seed);
      let fills = 0;
      let bad = "";
      for (let order = 0; order < 400 && !bad; order++) {
        let v = 0n;
        let sum = 0n;
        const n = 1 + Number(g.below(10n));
        for (let k = 0; k < n && !bad; k++) {
          // Raw values, lot-grid values and large ones.
          const pick = g.below(3n);
          const x = pick === 0n ? 1n + g.below(10_000n) : pick === 1n ? 100n * (1n + g.below(100_000n)) : 1n + g.below(10n ** 14n);
          const got = B.fillRake(v, x, rates);
          const r = RkRef(v + x, rates.rakeBps) - RkRef(v, rates.rakeBps);
          const legs = splitRef(r, rates);
          if (got.r !== r || json(got.legs) !== json(legs) || got.legs.sigma + got.legs.author + got.legs.creator !== got.r) bad = `V ${v}, v ${x}: ${got.r} ${json(got.legs)}, want ${r} ${json(legs)}`;
          // A resting buy's lock for a remainder after this much has filled.
          const left = B.LOT * (1n + g.below(100_000n));
          const p = 1 + Number(g.below(99n));
          const lock = B.lockFor(left, p, v, rates);
          if (!bad && lock !== lockRef(left, p, v, rates.rakeBps)) bad = `the lock of ${left} at ${p}¢ after V ${v}: ${lock}, want ${lockRef(left, p, v, rates.rakeBps)}`;
          sum += got.r;
          v += x;
          fills += 1;
        }
        if (!bad && sum !== RkRef(v, rates.rakeBps)) bad = `an order's fills sum to ${sum}, Rk(${v}) is ${RkRef(v, rates.rakeBps)}`;
      }
      check(bad === "", `${name}: ${fmt(fills)} fills in 400 orders: each r = Rk(V + v) − Rk(V), its legs floor the author's share and the creator's, Sigma keeping the remainder, each order's pieces sum to Rk(its total), and a resting buy's lock after each is value + Rk(V + value) − Rk(V)`, bad);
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
    // The YES taker's case and its NO mirror; the taker is t4, the author or
    // the creator by turns, so neither key is spared the rake.
    // Makers of `maker` at `mp`; the taker of `taker` at `tp` fills them and
    // rests 91 lots; then t5's `taker` order at `p2` rests 909 lots and three
    // takers of `maker` at `q2` fill it, nothing else crossing.
    const shapes = [
      { side: "YES", maker: "BUY_NO", mp: 45, taker: "BUY_YES", tp: 55, p2: 56, q2: 44 },
      { side: "NO", maker: "BUY_YES", mp: 55, taker: "BUY_NO", tp: 45, p2: 47, q2: 53 },
    ] as const;
    for (const sh of shapes) {
      for (const [label, rates, author, creator, takerKey] of [
        ["521 bps, 3/1/1-shaped", { rakeBps: 521, authorBps: 104, creatorBps: 104 }, "author", "creator", "t4"],
        ["521 bps, the author creating and taking", { rakeBps: 521, authorBps: 208, creatorBps: 0 }, "author", "author", "author"],
        ["521 bps, legs 150/50, the creator taking", { rakeBps: 521, authorBps: 150, creatorBps: 50 }, "author", "creator", "creator"],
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
        for (const k of ["t1", "t2", "t3"]) step(k, sh.maker, sh.mp, lots(303));
        const taker = step(takerKey, sh.taker, sh.tp, lots(1_000));
        const vt = value(lots(303), sh.tp);
        const wantTaker = running([vt, vt, vt], rates.rakeBps);
        const restValue = value(lots(91), sh.tp);
        const takerLock = lockRef(lots(91), sh.tp, 3n * vt, rates.rakeBps);
        step("t5", sh.taker, sh.p2, lots(909));
        const vm = value(lots(303), sh.p2);
        const wantMaker = running([vm, vm, vm], rates.rakeBps);
        const makerRakes: bigint[] = [];
        const makerLocks: string[] = [];
        ["t1", "t2", "t3"].forEach((k, j) => {
          const p = step(k, sh.maker, sh.q2, lots(303));
          makerRakes.push(p.fills.length === 1 && p.fills[0].maker === "t5" ? p.fills[0].makerRake : -1n);
          const sl = s.book.slots.find((x) => x.owner === "t5" && x.kind !== 0);
          if (j < 2) {
            const want = lockRef(lots(909 - 303 * (j + 1)), sh.p2, vm * BigInt(j + 1), rates.rakeBps);
            if (sl?.lock !== want) makerLocks.push(`after fill ${j + 1} it locks ${sl?.lock}, not ${want}`);
          } else if (sl !== undefined) makerLocks.push(`it still rests after its last fill, locking ${sl.lock}`);
        });
        const perFill = (v: bigint) => [v, v, v].map((x) => RkRef(x, rates.rakeBps));
        const takerRakes = taker.fills.map((f) => f.takerRake);
        const takerPulled = 3n * vt + wantTaker.reduce((a, b) => a + b, 0n) + takerLock;
        // Each fill's two rakes are split on their own by the market's rates.
        const legs = sumSplits(placed, rates);
        const discriminating = json(wantTaker) !== json(perFill(vt)) && json(wantMaker) !== json(perFill(vm)) && takerLock !== restValue + RkRef(restValue, rates.rakeBps);
        const fillLegs = legsOff(placed, rates);
        check(
          json(takerRakes) === json(wantTaker) &&
            taker.rested === lots(91) &&
            taker.lock === takerLock &&
            taker.pulled === takerPulled &&
            json(makerRakes) === json(wantMaker) &&
            makerLocks.length === 0 &&
            json(s.m.legs) === json(legs) &&
            fillLegs === "" &&
            discriminating &&
            r11.length === 0,
          `${sh.side} side, ${label}: the ${sh.taker} taker's fills pay ${wantTaker.join(", ")}, it rests 91 lots locking ${takerLock} and pulls ${takerPulled}; t5's ${sh.taker} maker's fills pay ${wantMaker.join(", ")}, its lock tracking Rk(V + value) − Rk(V) down to exactly 0; each fill's maker legs and taker legs are that party's rake split alone, and the market's legs their sum (rounding each fill alone, or a lock blind to V, gives other figures)`,
          `taker ${takerRakes} rested ${taker.rested} lock ${taker.lock} pulled ${taker.pulled}; maker ${makerRakes}; ${makerLocks.join("; ")}; legs ${json(s.m.legs)} want ${json(legs)}; ${fillLegs}; discriminating ${discriminating}; R11 ${r11.join("; ")}`,
        );
      }
    }
  });

  guard("R5 engine, NORMAL fills and the seed", () => {
    // R5 away from MINT, at 521 bps with legs 150/50 on a market whose author
    // did not create it. t1–t3 each hold 303 lots of one side, minted against
    // t6 at x 60. Taker side: a buy crosses their three sells (NORMAL fills),
    // its three rakes running on one V; its 391-lot remainder rests with that
    // V in its lock, and t5's MINT then fills it whole. Maker side: a 909-lot
    // buy rests and the three holders' sells fill it, the lock shrinking with
    // the running rake to exactly 0. The buyer is t4, the author or the
    // creator by turns. Then the creator's seed ($105 at 50¢: 19,960 lots at
    // this rake) is filled by NO buys of 6,651, 6,651 and 6,658 lots. Every
    // expected figure comes from RkRef, lockRef and splitRef; R11 and the
    // money are checked after every placement.
    type Run = { s: B.Sim; placed: B.Placed[] };
    const rates: B.Rates = { rakeBps: 521, authorBps: 150, creatorBps: 50 };
    const rake = rates.rakeBps;
    const off: string[] = [];
    let placements = 0;
    let discriminating = true;
    const want = (what: string, got: unknown, w: unknown) => {
      if (json(got) !== json(w)) off.push(`${what}: ${json(got)}, want ${json(w)}`);
    };
    const open = (): Run => ({ s: mk({ rates, author: "author", creator: "creator" }), placed: [] });
    const step = (c: Run, k: string, kind: B.Kind, price: number, qty: bigint): B.Placed => {
      const p = must(c.s, k, kind, price, qty);
      c.placed.push(p);
      placements += 1;
      const found = c.s.check();
      if (found.length > 0) off.push(`after ${k}'s ${kind} at ${price}¢: ${found.join("; ")}`);
      return p;
    };
    const resting = (s: B.Sim, id: bigint) => {
      const i = s.book.find(id);
      return i === null ? null : s.book.slot(i);
    };
    // The market's legs: each fill's two rakes, each split alone, summed;
    // and what every ending pays each payee (the author is not the creator
    // here, so a payee swap shows).
    const legsHold = (c: Run, what: string) => {
      const legs = sumSplits(c.placed, rates);
      want(`${what}, the market's legs`, c.s.m.legs, legs);
      want(`${what}, the legs each ending pays`, B.ENDINGS.map((e) => c.s.settle(e).legs), B.ENDINGS.map(() => legs));
      const each = legsOff(c.placed, rates);
      if (each !== "") off.push(`${what}: ${each}`);
    };
    for (const yes of [true, false]) {
      const [buy, sell, cross] = (yes ? ["BUY_YES", "SELL_YES", "BUY_NO"] : ["BUY_NO", "SELL_NO", "BUY_YES"]) as B.Kind[];
      const type = yes ? "NORMAL_YES" : "NORMAL_NO";
      const holders = (c: Run) => {
        for (const k of ["t1", "t2", "t3"]) {
          step(c, yes ? k : "t6", "BUY_YES", 60, lots(303));
          step(c, yes ? "t6" : k, "BUY_NO", 40, lots(303));
        }
      };
      for (const buyer of ["t4", "author", "creator"]) {
        const tag = `${buy} by ${buyer}`;
        // Taker side: the sells at YES 55¢ or NO 45¢, x 55 either way.
        const a = open();
        holders(a);
        const tp = yes ? 55 : 45;
        for (const k of ["t1", "t2", "t3"]) step(a, k, sell, tp, lots(303));
        const t = step(a, buyer, buy, tp, lots(1_300));
        const vt = value(lots(303), tp);
        const rk = running([vt, vt, vt], rake);
        const lock = lockRef(lots(391), tp, 3n * vt, rake);
        want(`${tag} as taker, its fills (type, value, its rake, the seller's)`, t.fills.map((f) => [f.fillType, f.takerValue, f.takerRake, f.makerRake]), rk.map((r) => [type, vt, r, 0n]));
        want(`${tag} as taker, outcome, rested, lock, pulled`, [t.outcome, t.rested, t.lock, t.pulled], ["rest", lots(391), lock, 3n * vt + rk[0] + rk[1] + rk[2] + lock]);
        const sl = resting(a.s, t.id);
        want(`${tag}, its remainder's V and lock`, [sl?.valueFilled, sl?.lock], [3n * vt, lock]);
        // t5's MINT at x 55 empties the remainder, whose rake runs on from
        // the V that the NORMAL fills left.
        const vr = value(lots(391), tp);
        const t5 = step(a, "t5", cross, 100 - tp, lots(391));
        want(`${tag}, its remainder filled by t5`, [t5.fills.map((f) => [f.makerId, f.fillType, f.makerValue, f.makerRake, f.makerLeft]), resting(a.s, t.id)], [[[t.id, "MINT", vr, RkRef(3n * vt + vr, rake) - RkRef(3n * vt, rake), 0n]], null]);
        legsHold(a, `${tag} as taker`);
        discriminating &&= json(rk) !== json([vt, vt, vt].map((v) => RkRef(v, rake))) && lock !== vr + RkRef(vr, rake);
        // Maker side: the buy rests at YES 56¢ or NO 47¢; sells at YES 44¢ or
        // NO 40¢ fill it at its own price.
        const b = open();
        holders(b);
        const mp = yes ? 56 : 47;
        const vm = value(lots(303), mp);
        const rm = running([vm, vm, vm], rake);
        const r = step(b, buyer, buy, mp, lots(909));
        const first = lockRef(lots(909), mp, 0n, rake);
        want(`${tag} resting, outcome, lock, pulled`, [r.outcome, r.lock, r.pulled], ["rest", first, first]);
        ["t1", "t2", "t3"].forEach((k, j) => {
          const p = step(b, k, sell, yes ? 44 : 40, lots(303));
          const left = lots(909 - 303 * (j + 1));
          want(`${tag} as maker, ${k}'s sell (fill, proceeds, pulled, the lock left)`, [p.fills.map((f) => [f.makerId, f.fillType, f.makerValue, f.makerRake, f.takerValue, f.takerRake]), p.proceeds, p.pulled, resting(b.s, r.id)?.lock ?? null], [[[r.id, type, vm, rm[j], vm, 0n]], vm, 0n, left > 0n ? lockRef(left, mp, vm * BigInt(j + 1), rake) : null]);
        });
        legsHold(b, `${tag} as maker`);
        discriminating &&= json(rm) !== json([vm, vm, vm].map((v) => RkRef(v, rake)));
      }
    }
    // The seed: the most whole lots whose lock fits $105 at 50¢, by the
    // seed's own formula, then NO buys of three odd sizes empty it.
    const d = open();
    const amount = 105n * USD;
    let L = (amount * 10_000n) / (BigInt(10_000 + rake) * 100n * 50n);
    while (lockRef(L * B.LOT, 50, 0n, rake) > amount) L -= 1n;
    const pieces = [6_651, 6_651, 6_658];
    want("the seed's lots, and the three pieces' sum", [resting(d.s, B.SEED_ID)?.left, resting(d.s, B.SEED_ID)?.lock, L], [L * B.LOT, lockRef(L * B.LOT, 50, 0n, rake), 19_960n]);
    const vs = pieces.map((n) => value(lots(n), 50));
    const rs = running(vs, rake);
    let v = 0n;
    let left = L * B.LOT;
    pieces.forEach((n, j) => {
      const p = step(d, ["t1", "author", "t2"][j], "BUY_NO", 50, lots(n));
      v += vs[j];
      left -= lots(n);
      want(`the seed's fill ${j + 1} (fill, the taker's pull, the seed's lock left)`, [p.fills.map((f) => [f.makerId, f.fillType, f.makerValue, f.makerRake, f.takerValue, f.takerRake]), p.pulled, resting(d.s, B.SEED_ID)?.lock ?? null], [[[B.SEED_ID, "MINT", vs[j], rs[j], vs[j], RkRef(vs[j], rake)]], vs[j] + RkRef(vs[j], rake), left > 0n ? lockRef(left, 50, v, rake) : null]);
    });
    want("the creator's rake on its seed", [d.s.position("creator").rakePaid, left], [RkRef(v, rake), 0n]);
    legsHold(d, "the seed");
    discriminating &&= json(rs) !== json(vs.map((x) => RkRef(x, rake)));
    check(
      off.length === 0 && discriminating,
      `NORMAL fills at 521 bps, legs 150/50, the author not the creator: a YES buy and a NO buy as taker across three sells and as a resting maker under three sells, by t4, the author and the creator in turn: every fill's rake runs on its order's V, the taker's 391-lot remainder rests with that V in its lock and a MINT then fills it from there, the maker's lock runs down to exactly 0, pulls and proceeds as R5 and R7 give; the seed's 19,960 lots raked the same way under NO buys of 6,651, 6,651 and 6,658 lots; each fill's legs its own rake split alone, the market's legs their sum; R11 and the money after each of ${placements} placements (a per-fill rake gives other figures here)`,
      `${off.join("\n")}${discriminating ? "" : "\nthe figures no longer tell a running rake from a per-fill one"}`,
    );
  });

  guard("R5 engine, IOC takers and V carried", () => {
    // R5's running V where the rows above never take it, at 521 bps with legs
    // 150/50 and the author not the creator; every figure worked by hand. The
    // seed ($105 at 50¢) is 19,960 lots locking 104,999,580. A piece of 3.11
    // shares is worth 1,710,500 at 55¢ (raked 89,118 alone, 89,117 on top of
    // another such), 1,399,500 at 45¢ (raked 72,914) and 1,555,000 at 50¢
    // (raked 81,016 alone, 81,015 on top). Legs [Sigma, author, creator]:
    // 89,118 splits 54,909/25,657/8,552, 89,117 54,908/25,657/8,552 and
    // 72,914 44,925/20,992/6,997. R11 and the money after every step.
    const rates: B.Rates = { rakeBps: 521, authorBps: 150, creatorBps: 50 };
    const q = lots(311);
    const off: string[] = [];
    const want = (what: string, got: unknown, w: unknown) => {
      if (json(got) !== json(w)) off.push(`${what}: ${json(got)}, want ${json(w)}`);
    };
    const open = (o: Mk = {}) => mk({ rates, author: "author", creator: "creator", ...o });
    const step = (s: B.Sim, k: string, kind: B.Kind, price: number, qty: bigint, tif: B.Tif = "GTC") => {
      const p = must(s, k, kind, price, qty, tif);
      const found = s.check();
      if (found.length > 0) off.push(`after ${k}'s ${kind} at ${price}¢: ${found.join("; ")}`);
      return p;
    };
    const rows = (p: B.Placed) => p.fills.map((f) => [f.makerId, f.maker, f.fillType, f.x, f.qty, f.makerValue, f.makerRake, f.takerValue, f.takerRake, f.makerLeft]);
    const legs = (p: B.Placed) => p.fills.map((f) => [f.makerLegs, f.takerLegs]);
    const L = (sigma: bigint, author: bigint, creator: bigint) => ({ sigma, author, creator });
    const l118 = L(54_909n, 25_657n, 8_552n);
    const l117 = L(54_908n, 25_657n, 8_552n);
    const l914 = L(44_925n, 20_992n, 6_997n);
    const none = L(0n, 0n, 0n);
    const resting = (s: B.Sim, id: bigint) => {
      const i = s.book.find(id);
      return i === null ? null : [s.book.slot(i).left, s.book.slot(i).valueFilled, s.book.slot(i).lock];
    };
    // An IOC taker across two makers: t3's YES bid at 55¢ for 6.22 takes t1's
    // and t2's NO bids at 45¢, a MINT each at x 55.
    const a = open();
    step(a, "t1", "BUY_NO", 45, q);
    step(a, "t2", "BUY_NO", 45, q);
    const ta = step(a, "t3", "BUY_YES", 55, 2n * q, "IOC");
    want("an IOC taker, its fills", rows(ta), [[2n, "t1", "MINT", 55, q, 1_399_500n, 72_914n, 1_710_500n, 89_118n, 0n], [3n, "t2", "MINT", 55, q, 1_399_500n, 72_914n, 1_710_500n, 89_117n, 0n]]);
    want("an IOC taker, each fill's maker and taker legs", legs(ta), [[l914, l118], [l914, l117]]);
    want("an IOC taker, outcome and pull, the market's legs", [ta.outcome, ta.pulled, a.m.legs], ["filled", 3_599_235n, L(199_667n, 93_298n, 31_098n)]);
    // A resting buy filled by two IOCs: t5's YES bid at 55¢ for 6.22 locks
    // 3,599,235, then t1's and t2's IOC NO bids at 45¢ take 3.11 each.
    const b = open();
    const t5 = step(b, "t5", "BUY_YES", 55, 2n * q);
    want("a resting buy, its lock", [t5.outcome, t5.lock, t5.pulled], ["rest", 3_599_235n, 3_599_235n]);
    const b1 = step(b, "t1", "BUY_NO", 45, q, "IOC");
    want("a resting buy under the first IOC", [rows(b1), legs(b1), resting(b, t5.id)], [[[2n, "t5", "MINT", 55, q, 1_710_500n, 89_118n, 1_399_500n, 72_914n, q]], [[l118, l914]], [q, 1_710_500n, 1_799_617n]]);
    const b2 = step(b, "t2", "BUY_NO", 45, q, "IOC");
    want("a resting buy under the second IOC", [rows(b2), legs(b2), resting(b, t5.id)], [[[2n, "t5", "MINT", 55, q, 1_710_500n, 89_117n, 1_399_500n, 72_914n, 0n]], [[l117, l914]], null]);
    // A taker whose fills change type: t1's 3.11 YES (minted against t2 at
    // x 60) offered at 55¢, t3's NO bid at 45¢ behind it at x 55, and t4's
    // YES bid at 55¢ for 6.22 takes both: NORMAL_YES, then MINT.
    const c = open();
    step(c, "t1", "BUY_YES", 60, q);
    step(c, "t2", "BUY_NO", 40, q);
    const sell = step(c, "t1", "SELL_YES", 55, q);
    const t3 = step(c, "t3", "BUY_NO", 45, q);
    const tc = step(c, "t4", "BUY_YES", 55, 2n * q);
    want("a taker of a sell then a buy", [rows(tc), legs(tc), tc.outcome, tc.pulled], [[[sell.id, "t1", "NORMAL_YES", 55, q, 1_710_500n, 0n, 1_710_500n, 89_118n, 0n], [t3.id, "t3", "MINT", 55, q, 1_399_500n, 72_914n, 1_710_500n, 89_117n, 0n]], [[none, l118], [l914, l117]], "filled", 3_599_235n]);
    // A taker that fills and then evicts (side_cap 1): t2's YES bid at 55¢
    // for 6.22 takes t1's NO bid at 45¢, evicts the seed (its 104,999,580
    // the creator's credit) and rests 3.11 with V 1,710,500, locking
    // 1,710,500 + 178,235 − 89,118 = 1,799,617; t3's NO bid at 45¢ then
    // empties it, raked 89,117.
    const d = open({ sideCap: 1 });
    step(d, "t1", "BUY_NO", 45, q);
    const td = step(d, "t2", "BUY_YES", 55, 2n * q);
    const ev = td.evicted;
    want("an evicting taker", [rows(td), td.outcome, ev === null ? null : [ev.id, ev.owner, ev.left, ev.lock], td.rested, td.lock, td.pulled, resting(d, td.id), d.position("creator").credit], [[[2n, "t1", "MINT", 55, q, 1_399_500n, 72_914n, 1_710_500n, 89_118n, 0n]], "rest", [1n, "creator", lots(19_960), 104_999_580n], q, 1_799_617n, 3_599_235n, [q, 1_710_500n, 1_799_617n], 104_999_580n]);
    const d3 = step(d, "t3", "BUY_NO", 45, q);
    want("its remainder filled", [rows(d3), resting(d, td.id)], [[[td.id, "t2", "MINT", 55, q, 1_710_500n, 89_117n, 1_399_500n, 72_914n, 0n]], null]);
    // Sales into the seed: t1 holds 6.22 YES (minted against t2 at x 60) and
    // sells 3.11 at 50¢ twice, NORMAL_YES each time.
    const e = open();
    step(e, "t1", "BUY_YES", 60, 2n * q);
    step(e, "t2", "BUY_NO", 40, 2n * q);
    const e1 = step(e, "t1", "SELL_YES", 50, q);
    const e1seed = resting(e, B.SEED_ID);
    const e2 = step(e, "t1", "SELL_YES", 50, q);
    want("sales into the seed", [rows(e1), e1seed, rows(e2), resting(e, B.SEED_ID), e.position("creator").rakePaid], [[[1n, "creator", "NORMAL_YES", 50, q, 1_555_000n, 81_016n, 1_555_000n, 0n, lots(19_649)]], [lots(19_649), 1_555_000n, 103_363_564n], [[1n, "creator", "NORMAL_YES", 50, q, 1_555_000n, 81_015n, 1_555_000n, 0n, lots(19_338)]], [lots(19_338), 3_110_000n, 101_727_549n], 162_031n]);
    // What comes back of a buy filled in part. Its remainder's lock is
    // value + Rk(V + value) − Rk(V), not value + Rk(value). Cancelled: t5's
    // bid above, half filled by t1's NO bid, pays back 1,799,617 (not
    // 1,799,618). The seed with 3.11 filled by t1's NO bid at 50¢ (19,649
    // lots left, V 1,555,000) holds 103,363,564, and the creator gets exactly
    // that (not 103,363,565) when it cancels it, when a 51¢ bid evicts it
    // (side_cap 1), and from the crank.
    const back = (s: B.Sim, k: string, f: () => void) => {
      const out = s.moneyOut.get(k) ?? 0n;
      const credit = s.position(k).credit;
      f();
      return [(s.moneyOut.get(k) ?? 0n) - out, s.position(k).credit - credit];
    };
    const fc = open();
    const f5 = step(fc, "t5", "BUY_YES", 55, 2n * q);
    step(fc, "t1", "BUY_NO", 45, q);
    const halfBack = back(fc, "t5", () => run(fc, { op: "cancel", key: "t5", id: f5.id }));
    const seeded = (o: Mk = {}) => {
      const s = open(o);
      const p = step(s, "t1", "BUY_NO", 50, q);
      want("the seed filled in part", [rows(p), resting(s, B.SEED_ID)], [[[1n, "creator", "MINT", 50, q, 1_555_000n, 81_016n, 1_555_000n, 81_016n, lots(19_649)]], [lots(19_649), 1_555_000n, 103_363_564n]]);
      return s;
    };
    const g = seeded();
    const cancelled = back(g, "creator", () => run(g, { op: "cancel", key: "creator", id: B.SEED_ID }));
    const h = seeded({ sideCap: 1 });
    let evicted: unknown = null;
    const evictedBack = back(h, "creator", () => {
      const p = step(h, "t2", "BUY_YES", 51, 2n * SH);
      evicted = p.evicted === null ? null : [p.outcome, p.evicted.id, p.evicted.left, p.evicted.lock];
    });
    const k = seeded();
    let cranked: unknown = null;
    const crankBack = back(k, "creator", () => {
      const done = k.run({ op: "close" });
      cranked = done.done === "closed" ? done.returned.map((r) => [r.id, r.owner, r.left, r.lock]) : null;
    });
    want("cancel, eviction and crank of a buy filled in part", [halfBack, cancelled, evicted, evictedBack, cranked, crankBack], [[1_799_617n, 0n], [103_363_564n, 0n], ["rest", 1n, lots(19_649), 103_363_564n], [0n, 103_363_564n], [[1n, "creator", lots(19_649), 103_363_564n]], [0n, 103_363_564n]]);
    check(
      off.length === 0,
      `at 521 bps, legs 150/50, the author not the creator, worked by hand: an IOC taker of two makers raked 89,118 then 89,117 (3,599,235 pulled), each fill's legs its own (the author's 25,657 and the creator's 8,552 apart) and the market's 199,667/93,298/31,098; a resting buy under two IOCs raked the same, its lock 1,799,617 then 0; a taker of a NORMAL_YES then a MINT raked 89,118 then 89,117; a taker that fills, evicts the seed and rests locks 1,799,617 with V 1,710,500, and its last piece is raked 89,117; two sales into the seed rake it 81,016 then 81,015 (its lock 101,727,549); a buy filled in part comes back at its lock, never value + Rk(value): 1,799,617 cancelled, the seed's 103,363,564 cancelled, evicted and cranked; R11 and the money after every step`,
      off.join("\n"),
    );
  });

  guard("R5 engine, fill_cap fills", () => {
    // fill_cap 32, the compiled most, twice: 521 bps with the creator's leg
    // over the author's, and 299 bps (under 500) with the author's over
    // Sigma's. Taker side: t5's YES bid at 55¢ crosses NO bids from t1–t4 at
    // 45¢, one fill each. Maker side: t5's YES bid rests at 51¢ and NO bids
    // at 49¢ fill it a piece at a time. Each runs twice: 32 pieces of odd lot
    // sizes, drawn so that restarting V at any one fill moves some rake (the
    // case proves that of itself), 8 equal pieces, where a V reset only
    // when it is a whole number of pieces shows, and 32 equal pieces whose
    // rake has a fractional part of a hundredth of a unit, so that a V read
    // as 0 for any one piece from the second on, and for that piece alone,
    // takes a unit more (the case proves that too). Each of the order's rakes is
    // R5's running figure from RkRef; the maker's lock after each piece is
    // R7's, each fill's legs its own rake's split, the market's legs their
    // sum, and R11 holds after every placement.
    const off: string[] = [];
    let placements = 0;
    const restartsShow = (vs: bigint[], rake: number) => {
      const whole = json(running(vs, rake));
      for (let k = 1; k < vs.length; k++) if (json([...running(vs.slice(0, k), rake), ...running(vs.slice(k), rake)]) === whole) return false;
      return true;
    };
    // Piece k's rake with V read as 0 for it alone, against its running rake.
    const oneOffsShow = (vs: bigint[], rake: number) => {
      let v = vs[0];
      for (let k = 1; k < vs.length; k++) {
        if (RkRef(v + vs[k], rake) - RkRef(v, rake) === RkRef(vs[k], rake)) return false;
        v += vs[k];
      }
      return true;
    };
    const makers = ["t1", "t2", "t3", "t4"];
    // The draws' seeds were picked for that: most draws leave some fill
    // where V's running rake lands on a whole unit, and a restart there
    // changes nothing.
    // The flat pieces: 331 lots at 51¢ is 1,688,100, whose rake at 521 bps is
    // 87,950.01 units; 349 lots, 1,779,900, is 53,219.01 at 299 bps.
    for (const [rates, seed, flatLots] of [
      [{ rakeBps: 521, authorBps: 50, creatorBps: 150 }, 889n, 331],
      [{ rakeBps: 299, authorBps: 200, creatorBps: 50 }, 377n, 349],
    ] as const) {
      const rake = rates.rakeBps;
      const g = new Mix(seed);
      // 250 to 749 lots: every piece is worth over $1 at 45¢ and at 49¢.
      const odd = Array.from({ length: 32 }, () => lots(250 + Number(g.below(500n))));
      const even = Array.from({ length: 8 }, () => lots(250));
      const flat = Array.from({ length: 32 }, () => lots(flatLots));
      for (const [shape, sizes] of [
        ["32 odd pieces", odd],
        ["8 equal pieces", even],
        [`32 pieces of ${flatLots} lots`, flat],
      ] as const) {
        const tag = `${rake} bps, legs ${rates.authorBps}/${rates.creatorBps}, ${shape}`;
        const total = sizes.reduce((a, b) => a + b, 0n);
        const placedOn = (s: B.Sim, placed: B.Placed[], k: string, kind: B.Kind, price: number, qty: bigint) => {
          const p = must(s, k, kind, price, qty);
          placed.push(p);
          placements += 1;
          const found = s.check();
          if (found.length > 0) off.push(`${tag}, after ${k}'s ${kind}: ${found.join("; ")}`);
          return p;
        };
        const legsHold = (s: B.Sim, placed: B.Placed[], what: string) => {
          const legs = sumSplits(placed, rates);
          if (json(s.m.legs) !== json(legs)) off.push(`${tag}, ${what}: the market's legs ${json(s.m.legs)}, want ${json(legs)}`);
          const each = legsOff(placed, rates);
          if (each !== "") off.push(`${tag}, ${what}: ${each}`);
        };
        // Taker side.
        const a = mk({ rates, author: "author", creator: "creator", fillCap: 32 });
        const aPlaced: B.Placed[] = [];
        sizes.forEach((q, j) => placedOn(a, aPlaced, makers[j % 4], "BUY_NO", 45, q));
        const t = placedOn(a, aPlaced, "t5", "BUY_YES", 55, total);
        const tv = sizes.map((q) => value(q, 55));
        const tSum = tv.reduce((x, y) => x + y, 0n);
        const tWant = running(tv, rake);
        if (t.outcome !== "filled" || t.fills.length !== sizes.length) off.push(`${tag}, the taker: ${t.outcome} after ${t.fills.length} fills`);
        if (json(t.fills.map((f) => f.takerRake)) !== json(tWant)) off.push(`${tag}, the taker's rakes ${t.fills.map((f) => f.takerRake).join(",")}, want ${tWant.join(",")}`);
        if (json(t.fills.map((f) => f.makerRake)) !== json(sizes.map((q) => RkRef(value(q, 45), rake)))) off.push(`${tag}, a maker's one rake is not Rk of its own value`);
        if (t.pulled !== tSum + RkRef(tSum, rake)) off.push(`${tag}, the taker pulled ${t.pulled}, want ${tSum + RkRef(tSum, rake)}`);
        legsHold(a, aPlaced, "taker side");
        // Maker side.
        const b = mk({ rates, author: "author", creator: "creator", fillCap: 32 });
        const bPlaced: B.Placed[] = [];
        const r = placedOn(b, bPlaced, "t5", "BUY_YES", 51, total);
        const bv = sizes.map((q) => value(q, 51));
        const bWant = running(bv, rake);
        const bGot: bigint[] = [];
        let left = total;
        let v = 0n;
        sizes.forEach((q, j) => {
          const p = placedOn(b, bPlaced, makers[j % 4], "BUY_NO", 49, q);
          bGot.push(p.fills.length === 1 && p.fills[0].makerId === r.id ? p.fills[0].makerRake : -1n);
          left -= q;
          v += bv[j];
          const i = b.book.find(r.id);
          const lock = i === null ? null : b.book.slot(i).lock;
          const want = left > 0n ? lockRef(left, 51, v, rake) : null;
          if (lock !== want) off.push(`${tag}, the maker's lock after piece ${j + 1}: ${lock}, want ${want}`);
        });
        if (json(bGot) !== json(bWant)) off.push(`${tag}, the maker's rakes ${bGot.join(",")}, want ${bWant.join(",")}`);
        legsHold(b, bPlaced, "maker side");
        if (sizes === odd && (!restartsShow(tv, rake) || !restartsShow(bv, rake))) off.push(`${tag}: the drawn sizes no longer show a V restarted at every fill`);
        if (sizes === even && json(bWant) === json([...running(bv.slice(0, 3), rake), ...running(bv.slice(3), rake)])) off.push(`${tag}: equal pieces no longer show a V reset after the third`);
        if (sizes === flat && (!oneOffsShow(bv, rake) || json(bWant) !== json([RkRef(bv[0], rake), ...Array<bigint>(31).fill(RkRef(bv[0], rake) - 1n)]))) off.push(`${tag}: the flat pieces no longer show a V read as 0 for one piece`);
      }
    }
    check(
      off.length === 0,
      `fill_cap 32 at 521 bps (the creator's leg over the author's) and at 299 bps (the author's over Sigma's), 32 odd pieces, 8 equal ones and 32 equal ones: a taker's fills and a resting maker's pieces each pay Rk of the order's running V (a V restarted at any one fill, or read as 0 for any one of the maker's pieces, would move a rake), the maker's lock tracks R7 down to exactly 0, each fill's legs are its own rake split alone, the market's legs their sum, and R11 holds after each of ${placements} placements`,
      off.join("\n"),
    );
  });

  guard("R5 price, R7 money", () => {
    // Every fill is at the maker's x, and each party's value is the fill at
    // its own price there: the resting order gets exactly its own price, and
    // a taker priced through the maker pays or receives the maker's price,
    // sells included. A sell taker is paid its proceeds in the instruction,
    // never as credit; a maker's proceeds are credit. An IOC buy pulls only
    // its fills' value and rake. A sale leaves the seller's paid_value as it
    // was.
    const base = () => {
      const s = mk();
      must(s, "t1", "BUY_YES", 60, 10n * SH);
      must(s, "t2", "BUY_NO", 40, 10n * SH);
      return s;
    };
    const paidOut = (s: B.Sim, k: string, f: () => B.Placed) => {
      const before = s.moneyOut.get(k) ?? 0n;
      const p = f();
      return { p, paid: (s.moneyOut.get(k) ?? 0n) - before };
    };
    const ny = base();
    must(ny, "t1", "SELL_YES", 60, 4n * SH);
    const a = must(ny, "t3", "BUY_YES", 65, 4n * SH);
    const nn = base();
    must(nn, "t2", "SELL_NO", 40, 4n * SH);
    const b = must(nn, "t3", "BUY_NO", 45, 4n * SH);
    const mg = base();
    must(mg, "t1", "SELL_YES", 60, 4n * SH);
    const c = paidOut(mg, "t2", () => must(mg, "t2", "SELL_NO", 35, 4n * SH));
    const st = base();
    must(st, "t4", "BUY_YES", 58, 4n * SH);
    const paidValue = st.position("t1").paidValue;
    const d = paidOut(st, "t1", () => must(st, "t1", "SELL_YES", 55, 4n * SH));
    const io = mk();
    must(io, "t2", "BUY_NO", 45, 4n * SH);
    const e = must(io, "t1", "BUY_YES", 56, 10n * SH, "IOC");
    const row = (p: B.Placed) => {
      const f = p.fills[0];
      return p.fills.length === 1 ? [f.fillType, f.x, f.makerValue, f.takerValue, p.pulled, p.proceeds] : [p.fills.length];
    };
    const got = [row(a), row(b), row(c.p), row(d.p), row(e)];
    const want = [
      ["NORMAL_YES", 60, U("2.40"), U("2.40"), U("2.52"), 0n],
      ["NORMAL_NO", 60, U("1.60"), U("1.60"), U("1.68"), 0n],
      ["MERGE", 60, U("2.40"), U("1.60"), 0n, U("1.60")],
      ["NORMAL_YES", 58, U("2.32"), U("2.32"), 0n, U("2.32")],
      ["MINT", 55, U("1.80"), U("2.20"), U("2.31"), 0n],
    ];
    const credits = [ny.position("t1").credit, nn.position("t2").credit, mg.position("t1").credit, mg.position("t2").credit, st.position("t1").credit];
    check(
      json(got) === json(want) && json(credits) === json([U("2.40"), U("1.60"), U("2.40"), 0n, 0n]) && c.paid === U("1.60") && d.paid === U("2.32") && st.position("t1").paidValue === paidValue && ny.position("t1").paidValue === U("6") && e.outcome === "ioc" && e.rested === 0n,
      `fills at the maker's x with each side at its own price: a 65¢ YES bid takes a 60¢ YES sell ($2.52 pulled), a 45¢ NO bid a 40¢ NO sell ($1.68), a 35¢ NO sell a 60¢ YES sell (MERGE: $2.40 credited to the maker, $1.60 paid to the taker), a 55¢ YES sell a 58¢ bid ($2.32 paid at once, no credit, paid_value unchanged); an IOC YES bid at 56¢ fills 4 shares at x 55 and pulls $2.31, its remainder never taken`,
      `${json(got)}; credits ${json(credits)}; paid ${c.paid} ${d.paid}`,
    );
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
    // An IOC sell of either side that fills nothing counts as any accepted
    // placement does: t1 mints YES and NO in one window (rate_max 2), then in
    // the next sells each for 99¢ IOC, crossing nothing, and is then refused.
    const d = mk({ rateMax: 2 });
    must(d, "t1", "BUY_YES", 60, 3n * SH);
    must(d, "t2", "BUY_NO", 50, 3n * SH);
    must(d, "t3", "BUY_YES", 60, 3n * SH);
    must(d, "t1", "BUY_NO", 50, 3n * SH);
    d.at(60n);
    const iocs = [put(d, "t1", "SELL_YES", 99, 2n * SH, "IOC"), put(d, "t1", "SELL_NO", 99, 2n * SH, "IOC")].map((r) => `${r.code} ${r.placed?.outcome} ${r.placed?.fills.length}`);
    const third = put(d, "t1", "BUY_YES", 10, 20n * SH, "IOC").code;
    check(
      json(iocs) === json(["ok ioc 0", "ok ioc 0"]) && json(d.position("t1").window) === json({ start: 60n, count: 2 }) && third === "RateLimited",
      `an IOC SELL_YES and an IOC SELL_NO that fill nothing are each counted: at rate_max 2 a third action in the window is RateLimited (${iocs.join(", ")}; ${third})`,
    );
    // The stored window holds for a clock earlier than its start, as for any
    // clock before its end (the chain's clock never runs back, but the app may
    // quote with a stale one): t1 acts at t 100, one action a minute, and a
    // quote at now 50 or 159 is RateLimited, at 160 accepted.
    const e = mk({ rateMax: 1, rateWindow: 60 });
    e.at(100n);
    const acted = put(e, "t1", "BUY_YES", 10, 20n * SH, "IOC").code;
    const early = [50n, 159n, 160n].map((now) => attempt(() => B.quote({ ...quoteOf(e, "t1", ord("BUY_YES", 40, 10n * SH)), now })));
    check(
      acted === "ok" && json(e.position("t1").window) === json({ start: 100n, count: 1 }) && json(early) === json(["RateLimited", "RateLimited", "ok"]),
      `a window stored at t 100 (rate_max 1, 60 s) still binds a quote made at now 50, before its start, as at 159; at 160 it has run out (${early.join(", ")})`,
    );
  });
  guard("R12 never counted", () => {
    // rate_max 2. t2's better bid evicts t1's from a full side (side_cap 2):
    // it counts for t2, not for t1. t1's withdrawal of the lock it got back
    // counts for nothing either, so t1 has one action left in its window.
    // Then the crank, the settlements and the claims count for no one.
    const s = mk({ sideCap: 2, rateMax: 2 });
    must(s, "t1", "BUY_YES", 40, 10n * SH);
    const ev = must(s, "t2", "BUY_YES", 45, 10n * SH).evicted;
    const after = [s.position("t1").window, s.position("t2").window];
    const paid = s.run({ op: "withdraw", key: "t1" });
    const t1 = s.position("t1").window;
    const next = [put(s, "t1", "BUY_YES", 10, 20n * SH, "IOC").code, put(s, "t1", "BUY_YES", 10, 20n * SH, "IOC").code];
    const windows = () => json(s.keys.map((k) => s.position(k).window));
    const before = windows();
    run(s, { op: "close" });
    const closed = windows();
    for (const e of B.ENDINGS) s.settle(e);
    const m = B.cloneMarket(s.m);
    B.resolve(m, true);
    for (const k of s.keys) B.payout(m, s.position(k));
    const one = json({ start: 0n, count: 1 });
    check(
      ev?.owner === "t1" &&
        json(after) === json([{ start: 0n, count: 1 }, { start: 0n, count: 1 }]) &&
        paid.done === "withdrew" &&
        paid.paid === U("4.20") &&
        json(t1) === one &&
        json(next) === json(["ok", "RateLimited"]) &&
        closed === before &&
        windows() === before,
      `an eviction counts for the taker and not its victim, a withdrawal never counts (the victim still has its second action, then RateLimited), and the crank, the settlements and the claims leave every window as it was (${json(after)}, ${next})`,
    );
  });
  guard("R12 every outcome, every key", () => {
    // Every accepted placement counts whatever its outcome, and takes the
    // next id even with no fill and nothing left on the book: book_full and
    // fill_cap (GTC and IOC) here, the IOC that crosses nothing above.
    const full = mk({ sideCap: 1 });
    const bf = must(full, "t1", "BUY_YES", 49, 10n * SH);
    const afterFull = must(full, "t2", "BUY_NO", 45, 10n * SH).id;
    const capped = (tif: B.Tif) => {
      const c = mk({ fillCap: 1 });
      must(c, "t2", "BUY_NO", 45, 10n * SH);
      must(c, "t3", "BUY_NO", 45, 10n * SH);
      return [must(c, "t1", "BUY_YES", 55, 20n * SH, tif), c.position("t1").window.count] as const;
    };
    const [fc, fcCount] = capped("GTC");
    const [fi, fiCount] = capped("IOC");
    const none = mk();
    const ioc = must(none, "t1", "BUY_YES", 10, 20n * SH, "IOC");
    const afterIoc = must(none, "t2", "BUY_YES", 11, 20n * SH).id;
    check(
      bf.outcome === "book_full" && bf.fills.length === 0 && bf.id === 2n && afterFull === 3n && full.position("t1").window.count === 1 &&
        fc.outcome === "fill_cap" && fcCount === 1 && fi.outcome === "fill_cap" && fiCount === 1 &&
        ioc.outcome === "ioc" && ioc.fills.length === 0 && ioc.pulled === 0n && ioc.id === 2n && afterIoc === 3n && none.position("t1").window.count === 1,
      `a book_full order with no fill, a fill_cap stop (GTC and IOC) and an IOC that fills nothing are each counted and each take an id (${bf.outcome} #${bf.id} then #${afterFull}; ${fc.outcome} ${fcCount}, ${fi.outcome} ${fiCount}; ${ioc.outcome} #${ioc.id}, pulled ${ioc.pulled}, then #${afterIoc})`,
    );
    // The author's key and the creator's are limited and counted like any
    // key's, cancels included (rate_max 2): place, cancel, then a third
    // action is RateLimited; and with two placements in, a cancel is.
    const seqs: string[] = [];
    for (const [creator, k] of [
      ["author", "author"],
      ["creator", "author"],
      ["creator", "creator"],
    ] as const) {
      const a = mk({ creator, rateMax: 2 });
      const id = must(a, k, "BUY_NO", 40, 10n * SH).id;
      seqs.push([run(a, { op: "cancel", key: k, id }), json(a.position(k).window), put(a, k, "BUY_NO", 40, 10n * SH).code].join(" "));
      const b = mk({ creator, rateMax: 2 });
      const first = must(b, k, "BUY_NO", 40, 10n * SH).id;
      must(b, k, "BUY_NO", 39, 10n * SH);
      seqs.push(run(b, { op: "cancel", key: k, id: first }));
    }
    const w2 = json({ start: 0n, count: 2 });
    const want = [`ok ${w2} RateLimited`, "RateLimited", `ok ${w2} RateLimited`, "RateLimited", `ok ${w2} RateLimited`, "RateLimited"];
    check(json(seqs) === json(want), `the author's key (opening the market or not) and the creator's: a cancel is counted, and refused at the limit, as any key's (${seqs.join("; ")})`);
    // A spent window that has run out opens a new one at the next action for
    // those keys as for t1 (rate_max 1, 60 s): an IOC at t 0, RateLimited at
    // t 59, accepted at t 60 with the window (60, 1).
    const fresh = (
      [
        ["author", "author"],
        ["creator", "author"],
        ["creator", "creator"],
        ["creator", "t1"],
      ] as const
    ).map(([creator, k]) => {
      const s = mk({ creator, rateMax: 1, rateWindow: 60 });
      const seq = [0n, 59n, 60n].map((t) => {
        s.at(t);
        return put(s, k, "BUY_YES", 10, 20n * SH, "IOC").code;
      });
      return [...seq, json(s.position(k).window)].join(" ");
    });
    const again = `ok RateLimited ok ${json({ start: 60n, count: 1 })}`;
    check(json(fresh) === json([again, again, again, again]), `the toast author's key, both the author's key and its creator's in a market another key opened, and t1's: each spent window that has run out is replaced at the next action (${fresh.join("; ")})`);
  });
  guard("R12 at rate_max 1,000", () => {
    // The compiled most: a key's thousand actions in one window are each
    // accepted and counted, its stored count reaching 1,000 (past what a
    // byte holds), and the next one is RateLimited.
    const s = mk({ rateMax: 1_000, rateWindow: 3_600 });
    let accepted = 0;
    let first = "";
    const counts: number[] = [];
    for (let i = 0; i < 1_001; i++) {
      const r = put(s, "t1", "BUY_YES", 10, 20n * SH, "IOC");
      if (r.code === "ok") accepted += 1;
      else if (first === "") first = `action ${i + 1}: ${r.code}`;
      if (i === 254 || i === 255 || i === 299 || i === 999) counts.push(s.position("t1").window.count);
    }
    check(
      accepted === 1_000 && first === "action 1001: RateLimited" && json(counts) === json([255, 256, 300, 1_000]) && s.position("t1").window.start === 0n,
      `at rate_max 1,000 a key's 1,000 actions in one window are accepted, its stored count passing 255, 256 and 300 on its way to 1,000, and its 1,001st is RateLimited (${accepted} accepted; ${first}; counts ${counts.join(", ")})`,
    );
  });

  console.log("  no key carved out of R3");
  guard("carve-out", () => {
    // Toast market: the author's key buys NO, sells NO, and cannot cross its own seed.
    const t = mk();
    const self = put(t, "author", "BUY_NO", 50, 10n * SH).code;
    const selfIoc = put(t, "author", "BUY_NO", 50, 2n * SH, "IOC").code;
    const rest = put(t, "author", "BUY_NO", 45, 10n * SH);
    const fill = must(t, "t1", "BUY_YES", 55, 10n * SH);
    const held = t.position("author").no;
    must(t, "t2", "BUY_NO", 45, 10n * SH);
    const sell = put(t, "author", "SELL_NO", 45, held);
    check(
      self === "SelfTrade" && selfIoc === "SelfTrade" && rest.code === "ok" && fill.fills.length === 1 && held === 10n * SH && sell.code === "ok" && sell.placed?.fills[0]?.fillType === "NORMAL_NO",
      `the author's key (toast case): NO crossing its own seed is SelfTrade, as an IOC too; NO at 45¢ rests and fills; it sells that NO (${self}, ${selfIoc}, ${rest.code}, holds ${held}, ${sell.code} ${sell.placed?.fills[0]?.fillType})`,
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
  guard("carve-out money", () => {
    // Buys by the author's key and by the creator's, as takers, pay R5 like any key's:
    // v + Rk(v) pulled for a first fill, that rake split by the market's
    // rates, and their positions' paid_value and rake_paid raised by it.
    const o = mk({ creator: "creator" });
    must(o, "t1", "BUY_NO", 45, 10n * SH);
    const aYes = must(o, "author", "BUY_YES", 55, 10n * SH);
    must(o, "t2", "BUY_YES", 56, 10n * SH);
    const cNo = must(o, "creator", "BUY_NO", 44, 10n * SH);
    must(o, "t3", "BUY_NO", 43, 10n * SH);
    const cYes = must(o, "creator", "BUY_YES", 57, 10n * SH);
    must(o, "t4", "BUY_YES", 58, 10n * SH);
    const aNo = must(o, "author", "BUY_NO", 42, 10n * SH);
    const t = mk();
    must(t, "t1", "BUY_NO", 45, 10n * SH);
    const tYes = must(t, "author", "BUY_YES", 55, 10n * SH);
    must(t, "t2", "BUY_YES", 56, 10n * SH);
    const tNo = must(t, "author", "BUY_NO", 44, 10n * SH);
    const rows: [string, B.Placed, B.Rates, string, string][] = [
      ["the author's YES at x 55", aYes, B.THREE_ONE_ONE, "5.50", "0.275"],
      ["the creator's NO at x 56", cNo, B.THREE_ONE_ONE, "4.40", "0.22"],
      ["the creator's YES at x 57", cYes, B.THREE_ONE_ONE, "5.70", "0.285"],
      ["the author's NO at x 58", aNo, B.THREE_ONE_ONE, "4.20", "0.21"],
      ["the toast author's YES at x 55", tYes, B.CREATOR_IS_AUTHOR, "5.50", "0.275"],
      ["the toast author's NO at x 56", tNo, B.CREATOR_IS_AUTHOR, "4.40", "0.22"],
    ];
    const off = rows.flatMap(([what, p, rates, v, r]) => {
      const f = p.fills[0];
      const ok = p.fills.length === 1 && p.outcome === "filled" && f.takerValue === U(v) && f.takerRake === U(r) && p.pulled === U(v) + U(r) && json(f.takerLegs) === json(splitRef(U(r), rates));
      return ok ? [] : [`${what}: ${p.fills.length} fills, value ${f?.takerValue}, rake ${f?.takerRake}, pulled ${p.pulled}, legs ${json(f?.takerLegs ?? null)}`];
    });
    const a = o.position("author");
    const c = o.position("creator");
    const books = [a.paidValue, a.rakePaid, c.paidValue, c.rakePaid];
    check(
      off.length === 0 && json(books) === json([U("9.70"), U("0.485"), U("10.10"), U("0.505")]) && json(tYes.fills[0]?.takerLegs) === json({ sigma: U("0.165"), author: U("0.11"), creator: 0n }),
      `buys by the author's key and by the creator's as takers, YES and NO, opened by another key or by the author: each pulls its value plus 5% (e.g. $5.50 + $0.275), the rake split by the market's rates ($0.165 + $0.11 when the author opened it), and paid_value and rake_paid rise by them ($9.70 and $0.485 for the author, $10.10 and $0.505 for the creator)`,
      `${off.join("\n")}; positions ${json(books)}`,
    );
  });
  guard("carve-out, the seed resting", () => {
    // While the seed rests, its owner's key and the author's still trade both
    // sides at any price: the toast author bids YES over 50¢ and over 95¢,
    // and sells YES, into a bid and onto the book; a creator who is not the
    // author rests NO bids beside its seed.
    const t = mk();
    must(t, "t1", "BUY_NO", 45, 10n * SH);
    must(t, "author", "BUY_YES", 55, 10n * SH);
    const bids = [put(t, "author", "BUY_YES", 60, 5n * SH), put(t, "author", "BUY_YES", 97, 5n * SH)].map((r) => r.placed?.outcome ?? r.code);
    must(t, "t2", "BUY_YES", 98, 5n * SH);
    const sold = put(t, "author", "SELL_YES", 98, 5n * SH);
    const listed = put(t, "author", "SELL_YES", 99, 5n * SH).placed?.outcome;
    const toast = t.book.find(B.SEED_ID) !== null;
    const c = mk({ creator: "creator" });
    const d = mk({ creator: "creator" });
    const rests = [put(c, "creator", "BUY_NO", 40, 10n * SH), put(c, "creator", "BUY_NO", 3, 100n * SH), put(d, "author", "BUY_YES", 60, 5n * SH), put(d, "author", "BUY_YES", 96, 5n * SH)].map((r) => r.placed?.outcome ?? r.code);
    const other = c.book.find(B.SEED_ID) !== null && d.book.find(B.SEED_ID) !== null;
    check(
      toast && other && json(bids) === json(["rest", "rest"]) && sold.placed?.fills[0]?.fillType === "NORMAL_YES" && sold.placed.outcome === "filled" && listed === "rest" && json(rests) === json(["rest", "rest", "rest", "rest"]),
      `with its seed resting, the toast author bids YES at 60¢ and 97¢ (${bids.join(", ")}), sells YES into a 98¢ bid (${sold.placed?.fills[0]?.fillType ?? sold.code}) and lists YES at 99¢ (${listed}); in a market another key opened, that creator rests NO bids at 40¢ and 3¢ beside its seed and the author YES bids at 60¢ and 96¢ (${rests.join(", ")})`,
    );
  });
  guard("carve-out, eviction", () => {
    // R6 picks its victim by level and age alone: the author's NO bid at 40¢
    // (x 60), the newest at the worst ask level, goes as a plain key's does,
    // in a market the author opened and in one another key opened. With
    // side_cap 1 it is the one ask, and t1's NO bid at 45¢ (x 55) evicts it;
    // with side_cap 2 it rests beside t2's NO bid at x 55, and t1's sale of 2
    // of its 3 YES at 58¢ evicts it. Its $4.20 lock ($4 and 5%) comes back
    // as credit; t1's bid pulls $4.725, and its sale rests whole.
    const got: string[] = [];
    const want: string[] = [];
    for (const creator of ["author", "creator"]) {
      for (const k of ["author", "t4"]) {
        const a = mk({ sideCap: 1, creator });
        const id = must(a, k, "BUY_NO", 40, 10n * SH).id;
        const c0 = a.position(k).credit;
        const p = must(a, "t1", "BUY_NO", 45, 10n * SH);
        got.push(json([creator, k, id, p.outcome, p.evicted?.id, p.evicted?.owner, p.evicted?.lock, p.pulled, a.position(k).credit - c0]));
        want.push(json([creator, k, 2n, "rest", 2n, k, U("4.20"), U("4.725"), U("4.20")]));
        const b = mk({ sideCap: 2, creator });
        must(b, "t1", "BUY_YES", 60, 3n * SH);
        must(b, "t3", "BUY_NO", 40, 3n * SH);
        must(b, "t2", "BUY_NO", 45, 10n * SH);
        const id2 = must(b, k, "BUY_NO", 40, 10n * SH).id;
        const c1 = b.position(k).credit;
        const q = must(b, "t1", "SELL_YES", 58, 2n * SH);
        got.push(json([creator, k, id2, q.outcome, q.evicted?.id, q.evicted?.owner, q.evicted?.lock, q.rested, b.position(k).credit - c1]));
        want.push(json([creator, k, 5n, "rest", 5n, k, U("4.20"), 2n * SH, U("4.20")]));
      }
    }
    // The other resting orders of those keys go the same way (side_cap 2).
    // k's YES bid at 40¢ beside the seed is the worst bid, and t1's YES bid
    // at 45¢ evicts it: $1.26 back to k, $1.4175 pulled from t1. k's YES sale
    // at 70¢ (its 2 YES minted against t2 at x 60) is the worst ask beside
    // t3's NO bid at x 55, and t4's NO bid at 35¢ (x 65) evicts it: k's 2 YES
    // come back.
    for (const [creator, k] of [
      ["author", "author"],
      ["author", "t5"],
      ["creator", "author"],
      ["creator", "creator"],
      ["creator", "t5"],
    ] as const) {
      const a = mk({ sideCap: 2, creator });
      const id = must(a, k, "BUY_YES", 40, 3n * SH).id;
      const c0 = a.position(k).credit;
      const p = must(a, "t1", "BUY_YES", 45, 3n * SH);
      got.push(json([creator, k, "bid", id, p.outcome, p.evicted?.id, p.evicted?.owner, p.evicted?.lock, p.pulled, a.position(k).credit - c0]));
      want.push(json([creator, k, "bid", 2n, "rest", 2n, k, U("1.26"), U("1.4175"), U("1.26")]));
      const b = mk({ sideCap: 2, creator });
      must(b, k, "BUY_YES", 60, 2n * SH);
      must(b, "t2", "BUY_NO", 50, 2n * SH);
      const id2 = must(b, k, "SELL_YES", 70, 2n * SH).id;
      must(b, "t3", "BUY_NO", 45, 3n * SH);
      const y0 = b.position(k).yes;
      const r = must(b, "t4", "BUY_NO", 35, 3n * SH);
      got.push(json([creator, k, "sale", id2, r.outcome, r.evicted?.id, r.evicted?.owner, r.evicted?.kind, r.evicted?.left, b.position(k).yes - y0]));
      want.push(json([creator, k, "sale", 4n, "rest", 4n, k, "SELL_YES", 2n * SH, 2n * SH]));
    }
    const off = got.filter((g, i) => g !== want[i]);
    check(
      off.length === 0,
      `the author's NO bid at the worst ask level is evicted as a plain key's is, by a better NO bid and by a better YES sale, the author opening the market or another key, its $4.20 lock credited back; and a YES bid or a YES sale at the worst level of a full side is evicted alike whoever owns it, the toast author, the author or the creator of a market another key opened, or t5 ($1.26 back, or the 2 YES)`,
      off.join("\n"),
    );
  });
  // The carve-out probes: each order planned for each of `owners` from the
  // same position (B.plan reads only), its result with the owner blanked;
  // the first order whose results differ, and the number of orders tried.
  const SYM_POSITIONS = [
    { yes: 10n * SH, no: 10n * SH, count: 0 },
    { yes: 0n, no: 0n, count: 0 },
    { yes: lots(7), no: lots(3), count: 0 },
    { yes: B.MAX_QTY, no: B.MAX_QTY, count: 0 },
    { yes: 10n * SH, no: 10n * SH, count: B.RATE_MAX_MAX },
  ];
  const symmetry = (markets: B.Sim[], owners: (s: B.Sim) => string[], prices: number[], qtys: bigint[], skip: (kind: B.Kind, price: number) => boolean = () => false) => {
    let probes = 0;
    let bad = "";
    for (const market of markets) {
      for (const pos of SYM_POSITIONS) {
        for (const kind of B.KINDS) {
          for (const price of prices) {
            if (skip(kind, price)) continue;
            for (const qty of qtys) {
              for (const tif of B.TIFS) {
                const seen = new Set<string>();
                for (const owner of owners(market)) {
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
                if (seen.size !== 1 && !bad) bad = `${owners(market).join(" vs ")}${market.m.halted ? ", halted" : ""}: ${kind} ${price}¢ × ${qty} ${tif}: ${[...seen].join(" | ")}`;
              }
            }
          }
        }
      }
    }
    return { probes, bad };
  };
  // A market with t1's, t2's and t3's orders on both sides, the seed resting
  // or cancelled, live and halted.
  const symMarkets = (creator: string, seed: boolean): B.Sim[] => {
    const s = mk({ creator, keys: [...new Set(["author", "creator", "t1", "t2", "t3", "t9"])] });
    if (!seed) run(s, { op: "cancel", key: creator, id: B.SEED_ID });
    must(s, "t1", "BUY_YES", 48, 10n * SH);
    must(s, "t2", "BUY_NO", 45, 10n * SH);
    must(s, "t3", "BUY_YES", 52, 5n * SH);
    must(s, "t3", "BUY_NO", 30, 5n * SH);
    const halted = s.clone();
    run(halted, { op: "halt" });
    return [s, halted];
  };
  guard("carve-out symmetry", () => {
    // The author's, the creator's and a plain key's orders, from the same
    // position and with no order of theirs resting, plan identically: in a
    // market someone else opened and in one the author opened, live and
    // halted, on both sides, at sizes from 3 lots to MAX_QTY.
    const markets = [...symMarkets("author", false), ...symMarkets("creator", false)];
    const { probes, bad } = symmetry(markets, () => ["author", "creator", "t9"], [0, 1, 30, 45, 52, 55, 70, 99, 100], [lots(3), lots(7), SH, 10n * SH, 10n * SH + lots(1), 2_000n * SH + lots(1), 100_000n * SH, B.MAX_QTY]);
    check(bad === "", `the author's, the creator's and a plain key's orders plan alike in ${fmt(probes)} probes (all kinds, prices 0–100¢, sizes up to MAX_QTY, either key opening, live and halted, free and rate-limited)`, bad);
  });
  guard("carve-out symmetry, the seed resting", () => {
    // The same with the creator's seed resting at x 50. An author who did not
    // open the market owns nothing on the book, so it plans as a plain key
    // does at every price from 0¢ to 100¢. Whoever owns the seed (the creator, or
    // the toast author) plans as a plain key does on every order that cannot
    // cross the seed: any bid, and any ask above x 50 (an ask at x 50 or
    // under reaches the seed, where its owner is SelfTrade).
    const every = Array.from({ length: 101 }, (_, p) => p);
    const qtys = [lots(3), SH, 10n * SH + lots(1), 100_000n * SH, B.MAX_QTY];
    const author = symmetry(symMarkets("creator", true), () => ["author", "t9"], every, qtys);
    const owner = symmetry([...symMarkets("creator", true), ...symMarkets("author", true)], (s) => [s.m.creator, "t9"], every, qtys, (kind, price) => price >= 1 && price <= 99 && (kind === "SELL_YES" ? price <= 50 : kind === "BUY_NO" && price >= 50));
    check(
      author.bad === "" && owner.bad === "",
      `with the seed resting, the author of a market another key opened plans as a plain key in ${fmt(author.probes)} probes (all kinds, every price 0–100¢, live and halted, free and rate-limited, GTC and IOC), and whoever owns the seed (a creator, or the toast author) in ${fmt(owner.probes)} probes on the orders that cannot reach its seed`,
      `${author.bad}\n${owner.bad}`.trim(),
    );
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
    // Below 500 bps the lots are estimated from the market's own rake, not
    // from 500: an estimate made at 500 falls short there, and the step-down
    // that corrects an estimate over the mark never raises one under it.
    const low = B.seedSize(U("104"), 50, d.minSeed, d.maxSeed, { rakeBps: 400, authorBps: 200, creatorBps: 0 });
    let under = low.qty === 200n * SH && low.pulled === U("104") ? "" : `$104 at 50¢ and 400 bps: ${low.qty}/${low.pulled}, want ${200n * SH}/${U("104")}`;
    const h = new Mix(400n);
    let m = 0;
    for (let k = 0; k < 2_000 && !under; k++) {
      const rake = 1 + Number(h.below(499n));
      const p = 1 + Number(h.below(99n));
      const amount = d.minSeed + h.below(d.maxSeed - d.minSeed);
      const got = B.seedSize(amount, p, d.minSeed, d.maxSeed, { rakeBps: rake, authorBps: 0, creatorBps: 0 });
      const lock = lockRef(got.qty, p, 0n, rake);
      if (got.pulled !== lock || lock > amount || lockRef(got.qty + B.LOT, p, 0n, rake) <= amount) under = `${amount} at ${p}¢ and ${rake} bps: ${got.qty}/${got.pulled}`;
      m += 1;
    }
    check(under === "", `under 500 bps as well: $104 at 50¢ and 400 bps is exactly 200 shares with all $104 taken, and ${fmt(m)} draws at rakes from 1 to 499 bps each take the most lots whose lock fits`, under);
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
  guard("seed partly filled", () => {
    // A seed that has filled in part stays an ordinary order: 50 of its 200
    // shares sold at 50¢ ($25 + $1.25) leave a $78.75 lock, which its owner's
    // cancel pays back, and which a better bid's eviction credits back.
    const fill = (s: B.Sim) => must(s, "t1", "BUY_NO", 50, 50n * SH).fills[0];
    const c = mk({ creator: "creator" });
    const f = fill(c);
    const lock = c.book.slot(c.book.find(B.SEED_ID) ?? -1).lock;
    const before = c.moneyOut.get("creator") ?? 0n;
    const cancelled = run(c, { op: "cancel", key: "creator", id: B.SEED_ID });
    const paid = (c.moneyOut.get("creator") ?? 0n) - before;
    const e = mk({ sideCap: 2 });
    fill(e);
    must(e, "t2", "BUY_YES", 52, 10n * SH);
    const credit = e.position("author").credit;
    const p = must(e, "t3", "BUY_YES", 51, 10n * SH);
    const back = e.position("author").credit - credit;
    // And once the feed halts, its owner still cancels it, paid the same.
    const h = mk({ creator: "creator" });
    fill(h);
    run(h, { op: "halt" });
    const before2 = h.moneyOut.get("creator") ?? 0n;
    const halted = run(h, { op: "cancel", key: "creator", id: B.SEED_ID });
    const paid2 = (h.moneyOut.get("creator") ?? 0n) - before2;
    check(
      f?.makerId === B.SEED_ID && f.qty === 50n * SH && lock === U("78.75") && cancelled === "ok" && paid === U("78.75") && p.outcome === "rest" && p.evicted?.id === B.SEED_ID && p.evicted.left === 150n * SH && back === U("78.75") && halted === "ok" && paid2 === U("78.75"),
      `a seed filled in part (50 of 200 shares) is cancelled by its owner, its $78.75 lock paid back, on a halted feed too, and is evicted from a full side by a better bid, the $78.75 credited back (${cancelled}, paid ${paid}; halted ${halted}, paid ${paid2}; ${p.outcome} evicting #${p.evicted?.id}, credit ${back})`,
    );
  });
  guard("seed and its owner", () => {
    // The seed's owner gets no shelter for it and no bar on it. With side_cap
    // 1, the owner's own better bid evicts the seed (the toast author's, and
    // a creator's who is not the author), the $105 lock credited back to that
    // owner. On a halted feed the creator cancels its seed: paid the whole
    // lock at once, and R12 counts the cancel.
    const evict = (creator: string) => {
      const s = mk({ sideCap: 1, creator });
      const credit = s.position(creator).credit;
      const r = put(s, creator, "BUY_YES", 51, 10n * SH);
      return { s, r, back: s.position(creator).credit - credit };
    };
    const own = ["author", "creator"].map((c) => {
      const { s, r, back } = evict(c);
      const ok = r.placed?.outcome === "rest" && r.placed.evicted?.id === B.SEED_ID && back === U("105") && s.book.find(B.SEED_ID) === null && s.book.countOf("bid") === 1;
      return ok ? "ok" : `${c}: ${r.placed?.outcome ?? r.code} evicting #${r.placed?.evicted?.id}, credited ${back}`;
    });
    const h = mk({ creator: "creator" });
    const lock = h.book.slot(h.book.find(B.SEED_ID) ?? -1).lock;
    run(h, { op: "halt" });
    const before = h.moneyOut.get("creator") ?? 0n;
    const done = run(h, { op: "cancel", key: "creator", id: B.SEED_ID });
    const paid = (h.moneyOut.get("creator") ?? 0n) - before;
    // A sale evicts it as a bid does. With side_cap 2 the seed and t3's YES
    // bid at 52¢ fill the bids; k's 3 NO, minted against t2 at x 60, offered
    // at 49¢ (x 51, $1.47), rest and push the seed out, $105 back to its
    // owner: k the toast author or a creator who is not the author, and t1
    // once the feed has halted.
    const sale = (creator: string, k: string, halt: boolean) => {
      const s = mk({ sideCap: 2, creator });
      must(s, "t2", "BUY_YES", 60, 3n * SH);
      must(s, k, "BUY_NO", 50, 3n * SH);
      must(s, "t3", "BUY_YES", 52, 2n * SH);
      if (halt) run(s, { op: "halt" });
      const credit = s.position(creator).credit;
      const r = must(s, k, "SELL_NO", 49, 3n * SH);
      return json([r.outcome, r.fills.length, r.evicted?.id, r.evicted?.owner, r.rested, s.position(creator).credit - credit, s.position(k).no]);
    };
    const sales = [sale("author", "author", false), sale("creator", "creator", false), sale("author", "t1", true)];
    const saleWant = ["author", "creator", "author"].map((o) => json(["rest", 0, 1n, o, 3n * SH, U("105"), 0n]));
    check(
      json(own) === json(["ok", "ok"]) && h.m.halted && done === "ok" && lock === U("105") && paid === lock && h.book.find(B.SEED_ID) === null && json(h.position("creator").window) === json({ start: 0n, count: 1 }) && json(sales) === json(saleWant),
      `at side_cap 1 the toast author's 51¢ bid, and a creator's who is not the author, rests evicting its own seed, $105 credited back (${own.join(", ")}); its owner's NO sale at 49¢ evicts it as well, and so does t1's on a halted feed (${sales.join("; ")}); on a halted feed the creator cancels its seed (${done}), is paid the $105 lock (${paid}) and has the cancel counted`,
    );
  });
  guard("seed's money", () => {
    // The seed is the creator's order, so its money is the creator's when the
    // author did not open the market (rates 3/1/1): the creator pays its $105
    // and owns its slot. t1's 100 NO at 50¢ fill it halfway ($50 and $2.50
    // each side); the author's 40 NO at 45¢ rest ($18.90) and the creator's
    // 40 YES at 55¢ fill them ($22 and $1.10 against $18 and $0.90). The
    // close returns the seed's $52.50. Every figure below is worked by hand:
    // each key's holdings of both sides, what its buys cost before and in
    // rake, its credit and its money in; the vault; the legs; and each key's
    // net for each ending (what it was paid, its payout and its legs, less
    // what it put in; Sigma's legs alone).
    const s = mk({ creator: "creator" });
    const opened = [s.moneyIn.get("creator"), s.moneyIn.get("author"), s.vault, s.book.slots.find((x) => x.kind !== 0 && x.id === B.SEED_ID)?.owner];
    const fills = [must(s, "t1", "BUY_NO", 50, 100n * SH), must(s, "author", "BUY_NO", 45, 40n * SH), must(s, "creator", "BUY_YES", 55, 40n * SH)].map((p) => [p.outcome, p.pulled, p.fills.map((f) => [f.makerId, f.maker, f.fillType, f.x, f.qty, f.makerValue, f.makerRake, f.takerValue, f.takerRake])]);
    run(s, { op: "close" });
    const pos = ["author", "creator", "t1"].map((k) => {
      const p = s.position(k);
      return [k, p.yes, p.no, p.paidValue, p.rakePaid, p.credit, s.moneyIn.get(k)];
    });
    const endings = B.ENDINGS.map((e) => {
      const { net, rule } = nets(s, e);
      return [e, rule, ...["author", "creator", "t1", "sigma"].map((k) => net.get(k))];
    });
    const got = json([opened, fills, pos, s.vault, s.m.legs, endings]);
    const want = json([
      [U("105"), 0n, U("105"), "creator"],
      [
        ["filled", U("52.50"), [[1n, "creator", "MINT", 50, 100n * SH, U("50"), U("2.50"), U("50"), U("2.50")]]],
        ["rest", U("18.90"), []],
        ["filled", U("23.10"), [[3n, "author", "MINT", 55, 40n * SH, U("18"), U("0.90"), U("22"), U("1.10")]]],
      ],
      [
        ["author", 0n, 40n * SH, U("18"), U("0.90"), 0n, U("18.90")],
        ["creator", 140n * SH, 0n, U("72"), U("3.60"), U("52.50"), U("128.10")],
        ["t1", 0n, 100n * SH, U("50"), U("2.50"), 0n, U("52.50")],
      ],
      U("199.50"),
      { sigma: U("4.20"), author: U("1.40"), creator: U("1.40") },
      [
        ["YES", "", U("-17.50"), U("65.80"), U("-52.50"), U("4.20")],
        ["NO", "", U("22.50"), U("-74.20"), U("47.50"), U("4.20")],
        ["VOID", "refund", U("0.50"), U("-2.20"), U("-2.50"), U("4.20")],
      ],
    ]);
    check(
      got === want,
      `in a market the author did not open, the seed's $105 is the creator's money and its slot the creator's: after t1's NO fills half of it, the author's NO bid rests and the creator's YES bid fills that, and the close, the creator holds 140 YES, paid_value $72, rake $3.60, credit $52.50 and put in $128.10; nets if YES wins the author −$17.50, the creator +$65.80, t1 −$52.50; if NO +$22.50, −$74.20, +$47.50; on the void (a refund) +$0.50, −$2.20, −$2.50; Sigma's legs $4.20 each time`,
      `got  ${got}\nwant ${want}`,
    );
  });
  guard("seed checks", () => {
    // The seed's own checks, in order: its amount within [min_seed, max_seed]
    // (max_seed 0: no cap), then its price, then a whole lot up to MAX_QTY.
    const d = B.DEFAULTS;
    const size = (amount: bigint, price: number, min: bigint = d.minSeed, max: bigint = d.maxSeed) => attempt(() => B.seedSize(amount, price, min, max, B.CREATOR_IS_AUTHOR));
    const terms = { keys: ["author"], author: "author", creator: "author", rates: B.CREATOR_IS_AUTHOR, minTrade: d.minTrade, sideCap: 64, fillCap: 8, sells: true, minSeed: d.minSeed, maxSeed: d.maxSeed, rateMax: 30, rateWindow: 60, closesAt: CLOSES_AT };
    const got = [
      size(d.minSeed - 1n, 0),
      size(d.maxSeed + 1n, 100),
      attempt(() => B.Sim.create(terms, d.minSeed - 1n, 0)),
      size(d.minSeed, 0),
      size(d.maxSeed, 100),
      size(1n, 0, 1n, 0n),
      size(1n, 50, 1n, 0n),
      size(10n ** 15n, 1, 1n, 0n),
      size(d.minSeed, 50),
      size(d.maxSeed, 50),
      size(10n ** 15n, 99, 1n, 0n),
    ];
    const want = ["SeedOutOfRange", "SeedOutOfRange", "SeedOutOfRange", "PriceOutOfRange", "PriceOutOfRange", "PriceOutOfRange", "BadQuantity", "BadQuantity", "ok", "ok", "ok"];
    check(
      json(got) === json(want),
      `the seed's amount is checked before its price, and its price before its size: an amount out of range at 0¢ or 100¢ is SeedOutOfRange (at create too), an amount in range at a bad price PriceOutOfRange, then BadQuantity under one lot or over MAX_QTY; both bounds included, max_seed 0 no cap (${got.join(", ")})`,
    );
  });

  console.log("  R6: a full side evicts the newest order at its worst level, a key's own included");
  guard("own eviction", () => {
    // Bids: the seed and t1's 40¢ fill side_cap 2, and t1's 45¢ bid evicts
    // t1's own. Asks: t2's at x 55 and t1's at x 70, and t1's NO bid at x 65
    // evicts t1's own again.
    const b = mk({ sideCap: 2 });
    must(b, "t1", "BUY_YES", 40, 10n * SH);
    const pb = must(b, "t1", "BUY_YES", 45, 10n * SH);
    const a = mk({ sideCap: 2 });
    must(a, "t2", "BUY_NO", 45, 10n * SH);
    must(a, "t1", "BUY_NO", 30, 10n * SH);
    const pa = must(a, "t1", "BUY_NO", 35, 10n * SH);
    check(
      pb.outcome === "rest" && pb.evicted?.owner === "t1" && pb.evicted.id === 2n && pa.outcome === "rest" && pa.evicted?.owner === "t1" && pa.evicted.id === 3n && b.position("t1").credit === U("4.20") && a.position("t1").credit === U("3.15"),
      `a key's better order pushes out that same key's older one, bids and asks alike, the lock coming back to it as credit (${pb.outcome} evicting ${pb.evicted?.owner}#${pb.evicted?.id}; ${pa.outcome} evicting ${pa.evicted?.owner}#${pa.evicted?.id})`,
    );
    // Every slot taken (side_cap 1: the seed's bid and one ask): the victim
    // leaves before the taker rests in its place.
    const full = mk({ sideCap: 1 });
    must(full, "t2", "BUY_NO", 45, 10n * SH);
    const r = put(full, "t1", "BUY_YES", 51, 10n * SH);
    check(
      r.placed?.outcome === "rest" && r.placed.evicted?.id === B.SEED_ID && full.book.slots.every((x) => x.kind !== 0) && full.check().length === 0,
      `with every slot of the book taken, a better bid evicts the seed and rests in its slot (${r.code} ${r.placed?.outcome}, evicting #${r.placed?.evicted?.id})`,
    );
  });
  guard("ask-side eviction", () => {
    // Asks on a full side (side_cap 2), two at the worst ask level x 60: a
    // better ask evicts the newer of them; an ask at x 60 or worse is
    // book_full. The same for a sell: t1's SELL_YES at 59¢.
    const build = () => {
      const s = mk({ sideCap: 2 });
      must(s, "t5", "BUY_YES", 60, 3n * SH);
      must(s, "t6", "BUY_NO", 50, 3n * SH);
      must(s, "t1", "BUY_NO", 40, 10n * SH);
      must(s, "t2", "BUY_NO", 40, 10n * SH);
      return s;
    };
    const better = must(build(), "t3", "BUY_NO", 41, 10n * SH);
    const sell = must(build(), "t5", "SELL_YES", 59, 3n * SH);
    const outcomes = [40, 39].map((p) => put(build(), "t3", "BUY_NO", p, 10n * SH).placed?.outcome);
    const sellSame = put(build(), "t5", "SELL_YES", 60, 3n * SH).placed?.outcome;
    check(
      better.outcome === "rest" && better.evicted?.owner === "t2" && better.evicted.id === 5n && sell.outcome === "rest" && sell.evicted?.owner === "t2" && json(outcomes) === json(["book_full", "book_full"]) && sellSame === "book_full",
      `on a full ask side, a NO bid at x 59 and a YES sell at 59¢ each evict the newer of two asks at the worst level x 60; an ask at x 60 or x 61 is book_full (${better.outcome} evicting ${better.evicted?.owner}#${better.evicted?.id}; ${sell.outcome} evicting ${sell.evicted?.owner}; ${outcomes.join(", ")}, ${sellSame})`,
    );
  });

  guard("eviction at the outermost levels", () => {
    // Each side's worst level is an ordinary one: a bid at x 1, and an ask at
    // x 99, rest on a full side (side_cap 1, the seed cancelled) and are
    // evicted by a better order of their kind.
    const at = (kind: B.Kind) => {
      const s = mk({ sideCap: 1 });
      run(s, { op: "cancel", key: "author", id: B.SEED_ID });
      const id = must(s, "t1", kind, 1, 100n * SH).id;
      const p = must(s, "t2", kind, 2, 100n * SH);
      return p.outcome === "rest" && p.evicted?.id === id ? "ok" : `${kind} at 2¢: ${p.outcome} evicting #${p.evicted?.id}`;
    };
    const got = [at("BUY_YES"), at("BUY_NO")];
    check(json(got) === json(["ok", "ok"]), `a 2¢ YES bid evicts a 1¢ one (x 1, the worst bid level) and a 2¢ NO bid a 1¢ one (x 99, the worst ask level) from a full side (${got.join(", ")})`);
  });
  guard("an IOC on a full side", () => {
    // R6 asks whether an order is an IOC before it looks at its side, so an
    // IOC ends ioc on a full side too, takes nothing more and evicts nothing,
    // though its price would evict. side_cap 1. The bids full with the seed:
    // a 51¢ YES IOC crossing nothing, and one that first fills t2's 5 NO at
    // x 55 ($2.75 and $0.1375 against $2.25 and $0.1125). The asks full with
    // t2's NO bid at x 55: a 46¢ NO IOC (x 54) crossing nothing.
    const bids = mk({ sideCap: 1 });
    const a = must(bids, "t1", "BUY_YES", 51, 10n * SH, "IOC");
    const partly = mk({ sideCap: 1 });
    must(partly, "t2", "BUY_NO", 45, 5n * SH);
    const b = must(partly, "t1", "BUY_YES", 56, 10n * SH, "IOC");
    const asks = mk({ sideCap: 1 });
    must(asks, "t2", "BUY_NO", 45, 10n * SH);
    const c = must(asks, "t1", "BUY_NO", 46, 10n * SH, "IOC");
    const row = (p: B.Placed) => [p.outcome, p.fills.map((f) => [f.makerId, f.fillType, f.x, f.qty, f.makerValue, f.makerRake, f.takerValue, f.takerRake]), p.pulled, p.rested, p.lock, p.evicted];
    const live = (s: B.Sim) => s.book.slots.filter((x) => x.kind !== 0).map((x) => x.id);
    const got = json([[a, b, c].map(row), [bids, partly, asks].map(live)]);
    const want = json([
      [
        ["ioc", [], 0n, 0n, 0n, null],
        ["ioc", [[2n, "MINT", 55, 5n * SH, U("2.25"), U("0.1125"), U("2.75"), U("0.1375")]], U("2.8875"), 0n, 0n, null],
        ["ioc", [], 0n, 0n, 0n, null],
      ],
      [[1n], [1n], [1n, 2n]],
    ]);
    check(
      got === want,
      `an IOC ends ioc on a full side, never book_full, evicting nothing: a 51¢ YES IOC over the seed's full bid side, one that fills t2's 5 NO at x 55 first ($2.8875 pulled), and a 46¢ NO IOC on a full ask side; the books keep the seed, and the seed and t2's bid`,
      `got  ${got}\nwant ${want}`,
    );
  });

  console.log("  R9: the crank returns the bids from the top level down, oldest first within each level, and then the asks likewise");
  // Bids on three levels and asks on two, two orders at a level on each
  // side, a sell among each side's.
  const crankBook = (): { s: B.Sim; ids: bigint[] } => {
    const s = mk({ keys: ["author", "t1", "t2", "t3", "t5", "t6", "t7", "t8"] });
    must(s, "t7", "BUY_YES", 70, 10n * SH);
    must(s, "t8", "BUY_NO", 30, 10n * SH);
    const ids = [
      must(s, "t1", "BUY_YES", 45, 10n * SH),
      must(s, "t2", "BUY_YES", 48, 10n * SH),
      must(s, "t8", "SELL_NO", 52, 5n * SH),
      must(s, "t3", "BUY_YES", 45, 10n * SH),
      must(s, "t5", "BUY_NO", 40, 10n * SH),
      must(s, "t7", "SELL_YES", 60, 5n * SH),
      must(s, "t6", "BUY_NO", 35, 10n * SH),
      must(s, "t2", "BUY_NO", 35, 10n * SH),
    ].map((p) => p.id);
    return { s, ids };
  };
  guard("crank order", () => {
    // The crank counts for no one.
    const { s, ids } = crankBook();
    const windows = json(s.keys.map((k) => s.position(k).window));
    const done = s.run({ op: "close" });
    const order = done.done === "closed" ? done.returned.map((r) => r.id) : [];
    // The seed is order 1, t7's bid 2 and t8's crossing NO 3, so the eight
    // above are orders 4 to 11 in turn.
    const want = [1n, 5n, 6n, 4n, 7n, 8n, 9n, 10n, 11n];
    check(
      json(ids) === json([4n, 5n, 6n, 7n, 8n, 9n, 10n, 11n]) && json(order) === json(want) && json(s.keys.map((k) => s.position(k).window)) === windows,
      `bids at x 50, 48 and 45 and asks at x 60 and 65, two at each but the seed's: returned ${order.join(", ")} (the bids best first, oldest first at a level, then the asks)`,
      `want ${want.join(", ")}; the orders were ${ids.join(", ")}`,
    );
  });
  guard("crank order, voided first", () => {
    // A market voided before its crank gives its orders back in that same
    // order. By cancel_market (no fill yet, so buys alone; cranked at once,
    // before closes_at): YES bids at 45¢, 48¢ and 45¢, then NO bids at 40¢,
    // 35¢, 35¢ and 40¢, orders 2 to 8 (x 50 the seed, 48, 45 twice; asks at
    // x 60 twice and 65 twice). By the override once closes_at has come: the
    // book above, which crosses and holds a sell on each side.
    const c = mk({ creator: "creator", keys: ["author", "creator", "t1", "t2", "t3", "t5", "t6", "t7"] });
    const ids = [
      must(c, "t1", "BUY_YES", 45, 10n * SH),
      must(c, "t2", "BUY_YES", 48, 10n * SH),
      must(c, "t3", "BUY_YES", 45, 10n * SH),
      must(c, "t5", "BUY_NO", 40, 10n * SH),
      must(c, "t6", "BUY_NO", 35, 10n * SH),
      must(c, "t2", "BUY_NO", 35, 10n * SH),
      must(c, "t7", "BUY_NO", 40, 10n * SH),
    ].map((p) => p.id);
    const voided = run(c, { op: "cancel_market", key: "creator" });
    const a = c.run({ op: "close" });
    const v = crankBook();
    v.s.at(CLOSES_AT);
    B.voidMarket(v.s.m);
    const b = v.s.run({ op: "close" });
    const order = (d: B.Done) => (d.done === "closed" ? d.returned.map((r) => r.id) : []);
    const got = json([ids, voided, c.m.status, c.now, order(a), v.ids, v.s.m.status, order(b)]);
    const want = json([[2n, 3n, 4n, 5n, 6n, 7n, 8n], "ok", "voided", 0n, [1n, 3n, 2n, 4n, 5n, 8n, 6n, 7n], [4n, 5n, 6n, 7n, 8n, 9n, 10n, 11n], "voided", [1n, 5n, 6n, 4n, 7n, 8n, 9n, 10n, 11n]]);
    check(
      got === want,
      `a market voided before its crank gives its orders back best level first, oldest first at a level, bids then asks: cancelled at t 0 and cranked at once, 1, 3, 2, 4, 5, 8, 6, 7; voided by the override at closes_at, the book above, 1, 5, 6, 4, 7, 8, 9, 10, 11`,
      `got  ${got}\nwant ${want}`,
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
    // Each key's payout worked by hand: half of its YES and NO, plus credit
    // (the author's untouched $105 seed comes back as credit at the close).
    // NORMAL_YES: t1 keeps 6 YES and is owed $2.48, t2 holds 10 NO, t3 4 YES.
    // NORMAL_NO: t1 holds 10 YES, t2 keeps 6 NO and is owed $1.64, t3 4 NO.
    // MERGE: t1 is owed $5.50 for its YES, t2 was paid $4.50 at once.
    const tables: Record<string, string>[] = [
      { author: "105", t1: "5.48", t2: "5", t3: "2" },
      { author: "105", t1: "5", t2: "4.64", t3: "2" },
      { author: "105", t1: "5.50", t2: "0", t3: "0" },
    ];
    const rules = [normal, normalNo, merge].map((s, i) => {
      run(s, { op: "close" });
      const st = s.settle("VOID");
      const halfOf = (k: string) => (s.position(k).yes + s.position(k).no) / 2n + s.position(k).credit;
      const off = Object.entries(tables[i]).filter(([k, v]) => st.payouts[s.keys.indexOf(k)] !== U(v));
      return st.rule === "half" && s.keys.every((k, j) => st.payouts[j] === halfOf(k)) && off.length === 0 && st.total === s.vault ? "half" : `${st.rule}? ${off.map(([k]) => `${k} ${st.payouts[s.keys.indexOf(k)]}`).join(" ")}`;
    });
    check(
      n1 === "NORMAL_YES" && n2 === "NORMAL_NO" && n3 === "MERGE" && rules.every((r) => r === "half"),
      `after a NORMAL_YES, a NORMAL_NO or a MERGE fill the void pays 50¢ a share plus credit, each key's figure as worked here (t1 $5.48, $5, $5.50; t2 $5, $4.64, $0; t3 $2, $2, $0; the author its $105) (${n1} ${rules[0]}, ${n2} ${rules[1]}, ${n3} ${rules[2]})`,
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
  guard("void half, small trades", () => {
    // Any NORMAL or MERGE fill flips the void, whatever its size. (a) A whole
    // exit under $1 filled as a maker: t1 buys 1.70 YES at 60¢ ($1.02,
    // against t2's NO bid for 3 at 40¢), offers all 1.70 at 55¢ ($0.935),
    // and t3's YES bid for 2 at 55¢ takes them, resting its last 0.30. (b) A
    // fill of half a share: t1 and t2 mint 2 YES and 2 NO at x 60, t3's YES
    // bid for 2 at 55¢ and t4's NO bid for 2.50 at 45¢ mint 2 more at x 55,
    // and t2 sells its 2 NO at 45¢ ($0.90, a whole exit): 0.50 fill t4's
    // remainder, and 1.50 rest. Each void after the close pays half of every
    // key's YES and NO plus its credit, worked by hand: (a) the author
    // $105, t1 $0.935 (its sale), t2 $0.85 + $0.546 (its bid's lock back),
    // t3 $0.85 + $0.17325; (b) the author $105, t1 $1, t2 $0.75, t3 $1,
    // t4 $1.25. The legs (3/2/0) and the payouts make up the vault.
    const a = mk();
    must(a, "t2", "BUY_NO", 40, 3n * SH);
    must(a, "t1", "BUY_YES", 60, lots(170));
    const exit = must(a, "t1", "SELL_YES", 55, lots(170));
    const fa = must(a, "t3", "BUY_YES", 55, 2n * SH);
    const b = mk();
    must(b, "t1", "BUY_YES", 60, 2n * SH);
    must(b, "t2", "BUY_NO", 50, 2n * SH);
    must(b, "t3", "BUY_YES", 55, 2n * SH);
    must(b, "t4", "BUY_NO", 45, lots(250));
    const fb = must(b, "t2", "SELL_NO", 45, 2n * SH);
    const settled = (s: B.Sim, keys: string[]) => {
      const transfer = s.m.anyTransfer;
      run(s, { op: "close" });
      const st = s.settle("VOID");
      return [transfer, st.rule, keys.map((k) => st.payouts[s.keys.indexOf(k)]), st.legs, st.total === s.vault ? st.total : -1n];
    };
    const got = json([
      [exit.outcome, exit.rested, fa.fills.map((f) => [f.makerId, f.fillType, f.x, f.qty, f.makerValue]), fa.rested, fa.lock],
      settled(a, ["author", "t1", "t2", "t3"]),
      [fb.fills.map((f) => [f.maker, f.fillType, f.x, f.qty, f.takerValue, f.makerRake]), fb.outcome, fb.rested, fb.proceeds],
      settled(b, ["author", "t1", "t2", "t3", "t4"]),
    ]);
    const want = json([
      ["rest", lots(170), [[4n, "NORMAL_YES", 55, lots(170), 935_000n]], lots(30), 173_250n],
      [true, "half", [U("105"), 935_000n, 1_396_000n, 1_023_250n], { sigma: 79_050n, author: 52_700n, creator: 0n }, 108_486_000n],
      [[["t4", "NORMAL_NO", 55, lots(50), 225_000n, 11_250n]], "rest", lots(150), 225_000n],
      [true, "half", [U("105"), U("1"), U("0.75"), U("1"), U("1.25")], { sigma: 126_750n, author: 84_500n, creator: 0n }, 109_211_250n],
    ]);
    check(
      got === want,
      `a fill of a resting whole exit under $1 (1.70 YES at 55¢) and a NORMAL_NO fill of half a share each set the void to half, every payout as worked by hand (the author $105, t1 $0.935, t2 $1.396, t3 $1.02325; and $105, $1, $0.75, $1, $1.25), the payouts and the legs the vault ($108.486, $109.21125)`,
      `got  ${got}\nwant ${want}`,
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
        json(f6) === json([[5n, "MINT", 55, 300n * SH, U("165"), U("8.25"), U("135"), U("6.75")]]) &&
        legsOff(p, B.CREATOR_IS_AUTHOR) === "",
      `orders 2–6 pull $231.00, $294.00, $315.00, $446.25 and $173.25, with the printed fills, rakes and T4's $225 + $11.25 lock, each fill's maker and taker legs their own rake's split (T1's $11 as $6.60 + $4.40, T2's $9 as $5.40 + $3.60)`,
      `pulled ${json(pulled)}; #3 ${json(f3)}; #5 ${json(f5)}; #6 ${json(f6)}; ${legsOff(p, B.CREATOR_IS_AUTHOR)}`,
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
        json(f.takerLegs) === json({ sigma: U("1.62"), author: U("1.08"), creator: 0n }) &&
        json(f.makerLegs) === json(B.zeroLegs()) &&
        s.vault === U("2566.20"),
      `T1 offers 100 YES at 54¢, resting, and T6 takes them: NORMAL_YES, $54 + $2.70 (legs $1.62 + $1.08, none on the sell); rake $72.70 ($43.62, $29.08); vault before the close $2,566.20`,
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
  guard("halt, no sale", () => {
    // The halt alone moves no void rule: after it a YES buy and a NO buy are
    // refused FeedHalted, nothing changes hands, and the void after the close
    // is still a refund of paid_value plus credit to every key, the legs paid
    // in full, with the worked example's void nets.
    const { s } = worked();
    run(s, { op: "halt" });
    const buys = [put(s, "t6", "BUY_YES", 50, 10n * SH).code, put(s, "t6", "BUY_NO", 50, 10n * SH).code];
    run(s, { op: "close" });
    const st = s.settle("VOID");
    const each = s.keys.filter((k, j) => st.payouts[j] !== s.position(k).paidValue + s.position(k).credit);
    const off = netsMatch(s, "VOID", { author: "23", t1: "-11", t2: "-14", t3: "-15", t4: "-16.75", t5: "-8.25", t6: "0", sigma: "42" }, "refund");
    check(
      json(buys) === json(["FeedHalted", "FeedHalted"]) && s.m.halted && !s.m.anyTransfer && each.length === 0 && json(st.legs) === json({ sigma: U("42"), author: U("28"), creator: 0n }) && st.total === s.vault && off === "",
      `a halt with no sale after it: a YES and a NO buy FeedHalted, then the void refunds paid_value plus credit to each key and pays the legs ($42.00 + $28.00): author +$23.00, T1 −$11.00, T2 −$14.00, T3 −$15.00, T4 −$16.75, T5 −$8.25`,
      `${buys}; payouts off for ${each.join(", ")}; legs ${json(st.legs)}; ${off}`,
    );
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
  guard("halt, the seed resting", () => {
    // A resting seed changes nothing on a halted feed. Every buy there, YES or
    // NO at 45¢, 50¢ or 55¢ (some would cross the seed), GTC or IOC, is
    // FeedHalted and leaves the market, the book, each position, the money
    // and the next id as they were.
    const h = mk();
    run(h, { op: "halt" });
    const state = () => snap({ m: h.m, book: h.book, pos: [...h.pos], moneyIn: [...h.moneyIn], moneyOut: [...h.moneyOut], vault: h.vault });
    const before = state();
    const refused: string[] = [];
    for (const kind of ["BUY_YES", "BUY_NO"] as const) for (const p of [45, 50, 55]) for (const tif of B.TIFS) refused.push(put(h, "t1", kind, p, 10n * SH, tif).code);
    const still = state() === before && h.m.nextId === 2n && h.book.slots.some((x) => x.kind !== 0 && x.id === B.SEED_ID);
    check(
      refused.length === 12 && refused.every((c) => c === "FeedHalted") && still,
      `on a halted feed with the seed resting, YES and NO buys at 45¢, 50¢ and 55¢, GTC and IOC alike, are FeedHalted and change nothing, the next id still 2 (${refused.join(", ")})`,
    );
    // Its sells stay open, IOCs too. t1's YES and t2's NO are minted at x 60
    // (4 each), and t3's bid for 3 NO at 45¢ rests (x 55); then the feed
    // halts. t1's IOC sale of 2 YES at 50¢ fills the seed at x 50 (NORMAL_YES:
    // $1 paid at once, the seed's rake $0.05) and t2's IOC sale of 3 NO at
    // 45¢ fills t3's bid at x 55 (NORMAL_NO: $1.35, t3's rake $0.0675). Shares
    // changed hands, so the void after the close pays half a dollar a share
    // plus credit: the author 1 YES and the seed's $103.95 back, t1 2 YES, t2
    // 1 NO, t3 3 NO; and the legs, at 3/2/0, $0.1905 and $0.127.
    const s = mk();
    must(s, "t1", "BUY_YES", 60, 4n * SH);
    must(s, "t2", "BUY_NO", 40, 4n * SH);
    must(s, "t3", "BUY_NO", 45, 3n * SH);
    run(s, { op: "halt" });
    const sales = [put(s, "t1", "SELL_YES", 50, 2n * SH, "IOC"), put(s, "t2", "SELL_NO", 45, 3n * SH, "IOC")].map((r) =>
      r.placed === undefined ? [r.code] : [r.placed.id, r.placed.outcome, r.placed.proceeds, r.placed.fills.map((f) => [f.makerId, f.maker, f.fillType, f.x, f.qty, f.makerValue, f.makerRake, f.takerValue, f.takerRake, f.makerLeft])],
    );
    const paid = ["t1", "t2"].map((k) => s.moneyOut.get(k));
    run(s, { op: "close" });
    const st = s.settle("VOID");
    const got = json([sales, paid, s.m.anyTransfer, st.rule, ["author", "t1", "t2", "t3"].map((k) => st.payouts[s.keys.indexOf(k)]), st.legs, st.total, s.vault]);
    const want = json([
      [
        [5n, "filled", U("1"), [[1n, "author", "NORMAL_YES", 50, 2n * SH, U("1"), U("0.05"), U("1"), 0n, 198n * SH]]],
        [6n, "filled", U("1.35"), [[4n, "t3", "NORMAL_NO", 55, 3n * SH, U("1.35"), U("0.0675"), U("1.35"), 0n, 0n]]],
      ],
      [U("1"), U("1.35")],
      true,
      "half",
      [U("104.95"), U("1"), U("0.50"), U("1.50")],
      { sigma: U("0.1905"), author: U("0.127"), creator: 0n },
      U("108.2675"),
      U("108.2675"),
    ]);
    check(
      got === want,
      `on a halted feed with the seed resting, an IOC sale of YES fills the seed (NORMAL_YES, $1 paid at once) and an IOC sale of NO fills a NO bid (NORMAL_NO, $1.35), and the void then pays half: the author $104.95, t1 $1, t2 $0.50, t3 $1.50, the legs $0.1905 and $0.127, $108.2675 in all, the vault`,
      `got  ${got}\nwant ${want}`,
    );
  });
}

function value(q: bigint, p: number): bigint {
  return (q * BigInt(p)) / 100n;
}

/* ══ §C ══════════════════════════════════════════════════════════════════ */

function sectionC(): void {
  head("C", "R3.6 directed: whole-balance exits under min_trade, on both sides");
  /** A market where t1 holds `n` shares of YES (or NO), minted against t2 at
   *  x 60 (each order worth at least $1 at its own limit from 2 shares up). */
  const holding = (side: "YES" | "NO", n: bigint, o: Mk = {}): B.Sim => {
    const s = mk(o);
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
    const a = [100, 0, 255].map((p) => put(no, "t1", "SELL_NO", p, 2n * SH).code);
    const b = [100, 0, 255].map((p) => put(yes, "t1", "SELL_YES", p, 2n * SH).code);
    const okNo = put(no, "t1", "SELL_NO", 40, 2n * SH).code;
    const okYes = put(yes, "t1", "SELL_YES", 45, 2n * SH).code;
    check(
      [...a, ...b].every((c) => c === "PriceOutOfRange") && okNo === "ok" && okYes === "ok",
      `a whole balance of NO or YES offered at 0¢, 100¢ or 255¢ is PriceOutOfRange, though the same sell in range is a full exit (${a}; ${b}; ${okNo}, ${okYes})`,
    );
  });
  guard("C4", () => {
    // Both sides: a whole balance offered after the close, under $1 or not,
    // GTC or IOC.
    const got = (["YES", "NO"] as const).flatMap((side) =>
      B.TIFS.flatMap((tif) =>
        [40, 60].map((p) => {
          const s = holding(side, 2n * SH);
          run(s, { op: "close" });
          const whole = s.position("t1")[side === "YES" ? "yes" : "no"];
          return put(s, "t1", side === "YES" ? "SELL_YES" : "SELL_NO", p, whole, tif).code;
        }),
      ),
    );
    check(got.length === 8 && got.every((c) => c === "TradingClosed"), `a whole balance of YES, or of NO, offered after the close is TradingClosed, under $1 or not, GTC or IOC (${got})`);
  });
  guard("C5", () => {
    // Both sides: t1 buys MAX_QTY of a side twice, t2 the other side.
    const got = (["YES", "NO"] as const).map((side) => {
      const s = mk();
      for (let i = 0; i < 2; i++) {
        if (side === "YES") {
          must(s, "t1", "BUY_YES", 1, B.MAX_QTY);
          must(s, "t2", "BUY_NO", 99, B.MAX_QTY);
        } else {
          must(s, "t2", "BUY_YES", 99, B.MAX_QTY);
          must(s, "t1", "BUY_NO", 1, B.MAX_QTY);
        }
      }
      const free = s.position("t1")[side === "YES" ? "yes" : "no"];
      return { free, code: B.TIFS.map((tif) => put(s, "t1", side === "YES" ? "SELL_YES" : "SELL_NO", 50, free, tif).code).join(" ") };
    });
    check(
      got.every((g) => g.free > B.MAX_QTY && g.code === "BadQuantity BadQuantity"),
      `a whole balance of YES, or of NO, over MAX_QTY is BadQuantity, GTC or IOC (${got.map((g) => `${fmt(g.free / SH)} shares ${g.code}`).join("; ")})`,
    );
  });
  const sellOf = (side: "YES" | "NO"): B.Kind => (side === "YES" ? "SELL_YES" : "SELL_NO");
  const freeOf = (s: B.Sim, side: "YES" | "NO") => s.position("t1")[side === "YES" ? "yes" : "no"];
  guard("C6", () => {
    // The key's resting sell on the opposite side, and its own bids and asks,
    // do not block: t1 holds 3 YES and 3 NO, lists 2 of one side, rests a bid
    // for YES and one for NO, and exits the other side whole for 90¢.
    const got = (["YES", "NO"] as const).map((exit) => {
      const s = mk();
      must(s, "t1", "BUY_YES", 60, 3n * SH);
      must(s, "t2", "BUY_NO", 50, 3n * SH);
      must(s, "t3", "BUY_YES", 60, 3n * SH);
      must(s, "t1", "BUY_NO", 50, 3n * SH);
      must(s, "t1", sellOf(exit === "YES" ? "NO" : "YES"), 80, 2n * SH);
      must(s, "t1", "BUY_YES", 10, 20n * SH);
      must(s, "t1", "BUY_NO", 10, 20n * SH);
      return put(s, "t1", sellOf(exit), 30, 3n * SH).code;
    });
    check(json(got) === json(["ok", "ok"]), `a whole-YES exit under $1 is a full exit while the key's SELL_NO and its own bids and asks rest, and a whole-NO exit while its SELL_YES and its buys rest (${got})`);
  });
  guard("C7", () => {
    // The key's resting sell as its oldest, middle or newest resting order,
    // its others a bid for YES and one for NO: R3.6 sees it wherever it stands.
    const got = (["YES", "NO"] as const).flatMap((side) =>
      [0, 1, 2].map((before) => {
        const s = holding(side, 4n * SH);
        const buys: B.Kind[] = ["BUY_YES", "BUY_NO"];
        for (const k of buys.slice(0, before)) must(s, "t1", k, 10, 20n * SH);
        must(s, "t1", sellOf(side), 90, 2n * SH);
        for (const k of buys.slice(before)) must(s, "t1", k, 10, 20n * SH);
        return put(s, "t1", sellOf(side), 40, freeOf(s, side)).code;
      }),
    );
    check(got.every((c) => c === "BelowMinimum"), `the key's resting sell blocks a whole-balance exit under $1 as the oldest, the middle or the newest of the key's own resting orders, on both sides (${got})`);
  });
  guard("C8", () => {
    // The key's resting sell priced below the exit's price blocks it, as one
    // priced above does.
    const got = (["YES", "NO"] as const).flatMap((side) =>
      [35, 90].map((p) => {
        const s = holding(side, 4n * SH);
        run(s, { op: "cancel", key: "author", id: B.SEED_ID });
        must(s, "t1", sellOf(side), p, 3n * SH);
        return put(s, "t1", sellOf(side), 40, freeOf(s, side)).code;
      }),
    );
    check(got.every((c) => c === "BelowMinimum"), `the key's resting sell at 35¢ blocks a whole-balance exit at 40¢ under $1, as one at 90¢ does, on both sides (${got})`);
  });
  guard("C9", () => {
    // Two of the key's sells rest on a full side (side_cap 3) and another
    // key's better order evicts the worse: the other still blocks a whole-
    // balance exit under $1 (a count lowered twice would let it through), and
    // once the key cancels it the exit goes.
    const got = (["YES", "NO"] as const).map((side) => {
      const s = holding(side, 4n * SH, { sideCap: 3 });
      const keep = must(s, "t1", sellOf(side), 80, lots(150));
      const gone = must(s, "t1", sellOf(side), 90, lots(120));
      if (side === "YES") must(s, "t2", "BUY_NO", 30, 10n * SH);
      const ev = must(s, "t3", side === "YES" ? "BUY_NO" : "BUY_YES", 15, 10n * SH).evicted;
      return [ev?.id === gone.id, put(s, "t1", sellOf(side), 30, freeOf(s, side)).code, run(s, { op: "cancel", key: "t1", id: keep.id }), put(s, "t1", sellOf(side), 20, freeOf(s, side)).code];
    });
    check(
      json(got) === json([[true, "BelowMinimum", "ok", "ok"], [true, "BelowMinimum", "ok", "ok"]]),
      `one of the key's two resting sells evicted: the whole-balance exit under $1 stays BelowMinimum while the other rests, and goes once it is cancelled, on both sides (${json(got)})`,
    );
  });
  guard("C10", () => {
    // R3.5 is checked before R3.6 exempts anything: with sells off, a whole
    // balance is SellsClosed at any value.
    const got = (["YES", "NO"] as const).flatMap((side) => {
      const s = holding(side, 2n * SH, { sells: false });
      return B.TIFS.flatMap((tif) => [30, 70].map((p) => put(s, "t1", sellOf(side), p, 2n * SH, tif).code));
    });
    check(got.length === 8 && got.every((c) => c === "SellsClosed"), `with sells switched off, an exit of all of a key's YES, or of all its NO, offered for 60¢ or for $1.40 is SellsClosed, GTC or IOC (${got})`);
  });
  guard("C11", () => {
    // Another key's sell of the same kind rests in a lower slot than the key's
    // own, which sits past the first side_cap slots (side_cap 2): R3.6 reads
    // every slot, by owner, not the first sell of the kind nor half the book.
    const got = (["YES", "NO"] as const).map((side) => {
      const s = mk({ sideCap: 2 });
      if (side === "NO") run(s, { op: "cancel", key: "author", id: B.SEED_ID });
      // t1, then t3, holds 3 shares of the side, minted at x 60.
      for (const [k, partner] of [["t1", "t2"], ["t3", "t4"]]) {
        must(s, side === "YES" ? k : partner, "BUY_YES", 60, 3n * SH);
        must(s, side === "YES" ? partner : k, "BUY_NO", 50, 3n * SH);
      }
      must(s, "t3", sellOf(side), 90, 2n * SH);
      if (side === "NO") must(s, "t5", "BUY_NO", 30, 10n * SH);
      must(s, "t1", sellOf(side), 80, 2n * SH);
      const slots = [s.book.slots.findIndex((x) => x.owner === "t3" && x.kind === KIND_CODE[sellOf(side)]), s.book.slots.findIndex((x) => x.owner === "t1" && x.kind === KIND_CODE[sellOf(side)])];
      return [...slots, put(s, "t1", sellOf(side), 40, freeOf(s, side)).code];
    });
    check(
      got.every(([a, b, c]) => typeof a === "number" && typeof b === "number" && a < b && b >= 2 && c === "BelowMinimum"),
      `the key's resting sell, past the first side_cap slots and behind another key's sell of that kind in a lower slot, still blocks its whole-balance exit under $1, on both sides (slots and results ${json(got)})`,
    );
  });
  guard("C11, the last slot", () => {
    // side_cap 64: 128 slots, filled by t5's bids and t6's asks, then t3's
    // sell of the kind in slot 126 and t1's in slot 127, the very last. A
    // read of R3.6 that stops short of any slot misses t1's.
    const got = (["YES", "NO"] as const).map((side) => {
      const s = mk({ sideCap: 64 });
      for (const [k, partner] of [["t1", "t2"], ["t3", "t4"]]) {
        must(s, side === "YES" ? k : partner, "BUY_YES", 60, 3n * SH);
        must(s, side === "YES" ? partner : k, "BUY_NO", 50, 3n * SH);
      }
      // The bids hold the seed and these, the asks these; the two sells
      // then take the last two slots of their side.
      const [bids, asks] = side === "YES" ? [63, 62] : [61, 64];
      for (let i = 0; i < bids; i++) must(s, "t5", "BUY_YES", 10, 10n * SH);
      for (let i = 0; i < asks; i++) must(s, "t6", "BUY_NO", 10, 10n * SH);
      must(s, "t3", sellOf(side), 90, 2n * SH);
      must(s, "t1", sellOf(side), 80, 2n * SH);
      const code = KIND_CODE[sellOf(side)];
      const slots = [s.book.slots.findIndex((x) => x.owner === "t3" && x.kind === code), s.book.slots.findIndex((x) => x.owner === "t1" && x.kind === code)];
      return [...slots, s.book.slots.length, put(s, "t1", sellOf(side), 40, freeOf(s, side)).code];
    });
    check(
      json(got) === json([[126, 127, 128, "BelowMinimum"], [126, 127, 128, "BelowMinimum"]]),
      `the key's resting sell in the last of 128 slots, another key's sell of the kind in the slot before it, blocks its whole-balance exit under $1, on both sides (slots and results ${json(got)})`,
    );
  });
  guard("C12", () => {
    // A sell that fills in part as a taker and rests the rest blocks the
    // whole-balance exit under $1 while it rests, and once cancelled no
    // longer does (counted once on resting, and once off on the cancel).
    const got = (["YES", "NO"] as const).map((side) => {
      const s = holding(side, 4n * SH);
      if (side === "NO") run(s, { op: "cancel", key: "author", id: B.SEED_ID });
      must(s, "t2", side === "YES" ? "BUY_YES" : "BUY_NO", 70, lots(150));
      const p = must(s, "t1", sellOf(side), 70, lots(250));
      return [p.fills.length, p.outcome, put(s, "t1", sellOf(side), 40, freeOf(s, side)).code, run(s, { op: "cancel", key: "t1", id: p.id }), put(s, "t1", sellOf(side), 30, freeOf(s, side)).code];
    });
    check(
      json(got) === json([[1, "rest", "BelowMinimum", "ok", "ok"], [1, "rest", "BelowMinimum", "ok", "ok"]]),
      `a sell resting after a partial fill as taker blocks the whole-balance exit under $1, and its cancel frees it, on both sides (${json(got)})`,
    );
  });
  guard("C13", () => {
    // More of a whole-balance exit, on both sides: as an IOC; on a halted
    // feed, under $1 and over; beside another key's resting sell of its kind;
    // and as an R12 action, counted when accepted and refused at the limit.
    const got = (["YES", "NO"] as const).map((side) => {
      const ioc = put(holding(side, 2n * SH), "t1", sellOf(side), 30, 2n * SH, "IOC").code;
      const halted = [30, 60].map((p) => {
        const s = holding(side, (p === 30 ? 2n : 3n) * SH);
        run(s, { op: "halt" });
        return put(s, "t1", sellOf(side), p, freeOf(s, side)).code;
      });
      const other = holding(side, 2n * SH);
      must(other, side === "YES" ? "t3" : "t4", "BUY_YES", 60, 3n * SH);
      must(other, side === "YES" ? "t4" : "t3", "BUY_NO", 50, 3n * SH);
      must(other, "t3", sellOf(side), 90, 2n * SH);
      const beside = put(other, "t1", sellOf(side), 30, 2n * SH).code;
      const two = holding(side, 2n * SH, { rateMax: 2 });
      const counted = [put(two, "t1", sellOf(side), 30, 2n * SH).code, put(two, "t1", "BUY_YES", 10, 20n * SH, "IOC").code];
      const limited = put(holding(side, 2n * SH, { rateMax: 1 }), "t1", sellOf(side), 30, 2n * SH).code;
      // With 1.50 of its 4 shares listed, the free 2.50 plus the listed 1.50
      // offered for 80¢: R3.6 refuses it before R3.7 could.
      const listed = holding(side, 4n * SH);
      must(listed, "t1", sellOf(side), 90, lots(150));
      const plus = B.TIFS.map((tif) => put(listed, "t1", sellOf(side), 20, 4n * SH, tif).code);
      const stopped = holding(side, 2n * SH);
      run(stopped, { op: "halt" });
      const haltedIoc = put(stopped, "t1", sellOf(side), 30, 2n * SH, "IOC").code;
      return [ioc, ...halted, beside, ...counted, limited, ...plus, haltedIoc];
    });
    const want = ["ok", "ok", "ok", "ok", "ok", "RateLimited", "RateLimited", "BelowMinimum", "BelowMinimum", "ok"];
    check(
      json(got) === json([want, want]),
      `a whole-balance exit under $1 goes as an IOC, on a halted feed (as does one over $1, and an IOC), and beside another key's resting sell of its kind; it is counted by R12 (the next action RateLimited at rate_max 2) and refused RateLimited at the limit; the free balance plus the key's listed shares under $1 is BelowMinimum, not NotEnoughShares, GTC or IOC; on both sides (${json(got)})`,
    );
  });
  guard("C14", () => {
    // R3.6 comes before R3.7 when the key has no free shares of the side it
    // sells, and no sell is a full exit then (it would be for 0 shares): 1
    // share at 50¢ ($0.50) is BelowMinimum, 3 at 50¢ ($1.50) NotEnoughShares,
    // GTC or IOC, on both sides. The key never held that side; or it listed
    // its whole 2 shares at 90¢; or it sold them all, YES into the seed at
    // 50¢, NO into t3's bid for 3 NO at 40¢ (x 60).
    const shapes = ["never held", "all listed", "all sold"] as const;
    const got = (["YES", "NO"] as const).flatMap((side) =>
      [false, true].flatMap((halt) =>
        B.TIFS.flatMap((tif) =>
          shapes.map((shape) => {
            const s = shape === "never held" ? mk() : holding(side, 2n * SH);
            if (shape === "all listed") must(s, "t1", sellOf(side), 90, 2n * SH);
            if (shape === "all sold") {
              if (side === "NO") must(s, "t3", "BUY_NO", 40, 3n * SH);
              must(s, "t1", sellOf(side), side === "YES" ? 50 : 40, 2n * SH);
            }
            if (halt) run(s, { op: "halt" });
            const resting = s.book.slots.filter((x) => x.kind !== 0 && x.owner === "t1").length;
            return [side, halt, tif, shape, freeOf(s, side), resting, put(s, "t1", sellOf(side), 50, SH, tif).code, put(s, "t1", sellOf(side), 50, 3n * SH, tif).code];
          }),
        ),
      ),
    );
    const want = (["YES", "NO"] as const).flatMap((side) =>
      [false, true].flatMap((halt) => B.TIFS.flatMap((tif) => shapes.map((shape) => [side, halt, tif, shape, 0n, shape === "all listed" ? 1 : 0, "BelowMinimum", "NotEnoughShares"]))),
    );
    const off = got.filter((g, i) => json(g) !== json(want[i]));
    check(
      off.length === 0 && got.length === 24,
      `a key with no free shares of a side, having never held it, listed all of it or sold all of it: a sell of it under $1 is BelowMinimum and one of $1 or more NotEnoughShares, GTC or IOC, YES and NO alike, on a halted feed too (R3.6 before R3.7, and no full exit of nothing)`,
      off.map((g) => json(g)).join("\n"),
    );
  });
  guard("C15", () => {
    // The author's key and the creator's read R3.6 as any key does. k holds
    // 3 of a side (YES minted against t2's NO bid at x 60, NO against t2's
    // YES bid there), lists 2 at 90¢ ($1.80, resting) and offers its free 1
    // at 40¢ ($0.40): BelowMinimum, whether k is the toast author, the author
    // or the creator of a market another key opened, or t1; YES and NO.
    const held = (s: B.Sim, k: string, side: "YES" | "NO") => s.position(k)[side === "YES" ? "yes" : "no"];
    const blocked = (
      [
        ["author", "author"],
        ["author", "t1"],
        ["creator", "author"],
        ["creator", "creator"],
        ["creator", "t1"],
      ] as const
    ).flatMap(([creator, k]) =>
      (["YES", "NO"] as const).map((side) => {
        const s = mk({ creator });
        must(s, side === "YES" ? k : "t2", "BUY_YES", 60, 3n * SH);
        must(s, side === "YES" ? "t2" : k, "BUY_NO", 50, 3n * SH);
        must(s, k, sellOf(side), 90, 2n * SH);
        return json([creator, k, side, held(s, k, side), put(s, k, sellOf(side), 40, SH).code]);
      }),
    );
    const blockedWant = (["author:author", "author:t1", "creator:author", "creator:creator", "creator:t1"] as const).flatMap((ck) => (["YES", "NO"] as const).map((side) => json([...ck.split(":"), side, SH, "BelowMinimum"])));
    // And the seed's owner exits a whole side under $1 while its seed rests,
    // as t1 does: k buys 1.70 of a side at 60¢ ($1.02: YES against t2's NO
    // bid for 3 at 40¢, NO against t2's YES bid for 3 at 60¢) and offers all
    // 1.70 at 55¢ ($0.935), which rests, crossing nothing, its free balance
    // of that side 0 and the seed still on the book.
    const exits = (
      [
        ["author", "author"],
        ["creator", "creator"],
        ["creator", "t1"],
      ] as const
    ).flatMap(([creator, k]) =>
      (["YES", "NO"] as const).map((side) => {
        const s = mk({ creator });
        must(s, "t2", side === "YES" ? "BUY_NO" : "BUY_YES", side === "YES" ? 40 : 60, 3n * SH);
        must(s, k, side === "YES" ? "BUY_YES" : "BUY_NO", 60, lots(170));
        const r = put(s, k, sellOf(side), 55, lots(170));
        return json([creator, k, side, r.placed?.outcome ?? r.code, r.placed?.fills.length ?? null, r.placed?.rested ?? null, held(s, k, side), s.book.find(B.SEED_ID) !== null]);
      }),
    );
    const exitsWant = (["author:author", "creator:creator", "creator:t1"] as const).flatMap((ck) => (["YES", "NO"] as const).map((side) => json([...ck.split(":"), side, "rest", 0, lots(170), 0n, true])));
    const off = [...blocked, ...exits].filter((g, i) => g !== [...blockedWant, ...exitsWant][i]);
    check(
      off.length === 0 && blocked.length === 10 && exits.length === 6,
      `the toast author, the author and the creator of a market another key opened, and t1, each with 2 of its 3 YES or NO listed, are BelowMinimum offering the free 1 for 40¢; and the toast author and a creator who is not the author exit 1.70 YES or NO at 55¢ ($0.935) while their seed rests, as t1 does`,
      off.join("\n"),
    );
  });
  guard("C16", () => {
    // A sell worth $1 or more needs no exemption: with 1.50 of its 4 shares
    // listed at 90¢, t1's free 2.50 offered at 60¢ for YES ($1.50) or at 50¢
    // for NO ($1.25) rests beside its listed sell, leaving it no free shares
    // of that side.
    const got = (["YES", "NO"] as const).map((side) => {
      const s = holding(side, 4n * SH);
      must(s, "t1", sellOf(side), 90, lots(150));
      const r = put(s, "t1", sellOf(side), side === "YES" ? 60 : 50, lots(250));
      return [r.placed?.outcome ?? r.code, r.placed?.fills.length ?? null, r.placed?.rested ?? null, freeOf(s, side), s.book.slots.filter((x) => x.kind === KIND_CODE[sellOf(side)] && x.owner === "t1").length];
    });
    const want = [
      ["rest", 0, lots(250), 0n, 2],
      ["rest", 0, lots(250), 0n, 2],
    ];
    check(json(got) === json(want), `the whole free YES ($1.50) or NO ($1.25) beside the key's own listed sell of that side is taken and rests, the key then holding two sells of it (${json(got)})`);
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
    const shapes = new Set(d.lock.map((e) => Object.keys(e).sort().join(",")));
    let bad = "";
    for (const e of d.lock) {
      const rates = e.rates === "three_one_one" ? B.THREE_ONE_ONE : B.CREATOR_IS_AUTHOR;
      if (BigInt(e.lock) !== lockRef(BigInt(e.left), Number(e.p), BigInt(e.V), rates.rakeBps)) bad = json(e);
    }
    check(
      inputs === "rates, left, p, V" && json([...shapes]) === json(["V,left,lock,p,rates"]) && !bad && d.lock.length > 0,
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
    // book.rs's generator wrote that section, so it stands for book.rs here
    // (no Rust is parsed): R12's two named defaults are its defaults' figures.
    // The close lead's bounds are pinned by §I's closesAt rows, and LEVELS by
    // the IDL's BookHead (§H) and every price from 1¢ to 99¢ (§E).
    const defaults = (d.constants as { defaults?: Record<string, unknown> }).defaults ?? {};
    check(
      `${B.RATE_MAX_DEFAULT}` === defaults.rate_max && `${B.RATE_WINDOW_DEFAULT}` === defaults.rate_window,
      `and RATE_MAX_DEFAULT and RATE_WINDOW_DEFAULT are its defaults' rate_max and rate_window (${B.RATE_MAX_DEFAULT}, ${B.RATE_WINDOW_DEFAULT})`,
      `file ${json(defaults)}`,
    );
  });
  guard("the spec's cases", () => {
    // The hand-written cases whose figures the spec prints are in the file,
    // found by their orders and results, whatever they are named: the worked
    // example (the vault $2,509.50 before the close) and its sells
    // continuation ($2,566.20); fill_cap 1 reached with nothing more crossing
    // ($115.50 pulled, 100 shares resting); and R12's two window sequences.
    const sig = (st: FileStep) => `${st.kind} ${st.price} ${st.qty} ${st.result}`;
    const W = ["BUY_YES 55 400000000 ok", "BUY_NO 50 600000000 ok", "BUY_YES 60 500000000 ok", "BUY_NO 45 1000000000 ok", "BUY_YES 56 300000000 ok"];
    const worked = (more: string[], vault: string) =>
      d.scenarios.some((sc) => {
        const p = sc.steps.filter((st) => st.op === "place");
        const want = [...W, ...more];
        return sc.steps[0]?.amount === "1050000000" && sc.steps[0].price === "50" && p.length >= want.length && want.every((w, i) => sig(p[i]) === w) && p[want.length - 1].state.vault === vault;
      });
    const capped = d.scenarios.some(
      (sc) => sc.fill_cap === "1" && sc.steps.some((st) => st.op === "place" && sig(st) === "BUY_YES 55 200000000 ok" && st.tif === "GTC" && st.fills.length === 1 && st.pulled === "115500000" && st.rested === "100000000"),
    );
    // Each key's placements and cancels, as "t result", must hold the spec's
    // sequence in order.
    const windows = (max: string, win: string, seq: string[]) =>
      d.scenarios.some((sc) => {
        if (sc.rate_max !== max || sc.rate_window !== win) return false;
        return sc.keys.some((k) => {
          const acts = sc.steps.filter((st) => (st.op === "place" || st.op === "cancel") && st.key === k).map((st) => `${st.t} ${st.result}`);
          let i = 0;
          for (const a of acts) if (a === seq[i]) i += 1;
          return i === seq.length;
        });
      });
    const found = [
      worked([], "2509500000"),
      worked(["SELL_YES 54 100000000 ok", "BUY_YES 54 100000000 ok"], "2566200000"),
      capped,
      windows("3", "10", ["2 ok", "15 ok", "16 ok", "17 ok", "22 RateLimited", "25 ok"]),
      windows("2", "60", ["5 ok", "6 ok", "60 RateLimited", "64 RateLimited", "65 ok"]),
    ];
    check(
      found.every(Boolean),
      `the file holds the spec's printed cases: the worked example to its $2,509.50 vault and its sells continuation to $2,566.20, fill_cap 1 reached with nothing more crossing ($115.50 pulled, 100 shares resting), and R12's windows (3 per 10 s acting at t 2, 15, 16, 17, refused at 22, free at 25; 2 per 60 s acting at 5 and 6, refused at 60 and 64, free at 65)`,
      `found: ${json(found)}`,
    );
  });
}

/* ══ §E ══════════════════════════════════════════════════════════════════ */

/** Where the spec's gate list says no file may name a retired refusal. */
const RETIRED_ROOTS = ["programs/prediction-escrow", "contracts/evm", "test"];

function sectionE(): void {
  head("E", "no retired refusal name (static); no 50¢ limit or 95¢ ceiling (behaviour)");
  guard("retired names", () => {
    const re = new RegExp(RETIRED.join("|"), "g");
    const found = (text: string) => [...text.matchAll(re)].map((m) => lineOf(text, m.index ?? 0));
    // The search proves itself first, through the reader it uses below. In
    // TypeScript a planted name in code or a string is found, one in a
    // comment is not. In Rust (one shape a line) the first four lines hold
    // one in code, a plain string, a raw string with quotes inside and a
    // byte string, each found; the rest hold one only in a comment that
    // rustc reads as one, each passed over: nested block comments, outer and
    // inner doc comments, and a line comment after a lifetime, after the
    // char '"', after a raw string ending in a backslash and after a block
    // that is divided.
    const control = found(scanText("const a = AuthorNoSide;\n// SeedLocked\nconst b = 'SeedLocked';\n", "x.ts"));
    const rustProbe = [
      "pub const A: u8 = SeedLocked;",
      'pub const B: &str = "AuthorNoSide";',
      'pub const C: &str = r#"say "SeedLocked" twice"#;',
      'pub const D: &[u8] = b"AuthorNoSide";',
      "/* outer /* inner */ still a comment: SeedLocked */",
      "/// AuthorNoSide, gone",
      "//! SeedLocked, gone",
      "fn e<'a>(x: &'a u8) -> &'a u8 { x } // AuthorNoSide",
      "pub const F: char = '\"'; // SeedLocked",
      'pub const G: &str = r"\\"; // AuthorNoSide',
      "fn h(x: u64) -> u64 { { x } / 2 } // SeedLocked",
    ].join("\n");
    const rustFound = found(scanText(rustProbe, "x.rs"));
    check(
      json(control) === json([1, 3]) && json(rustFound) === json([1, 2, 3, 4]),
      `the search finds a planted name in code and in a string and not in a comment: in TypeScript (lines ${control}), and in Rust as rustc reads it, in code, a plain, raw or byte string, but never in a nested block comment, a doc comment, or a comment after a lifetime, a '"' char, a raw string ending in a backslash or a divided block (lines ${rustFound})`,
    );
    const hits: string[] = [];
    const files = RETIRED_ROOTS.map((r) => {
      const all = walk(r);
      for (const p of all) for (const line of found(readForScan(p))) hits.push(`${relPath(p)}:${line}`);
      return all.length;
    });
    check(
      hits.length === 0 && files.every((n) => n > 0),
      `no file under ${RETIRED_ROOTS.join(", ")} names AuthorNoSide or SeedLocked in code or a string, comments aside (${files.map(fmt).join(", ")} files)`,
      hits.join("\n") || `files per root: ${files.join(", ")}`,
    );
  });
  guard("every price", () => {
    // Each kind at every price from 1¢ to 99¢, taking a resting order at its
    // axis price and then resting there for another key to take: accepted and
    // filled at its own price each time. 100 shares are worth $1 at 1¢. The
    // key trying it is a plain key, the toast author, an author who did not
    // open the market, or that market's creator (each market's seed
    // cancelled), and both takers are GTC or both IOC (the resting order is
    // GTC).
    const Q = 100n * SH;
    const other: Record<B.Kind, B.Kind> = { BUY_YES: "BUY_NO", BUY_NO: "BUY_YES", SELL_YES: "BUY_YES", SELL_NO: "BUY_NO" };
    let fills = 0;
    let bad = "";
    for (const [k, creator] of [
      ["t1", "author"],
      ["author", "author"],
      ["author", "creator"],
      ["creator", "creator"],
    ]) {
      for (const tif of B.TIFS) {
        for (const kind of B.KINDS) {
          for (let p = 1; p <= 99 && !bad; p++) {
            const s = mk({ creator });
            run(s, { op: "cancel", key: creator, id: B.SEED_ID });
            if (!buys(kind)) {
              // k holds 200 shares of the side it sells, minted against t3 at x 50.
              must(s, dealsYes(kind) ? k : "t3", "BUY_YES", 50, 2n * Q);
              must(s, dealsYes(kind) ? "t3" : k, "BUY_NO", 50, 2n * Q);
            }
            const x = xOf(kind, p);
            const o = other[kind];
            const q = xOf(o, x);
            must(s, "t2", o, q, Q);
            const taker = put(s, k, kind, p, Q, tif);
            const rested = put(s, k, kind, p, Q);
            const taken = rested.placed?.outcome === "rest" ? put(s, "t2", o, q, Q, tif) : rested;
            const [f1, f2] = [taker.placed?.fills, taken.placed?.fills];
            const ok =
              taker.placed?.outcome === "filled" && f1?.length === 1 && f1[0].x === x && f1[0].takerValue === value(Q, p) && f1[0].makerValue === value(Q, q) &&
              taken.placed?.outcome === "filled" && f2?.length === 1 && f2[0].x === x && f2[0].makerValue === value(Q, p) && f2[0].takerValue === value(Q, q);
            if (!ok) bad = `${k} (${creator} opened) ${kind} at ${p}¢, ${tif}: taking ${taker.code} ${json(f1 ?? null)}; resting ${rested.code}, then taken ${taken.code} ${json(f2 ?? null)}`;
            fills += 2;
          }
        }
      }
    }
    check(bad === "", `every kind at every price from 1¢ to 99¢ is accepted and fills at its own price, as taker and as maker, for a plain key, the toast author, an author who did not open the market and its creator, GTC and IOC (${fmt(fills)} fills)`, bad);
  });
  guard("beside the other side", () => {
    // Each kind at 60¢, 96¢ and 98¢ rests beside resting orders of the other
    // side that it does not cross, as alone: no cap of either kind applies
    // conditionally (only while the other side holds orders, say).
    let bad = "";
    let n = 0;
    for (const kind of B.KINDS) {
      for (const p of [60, 96, 98]) {
        const s = mk();
        if (!buys(kind)) {
          // t1 holds 3 shares of the side it sells, minted against t3 at x 60.
          must(s, dealsYes(kind) ? "t1" : "t3", "BUY_YES", 60, 3n * SH);
          must(s, dealsYes(kind) ? "t3" : "t1", "BUY_NO", 50, 3n * SH);
        }
        if (!restsAsBid(kind)) {
          // The bids: only a YES bid at 1¢ (x 1), the seed cancelled.
          run(s, { op: "cancel", key: "author", id: B.SEED_ID });
          must(s, "t2", "BUY_YES", 1, 100n * SH);
        } else {
          // The asks: a NO bid at 1¢ (x 99), above every x tried here.
          must(s, "t2", "BUY_NO", 1, 100n * SH);
        }
        const r = put(s, "t1", kind, p, 2n * SH);
        n += 1;
        if (r.placed?.outcome !== "rest" || s.book.countOf("bid") === 0 || s.book.countOf("ask") === 0) bad ||= `${kind} at ${p}¢: ${r.placed?.outcome ?? r.code}, bids ${s.book.countOf("bid")}, asks ${s.book.countOf("ask")}`;
      }
    }
    check(bad === "", `every kind at 60¢, 96¢ and 98¢ rests beside resting orders of the other side (${n} orders)`, bad);
  });
  guard("holding the other side", () => {
    // What a key holds sets no cap either. t1 holds 3 YES (or 3 NO), minted
    // against t2 at x 60 with the seed cancelled, and bids for the other
    // side: a 99¢ IOC that crosses nothing ends ioc; 2 shares at 96¢, 97¢,
    // 98¢ and 99¢ each rest, locking the value and 5% ($2.016, $2.037,
    // $2.058, $2.079). Where t3's 3¢ bid for t1's side rests (x 3 for YES,
    // x 97 for NO), t1's 97¢ bid fills it as a MINT and a 98¢ IOC fills at
    // 97¢, the maker's price: each pays $1.94 and $0.097, t3 $0.06.
    const got = (["YES", "NO"] as const).map((held) => {
      const bid: B.Kind = held === "YES" ? "BUY_NO" : "BUY_YES";
      const setup = () => {
        const s = mk();
        run(s, { op: "cancel", key: "author", id: B.SEED_ID });
        must(s, held === "YES" ? "t1" : "t2", "BUY_YES", 60, 3n * SH);
        must(s, held === "YES" ? "t2" : "t1", "BUY_NO", 40, 3n * SH);
        return s;
      };
      const s = setup();
      const holds = s.position("t1")[held === "YES" ? "yes" : "no"];
      const ioc = must(s, "t1", bid, 99, 2n * SH, "IOC");
      const rests = [96, 97, 98, 99].map((p) => must(s, "t1", bid, p, 2n * SH));
      const f = setup();
      must(f, "t3", held === "YES" ? "BUY_YES" : "BUY_NO", 3, 100n * SH);
      const fills = [must(f, "t1", bid, 97, 2n * SH), must(f, "t1", bid, 98, 2n * SH, "IOC")];
      return [held, holds, ioc.outcome, ioc.pulled, rests.map((r) => [r.outcome, r.lock]), fills.map((r) => [r.outcome, r.pulled, r.fills.map((x) => [x.maker, x.fillType, x.x, x.makerValue, x.takerValue, x.takerRake])])];
    });
    const want = (["YES", "NO"] as const).map((held) => {
      const fill = ["filled", U("2.037"), [["t3", "MINT", held === "YES" ? 3 : 97, U("0.06"), U("1.94"), U("0.097")]]];
      return [held, 3n * SH, "ioc", 0n, ["2.016", "2.037", "2.058", "2.079"].map((l) => ["rest", U(l)]), [fill, fill]];
    });
    check(
      json(got) === json(want),
      `a key holding YES bids NO at 96¢ to 99¢, and one holding NO bids YES there: each rests, ends ioc as an IOC crossing nothing, and fills a 3¢ bid at 97¢ (MINT, $2.037 pulled); no price cap reads a key's holdings`,
      `got  ${json(got)}\nwant ${json(want)}`,
    );
  });
  guard("over 95¢, filling and then resting", () => {
    // A bid over 95¢ that fills first rests what is left, as any bid does.
    // t1's NO bid for 300 at 96¢ (x 4) takes the whole seed at x 50 (a MINT:
    // $100 at 50¢ and $5) and rests 100 at x 4, locking $96 + Rk($196) −
    // Rk($100) = $100.80; $205.80 pulled. t2's NO bid for 30 at 4¢ rests at
    // x 96, and t1's YES bid for 50 at 97¢ takes it at x 96 ($28.80 and
    // $1.44) and rests 20, locking $19.40 + Rk($48.20) − Rk($28.80) =
    // $20.37; $50.61 pulled.
    const row = (p: B.Placed) => [p.fills.map((f) => [f.makerId, f.fillType, f.x, f.qty, f.takerValue, f.takerRake]), p.outcome, p.rested, p.lock, p.pulled];
    const a = mk();
    const no = must(a, "t1", "BUY_NO", 96, 300n * SH);
    const b = mk();
    must(b, "t2", "BUY_NO", 4, 30n * SH);
    const yes = must(b, "t1", "BUY_YES", 97, 50n * SH);
    const got = json([row(no), row(yes), [a, b].map((s) => s.check())]);
    const want = json([
      [[[1n, "MINT", 50, 200n * SH, U("100"), U("5")]], "rest", 100n * SH, U("100.80"), U("205.80")],
      [[[2n, "MINT", 96, 30n * SH, U("28.80"), U("1.44")]], "rest", 20n * SH, U("20.37"), U("50.61")],
      [[], []],
    ]);
    check(got === want, `a NO bid at 96¢ that takes the seed rests its last 100 ($100.80 locked), and a YES bid at 97¢ that takes a NO bid at x 96 rests its last 20 ($20.37 locked)`, `got  ${got}\nwant ${want}`);
  });
  guard("the seed at every price", () => {
    let bad = "";
    for (let p = 1; p <= 99 && !bad; p++) {
      const f = put(mk({ seedPrice: p }), "t1", "BUY_NO", 100 - p, 100n * SH).placed?.fills[0];
      if (f?.makerId !== B.SEED_ID || f.x !== p || f.makerValue !== value(100n * SH, p)) bad = `a seed at ${p}¢: ${json(f ?? null)}`;
    }
    check(bad === "", `the seed opens at every price from 1¢ to 99¢, and a NO buyer fills it at that price`, bad);
  });
  guard("the file above both caps", () => {
    // Solana's program-tests and OP's Foundry suite replay the shared file, so
    // either chain refusing what the file accepts fails there. Per kind, the
    // file's accepted orders priced over 50¢ and over 95¢, and its fills at
    // that kind's own price over 50¢ and over 95¢: each count above 0.
    const d = doc;
    if (d === null) throw new Error("the shared file could not be read (see §A)");
    const n = new Map<string, number[]>(B.KINDS.map((k) => [k, [0, 0, 0, 0]]));
    for (const sc of d.scenarios) {
      for (const st of sc.steps) {
        if (st.op !== "place" || st.result !== "ok") continue;
        const c = n.get(st.kind);
        if (c === undefined) continue;
        if (Number(st.price) > 50) c[0] += 1;
        if (Number(st.price) > 95) c[1] += 1;
        for (const f of st.fills) {
          for (const k of [st.kind, f.maker_kind] as B.Kind[]) {
            const own = xOf(k, Number(f.x));
            const ck = n.get(k);
            if (ck && own > 50) ck[2] += 1;
            if (ck && own > 95) ck[3] += 1;
          }
        }
      }
    }
    const what = ["orders over 50¢", "orders over 95¢", "fills over 50¢", "fills over 95¢"];
    const none = B.KINDS.flatMap((k) => (n.get(k) ?? []).flatMap((c, j) => (c > 0 ? [] : [`${k}: no ${what[j]}`])));
    check(
      none.length === 0,
      `the shared file accepts orders of every kind over 50¢ and over 95¢ and fills each kind over both, so a cap on either chain fails its replay (orders/orders/fills/fills: ${B.KINDS.map((k) => `${k} ${(n.get(k) ?? []).map(fmt).join("/")}`).join("; ")})`,
      none.join(", "),
    );
  });
}

/* ══ §F ══════════════════════════════════════════════════════════════════ */

/** The spec's Config (and B1's sells), written here: never read from the port. */
const SPEC_CONFIG: Record<string, bigint | number | boolean> = {
  sells: true,
  minTrade: 1_000_000n,
  rateMax: 30,
  rateWindow: 60,
  sideCap: 64,
  fillCap: 8,
  minSeed: 100_000_000n,
  maxSeed: 10_000_000_000n,
  sigmaBps: 300,
  authorBps: 100,
  creatorBps: 100,
};

function sectionF(idl: Idl): void {
  head("F", "THESIS_DEPLOY_LIMITS, the one limits object every thesis deploy and init takes");
  guard("§F", () => {
    const L = B.THESIS_DEPLOY_LIMITS;
    const got = L as Readonly<Record<string, bigint | number | boolean>>;
    const keys = Object.keys(SPEC_CONFIG).sort();
    const camel = (s: string) => s.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase());
    const args = (idl.types.find((t) => t.name === "ThesisConfigArgs")?.type.fields ?? []).filter((f) => f.type !== "pubkey").map((f) => camel(f.name)).sort();
    check(
      json(Object.keys(L).sort()) === json(keys) && json(args) === json(keys),
      `it holds exactly the limits init_thesis_config takes (the IDL's ThesisConfigArgs, its keys aside): ${keys.join(", ")}`,
      `the object ${json(Object.keys(L).sort())}; the IDL ${json(args)}`,
    );
    check(L.sells === true, `sells is on (B1)`);
    const off = keys.filter((k) => got[k] !== SPEC_CONFIG[k]).map((k) => `${k} ${String(got[k])}, the spec ${String(SPEC_CONFIG[k])}`);
    check(off.length === 0, `every figure is the spec's Config: min_trade $1, rate_max 30 per 60 s, side_cap 64, fill_cap 8, min_seed $100, max_seed $10,000, the rake's legs 300/100/100 bps`, off.join("; "));
    // DEFAULTS, the terms the port's own markets and the file's open with,
    // is the same Config: compared here with the figures written above, not
    // only with the file the port generated alongside.
    const D = B.DEFAULTS as Readonly<Record<string, bigint | number | boolean>>;
    const dOff = keys.filter((k) => D[k] !== SPEC_CONFIG[k]).map((k) => `${k} ${String(D[k])}, the spec ${String(SPEC_CONFIG[k])}`);
    check(json(Object.keys(D).sort()) === json(keys) && dOff.length === 0, `DEFAULTS holds the same eleven figures, each the spec's`, `${json(Object.keys(D).sort())} ${dOff.join("; ")}`);
    // The compiled bounds are the spec's, and each figure sits inside them.
    const bounds = [B.SIDE_CAP_MIN, B.SIDE_CAP_MAX, B.FILL_CAP_MIN, B.FILL_CAP_MAX, B.RATE_MAX_MIN, B.RATE_MAX_MAX, B.RATE_WINDOW_MIN, B.RATE_WINDOW_MAX, B.MIN_TRADE_FLOOR];
    const inside =
      L.sideCap >= B.SIDE_CAP_MIN &&
      L.sideCap <= B.SIDE_CAP_MAX &&
      L.fillCap >= B.FILL_CAP_MIN &&
      L.fillCap <= B.FILL_CAP_MAX &&
      L.rateMax >= B.RATE_MAX_MIN &&
      L.rateMax <= B.RATE_MAX_MAX &&
      L.rateWindow >= B.RATE_WINDOW_MIN &&
      L.rateWindow <= B.RATE_WINDOW_MAX &&
      L.minTrade >= B.MIN_TRADE_FLOOR &&
      L.minSeed >= 1n &&
      (L.maxSeed === 0n || L.maxSeed >= L.minSeed);
    const opens = [true, false].map((authorCreates) =>
      attempt(() =>
        B.newMarket({
          author: "a",
          creator: authorCreates ? "a" : "c",
          rates: B.ratesForMarket(L.sigmaBps, L.authorBps, L.creatorBps, authorCreates),
          minTrade: L.minTrade,
          sideCap: L.sideCap,
          fillCap: L.fillCap,
          sells: L.sells,
          rateMax: L.rateMax,
          rateWindow: L.rateWindow,
        }),
      ),
    );
    const seeds = [L.minSeed, L.maxSeed].map((a) => attempt(() => B.seedSize(a, 50, L.minSeed, L.maxSeed, B.CREATOR_IS_AUTHOR)));
    check(
      json(bounds) === json([1, 64, 1, 32, 1, 1_000, 1, 3_600, 1_000_000n]) && inside && json([...opens, ...seeds]) === json(["ok", "ok", "ok", "ok"]),
      `each figure sits inside the compiled bounds, which are the spec's (side_cap from 1 to 64, fill_cap from 1 to 32, rate_max from 1 to 1,000, rate_window from 1 s to an hour, a min_trade floor of $1): a market made from them opens, the author creating or not, and seeds of min_seed and max_seed size`,
      `bounds ${json(bounds)}; inside ${inside}; ${json([...opens, ...seeds])}`,
    );
  });
}

/* ══ §G ══════════════════════════════════════════════════════════════════ */

function sectionG(): void {
  head("G", "the byte-compare: the pinned file, and cargo's test that compares it");
  guard("§G", () => {
    // A file whose bytes moved fails here even when its figures did not (a
    // re-serialised copy, other line endings): which bytes are right is
    // cargo's byte-compare's call, against book.rs's own output.
    check(
      fileSha === FILE_SHA256,
      `the committed file is the one the port was verified against: sha256 ${fileSha.slice(0, 8)}…`,
      `sha256 ${fileSha}, pinned ${FILE_SHA256}: the file's bytes are not the pinned bytes${replayClean ? ", though every figure in it replays (§A), as a copy written out again in another layout would" : ""}. cargo's byte-compare (book_vectors) is the arbiter of the bytes: write the file with book.rs's generator and move FILE_SHA256 only together with that regeneration, never to a hand-formatted copy`,
    );
    const bv = rustCode("programs/prediction-escrow/src/book_vectors.rs");
    const lib = rustCode("programs/prediction-escrow/src/lib.rs");
    check(
      hasRun(bv, ["fn", "the_vectors_file_is_book_rs_output", "("]) && hasRun(lib, ["mod", "book_vectors", ";"]),
      `cargo's byte-compare of the file with book.rs's output is there by name: book_vectors::the_vectors_file_is_book_rs_output (program-tests, a required check on main, runs it)`,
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

/** Each key's position address in one market, by the helper's PDA, mapped
 *  to the key. */
function positionsOf(A: Accounts, market: PublicKey, keys: readonly string[]): Map<string, string> {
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

function sectionH(idl: Idl, A: Accounts): void {
  head("H", "place_order's accounts: the program, the PDAs, the remaining accounts");
  const SEEDS = {
    market: A.THESIS_MARKET_SEED,
    book: A.THESIS_BOOK_SEED,
    position: A.THESIS_POSITION_SEED,
    feed: A.THESIS_FEED_SEED,
  } as const;
  guard("IDL copy", () => {
    // The account helper and this gate read the app's copy, which is kept by
    // hand; anchor writes target/idl from the program, and no other gate
    // ties the two. The copy must hold what the generated file holds, read
    // parsed: its layout, its key order and a BOM are no difference.
    const copy = readJson<unknown>(IDL_COPY);
    const gen = readJson<unknown>(IDL_GENERATED);
    const same = copy !== null && gen !== null && json(copy) === json(gen);
    check(
      same,
      `the app's IDL copy holds what ${IDL_GENERATED} holds, layout, key order and a BOM aside`,
      copy === null || gen === null ? `${copy === null ? IDL_COPY : IDL_GENERATED} is missing or does not parse as JSON` : `where they differ (the copy's value vs target/idl's):\n${jsonDiffs(copy, gen).join("\n")}`,
    );
  });
  // The copy holds the generated IDL's content (above), so place_order's
  // const seeds are thesis.rs's four prefixes; no Rust is parsed for them.
  const idlSeed = (account: string): string | undefined => {
    const s0 = idl.instructions.find((i) => i.name === "place_order")?.accounts.find((a) => a.name === account)?.pda?.seeds[0];
    return s0?.kind === "const" && s0.value !== undefined ? Buffer.from(s0.value).toString("utf8") : undefined;
  };
  const consts = new Map<string, string | undefined>([
    ["THESIS_MARKET_SEED", idlSeed("market")],
    ["THESIS_BOOK_SEED", idlSeed("book")],
    ["THESIS_POSITION_SEED", idlSeed("position")],
    ["THESIS_FEED_SEED", idlSeed("feed")],
  ]);
  guard("program", () => {
    // lib.rs's id counts only as declare_id!("<id>"), nothing inside it but
    // the quoted id: the one shape `anchor keys sync` (lib.rs's own note)
    // finds and rewrites, so a spaced, wrapped or braced call fails here.
    const declared = declaredId(rustCode("programs/prediction-escrow/src/lib.rs"));
    check(
      A.THESIS_PROGRAM_ID.toBase58() === idl.address && declared === idl.address,
      `the helper's program is the IDL copy's address, which is lib.rs's declare_id! (${idl.address})`,
      `helper ${A.THESIS_PROGRAM_ID.toBase58()}, IDL ${idl.address}, lib.rs ${declared ?? 'none written as declare_id!("<base58 id>"), with no space, line break, brace or bracket in it, which is what anchor keys sync reads'}`,
    );
    // Given another program id, every helper derives under it: the gate's own
    // derivations, from the IDL's const seeds and its own u64 encoding.
    const other = new PublicKey(Uint8Array.from({ length: 32 }, (_, i) => i + 7));
    const seed = (name: string) => new TextEncoder().encode(consts.get(name) ?? "?");
    const pda = (seeds: Uint8Array[]) => PublicKey.findProgramAddressSync(seeds, other)[0].toBase58();
    const le = (n: bigint) => Uint8Array.from({ length: 8 }, (_, i) => Number((n >> BigInt(8 * i)) & 0xffn));
    const keys = ["author", "maker", "taker"].map((n) => addressOf(`program/${n}`));
    const market = A.thesisMarketPda(5n, other)[0];
    const owner = new PublicKey(keys[1]);
    const feed = Uint8Array.from(createHash("sha256").update("program/feed").digest());
    const s = mk({ keys, author: keys[0] });
    must(s, keys[1], "BUY_NO", 45, 10n * SH);
    const o = ord("BUY_YES", 55, 10n * SH);
    const quoted = A.quotePlaceOrder(market, quoteOf(s, keys[2], o), other).remainingAccounts.map((m) => m.pubkey.toBase58());
    const named = A.remainingAccountsFor(market, s.place(keys[2], o), keys[2], other).map((m) => m.pubkey.toBase58());
    const position = pda([seed("THESIS_POSITION_SEED"), market.toBytes(), owner.toBytes()]);
    const got = [market.toBase58(), A.thesisBookPda(market, other)[0].toBase58(), A.thesisPositionPda(market, owner, other)[0].toBase58(), A.thesisFeedPda(feed, other)[0].toBase58(), ...quoted, ...named];
    const want = [pda([seed("THESIS_MARKET_SEED"), le(5n)]), pda([seed("THESIS_BOOK_SEED"), market.toBytes()]), position, pda([seed("THESIS_FEED_SEED"), feed]), position, position];
    check(
      json(got) === json(want) && position !== A.thesisPositionPda(market, owner)[0].toBase58(),
      `given another program id, the market, book, position and feed PDAs and both lists of remaining accounts (quotePlaceOrder's, remainingAccountsFor's) are derived under it`,
      `got  ${got.join(" ")}\nwant ${want.join(" ")}`,
    );
  });
  guard("book layout", () => {
    // The app reads a decoded ThesisBook account as the port's Book, so the
    // port's level arrays are the IDL's BookHead, which is generated from the
    // program: head and tail, two sides of LEVELS u16 links, a count a side.
    const fields = idl.types.find((t) => t.name === "BookHead")?.type.fields ?? [];
    const typeOf = (n: string) => json(fields.find((f) => f.name === n)?.type ?? null);
    const levels = json({ array: [{ array: ["u16", B.LEVELS] }, 2] });
    const b = B.Book.empty(4);
    check(
      typeOf("head") === levels && typeOf("tail") === levels && typeOf("count") === json({ array: ["u16", 2] }) && [...b.head, ...b.tail].every((l) => l.length === B.LEVELS) && b.count.length === 2,
      `the port's book is the IDL's BookHead in shape: head and tail of 2 sides × ${B.LEVELS} levels, and a count per side`,
      `head ${typeOf("head")}, tail ${typeOf("tail")}, count ${typeOf("count")}`,
    );
  });
  guard("seeds", () => {
    const pairs: [string, string][] = [
      ["THESIS_MARKET_SEED", SEEDS.market],
      ["THESIS_BOOK_SEED", SEEDS.book],
      ["THESIS_POSITION_SEED", SEEDS.position],
      ["THESIS_FEED_SEED", SEEDS.feed],
    ];
    check(pairs.every(([k, v]) => consts.get(k) === v), `the helper's four seed prefixes are the IDL's const seeds for place_order's market, book, position and feed`, pairs.map(([k, v]) => `${k}: the IDL ${consts.get(k)}, helper ${v}`).join("; "));
  });
  guard("IDL seeds", () => {
    // place_order's four PDAs from the IDL's own seed recipes, against the
    // helper's, over market ids from 0 to 2^64 − 1.
    const g = new Mix(7n);
    const ids = [0n, 1n, 255n, 256n, (1n << 32n) + 5n, B.U64_MAX, g.next(), g.next()];
    let compared = 0;
    let off = "";
    for (const id of ids) {
      const market = A.thesisMarketPda(id)[0];
      const owner = new PublicKey(createHash("sha256").update(`owner/${id}`).digest());
      const feed = Uint8Array.from(createHash("sha256").update(`feed/${id}`).digest());
      const ctx = { accounts: { market, owner }, fields: { "market.id": id, "market.feed_id": feed }, args: {} };
      const want: [string, PublicKey][] = [
        ["market", market],
        ["book", A.thesisBookPda(market)[0]],
        ["position", A.thesisPositionPda(market, owner)[0]],
        ["feed", A.thesisFeedPda(feed)[0]],
      ];
      for (const [acct, pk] of want) {
        compared += 1;
        const got = idlPda(idl, "place_order", acct, ctx);
        if (!got.equals(pk)) off += `place_order.${acct} for id ${id}: IDL ${got.toBase58()}, helper ${pk.toBase58()}\n`;
      }
    }
    check(!off, `the helper's market, book, position and feed PDAs equal the IDL's recipes for place_order's accounts in ${compared} derivations (market ids 0 to 2^64 − 1)`, off);
    const refused = [
      ["a 31-byte feed id", () => A.thesisFeedPda(new Uint8Array(31))],
      ["a 33-byte feed id", () => A.thesisFeedPda(new Uint8Array(33))],
      ["market id −1", () => A.thesisMarketPda(-1n)],
      ["market id 2^64", () => A.thesisMarketPda(B.U64_MAX + 1n)],
    ] as const;
    const taken = refused.filter(([, f]) => !rangeError(f)).map(([w]) => w);
    check(taken.length === 0, `a feed id of 31 or 33 bytes, or a market id of −1 or 2^64, is a RangeError`, `not refused: ${taken.join(", ")}`);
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
    const verdict = judgeList(rem, positionsOf(A, market, keys), keys[3], placed);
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
      {
        label: "five makers at the default fill_cap 8, each named once, in fill order",
        build: () => {
          const names = ["m1", "m2", "m3", "m4", "m5"];
          const m = mk({ keys: ["author", "t1", ...names].map(k), author: k("author") });
          names.forEach((n, j) => must(m, k(n), "BUY_NO", 45 - j, 10n * SH));
          return { s: m, taker: k("t1"), o: ord("BUY_YES", 60, 50n * SH) };
        },
        want: ["m1", "m2", "m3", "m4", "m5"],
      },
      {
        // side_cap 8: eight asks, one a maker; eight bids, v's at 1¢ the worst.
        label: "eight makers filled at fill_cap 8, then another key's bid evicted: nine positions, the makers in fill order, then the victim",
        build: () => {
          const names = ["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8"];
          const m = mk({ keys: ["author", "t1", "v", ...names].map(k), author: k("author"), sideCap: 8 });
          names.forEach((n, j) => must(m, k(n), "BUY_NO", 45 - j, 10n * SH));
          must(m, k("v"), "BUY_YES", 1, 100n * SH);
          for (let j = 0; j < 6; j++) must(m, k(names[j]), "BUY_YES", 10 + j, 10n * SH);
          return { s: m, taker: k("t1"), o: ord("BUY_YES", 70, 90n * SH) };
        },
        want: ["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8", "v"],
      },
      {
        label: "nine makers at fill_cap 32, each named once, in fill order",
        build: () => {
          const names = ["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8", "m9"];
          const m = mk({ keys: ["author", "t1", ...names].map(k), author: k("author"), fillCap: 32 });
          names.forEach((n, j) => must(m, k(n), "BUY_NO", 45 - j, 10n * SH));
          return { s: m, taker: k("t1"), o: ord("BUY_YES", 70, 90n * SH) };
        },
        want: ["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8", "m9"],
      },
    ];
    for (const c of cases) {
      const { s: m, taker, o: order } = c.build();
      const mkt = A.thesisMarketPda(9n)[0];
      const q2 = A.quotePlaceOrder(mkt, quoteOf(m, taker, order));
      const list = q2.remainingAccounts;
      const placed2 = m.place(taker, order);
      const expect = c.want.map((x) => A.thesisPositionPda(mkt, new PublicKey(k(x)))[0].toBase58());
      const v = judgeList(list, positionsOf(A, mkt, m.keys), taker, placed2);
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
    const before = snap({ m: s.m, book: s.book });
    const q = A.quotePlaceOrder(market, quoteOf(s, t1, ord("BUY_YES", 56, 20n * SH)));
    const unchanged = snap({ m: s.m, book: s.book }) === before;
    const placed = s.place(t1, ord("BUY_YES", 56, 20n * SH));
    check(
      unchanged && json(q.placed) === json(placed) && json(q.parties) === json([t2]) && json(q.remainingAccounts.map((x) => x.pubkey.toBase58())) === json([pos(t2)]),
      `quotePlaceOrder previews on copies (the market and book unchanged), equals the placement made after it, and names t2 alone`,
    );
    // quote reads the close as thesis.rs does: trading while now < closes_at.
    const at = (now: bigint) => attempt(() => B.quote({ ...quoteOf(s, t2, ord("BUY_NO", 40, 10n * SH)), now, closesAt: CLOSES_AT }));
    const edge = [at(CLOSES_AT - 1n), at(CLOSES_AT), at(CLOSES_AT + 1n)];
    check(json(edge) === json(["ok", "TradingClosed", "TradingClosed"]), `quote takes an order a second before closes_at and refuses it at closes_at and after (${edge.join(", ")})`);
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
    // A key with spaces around it is not the address it contains.
    const padded = [codeOf(() => A.remainingAccountsFor(market, fill(` ${addressOf("typed/maker")} `), t)), codeOf(() => A.ownerAddress(`${t}\n`))];
    // Spaces alone are text, not an empty owner; and the taker is checked
    // even when the placement books no other key (a rest with no fill).
    const blank = codeOf(() => A.ownerAddress("   "));
    const alone = codeOf(() => A.remainingAccountsFor(market, { ...fill(addressOf("typed/maker")), fills: [], outcome: "rest", rested: SH }, ""));
    check(
      empty === "EmptyOwner" && bad === "BadOwner" && noTaker === "EmptyOwner" && json(padded) === json(["BadOwner", "BadOwner"]) && blank === "BadOwner" && alone === "EmptyOwner",
      `an owner that names no account is a ThesisAccountError (a RangeError), never @solana/web3.js's plain Error: an empty maker (${empty}), a maker that is not an address (${bad}), an empty taker (${noTaker}), an address with spaces or a line break around it (${padded.join(", ")}), three spaces (${blank}), and an empty taker whose placement names no other key (${alone})`,
    );
  });
  guard("stale plan", () => {
    // apply refuses a plan whose slots changed since, a RangeError thrown
    // before anything moves: a maker's slot emptied, holding another order,
    // or its order partly filled; a victim's slot emptied or refilled.
    const maker = (change: (s: B.Sim) => void) => {
      const s = mk();
      must(s, "t2", "BUY_NO", 45, 10n * SH);
      const plan = B.plan(s.m, s.book, "t1", s.position("t1"), ord("BUY_YES", 56, 10n * SH), true, 0n);
      change(s);
      return { s, plan };
    };
    const victim = (change: (s: B.Sim) => void) => {
      const s = mk({ sideCap: 2 });
      must(s, "t2", "BUY_YES", 40, 10n * SH);
      const plan = B.plan(s.m, s.book, "t1", s.position("t1"), ord("BUY_YES", 45, 10n * SH), true, 0n);
      change(s);
      return { s, plan };
    };
    // Two makers, t2's order 2 in slot 1 and t3's order 3 in slot 2: every
    // fill's slot and quantity is checked, not only the first's.
    const makers = (t3: bigint) => {
      const s = mk();
      must(s, "t2", "BUY_NO", 45, 10n * SH);
      must(s, "t3", "BUY_NO", 44, t3);
      return s;
    };
    const two = (change: (s: B.Sim) => void) => {
      const s = makers(10n * SH);
      const plan = B.plan(s.m, s.book, "t1", s.position("t1"), ord("BUY_YES", 57, 20n * SH), true, 0n);
      change(s);
      return { s, plan };
    };
    // Three makers, t4's order 4 the third fill, in slot 3.
    const threeMakers = (t4: bigint) => {
      const s = mk();
      must(s, "t2", "BUY_NO", 45, 10n * SH);
      must(s, "t3", "BUY_NO", 44, 10n * SH);
      must(s, "t4", "BUY_NO", 43, t4);
      return s;
    };
    const three = (change: (s: B.Sim) => void) => {
      const s = threeMakers(10n * SH);
      const plan = B.plan(s.m, s.book, "t1", s.position("t1"), ord("BUY_YES", 58, 30n * SH), true, 0n);
      change(s);
      return { s, plan };
    };
    const stale: [string, { s: B.Sim; plan: B.Plan }][] = [
      ["the maker cancelled", maker((s) => run(s, { op: "cancel", key: "t2", id: 2n }))],
      ["another order in the maker's slot", maker((s) => (run(s, { op: "cancel", key: "t2", id: 2n }), must(s, "t3", "BUY_NO", 40, 10n * SH)))],
      ["the maker partly filled", maker((s) => must(s, "t3", "BUY_YES", 56, 4n * SH))],
      ["the victim cancelled", victim((s) => run(s, { op: "cancel", key: "t2", id: 2n }))],
      ["another order in the victim's slot", victim((s) => (run(s, { op: "cancel", key: "t2", id: 2n }), must(s, "t3", "BUY_YES", 41, 10n * SH)))],
      ["the second of two makers cancelled", two((s) => run(s, { op: "cancel", key: "t3", id: 3n }))],
      ["another order in the second maker's slot", two((s) => (run(s, { op: "cancel", key: "t3", id: 3n }), must(s, "t4", "BUY_NO", 43, 10n * SH)))],
      ["the second maker, same id and slot on another book, holding 4 of its 10 shares", { s: makers(4n * SH), plan: two(() => undefined).plan }],
      ["the third of three makers cancelled", three((s) => run(s, { op: "cancel", key: "t4", id: 4n }))],
      ["another order in the third maker's slot", three((s) => (run(s, { op: "cancel", key: "t4", id: 4n }), must(s, "t5", "BUY_NO", 30, 10n * SH)))],
      ["the third maker, same id and slot on another book, holding 4 of its 10 shares", { s: threeMakers(4n * SH), plan: three(() => undefined).plan }],
    ];
    const off = stale.flatMap(([what, { s, plan }]) => {
      const before = snap({ m: s.m, book: s.book });
      const refused = rangeError(() => B.apply(s.m, s.book, plan));
      return refused && snap({ m: s.m, book: s.book }) === before ? [] : [`${what}: ${refused ? "state changed" : "applied"}`];
    });
    const fresh = maker(() => undefined);
    check(
      off.length === 0 && fresh.plan.victim === null && B.apply(fresh.s.m, fresh.s.book, fresh.plan).fills.length === 1,
      `apply refuses a plan whose maker was cancelled, replaced in its slot or partly filled since, or whose victim was cancelled or replaced, before anything changes, whichever of its fills is stale (the second of two makers, or the third of three, gone, replaced, or holding less on another book); a plan still true applies`,
      off.join("\n"),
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
      const positions = positionsOf(A, market, keys);
      for (const st of sc.steps.slice(1)) {
        if (st.op !== "close") sim.at(BigInt(st.t));
        if (st.op === "place") {
          const owner = name(st.key);
          const o = ord(st.kind as B.Kind, Number(st.price), BigInt(st.qty), st.tif as B.Tif);
          const was = stateKey(sim);
          let q: ReturnType<Accounts["quotePlaceOrder"]>;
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

function sectionI(): void {
  head("I", "the port against book.rs where the shared file is silent");
  const rs = raw("programs/prediction-escrow/src/book.rs");
  guard("roster", () => {
    // Five of these never occur in the file, so only book.rs itself pins them.
    // Read tolerantly, by the gate's Rust lexer: any visibility, attributes,
    // comments of any kind (nested block comments too), raw strings,
    // payloads and explicit discriminants are allowed; only the names and
    // their order count.
    const variants = rustEnumVariants(rs, "BookError") ?? [];
    const named = variants.every((v) => /^[A-Z]\w*$/.test(v));
    check(
      named && variants.length >= 20 && json(variants) === json(B.BOOK_ERRORS),
      `BOOK_ERRORS is book.rs's enum BookError, read from its source: all ${variants.length} variants, in order (TradingOpen, NotSettled, Overflow, Corrupt and BadConfig, which the file never names, among them)`,
      `book.rs ${json(variants)}\nport    ${json(B.BOOK_ERRORS)}`,
    );
  });
  guard("config bounds", () => {
    // The Config section's bounds, each edge in and one past it out: side_cap
    // from 1 to 64 (and 257, which a cut to one byte would make 1), fill_cap
    // from 1 to 32, a min_trade floor of $1, rate_max from 1 to 1,000,
    // rate_window from 1 s to an hour, a rake total over 0. Where the spec is
    // silent, book.rs's Rates::valid and Rates::for_market: the total at most
    // 10,000 bps, the author's leg and the creator's inside it (Sigma's may be 0).
    const t0: B.MarketTerms = { author: "a", creator: "c", rates: B.THREE_ONE_ONE, minTrade: 1_000_000n, sideCap: 64, fillCap: 8, sells: true, rateMax: 30, rateWindow: 60 };
    const r = (rakeBps: number, authorBps: number, creatorBps: number): Partial<B.MarketTerms> => ({ rates: { rakeBps, authorBps, creatorBps } });
    const rows: [string, Partial<B.MarketTerms>, string][] = [
      ["side_cap 1", { sideCap: 1 }, "ok"],
      ["side_cap 64", { sideCap: 64 }, "ok"],
      ["side_cap 0", { sideCap: 0 }, "BadConfig"],
      ["side_cap 65", { sideCap: 65 }, "BadConfig"],
      ["side_cap 257 (1 if cut to a byte)", { sideCap: 257 }, "BadConfig"],
      ["fill_cap 1", { fillCap: 1 }, "ok"],
      ["fill_cap 32", { fillCap: 32 }, "ok"],
      ["fill_cap 0", { fillCap: 0 }, "BadConfig"],
      ["fill_cap 33", { fillCap: 33 }, "BadConfig"],
      ["min_trade $1", { minTrade: 1_000_000n }, "ok"],
      ["min_trade u64::MAX", { minTrade: B.U64_MAX }, "ok"],
      ["min_trade $1 less a unit", { minTrade: 999_999n }, "BadConfig"],
      ["rate_max 1", { rateMax: 1 }, "ok"],
      ["rate_max 1,000", { rateMax: 1_000 }, "ok"],
      ["rate_max 0", { rateMax: 0 }, "BadConfig"],
      ["rate_max 1,001", { rateMax: 1_001 }, "BadConfig"],
      ["rate_window 1", { rateWindow: 1 }, "ok"],
      ["rate_window 3,600", { rateWindow: 3_600 }, "ok"],
      ["rate_window 0", { rateWindow: 0 }, "BadConfig"],
      ["rate_window 3,601", { rateWindow: 3_601 }, "BadConfig"],
      ["a 1 bps rake", r(1, 0, 0), "ok"],
      ["a 0 bps rake", r(0, 0, 0), "BadConfig"],
      ["a 10,000 bps rake", r(10_000, 0, 0), "ok"],
      ["a 10,001 bps rake", r(10_001, 0, 0), "BadConfig"],
      ["legs filling the total (Sigma's 0)", r(500, 300, 200), "ok"],
      ["legs one over the total", r(500, 300, 201), "BadConfig"],
    ];
    const off = rows.map(([what, o, want]) => [what, attempt(() => B.newMarket({ ...t0, ...o })), want]).filter(([, got, want]) => got !== want);
    const forMarket: [string, string][] = [
      [attempt(() => B.ratesForMarket(9_800, 100, 100, false)), "ok"],
      [attempt(() => B.ratesForMarket(9_801, 100, 100, false)), "BadConfig"],
      [json(B.ratesForMarket(300, 100, 100, true)), json({ rakeBps: 500, authorBps: 200, creatorBps: 0 })],
      [json(B.ratesForMarket(300, 100, 100, false)), json({ rakeBps: 500, authorBps: 100, creatorBps: 100 })],
      // Legs that differ: the fold adds the creator's to the author's, once.
      [json(B.ratesForMarket(300, 150, 50, true)), json({ rakeBps: 500, authorBps: 200, creatorBps: 0 })],
      [json(B.ratesForMarket(300, 150, 50, false)), json({ rakeBps: 500, authorBps: 150, creatorBps: 50 })],
      [json(B.ratesForMarket(250, 0, 70, true)), json({ rakeBps: 320, authorBps: 70, creatorBps: 0 })],
    ];
    const fm = forMarket.filter(([got, want]) => got !== want);
    check(
      off.length === 0 && fm.length === 0,
      `newMarket at every Config bound, each edge in and one past it out (${rows.length} rows); ratesForMarket takes 10,000 bps in all and refuses 10,001, and a market its author creates gets Sigma's 300 and the author's 200; with legs that differ the author's own market adds the creator's leg to the author's (300/150/50 gives 500/200/0, 250/0/70 gives 320/70/0) and another key's keeps them apart (500/150/50)`,
      [...off.map(([w, g, x]) => `${w}: ${g}, want ${x}`), ...fm.map(([g, x]) => `ratesForMarket ${g}, want ${x}`)].join("\n"),
    );
  });
  guard("closesAt", () => {
    // Transcribed from book.rs's closes_at (the spec does not give the lead):
    // window = resolves_at − created_at, none when that leaves i64 or is not
    // above 0; else resolves_at − clamp(window ÷ 10, 60 s, 3,600 s), none when
    // that leaves i64. Rust's ÷ truncates, so the lead rounds down.
    const rows: [bigint, bigint, bigint | null][] = [
      [100n, 100n, null],
      [100n, 50n, null],
      [0n, -1n, null],
      [0n, 1n, -59n],
      [0n, 599n, 539n],
      [0n, 600n, 540n],
      [0n, 601n, 541n],
      [0n, 1_005n, 905n],
      [0n, 1_009n, 909n],
      [0n, 1_010n, 909n],
      [0n, 36_000n, 32_400n],
      [0n, 36_009n, 32_409n],
      [0n, 36_010n, 32_410n],
      [0n, 604_800n, 601_200n],
      [-1_000n, 0n, -100n],
      [B.I64_MIN, B.I64_MAX, null],
      [B.I64_MIN, B.I64_MIN + 1n, null],
      [B.I64_MAX - 1n, B.I64_MAX, B.I64_MAX - 60n],
    ];
    const off = rows.filter(([c, r, want]) => B.closesAt(c, r) !== want).map(([c, r, want]) => `closesAt(${c}, ${r}) is ${B.closesAt(c, r)}, want ${want}`);
    check(
      off.length === 0,
      `closesAt as book.rs's closes_at (${rows.length} rows): none for an empty or a negative window or past i64; the lead window ÷ 10 rounded down (1,005 s closes at 905), held to 60 s–1 h at both edges`,
      off.join("\n"),
    );
  });
  // The shared file holds min_trade at $1, R12's window at a minute or less
  // and closes_at at 86,400 s in every scenario; the port must read each
  // from the market, as book.rs does, not from those figures.
  guard("min_trade over the floor", () => {
    // min_trade $5. t1 holds 20 NO, minted against the seed at x 50.
    const s = mk({ minTrade: 5n * USD });
    must(s, "t1", "BUY_NO", 50, 20n * SH);
    const got = [
      put(s, "t1", "SELL_NO", 50, 5n * SH).code,
      put(s, "t1", "SELL_NO", 20, 20n * SH).code,
      put(s, "t2", "BUY_YES", 50, 9_990_000n).code,
      put(s, "t2", "BUY_YES", 50, 10n * SH).code,
    ];
    check(
      json(got) === json(["BelowMinimum", "ok", "BelowMinimum", "ok"]),
      `R3.6 reads the market's min_trade: at $5, 5 of a key's 20 NO offered for $2.50 is BelowMinimum while all 20 for $4 is a full exit, and a buy of 9.99 YES at 50¢ ($4.995) is BelowMinimum while 10 ($5) is accepted (${got.join(", ")})`,
    );
  });
  guard("a window over a minute", () => {
    // rate_max 1: one counted action per window.
    const hour = mk({ rateMax: 1, rateWindow: 3_600 });
    const a = [0n, 61n, 3_599n, 3_600n].map((t) => {
      hour.at(t);
      return put(hour, "t1", "BUY_YES", 40, 10n * SH).code;
    });
    const w = hour.position("t1").window;
    const short = mk({ rateMax: 1, rateWindow: 61 });
    const b = [0n, 60n, 61n].map((t) => {
      short.at(t);
      return put(short, "t1", "BUY_YES", 40, 10n * SH).code;
    });
    check(
      json(a) === json(["ok", "RateLimited", "RateLimited", "ok"]) && w.start === 3_600n && w.count === 1 && json(b) === json(["ok", "RateLimited", "ok"]),
      `R12 reads the market's rate_window: at 3,600 s a key that acted at t 0 is RateLimited at t 61 and t 3,599 and acts again at t 3,600, its window then (3,600, 1); at 61 s it is RateLimited at t 60 and free at t 61 (${a.join(", ")}; window ${json(w)}; ${b.join(", ")})`,
    );
  });
  guard("closes_at off 86,400", () => {
    // A market that closes at 90,000 s.
    const s = mk({ closesAt: 90_000n });
    s.at(86_400n);
    const placed = put(s, "t1", "BUY_YES", 40, 10n * SH).code;
    const quoted = [89_999n, 90_000n].map((now) => attempt(() => B.quote({ ...quoteOf(s, "t2", ord("BUY_NO", 40, 10n * SH)), now, closesAt: 90_000n })));
    const shut = mk({ closesAt: 90_000n });
    shut.at(50_000n);
    run(shut, { op: "close" });
    // Sim's own edge: at t 89,999 a placement and a cancel go through, and
    // at 90,000 both are TradingClosed.
    const edge = mk({ closesAt: 90_000n });
    const id = must(edge, "t1", "BUY_YES", 40, 10n * SH).id;
    edge.at(89_999n);
    const second = put(edge, "t2", "BUY_YES", 41, 10n * SH);
    const lastSecond = [second.code, run(edge, { op: "cancel", key: "t1", id })];
    edge.at(90_000n);
    const atClose = [put(edge, "t3", "BUY_YES", 42, 10n * SH).code, run(edge, { op: "cancel", key: "t2", id: second.placed?.id ?? 0n })];
    check(
      placed === "ok" && json(quoted) === json(["ok", "TradingClosed"]) && shut.now === 90_000n && shut.closed && json(lastSecond) === json(["ok", "ok"]) && json(atClose) === json(["TradingClosed", "TradingClosed"]),
      `Sim and quote read the market's closes_at: closing at 90,000 s, a placement at t 86,400 is accepted, quote accepts at now 89,999 and answers TradingClosed at 90,000, Sim takes a placement and a cancel at t 89,999 and refuses both at 90,000, and the close step runs at 90,000 (${placed}; ${quoted.join(", ")}; ${lastSecond.join(", ")}; ${atClose.join(", ")}; closed at ${shut.now})`,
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
    // Before closes_at, whatever the feed or the book holds: an open market on
    // a halted feed, and one whose only resting order is an ask, still trade;
    // a cancelled market on a halted feed gives its orders back at once.
    const h = mk();
    run(h, { op: "halt" });
    const halted = attempt(() => B.closeNext(h.m, h.book.clone(), true));
    const a = mk();
    run(a, { op: "cancel", key: "author", id: B.SEED_ID });
    must(a, "t1", "BUY_NO", 40, 10n * SH);
    const asksOnly = attempt(() => B.closeNext(a.m, a.book.clone(), true));
    const hv = mk({ creator: "creator" });
    B.cancelMarket(hv.m, "creator");
    run(hv, { op: "halt" });
    const haltedVoid = B.closeNext(hv.m, hv.book, true)?.id;
    check(
      open === "TradingOpen" && atClose === B.SEED_ID && cancelled === B.SEED_ID && halted === "TradingOpen" && asksOnly === "TradingOpen" && haltedVoid === B.SEED_ID,
      `the close crank answers TradingOpen while the market trades (${open}), on a halted feed too (${halted}) and with only an ask resting (${asksOnly}); it gives orders back once closes_at comes, and straight away after cancel_market, halted or not (order ${atClose}, order ${cancelled}, order ${haltedVoid})`,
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
  guard("settled markets", () => {
    // Once resolved, a market is no longer open: it resolves no second time,
    // cannot be voided, and takes no order or cancel even before closes_at.
    const resolved = () => {
      const s = mk();
      B.resolve(s.m, true);
      return s;
    };
    const a = resolved();
    const got = [
      attempt(() => B.resolve(a.m, false)),
      a.m.status,
      attempt(() => B.voidMarket(resolved().m)),
      attempt(() => {
        const s = resolved();
        return B.plan(s.m, s.book, "t1", s.position("t1"), ord("BUY_YES", 40, 10n * SH), true, 0n);
      }),
      attempt(() => {
        const s = resolved();
        return B.cancel(s.m, s.book, "author", B.SEED_ID, true, s.position("author"), 0n);
      }),
    ];
    check(
      json(got) === json(["MarketNotOpen", "resolved_yes", "MarketNotOpen", "TradingClosed", "TradingClosed"]),
      `a market resolved for YES refuses a second resolution (MarketNotOpen, staying resolved_yes) and a void (MarketNotOpen), and before closes_at answers an order and a cancel with TradingClosed (${got.join(", ")})`,
    );
  });
  guard("input types", () => {
    // types.ts's promise: an input outside the Rust type book.rs gives it is
    // the caller's bug, thrown as a RangeError, never answered with a
    // BookError or a result. One row per guarded parameter of each entry
    // point, each such that dropping that one guard changes its answer.
    const s = mk();
    const at = (o: Partial<B.NewOrder>, now = 0n, closesAt = CLOSES_AT) => () => B.quote({ ...quoteOf(s, "t1", { ...ord("BUY_YES", 40, 10n * SH), ...o } as B.NewOrder), now, closesAt });
    const t0: B.MarketTerms = { author: "a", creator: "c", rates: B.THREE_ONE_ONE, minTrade: B.DEFAULTS.minTrade, sideCap: 64, fillCap: 8, sells: true, rateMax: 30, rateWindow: 60 };
    const nm = (o: Partial<B.MarketTerms>) => () => B.newMarket({ ...t0, ...o });
    const wide = (o: Partial<B.Rates>): B.Rates => ({ ...B.THREE_ONE_ONE, ...o });
    const cancelId = (id: bigint) => () => B.cancel(B.cloneMarket(s.m), s.book.clone(), "author", id, true, s.position("author"), 0n);
    const two64 = 1n << 64n;
    const rows: [string, () => unknown][] = [
      ["order price 256", at({ price: 256 })],
      ["order price 40.5", at({ price: 40.5 })],
      ["order qty 2^64", at({ qty: two64 })],
      ["order qty as a number", at({ qty: 10_000_000 as unknown as bigint })],
      ["order kind 'buy_yes'", at({ kind: "buy_yes" as B.Kind })],
      ["order tif 'ioc'", at({ tif: "ioc" as B.Tif })],
      ["order tif missing", at({ tif: undefined as unknown as B.Tif })],
      ["now 2^63, the close later", at({}, 1n << 63n, two64)],
      ["rateNext now 2^63", () => B.rateNext(s.m, new B.Position(), B.I64_MAX + 1n)],
      ["cancel id -1", cancelId(-1n)],
      ["cancel id 2^64", cancelId(two64)],
      ["value q -LOT", () => B.value(-B.LOT, 50)],
      ["value p 256", () => B.value(B.LOT, 256)],
      ["rk V -1", () => B.rk(-1n, 500)],
      ["rk rake 65,536", () => B.rk(1n, 65_536)],
      ["split r 2^64", () => B.split(two64, B.THREE_ONE_ONE)],
      ["split rake 65,536", () => B.split(100n, wide({ rakeBps: 65_536 }))],
      ["seedSize amount -1", () => B.seedSize(-1n, 50, 0n, 0n, B.THREE_ONE_ONE)],
      ["seedSize amount 2^64", () => B.seedSize(two64, 50, B.DEFAULTS.minSeed, 0n, B.THREE_ONE_ONE)],
      ["seedSize price 256", () => B.seedSize(105n * USD, 256, B.DEFAULTS.minSeed, 0n, B.THREE_ONE_ONE)],
      ["seedSize min_seed -1", () => B.seedSize(105n * USD, 50, -1n, 0n, B.THREE_ONE_ONE)],
      ["seedSize max_seed 2^64", () => B.seedSize(105n * USD, 50, B.DEFAULTS.minSeed, two64, B.THREE_ONE_ONE)],
      ["newMarket side_cap 65,536", nm({ sideCap: 65_536 })],
      ["newMarket fill_cap 256", nm({ fillCap: 256 })],
      ["newMarket rate_max 65,536", nm({ rateMax: 65_536 })],
      ["newMarket rate_window 2^32", nm({ rateWindow: 2 ** 32 })],
      ["newMarket min_trade 2^64", nm({ minTrade: two64 })],
      ["newMarket rake 65,536", nm({ rates: wide({ rakeBps: 65_536 }) })],
      ["newMarket author_bps 65,536", nm({ rates: wide({ authorBps: 65_536 }) })],
      ["newMarket creator_bps 65,536", nm({ rates: wide({ creatorBps: 65_536 }) })],
      ["ratesForMarket sigma 65,536", () => B.ratesForMarket(65_536, 0, 0, false)],
      ["ratesForMarket author 65,536", () => B.ratesForMarket(0, 65_536, 0, false)],
      ["ratesForMarket creator 65,536", () => B.ratesForMarket(0, 0, 65_536, false)],
      ["closesAt created_at below i64", () => B.closesAt(B.I64_MIN - 1n, -10n)],
      ["closesAt resolves_at past i64", () => B.closesAt(B.I64_MAX - 100n, B.I64_MAX + 1_000n)],
      ["closesAt both past i64", () => B.closesAt(B.I64_MAX + 1n, B.I64_MAX + 1_001n)],
    ];
    const off = rows.flatMap(([w, f]) => {
      let r: unknown;
      try {
        r = f();
      } catch (e) {
        return e instanceof RangeError ? [] : [`${w}: ${e instanceof B.BookError ? `BookError ${e.code}` : String(e)}`];
      }
      return [`${w}: accepted (${(json(r) ?? String(r)).slice(0, 80)})`];
    });
    check(off.length === 0, `a value book.rs's types cannot hold is a RangeError, never a BookError or a result, at quote, rateNext, cancel, value, rk, split, seedSize, newMarket, ratesForMarket and closesAt (${rows.length} rows, one per guarded parameter)`, off.join("\n"));
  });
  guard("what quote is handed", () => {
    // The app hands quote a market and a position it decoded itself. A field
    // of the wrong JS type, an Anchor enum left as an object, or a term no
    // created market can hold is the caller's bug: a RangeError, before any
    // rule, never a refusal or a preview (a fill_cap of 2n once dropped the
    // cap from the preview). One row per guard, each such that removing that
    // guard alone changes its answer.
    const s = mk();
    const two64 = 1n << 64n;
    const market = (o: Record<string, unknown>) => ({ ...s.m, ...o }) as unknown as B.Market;
    const am = (o: Record<string, unknown>) => () => B.assertMarket(market(o));
    const ap = (f: (p: B.Position) => void) => () => {
      const p = s.position("t1").clone();
      f(p);
      return B.assertPosition(p);
    };
    const req = (o: Partial<B.QuoteRequest>, order: Partial<B.NewOrder> = {}) => () => B.quote({ ...quoteOf(s, "t1", { ...ord("BUY_YES", 40, 10n * SH), ...order } as B.NewOrder), ...o });
    const badPosition = new B.Position();
    badPosition.yes = -1n;
    const rows: [string, () => unknown][] = [
      ["status as Anchor decodes it", am({ status: { open: {} } })],
      ["sells 'true'", am({ sells: "true" })],
      ["halted 'false'", am({ halted: "false" })],
      ["any_fill 0", am({ anyFill: 0 })],
      ["any_transfer missing", am({ anyTransfer: undefined })],
      ["min_trade as a number", am({ minTrade: 1_000_000 })],
      ["side_cap as a bigint", am({ sideCap: 64n })],
      ["fill_cap as a bigint", am({ fillCap: 2n })],
      ["rate_max as a bigint", am({ rateMax: 30n })],
      ["rate_window as a bigint", am({ rateWindow: 60n })],
      ["next_id −1", am({ nextId: -1n })],
      ["sets −1", am({ sets: -1n })],
      ["no legs", am({ legs: undefined })],
      ["Sigma's leg 2^64", am({ legs: { ...s.m.legs, sigma: two64 } })],
      ["the author's leg −1", am({ legs: { ...s.m.legs, author: -1n } })],
      ["the creator's leg as a number", am({ legs: { ...s.m.legs, creator: 0 } })],
      ["no rates", am({ rates: undefined })],
      ["rake_bps as a bigint", am({ rates: { ...s.m.rates, rakeBps: 500n } })],
      ["author_bps as a bigint", am({ rates: { ...s.m.rates, authorBps: 200n } })],
      ["creator_bps as a bigint", am({ rates: { ...s.m.rates, creatorBps: 0n } })],
      ["side_cap 65", am({ sideCap: 65 })],
      ["fill_cap 0", am({ fillCap: 0 })],
      ["rate_max 1,001", am({ rateMax: 1_001 })],
      ["rate_window 0", am({ rateWindow: 0 })],
      ["min_trade $1 less a unit", am({ minTrade: 999_999n })],
      ["legs one over the total (500/300/201)", am({ rates: { rakeBps: 500, authorBps: 300, creatorBps: 201 } })],
      ["a position's yes 2^64", ap((p) => (p.yes = two64))],
      ["a position's no −1", ap((p) => (p.no = -1n))],
      ["a position's paid_value as a number", ap((p) => (p.paidValue = 5 as unknown as bigint))],
      ["a position's rake_paid 2^64", ap((p) => (p.rakePaid = two64))],
      ["a position's credit −1", ap((p) => (p.credit = -1n))],
      ["a position's window start 2^63", ap((p) => (p.window = { start: B.I64_MAX + 1n, count: 0 }))],
      ["a position's window count 65,536", ap((p) => (p.window = { start: 0n, count: 65_536 }))],
      ["a position with no window", ap((p) => (p.window = undefined as unknown as B.Window))],
      ["quote: a market whose fill_cap is 2n", req({ market: market({ fillCap: 2n }) })],
      ["quote: a resolved market whose fill_cap is 2n", req({ market: market({ status: "resolved_yes", fillCap: 2n }) })],
      ["quote: a book of another side_cap", req({ book: B.Book.empty(2) })],
      ["quote: a position whose yes is −1", req({ position: badPosition })],
      ["quote: now under i64, a refusal next", req({ now: B.I64_MIN - 1n }, { price: 0 })],
      ["quote: closes_at 2^63, a refusal next", req({ closesAt: B.I64_MAX + 1n }, { price: 0 })],
    ];
    const off = rows.flatMap(([w, f]) => {
      let r: unknown;
      try {
        r = f();
      } catch (e) {
        return e instanceof RangeError ? [] : [`${w}: ${e instanceof B.BookError ? `BookError ${e.code}` : String(e)}`];
      }
      return [`${w}: accepted (${(json(r) ?? String(r)).slice(0, 80)})`];
    });
    // And a request that is sound still quotes.
    const fine = attempt(() => B.quote(quoteOf(s, "t1", ord("BUY_YES", 40, 10n * SH))));
    check(
      off.length === 0 && fine === "ok",
      `assertMarket, assertPosition and quote refuse a market or position no chain account could hold, a book of another side_cap, and a now or closes_at outside i64, each with a RangeError before any rule (${rows.length} rows, one per guard), and a sound request still quotes (${fine})`,
      off.join("\n"),
    );
    // The lists the engine reads its codes from are frozen: a caller's sort
    // of KINDS throws, and every kind keeps book.rs's byte.
    const lists: [string, readonly unknown[]][] = [
      ["KINDS", B.KINDS],
      ["TIFS", B.TIFS],
      ["FILL_TYPES", B.FILL_TYPES],
      ["OUTCOMES", B.OUTCOMES],
      ["BOOK_ERRORS", B.BOOK_ERRORS],
      ["ENDINGS", B.ENDINGS],
    ];
    const loose = lists.filter(([, l]) => !Object.isFrozen(l)).map(([n]) => n);
    let sorted = "not tried: a list is not frozen";
    if (loose.length === 0) {
      try {
        Array.prototype.sort.call(B.KINDS, (a: B.Kind, b: B.Kind) => (a < b ? 1 : -1));
        sorted = "sorted in place";
      } catch (e) {
        sorted = e instanceof TypeError ? "TypeError" : String(e);
      }
    }
    const bytes = B.KINDS.map((k) => B.kindCode(k));
    check(
      loose.length === 0 && sorted === "TypeError" && json(bytes) === json(B.KINDS.map((k) => KIND_CODE[k])) && json(B.KINDS) === json(["BUY_YES", "BUY_NO", "SELL_YES", "SELL_NO"]),
      `KINDS, TIFS, FILL_TYPES, OUTCOMES, BOOK_ERRORS and ENDINGS are frozen: sorting KINDS in place throws a TypeError (${sorted}), and the kinds keep their order and book.rs's bytes (${bytes.join(", ")})`,
      `not frozen: ${loose.join(", ")}`,
    );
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
    // checked_add's edge and its error's name, a part lot's value floored, and
    // a zero total's split (Sigma takes all of it: book.rs's arm for it).
    const sums = [attempt(() => B.add(B.U64_MAX - 1n, 1n)), B.add(B.U64_MAX - 1n, 1n) === B.U64_MAX, attempt(() => B.add(B.U64_MAX, 1n)), attempt(() => B.fillRake(B.U64_MAX, 1n, B.THREE_ONE_ONE))];
    const part = [B.value(1n, 50), B.value(1n, 99), B.value(B.LOT / 2n + 1n, 1)];
    const zero = B.split(7n, { rakeBps: 0, authorBps: 0, creatorBps: 0 });
    check(
      json(sums) === json(["ok", true, "Overflow", "Overflow"]) && json(part) === json([0n, 0n, 50n]) && json(zero) === json({ sigma: 7n, author: 0n, creator: 0n }),
      `add reaches exactly u64::MAX and past it is Overflow, as is a fill's V past u64 (${sums.join(", ")}); a value under a unit rounds down (1 unit at 50¢ and 99¢ is 0; 5,001 at 1¢ is 50); a split of 7 at a 0 bps total is all Sigma's (${json(zero)})`,
    );
  });
  guard("the library's own guards", () => {
    const off: string[] = [];
    const want = (what: string, got: unknown, w: unknown) => {
      if (json(got) !== json(w)) off.push(`${what}: ${json(got)}, want ${json(w)}`);
    };
    // Kind bytes as book.rs's Kind::code and from_code: 1–4, nothing else.
    want("kindCode", B.KINDS.map((k) => B.kindCode(k)), B.KINDS.map((k) => KIND_CODE[k]));
    // (String(), so that undefined is not read as null.)
    want("kindFromCode", [0, 1, 2, 3, 4, 5, 1.5, -1, 255].map((c) => String(B.kindFromCode(c))), ["null", "BUY_YES", "BUY_NO", "SELL_YES", "SELL_NO", "null", "null", "null", "null"]);
    // Only a BookError is one.
    want("isBookError", [B.isBookError(new B.BookError("Corrupt")), B.isBookError(new RangeError("x")), B.isBookError(new Error("Corrupt"))], [true, false, false]);
    // A decoded book of the wrong shape, and a rest at a level past 99.
    const levels = () => new Array<number>(B.LEVELS).fill(0);
    want("a book of 3 slots at side_cap 2", attempt(() => new B.Book(2, [0, 0], [levels(), levels()], [levels(), levels()], [B.emptySlot(), B.emptySlot(), B.emptySlot()])), "Corrupt");
    const bk = B.Book.empty(2);
    const was = snap(bk);
    want("a NO bid at 0¢ (level 100) rested", [attempt(() => bk.rest({ ...B.emptySlot(), owner: "x", id: 2n, left: B.LOT, kind: KIND_CODE.BUY_NO, price: 0 })), snap(bk) === was], ["Corrupt", true]);
    // The engine's barrel leaves the Solana helper out (no web3.js in it).
    want("the barrel's Solana names", ["quotePlaceOrder", "remainingAccountsFor", "THESIS_PROGRAM_ID", "thesisMarketPda"].filter((n) => n in B), []);
    // A Sim's copy shares nothing with it.
    const s = mk();
    must(s, "t1", "BUY_YES", 60, 10n * SH);
    must(s, "t2", "BUY_NO", 40, 10n * SH);
    const before = snap({ m: s.m, pos: [...s.pos].map(([k, p]) => [k, p]), book: s.book.slots });
    const c = s.clone();
    c.m.legs.sigma += 1n;
    c.position("t1").yes += 1n;
    c.book.slots[0].left += 1n;
    run(c, { op: "close" });
    want("a Sim's copy, changed, leaves the original", snap({ m: s.m, pos: [...s.pos].map(([k, p]) => [k, p]), book: s.book.slots }) === before, true);
    // Sim.create checks the config before the seed, as book.rs's Market::new
    // runs before seed_size.
    const d = B.DEFAULTS;
    const terms = { keys: ["a"], author: "a", creator: "a", rates: B.CREATOR_IS_AUTHOR, minTrade: d.minTrade, sideCap: 0, fillCap: 8, sells: true, minSeed: d.minSeed, maxSeed: d.maxSeed, rateMax: 30, rateWindow: 60, closesAt: CLOSES_AT };
    want("a bad config and a bad seed", attempt(() => B.Sim.create(terms, 1n, 0)), "BadConfig");
    check(off.length === 0, `kind bytes as book.rs's (1–4 only), isBookError for a BookError alone, a book of the wrong slot count and a rest past level 99 refused as Corrupt with the book unchanged, the barrel free of the Solana helper, a Sim's copy sharing nothing, and Sim.create checking the config before the seed`, off.join("\n"));
  });
  guard("R11 checker", () => {
    // A sound market: a full bid side (side_cap 4) with two bids at one level
    // and a SELL_NO, two asks at one level, a credit; and one with four asks.
    // Then one broken state at a time, each way a rule can break (over and
    // under, bids and asks, a YES bid's lock and a NO bid's, a locked book
    // and a crossed one), which R11's checker, and Sim.check over it, must
    // flag under that rule's id; and Sim.check's money both ways. Findings
    // are read by rule id, never by their wording.
    const base = mk({ sideCap: 4 });
    must(base, "t1", "BUY_YES", 55, 10n * SH);
    must(base, "t2", "BUY_NO", 45, 4n * SH);
    must(base, "t1", "SELL_YES", 70, 2n * SH);
    must(base, "t2", "SELL_NO", 40, 3n * SH);
    must(base, "t3", "BUY_NO", 25, 5n * SH);
    must(base, "t5", "BUY_NO", 25, 5n * SH);
    must(base, "t6", "BUY_YES", 55, 3n * SH);
    must(base, "t4", "BUY_YES", 70, 2n * SH);
    const asks = mk({ sideCap: 4 });
    ["t1", "t2", "t3", "t4"].forEach((k, j) => must(asks, k, "BUY_NO", 40 + j, 10n * SH));
    // A NO bid filled in part: t1's for 10 at 45¢, 4 taken by t2's YES bid.
    const partNo = mk();
    must(partNo, "t1", "BUY_NO", 45, 10n * SH);
    must(partNo, "t2", "BUY_YES", 55, 4n * SH);
    // The sound market after the close step: the crank has returned every order.
    const shut = base.clone();
    run(shut, { op: "close" });
    const slot = (c: B.Sim, owner: string, kind: B.Kind) => c.book.slot(c.book.slots.findIndex((x) => x.owner === owner && x.kind === KIND_CODE[kind]));
    const pay = (c: B.Sim, owner: string, amount: bigint) => {
      c.vault += amount;
      c.moneyIn.set(owner, (c.moneyIn.get(owner) ?? 0n) + amount);
    };
    const restRaw = (c: B.Sim, kind: B.Kind, price: number) => {
      const lock = buys(kind) ? B.lockFor(2n * SH, price, 0n, c.m.rates) : 0n;
      c.book.rest({ owner: "t6", id: c.m.nextId, left: 2n * SH, valueFilled: 0n, lock, next: 0, prev: 0, kind: KIND_CODE[kind], price });
      c.m.nextId += 1n;
      pay(c, "t6", lock);
    };
    /** A resting order's left set, its lock and the vault kept true. */
    const leave = (c: B.Sim, s: B.Slot, left: bigint) => {
      if (s.kind === KIND_CODE.SELL_NO) c.position("t2").no += s.left - left;
      s.left = left;
      if (s.kind === KIND_CODE.BUY_YES || s.kind === KIND_CODE.BUY_NO) {
        const lock = B.lockFor(left, s.price, s.valueFilled, c.m.rates);
        pay(c, s.owner, lock - s.lock);
        s.lock = lock;
      }
    };
    const relock = (c: B.Sim, owner: string, kind: B.Kind, by: bigint) => {
      slot(c, owner, kind).lock += by;
      pay(c, owner, by);
    };
    /** A resting buy moved to another price on its own list, its lock and
     *  the vault kept true. */
    const reprice = (c: B.Sim, s: B.Slot, price: number) => {
      s.price = price;
      const lock = B.lockFor(s.left, price, s.valueFilled, c.m.rates);
      pay(c, s.owner, lock - s.lock);
      s.lock = lock;
    };
    const swapIds = (a: B.Slot, b: B.Slot) => ([a.id, b.id] = [b.id, a.id]);
    const plants: [string, B.InvariantRule, (c: B.Sim) => void, B.Sim?][] = [
      ["YES one lot over sets", "R11.1", (c) => (c.position("t1").yes += B.LOT)],
      ["YES one lot under", "R11.1", (c) => (c.position("t1").yes -= B.LOT)],
      ["NO one lot over", "R11.1", (c) => (c.position("t2").no += B.LOT)],
      ["NO one lot under", "R11.1", (c) => (c.position("t2").no -= B.LOT)],
      ["YES and NO each one lot over sets, together", "R11.1", (c) => ((c.position("t1").yes += B.LOT), (c.position("t2").no += B.LOT))],
      ["YES and NO each one lot under sets, together", "R11.1", (c) => ((c.position("t1").yes -= B.LOT), (c.position("t2").no -= B.LOT))],
      ["the vault one unit over", "R11.2", (c) => pay(c, "t1", 1n)],
      ["the vault one unit under", "R11.2", (c) => pay(c, "t1", -1n)],
      ["a crossed book (an ask at x 55 under the best bid at x 60)", "R11.3", (c) => restRaw(c, "BUY_NO", 45)],
      ["a locked book (an ask at x 60, the best bid's)", "R11.3", (c) => restRaw(c, "BUY_NO", 40)],
      ["a YES bid's lock one unit over", "R11.4", (c) => relock(c, "t1", "BUY_YES", 1n)],
      ["a YES bid's lock one unit under", "R11.4", (c) => relock(c, "t1", "BUY_YES", -1n)],
      ["a NO bid's lock one unit over", "R11.4", (c) => relock(c, "t3", "BUY_NO", 1n)],
      ["a NO bid's lock one unit under", "R11.4", (c) => relock(c, "t3", "BUY_NO", -1n)],
      ["the seed's lock one unit over", "R11.4", (c) => relock(c, "author", "BUY_YES", 1n)],
      ["the seed's lock one unit under", "R11.4", (c) => relock(c, "author", "BUY_YES", -1n)],
      // The vault left as it was: the locks the checker sums are the ones held.
      ["a YES bid's lock one unit over, the vault not", "R11.2", (c) => (slot(c, "t1", "BUY_YES").lock += 1n)],
      ["a NO bid's lock one unit under, the vault not", "R11.2", (c) => (slot(c, "t3", "BUY_NO").lock -= 1n)],
      ["the seed's remainder half a lot short", "lots", (c) => leave(c, slot(c, "author", "BUY_YES"), 200n * SH - B.LOT / 2n)],
      ["a fifth bid over side_cap 4", "R11.5", (c) => restRaw(c, "BUY_YES", 40)],
      ["a fifth ask over side_cap 4", "R11.5", (c) => restRaw(c, "BUY_NO", 30), asks],
      ["the bids' count one over their list", "R11.5", (c) => (c.book.count[0] += 1)],
      ["the bids' count one under", "R11.5", (c) => (c.book.count[0] -= 1)],
      ["the asks' count one over", "R11.5", (c) => (c.book.count[1] += 1)],
      ["the asks' count one under", "R11.5", (c) => (c.book.count[1] -= 1)],
      ["a count over rate_max", "R11.7", (c) => (c.position("t3").window = { start: 0n, count: c.m.rateMax + 1 })],
      ["a bid's remainder not a whole lot", "lots", (c) => leave(c, slot(c, "author", "BUY_YES"), 200n * SH - 1n)],
      ["an ask's remainder not a whole lot", "lots", (c) => leave(c, slot(c, "t3", "BUY_NO"), 5n * SH - 1n)],
      ["a resting buy with 0 left", "lots", (c) => leave(c, slot(c, "t6", "BUY_YES"), 0n)],
      ["a resting sell with 0 left", "lots", (c) => leave(c, slot(c, "t2", "SELL_NO"), 0n)],
      ["two bids at one level out of time priority", "priority", (c) => swapIds(slot(c, "t1", "BUY_YES"), slot(c, "t6", "BUY_YES"))],
      ["two asks at one level out of time priority", "priority", (c) => swapIds(slot(c, "t3", "BUY_NO"), slot(c, "t5", "BUY_NO"))],
      // The two bids at x 55 priced 52¢ then 53¢ on their list: the second
      // outbids the first, and the walk still reaches the seed below them.
      ["two bids listed with a higher price after a lower", "priority", (c) => (reprice(c, slot(c, "t1", "BUY_YES"), 52), reprice(c, slot(c, "t6", "BUY_YES"), 53))],
      ["a NO bid filled in part, its lock one unit over", "R11.4", (c) => relock(c, "t1", "BUY_NO", 1n), partNo],
      ["a NO bid filled in part, its lock one unit under", "R11.4", (c) => relock(c, "t1", "BUY_NO", -1n), partNo],
      ["YES one lot over with no set yet", "R11.1", (c) => (c.position("t1").yes += B.LOT), asks],
      ["NO one lot over with no set yet", "R11.1", (c) => (c.position("t2").no += B.LOT), asks],
      ["a used slot on no list", "listed", (c) => Object.assign(c.book.slots[c.book.slots.findIndex((x) => x.kind === 0)], { owner: "t6", id: 999n, left: B.LOT, kind: KIND_CODE.SELL_YES, price: 80 })],
      // t1's two bids at x 55 linked into a loop: the bids cannot be listed.
      ["a level whose list runs in a circle", "unreadable", (c) => (slot(c, "t6", "BUY_YES").next = c.book.slots.indexOf(slot(c, "t1", "BUY_YES")) + 1)],
      ["USDC pulled one unit over the vault", "money", (c) => c.moneyIn.set("t1", (c.moneyIn.get("t1") ?? 0n) + 1n)],
      ["USDC pulled one unit under the vault", "money", (c) => c.moneyIn.set("t1", (c.moneyIn.get("t1") ?? 0n) - 1n)],
      ["USDC pulled one unit over the vault, after the close", "money", (c) => c.moneyIn.set("t1", (c.moneyIn.get("t1") ?? 0n) + 1n), shut],
      ["USDC pulled one unit under the vault, after the close", "money", (c) => c.moneyIn.set("t1", (c.moneyIn.get("t1") ?? 0n) - 1n), shut],
    ];
    const view = (c: B.Sim) => B.invariantViolations({ m: c.m, book: c.book, positions: c.keys.map((k) => c.position(k)), vault: c.vault });
    const rules = (v: B.Violation[]) => v.map((x) => x.rule);
    const clean = [base, asks, shut, partNo].every((c) => view(c).length === 0 && c.violations().length === 0 && c.check().length === 0) && base.book.countOf("bid") === 4 && asks.book.countOf("ask") === 4 && asks.m.sets === 0n && shut.closed && shut.book.countOf("bid") + shut.book.countOf("ask") === 0 && partNo.book.slots.some((x) => x.kind === KIND_CODE.BUY_NO && x.owner === "t1" && x.valueFilled === U("1.80") && x.left === 6n * SH);
    const wrong: string[] = [];
    for (const [what, rule, plant, from] of plants) {
      const c = (from ?? base).clone();
      plant(c);
      const inv = rules(view(c));
      const all = rules(c.violations());
      // The planted rule is flagged; Sim.check reports whatever the checker
      // does, and its money finding only when the money is what was planted.
      const ok = (rule === "money" ? !inv.includes(rule) : inv.includes(rule)) && all.includes(rule) && inv.every((r) => all.includes(r)) && (rule === "money" || !all.includes("money")) && c.check().length === all.length;
      if (!ok) wrong.push(`${what}: checkInvariants ${json(view(c))}; Sim.check ${json(c.violations())}`);
    }
    check(
      clean && wrong.length === 0,
      `R11's checker and Sim.check pass four sound markets (one after its close) and flag each of ${plants.length} planted broken ones under its rule's id: YES and NO each over and under sets and both over, and both under, together, and YES or NO over before any set exists; the vault over and under, a crossed and a locked book, a YES bid's, a NO bid's (unfilled and filled in part) and the seed's lock over and under (and a lock off with the vault left as it was, which R11.2 sees), a fifth bid and a fifth ask, either side's count over and under its list, a count over rate_max, part lots on both sides (a unit short, and the seed half a lot short), a buy and a sell resting with 0, priority broken on either side and by price within one list, an unlisted slot, a level's list looping back on itself (unreadable), and money in less out over and under the vault, before the close and after it`,
      `${clean ? "" : `the sound markets: ${json(view(base))} ${json(base.violations())} ${json(view(asks))} ${json(shut.violations())}\n`}${wrong.join("\n")}`,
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
    // Each field lands where it belongs: seven distinct figures.
    const r = B.Position.from({ yes: 1n, no: 2n, paidValue: 3n, rakePaid: 4n, credit: 5n, windowStart: -6n, windowCount: 7 });
    check(
      q instanceof B.Position && json(q) === json(p) && planned(q) === planned(p) && p.credit > 0n && p.window.count > 0 && p.paidValue > 0n &&
        json([r.yes, r.no, r.paidValue, r.rakePaid, r.credit, r.window.start, r.window.count]) === json([1n, 2n, 3n, 4n, 5n, -6n, 7]),
      `Position.from builds a Position from a decoded account's seven fields, each in its place: the same figures (credit and R12 window included) and the same plan as the position it was read from`,
    );
    // Every field at both ends of its Rust type, and one past each.
    const u64s = ["yes", "no", "paidValue", "rakePaid", "credit"] as const;
    const edges: [string, Partial<B.PositionFields>, boolean][] = [
      ...u64s.flatMap((k): [string, Partial<B.PositionFields>, boolean][] => [
        [`${k} 0`, { [k]: 0n }, true],
        [`${k} 2^64 − 1`, { [k]: B.U64_MAX }, true],
        [`${k} −1`, { [k]: -1n }, false],
        [`${k} 2^64`, { [k]: B.U64_MAX + 1n }, false],
        [`${k} as a number`, { [k]: 5 as unknown as bigint }, false],
      ]),
      ["windowStart −2^63", { windowStart: B.I64_MIN }, true],
      ["windowStart 2^63 − 1", { windowStart: B.I64_MAX }, true],
      ["windowStart −2^63 − 1", { windowStart: B.I64_MIN - 1n }, false],
      ["windowStart 2^63", { windowStart: B.I64_MAX + 1n }, false],
      ["windowStart as a number", { windowStart: 5 as unknown as bigint }, false],
      ["windowCount as a bigint", { windowCount: 5n as unknown as number }, false],
      ["windowCount 0", { windowCount: 0 }, true],
      ["windowCount 300", { windowCount: 300 }, true],
      ["windowCount 65,535", { windowCount: 65_535 }, true],
      ["windowCount −1", { windowCount: -1 }, false],
      ["windowCount 65,536", { windowCount: 65_536 }, false],
      ["windowCount 1.5", { windowCount: 1.5 }, false],
    ];
    const off = edges.filter(([, f, ok]) => rangeError(() => B.Position.from({ ...fields, ...f })) === ok).map(([w, , ok]) => `${w} ${ok ? "refused" : "accepted"}`);
    // Each figure taken is the figure stored, to the unit.
    const stored = (p: B.Position): B.PositionFields => ({ yes: p.yes, no: p.no, paidValue: p.paidValue, rakePaid: p.rakePaid, credit: p.credit, windowStart: p.window.start, windowCount: p.window.count });
    for (const [w, f, ok] of edges) {
      if (!ok) continue;
      const input = { ...fields, ...f };
      const got = stored(B.Position.from(input));
      // json writes a bigint as a string and a number as a number, so a
      // figure stored as the other JS type differs here too.
      if (json(got) !== json(input)) off.push(`${w} stored as ${json(got)}`);
    }
    check(off.length === 0, `each of its seven fields is taken at both ends of its Rust type (u64, i64, u16), and stored as given to the unit, and refused, with a RangeError, one past either end or as the wrong JS type (${edges.length} cases)`, off.join(", "));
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
    // The seed cancelled, a YES bid at 40¢ and a NO bid at 45¢ (x 55): 15¢.
    const goneWide = mk();
    run(goneWide, { op: "cancel", key: "author", id: B.SEED_ID });
    must(goneWide, "t1", "BUY_YES", 40, 10n * SH);
    must(goneWide, "t2", "BUY_NO", 45, 10n * SH);
    const before = [h(open, null), h(tight, null), h(ten, null), h(wide, null), h(odd, null, 33), h(gone, null), h(goneWide, null)];
    check(
      json(before) === json(["50 seed", "52.5 midpoint", "55 midpoint", "50 seed", "33 seed", "50 seed", "50 seed"]),
      `before any trade: the seed's 50¢ with one side only; the midpoint at a 5¢ spread (52.5¢) and at exactly 10¢ (55¢); the seed's price at 11¢ (50¢), for a seed opened at 33¢ (33¢), once the seed is cancelled, and with it cancelled at a 15¢ spread (${before.join("; ")})`,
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
    // Far from the last trade: the seed cancelled, a 30¢ YES bid and a 65¢
    // NO bid (x 35) give a midpoint of 32.5¢, 25.5¢ under the trade.
    const far = mk();
    must(far, "t2", "BUY_NO", 42, 10n * SH);
    const z = must(far, "t1", "BUY_YES", 58, 10n * SH).fills[0]?.x ?? 0;
    run(far, { op: "cancel", key: "author", id: B.SEED_ID });
    must(far, "t3", "BUY_YES", 30, 10n * SH);
    must(far, "t4", "BUY_NO", 65, 10n * SH);
    const farMid = h(far, z);
    const after = [oneSide, wideAfter, tightAfter, none, farMid];
    check(
      x === 58 && z === 58 && json(after) === json(["58 last_trade", "58 last_trade", "52.5 midpoint", "58 last_trade", "32.5 midpoint"]),
      `after a trade at 58¢: the last trade with one side only, at a 20¢ spread and on an empty book; the midpoint once the spread is 5¢, however far it sits from the trade (${after.join("; ")})`,
    );
    // After that trade, the seed's 50¢ bid against one NO bid: a spread of
    // 11¢ shows the last trade; 10¢, 8¢ and 6¢ the midpoint.
    const spreads = [39, 40, 42, 44].map((noPrice) => {
      const s = mk();
      must(s, "t2", "BUY_NO", 42, 10n * SH);
      const t = must(s, "t1", "BUY_YES", 58, 10n * SH).fills[0]?.x ?? 0;
      must(s, "t4", "BUY_NO", noPrice, 10n * SH);
      return h(s, t);
    });
    // Before any trade, the seed cancelled: a YES bid at 48¢ and a NO bid at
    // 45¢ (x 55) show their midpoint.
    const noSeed = mk();
    run(noSeed, { op: "cancel", key: "author", id: B.SEED_ID });
    must(noSeed, "t1", "BUY_YES", 48, 10n * SH);
    must(noSeed, "t2", "BUY_NO", 45, 10n * SH);
    const midNoSeed = h(noSeed, null);
    check(
      json(spreads) === json(["58 last_trade", "55 midpoint", "54 midpoint", "53 midpoint"]) && midNoSeed === "51.5 midpoint",
      `after a trade at 58¢, spreads of 11¢, 10¢, 8¢ and 6¢ show the last trade, then the midpoint at 10¢ and under (${spreads.join("; ")}); before any trade with the seed gone, a 7¢ spread shows its midpoint (${midNoSeed})`,
    );
    // Sells at the top of the book, read on the YES axis: a SELL_YES at 55¢
    // as the best ask over the seed's 50¢ bid; a SELL_NO at 45¢ (x 55) as the
    // best bid under a NO bid at 40¢ (x 60). The last trade was at x 60.
    const ask = mk();
    must(ask, "t1", "BUY_YES", 60, 4n * SH);
    must(ask, "t2", "BUY_NO", 50, 4n * SH);
    must(ask, "t1", "SELL_YES", 55, 2n * SH);
    const bid = mk();
    must(bid, "t2", "BUY_YES", 60, 4n * SH);
    must(bid, "t1", "BUY_NO", 50, 4n * SH);
    must(bid, "t1", "SELL_NO", 45, 3n * SH);
    must(bid, "t3", "BUY_NO", 40, 5n * SH);
    const sells = [h(ask, 60), h(bid, 60)];
    check(json(sells) === json(["52.5 midpoint", "57.5 midpoint"]), `with sells at the top of the book: a SELL_YES best ask at 55¢ over a 50¢ bid gives 52.5¢; a SELL_NO best bid at x 55 under an ask at x 60 gives 57.5¢ (${sells.join("; ")})`);
    // A price that is not a whole 1–99¢ is refused, the seed's even when a
    // trade or the book sets the headline.
    const refused = (
      [
        [0, 50],
        [100, 50],
        [50.5, 50],
        [null, 0],
        [null, 100],
        [58, 0],
        [58, 100],
        [58, 50.5],
      ] as const
    ).filter(([last, seed]) => !rangeError(() => B.headlinePrice(open.book, last, seed)) || !rangeError(() => B.headlinePrice(tight.book, last, seed)));
    check(refused.length === 0, `a last trade or a seed price that is not a whole 1–99¢ is a RangeError, the seed's checked even when a last trade or a midpoint is shown`, json(refused));
  });
}

/* ══ main ════════════════════════════════════════════════════════════════ */

function main(): number {
  console.log("verify-thesis-book: the thesis order book's TypeScript port, its shared file and its Solana accounts");
  const idl = readJson<Idl>(IDL_COPY);
  sectionA();
  sectionB();
  sectionC();
  sectionD();
  sectionE();
  if (idl === null) {
    head("F", "THESIS_DEPLOY_LIMITS");
    check(false, `${IDL_COPY} is missing or does not parse as JSON`);
  } else sectionF(idl);
  sectionG();
  const accounts = loadAccounts();
  if (idl === null || accounts.helper === null) {
    head("H", "place_order's accounts");
    check(
      false,
      idl === null ? `${IDL_COPY} is missing or does not parse as JSON, so §H cannot read it and the account helper, which imports it, cannot load` : "the account helper (src/lib/thesis/book/accounts.ts) did not load",
      accounts.error || undefined,
    );
  } else sectionH(idl, accounts.helper);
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
  if (fail) {
    console.log(`\nverify-thesis-book: ${fail} failed (${failed.join(", ")}), ${pass} passed`);
    return 1;
  }
  console.log(`\nverify-thesis-book: all ${pass} checks passed`);
  return 0;
}

// exitCode rather than exit(): stdout into a pipe is written asynchronously on
// macOS, and exit() would drop a long failure report's tail, summary included.
if (require.main === module) process.exitCode = main();
