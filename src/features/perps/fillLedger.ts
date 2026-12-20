// THE LEDGER'S RULE FOR A PERPS FILL: which of the venue's trade rows are
// credited as diamonds, with how much, to whom, and exactly once.
//
// THE FOUNDER'S DECISION (2026-12-07, on what a fill earns while perps run on
// the test network): "Internal testers keep every diamond they earned on
// testnet. Balances carry over to mainnet at migration — no reset for the
// team helping build this." So a tester's test-network fills earn real, kept
// diamonds. A row is written once and nothing in the app changes, discounts
// or removes it; it records the network it was earned on, and a later move
// to mainnet reads the same rows. One thing does take rows away: deleting
// the Sigma account itself deletes its rows with it, as it does the
// account's other diamond rows (the table's ON DELETE CASCADE, the same as
// PointGift, CalloutReward and DexRocket).
//
// WHO: the accounts on the Beta Whitelist, the one list of perps testers the
// code has (src/lib/perps/builderWhitelist.ts; an admin adds an account by
// its Sigma handle). NOT whoever can trade: from an unfenced region any
// signed-in account may trade on the test network (eligibility.ts), listed
// or not, and whether such an account earns is the founder's to say. Until
// then it is told it is not eligible and nothing is written for it.
//
// FROM WHEN: the later of PERPS_FILL_REWARDS_FROM_MS (the day of the
// decision) and the INSTANT the account was put on the list. What an account
// traded before it was a tester is not a tester's fill; whether it should
// earn all the same is the same open question as the line above, and whether
// a tester's fills from before the decision count is not said either. Both
// leave rows out rather than write them. (An entry that was revoked and
// re-added counts from its FIRST listing: the list keeps no time of a
// re-add.)
//
// WHAT IS LEFT OUT CAN BE MADE UP, BUT ONLY BY A FULL RUN, AND ONLY FOR A
// WHILE. An ordinary run reads the venue from an hour before the account's
// last written row, never earlier. So after the rule is widened (an earlier
// start instant, a wording added to the list, a market kind let in) the rows
// it now lets in are reached only by a run with `full: true` for every
// listed account, which reads from the start again; and only while the venue
// still lists the trade (it keeps an account's ten thousand most recent).
// The same full run is the sweep to make before anything reads this ledger
// as final (src/lib/perps/fillRewards.ts).
//
// WHAT COUNTS: the venue's own rows for the account, read BY THE SERVER for
// the account's own address. The browser is never asked what filled: it
// signs the orders itself, so its word would mint whatever it liked. Of
// those rows, only a trade the trader made on the venue's own perps board:
//   • on a market the venue itself lists on that board (its list of them is
//     read from the venue; fillEvents.ts isPerpCoin is a second line). Not a
//     spot trade, not a trade on a board somebody else deployed (there price
//     × size is not dollars), not any other kind of market;
//   • worded as one of the venue's six trade wordings (fillEvents.ts
//     TRADER_DIRECTIONS). A liquidation, an auto-deleverage, a settlement
//     and any wording not on that list earn nothing;
//   • not marked by the venue as this account being liquidated, whatever the
//     wording (the row's `liquidation`). The OTHER side of a liquidation
//     carries the same mark with somebody else's address and is a trade its
//     maker chose: it earns. A mark that does not name an address is not
//     taken on trust either way;
//   • dated no later than now (a row from the future would become the
//     account's cursor and nothing after it would ever be read).
// It counts wherever the order was sent from: the venue's list is the
// account's, so a trade the account made outside Sigma's page is on it too.
//
// HOW MUCH: fillDiamonds.ts's rate, on the row's notional, worked out from
// the venue's decimal strings in whole millionths (no float in a figure
// that is kept). Rows keep their fractions; a balance is the floor of their
// sum, as the points engine floors a wallet's meme trades once. So what one
// credit ADDS to a balance is the floor after it less the floor before it,
// and an order filled in pieces earns on the pieces' total. The rate is the
// one in the build that WRITES the row: a row is not re-priced when the rate
// changes, and a fill credited late is priced at the later rate.
//
// WHAT A ROW KEEPS: beside the figures worked out, the venue's own price,
// size, wording and transaction hash, and the venue's WHOLE row as the
// server received it (its fee, whether it took or made, what it paid a
// builder, the liquidation mark, and whatever else the venue sent). Nothing
// that was read to decide is thrown away, so a row can be checked, or a
// later rule applied to it, long after the venue has stopped listing the
// trade.
//
// ONCE: a row is one ACCOUNT'S SIDE of one venue trade, keyed on the
// account, the venue's id of the trade and the venue's time of it (the
// table's unique index), so reading the same fills any number of times
// credits them once.
//   • The account is in the key because the trade id is not a fill's alone:
//     the maker's row and the taker's row of one trade carry the SAME id
//     (read on the test network, 2026-12-07: twelve of twelve trades). Two
//     testers who trade against each other have each made a fill, and each
//     is credited for theirs. (One account is never both: the venue cancels
//     a resting order rather than let an address trade with itself.)
//   • The time is in the key because the venue's trade id is a hash of the
//     two order ids, not a serial number, and the venue itself names a trade
//     by its time, market and id together. Two trades of one account with
//     one id would otherwise be one row for ever, and a unique index can be
//     tightened later but never loosened. (The market is left out on
//     purpose: a market the venue renamed would read as new.)
//
// NO CAP is applied (founder, 2026-12-11: "No cap on perps fills, carry-over
// at mainnet per the December seventh rule").
//
// Pure, with everything that touches a database, the venue or the clock
// handed in (FillLedgerDeps): fillLedger.check.ts runs the whole credit
// against a store in memory. src/lib/perps/fillRewards.ts is the real one.
import { PERPS_FILL_DIAMONDS_PER_USD } from "./fillDiamonds";
import { isPerpCoin, isTraderDirection } from "./fillEvents";

/** One, in the millionths every kept figure is counted in. */
export const MICRO = 1_000_000n;

/** Fills from this instant on are credited: 2026-12-07 00:00 UTC, the day
 *  the founder decided test-network fills earn. */
export const PERPS_FILL_REWARDS_FROM_MS = Date.UTC(2026, 11, 7);

/** How far behind an account's last recorded fill an ordinary run starts
 *  reading the venue again. The venue lists trades oldest first, two
 *  thousand to a page, so reading from the start instant every time would
 *  cost a busy account a page more with every two thousand fills, for ever.
 *  An hour's overlap writes nothing to the database (what is already written
 *  is looked up under the account's lock, a transaction to every thousand
 *  rows, and skipped by its key) and covers a trade the venue's list showed
 *  late. It is not free at the venue: this read weighs 20 there and more
 *  for every twenty rows it returns (the venue's page on its rate limits,
 *  read 2026-12-08), and on every ordinary run that hour's trades come back
 *  again, with every later row the rule left out (the read starts an hour
 *  before the last row WRITTEN). A full run, and a run for an account with
 *  nothing written yet, reads from the start instant instead. */
export const RECHECK_MS = 60 * 60 * 1000;

/** Reads of the venue one run makes when its list goes on past a read. The
 *  venue keeps an account's ten thousand most recent trades, which is one
 *  read, so three reach the list's end with room to spare. */
export const READ_PASSES = 3;

/** Rows written in one transaction. A first credit can carry thousands;
 *  written a thousand at a time, oldest first, a run that is cut short has
 *  kept what it wrote and the next one goes on from there. */
export const WRITE_BATCH = 1_000;

/** How far past now a venue row's time may be (clocks differ a little). */
export const FUTURE_SLACK_MS = 5 * 60 * 1000;

/** The one role a row is written for today. A second (the founder's "pair
 *  creator") waits on who that is. */
export const FILL_REWARD_ROLE = "TRADER";

/** A row of the venue's list of an account's trades, as the venue sends it
 *  (decimal strings). The fields the ledger reads, and the row itself. */
export interface VenueFill {
  coin: string;
  px: string;
  sz: string;
  side: "B" | "A";
  time: number;
  dir: string;
  oid: number;
  tid: number;
  /** The venue's transaction hash of the trade. */
  hash?: string;
  /** Set on a row that is part of a liquidation: whose. */
  liquidation?: { liquidatedUser?: unknown } | null;
  /** The venue's row itself, every field of it, as the server received it:
   *  kept with the row that is written. */
  raw?: unknown;
}

/** What is written for one venue row. */
export interface FillRewardRow {
  /** The venue's ids, as decimal strings (64-bit in the table). `tid` is
   *  the TRADE's id, shared by both of its sides; with the account and the
   *  time it names one side of one trade. */
  tid: string;
  oid: string;
  coin: string;
  side: "buy" | "sell";
  /** The venue's own price, size and wording, as it sent them, and its
   *  transaction hash ("" when the row carried none that reads as one). */
  px: string;
  sz: string;
  dir: string;
  hash: string;
  /** The venue's whole row as JSON text ("{}" when it was not handed in, or
   *  could not be kept as it was). */
  venueRow: string;
  /** Dollars traded, in millionths, rounded down. */
  notionalMicros: bigint;
  /** Diamonds earned, in millionths, rounded down. */
  amountMicros: bigint;
  /** The venue's time of the trade, ms. */
  filledAt: number;
}

/** A plain decimal is at most this long. The venue's are a dozen characters;
 *  the bound only keeps a nonsense row from being worked on at all. */
const DECIMAL_MAX_LENGTH = 40;

/** "43885.0" → 438850 over 10^1. Null for anything that is not a plain
 *  decimal of digits (no sign, no exponent), which is all the venue sends. */
function parseDecimal(s: unknown): { digits: bigint; scale: number } | null {
  if (typeof s !== "string" || s.length > DECIMAL_MAX_LENGTH || !/^\d+(\.\d+)?$/.test(s)) return null;
  const dot = s.indexOf(".");
  if (dot < 0) return { digits: BigInt(s), scale: 0 };
  return { digits: BigInt(s.slice(0, dot) + s.slice(dot + 1)), scale: s.length - dot - 1 };
}

/** price × size in millionths of a dollar, rounded down: exact, from the
 *  venue's own strings. Null when either is not a plain decimal. */
export function notionalMicros(px: string, sz: string): bigint | null {
  const p = parseDecimal(px);
  const z = parseDecimal(sz);
  if (!p || !z) return null;
  return (p.digits * z.digits * MICRO) / 10n ** BigInt(p.scale + z.scale);
}

/** The rate in millionths: fillDiamonds.ts's, which is the meme buy rate. */
const RATE_MICROS = BigInt(Math.round(PERPS_FILL_DIAMONDS_PER_USD * 1_000_000));

/** Diamonds, in millionths, for that many millionths of a dollar. */
export const amountMicrosFor = (notional: bigint): bigint => (notional * RATE_MICROS) / MICRO;

/** Whole diamonds in that many millionths (a balance is never negative). */
export const wholeDiamonds = (micros: bigint): number => Number(micros / MICRO);

/** Millionths as the table's decimal: 107957100n → "107.957100". */
export function microsToDecimal(micros: bigint): string {
  return `${micros / MICRO}.${(micros % MICRO).toString().padStart(6, "0")}`;
}

/** The table's decimal as millionths, rounded down past the sixth place.
 *  Zero for anything that is not a plain decimal. */
export function decimalToMicros(s: string): bigint {
  const d = parseDecimal(s);
  if (!d) return 0n;
  return (d.digits * MICRO) / 10n ** BigInt(d.scale);
}

/** One account's side of one trade, inside that account: the venue's trade
 *  id and its time of the trade (see ONCE above). */
export const fillRowKey = (tid: string, filledAt: number): string => `${tid}@${filledAt}`;

const isSafeId = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

/** What the table's figures hold: under 10^18 dollars (DECIMAL(24, 6)). A
 *  row past it is nonsense, and written it would fail the whole run, every
 *  run. (The amount fits wherever the notional does while the rate is at
 *  most one diamond a dollar.) */
const NOTIONAL_LIMIT_MICROS = 10n ** 24n;
const COIN_MAX_LENGTH = 64;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
/** The longest a venue row is kept as it was. Its rows are a few hundred
 *  characters. */
const VENUE_ROW_MAX_LENGTH = 4_000;

const hashOf = (hash: unknown): string => (typeof hash === "string" && /^0x[0-9a-fA-F]{64}$/.test(hash) ? hash.toLowerCase() : "");

/** How deep a kept row may nest. The venue's rows are flat but for one
 *  small object. */
const VENUE_ROW_MAX_DEPTH = 8;
/** What a JSON column refuses inside a string: the NUL character, and half
 *  of a surrogate pair by itself. */
const UNKEEPABLE = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF]/;

/** Whether a parsed JSON value can go into the table's JSON column as it
 *  is: no string (a key included) with a character the column refuses, and
 *  not nested past any sense. */
function keepable(value: unknown, depth: number): boolean {
  if (typeof value === "string") return !UNKEEPABLE.test(value);
  if (value === null || typeof value !== "object") return true;
  if (depth >= VENUE_ROW_MAX_DEPTH) return false;
  if (Array.isArray(value)) return value.every((v) => keepable(v, depth + 1));
  return Object.entries(value).every(([k, v]) => !UNKEEPABLE.test(k) && keepable(v, depth + 1));
}

/** The venue's row as JSON text the table can hold: an object, of a sane
 *  length and depth, without a character a JSON column refuses. "{}" for
 *  anything else, and when no row was handed in. (A row that is credited
 *  with "{}" although one was handed in is said in the server's log:
 *  judgeFill's caller can see both.) */
function venueRowJson(raw: unknown): string {
  try {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "{}";
    const text = JSON.stringify(raw);
    if (typeof text !== "string" || !text.startsWith("{") || text.length > VENUE_ROW_MAX_LENGTH) return "{}";
    // Judged on what the text says, not on the text: what will be stored is
    // what parsing it gives.
    return keepable(JSON.parse(text), 0) ? text : "{}";
  } catch {
    return "{}";
  }
}

/** What rewardRows needs beside the venue's rows. */
export interface RewardRule {
  /** Rows before this instant are not written. */
  fromMs: number;
  /** The account (address) whose list this is. */
  account: string;
  /** The markets on the venue's own perps board, by the venue's own list. */
  coins: ReadonlySet<string>;
  /** Now: a row dated after it (give or take FUTURE_SLACK_MS) is not written. */
  nowMs: number;
}

/** Why a venue row is not written. */
export type LeftOut =
  /** Not a perps market by its name (spot, somebody else's board), or not a row at all. */
  | "not-perps"
  /** A perps-shaped market that is not on the venue's own list of its board. */
  | "market-not-listed"
  /** Before the start instant or the account's listing. */
  | "before-start"
  /** Dated after now. */
  | "future"
  /** Worded as something other than a trade the trader made. */
  | "wording"
  /** The venue marks it as this account being liquidated. */
  | "own-liquidation"
  /** It carries a liquidation mark that names no address. */
  | "liquidation-unnamed"
  /** A side, an id or a time that does not read as one. */
  | "unreadable"
  /** A price or size that is not a plain decimal, or a figure the table cannot hold. */
  | "figures";

/** One venue row, judged: the row to write, or why it is left out. The rule
 *  itself; rewardRows and the server's log both go through it, so what is
 *  said to have been left out is what was. */
export function judgeFill(f: VenueFill, rule: RewardRule): FillRewardRow | LeftOut {
  if (!f || typeof f !== "object") return "not-perps";
  if (typeof f.coin !== "string" || f.coin.length > COIN_MAX_LENGTH || !isPerpCoin(f.coin)) return "not-perps";
  if (!rule.coins.has(f.coin)) return "market-not-listed";
  if (f.side !== "B" && f.side !== "A") return "unreadable";
  if (!isSafeId(f.tid) || !isSafeId(f.oid) || !isSafeId(f.time)) return "unreadable";
  if (f.time < rule.fromMs) return "before-start";
  if (f.time > rule.nowMs + FUTURE_SLACK_MS) return "future";
  if (!isTraderDirection(f.dir)) return "wording";
  if (f.liquidation != null) {
    // Part of a liquidation. This account's own is not a trade it made; a
    // mark that does not name an address is not taken on trust either way.
    const who = typeof f.liquidation === "object" ? f.liquidation.liquidatedUser : null;
    if (typeof who !== "string" || !ADDRESS.test(who)) return "liquidation-unnamed";
    if (who.toLowerCase() === rule.account.toLowerCase()) return "own-liquidation";
  }
  const notional = notionalMicros(f.px, f.sz);
  if (notional === null || notional <= 0n || notional >= NOTIONAL_LIMIT_MICROS) return "figures";
  return {
    tid: String(f.tid),
    oid: String(f.oid),
    coin: f.coin,
    side: f.side === "B" ? "buy" : "sell",
    px: f.px,
    sz: f.sz,
    dir: f.dir,
    hash: hashOf(f.hash),
    venueRow: venueRowJson(f.raw),
    notionalMicros: notional,
    amountMicros: amountMicrosFor(notional),
    filledAt: f.time,
  };
}

/** The rows to write for a read of the venue's fills of an account: a perps
 *  trade the trader made, at or after `fromMs` and not in the future, with
 *  figures that can be read, each venue trade once. Oldest first. A row that
 *  earns less than a millionth of a diamond is still a row: it is the record
 *  that the trade was counted. */
export function rewardRows(fills: readonly VenueFill[], rule: RewardRule): FillRewardRow[] {
  const seen = new Set<string>();
  const out: FillRewardRow[] = [];
  for (const f of fills) {
    const row = judgeFill(f, rule);
    if (typeof row === "string") continue;
    const key = fillRowKey(row.tid, row.filledAt);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out.sort((a, b) => a.filledAt - b.filledAt || (BigInt(a.tid) < BigInt(b.tid) ? -1 : 1));
}

/** A venue row as the table's JSON column takes it: an object of JSON
 *  values (what parsing FillRewardRow.venueRow gives). */
export type FillRewardKept = { [key: string]: FillRewardKeptValue };
type FillRewardKeptValue = string | number | boolean | null | FillRewardKeptValue[] | { [key: string]: FillRewardKeptValue };

/** One read of the venue's list. */
export interface VenueRead {
  fills: VenueFill[];
  /** The list went on past what one read takes: there is more to read from
   *  where these rows end. */
  more: boolean;
}

/** What a credit run needs from outside. */
export interface FillLedgerDeps {
  /** When the account was put on the tester list (ms), if it is on it now.
   *  Null for an account whose fills are not credited. Throws when the list
   *  cannot be read: a failed read must never look like "not a tester". */
  testerSince(userId: string): Promise<number | null>;
  /** The account's own perps address, from the server's own record of its
   *  wallets, lowercase. Null while it has none. */
  addressOf(userId: string): Promise<string | null>;
  /** The venue's time (ms) of the latest fill already written for this
   *  account, or null with none written. */
  creditedThrough(userId: string, address: string): Promise<number | null>;
  /** The markets on the venue's own perps board. `refresh` asks the venue
   *  again instead of answering from memory. Throws when it cannot be read. */
  perpsCoins(refresh: boolean): Promise<ReadonlySet<string>>;
  /** The venue's fills of that address from `fromMs` on, oldest first.
   *  Throws when the venue cannot be read: a failed read must never look
   *  like "no fills". */
  readFills(address: string, fromMs: number): Promise<VenueRead>;
  /** Told of each read's rows and the rule they were judged by, so that
   *  what was left out (judgeFill says why) can be said in a log. Decides
   *  nothing. */
  judged?(fills: readonly VenueFill[], rule: RewardRule): void;
  /** Everything this account has been credited, in millionths. */
  total(userId: string): Promise<bigint>;
  /** Runs `fn` alone for this account: a second credit for the same account
   *  waits, and reads what the first one wrote. */
  locked<T>(userId: string, fn: (tx: FillLedgerTx) => Promise<T>): Promise<T>;
  /** Now, ms. */
  now(): number;
}

/** The ledger, inside one account's lock. */
export interface FillLedgerTx {
  /** Of these rows, the keys (fillRowKey) of the ones already written FOR
   *  THIS ACCOUNT (the perps address): the other side of the same trade is
   *  another account's row and is not this one's. */
  recorded(address: string, rows: readonly FillRewardRow[]): Promise<Set<string>>;
  /** Everything this account has been credited, in millionths. */
  total(userId: string): Promise<bigint>;
  /** Writes the rows for this account and says how many were written. A row
   *  this account already has for the trade is left as it is. */
  insert(userId: string, address: string, rows: readonly FillRewardRow[]): Promise<number>;
}

export type CreditOutcome =
  /** Nothing was read and nothing written. */
  | { eligible: false; reason: "not-a-tester" | "no-wallet" }
  | {
      eligible: true;
      /** The perps account (address) the run read and wrote for. */
      account: string;
      /** Venue rows written by this run. */
      fills: number;
      /** Whole diamonds this run added to the account's balance. */
      added: number;
      /** The account's balance now, in whole diamonds: the floor of every
       *  row's sum, whoever wrote them. */
      balance: number;
      /** The venue listed more than this run read: run again. */
      more: boolean;
    };

/** The latest venue time among rows that carry a usable one. */
function latestTime(fills: readonly VenueFill[]): number {
  let latest = Number.NEGATIVE_INFINITY;
  for (const f of fills) if (f && isSafeId(f.time) && f.time > latest) latest = f.time;
  return latest;
}

/** One credit run for an account: read the venue, write what is new, say
 *  what it added. Safe to run any number of times and at the same time.
 *
 *  `full` reads from the start again instead of from where the account's
 *  rows end: the run to make for every listed account after the rule is
 *  widened and before the ledger is read as final (see the header). No
 *  request can ask for it. */
export async function creditFills(
  deps: FillLedgerDeps,
  userId: string,
  fromMs: number,
  opts: { full?: boolean } = {}
): Promise<CreditOutcome> {
  const since = await deps.testerSince(userId);
  if (since == null) return { eligible: false, reason: "not-a-tester" };
  const address = await deps.addressOf(userId);
  if (!address) return { eligible: false, reason: "no-wallet" };
  // A tester's fills: none from before the account was on the list.
  const from = Math.max(fromMs, since);
  // The run's first read of the ledger (a table that is not there is found
  // here, before the venue is asked anything).
  const through = await deps.creditedThrough(userId, address);
  let coins = await deps.perpsCoins(false);
  let askedAgain = false;
  const nowMs = deps.now();

  const rowsOf = async (fills: readonly VenueFill[]) => {
    // A market the remembered list does not have may have been listed since:
    // ask the venue once more before leaving its trades out.
    const unknown = fills.some((f) => f && typeof f.coin === "string" && isPerpCoin(f.coin) && !coins.has(f.coin));
    if (unknown && !askedAgain) {
      askedAgain = true;
      coins = await deps.perpsCoins(true);
    }
    const rule: RewardRule = { fromMs: from, account: address, coins, nowMs };
    deps.judged?.(fills, rule);
    return rewardRows(fills, rule);
  };

  const write = async (fills: readonly VenueFill[]) => {
    const rows = await rowsOf(fills);
    let written = 0;
    let added = 0;
    for (let i = 0; i < rows.length; i += WRITE_BATCH) {
      const batch = rows.slice(i, i + WRITE_BATCH);
      const done = await deps.locked(userId, async (tx) => {
        const known = await tx.recorded(address, batch);
        const fresh = batch.filter((r) => !known.has(fillRowKey(r.tid, r.filledAt)));
        if (fresh.length === 0) return { fills: 0, added: 0 };
        const before = await tx.total(userId);
        const count = await tx.insert(userId, address, fresh);
        // Read back, not added up: what the balance IS after the write,
        // whatever was written.
        const after = await tx.total(userId);
        return { fills: count, added: wholeDiamonds(after) - wholeDiamonds(before) };
      });
      written += done.fills;
      added += done.added;
    }
    return { fills: written, added };
  };

  // Read from where this account's rows end (less the overlap), never from
  // before `from`; with nothing written yet, and on a full run, from `from`.
  let cursor = opts.full || through == null ? from : Math.max(from, through - RECHECK_MS);
  let fills = 0;
  let added = 0;
  let more = false;
  // The venue is read before any lock is taken: a slow venue must not hold
  // the account's other credit waiting on a transaction.
  for (let pass = 0; pass < READ_PASSES; pass++) {
    const read = await deps.readFills(address, cursor);
    const wrote = await write(read.fills);
    fills += wrote.fills;
    added += wrote.added;
    more = read.more;
    if (!read.more) break;
    // The list goes on past this read: go on from the latest time it
    // reached, whether or not its rows earned anything.
    let next = latestTime(read.fills);
    // An overlap that filled the read and brought nothing new has not even
    // reached the last recorded trade: everything up to that trade is
    // written, so go on from the trade itself.
    if (wrote.fills === 0 && !opts.full && through != null && through > next) next = through;
    // A read that cannot be stepped past is not asked for again here.
    if (!(next > cursor)) break;
    cursor = next;
  }
  return { eligible: true, account: address, fills, added, balance: wholeDiamonds(await deps.total(userId)), more };
}
