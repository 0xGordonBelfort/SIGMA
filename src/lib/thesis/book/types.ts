// The thesis order book: constants, kinds, records and the error type.
//
// A TypeScript port of programs/prediction-escrow/src/book.rs, the engine the
// Solana escrow runs and test/vectors/thesis-book.json is generated from. Rule
// numbers (R1–R12) are the spec's, as book.rs cites them.
//
// Integers. book.rs's u64 and i64 figures (money, share quantities, order ids,
// the clock) are bigints here, never JS numbers. Its u8, u16 and u32 figures (a
// price in cents, the caps, a rate in bps, R12's limit and count) are JS
// numbers, all far inside 2^53. Inputs outside those Rust types (a price of
// 300, a negative or 2^64 quantity) cannot be built in Rust; here they throw a
// RangeError, a caller's bug and never a BookError. A market or position
// handed in from outside (decoded from its account) is held to the same by
// `assertMarket` and `assertPosition` (engine.ts), which `quote` runs first;
// the market's terms must also sit inside the bounds `newMarket` enforces.

/** An order's owner: a base58 address on chain, a key's name in the shared file. */
export type Key = string;

/* ── R1 and the compiled bounds, the same on both chains ── */

/** One lot in share units (a hundredth of a share); quantities are multiples. */
export const LOT = 10_000n;
/** The largest order: 10^15 share units. */
export const MAX_QTY = 1_000_000_000_000_000n;
/** Prices are whole cents. */
export const PRICE_MIN = 1;
export const PRICE_MAX = 99;
/** The basis-point denominator. */
export const BPS = 10_000n;
export const SIDE_CAP_MIN = 1;
export const SIDE_CAP_MAX = 64;
export const FILL_CAP_MIN = 1;
export const FILL_CAP_MAX = 32;
/** The seed is always order 1. */
export const SEED_ID = 1n;
/** Price levels per side, indexed by axis price 1..99 (index 0 is unused). */
export const LEVELS = 100;
/** Trading stops clamp(window ÷ 10, 60 s, 1 h) before the deadline. */
export const CLOSE_LEAD_MIN_SECS = 60n;
export const CLOSE_LEAD_MAX_SECS = 3_600n;
/** No market's min_trade may be under $1. */
export const MIN_TRADE_FLOOR = 1_000_000n;
/** R12's compiled bounds and its defaults (actions per key per window, seconds). */
export const RATE_MAX_MIN = 1;
export const RATE_MAX_MAX = 1_000;
export const RATE_WINDOW_MIN = 1;
export const RATE_WINDOW_MAX = 3_600;
export const RATE_MAX_DEFAULT = 30;
export const RATE_WINDOW_DEFAULT = 60;

/** The config's defaults, as book.rs's test kit and the shared file's
 *  constants carry them. A live market's terms are its on-chain config's. */
export const DEFAULTS = Object.freeze({
  sigmaBps: 300,
  authorBps: 100,
  creatorBps: 100,
  minTrade: 1_000_000n,
  sideCap: 64,
  fillCap: 8,
  sells: true,
  minSeed: 100_000_000n,
  maxSeed: 10_000_000_000n,
  rateMax: RATE_MAX_DEFAULT,
  rateWindow: RATE_WINDOW_DEFAULT,
});

/**
 * The thesis book's limits for deploys and inits, one object for both chains.
 *
 * - Solana: exactly init_thesis_config's ThesisConfigArgs less its four keys
 *   (these fields in camelCase), and the same figures in any
 *   update_thesis_config that sets them.
 * - OP: SigmaThesisEscrow's Limits (the SigmaThesisMarkets constructor and
 *   setLimits) has 16 fields. This object supplies its eight book and seed
 *   fields: minSeed, maxSeed, minTrade, sideCap, fillCap, sells, rateMax and
 *   rateWindow. The other eight (the market window, close buffer, feed age,
 *   trading session and threshold distance) are OP's own and not here. OP
 *   compiles its rake legs as constants (SIGMA_RAKE_BPS, AUTHOR_RAKE_BPS,
 *   CREATOR_RAKE_BPS), so the three bps figures here must equal them.
 *
 * A convention for scripts still to come: no thesis deploy, init or update
 * script exists on either branch yet. One written later takes these figures
 * from here and never types its own; review enforces that. verify:thesis-book
 * (§F) checks every figure against the spec's Config and the compiled bounds,
 * and that `sells` is on. A market the author creates gets Sigma's leg and
 * the author's two (`ratesForMarket`).
 */
export interface ThesisDeployLimits {
  sells: boolean;
  minTrade: bigint;
  rateMax: number;
  rateWindow: number;
  sideCap: number;
  fillCap: number;
  minSeed: bigint;
  maxSeed: bigint;
  sigmaBps: number;
  authorBps: number;
  creatorBps: number;
}

export const THESIS_DEPLOY_LIMITS: Readonly<ThesisDeployLimits> = Object.freeze({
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
});

export const U64_MAX = (1n << 64n) - 1n;
export const I64_MAX = (1n << 63n) - 1n;
export const I64_MIN = -(1n << 63n);

/* ── the error style ── */

/** Every variant of book.rs's BookError, in its order: R3's refusals in the
 *  order they are checked, then R4's, R8's and the seed's, then the engine's
 *  own (config, crank, settlement, arithmetic, a broken book). */
export const BOOK_ERRORS = Object.freeze([
  "TradingClosed",
  "FeedHalted",
  "PriceOutOfRange",
  "BadQuantity",
  "SellsClosed",
  "BelowMinimum",
  "NotEnoughShares",
  "RateLimited",
  "SelfTrade",
  "NotResting",
  "NotOrderOwner",
  "MarketNotOpen",
  "NotCreator",
  "MarketTraded",
  "SeedOutOfRange",
  "BadConfig",
  "TradingOpen",
  "NotSettled",
  "Overflow",
  "Corrupt",
] as const);

export type BookErrorName = (typeof BOOK_ERRORS)[number];

/**
 * The one error style of this port. A function either returns or throws a
 * BookError whose `code` is the name of the Rust variant, thrown exactly where
 * book.rs returns `Err(..)`: the refusals, and `Overflow` wherever book.rs uses
 * checked u64 arithmetic (bigints cannot overflow, so every such sum is tested
 * against 2^64 − 1). Where book.rs would panic on a broken book (an index out
 * of range), this throws `Corrupt`. Anything else thrown is a bug.
 */
export class BookError extends Error {
  readonly code: BookErrorName;

  constructor(code: BookErrorName) {
    super(code);
    this.name = "BookError";
    this.code = code;
  }
}

export function isBookError(e: unknown): e is BookError {
  return e instanceof BookError;
}

/* ── R2: kinds, sides, time in force ── */

export type Kind = "BUY_YES" | "BUY_NO" | "SELL_YES" | "SELL_NO";
/** Frozen, as every list this module exports: a kind's byte is its place
 *  here (kindCode), so a caller sorting or filling this in place would
 *  re-map every slot of every book. */
export const KINDS: readonly Kind[] = Object.freeze(["BUY_YES", "BUY_NO", "SELL_YES", "SELL_NO"] as const);

/** The byte a book slot stores for each kind; 0 marks an empty slot. */
export function kindCode(k: Kind): number {
  return KINDS.indexOf(k) + 1;
}

export function kindFromCode(c: number): Kind | null {
  return Number.isInteger(c) && c >= 1 && c <= 4 ? KINDS[c - 1] : null;
}

export function isBuy(k: Kind): boolean {
  return k === "BUY_YES" || k === "BUY_NO";
}

/** Does the order deal in YES shares (else NO)? */
export function isYes(k: Kind): boolean {
  return k === "BUY_YES" || k === "SELL_YES";
}

export type Side = "bid" | "ask";

/** Bids are BUY_YES and SELL_NO; asks are SELL_YES and BUY_NO. */
export function sideOf(k: Kind): Side {
  return k === "BUY_YES" || k === "SELL_NO" ? "bid" : "ask";
}

/** The order's place on the YES axis: p for the YES kinds, 100 − p for the NO
 *  kinds. It is its own inverse, so it also gives an order's own price at x. */
export function axis(k: Kind, p: number): number {
  return isYes(k) ? p : 100 - p;
}

export function sideIx(s: Side): 0 | 1 {
  return s === "bid" ? 0 : 1;
}

export function otherSide(s: Side): Side {
  return s === "bid" ? "ask" : "bid";
}

/** Is axis price x strictly better than y for an order on this side? */
export function better(s: Side, x: number, y: number): boolean {
  return s === "bid" ? x > y : x < y;
}

/** The level `rank` steps from the side's best end (rank 0..98). */
export function level(s: Side, rank: number): number {
  return s === "bid" ? 99 - rank : 1 + rank;
}

export type Tif = "GTC" | "IOC";
export const TIFS: readonly Tif[] = Object.freeze(["GTC", "IOC"] as const);

/** R5: a fill's type, from the kinds of its bid and its ask. */
export type FillType = "MINT" | "NORMAL_YES" | "NORMAL_NO" | "MERGE";
export const FILL_TYPES: readonly FillType[] = Object.freeze(["MINT", "NORMAL_YES", "NORMAL_NO", "MERGE"] as const);

export function fillTypeOf(bid: Kind, ask: Kind): FillType {
  if (bid === "BUY_YES" && ask === "BUY_NO") return "MINT";
  if (bid === "BUY_YES" && ask === "SELL_YES") return "NORMAL_YES";
  if (bid === "SELL_NO" && ask === "BUY_NO") return "NORMAL_NO";
  if (bid === "SELL_NO" && ask === "SELL_YES") return "MERGE";
  throw new BookError("Corrupt");
}

/** R6: how a placement ends. */
export type Outcome = "filled" | "fill_cap" | "ioc" | "rest" | "book_full";
export const OUTCOMES: readonly Outcome[] = Object.freeze(["filled", "fill_cap", "ioc", "rest", "book_full"] as const);

/** Why a resting order left the book. */
export type EndReason = "filled" | "cancelled" | "closed" | "evicted";

export type Status = "open" | "resolved_yes" | "resolved_no" | "voided";

/* ── the rake ── */

/** A market's rake in bps: its total and the author's and creator's legs;
 *  Sigma takes the rest. When one key is both author and creator it takes both
 *  legs as the author's, never two legs to one key. */
export interface Rates {
  readonly rakeBps: number;
  readonly authorBps: number;
  readonly creatorBps: number;
}

/** 5% in all: Sigma 3%, author 1%, creator 1%. */
export const THREE_ONE_ONE: Rates = Object.freeze({ rakeBps: 500, authorBps: 100, creatorBps: 100 });
/** The author creates: Sigma 3%, author 2%. */
export const CREATOR_IS_AUTHOR: Rates = Object.freeze({ rakeBps: 500, authorBps: 200, creatorBps: 0 });

/** The rake's three legs, held in the market until settlement. */
export interface Legs {
  sigma: bigint;
  author: bigint;
  creator: bigint;
}

/* ── records ── */

/** R12: a key's window in one market. Fixed, not sliding: when it started (the
 *  clock, whole seconds) and how many actions it has counted; a count of 0
 *  means no counted action yet. */
export interface Window {
  start: bigint;
  count: number;
}

/** An order as placed. */
export interface NewOrder {
  kind: Kind;
  price: number;
  qty: bigint;
  tif: Tif;
}

/** R4 and R6 decided before anything changes: the fills (book slot, quantity)
 *  in order, the remainder, the outcome, any eviction victim's slot, and the
 *  owner's R12 window once this placement counts. Beyond book.rs's Plan, the
 *  order id at each fill's slot and at the victim's is kept too, so `apply`
 *  refuses a plan whose slots changed: a fill's slot that no longer holds
 *  that order with at least the planned quantity, or a victim's slot that no
 *  longer holds the victim. It compares nothing else: a plan made before any
 *  other change (a new order that would now fill first or change the
 *  outcome, the owner's position, the market's state) is applied as it
 *  stands. Plan on the book you apply to; `quote` does both on copies. */
export interface Plan {
  owner: Key;
  order: NewOrder;
  fills: { slot: number; id: bigint; qty: bigint }[];
  left: bigint;
  outcome: Outcome;
  victim: number | null;
  victimId: bigint | null;
  window: Window;
}

/** One fill (R5), at the maker's axis price x. */
export interface Fill {
  makerId: bigint;
  maker: Key;
  makerKind: Kind;
  fillType: FillType;
  x: number;
  qty: bigint;
  makerValue: bigint;
  makerRake: bigint;
  makerLegs: Legs;
  takerValue: bigint;
  takerRake: bigint;
  takerLegs: Legs;
  /** The maker's remainder after the fill; 0 means it left the book, filled. */
  makerLeft: bigint;
}

/** An order that left the book other than by filling, with what it still held. */
export interface Returned {
  id: bigint;
  owner: Key;
  kind: Kind;
  price: number;
  left: bigint;
  lock: bigint;
}

/** A placement's result. A buy taker pays `pulled`; a sell taker gives
 *  `sharesIn` and is paid `proceeds`. `window` is the taker's R12 window with
 *  this placement counted. */
export interface Placed {
  id: bigint;
  fills: Fill[];
  pulled: bigint;
  proceeds: bigint;
  sharesIn: bigint;
  rested: bigint;
  lock: bigint;
  outcome: Outcome;
  evicted: Returned | null;
  window: Window;
}

/** The seed's size: the most whole lots whose lock fits the amount, and that
 *  lock, which is all that is taken. */
export interface Seeded {
  qty: bigint;
  pulled: bigint;
}

/* ── input guards: values book.rs's types could not hold ── */

export function assertUint(n: number, max: number, what: string): void {
  if (!Number.isInteger(n) || n < 0 || n > max) throw new RangeError(`${what}: ${n} is not an integer in 0..${max}`);
}

export function assertU64(v: bigint, what: string): void {
  if (typeof v !== "bigint" || v < 0n || v > U64_MAX) throw new RangeError(`${what}: ${String(v)} is not a u64`);
}

export function assertI64(v: bigint, what: string): void {
  if (typeof v !== "bigint" || v < I64_MIN || v > I64_MAX) throw new RangeError(`${what}: ${String(v)} is not an i64`);
}

export function assertKind(k: Kind, what: string): void {
  if (!KINDS.includes(k)) throw new RangeError(`${what}: ${String(k)} is not an order kind`);
}
