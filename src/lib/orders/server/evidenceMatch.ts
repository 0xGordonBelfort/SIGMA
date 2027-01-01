// Spot orders: is this trade this order's fill? The judges. Pure: nothing in
// this file fetches, reads a setting or a clock, or touches a database, so the
// code the server runs is the code evidenceMatch.check.ts runs against
// transactions built by hand. The reading is in evidenceSolana.ts,
// evidenceEvm.ts and evidenceStock.ts: each fetches, hands what it read to
// one judge here, and returns the judge's answer with nothing added to it but
// a launch trade's dollars.
//
// ── WHAT IS BEING PROVED ──
// An order's level was reached, its owner slid, and the browser made a market
// trade and REPORTED a transaction id. That report is a claim by a browser,
// which can be wrong and can lie. An order is filled only when the server has
// read, for itself: a trade that SUCCEEDED, by one of the OWNER's wallets, of
// THIS asset, on THIS side, made AFTER the slide was accepted.
//
// ── THE FOUR ANSWERS (ports.ts), AND WHAT THE SERVICE DOES WITH EACH ──
//   confirmed    all of that was read. The order fills.
//   rejected     the trade exists and is known NOT to be this order's fill.
//                The order is let go AT ONCE and is ready for another slide,
//                so this is said only from what was read, never from what
//                could not be.
//   not-found    the source answered and has no such trade (yet). The order
//                waits a window, then is let go.
//   unavailable  nothing may be concluded: the source was not read, or what
//                it returned cannot be judged either way. The order waits
//                longer and is never offered for a second slide off it.
// Every doubt goes to "not proved". A doubt about whether a trade HAPPENED
// goes to "unavailable" and not to "rejected": calling a real fill "not a
// fill" puts a ready order back in front of an owner who has already traded.
//
// ── WHO THE TRADER IS, ON EVERY VENUE ──
// The venue's OWN record of who traded: the launchpad's and the pool
// program's trade event on Solana, the curve's Trade and the pool's Swap on
// Robinhood, the rail's own row for a stock. Never "who sent the
// transaction": a sponsored send is carried by someone else's account, and a
// transaction can carry another party's trade beside its sender's own.
//
// ── HOW MUCH WAS TRADED, AND WHEN ──
// Every "confirmed" also says how much changed hands (types.ts `TradeSize`),
// as far as its source can say. A trade the browser NAMED needs no such
// figure: it was named. A trade the server FOUND BY ITSELF is this slide's
// only if it fits the order's size and was made while the slide can have been
// going on; without that, a tenth of a position the owner sold by hand while a
// slide was in flight filled a take profit on all of it and cancelled its
// stop. A figure that cannot be told is null, never a guess, and a trade whose
// size nobody could read is never called "no such trade". The dollars of a
// launch trade are the one figure that is not in the transaction (they need
// the coin's rate), so the reader adds them after the judge has answered.

import bs58 from "bs58";
import { FILL_DISCOVER_SKEW_MS, FILL_EVIDENCE_SKEW_MS, FILL_SHOWN_WITHIN_MS } from "../constants";
import { intentFillRef, makeFillRef, metOf } from "../fill";
import type { EvidenceOrder, EvidenceResult, MetTrade, TradeVerdict } from "../ports";
import { ratioToNumber } from "../spot";

const NOT_FOUND: EvidenceResult = { state: "not-found" };
const rejected = (why: string): EvidenceResult => ({ state: "rejected", why });
/**
 * Not this order's fill, and yet a trade of this asset on this side DID go
 * through after the slide (or may have: the record that would say is missing).
 * Most often that is the owner's own trade from a wallet that is not linked
 * yet, so the service puts a mark on the order, and looks once more before a
 * second slide (ports.ts `traded`).
 *
 * Said only off the venue's own record of such a trade. A transaction that is
 * no trade at all, a trade of another token, and a trade the other way are
 * plain "rejected": nothing this slide asked for has happened in them.
 */
const rejectedButTraded = (why: string): EvidenceResult => ({ state: "rejected", why, traded: true });
const unavailable = (why: string): EvidenceResult => ({ state: "unavailable", why });

/** The earliest moment a trade may carry and still be this slide's. The slide
 *  is stamped by the app's clock and a trade by its chain's (or the
 *  database's), so the two are allowed to disagree by the skew. Null when the
 *  slide has no time: with none to compare against, every old trade would
 *  pass, so nothing is judged at all. */
function earliestFor(order: EvidenceOrder): number | null {
  return Number.isFinite(order.fillStartedAt) ? order.fillStartedAt - FILL_EVIDENCE_SKEW_MS : null;
}

/** The last moment a trade may carry and still be this slide's. None for a
 *  trade the browser named; a search is always handed one (ports.ts). */
const latestFor = (order: EvidenceOrder): number => order.notAfter ?? Number.POSITIVE_INFINITY;

const NO_SLIDE_TIME = "the slide's own time is not known";
const OLDER_THAN_THE_SLIDE = "the trade is older than the slide";
const LATER_THAN_THE_SLIDE = "the trade is later than the slide";

/**
 * The order as a SEARCH is handed it. A trade nobody named must be close to
 * the slide or after it (FILL_DISCOVER_SKEW_MS): a trade the owner made by
 * hand a minute before sliding is not the slide's. The readers and the judges
 * bound a trade by the slide's time less the allowance a REPORTED trade gets,
 * so a search is given a slide time moved forward by the difference between
 * the two, and every bound downstream comes out as the tight one. (A search
 * for a trade that WAS named keeps the allowance of one.)
 */
export function forSearch(order: EvidenceOrder): EvidenceOrder {
  if (order.named !== undefined) return order;
  return { ...order, fillStartedAt: order.fillStartedAt + (FILL_EVIDENCE_SKEW_MS - FILL_DISCOVER_SKEW_MS) };
}

/** Is a trade that goes by these names one that this search is for? Where the
 *  slide's browser has named its trade, no other is even looked at: one that
 *  nobody can read would leave open whether the named one is there. */
export const isSought = (order: EvidenceOrder, names: readonly string[]): boolean => order.named === undefined || names.includes(order.named);

// ─────────────────────────── a search's one walk ───────────────────────────

/** The service's own word on whose a found trade is (ports.ts `discover`). */
export type AcceptTrade = (met: MetTrade) => Promise<TradeVerdict>;

/**
 * Is a node too far behind to say that a trade is NOT there? One address is
 * many nodes, and one that is stuck goes on answering, as of its own newest
 * block. What it lists is there. That it lists nothing is no answer about a
 * trade made since, and taken for one it puts an order up for a second trade.
 *
 * A slide is let go over "nothing there" this long after the last moment at
 * which its trade can have landed (service.ts `settle`). A node further behind
 * than that had not got to that moment yet. (Where its browser says that nothing
 * was sent, one look that agrees is enough: it bears out what is known.)
 * `chainSeconds`: its chain's own time as it answered; one that gave none
 * cannot say either.
 */
export function isBehind(askedAtMs: number, chainSeconds: number | null): boolean {
  return chainSeconds === null || !(askedAtMs - chainSeconds * 1000 <= FILL_SHOWN_WITHIN_MS);
}

/** The answer of a reader whose source did not answer at all, or is too far
 *  behind to (`isBehind`): nothing has been learned (ports.ts). */
export const SOURCE_UNREAD = { state: "unavailable", why: "the proof's source could not be read", unread: true } as const;
/** ... or of one that answers, and has not got to where its search has to. */
const SOURCE_NOT_THERE = { ...SOURCE_UNREAD, notReached: true } as const;
/** What a search answers when something since the slide was left unread, or
 *  was listed and could not be shown. */
export const NOT_RULED_OUT: EvidenceResult = unavailable("a trade since the slide could not be ruled out");
/** ... when a trade that proves may be this order's, and that cannot be told:
 *  nobody could read how much it was, or another slide may be about to name
 *  it. */
const UNCLEAR: EvidenceResult = { state: "unavailable", why: "a trade since the slide may be this order's", maybe: true };
/** ... and when one was passed over that could be the slide's all the same. */
const UNLIKELY = rejectedButTraded("a trade since the slide is another size, or fits another order better");

/**
 * Go through what a search listed, OLDEST FIRST (the trade nearest the slide
 * is the likeliest to be its own), and answer with the first one that proves
 * AND that `accept` takes. One that proves and is not taken is passed over,
 * never answered with: a twenty-dollar buy made by hand seconds before the
 * slide would otherwise stand in front of the slide's own five hundred, and
 * the order be offered for a second five hundred.
 *
 * One thing stands in front of a trade that is taken: an OLDER one that is
 * still settling and may be this order's. It is the likelier of the two, and
 * is waited for. (Two equal buys of one stock slid seconds apart, the second
 * settled first: taking it for the first order left that order's own buy
 * nobody's, and the second order was bought again.) Any other older one that
 * could not be read or judged is passed, and the answer says so (`pastDoubt`):
 * the service knows whether the one that was taken can be anybody else's.
 *
 * With nothing taken, the answers rank by what each lets the service do:
 *   1. a trade is there and could not be judged: nothing is concluded, and
 *      nobody slides on top of it (`maybe`, ports.ts);
 *   2. something was not read: nothing is concluded. A search that stopped at
 *      its limit is this, and one of a node that is behind; "no such trade"
 *      would let the order go on a list nobody finished reading. It is not
 *      `maybe`: a wallet with a long list would never slide again;
 *   3. a trade went through that is not provably the owner's, or is not
 *      likely this order's: the order is let go with a warning, so this must
 *      not be lost under "not found";
 *   4. everything was read and nothing is this slide's.
 */
export async function firstTaken<T>(walk: {
  /** Oldest first. */
  candidates: readonly T[];
  /** `not-found` from here is a candidate with nothing to prove yet, and is
   *  passed over. A reader that was LISTED a trade the chain then cannot show
   *  answers NOT_RULED_OUT for it instead. */
  judge: (candidate: T) => EvidenceResult | Promise<EvidenceResult>;
  /** Left out: the first that proves is taken. */
  accept?: AcceptTrade;
  /** The most that may be read. */
  limit: number;
  /** How many are read at the same time; one, left out. They are gone through
   *  in their order all the same. */
  atOnce?: number;
  /** True once there is no time to begin another read. */
  outOfTime?: () => boolean;
  /** What was listed may not be all there is. */
  partial?: boolean;
  /** ... because its source did not answer for the rest. That is a source that
   *  is down, and is said as one: it has the answer when it is back. */
  failed?: boolean;
  /** Its source is too far behind to say that nothing is there (`isBehind`):
   *  as good as down, unless a trade is taken. Then there is no doubt of that
   *  one. What a node that is behind leaves out is newer, and never older. */
  behind?: boolean;
  /** ... or up to date by its own clock, and short of the block that this search
   *  has to reach (ports.ts `reaches`). The same, and it says so. */
  notReached?: boolean;
}): Promise<EvidenceResult> {
  let settling: EvidenceResult | null = null;
  let doubt: EvidenceResult | null = null;
  let unread: EvidenceResult | null = walk.failed || walk.behind ? SOURCE_UNREAD : walk.notReached ? SOURCE_NOT_THERE : walk.partial ? NOT_RULED_OUT : null;
  let traded: EvidenceResult | null = null;
  let read = 0;
  while (read < walk.candidates.length) {
    if (read >= walk.limit || walk.outOfTime?.()) {
      unread ??= NOT_RULED_OUT;
      break;
    }
    const some = walk.candidates.slice(read, Math.min(read + Math.max(1, walk.atOnce ?? 1), walk.limit));
    read += some.length;
    for (const r of await Promise.all(some.map(async (candidate) => walk.judge(candidate)))) {
      if (r.state === "rejected") {
        if (r.traded) traded ??= r;
        continue;
      }
      if (r.state === "not-found") continue;
      // It proves, or it is there and cannot be judged yet. Whose it is, is
      // the service's to say wherever its record tells enough to ask.
      const met = r.state === "confirmed" ? metOf(r) : r.met && { ...r.met, ...(r.settling ? { settling: r.settling } : {}) };
      const whose = met && walk.accept ? await walk.accept(met) : "take";
      if (whose === "theirs") continue;
      if (whose === "unlikely") {
        traded ??= UNLIKELY;
        continue;
      }
      if (r.state === "confirmed") {
        if (whose === "take") return settling ?? (doubt || walk.partial || walk.failed ? { ...r, pastDoubt: true } : r);
        doubt ??= UNCLEAR;
        continue;
      }
      const unsure: EvidenceResult = { ...r, maybe: true };
      doubt ??= unsure;
      if (r.settling) settling ??= unsure;
    }
  }
  return doubt ?? unread ?? traded ?? NOT_FOUND;
}

// ─────────────────────────── the figures of a size ───────────────────────────

/** An amount in its smallest unit, in whole ones. Null where the amount or
 *  its decimals are not known. Divided on the whole numbers and rounded once
 *  (spot.ts): an amount on Robinhood runs to twenty-seven digits, more than a
 *  JS number keeps. */
function inWhole(raw: bigint | null, decimals: number | null): number | null {
  // Decimals are one byte on every chain here.
  if (raw === null || decimals === null || !Number.isInteger(decimals) || decimals < 0 || decimals > 255) return null;
  return ratioToNumber(raw, 10n ** BigInt(decimals));
}

/**
 * What share, 0 to 1, of a holding was sold. Null when the holding is not
 * known, and when more was sold than it: then it is not what the owner held
 * just before the sale, and a share of it would say nothing.
 *
 * `sold` is the venue's own figure. Some launch tokens keep a cut of every
 * transfer, and of those a venue may write what REACHED it, a little less than
 * the owner sent: a sale of everything then comes out just under 1. The
 * contracts cap that cut well inside what the service lets a share differ by,
 * and evidenceMatch.check.ts holds the two against each other. So this says
 * which order a sale fits, and never whether it was a sale of everything: that
 * is what was LEFT (`leftOf`), which no cut and no tax changes.
 */
function shareOf(sold: bigint, held: bigint | null): number | null {
  return held === null || held <= 0n || sold > held ? null : ratioToNumber(sold, held);
}

/** What share of a holding is still there after the sale, by the owner's own
 *  balance: 0 when nothing is. Null when it is not known, or when the figures
 *  are not of one holding. */
function leftOf(left: bigint | null, held: bigint | null): number | null {
  if (left === null || held === null || held <= 0n || left < 0n || left > held) return null;
  return left === 0n ? 0 : ratioToNumber(left, held);
}

/**
 * What a launch trade came to in dollars: its quote amount (lamports, wei) at
 * what the coin is worth now. Null where either is missing.
 *
 * This is what a dollar-sized order is compared with, and not the tokens at
 * their price: a large buy on a small curve moves the price itself, so its
 * tokens at the price AFTER it are worth far more than was spent, and a real
 * fill would look several times its own order. The quote is what the order
 * asked to spend or to raise, near enough: the venue's fee and what the coin's
 * rate has moved since sit well inside what the service lets a buy be off by,
 * and it leaves a sale far more, for the price slipping under it.
 */
export function quoteInUsd(quoteRaw: bigint | null, coinDecimals: number, coinUsd: number | null): number | null {
  const coins = inWhole(quoteRaw, coinDecimals);
  if (coins === null || coinUsd === null || !Number.isFinite(coinUsd) || coinUsd <= 0) return null;
  return coins * coinUsd;
}

/** The one these all are, or null: a trade is put down to a wallet only where
 *  no other wallet of the owner's traded beside it. */
function theOne(wallets: Iterable<string>): string | null {
  const all = new Set(wallets);
  return all.size === 1 ? [...all][0] : null;
}

// ─────────────────────────── a Sigma launch on Solana ───────────────────────────

/** A public key as the chain library hands it, or as plain text. */
type Key = string | { toBase58(): string };
const keyText = (k: Key): string => (typeof k === "string" ? k : k.toBase58());

export interface SolanaInstructionLike {
  programId: Key;
}

export interface SolanaTokenBalanceLike {
  mint: string;
  /** The wallet the token account belongs to. Old nodes left it out. */
  owner?: string;
  /** The amount in the smallest unit, and the token's own decimals. */
  uiTokenAmount: { amount: string; decimals?: number };
}

/**
 * What `getParsedTransaction` returns, as far as a judge reads it. Written
 * out here instead of imported so that a check can build one by hand; the
 * chain library's own `ParsedTransactionWithMeta` fits it as it is.
 */
export interface SolanaTransactionLike {
  /** Seconds. Missing until the block's time is known. */
  blockTime?: number | null;
  transaction: {
    message: {
      /** In the order the balances below are listed in. The first one paid
       *  the network fee. */
      accountKeys: readonly { pubkey: Key; signer: boolean }[];
      instructions: readonly SolanaInstructionLike[];
    };
  };
  meta: {
    err: unknown;
    fee: number;
    preBalances: readonly number[];
    postBalances: readonly number[];
    preTokenBalances?: readonly SolanaTokenBalanceLike[] | null;
    postTokenBalances?: readonly SolanaTokenBalanceLike[] | null;
    innerInstructions?: readonly { instructions: readonly SolanaInstructionLike[] }[] | null;
    logMessages?: readonly string[] | null;
  } | null;
}

export interface SolanaLaunchJudgeArgs {
  /** The transaction as the chain returned it, or null when it has none. */
  tx: SolanaTransactionLike | null;
  order: EvidenceOrder;
  /** Every Solana address on the owner's account. */
  owners: readonly string[];
  /** The launchpad program and the pool program this deployment trades on.
   *  One that is not set here is passed as "". */
  launchpadProgram: string;
  dexProgram: string;
  /** The one pool this token can trade in on the pool program (its address
   *  is made from the token's own), or null when there is no pool program. */
  dexPool: string | null;
  /** The trade's kept name, returned as the proof's. */
  ref: string;
}

/** The System Program's address. A program id that was never set falls back
 *  to it (src/lib/solana/programs.ts), and every transaction that pays a tip
 *  or opens an account calls it: it must never be taken for one of Sigma's
 *  programs, or any transaction at all would count as "a Sigma trade". */
const SYSTEM_PROGRAM = "11111111111111111111111111111111";
const isRealProgram = (id: string): boolean => id.length >= 32 && id !== SYSTEM_PROGRAM;

/** Every program the transaction called, at the top or from inside another. */
function programsCalled(tx: SolanaTransactionLike): Set<string> {
  const out = new Set<string>();
  for (const ix of tx.transaction.message.instructions) out.add(keyText(ix.programId));
  for (const group of tx.meta?.innerInstructions ?? []) {
    for (const ix of group.instructions) out.add(keyText(ix.programId));
  }
  return out;
}

/** What the owner's wallets held of one token on each side of a
 *  transaction, in its smallest unit. */
interface Holding {
  before: bigint;
  after: bigint;
  /** The token's own decimals, as the chain writes them beside each balance.
   *  Null when it did not write them. */
  decimals: number | null;
}

/**
 * The owner's holding of one token before and after the transaction, over
 * EVERY account of every one of the owner's wallets. An account opened in the
 * transaction has no "before" and one closed in it has no "after": both count
 * as nothing. Summing over all the wallets is what stops a move between two
 * of the owner's own wallets passing for a trade.
 *
 * The chain lists only the accounts the transaction names, so this is the
 * holding of the wallet that traded and not of every wallet on the account.
 * That is the holding an order's share is a share of: the engine sells a
 * share of what the trading wallet has.
 *
 * Null when the node did not give the balances, or did not say whose one of
 * them is: without that the owner's change cannot be told from anyone else's.
 */
function ownedHolding(
  meta: NonNullable<SolanaTransactionLike["meta"]>,
  mint: string,
  owners: ReadonlySet<string>
): Holding | null {
  const sums: bigint[] = [];
  const decimals = new Set<number>();
  for (const balances of [meta.preTokenBalances, meta.postTokenBalances]) {
    // A transaction that touched no token has an empty list, not a missing
    // one. With one side missing, a sale would read as a gift.
    if (!balances) return null;
    let sum = 0n;
    for (const b of balances) {
      if (b.mint !== mint) continue;
      if (typeof b.owner !== "string" || b.owner === "") return null;
      if (typeof b.uiTokenAmount?.decimals === "number") decimals.add(b.uiTokenAmount.decimals);
      if (!owners.has(b.owner)) continue;
      const amount = b.uiTokenAmount?.amount;
      if (typeof amount !== "string" || !/^\d+$/.test(amount)) return null;
      sum += BigInt(amount);
    }
    sums.push(sum);
  }
  // One token has one figure for its decimals. Two would mean one of them is
  // wrong, and which one cannot be told.
  return { before: sums[0], after: sums[1], decimals: decimals.size === 1 ? [...decimals][0] : null };
}

/**
 * What the owner's signing wallets paid (a buy) or were paid (a sell), in
 * lamports, leaving the network fee out. It is the wallet's whole change, so
 * the rent of a token account opened by the trade is in it. Null when it
 * cannot be worked out or comes out the wrong way round.
 */
function ownedLamportFlow(tx: SolanaTransactionLike, owners: ReadonlySet<string>, buying: boolean): bigint | null {
  const meta = tx.meta;
  if (!meta || !Number.isSafeInteger(meta.fee)) return null;
  let change = 0;
  let found = false;
  const keys = tx.transaction.message.accountKeys;
  for (let i = 0; i < keys.length; i += 1) {
    if (!keys[i].signer || !owners.has(keyText(keys[i].pubkey))) continue;
    const before = meta.preBalances[i];
    const after = meta.postBalances[i];
    if (!Number.isSafeInteger(before) || !Number.isSafeInteger(after)) return null;
    change += after - before;
    // The first account pays the network fee: put it back.
    if (i === 0) change += meta.fee;
    found = true;
  }
  if (!found || !Number.isSafeInteger(change)) return null;
  const flow = buying ? -change : change;
  return flow > 0 ? BigInt(flow) : null;
}

// ── The venue's own record of a trade ──
//
// Sigma's two programs say who traded what in an event, logged as a
// "Program data:" line. The layouts are the programs' own (programs/
// sigma-launchpad/src/events.rs `TradeEvent`, programs/sigma-dex/src/
// events.rs `SwapEvent`), read the way scripts/sigma-indexer.ts reads them:
// eight bytes naming the event, then
//   TradeEvent   mint (32)  trader (32)  is_buy (1)        sol_amount (8)  token_amount (8)  ...
//   SwapEvent    pool (32)  trader (32)  sol_to_token (1)  amount_in (8)   amount_out (8)    ...
// Only those leading fields are read, so a field added at the end of either
// changes nothing here. evidenceMatch.check.ts derives the two names again
// and holds both layouts against the programs' built interface files.

/** sha256("event:TradeEvent"), first eight bytes. */
export const TRADE_EVENT_NAME: readonly number[] = [189, 219, 127, 211, 78, 230, 97, 238];
/** sha256("event:SwapEvent"), first eight bytes. */
export const SWAP_EVENT_NAME: readonly number[] = [64, 198, 205, 232, 38, 8, 113, 226];

const EVENT_HEAD_BYTES = 8 + 32 + 32 + 1;

/** One trade as a venue recorded it: which asset (the token for the
 *  launchpad, the pool for the pool program), who, which way, and the two
 *  amounts that follow. */
interface VenueTrade {
  asset: string;
  trader: string;
  buy: boolean;
  /** Null when the record is too short to hold them. */
  amounts: readonly [bigint, bigint] | null;
}

function readVenueTrade(base64: string, name: readonly number[]): VenueTrade | null {
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length < EVENT_HEAD_BYTES) return null;
  for (let i = 0; i < 8; i += 1) if (bytes[i] !== name[i]) return null;
  // A flag that is neither byte is not a flag this layout wrote.
  if (bytes[72] !== 0 && bytes[72] !== 1) return null;
  return {
    asset: bs58.encode(bytes.subarray(8, 40)),
    trader: bs58.encode(bytes.subarray(40, 72)),
    buy: bytes[72] === 1,
    amounts:
      bytes.length >= EVENT_HEAD_BYTES + 16
        ? [bytes.readBigUInt64LE(EVENT_HEAD_BYTES), bytes.readBigUInt64LE(EVENT_HEAD_BYTES + 8)]
        : null,
  };
}

/**
 * Every data line a program logged WHILE IT WAS ITSELF THE ONE RUNNING, in
 * order.
 *
 * A transaction's log is everything every program in it said, and a data line
 * does not say who wrote it. Any program can log bytes shaped like a Sigma
 * trade, and a transaction can be built that calls Sigma for something
 * harmless and such a program beside it. The chain brackets every call with
 * "Program <id> invoke [depth]" and "success" or "failed", written by the
 * chain itself and not by the program, so the innermost open bracket is the
 * program that was running when a line was logged. The same walk as
 * scripts/sigma-indexer.ts `programDataLinesFor`, which names it a security
 * boundary.
 */
function dataLoggedBy(logs: readonly string[], program: string): string[] {
  const out: string[] = [];
  const running: string[] = [];
  for (const line of logs) {
    const started = /^Program (\w{32,44}) invoke \[\d+\]$/.exec(line);
    if (started) {
      running.push(started[1]);
      continue;
    }
    if (/^Program \w{32,44} (?:success$|failed)/.test(line)) {
      running.pop();
      continue;
    }
    if (!line.startsWith("Program data: ")) continue;
    if (running[running.length - 1] !== program) continue;
    // One event is one field; anything after a space is another field.
    out.push(line.slice("Program data: ".length).trim().split(" ")[0]);
  }
  return out;
}

/** The chain stops keeping a transaction's log past a size and says so in
 *  its last line. What came after the cut cannot be read from any node. */
const logWasCut = (logs: readonly string[]): boolean => logs.some((l) => l.startsWith("Log truncated"));

/** One of the venue's trades of the order's own token in a transaction. */
interface RecordedTrade {
  buy: boolean;
  trader: string;
  /** Made by one of the owner's wallets. */
  ours: boolean;
  /** What the venue charged for a buy, or paid out on a sell. */
  lamports: bigint | null;
  /** What it gave out on a buy, or took in on a sell. */
  tokens: bigint | null;
}

/** Every trade of the order's token, by anyone and either way, that Sigma's
 *  own programs recorded in this transaction. */
function recordedTrades(args: SolanaLaunchJudgeArgs): RecordedTrade[] {
  const logs = args.tx?.meta?.logMessages ?? [];
  const owners = new Set(args.owners);
  const out: RecordedTrade[] = [];
  if (isRealProgram(args.launchpadProgram)) {
    for (const line of dataLoggedBy(logs, args.launchpadProgram)) {
      const t = readVenueTrade(line, TRADE_EVENT_NAME);
      if (!t || t.asset !== args.order.address) continue;
      // The launchpad writes the SOL side first, whichever way the trade went.
      const [lamports, tokens] = t.amounts ?? [null, null];
      out.push({ buy: t.buy, trader: t.trader, ours: owners.has(t.trader), lamports, tokens });
    }
  }
  if (args.dexPool && isRealProgram(args.dexProgram)) {
    for (const line of dataLoggedBy(logs, args.dexProgram)) {
      const t = readVenueTrade(line, SWAP_EVENT_NAME);
      if (!t || t.asset !== args.dexPool) continue;
      // The pool writes what went in, then what came out: SOL goes in on a buy
      // and comes out on a sell.
      const [wentIn, cameOut] = t.amounts ?? [null, null];
      out.push({
        buy: t.buy,
        trader: t.trader,
        ours: owners.has(t.trader),
        lamports: t.buy ? wentIn : cameOut,
        tokens: t.buy ? cameOut : wentIn,
      });
    }
  }
  return out;
}

/**
 * What the owner's trades on the order's side came to, by the venue's own
 * record of them. Null for a figure the record does not give (a trade always
 * moves something, so a zero is one of those).
 *
 * This, and not what the owner's balances changed by, is how much was TRADED
 * (but for the cut some tokens keep of a transfer: see `shareOf`). A wallet
 * can lose more in the same transaction:
 *   its SOL     also pays the rent of the accounts a first buy opens, and the
 *               tip some trades give a block builder. Beside a one-dollar buy
 *               that is most of another dollar.
 *   its tokens  also pay the tax on selling a launch's airdrop too soon. With
 *               it counted in, a sale of seven tenths of a position would
 *               read as nearly nine.
 */
export function ownRecorded(args: SolanaLaunchJudgeArgs): { lamports: bigint | null; tokens: bigint | null } {
  const buying = args.order.side === "buy";
  let lamports: bigint | null = 0n;
  let tokens: bigint | null = 0n;
  for (const t of recordedTrades(args)) {
    if (!t.ours || t.buy !== buying) continue;
    lamports = lamports === null || t.lamports === null ? null : lamports + t.lamports;
    tokens = tokens === null || t.tokens === null ? null : tokens + t.tokens;
  }
  return { lamports: lamports || null, tokens: tokens || null };
}

/** Why a Sigma trade is not the owner's when none of their wallets signed it.
 *  Named by the owner's own browser, it is most often theirs from a wallet that
 *  is not linked yet, and they are warned. Merely LISTED for an account of
 *  theirs, it is somebody else's doing: a slide's trade is signed by the wallet
 *  whose account that is (evidenceSolana.ts). */
export const NOT_SIGNED_BY_OWNER = "the trade was not signed by one of this account's wallets";

/** The one answer about a transaction that holds for every order and for
 *  ever: it calls neither of Sigma's programs. (What it calls is part of what
 *  was signed.) The reader keeps it, so that it is read once and not in every
 *  search. */
export const NOT_A_SIGMA_TRADE = rejected("the transaction is not a Sigma trade");

const smaller = (a: bigint, b: bigint): bigint => (a < b ? a : b);

export function judgeSolanaLaunchTx(args: SolanaLaunchJudgeArgs): EvidenceResult {
  const { tx, order } = args;
  const earliest = earliestFor(order);
  if (earliest === null) return unavailable(NO_SLIDE_TIME);

  // The chain has no such transaction (yet): it may still be landing.
  if (!tx) return NOT_FOUND;
  const meta = tx.meta;
  // The transaction without its outcome says nothing about success or balances.
  if (!meta) return unavailable("the chain returned the transaction without its outcome");
  if (meta.err !== null && meta.err !== undefined) return rejected("the trade failed on chain");

  // No time yet: not settled enough to be compared with the slide.
  if (typeof tx.blockTime !== "number" || !Number.isFinite(tx.blockTime)) return NOT_FOUND;
  const at = tx.blockTime * 1000;
  if (at < earliest) return rejected(OLDER_THAN_THE_SLIDE);
  if (at > latestFor(order)) return rejected(LATER_THAN_THE_SLIDE);

  // A plain transfer of the token is not a trade, whoever signed it and
  // whichever way the balance moved.
  const called = programsCalled(tx);
  if (![args.launchpadProgram, args.dexProgram].some((p) => isRealProgram(p) && called.has(p))) {
    return NOT_A_SIGMA_TRADE;
  }

  // ── The venue's own record, before anything is said of the owner ──
  // Calling Sigma and ending with more (or less) of the token is still not a
  // trade: claiming a presale or an airdrop adds tokens, adding liquidity or
  // paying the token's own tax takes them away, and each of those calls one
  // of Sigma's programs. Only the program's own record of a buy or a sell of
  // THIS token by one of the owner's wallets is.
  const buying = order.side === "buy";
  const trades = recordedTrades(args);
  // With the log missing or cut short, a record may simply be in the part
  // that was not kept. That is not the same as there being none.
  const logs = meta.logMessages ?? [];
  const recordUnread = logs.length === 0 || logWasCut(logs);
  // Read first because it also decides HOW a transaction is turned down. If a
  // trade of this token went through on this side (or may have), whatever
  // keeps it from being this order's proof, the order is marked and looked into
  // again before the next slide: that trade can be its owner's own, from a
  // wallet that is not linked yet.
  // That is so even when they signed it (a linked wallet that paid for
  // another one's trade), which is why every refusal below goes through this.
  const refuse = recordUnread || trades.some((t) => t.buy === buying) ? rejectedButTraded : rejected;

  const owners = new Set(args.owners);
  const signedByOwner = tx.transaction.message.accountKeys.some((k) => k.signer && owners.has(keyText(k.pubkey)));
  if (!signedByOwner) return refuse(NOT_SIGNED_BY_OWNER);

  const holding = ownedHolding(meta, order.address, owners);
  if (holding === null) return unavailable("the chain did not say whose token accounts changed");
  const change = holding.after - holding.before;
  if (buying ? change <= 0n : change >= 0n) {
    return refuse(`this account's balance of the token did not go ${buying ? "up" : "down"}`);
  }

  if (!trades.some((t) => t.ours && t.buy === buying)) {
    if (recordUnread) return unavailable("the transaction's log is missing or cut short, so its trade could not be read");
    if (trades.some((t) => t.ours)) return refuse(`the trade is a ${buying ? "sell" : "buy"}, not a ${order.side}`);
    if (trades.length > 0) return refuse("the trade was made by another account");
    return rejected(`the transaction holds no ${order.side} of this token by this account`);
  }

  const moved = buying ? change : -change;
  const recorded = ownRecorded(args);
  const venue = recorded.tokens ?? moved;
  // A buy is what arrived (of a token that keeps a cut, less than was sent),
  // and never more than the venue sent: the rest came in for another reason.
  // A sale is what the venue took in, where it says.
  const traded = buying ? smaller(moved, venue) : venue;
  return {
    state: "confirmed",
    ref: args.ref,
    at,
    tokensRaw: moved,
    // What a buy paid its venue, where that says so: the rent is none of what was set
    // aside for it. And all that a sale has added to the wallet. (book.ts)
    quoteRaw: (buying ? recorded.lamports : null) ?? ownedLamportFlow(tx, owners, buying),
    wallet: theOne(trades.filter((t) => t.ours && t.buy === buying).map((t) => t.trader)),
    size: {
      // The reader's to add: it needs what a SOL is worth.
      usd: null,
      tokens: inWhole(traded, holding.decimals),
      shareSold: buying ? null : shareOf(traded, holding.before),
      shareLeft: buying ? null : leftOf(holding.after, holding.before),
    },
  };
}

// ─────────────────────────── a Sigma launch on Robinhood ───────────────────────────

/** A Trade event as SigmaBondingCurve writes it (src/lib/evm/tradeAbi.ts
 *  CURVE_EVENTS_ABI), with the contract that emitted it. `trader` is the
 *  account that called the curve: the tokens went to it or came from it. */
export interface EvmCurveTradeLog {
  emitter: string;
  token: string;
  trader: string;
  isBuy: boolean;
  /** Wei: charged on a buy, paid out on a sell. */
  quoteAmount: bigint;
  /** Token base units. */
  tokenAmount: bigint;
}

/** A Swap event as SigmaPool writes it (POOL_EVENTS_ABI), with the contract
 *  that emitted it. It names no token: the pool IS the token's identity.
 *  `quoteIn` true is a buy (ETH in, tokens out). */
export interface EvmPoolSwapLog {
  emitter: string;
  trader: string;
  quoteIn: boolean;
  amountIn: bigint;
  amountOut: bigint;
}

/** The token's own record of tokens that moved (ERC-20 Transfer), from the
 *  receipt. Only the order's token's: whoever emits one of another contract's
 *  says nothing of this. */
export interface EvmTransferLog {
  emitter: string;
  from: string;
  to: string;
  value: bigint;
}

export interface EvmLaunchJudgeArgs {
  /** The receipt, or null when the chain has none for this hash. */
  receipt: { status: string } | null;
  /** The receipt's block time in seconds, or null when it was not read. */
  blockTimestamp: number | bigint | null;
  /** The launchpad (bonding curve) contract this deployment trades on. */
  launchpad: string;
  /** The pool the CURVE ITSELF had recorded for this token by the trade's own
   *  block (`markets(token).pool`), or null when it had none. */
  pool: string | null;
  /** Every Trade-shaped and every Swap-shaped log in the receipt, whoever
   *  emitted it. Telling the real ones apart is this judge's job. */
  curveTrades: readonly EvmCurveTradeLog[];
  poolSwaps: readonly EvmPoolSwapLog[];
  /** Every Transfer-shaped log in the receipt, the same way. */
  transfers?: readonly EvmTransferLog[];
  order: EvidenceOrder;
  /** Every EVM address on the owner's account. */
  owners: readonly string[];
  /** For a sell: what each of the owner's wallets that sold here held of the
   *  token just before the trade's block, by address in lower case. One that
   *  could not be read is not in it. */
  heldBefore?: ReadonlyMap<string, bigint>;
  ref: string;
}

/**
 * A token launched on Robinhood has eighteen decimals. Fixed by the three
 * token contracts the launchpad mints (contracts/evm/SigmaLaunchToken.sol,
 * SigmaGoldToken.sol and SigmaBagworkToken.sol): each takes the library's
 * ERC-20 as it is, whose decimals are eighteen, and none says otherwise. The
 * app's one shared helper for this (evmTradeCore.ts `readTokenDecimals`) asks
 * the chain, which here would be one more read that can fail for a figure
 * that cannot change. evidenceMatch.check.ts holds this against the contracts
 * and against the figure the prices are worked out with.
 */
const ROBINHOOD_LAUNCH_DECIMALS = 18;

const EVM_ADDRESS = /^0x[0-9a-f]{40}$/;
const EVM_ZERO = /^0x0{40}$/;
const low = (a: string): string => a.toLowerCase();
const isEvmAddress = (a: string): boolean => EVM_ADDRESS.test(a) && !EVM_ZERO.test(a);

export function judgeEvmLaunchReceipt(args: EvmLaunchJudgeArgs): EvidenceResult {
  const { order } = args;
  const earliest = earliestFor(order);
  if (earliest === null) return unavailable(NO_SLIDE_TIME);

  if (!args.receipt) return NOT_FOUND;
  if (args.receipt.status !== "success") return rejected("the trade failed on chain");

  if (args.blockTimestamp === null) return unavailable("the trade's block time could not be read");
  const at = Number(args.blockTimestamp) * 1000;
  if (!Number.isFinite(at)) return unavailable("the trade's block time could not be read");
  if (at < earliest) return rejected(OLDER_THAN_THE_SLIDE);
  if (at > latestFor(order)) return rejected(LATER_THAN_THE_SLIDE);

  // With no launchpad to hold a log against, no log can be told from a copy.
  const curve = low(args.launchpad);
  if (!isEvmAddress(curve)) return unavailable("the launchpad's address is not known here");
  const pool = args.pool && isEvmAddress(low(args.pool)) ? low(args.pool) : null;
  const token = low(order.address);
  const owners = new Set(args.owners.map(low));
  const buying = order.side === "buy";

  // ── Which logs are the venue's own ──
  // A log's shape says nothing of who wrote it. It counts only when the
  // launchpad itself emitted it, or the one pool the launchpad recorded for
  // this token did. A pool that only the receipt names is nobody's.
  const trades = args.curveTrades.filter((t) => low(t.emitter) === curve && low(t.token) === token);
  const swaps = pool ? args.poolSwaps.filter((s) => low(s.emitter) === pool) : [];

  // ── Who traded ──
  // The event's own trader field. NOT the receipt's `from`: a sponsored send
  // is carried by a relayer's account while the owner's account is the one
  // that calls the venue, pays and receives; and a contract the owner merely
  // called could trade for itself.
  let tokens = 0n;
  let quote = 0n;
  const traders = new Set<string>();
  let ownerOtherSide = false;
  for (const t of trades) {
    if (!owners.has(low(t.trader))) continue;
    if (t.isBuy !== buying) {
      ownerOtherSide = true;
      continue;
    }
    traders.add(low(t.trader));
    tokens += t.tokenAmount;
    quote += t.quoteAmount;
  }
  for (const s of swaps) {
    if (!owners.has(low(s.trader))) continue;
    if (s.quoteIn !== buying) {
      ownerOtherSide = true;
      continue;
    }
    traders.add(low(s.trader));
    // A buy pays quote in and takes tokens out; a sell is the reverse.
    tokens += buying ? s.amountOut : s.amountIn;
    quote += buying ? s.amountIn : s.amountOut;
  }

  if (traders.size === 0) {
    // A trade on this side went through and is not the owner's by the record:
    // the order is marked (see `rejectedButTraded`). A log cannot be cut
    // short here: a receipt holds all of them or there is no receipt.
    const sameSide = trades.some((t) => t.isBuy === buying) || swaps.some((s) => s.quoteIn === buying);
    const refuse = sameSide ? rejectedButTraded : rejected;
    if (ownerOtherSide) return refuse(`the trade is a ${buying ? "sell" : "buy"}, not a ${order.side}`);
    if (trades.length > 0 || swaps.length > 0) return refuse("the trade was made by another account");
    return rejected(`the transaction holds no ${order.side} of this token on Sigma`);
  }

  // What the wallets that sold held between them. One that was not read
  // leaves the whole unknown: a share of part of a holding is no share of it.
  let held: bigint | null = 0n;
  for (const wallet of traders) {
    const had = args.heldBefore?.get(wallet);
    held = held === null || had === undefined ? null : held + had;
  }

  // What these wallets' own balance changed by, from the token's record of its
  // own movements. The venue writes a trade as IT saw it: of a token that keeps
  // a cut of a transfer, what it sent on a buy and what reached it on a sell.
  // What arrived is what can be sold again; what was left is whether the sale
  // was of everything.
  let change = 0n;
  let moves = 0;
  for (const t of args.transfers ?? []) {
    if (low(t.emitter) !== token) continue;
    if (traders.has(low(t.to))) change += t.value;
    else if (!traders.has(low(t.from))) continue;
    if (traders.has(low(t.from))) change -= t.value;
    moves += 1;
  }
  const known = moves > 0 && (buying ? change > 0n : change < 0n);
  const moved = known ? (buying ? change : -change) : tokens;
  const left = known && held !== null && !buying ? held + change : null;
  return {
    state: "confirmed",
    ref: args.ref,
    at,
    tokensRaw: moved,
    quoteRaw: quote,
    wallet: theOne(traders),
    size: {
      // The reader's to add: it needs what an ETH is worth.
      usd: null,
      // A buy is what arrived, and never more than the venue sent.
      tokens: inWhole(buying ? smaller(moved, tokens) : tokens, ROBINHOOD_LAUNCH_DECIMALS),
      shareSold: buying ? null : shareOf(tokens, held),
      shareLeft: leftOf(left, held),
    },
  };
}

// ─────────────────────────── a registry stock ───────────────────────────

/** A buy's own record on the rail (the CrossChainIntent row), as far as a
 *  judge reads it. */
export interface StockIntentLike {
  id: string;
  userId: string;
  /** The rail's own state (prisma `IntentState`), and why it ended there. */
  state: string;
  failureCode: string | null;
  /** Where and what the buy delivers. */
  buyCaip2: string;
  buyToken: string;
  /** What was delivered, in the token's smallest unit. Null until settled. */
  buyFilledRaw: bigint | null;
  /** The token's decimals as the rail itself reported them. */
  buyDecimals: number;
  /** What the buy took from the balance, in micro-dollars: the order ... */
  notionalMicroUsd: bigint;
  /** ... and what Sigma charged on it. */
  feeMicroUsd: bigint;
  sourceTxId: string | null;
  destTxId: string | null;
  createdAt: Date;
  updatedAt: Date;
  terminalAt: Date | null;
}

export interface StockIntentJudgeArgs {
  /** The rail's record, or null when none was found. */
  intent: StockIntentLike | null;
  order: EvidenceOrder;
  /** The network the order's stock lives on, as the rail names it (CAIP-2),
   *  or null when the order's chain has no such name here. */
  buyCaip2: string | null;
  /** This same buy has already FILLED another order, under any of its names.
   *  An order that was merely told of it is not one of those. */
  heldByAnotherOrder: boolean;
}

/**
 * What each state of a buy means for the order waiting on it.
 *
 *   fill      FILLED. Only the rail's own settlement writes it
 *             (src/lib/execution/advanceIntent.ts), after it has bound the
 *             landed transaction to the one the server built and measured what
 *             was delivered. Nothing a browser sends can set it.
 *   dead      It ended with no stock delivered and nothing left in flight:
 *             the order is ready again.
 *   unsent    Priced, and nobody has been asked to sign it: nothing has left
 *             the balance. Nothing is there yet.
 *   working   The money is on its way, or may be. SIGNING is this too: the
 *             owner was asked to sign, some wallets send by themselves, and
 *             the rail is told only afterwards; a browser that lost that
 *             answer says "nothing was sent" of a buy that is landing. It WILL
 *             end as a fill or as one of the others, and only the rail can
 *             say which (a buy that nobody signed, or that its owner turned
 *             down, is closed once its bytes can no longer land, in a minute
 *             or two). This is not "no such trade":
 *             letting the order go here would offer a second slide while the
 *             first buy is still landing. Nothing is concluded.
 *   unknown   PARTIAL (the money moved and something else was delivered; it
 *             becomes a fill or a refund only by someone's action),
 *             NEEDS_REVIEW (the rail itself does not know where the money
 *             is), and one the rail closed at the very moment it went out
 *             (LIVE_AFTER_ALL). Never a fill, and not safely "not a fill"
 *             either. Nothing is concluded; if that lasts, the order ends as
 *             unconfirmed and its owner is told that it has ended.
 */
const STOCK_STATE: Record<string, "fill" | "dead" | "unsent" | "working" | "unknown"> = {
  QUOTED: "unsent",
  SIGNING: "working",
  SOURCE_SUBMITTED: "working",
  SOURCE_CONFIRMED: "working",
  BRIDGE_PENDING: "working",
  DEST_PENDING: "working",
  FILLED: "fill",
  PARTIAL: "unknown",
  NEEDS_REVIEW: "unknown",
  REFUNDED: "dead",
  EXPIRED: "dead",
  FAILED: "dead",
};

/** What the rail writes on a buy it had already closed when it found that the
 *  transaction had gone out all the same (api/intents/[id]/submit): the state
 *  says that it ended and the trade is live. */
const LIVE_AFTER_ALL = "BROADCAST_AFTER_RESOLVE";

/** The rail keeps its dollars in millionths. */
const MICRO_USD_DECIMALS = 6;

/** Every name one buy could be kept under on an order: its own record's, and
 *  either of its transactions' in either chain's spelling. One buy proves one
 *  order whichever name each order holds it by. */
export function stockIntentNames(intent: Pick<StockIntentLike, "id" | "sourceTxId" | "destTxId">): string[] {
  const names = new Set<string>();
  const own = intentFillRef(intent.id);
  if (own) names.add(own);
  for (const id of [intent.sourceTxId, intent.destTxId]) {
    if (!id) continue;
    // makeFillRef spells a Solana signature one way and every EVM hash another.
    for (const chain of ["solana", "evm"]) {
      const name = makeFillRef(chain, id);
      if (name) names.add(name);
    }
  }
  return [...names];
}

export function judgeStockIntent(args: StockIntentJudgeArgs): EvidenceResult {
  const { intent, order } = args;
  const earliest = earliestFor(order);
  if (earliest === null) return unavailable(NO_SLIDE_TIME);
  if (!args.buyCaip2) return unavailable("no stock can be bought on this order's chain here");

  if (!intent) return NOT_FOUND;
  // No order sells one. (A stock that is sold by hand has a record on the rail too, with
  // the dollar as what is bought: it is no buy of this stock, below.)
  if (order.side !== "buy") return rejected("a stock can only be bought, and this order sells");
  if (intent.userId !== order.userId) return rejected("the buy belongs to another account");

  // The same stock on the same network. An EVM address is the same address in
  // any case; a Solana one is not.
  const evm = args.buyCaip2.startsWith("eip155:");
  const sameToken = evm ? low(intent.buyToken) === low(order.address) : intent.buyToken === order.address;
  if (intent.buyCaip2 !== args.buyCaip2 || !sameToken) return rejected("the buy is of another asset");

  // By when it was BEGUN, both ways: it can settle many minutes later.
  const madeAt = intent.createdAt.getTime();
  if (madeAt < earliest) return rejected("the buy is older than the slide");
  if (madeAt > latestFor(order)) return rejected("the buy is later than the slide");

  // What went into the stock itself, without what Sigma charged on it. An order's
  // dollars are all that its buy takes (useStockBuy.ts `amountIsTotal`), so this
  // comes out under them by that charge: by a twentieth at the most, where the
  // buy is the smallest there may be. (Where a page puts the charge on top it is the
  // order's dollars.) Either is well inside what the service lets a buy be off
  // by. It is known from the start, so a buy that has not settled can already be
  // told from this order's by its size.
  const usd = inWhole(intent.notionalMicroUsd, MICRO_USD_DECIMALS);
  // What a browser may have called it: another slide's own buy is told by the
  // name its browser gave, and that is never this record's.
  const names = stockIntentNames(intent);
  const met: MetTrade = {
    ref: intentFillRef(intent.id) ?? intent.id,
    names,
    madeAt,
    size: { usd, tokens: null, shareSold: null, shareLeft: null },
  };

  const state = STOCK_STATE[intent.state];
  switch (state === "dead" && intent.failureCode === LIVE_AFTER_ALL ? "unknown" : state) {
    case "fill": {
      if (args.heldByAnotherOrder) return rejected("the buy already filled another order");
      // Named by the rail's own record whatever the browser called it, so
      // that two orders reporting one buy under two different names end up
      // holding the SAME name, and the store's one-trade-one-order rule
      // decides between them.
      const ref = intentFillRef(intent.id);
      if (!ref) return unavailable("the buy's record has no usable name");
      return {
        state: "confirmed",
        ref,
        names,
        at: (intent.terminalAt ?? intent.updatedAt).getTime(),
        madeAt,
        tokensRaw: intent.buyFilledRaw,
        quoteRaw: intent.notionalMicroUsd + intent.feeMicroUsd,
        size: {
          usd,
          // Null until the rail has measured what arrived. Nothing is judged
          // on it while the dollars above are there. (TOKENS, not shares: one
          // token can be several. The owner is shown shares, view.ts.)
          tokens: inWhole(intent.buyFilledRaw, intent.buyDecimals),
          shareSold: null,
          shareLeft: null,
        },
      };
    }
    case "dead":
      return rejected("the buy did not go through");
    case "unsent":
      return NOT_FOUND;
    case "working":
      return { state: "unavailable", why: "the buy is still on its way", met, settling: true };
    case "unknown":
      return { state: "unavailable", why: "the buy ended in a state only a person can resolve", met };
    default:
      // A state this table does not know is a state it must not guess at.
      return unavailable("the buy is in a state this code does not know");
  }
}

/**
 * With nothing reported: of the buys this account made of this stock since
 * the slide (oldest first), is one of them the fill? The first that has
 * settled, that fills no other order and that `accept` takes. Failing that, a
 * buy still on its way means nothing can be concluded yet, if it may be this
 * order's at all: one of another size holds up nothing.
 */
export async function judgeStockCandidates(args: {
  intents: readonly StockIntentLike[];
  /** The ids of the candidates that already fill another order. */
  held: ReadonlySet<string>;
  order: EvidenceOrder;
  buyCaip2: string | null;
  accept?: AcceptTrade;
  /** There were more buys since the slide than were read. */
  partial?: boolean;
}): Promise<EvidenceResult> {
  // What cannot be judged for one candidate cannot be judged for none either.
  if (earliestFor(args.order) === null) return unavailable(NO_SLIDE_TIME);
  if (!args.buyCaip2) return unavailable("no stock can be bought on this order's chain here");

  return firstTaken({
    candidates: args.intents.filter((i) => !args.held.has(i.id)),
    judge: (intent) => judgeStockIntent({ intent, order: args.order, buyCaip2: args.buyCaip2, heldByAnotherOrder: false }),
    accept: args.accept,
    // They were all read in one go.
    limit: args.intents.length,
    partial: args.partial,
  });
}
