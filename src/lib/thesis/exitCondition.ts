// The thesis-market exit condition (founder, 2026-12-11):
//
//   "Every thesis market needs a target price field — the asset, above or
//    below, the exact level, and the deadline. That exit is what the oracle
//    checks at resolution to determine true or false. No free-text questions
//    for real-money markets; the condition has to be machine-readable or the
//    resolution can't run."
//
// One file for every rule the condition follows, loaded by Create Thesis (to
// draw the market section) and by POST /api/theses (to refuse a market that
// breaks one). Pure: no server import, no React, no network.
//
// THE MARKET (founder, later the same day): the author picks a side
// deliberately, and the side IS the direction ("Bullish or long means above
// the exit price; bearish or short means below"). The entry price comes from
// the trade that opened the flow; the exit price is the author's choice and
// the resolution target. The author's seed (an amount they choose, at least
// $100) is the opening YES liquidity, and the market opens at 50/50. So the
// market's YES is the author's thesis: the price at the deadline is at or
// past the exit price on the author's side.
//
// WHAT THE ORACLE READS. A market settles on the USD price of its asset at its
// deadline, compared with its exit price (the level): at or above it (ABOVE,
// stored GTE), or at or below it (BELOW, stored LTE). Where that price comes from depends on the
// asset, by IDENTITY, never by ticker (the scheme of the thesis price layer,
// src/lib/thesis/oracle on the local branch claude/thesis-oracle):
//
//   MAJOR  a Pyth feed id: the SOL and BTC feeds prediction-escrow's price
//          markets settle on. A thesis reaches one through a perp (BTC-PERP,
//          SOL-PERP).
//   SIGMA  a token launched on Sigma, by its mint (Solana) or its contract
//          address (Robinhood Chain): its own pool reserves price it.
//   STOCK  a registry stock token, by its mint or contract address, mapped to
//          the Chainlink feed that prices its share: one canonical price per
//          share, whichever chain the token settles on.
//
// Anything else (an NFT, a perp with no Pyth feed, a stock whose share no
// feed prices) can carry a thesis but not a market.
//
// The two tables below copy the oracle branch's (identity.ts) because that
// branch is not merged and nothing may load it at run time. When it merges,
// one of the two should import the other's tables; the thesis gate pins these
// rows until then.

import { inStockSession, nextStockSessionMinute, prevStockSessionMinute } from "./stockSession";
import type { ThesisAssetClass, ThesisStance } from "./types";

export type ThesisMarketCategory = "MAJOR" | "SIGMA" | "STOCK";
export type ThesisMarketDirection = "ABOVE" | "BELOW";

/* ── The window: ONE config, per category ─────────────────────────────── */

const MINUTE_MS = 60_000;
const DAY_SEC = 86_400;

/**
 * How long a market may run, from creation to its deadline. D1 sets five
 * minutes to thirty days; the thesis resolution spec narrows the floor per
 * price source (its decisions 4 and 5, accepted by the founder with the
 * spec's other defaults on 2026-12-11). If he overrides one, this table is
 * the whole change: the presets, the custom picker's range and the server's
 * check all read it:
 *
 *   MAJOR  5 minutes. Pyth prints every few hundred milliseconds.
 *   SIGMA  1 hour. A spot read of pool reserves can be sandwiched; the spec's
 *          evidence is an average over a window, and no pool-priced market is
 *          shorter than about an hour.
 *   STOCK  24 hours. The Chainlink Data Feeds write on a 0.5% move or every
 *          24 hours, so a shorter window can pass with no new round at all
 *          (shorter ones need Chainlink Data Streams). A stock deadline also
 *          falls inside the US session (./stockSession.ts), and its exit price
 *          sits at least STOCK_EXIT_MIN_DISTANCE from the last round.
 */
export const THESIS_MARKET_WINDOW: Readonly<Record<ThesisMarketCategory, { minSec: number; maxSec: number }>> = {
  MAJOR: { minSec: 5 * 60, maxSec: 30 * DAY_SEC },
  SIGMA: { minSec: 60 * 60, maxSec: 30 * DAY_SEC },
  STOCK: { minSec: DAY_SEC, maxSec: 30 * DAY_SEC },
};

/** A stock market's exit price is at least this far from the feed's last
 *  round, either way (0.5%, the feeds' deviation threshold): a closer one can
 *  settle on a print that missed a real crossing. */
export const STOCK_EXIT_MIN_DISTANCE = 0.005;

/**
 * When betting stops, before the deadline: the window over ten, at least 60
 * seconds and at most an hour. The accepted default (resolution spec,
 * decision 11, 2026-12-11) is "60 seconds before the deadline on 5-minute
 * markets, growing with duration"; the divisor and the one-hour cap are the
 * AMM spec's trading cutoff (its decision 3), which the founder has not
 * confirmed. A change to any of the three is a change here only.
 *
 *   5 minutes → 60 s · 1 hour → 6 minutes · 24 hours to 30 days → 1 hour
 */
export const THESIS_BETTING_CLOSE = { windowDivisor: 10, minSec: 60, maxSec: 60 * 60 } as const;

/** Seconds before the deadline that betting stops, for a market whose window
 *  (creation to deadline) is `windowSec`. */
export function bettingCloseLeadSec(windowSec: number): number {
  const { windowDivisor, minSec, maxSec } = THESIS_BETTING_CLOSE;
  return Math.min(maxSec, Math.max(minSec, Math.floor(windowSec / windowDivisor)));
}

/* ── Real money or play money: ONE config, per category ──────────────────── */

/**
 * Which markets may take real money (resolution spec, accepted 2026-12-11:
 * "Real money only on allowlisted on-chain sources. Everything else is
 * labelled play-money."):
 *
 *   MAJOR  only while the Pyth plan is active. The founder deferred the paid
 *          plan the same day: "majors stay display-only until that
 *          subscription is active, no code changes needed when it flips on".
 *          The server reads whether PYTH_API_KEY is set (the spec's one name
 *          for the key; ./moneyMode.ts), so setting it is the whole switch.
 *   SIGMA  play money until the DEX and the launchpad record a price history
 *          the escrow can read (decision 4). EVM Sigma tokens have no
 *          on-chain path yet either.
 *   STOCK  real money: Chainlink, read by the EVM stock escrow (decision 5).
 *
 * A play-money market is created and shown like any other and recorded with
 * moneyMode PLAY; Create Thesis labels it. Only a REAL row may ever be opened
 * with real money.
 */
export type ThesisMoneyMode = "REAL" | "PLAY";
export const THESIS_MARKET_MONEY: Readonly<Record<ThesisMarketCategory, ThesisMoneyMode | "WITH_PYTH_PLAN">> = {
  MAJOR: "WITH_PYTH_PLAN",
  SIGMA: "PLAY",
  STOCK: "REAL",
};

/** A category's money mode, given whether the Pyth plan is active (a server
 *  fact, ./moneyMode.ts; a page that has not heard from the server passes
 *  false, so it never promises real money the server would not take). */
export function moneyModeFor(category: ThesisMarketCategory, pythPlanActive: boolean): ThesisMoneyMode {
  const rule = THESIS_MARKET_MONEY[category];
  if (rule === "WITH_PYTH_PLAN") return pythPlanActive ? "REAL" : "PLAY";
  return rule;
}

/** The expiry presets the boards draw (24 hours, 7 days, 30 days). A custom
 *  date and time is the fourth choice. */
export const THESIS_EXPIRY_PRESETS = [
  { key: "24h", label: "24h", sec: DAY_SEC },
  { key: "7d", label: "7d", sec: 7 * DAY_SEC },
  { key: "30d", label: "30d", sec: 30 * DAY_SEC },
] as const;
export type ThesisExpiryPreset = (typeof THESIS_EXPIRY_PRESETS)[number]["key"];

/** A preset is sent as its name and the server dates it by its own clock, so
 *  a client clock running ahead can never push "30d" past thirty days. A
 *  custom deadline is sent as an absolute time. */
export type ThesisExpiry = { preset: ThesisExpiryPreset } | { at: string };

/* ── The level ────────────────────────────────────────────────────────── */

/**
 * Decimals a level may carry, per category. Majors and stocks settle at six
 * decimals: prediction-escrow stores a level as `threshold_e6`, and
 * PredictionMarket.thresholdUsd is DECIMAL(20,6). A Sigma token trades far
 * below a cent (a fresh Solana launch is about $0.0000056), so its level keeps
 * twelve decimals, the precision of the thesis's own Entry and Target
 * (DECIMAL(20,12)). threshold_e6 cannot hold those: the escrow's Sigma path
 * has to carry twelve.
 */
export const LEVEL_DECIMALS: Readonly<Record<ThesisMarketCategory, number>> = { MAJOR: 6, SIGMA: 12, STOCK: 6 };

/** The largest level: the eight whole digits DECIMAL(20,12) holds (the same
 *  cap as a thesis's Target, math.ts MAX_TARGET_USD). */
export const MAX_LEVEL_USD = 99_999_999;

/**
 * When the server holds the asset's current price, a level more than this
 * many times above it, or this many times below it, is refused as a slip (a
 * market cap typed for a price, a decimal point lost), not a view on the
 * price. Wide enough that no real thirty-day view is refused.
 */
export const LEVEL_PRICE_BAND = 10_000;

/* ── Identity → price source ──────────────────────────────────────────── */

/** The Pyth feeds a major's market settles on, by venue coin (oracle branch:
 *  identity.ts MAJOR_PYTH_FEEDS; src/app/api/perps/theses/route.ts links the
 *  same two). */
export const MAJOR_PYTH_FEEDS: Readonly<Record<string, string>> = {
  SOL: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
  BTC: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
};

/**
 * Registry stock token → the share its market settles on and the Chainlink
 * feed (Ethereum mainnet proxy, lowercased) that prices it: the five equity
 * feeds of src/features/max-ai/macro/chainlink.ts FEEDS. Keyed by exact
 * identity (Solana base58 verbatim, EVM lowercased), as the oracle branch's
 * STOCK_UNDERLYING_BY_TOKEN is. `share` is display only: the headline says
 * "NVDA", the market carries the feed.
 */
export const STOCK_FEEDS_BY_TOKEN: Readonly<Record<string, { share: string; feed: `0x${string}` }>> = {
  "solana:XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W": { share: "SPY", feed: "0x25efba0d9b115d233cfa849f16ba743e8ffba2a1" }, // SPYX · xStocks
  "solana:Xs8S1uUs1zvS2p7iwtsG3b6fkhpvmwz4GYU3gWAmWHZ": { share: "QQQ", feed: "0xa1d955b4e582c784583df7071b8a3fb6d4bcac42" }, // QQQX · xStocks
  "solana:Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh": { share: "NVDA", feed: "0x2c47b8cd75c818969b398911b70c633e280552d4" }, // NVDAX · xStocks
  "solana:XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN": { share: "GOOGL", feed: "0x4720bcc6f940d709d7e2f510936e611db07c240e" }, // GOOGLX · xStocks
  "solana:XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB": { share: "TSLA", feed: "0xb204328559e17f84ee7a285036aa0d47124f85d5" }, // TSLAX · xStocks
  "base:0xb20000000000000000000078ee7ce2fe4908108c": { share: "NVDA", feed: "0x2c47b8cd75c818969b398911b70c633e280552d4" }, // NVDAc · Coinbase
  "base:0xb2000000000000000000002d0ba3164cc74f58b7": { share: "GOOGL", feed: "0x4720bcc6f940d709d7e2f510936e611db07c240e" }, // GOOGLc · Coinbase
};

/** What a market settles on, as stored with it. */
export interface ThesisMarketSource {
  category: ThesisMarketCategory;
  /**
   * The reference the oracle reads, never a ticker:
   *   MAJOR  the Pyth feed id (64 hex)
   *   SIGMA  "solana:<mint>" or "robinhood:<0x… lowercased>"
   *   STOCK  "ethereum:<Chainlink feed proxy, lowercased>"
   */
  ref: string;
  /** MAJOR only: the same feed id, for PredictionMarket.pythFeedId. */
  pythFeedId: string | null;
  /** What the headline calls the asset: "BTC", "$GRAIN", "NVDA". Display only. */
  label: string;
}

export type ThesisMarketSourceResult = { ok: true; source: ThesisMarketSource } | { ok: false; code: "NO_PRICE_SOURCE" };

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const NO_SOURCE = { ok: false, code: "NO_PRICE_SOURCE" } as const;

/** The registry key form for a stock: "solana:<mint>" verbatim, "<chain>:<0x… lowercased>". */
function stockKey(key: string): string | null {
  const i = key.indexOf(":");
  if (i < 1) return null;
  const chain = key.slice(0, i);
  const address = key.slice(i + 1);
  return chain === "solana" ? `solana:${address}` : `${chain}:${address.toLowerCase()}`;
}

/**
 * The price source a thesis's asset gives its market, from the asset's class,
 * key and chain alone (the thesis's own `asset`). The server has already
 * checked that a MEME key is a live Sigma launch before it asks.
 */
export function thesisMarketSource(asset: {
  assetClass: ThesisAssetClass;
  key: string;
  chain: string | null;
  ticker: string;
}): ThesisMarketSourceResult {
  const key = asset.key.trim();
  if (!key) return NO_SOURCE;
  switch (asset.assetClass) {
    case "PERP": {
      const coin = key.toUpperCase();
      const feed = MAJOR_PYTH_FEEDS[coin];
      return feed ? { ok: true, source: { category: "MAJOR", ref: feed, pythFeedId: feed, label: coin } } : NO_SOURCE;
    }
    case "STOCK": {
      const k = stockKey(key);
      const row = k ? STOCK_FEEDS_BY_TOKEN[k] : undefined;
      return row
        ? { ok: true, source: { category: "STOCK", ref: `ethereum:${row.feed}`, pythFeedId: null, label: row.share } }
        : NO_SOURCE;
    }
    case "MEME": {
      if (asset.chain === "solana" && !key.includes(":")) {
        return { ok: true, source: { category: "SIGMA", ref: `solana:${key}`, pythFeedId: null, label: asset.ticker } };
      }
      if (asset.chain === "robinhood" && EVM_ADDRESS.test(key)) {
        return {
          ok: true,
          source: { category: "SIGMA", ref: `robinhood:${key.toLowerCase()}`, pythFeedId: null, label: asset.ticker },
        };
      }
      return NO_SOURCE;
    }
    default:
      return NO_SOURCE;
  }
}

/* ── Parsing and checking ─────────────────────────────────────────────── */

/** "105,000", "$105000.50", " 0.000012 " → "105000", "105000.50", "0.000012".
 *  Null when it is not a plain decimal: digits, at most one point. */
export function normalizeLevel(raw: string): string | null {
  const t = raw.replace(/[$,\s]/g, "");
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  let [whole, frac = ""] = t.split(".");
  whole = whole.replace(/^0+(?=\d)/, "") || "0";
  frac = frac.replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}

export type LevelProblem = "LEVEL_FORMAT" | "LEVEL_NOT_POSITIVE" | "LEVEL_TOO_LARGE" | "LEVEL_TOO_PRECISE";

/** Why a normalized level cannot carry a market of this category, or null. */
export function levelProblem(level: string | null, category: ThesisMarketCategory): LevelProblem | null {
  if (level == null || !/^\d+(\.\d+)?$/.test(level)) return "LEVEL_FORMAT";
  const n = Number(level);
  if (!Number.isFinite(n) || n <= 0) return "LEVEL_NOT_POSITIVE";
  if (n > MAX_LEVEL_USD) return "LEVEL_TOO_LARGE";
  if ((level.split(".")[1]?.length ?? 0) > LEVEL_DECIMALS[category]) return "LEVEL_TOO_PRECISE";
  return null;
}

/** A level the server's current price says is a slip, or null. No price: null. */
export function levelBandProblem(level: string, priceUsd: number | null): "LEVEL_FAR_FROM_PRICE" | null {
  if (priceUsd == null || !Number.isFinite(priceUsd) || priceUsd <= 0) return null;
  const ratio = Number(level) / priceUsd;
  return ratio > LEVEL_PRICE_BAND || ratio < 1 / LEVEL_PRICE_BAND ? "LEVEL_FAR_FROM_PRICE" : null;
}

const floorMinute = (ms: number) => Math.floor(ms / MINUTE_MS) * MINUTE_MS;

/**
 * The deadline an expiry names, on the whole minute (the headline prints
 * minutes, so the stored time is exactly the one it shows). Null when it
 * names none. A preset is dated from `nowMs`; for a STOCK it then moves to
 * the first minute of the US session at or after that moment, or, when that
 * would pass the window's end, the last session minute before it. A custom
 * time is taken as given (windowProblem says when it is outside the session).
 */
export function deadlineFor(expiry: ThesisExpiry, nowMs: number, category?: ThesisMarketCategory): number | null {
  let at: number;
  if ("preset" in expiry) {
    const p = THESIS_EXPIRY_PRESETS.find((x) => x.key === expiry.preset);
    if (!p) return null;
    at = floorMinute(nowMs + p.sec * 1000);
    if (category === "STOCK") {
      const end = nowMs + THESIS_MARKET_WINDOW.STOCK.maxSec * 1000;
      const next = nextStockSessionMinute(at);
      return next != null && next <= end ? next : prevStockSessionMinute(Math.min(at, end));
    }
    return at;
  }
  if (typeof expiry.at !== "string" || expiry.at.length > 40) return null;
  at = Date.parse(expiry.at);
  return Number.isFinite(at) ? floorMinute(at) : null;
}

export type WindowProblem = "DEADLINE_TOO_SOON" | "DEADLINE_TOO_FAR" | "DEADLINE_OUTSIDE_SESSION";

/**
 * Why a deadline is outside its category's window, or null. The window is
 * measured on the minute grid deadlines live on: a deadline meets the floor
 * when it is no earlier than the floor's own minute, so the 24h preset meets
 * a 24-hour floor. A stock deadline must also fall inside the US session.
 */
export function windowProblem(deadlineMs: number, nowMs: number, category: ThesisMarketCategory): WindowProblem | null {
  const w = THESIS_MARKET_WINDOW[category];
  if (deadlineMs < floorMinute(nowMs + w.minSec * 1000)) return "DEADLINE_TOO_SOON";
  if (deadlineMs > nowMs + w.maxSec * 1000) return "DEADLINE_TOO_FAR";
  if (category === "STOCK" && !inStockSession(deadlineMs)) return "DEADLINE_OUTSIDE_SESSION";
  return null;
}

/** The presets a category's window allows: 24h, 7d and 30d in every
 *  category today; a preset shorter than a raised floor drops out. */
export function presetsFor(category: ThesisMarketCategory): readonly (typeof THESIS_EXPIRY_PRESETS)[number][] {
  const w = THESIS_MARKET_WINDOW[category];
  return THESIS_EXPIRY_PRESETS.filter((p) => p.sec >= w.minSec && p.sec <= w.maxSec);
}

/** A stock exit price closer than STOCK_EXIT_MIN_DISTANCE to the last round,
 *  or the last round unknown (it is read on the server; no round, no stock
 *  market). Null when it is far enough. */
export function stockExitProblem(level: string, lastRoundUsd: number | null): "STOCK_PRICE_UNAVAILABLE" | "EXIT_TOO_CLOSE" | null {
  if (lastRoundUsd == null || !Number.isFinite(lastRoundUsd) || lastRoundUsd <= 0) return "STOCK_PRICE_UNAVAILABLE";
  // "At least" 0.5%: exactly 0.5% away passes, whatever the float rounding
  // of the division (201 / 200 − 1 is 0.004999…).
  const distance = Math.abs(Number(level) - lastRoundUsd) / lastRoundUsd;
  return distance < STOCK_EXIT_MIN_DISTANCE - 1e-12 ? "EXIT_TOO_CLOSE" : null;
}

/* ── The headline ─────────────────────────────────────────────────────── */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Dec 18, 2026, 14:00 UTC": built by hand, so the server that stores the
 *  headline and the modal that previews it print the same characters. */
export function fmtDeadlineUtc(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}, ${hh}:${mm} UTC`;
}

/** The exact level in dollars: "105000" → "$105,000", "105000.5" → "$105,000.50",
 *  "0.000012" → "$0.000012". Never rounded: it is the level the oracle checks. */
export function fmtLevelUsd(level: string): string {
  const [whole, frac = ""] = level.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (!frac) return `$${grouped}`;
  return `$${grouped}.${frac.length < 2 ? frac.padEnd(2, "0") : frac}`;
}

/** The market's headline, generated from its condition (no free text):
 *  "BTC above $105,000 by Dec 18, 2026, 14:00 UTC". */
export function thesisMarketHeadline(c: {
  label: string;
  direction: ThesisMarketDirection;
  level: string;
  deadlineMs: number;
}): string {
  return `${c.label} ${c.direction === "ABOVE" ? "above" : "below"} ${fmtLevelUsd(c.level)} by ${fmtDeadlineUtc(c.deadlineMs)}`;
}

/* ── The side, the seed and the opening odds (founder, 2026-12-11) ────── */

/**
 * The author's side IS the market's direction: "Bullish or long means above
 * the exit price; bearish or short means below." There is no separate above /
 * below choice, so the two can never disagree. The author's side is the
 * market's YES.
 */
export function directionForStance(stance: ThesisStance): ThesisMarketDirection {
  return stance === "LONG" ? "ABOVE" : "BELOW";
}

/**
 * The author's seed, in USD (the display; the escrow holds USDC): an amount
 * the author chooses, at least THESIS_SEED_MIN_USD ("Approve the
 * hundred-dollar author seed"), with THESIS_SEED_SUGGESTED_USD the example
 * the field shows ("seeded with their chosen amount like a thousand
 * dollars"). It is the market's opening YES liquidity: the market opens at
 * THESIS_MARKET_OPENING_YES and other traders buy NO against it. The deposit,
 * and how the escrow prices shares against it, belong to the escrow.
 */
export const THESIS_SEED_MIN_USD = 100;
export const THESIS_SEED_SUGGESTED_USD = 1_000;
/** A slip guard, not a policy: a seed above this is refused as a typo. */
export const THESIS_SEED_MAX_USD = 1_000_000;
/** Dollars and cents. */
export const SEED_DECIMALS = 2;
/** The YES price a market opens at: fifty-fifty. */
export const THESIS_MARKET_OPENING_YES = 0.5;

export type SeedProblem = "SEED_FORMAT" | "SEED_TOO_SMALL" | "SEED_TOO_LARGE" | "SEED_TOO_PRECISE";

/** Why a normalized seed cannot open a market, or null. */
export function seedProblem(seed: string | null): SeedProblem | null {
  if (seed == null || !/^\d+(\.\d+)?$/.test(seed)) return "SEED_FORMAT";
  if ((seed.split(".")[1]?.length ?? 0) > SEED_DECIMALS) return "SEED_TOO_PRECISE";
  const n = Number(seed);
  if (!Number.isFinite(n) || n < THESIS_SEED_MIN_USD) return "SEED_TOO_SMALL";
  if (n > THESIS_SEED_MAX_USD) return "SEED_TOO_LARGE";
  return null;
}

/** "$100", "$1,000", "$1,000,000": a whole-dollar config figure in copy. */
const dollars = (n: number) => `$${n.toLocaleString("en-US")}`;

export function seedProblemCopy(p: SeedProblem): string {
  switch (p) {
    case "SEED_FORMAT":
    case "SEED_TOO_SMALL":
      return `The seed is at least ${dollars(THESIS_SEED_MIN_USD)}.`;
    case "SEED_TOO_LARGE":
      return `The seed can be at most ${dollars(THESIS_SEED_MAX_USD)}.`;
    case "SEED_TOO_PRECISE":
      return "The seed is in dollars and cents.";
  }
}

/* ── The whole check, as the server runs it ───────────────────────────── */

/** What POST /api/theses is sent for a market. The asset and the side are
 *  the thesis's own (its `asset` and its `stance`). */
export interface ThesisMarketInput {
  /** The exit price in USD, the resolution target, as a decimal string so
   *  it is stored exactly as typed. */
  exitUsd: string;
  expiry: ThesisExpiry;
  /** The author's seed in USD, a decimal string (dollars and cents). */
  seedUsd: string;
  /** The source the modal showed. The server derives its own and refuses a
   *  market whose two differ, so what was shown is what settles. */
  source: { category: ThesisMarketCategory; ref: string };
}

/** A condition that passed every check: what the market row stores. */
export interface ThesisExitCondition {
  source: ThesisMarketSource;
  /** The author's side; the market's YES. */
  stance: ThesisStance;
  direction: ThesisMarketDirection;
  comparator: "GTE" | "LTE";
  /** The exit price: a normalized decimal string, at most
   *  LEVEL_DECIMALS[category] decimals. */
  level: string;
  deadlineMs: number;
  windowSec: number;
  /** When betting stops: the deadline less bettingCloseLeadSec(windowSec). */
  closesAtMs: number;
  /** The author's seed in USD, normalized (dollars and cents). */
  seedUsd: string;
  headline: string;
}

export type ExitConditionResult =
  | { ok: true; condition: ThesisExitCondition }
  | { ok: false; code: string; detail: string };

const WINDOW_COPY: Record<WindowProblem, (c: ThesisMarketCategory) => string> = {
  DEADLINE_TOO_SOON: (c) => `A market runs at least ${minutesLabel(THESIS_MARKET_WINDOW[c].minSec)}.`,
  DEADLINE_TOO_FAR: (c) => `A market runs at most ${daysLabel(THESIS_MARKET_WINDOW[c].maxSec)}.`,
  DEADLINE_OUTSIDE_SESSION: () =>
    "A stock market ends during US market hours: 9:45 a.m. to 4 p.m. New York time on trading days (1 p.m. on half days).",
};

function minutesLabel(sec: number): string {
  if (sec === DAY_SEC) return "24 hours";
  if (sec % DAY_SEC === 0) return daysLabel(sec);
  if (sec % 3600 === 0) return `${sec / 3600} ${sec === 3600 ? "hour" : "hours"}`;
  return `${Math.round(sec / 60)} minutes`;
}

function daysLabel(sec: number): string {
  const d = sec / DAY_SEC;
  return `${d} ${d === 1 ? "day" : "days"}`;
}

/** The detail each exit-price problem answers with (the modal toasts it). */
export function levelProblemCopy(p: LevelProblem | "LEVEL_FAR_FROM_PRICE", category: ThesisMarketCategory): string {
  switch (p) {
    case "LEVEL_FORMAT":
    case "LEVEL_NOT_POSITIVE":
      return "The exit price must be above $0.";
    case "LEVEL_TOO_LARGE":
      return "The exit price can be at most $99,999,999.";
    case "LEVEL_TOO_PRECISE":
      return `This exit price takes at most ${LEVEL_DECIMALS[category]} decimals.`;
    case "LEVEL_FAR_FROM_PRICE":
      return "That exit price is too far from the current price.";
  }
}

export function windowProblemCopy(p: WindowProblem, category: ThesisMarketCategory): string {
  return WINDOW_COPY[p](category);
}

/**
 * Every check a market must pass, in order: the asset has a price source (and
 * it is the one the modal showed), the side is set, the exit price is a
 * positive price inside its bounds, the deadline is inside the category's
 * window, the seed is at least the minimum. The side is the thesis's own
 * stance. `priceUsd` is the server's own current price, or null.
 */
export function checkExitCondition(args: {
  input: ThesisMarketInput;
  stance: ThesisStance;
  source: ThesisMarketSourceResult;
  nowMs: number;
  priceUsd: number | null;
  /** STOCK only: the settlement feed's last round, read on the server. */
  lastRoundUsd?: number | null;
}): ExitConditionResult {
  const { input, nowMs, stance } = args;
  if (!args.source.ok) {
    return {
      ok: false,
      code: "NO_PRICE_SOURCE",
      detail: "A market needs a price feed: BTC, SOL, tokens launched on Sigma, or a stock an oracle feed prices.",
    };
  }
  const source = args.source.source;
  if (input.source.category !== source.category || input.source.ref !== source.ref) {
    return {
      ok: false,
      code: "PRICE_SOURCE_MISMATCH",
      detail: "This market's price source has changed. Close Create Thesis and try again.",
    };
  }
  if (stance !== "LONG" && stance !== "SHORT") {
    return { ok: false, code: "SIDE_REQUIRED", detail: "Pick your side." };
  }
  const level = normalizeLevel(typeof input.exitUsd === "string" ? input.exitUsd : "");
  const lp = levelProblem(level, source.category);
  if (lp || level == null) {
    return { ok: false, code: lp ?? "LEVEL_FORMAT", detail: levelProblemCopy(lp ?? "LEVEL_FORMAT", source.category) };
  }
  const band = levelBandProblem(level, args.priceUsd);
  if (band) return { ok: false, code: band, detail: levelProblemCopy(band, source.category) };
  if (source.category === "STOCK") {
    const sp = stockExitProblem(level, args.lastRoundUsd ?? null);
    if (sp === "STOCK_PRICE_UNAVAILABLE") {
      return { ok: false, code: sp, detail: `The ${source.label} price could not be read. Try again in a moment.` };
    }
    if (sp === "EXIT_TOO_CLOSE") {
      return {
        ok: false,
        code: sp,
        detail: `A ${source.label} exit price must be at least ${STOCK_EXIT_MIN_DISTANCE * 100}% from its current price.`,
      };
    }
  }
  const deadlineMs = deadlineFor(input.expiry, nowMs, source.category);
  if (deadlineMs == null) return { ok: false, code: "DEADLINE_REQUIRED", detail: "Pick when the market ends." };
  const wp = windowProblem(deadlineMs, nowMs, source.category);
  if (wp) return { ok: false, code: wp, detail: windowProblemCopy(wp, source.category) };
  const seed = normalizeLevel(typeof input.seedUsd === "string" ? input.seedUsd : "");
  const sp = seedProblem(seed);
  if (sp || seed == null) return { ok: false, code: sp ?? "SEED_FORMAT", detail: seedProblemCopy(sp ?? "SEED_FORMAT") };
  const direction = directionForStance(stance);
  const windowSec = Math.round((deadlineMs - nowMs) / 1000);
  return {
    ok: true,
    condition: {
      source,
      stance,
      direction,
      comparator: direction === "ABOVE" ? "GTE" : "LTE",
      level,
      deadlineMs,
      windowSec,
      closesAtMs: deadlineMs - bettingCloseLeadSec(windowSec) * 1000,
      seedUsd: seed,
      headline: thesisMarketHeadline({ label: source.label, direction, level, deadlineMs }),
    },
  };
}
