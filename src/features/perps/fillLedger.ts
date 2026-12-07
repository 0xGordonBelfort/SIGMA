// THE LEDGER'S RULE FOR A PERPS FILL: which of the venue's trade rows are
// credited as diamonds, with how much, to whom, and exactly once.
//
// THE FOUNDER'S DECISION (2026-12-07, on what a fill earns while perps run on
// the test network): "Internal testers keep every diamond they earned on
// testnet. Balances carry over to mainnet at migration — no reset for the
// team helping build this." So a tester's test-network fills earn real, kept
// diamonds. A row is written once and is never changed, discounted or
// removed; it records the network it was earned on, and a later move to
// mainnet reads the same rows.
//
// WHO: the accounts on the Beta Whitelist, the one list of perps testers the
// code has (src/lib/perps/builderWhitelist.ts; an admin adds an account by
// its Sigma handle). NOT whoever can trade: from an unfenced region any
// signed-in account may trade on the test network (eligibility.ts), listed
// or not, and whether such an account earns is the founder's to say. Until
// then it is told it is not eligible and nothing is written for it.
//
// WHAT COUNTS: the venue's own rows for the account, read BY THE SERVER for
// the account's own address. The browser is never asked what filled: it
// signs the orders itself, so its word would mint whatever it liked. A
// liquidation, an auto-deleverage, a settlement and the account's spot
// trades earn nothing (fillEvents.ts isForcedFill).
//
// HOW MUCH: fillDiamonds.ts's rate, on the row's notional, worked out from
// the venue's decimal strings in whole millionths (no float in a figure
// that is kept). Rows keep their fractions; a balance is the floor of their
// sum, as the points engine floors a wallet's meme trades once. So what one
// credit ADDS to a balance is the floor after it less the floor before it,
// and an order filled in pieces earns on the pieces' total.
//
// ONCE: a row is one ACCOUNT'S SIDE of one venue trade, keyed on the account
// and the venue's id of the trade (the table's unique index), so reading the
// same fills any number of times credits them once. The account is part of
// the key because the venue's trade id is not a fill's alone: the maker's
// row and the taker's row of one trade carry the SAME id (read on the test
// network, 2026-12-07: twelve of twelve trades). Two testers who trade
// against each other have each made a fill, and each is credited for theirs.
//
// FROM WHEN: PERPS_FILL_REWARDS_FROM_MS, the day of the decision. Whether a
// tester's earlier test fills count too is not said; this errs on the side
// that can still be made up later.
//
// NO CAP is applied: none was asked for.
//
// Pure, with everything that touches a database or the venue handed in
// (FillLedgerDeps): fillLedger.check.ts runs the whole credit against a
// store in memory. src/lib/perps/fillRewards.ts is the real one.
import { PERPS_FILL_DIAMONDS_PER_USD } from "./fillDiamonds";
import { isForcedFill } from "./fillEvents";

/** One, in the millionths every kept figure is counted in. */
export const MICRO = 1_000_000n;

/** Fills from this instant on are credited: 2026-12-07 00:00 UTC, the day
 *  the founder decided test-network fills earn. */
export const PERPS_FILL_REWARDS_FROM_MS = Date.UTC(2026, 11, 7);

/** How far behind an account's last recorded fill a run starts reading the
 *  venue again. The venue lists trades oldest first, two thousand to a page,
 *  so reading from the start instant every time would cost a busy account a
 *  page more with every two thousand fills, for ever. An hour's overlap
 *  costs nothing (what is already written is skipped by its key) and covers
 *  a trade the venue's list showed late. */
export const RECHECK_MS = 60 * 60 * 1000;

/** The one role a row is written for today. A second (the founder's "pair
 *  creator") waits on who that is. */
export const FILL_REWARD_ROLE = "TRADER";

/** A row of the venue's list of an account's trades, as the venue sends it
 *  (decimal strings). Only what the ledger reads. */
export interface VenueFill {
  coin: string;
  px: string;
  sz: string;
  side: "B" | "A";
  time: number;
  dir: string;
  oid: number;
  tid: number;
}

/** What is written for one venue row. */
export interface FillRewardRow {
  /** The venue's ids, as decimal strings (64-bit in the table). `tid` is
   *  the TRADE's id, shared by both of its sides; with the account it names
   *  one side. */
  tid: string;
  oid: string;
  coin: string;
  side: "buy" | "sell";
  /** Dollars traded, in millionths, rounded down. */
  notionalMicros: bigint;
  /** Diamonds earned, in millionths, rounded down. */
  amountMicros: bigint;
  /** The venue's time of the trade, ms. */
  filledAt: number;
}

/** "43885.0" → 438850 over 10^1. Null for anything that is not a plain
 *  decimal of digits (no sign, no exponent), which is all the venue sends. */
function parseDecimal(s: unknown): { digits: bigint; scale: number } | null {
  if (typeof s !== "string" || !/^\d+(\.\d+)?$/.test(s)) return null;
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

/** What a credit of `added` millionths adds to a balance of `before`
 *  millionths, in whole diamonds: the floor after less the floor before. */
export const diamondsAdded = (before: bigint, added: bigint): number =>
  wholeDiamonds(before + added) - wholeDiamonds(before);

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

const isSafeId = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

/** The rows to write for a read of the venue's fills: a perps trade the
 *  trader made, at or after `fromMs`, with figures that can be read, each
 *  venue trade once. Oldest first. A row that earns less than a millionth of
 *  a diamond is still a row: it is the record that the trade was counted. */
export function rewardRows(fills: readonly VenueFill[], fromMs: number): FillRewardRow[] {
  const seen = new Set<string>();
  const out: FillRewardRow[] = [];
  for (const f of fills) {
    if (!f || typeof f !== "object") continue;
    if (typeof f.coin !== "string" || f.coin === "" || f.coin.includes("/") || f.coin.startsWith("@")) continue;
    if (f.side !== "B" && f.side !== "A") continue;
    if (!isSafeId(f.tid) || !isSafeId(f.oid)) continue;
    if (typeof f.time !== "number" || !Number.isFinite(f.time) || f.time < fromMs) continue;
    if (isForcedFill({ dir: typeof f.dir === "string" ? f.dir : "" })) continue;
    const notional = notionalMicros(f.px, f.sz);
    if (notional === null || notional <= 0n) continue;
    const tid = String(f.tid);
    if (seen.has(tid)) continue;
    seen.add(tid);
    out.push({
      tid,
      oid: String(f.oid),
      coin: f.coin,
      side: f.side === "B" ? "buy" : "sell",
      notionalMicros: notional,
      amountMicros: amountMicrosFor(notional),
      filledAt: f.time,
    });
  }
  return out.sort((a, b) => a.filledAt - b.filledAt || (BigInt(a.tid) < BigInt(b.tid) ? -1 : 1));
}

/** What a credit run needs from outside. */
export interface FillLedgerDeps {
  /** Is this account one whose fills are credited (on the tester list)? */
  isTester(userId: string): Promise<boolean>;
  /** The account's own perps address, from the server's own record of its
   *  wallets, lowercase. Null while it has none. */
  addressOf(userId: string): Promise<string | null>;
  /** The venue's time (ms) of the latest fill already written for this
   *  account, or null with none written. */
  creditedThrough(userId: string, address: string): Promise<number | null>;
  /** The venue's fills of that address from `fromMs` on. Throws when the
   *  venue cannot be read: a failed read must never look like "no fills". */
  readFills(address: string, fromMs: number): Promise<VenueFill[]>;
  /** Runs `fn` alone for this account: a second credit for the same account
   *  waits, and reads what the first one wrote. */
  locked<T>(userId: string, fn: (tx: FillLedgerTx) => Promise<T>): Promise<T>;
}

/** The ledger, inside one account's lock. */
export interface FillLedgerTx {
  /** Of these venue trade ids, the ones already written FOR THIS ACCOUNT
   *  (the perps address): the other side of the same trade is another
   *  account's row and is not this one's. */
  recorded(address: string, tids: readonly string[]): Promise<Set<string>>;
  /** Everything this account has been credited, in millionths. */
  total(userId: string): Promise<bigint>;
  /** Writes the rows for this account. A row this account already has for
   *  the trade is left as it is. */
  insert(userId: string, address: string, rows: readonly FillRewardRow[]): Promise<void>;
}

export type CreditOutcome =
  /** Nothing was read and nothing written. */
  | { eligible: false; reason: "not-a-tester" | "no-wallet" }
  | {
      eligible: true;
      /** Venue rows written by this run. */
      fills: number;
      /** Whole diamonds this run added to the account's balance. */
      added: number;
    };

/** One credit run for an account: read the venue, write what is new, say
 *  what it added. Safe to run any number of times and at the same time. */
export async function creditFills(deps: FillLedgerDeps, userId: string, fromMs: number): Promise<CreditOutcome> {
  if (!(await deps.isTester(userId))) return { eligible: false, reason: "not-a-tester" };
  const address = await deps.addressOf(userId);
  if (!address) return { eligible: false, reason: "no-wallet" };
  // Read from where this account's rows end (less the overlap), never from
  // before the start instant. With nothing written yet: from the start.
  const through = await deps.creditedThrough(userId, address);
  const readFrom = through == null ? fromMs : Math.max(fromMs, through - RECHECK_MS);
  // The venue is read before the lock is taken: a slow venue must not hold
  // the account's other credit waiting on a transaction.
  const rows = rewardRows(await deps.readFills(address, readFrom), fromMs);
  if (rows.length === 0) return { eligible: true, fills: 0, added: 0 };
  return deps.locked(userId, async (tx) => {
    const known = await tx.recorded(address, rows.map((r) => r.tid));
    const fresh = rows.filter((r) => !known.has(r.tid));
    if (fresh.length === 0) return { eligible: true, fills: 0, added: 0 };
    const before = await tx.total(userId);
    await tx.insert(userId, address, fresh);
    // Read back, not added up: what the balance IS after the write, whatever
    // was written.
    const after = await tx.total(userId);
    return { eligible: true, fills: fresh.length, added: wholeDiamonds(after) - wholeDiamonds(before) };
  });
}
