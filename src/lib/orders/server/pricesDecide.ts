// Spot orders: the decisions behind a price read, with the reading taken out.
// Given what was already fetched and decoded for one asset (or written by
// hand, in the check): which venue is it trading on, what is one token worth
// there, or which gap is it in? And around those: which time a reading is
// stamped with, how long a reading is held, and how the three readers are put
// together into one. The last section does the same for what an asset IS:
// an address put in its stored form, and the server's own records turned into
// an answer.
//
// Pure: no chain, no database, no feed, no environment, and no clock but the
// one handed in. pricesSolana.ts, pricesEvm.ts, pricesStock.ts, prices.ts and
// assets.ts do the fetching and call these; pricesDecide.check.ts runs every
// branch with states written by hand. That is what makes the watcher's price
// logic testable without a chain. (The files that fetch are server-only, and
// a self-check has to run with no server around it, which is why the
// decisions live apart from them.)
//
// ── THE ONE RULE: FAIL CLOSED ──
// A stop loss leans on these answers. Whenever the venue is in doubt the
// answer is a gap with its reason: never a guessed figure, never an old one,
// never a zero. Three things follow from it, and each is a line below:
//
//   1. THE VENUE IS READ FROM THE CHAIN'S OWN STATE, IN ORDER. A market that
//      has moved to its pool is priced from the pool or not at all: its
//      curve's reserves are frozen at the price it graduated at and would
//      read as a live figure for ever. A market that has sold out and not
//      yet moved is between venues, and has no price.
//   2. WHAT CANNOT BE COUNTED IN SOL OR ETH IS NOT PRICED. A market paired
//      against another token keeps that token's units in the very fields
//      that hold lamports or wei elsewhere. There is no dollar price for the
//      other side on the server yet, so the answer is a gap, not the wrong
//      coin's rate.
//   3. A READING'S TIME IS THE TIME OF WHAT IT SHOWS. The evaluator confirms
//      a level on two readings whose own times are far enough apart
//      (evaluate.ts, rule 2). So a chain reading has the chain's own time for
//      the state it was read from, a stock's has the time the feed was asked,
//      and one answer served again keeps the time it had. Nothing here is
//      remembered from one look to the next to get this right: two watchers,
//      or a process that has just started, cannot make one answer into two.

import type { MarketState, PoolState } from "@/lib/evm/evmTradeCore";
import type { DexPoolSnapshot } from "@/lib/solana/dexPoolDecode";
import type { SigmaMarketSnapshot } from "@/lib/solana/marketDecode";
import { isValidEthereum, isValidSolana } from "@/lib/wallets";
import type { PricedAsset, PriceReader, ResolvedAsset } from "../ports";
import { robinhoodCurveSpotEth, robinhoodPoolSpotEth, sigmaPoolSpotSol, solanaCurveSpotSol, spotUsd } from "../spot";
import { assetKey, type OrderAsset, type PriceGap, type PriceRead, type PriceSource } from "../types";

// ─────────────────────────── small things ───────────────────────────

type Gap = { ok: false } & PriceGap;

const gap = (g: PriceGap): Gap => ({ ok: false, ...g });
const unreachable = (detail: string): Gap => gap({ gap: "unreachable", detail });

/** What one venue says a token is worth, in its own coin, before dollars. */
export type VenueSpot = { ok: true; spotNative: number; source: PriceSource } | Gap;

/**
 * A short, safe name for whatever a read failed with: its code or its class,
 * and NEVER its message. A node's error message can carry the address it was
 * asked at, and that address can carry the key the deployment pays for; a
 * gap's detail travels further than a log line does.
 */
export function errorKind(e: unknown): string {
  const SAFE = /^[A-Za-z0-9_.-]{1,40}$/;
  if (e && typeof e === "object") {
    const { code, name } = e as { code?: unknown; name?: unknown };
    if ((typeof code === "string" || typeof code === "number") && SAFE.test(String(code))) return String(code);
    if (typeof name === "string" && SAFE.test(name)) return name;
  }
  return "error";
}

export type Settled<T> = { ok: true; value: T } | { ok: false; why: "late" | "failed"; kind: string };

/**
 * Run a read and wait for it no longer than `ms`. Never rejects: a read that
 * threw is "failed" with its kind, one that has not answered in time is
 * "late", and with no time left it is not started at all. The watcher's look
 * has to end; an answer that arrives after the wait is simply not used.
 */
export function settleWithin<T>(work: () => Promise<T>, ms: number): Promise<Settled<T>> {
  return new Promise((resolve) => {
    if (!(ms > 0)) {
      resolve({ ok: false, why: "late", kind: "no time left" });
      return;
    }
    const timer = setTimeout(() => resolve({ ok: false, why: "late", kind: "no answer in time" }), ms);
    let started: Promise<T>;
    try {
      started = Promise.resolve(work());
    } catch (e) {
      clearTimeout(timer);
      resolve({ ok: false, why: "failed", kind: errorKind(e) });
      return;
    }
    started.then(
      (value) => {
        clearTimeout(timer);
        resolve({ ok: true, value });
      },
      (e) => {
        clearTimeout(timer);
        resolve({ ok: false, why: "failed", kind: errorKind(e) });
      }
    );
  });
}

/** `items`, in runs of at most `size`. */
export function inChunks<T>(items: readonly T[], size: number): T[][] {
  const step = Math.max(1, Math.floor(size) || 1);
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += step) out.push(items.slice(i, i + step));
  return out;
}

/**
 * Do `work` for every item, at most `limit` at a time. A node that is asked
 * for everything at once answers some of it with a refusal, which here would
 * be a gap on an order that was only unlucky in the queue. `work` must not
 * throw: what one item could not do is that item's answer, not everyone's.
 */
export async function forEachLimited<T>(
  items: readonly T[],
  limit: number,
  work: (item: T, index: number) => Promise<void>
): Promise<void> {
  let next = 0;
  const lanes = Math.max(1, Math.min(Math.floor(limit) || 1, items.length));
  await Promise.all(
    Array.from({ length: lanes }, async () => {
      for (;;) {
        const i = next;
        next += 1;
        if (i >= items.length) return;
        await work(items[i], i);
      }
    })
  );
}

// ─────────────────────────── is the market open ───────────────────────────

/** The two clocks a read is judged by. */
export interface ReadClocks {
  /** The server's clock just before the read was sent, in seconds. */
  wallSeconds: number;
  /** The chain's own clock at the state that was read, in seconds. Null when
   *  it could not be read with that state. */
  chainSeconds: number | null;
}

/**
 * With no chain clock to go by, how long after a market's opening time the
 * server's clock must read before the market counts as open. The programs
 * open a market by the CHAIN's clock, which runs a little apart from this
 * one; a market taken for open a moment early would be priced while every
 * trade on it is still refused. Fifteen seconds is several times the usual
 * gap. Where the chain's own clock was read it decides, and no margin is
 * needed: a market that opens the moment it is created is open at once.
 */
export const OPEN_MARGIN_SECONDS = 15;

/**
 * Is this market still closed?
 *
 * Where the chain's clock came back with the state, the market is open only
 * when BOTH clocks have reached its opening time: the chain's (the one the
 * program compares, at the very state that was read, and it opens AT that
 * second) and the server's. Where it did not, the server's clock decides
 * alone and must be past the opening time by the margin: the boundary fails
 * closed. A clock that is not a number opens nothing.
 */
export function notOpenYet(opensAtSeconds: bigint, clocks: ReadClocks): boolean {
  if (!Number.isFinite(clocks.wallSeconds)) return true;
  const wall = BigInt(Math.floor(clocks.wallSeconds));
  if (clocks.chainSeconds === null) return wall < opensAtSeconds + BigInt(OPEN_MARGIN_SECONDS);
  if (!Number.isFinite(clocks.chainSeconds)) return true;
  return wall < opensAtSeconds || BigInt(Math.floor(clocks.chainSeconds)) < opensAtSeconds;
}

// ─────────────────────────── a Solana launch ───────────────────────────

/** This deployment's Solana side, as the reader finds it. */
export interface SolanaHere {
  /** The cluster in use (SOLANA_NETWORK). */
  cluster: string;
  /** The launchpad is set up here (isSigmaConfigured). */
  launchpadReady: boolean;
  /** The launchpad program's address. */
  launchpadProgram: string;
  /** The Sigma pool program is set up here (isDexConfigured). */
  dexReady: boolean;
  /** The decimals of every token the launchpad mints (LAUNCH_TOKEN_DECIMALS). */
  tokenDecimals: number;
}

/** The fields of a decoded market this file reads. */
export type SolanaMarketView = Pick<
  SigmaMarketSnapshot,
  "mint" | "launchMode" | "virtualSol" | "virtualToken" | "status" | "finalized" | "migrated" | "tradingStartsAt"
>;

/** The fields of a decoded pool this file reads (a DexPoolState fits). */
export interface SolanaPoolView {
  pool: Pick<DexPoolSnapshot, "tokenMint" | "solReserves" | "tokenReserves" | "graduated">;
  /** The pool's quote account holds data: its "SOL" reserves are another
   *  token's units. */
  isQuotePool: boolean;
}

/** One mint's five accounts, as they were read in one call. */
export interface SolanaLaunchFacts {
  /** The mint the order names. */
  mint: string;
  /** The account at the market's address: who owns it, and what it decodes
   *  to (null: it does not read as a market). Null: no account there. */
  market: { owner: string; snapshot: SolanaMarketView | null } | null;
  /** The market's quote-config account holds data. */
  quoteConfigHasData: boolean;
  /** The mint's own decimals, from its account. Null: no such account, or
   *  one that is not a token mint. */
  mintDecimals: number | null;
  /** The pool: already checked to be the pool program's own, and decoded
   *  (decodeDexPoolState). Null: none. */
  pool: SolanaPoolView | null;
}

/** The launch mode that is a fixed raise, not a curve (state.rs LaunchMode:
 *  FairLaunch 0, PresaleFixed 1, PresaleWhitelist 2). */
const LAUNCH_MODE_PRESALE_FIXED = 1;

/** What needs no chain read to refuse. Null: go and read. */
export function solanaGapBeforeReading(asset: Pick<PricedAsset, "cluster">, here: SolanaHere): PriceGap | null {
  // An order belongs to the cluster it was placed on. The same mint address
  // on another cluster is another token, or nothing at all.
  if (asset.cluster !== here.cluster) return { gap: "wrong-network" };
  if (!here.launchpadReady) return { gap: "unreachable", detail: "the launchpad is not set up on this deployment" };
  return null;
}

/** The mint really has the decimals the price is about to be worked out in. */
function launchDecimalsGap(facts: SolanaLaunchFacts, here: SolanaHere): Gap | null {
  // The launchpad only ever makes a market for a mint with its own decimals,
  // so neither of these should happen. If one does, the price would be out
  // by a power of ten, and that is not a price.
  if (facts.mintDecimals === null) return unreachable("the token's own account could not be read");
  if (facts.mintDecimals !== here.tokenDecimals) {
    return unreachable(`the token has ${facts.mintDecimals} decimals where a launch has ${here.tokenDecimals}`);
  }
  return null;
}

/**
 * Where a Solana launch trades right now, and what one token is worth there
 * in SOL. The order of the questions is the order of the program's own
 * gates, and each "no" is a gap with its name.
 */
export function decideSolanaLaunch(facts: SolanaLaunchFacts, here: SolanaHere, clocks: ReadClocks): VenueSpot {
  // 1. Is there a market at all? The account must be the LAUNCHPAD'S: the
  //    decoder checks the account's shape and not who owns it, and bytes of
  //    the right shape under another owner are not a market.
  const { market } = facts;
  if (!market || market.owner !== here.launchpadProgram || !market.snapshot) return gap({ gap: "no-market" });
  const m = market.snapshot;
  // The address was derived from the mint, so the market's own record of its
  // mint can only be this one. Checked anyway: it costs one comparison.
  if (m.mint !== facts.mint) return gap({ gap: "no-market" });

  // 2. Paired against another token. The program's own test is whether the
  //    quote-config account holds DATA (it asks `data_is_empty()` at every
  //    trade), so that is the test here, and not whether there is an account
  //    at all: one can exist with no data, and the program goes on trading
  //    such a market in SOL.
  if (facts.quoteConfigHasData) return gap({ gap: "paired-market" });

  // 3. A fixed raise takes contributions, not trades, and has no price until
  //    it has graduated into a pool.
  if (m.launchMode === LAUNCH_MODE_PRESALE_FIXED && m.status !== "graduated") return gap({ gap: "presale" });

  // 4. Before its opening time the program refuses every trade.
  if (notOpenYet(m.tradingStartsAt, clocks)) return gap({ gap: "not-open-yet" });

  // 5. Moved to its pool: the pool is the venue.
  if (m.status === "graduated" && m.migrated) {
    if (!here.dexReady) return unreachable("the Sigma pool program is not set up on this deployment");
    const state = facts.pool;
    // No pool account, or one that is not the pool program's, or that does
    // not read as a pool: the market says it has moved and there is nowhere
    // it has moved to that can be read. Not the curve, ever.
    if (!state) return gap({ gap: "between-venues" });
    if (state.isQuotePool) return gap({ gap: "paired-market" });
    if (state.pool.tokenMint !== facts.mint) return unreachable("the pool at this token's address is recorded for another token");
    // A pool the launchpad has not seeded holds nothing to price.
    if (!state.pool.graduated) return gap({ gap: "between-venues" });
    const wrongDecimals = launchDecimalsGap(facts, here);
    if (wrongDecimals) return wrongDecimals;
    const spot = sigmaPoolSpotSol(state.pool.solReserves, state.pool.tokenReserves, here.tokenDecimals);
    if (spot === null) return gap({ gap: "between-venues" });
    return { ok: true, spotNative: spot, source: "solana-pool" };
  }

  // 6. Sold out or graduated, and not yet moved: the curve refuses every
  //    trade and no pool exists. ⚠️ NEVER the curve's reserves here. They
  //    stopped at the last trade and would read as a live price for as long
  //    as the move takes.
  if (m.status === "graduated" || m.finalized || m.migrated) return gap({ gap: "between-venues" });

  // 7. On its curve.
  const wrongDecimals = launchDecimalsGap(facts, here);
  if (wrongDecimals) return wrongDecimals;
  const spot = solanaCurveSpotSol(m.virtualSol, m.virtualToken, here.tokenDecimals);
  if (spot === null) return unreachable("the curve's reserves did not read as a price");
  return { ok: true, spotNative: spot, source: "solana-curve" };
}

// ─────────────────────────── a Robinhood launch ───────────────────────────

/** This deployment's Robinhood side. */
export interface EvmHere {
  /** The Robinhood network in use (EVM_LAUNCHPAD_CHAIN_ID). */
  chainId: number;
  /** The launchpad contract's address, or null when there is none here. */
  launchpad: string | null;
}

/** The fields of `markets(token)` this file reads (a MarketState fits). */
export type EvmMarketView = Pick<
  MarketState,
  "token" | "virtualQuote" | "virtualToken" | "realTokenReserves" | "graduated" | "finalized" | "migrated" | "pool" | "tradingStartsAt"
>;

/** A pool's state (a PoolState fits), with what the trade core's own
 *  `poolSpotPriceX18` makes of it: null when the pool is unseeded or empty. */
export type EvmPoolView = Pick<PoolState, "token" | "quoteAsset" | "seeded" | "reserveQuote" | "reserveToken"> & {
  spotX18: bigint | null;
};

export interface EvmLaunchFacts {
  /** The token the order names. */
  token: string;
  /** `readMarket`'s answer. Null: the curve has no market for this token. */
  market: EvmMarketView | null;
  /** The pool the market names, read only when it names one. */
  pool: EvmPoolView | null;
}

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

/** What needs no chain read to refuse. Null: go and read. */
export function evmGapBeforeReading(asset: Pick<PricedAsset, "evmChainId">, here: EvmHere): PriceGap | null {
  // The test network and the main one share a database. An order of the
  // other network must never be judged against this network's chain.
  if (asset.evmChainId !== here.chainId) return { gap: "wrong-network" };
  if (!here.launchpad) return { gap: "unreachable", detail: "the Robinhood launchpad is not set up on this deployment" };
  return null;
}

/**
 * The pool a market trades in once it has moved, or null while it has not.
 * The one the CURVE recorded when it moved the market, never one found any
 * other way (evmTradeCore.ts resolveVenue has the same rule and the reason).
 * The reader asks this to know whether there is a pool to read.
 */
export function evmPoolOf(market: Pick<EvmMarketView, "migrated" | "pool">): string | null {
  if (!market.migrated) return null;
  const pool = typeof market.pool === "string" ? market.pool.toLowerCase() : "";
  return /^0x[0-9a-f]{40}$/.test(pool) && pool !== ZERO_ADDRESS ? pool : null;
}

/**
 * Where a Robinhood launch trades right now, and what one token is worth
 * there in ETH. The same questions resolveVenue asks before a trade, in the
 * same order.
 *
 * Two things the Solana side has and this side does not:
 *  - NO PRESALE. Every Robinhood launch is a curve from its first trade; the
 *    contracts have no fixed raise.
 *  - NO PAIRED MARKET ON THE CURVE. The curve the app trades on takes ETH
 *    with the call itself and keeps no record of any other quote, so every
 *    market on it is an ETH market and there is nothing on it to test. A
 *    quote other than ETH can only show up on a POOL, which names its own,
 *    and that is tested below.
 */
export function decideEvmLaunch(facts: EvmLaunchFacts, clocks: ReadClocks): VenueSpot {
  const token = facts.token.toLowerCase();
  const m = facts.market;
  // An unset slot reads as all zeroes (readMarket turns that into null), and
  // a market that names another token is not this token's market.
  if (!m || m.token.toLowerCase() !== token) return gap({ gap: "no-market" });

  // Moved to its pool: the pool is the venue.
  if (evmPoolOf(m)) {
    const p = facts.pool;
    if (!p) return unreachable("the pool this market moved to was not read");
    if (p.token.toLowerCase() !== token) return unreachable("the pool on this market's record is another token's");
    // Any quote but ETH: its reserve is that token's units, and there is no
    // dollar price for it here.
    if (p.quoteAsset.toLowerCase() !== ZERO_ADDRESS) return gap({ gap: "paired-market" });
    // Not seeded yet, or holding nothing: by the trade core's own rule
    // there is no price to show, and none is invented.
    if (!p.seeded || p.spotX18 === null) return gap({ gap: "between-venues" });
    // The figure itself is taken from the two reserves and not from the
    // fixed point, which keeps eighteen places and cuts the rest (spot.ts).
    const spot = robinhoodPoolSpotEth(p.reserveQuote, p.reserveToken);
    if (spot === null) return gap({ gap: "between-venues" });
    return { ok: true, spotNative: spot, source: "robinhood-pool" };
  }

  // Sold out (the curve locks both directions the moment its last token is
  // sold), graduated, or marked moved with no pool on record: the curve
  // refuses every trade and its reserves are frozen. Never priced from them.
  if (m.graduated || m.finalized || m.migrated || m.realTokenReserves === 0n) return gap({ gap: "between-venues" });

  if (notOpenYet(m.tradingStartsAt, clocks)) return gap({ gap: "not-open-yet" });

  const spot = robinhoodCurveSpotEth(m.virtualQuote, m.virtualToken);
  if (spot === null) return unreachable("the curve's reserves did not read as a price");
  return { ok: true, spotNative: spot, source: "robinhood-curve" };
}

// ─────────────────────────── dollars ───────────────────────────

/** What a venue's coin is worth in dollars, or why that is not known.
 *  `oneAnswer`: only one source has said so yet, and only once. */
export type RateRead = { ok: true; usd: number; oneAnswer?: true } | { ok: false; detail: string };

/**
 * A venue's price as the watcher takes it: in dollars, with the time it was
 * read. A gap in the venue stays that gap, whatever the rate is: "this market
 * is paired" is truer than "the rate could not be read". With a venue price
 * and no rate there is no price: the last rate seen is not used.
 */
export function priceRead(venue: VenueSpot, rate: RateRead, observedAt: number): PriceRead {
  if (!venue.ok) return venue;
  if (!rate.ok) return gap({ gap: "no-rate", detail: rate.detail });
  const priceUsd = spotUsd(venue.spotNative, rate.usd);
  if (priceUsd === null) return gap({ gap: "no-rate", detail: "the dollar rate did not give a price" });
  if (!Number.isFinite(observedAt)) return unreachable("the reading has no time of its own");
  return { ok: true, observation: { priceUsd, observedAt, source: venue.source, coinUsd: rate.usd, ...(rate.oneAnswer ? { oneAnswer: true as const } : {}) } };
}

// ─────────────────────────── a dollar rate, asked of two ───────────────────────────
//
// A launch's dollar price is its reserves' price times ONE figure, the coin's
// dollar rate, and the app's oracle for that figure has one source and keeps
// each answer for a minute (src/lib/launchpad/solUsdOracle.ts says so of
// itself: "STILL SINGLE-SOURCE"). Both of the evaluator's sightings would be
// multiplied by the same answer, so one wrong answer would move every launch
// together, and every stop and limit buy near its level would become ready at
// once. The two sightings guard the reserves. This guards the rate:
//
//   AN ANSWER CLOSE TO THE LAST RATE USED IS USED. Any other answer, the first
//   one a process ever gets, and one every five minutes however close it is,
//   is put to a SECOND SOURCE: what the coin trades at in its deepest dollar
//   pool.
//
//   one has said the very     it has stopped, and does not count, however close
//   same figure for five      to the other it still is: the other is the only
//   minutes                   one that speaks, and is asked at every look until
//                             the first moves again. (Every answer of a source
//                             that has stopped is close to the last; and a coin
//                             that has stood still for both is its rate)
//   the two agree             the oracle's answer is the rate, at once. In a
//                             real crash both have moved, and nobody waits
//   they do not, and a rate   the one nearer to it. A wrong answer is the far
//   was used lately           one; and when both are right and one is late,
//                             the late one costs seconds and blinds nobody
//   they do not, and none was no rate: which one is wrong cannot be known
//   only one of them speaks   close to the last rate used: it is the rate. A
//                             process with none takes it as it comes, but
//                             says for a minute that it rests on ONE ANSWER,
//                             and two sightings must then be a minute apart
//                             (evaluate.ts, rule 2). A jump must be said
//                             TWICE, a minute apart, both the same way from
//                             the last rate used; the nearer of the two is
//                             then the rate, because that is how far both of
//                             them say it has gone
//   ... and it has stopped    no rate: it says what the coin cost minutes ago,
//                             and nobody says what it costs now
//
// It fails toward waiting, and it waits only where one source is down or has
// stopped, and the other has jumped, or has stopped too.

/** How far one answer may be from the last rate used before it is put to the
 *  second source. A coin rarely moves this much in a minute. */
export const RATE_JUMP_FRACTION = 0.03;
/** How far apart the two sources may be and still agree. They are read a
 *  minute or so apart, so in a fast market they never match exactly. */
export const RATE_AGREE_FRACTION = 0.05;
/** How long after a jump was first said, by the only source that speaks, a
 *  second answer of it counts as separate: the oracle's own hold on one. */
export const RATE_SECOND_ANSWER_MS = 60_000;
/** A jump said once and not said again within this is forgotten. */
export const RATE_DOUBT_KEPT_MS = 5 * 60_000;
/** A rate last used longer ago than this is not compared against. */
export const RATE_MEMORY_MS = 15 * 60_000;
/** How long the second source is waited for. */
export const RATE_SECOND_WAIT_MS = 5_000;
/** However close the oracle's answers are to one another, they are put to the
 *  second source this often. */
export const RATE_COMPARE_EVERY_MS = 5 * 60_000;
/** A source that has said exactly the same figure for this long has stopped.
 *  A coin's rate is quoted to the cent, or finer, and never stands still. */
export const RATE_STOPPED_MS = 5 * 60_000;

export interface RateCheckDeps {
  now: () => number;
  /** The coin's name, for the words of a gap. */
  coin: string;
  /** The app's own oracle. Throws when it has no answer. */
  oracle: () => Promise<number>;
  /** The coin in its deepest dollar pool; null when that cannot be read. */
  pool: () => Promise<number | null>;
}

const isFigure = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;

/** One per coin and process. Never throws. */
export function createRateCheck(deps: RateCheckDeps): () => Promise<RateRead> {
  /** `alone`: when it was first taken at the word of one source, while nothing
   *  else has borne it out. */
  let used: { usd: number; at: number; alone: number | null } | null = null;
  let doubted: { usd: number; since: number } | null = null;
  let comparedAt: number | null = null;
  const near = (a: number, b: number, within: number) => Math.abs(a / b - 1) <= within;
  const far = (usd: number, from: number) => Math.abs(Math.log(usd / from));

  /** The last rate used, if it is recent enough to be held against. */
  const lately = (): number | null => {
    if (!used) return null;
    const age = deps.now() - used.at;
    return age >= 0 && age <= RATE_MEMORY_MS ? used.usd : null;
  };
  const take = (usd: number, alone: number | null): RateRead => {
    const at = deps.now();
    // A minute on, that source has been asked again and says the same.
    const once = alone !== null && at - alone < RATE_SECOND_ANSWER_MS;
    used = { usd, at, alone: once ? alone : null };
    doubted = null;
    return once ? { ok: true, usd, oneAnswer: true } : { ok: true, usd };
  };
  const askPool = async (): Promise<number | null> => {
    comparedAt = deps.now();
    const got = await settleWithin(deps.pool, RATE_SECOND_WAIT_MS);
    return got.ok && isFigure(got.value) ? got.value : null;
  };
  /** Asked with each answer of one source: has it been the same for too long? */
  const listener = () => {
    let same: { usd: number; since: number } | null = null;
    return (usd: number | null): boolean => {
      const t = deps.now();
      if (usd === null) return false;
      if (same === null || same.usd !== usd || t < same.since) same = { usd, since: t };
      return t - same.since >= RATE_STOPPED_MS;
    };
  };
  const [oracleStopped, poolStopped] = [listener(), listener()];

  return async () => {
    // With nothing to hold the oracle's answer against, with a jump waiting to
    // be said again, or every few minutes, both are asked at once.
    const t0 = deps.now();
    const due = comparedAt === null || t0 < comparedAt || t0 - comparedAt >= RATE_COMPARE_EVERY_MS;
    const both = due || doubted !== null || lately() === null ? askPool() : null;
    let first: number | null = null;
    let why = "is not a figure";
    try {
      const answer = await deps.oracle();
      if (isFigure(answer)) first = answer;
    } catch (e) {
      why = `could not be read (${errorKind(e)})`;
    }
    const firstStopped = oracleStopped(first);
    const last = lately();
    const alone = last === null ? null : (used?.alone ?? null);
    if (both === null && first !== null && last !== null && !firstStopped && near(first, last, RATE_JUMP_FRACTION)) return take(first, alone);

    let second = await (both ?? askPool());
    const secondStopped = poolStopped(second);
    if (first !== null && second !== null) {
      if (firstStopped && !secondStopped) first = null;
      else if (secondStopped && !firstStopped) second = null;
      else if (near(first, second, RATE_AGREE_FRACTION)) return take(first, null);
      else if (last !== null) return take(far(first, last) <= far(second, last) ? first : second, alone);
      else return { ok: false, detail: `two sources of the ${deps.coin} rate disagree` };
    } else if (firstStopped || secondStopped) {
      return { ok: false, detail: `the ${deps.coin} rate has not moved for minutes, and nothing else gives one` };
    }

    const only = first ?? second;
    if (only === null) return { ok: false, detail: `the ${deps.coin} rate ${why}` };
    const t = deps.now();
    if (last === null) return take(only, t);
    if (near(only, last, RATE_JUMP_FRACTION)) return take(only, alone);

    // One source, and it has jumped.
    const before = doubted && t - doubted.since >= 0 && t - doubted.since <= RATE_DOUBT_KEPT_MS ? doubted : null;
    const sameWay = before !== null && before.usd > last === only > last;
    if (before && sameWay && t - before.since >= RATE_SECOND_ANSWER_MS) {
      return take(far(only, last) <= far(before.usd, last) ? only : before.usd, null);
    }
    if (!sameWay) doubted = { usd: only, since: t };
    return { ok: false, detail: `the ${deps.coin} rate moved sharply and is waiting for a second answer` };
  };
}

/** How long a proof waits for the rate that turns its trade into dollars. */
export const RATE_FOR_A_PROOF_MS = 4_000;

/** The rate as a plain figure, for whoever has only so long to wait for it; null
 *  when it is not known by then. Never throws. */
export async function usdWithin(rate: () => Promise<RateRead>, ms: number): Promise<number | null> {
  const r = await settleWithin(rate, ms);
  return r.ok && r.value.ok ? r.value.usd : null;
}

// ─────────────────────────── the time a chain reading is given ───────────────────────────

/** A node whose chain time is this far behind the server's clock is not
 *  showing the present: it is stuck, or catching up, or its chain has
 *  stopped. Its answers are not prices. (Both Solana clusters and both
 *  Robinhood networks were within two seconds, measured 2026-12-24.) */
export const CHAIN_BEHIND_MS = 60_000;

/**
 * The time a reading of a chain is given: THE CHAIN'S OWN TIME FOR THE STATE
 * IT WAS READ FROM, and never later than the server's clock just before the
 * read was sent.
 *
 * A node answers from wherever it has got to, and the endpoint behind one
 * address is many nodes. Stamped by the server's clock, an answer from a node
 * that is behind, or stuck, passes for a fresh look, and a price that touched
 * a level for two seconds is "seen twice": once live, and once again from a
 * node that had not caught up. Stamped by the chain's own time, the same
 * state has the same time whoever reads it and whenever: two readings are ten
 * seconds apart only if the chain moved ten seconds between them. A stuck
 * node says one time for ever, so it never confirms anything, and once that
 * time is a minute old its answers are refused by name.
 *
 * It takes no memory, so it holds for a process that has only just started.
 * A chain time that did not come back with the state is no time at all.
 */
export function chainReadingTime(askedAtMs: number, chainSeconds: number | null): { ok: true; observedAt: number } | Gap {
  if (chainSeconds === null || !Number.isFinite(chainSeconds) || !(chainSeconds > 0) || !Number.isFinite(askedAtMs)) {
    return unreachable("the chain's own time did not come back with the reading");
  }
  const chainMs = chainSeconds * 1000;
  const behindMs = askedAtMs - chainMs;
  if (behindMs > CHAIN_BEHIND_MS) return unreachable(`the node is ${Math.round(behindMs / 1000)} seconds behind`);
  return { ok: true, observedAt: Math.min(askedAtMs, chainMs) };
}

/** Every one of Solana's own accounts for the chain's state is owned by this
 *  program. */
const SYSVAR_PROGRAM = "Sysvar1111111111111111111111111111111111111";

/**
 * Solana's clock, in seconds, from its account. The account is five eight-byte
 * fields (slot, the epoch's start time, the epoch, the leader schedule's
 * epoch, the time); the time is the last, at byte 32. Null when the account is
 * not there or is not the chain's own: a reading with no time of its own is
 * not used.
 */
export function clockSeconds(account: { owner: { toBase58(): string }; data: Buffer } | null): number | null {
  if (!account || account.owner.toBase58() !== SYSVAR_PROGRAM || account.data.length < 40) return null;
  const seconds = Number(account.data.readBigInt64LE(32));
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : null;
}

// ─────────────────────────── a registry stock ───────────────────────────

/** The chains a registry stock trades on, and `stockMarks` gives a mark for.
 *  The check fails if the registry ever lists a stock on another: an order
 *  placed on one could never be watched. */
export const MARKED_STOCK_CHAINS = ["solana", "base", "robinhood"] as const;
export type MarkedStockChain = (typeof MARKED_STOCK_CHAINS)[number];

function isMarkedStockChain(chain: string): chain is MarkedStockChain {
  return (MARKED_STOCK_CHAINS as readonly string[]).includes(chain);
}

/** At a slide, a stock's price is asked for afresh unless it is younger than
 *  this. (Otherwise a figure may be up to a minute old.) */
export const STOCK_FRESH_MS = 5_000;

/** How long one look waits on the market feed for its marks. */
export const STOCK_BUDGET_MS = 12_000;

export interface StockReaderDeps {
  now: () => number;
  /** The marks for these addresses on one chain (stockMarks): dollars per
   *  SHARE, how many shares one token stood for in that, and the time the feed
   *  was asked. A stock with no mark is simply not in the answer. */
  marks: (
    chain: MarkedStockChain,
    addresses: string[],
    opts?: { maxAgeMs?: number }
  ) => Promise<Map<string, { priceUsd: number; readAt: number; sharesPerToken: number }>>;
  /** The key `marks` files (chain, address) under (stockMarkKey). */
  markKey: (chain: string, address: string) => string;
  /** The registry's own spelling of this stock's address, or null when the
   *  address is not a registry stock (stockTokenFor). */
  registryAddress: (chain: string, address: string) => string | null;
  budgetMs?: number;
}

/**
 * The reader for registry stocks.
 *
 * ── THE UNIT ──
 * A mark is DOLLARS PER SHARE. A pool trades tokens, and one token can stand
 * for several shares (SanDisk's for eight), so stockPrices.ts has divided the
 * pool's price by that count already. The phone chart's own price for a stock
 * is the same function's answer (src/components/token/phone/useStockMark.ts
 * reads /api/stocks/mark), and a level is drawn on that chart. So an order's
 * level and this reading are in one unit, and NOTHING HERE RESCALES IT. The
 * count goes with the reading (`sharesPerToken`): a split changes it, and an
 * order is judged in its own shares by it (evaluate.ts `inShares`).
 *
 * ── ITS TIME IS WHEN THE FEED WAS ASKED ──
 * `stockMarks` keeps each answer for a minute, so calls fifteen seconds apart
 * come back with one answer of the feed. Each mark says when the feed was
 * asked for it (`readAt`), and that is the reading's time: one answer read
 * five times is one reading. The evaluator wants a stock's two sightings a
 * full minute apart (STOCK_CONFIRM_AFTER_MS), so a level is confirmed only by
 * two separate answers, whichever processes asked for them; one wrong answer
 * of the feed confirms nothing. (The feed itself trails the pool it reports
 * by a little, and says nothing of by how much.)
 *
 * At a slide the figure is asked for afresh (`fresh`): the owner is about to
 * act on it. Only limit buys exist on a stock (capability.ts), and the fill is
 * the rail's own quote.
 *
 * ── THE GAPS ──
 *  - An address that is not on the registry: "not-listed". Only an order on
 *    a stock that was taken off it since can meet this. It waits.
 *  - A stock that came back with no mark: "unreachable". Every stock on the
 *    registry has a price, so the feeds missed a beat, and the words for it
 *    are "Live price unavailable. Try again in a moment". An order already
 *    placed waits.
 *
 */
export function createStockReader(
  deps: StockReaderDeps
): (assets: readonly Pick<PricedAsset, "chain" | "address">[], opts?: { fresh?: boolean }) => Promise<Map<string, PriceRead>> {
  const budgetMs = deps.budgetMs ?? STOCK_BUDGET_MS;

  return async (assets, opts = {}) => {
    const out = new Map<string, PriceRead>();
    const need = new Map<MarkedStockChain, { key: string; address: string }[]>();

    for (const asset of assets) {
      const key = assetKey(asset);
      if (out.has(key)) continue;
      const address = isMarkedStockChain(asset.chain) ? deps.registryAddress(asset.chain, asset.address) : null;
      if (!isMarkedStockChain(asset.chain) || !address) {
        out.set(key, gap({ gap: "not-listed" }));
        continue;
      }
      const list = need.get(asset.chain);
      if (!list) need.set(asset.chain, [{ key, address }]);
      else if (!list.some((l) => l.key === key)) list.push({ key, address });
    }

    await Promise.all(
      [...need].map(async ([chain, list]) => {
        const got = await settleWithin(
          () => deps.marks(chain, list.map((l) => l.address), opts.fresh ? { maxAgeMs: STOCK_FRESH_MS } : undefined),
          budgetMs
        );
        const now = deps.now();
        for (const l of list) {
          if (!got.ok) {
            out.set(l.key, unreachable(`the market feed gave no answer (${got.kind})`));
            continue;
          }
          const mark = got.value.get(deps.markKey(chain, l.address));
          if (!mark || !isFigure(mark.priceUsd) || !isFigure(mark.sharesPerToken) || !Number.isFinite(mark.readAt)) {
            out.set(l.key, unreachable("the market feeds have no mark for this stock right now"));
            continue;
          }
          out.set(l.key, {
            ok: true,
            observation: {
              priceUsd: mark.priceUsd,
              observedAt: Math.min(mark.readAt, now),
              source: "stock-venue",
              sharesPerToken: mark.sharesPerToken,
            },
          });
        }
      })
    );
    return out;
  };
}

// ─────────────────────────── the three readers as one ───────────────────────────

/** About how long an answer is served again before the venue is read anew. */
export const READ_MEMO_MS = 3_000;
/** ... and a stock's own word on its shares, or that it could not be read. */
export const SHARES_MEMO_MS = 60_000;
/** How long that word is waited for. A slide and a new order wait on it. */
export const SHARES_BUDGET_MS = 4_000;

type BatchReader = (assets: readonly PricedAsset[], opts?: { fresh?: boolean }) => Promise<Map<string, PriceRead>>;

export interface PriceReaderParts {
  now: () => number;
  /** Sigma launches on Solana. */
  solanaLaunches: BatchReader;
  /** Sigma launches on Robinhood. */
  robinhoodLaunches: BatchReader;
  /** Registry stocks, on any chain. */
  stocks: BatchReader;
  /** How many shares one token of a registry stock stands for, read from the
   *  token itself; null where it does not say. */
  shares: (asset: PricedAsset) => Promise<number | null>;
  memoMs?: number;
  sharesBudgetMs?: number;
}

type Route = "solanaLaunches" | "robinhoodLaunches" | "stocks";
const ROUTES: readonly Route[] = ["solanaLaunches", "robinhoodLaunches", "stocks"];

/** Which reader an asset is for, or null when none is. */
function routeOf(asset: PricedAsset): Route | null {
  if (asset.assetKind === "stock") return "stocks";
  if (asset.assetKind === "launch") {
    if (asset.chain === "solana") return "solanaLaunches";
    if (asset.chain === "robinhood") return "robinhoodLaunches";
  }
  return null;
}

/** Everything that makes two orders' assets the same asset to READ. The map
 *  a read answers with is keyed by chain and address alone (assetKey); the
 *  network is part of which chain is asked, so it is part of this. */
function readIdentity(a: PricedAsset): string {
  return [a.assetKind, a.chain, a.evmChainId ?? "", a.cluster ?? "", a.address].join("|");
}

/**
 * One PriceReader out of the three.
 *
 * NEVER THROWS, and every asset asked for is in the answer: a reader that
 * threw, or left an asset out, marks those assets "unreachable"; a kind of
 * asset on a chain no reader is for is "no-market".
 *
 * ── THE SHORT MEMO ──
 * Every open page on a token asks the server to look every few seconds, and
 * the watcher looks too. Asked for an asset it was asked for less than
 * READ_MEMO_MS ago, this hands back the answer it is already getting (or
 * got): many askers at once cost one read of the chain, not one each. What is
 * kept is the read itself, so a second asker gets the SAME answer with its
 * ORIGINAL time. It is never stamped again: the evaluator tells two readings
 * apart by that time, and a second stamp on one reading would make it two.
 * A gap is kept the same few seconds, so a node that is refusing is not
 * asked again by every page at once.
 *
 * `fresh` is for a caller about to act on the figure (a slide): the memo is
 * passed over, and a stock's feed is asked again rather than its kept answer
 * used. What comes back is remembered like any other.
 *
 * ── A STOCK'S OWN WORD ON ITS SHARES ──
 * It is asked for only where a reading and an order differ by a split, which
 * is once in a stock's year, or for as long as this process cannot read the
 * chain. Then every look would ask, for every such order: so the answer is
 * kept for a minute, "it does not say" too.
 */
export function assemblePriceReader(parts: PriceReaderParts): PriceReader {
  const memoMs = parts.memoMs ?? READ_MEMO_MS;
  const memo = new Map<string, { at: number; read: Promise<PriceRead> }>();
  const counts = new Map<string, { at: number; count: Promise<number | null> }>();

  /** A reader's answer for a batch, as something that cannot reject. */
  const ask = (route: Route, assets: PricedAsset[], fresh: boolean): Promise<Settled<Map<string, PriceRead>>> =>
    new Promise((resolve) => {
      let started: Promise<Map<string, PriceRead>>;
      try {
        started = Promise.resolve(parts[route](assets, { fresh }));
      } catch (e) {
        resolve({ ok: false, why: "failed", kind: errorKind(e) });
        return;
      }
      started.then(
        (value) => resolve({ ok: true, value }),
        (e) => resolve({ ok: false, why: "failed", kind: errorKind(e) })
      );
    });

  return {
    async sharesPerToken(asset) {
      try {
        if (asset.assetKind !== "stock") return null;
        const id = readIdentity(asset);
        const now = parts.now();
        const kept = counts.get(id);
        if (kept && now >= kept.at && now - kept.at < SHARES_MEMO_MS) return await kept.count;
        const count = settleWithin(() => parts.shares(asset), parts.sharesBudgetMs ?? SHARES_BUDGET_MS).then((got) =>
          got.ok && isFigure(got.value) ? got.value : null
        );
        counts.set(id, { at: now, count });
        return await count;
      } catch {
        return null;
      }
    },

    async read(assets, opts = {}) {
      const out = new Map<string, PriceRead>();
      if (!Array.isArray(assets)) return out;
      try {
        const now = parts.now();
        for (const [id, kept] of memo) {
          const age = now - kept.at;
          if (!(age >= 0 && age < memoMs)) memo.delete(id);
        }

        // One asset per key. The same chain and address asked for on two
        // networks in one call cannot both be answered under one key, and
        // answering either would judge the other's orders against the wrong
        // chain: neither is priced.
        const wanted = new Map<string, { id: string; asset: PricedAsset }>();
        const clashing = new Set<string>();
        for (const asset of assets) {
          const key = assetKey(asset);
          const id = readIdentity(asset);
          const first = wanted.get(key);
          if (!first) wanted.set(key, { id, asset });
          else if (first.id !== id) clashing.add(key);
        }

        const waiting: { key: string; read: Promise<PriceRead> }[] = [];
        const unread: Record<Route, { key: string; id: string; asset: PricedAsset }[]> = {
          solanaLaunches: [],
          robinhoodLaunches: [],
          stocks: [],
        };
        for (const [key, { id, asset }] of wanted) {
          if (clashing.has(key)) {
            out.set(key, unreachable("one address was asked for on two networks at once"));
            continue;
          }
          const kept = opts.fresh ? undefined : memo.get(id);
          if (kept) {
            waiting.push({ key, read: kept.read });
            continue;
          }
          const route = routeOf(asset);
          if (!route) {
            out.set(key, gap({ gap: "no-market" }));
            continue;
          }
          unread[route].push({ key, id, asset });
        }

        for (const route of ROUTES) {
          const list = unread[route];
          if (list.length === 0) continue;
          const batch = ask(
            route,
            list.map((l) => l.asset),
            opts.fresh === true
          );
          for (const l of list) {
            // Made so that it cannot reject: it is kept, and handed to
            // askers who may never look at it.
            const read = batch.then((answer): PriceRead => {
              if (!answer.ok) return unreachable(`the price reader failed (${answer.kind})`);
              try {
                return answer.value.get(l.key) ?? unreachable("the price reader gave no answer for this asset");
              } catch (e) {
                return unreachable(`the price reader's answer could not be read (${errorKind(e)})`);
              }
            });
            memo.set(l.id, { at: now, read });
            waiting.push({ key: l.key, read });
          }
        }

        for (const w of waiting) out.set(w.key, await w.read);
      } catch (e) {
        // Nothing above is expected to throw. If something does, every asset
        // still without an answer has one: it could not be priced.
        for (const asset of assets) {
          try {
            const key = assetKey(asset);
            if (!out.has(key)) out.set(key, unreachable(`the price read failed (${errorKind(e)})`));
          } catch {
            // Not an asset at all: there is no key to answer under.
          }
        }
      }
      return out;
    },
  };
}

// ─────────────────────────── what an asset is ───────────────────────────

/** A chain's slug as the app writes it: lower-case letters, digits and
 *  dashes, and short. Anything else is not the name of a chain. */
const CHAIN_SLUG = /^[a-z0-9][a-z0-9-]{0,31}$/;

/**
 * An asset in its stored form, or null when the pair is not a chain and an
 * address. The stored form is what makes one asset ONE key: the watcher
 * groups orders by it, the one-take-profit-per-asset rule is counted on it,
 * and a second spelling of the same asset would be a second asset to both.
 *
 *  - The chain is trimmed and lower-cased, and must read as a slug.
 *  - "bnb" is kept as "bsc". The launch rows and the fixtures say "bnb"; the
 *    chain registry (src/lib/wallets/chains.ts) and the market feed say
 *    "bsc", and the token page itself turns the one into the other before it
 *    asks the feed for a chart (PhoneTokenPage.tsx, `marketChain`). Kept
 *    under the registry's word so the two spellings cannot become two keys.
 *  - An address with a ":" in it is refused. `chain:address` is how a ROW is
 *    named in other tables; it is not an address, and letting one through
 *    would file "solana:So1…" under the chain "solana" a second time.
 *  - On Solana the address must decode to a real 32-byte key and is kept
 *    exactly as written: base58 is case-significant, and two mints can
 *    differ by the case of one letter.
 *  - Everywhere else it must be a 0x address and is kept LOWER-CASED: the
 *    same contract is written in mixed case by one wallet and lower case by
 *    the next, and the launch rows keep theirs lower-cased. The all-zero
 *    address is refused: it is how "no address" is written, not a token.
 */
export function normalizeAsset(asset: OrderAsset | null | undefined): OrderAsset | null {
  if (!asset || typeof asset.chain !== "string" || typeof asset.address !== "string") return null;
  const named = asset.chain.trim().toLowerCase();
  const address = asset.address.trim();
  if (!CHAIN_SLUG.test(named)) return null;
  if (!address || address.length > 128 || address.includes(":")) return null;
  const chain = named === "bnb" ? "bsc" : named;
  if (chain === "solana") return isValidSolana(address) ? { chain, address } : null;
  if (!isValidEthereum(address)) return null;
  const lower = address.toLowerCase();
  return lower === ZERO_ADDRESS ? null : { chain, address: lower };
}

/** What the resolver reads of a launch's row. */
export interface LaunchRowView {
  chain: string;
  evmChainId: number | null;
  ticker: string;
  status: string;
  /** The row's pair is something other than its chain's own coin
   *  (isPairMarket over the row's `quoteAssetKey`). */
  paired: boolean;
  /** The account asking may buy it: it sells to anyone, or the account is on
   *  its list of buyers. */
  listed: boolean;
}

/** The networks this deployment is on, for the resolver. */
export interface AssetsHere {
  /** The Robinhood network in use (ACTIVE_EVM_CHAIN_ID). */
  evmChainId: number;
  /** The Solana cluster in use (SOLANA_NETWORK). */
  cluster: string;
}

/** What has no business in a line a person reads: control characters; format
 *  characters, which are not seen and can turn the text after them round (a
 *  ticker may hold one, and the order's level is printed after it); line and
 *  paragraph breaks; and the few letters that print as nothing at all. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u115f\u1160\u2800\u3164\uffa0]/gu;

/** A name to show for an asset: its ticker, cleaned and bounded, and never
 *  empty (an order with no name cannot be told from its neighbour in a bell
 *  line). Display only; the address is the asset. */
function labelFor(ticker: string | null | undefined, address: string): string {
  const clean = (ticker ?? "")
    .replace(UNSEEN, "")
    .trim()
    .slice(0, 32)
    .trim();
  if (clean) return clean;
  return address.length > 10 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address;
}

function launchState(status: string): "pending" | "live" | "graduated" | "failed" {
  if (status === "PENDING") return "pending";
  if (status === "LIVE") return "live";
  if (status === "GRADUATED") return "graduated";
  // FAILED, and anything this file has never heard of: not a market to place
  // an order on.
  return "failed";
}

/**
 * What an asset is, from the server's own records: the stock registry's
 * answer for it and the launch row at its address, both already looked up.
 * `asset` is in its stored form.
 *
 * THE ORDER MATTERS: A STOCK IS NEVER A LAUNCH. The registry is a fixed list
 * of exact addresses, written in the code. The launch table is rows, and a
 * row is written when someone starts to create a launch. Asked the other way
 * round, a row that ever came to sit at a stock's address would turn that
 * stock into "a launch that is not open" and no order could be placed on it;
 * asked this way round, nothing in a table can speak for an address the
 * registry already names.
 *
 * A launch counts only on the chain it was asked on, and a Robinhood launch
 * only on this deployment's network: the test network and the main one share
 * the table, and a row of the other network is an address with nothing
 * behind it here. A Solana row carries no cluster of its own, so it is given
 * this deployment's; if the mint does not exist on this cluster the price
 * read finds no market, and that is what refuses it.
 */
export function resolveFromRecords(
  asset: OrderAsset,
  stock: { chain: "solana" | "base" | "robinhood"; symbol: string; mayBuy: boolean } | null,
  launch: LaunchRowView | null,
  here: AssetsHere
): ResolvedAsset {
  if (stock) {
    return {
      kind: "stock",
      chain: stock.chain,
      address: asset.address,
      evmChainId: null,
      cluster: null,
      label: labelFor(stock.symbol, asset.address),
      mayBuy: stock.mayBuy,
    };
  }

  if (launch && launch.chain === asset.chain) {
    const label = labelFor(launch.ticker, asset.address);
    const state = launchState(launch.status);
    if (launch.chain === "robinhood") {
      if (launch.evmChainId !== here.evmChainId) return { kind: "wrong-network", chain: "robinhood", address: asset.address };
      return {
        kind: "launch",
        chain: "robinhood",
        address: asset.address,
        evmChainId: launch.evmChainId,
        cluster: null,
        label,
        state,
        // The row's word is the creator's own on this chain, and nobody has
        // held it against the curve. The chain is asked at the price read,
        // which refuses a market that really is paired (decideEvmLaunch).
        paired: false,
        mayBuy: launch.listed,
      };
    }
    if (launch.chain === "solana") {
      return {
        kind: "launch",
        chain: "solana",
        address: asset.address,
        evmChainId: null,
        cluster: here.cluster,
        label,
        state,
        paired: launch.paired,
        mayBuy: launch.listed,
      };
    }
    // A row on a chain the launchpad does not trade on: nothing fills an
    // order there.
  }

  return { kind: "outside", chain: asset.chain, address: asset.address };
}
