// Server-only builder of the PREDICTION-MARKET BOARD for the Confidence score
// on the Perps tab (founder, 2026-11-28): every open crypto and tech market on
// Polymarket (and on Kalshi, behind a server switch, see TERMS), filtered to
// the trader's Confidence timeframe with a STRICT resolution cutoff, and read
// into the traded coin through the realised correlation of each market's
// asset with it. A Bitcoin trade reads the whole crypto complex (ETH, SOL,
// XRP, DOGE, BNB, HYPE, ZEC …), an NVDA trade the tech names and the
// indices, each weighted by how closely that asset has moved with the coin.
//
// It must never throw out of getPredictionBoard (a failure is an empty board
// plus a short line in `errors`, never upstream text), never send a key, a
// cookie, a wallet or any user data, never put input into a URL (the traded
// coin only travels in a JSON body to Hyperliquid's info endpoint, and only
// after isBoardCoin), never invent a probability or a change the venue did
// not send, and never read a direction except by the rules in readDirection.
//
// ── What was verified, with curl, on 2026-11-29 (00:10–00:30 UTC) ──────
// POLYMARKET (keyless). Discovery: GET gamma-api /events/keyset, pages of at
//   most 100, next page via `after_cursor`. Verified on that route:
//   repeated `tag_id` is an OR (spx 5 + spy 6 events = 11), repeated
//   `exclude_tag_id` drops every tagged event, a comma list is 422. Gamma
//   is CDN-cached up to 300 s, so its prices are only used to pick a strike
//   when no spot is known; live odds come from the CLOB:
//   POST clob /prices [{token_id, side:"BUY"|"SELL"}] → {token:{BUY,SELL}},
//   BUY = best bid, SELL = best ask (checked against /midpoints: 0.42 / 0.45
//   ↔ 0.435). A one-sided book answers BUY "0" or SELL "1"; its /midpoints
//   mid is fake (0.39, 0.495, 0.61 on the thin 8 PM BTC ladder), which is
//   why the book itself is read and guarded (usableBook).
//   The scan is four kinds of listing, all closed=false, end_date_min=now,
//   order=endDate ascending:
//   • crypto: tag 21, excluding up-or-down 102127 (read per band below),
//     hit-price 102134 (touch ladders: 10.5 MB of the 14 MB) and neg-risk
//     102517 (range ladders), to 180 days out: 168 events in 2 pages.
//   • equities: tags equities 102676 + stocks 604 + spx 102683 + spy 104166
//     (one OR listing), same exclusions: 142 events in 2 pages. Every single-
//     stock tag (nvda 100266, tsla 102677, meta 101647, qqq 104165, nasdaq
//     105529) was checked against it: their only events outside it are
//     earnings / product markets with no price. finance-updown 104152 adds
//     only FX and commodity up/downs, and tech 1401 only AI-lab and outage
//     markets, so neither is read.
//   • up/down bands: one listing per duration tag — 5M 102892, 15M 102467,
//     1H 102175, 4h 102531, daily 102281 — ending within that duration plus
//     the discovery TTL: exactly the current window per coin and the next
//     one (5m: 16 events; 15m 8; 1h 7 + the hourly strike ladders; 4h 8;
//     daily 7 + other daily markets).
//   Up/down markets: outcomes "[\"Up\", \"Down\"]" (JSON text), clobTokenIds
//   JSON text with the Up token at Up's index, eventStartTime → endDate is
//   the window; windows are pre-created about a day ahead and sit near 0.5
//   until they open, so only the window with eventStartTime ≤ now < endDate
//   is read. A live window's own volume24hr is window-to-date (a minute-old
//   BTC 5m window showed $20), not the research's "null"; the event's
//   series[0].volume24hr is the recurring market's 24-hour volume (BTC 5m
//   $8.5M, BTC 4h $85k, ZEC 15m $279) and is the figure read. Strike ladders ("<coin>-above-on-…", "<tkr>-close-above-on-…",
//   "<tkr>-closes-above-on-…", "<tkr>-above-in-<month>"): Yes/No markets,
//   the strike in groupItemTitle ("58,000", "$145"), the day change of the
//   Yes price in oneDayPriceChange (a fraction; absent on young strikes).
// HYPERLIQUID mainnet info (keyless, POST): allMids (main venue) and
//   allMids {dex:"xyz"} give spot (BTC 59249.5, xyz:NVDA 148.15, xyz:SP500
//   7286, xyz:XYZ100 26644); candleSnapshot interval "1d" gives 66 daily
//   candles for 65 days (t at 00:00 UTC, stocks included at weekends). An
//   unknown coin is HTTP 500 "null" (xyz:ABNB). No Dow market is listed on
//   any builder venue (xyz, flx, km, cash, mkts …).
// KALSHI is NOT verified here: no request was made to any Kalshi host while
//   building this. Its shapes are the research's (2026-11-28, 23:39 UTC),
//   pinned by fixtures in predictionBoard.check.ts: GET /markets with
//   series_ticker, min_close_ts/max_close_ts (no status param; `status`
//   'active' kept here), cursor paging (empty = done), limit ≤ 1000; prices
//   are decimal-dollar STRINGS (yes_bid_dollars, previous_yes_bid_dollars …),
//   sizes contract-count strings (volume_24h_fp); strike_type greater /
//   greater_or_equal / less / less_or_equal / between / custom (KXDOGED puts
//   the strike in custom_strike.floor_strike, a string); ?tickers=A,B reads
//   several markets at once. Kalshi has no 5-minute and no single-stock
//   price markets.
// RATE LIMITS. Gamma /events 500 / 10 s, CLOB /prices 500 / 10 s, HL 1,200
//   weight / minute / IP. One discovery is 9–14 Gamma requests every 2.5
//   minutes; prices one CLOB request a minute; spot two HL reads a minute;
//   candles one read per coin every 6 hours.
// TERMS. Polymarket ToS §4.2 restricts "Capital Market Clients" (the list
//   includes fintech companies) and data distributors from using its data,
//   via API or derived, without a written agreement. polymarket.ts already
//   reads Polymarket for this product; that is a founder / legal call and is
//   NOT settled here. Kalshi's Developer Agreement v1.1 makes any API access
//   binding acceptance (§1), limits use to a member's own trading (§3) and
//   bars sharing its data with third parties without written authorisation
//   (§3.1). So Kalshi is OFF unless the SERVER env MAX_AI_KALSHI is exactly
//   "on" (never a NEXT_PUBLIC flag); off, this module sends nothing to any
//   Kalshi host and the board is Polymarket-only.
//
// Self-check (fixtures only, no network):
//   NODE_OPTIONS=--conditions=react-server npx tsx src/features/max-ai/macro/predictionBoard.check.ts
import "server-only";
import { HL_MAINNET_INFO_URL } from "@/features/perps/config";
import { BUILDER_NAMES, CRYPTO_NAMES, baseSymbol, tickerOf } from "@/features/perps/marketNames";
import { TF_HORIZON, isConfidenceTf, type ConfidenceTf } from "../confidence/timeframes";
import type { BoardMarket, PredictionBoard } from "../confidence/types";

// ── Hosts (constants: nothing from a caller reaches them) ──────────────────

export const GAMMA_EVENTS_URL = "https://gamma-api.polymarket.com/events/keyset";
export const CLOB_PRICES_URL = "https://clob.polymarket.com/prices";
const POLY_EVENT_PAGE = "https://polymarket.com/event/";
export const KALSHI_MARKETS_URL = "https://external-api.kalshi.com/trade-api/v2/markets";
const KALSHI_PAGE = "https://kalshi.com/markets/";
/** Every Kalshi host. With MAX_AI_KALSHI off none of them is ever asked
 *  (pinned by the check). */
export const KALSHI_HOSTS: readonly string[] = ["external-api.kalshi.com", "api.elections.kalshi.com", "kalshi.com"];

// A plain agent with no project or contact details in it. Gamma refuses
// limit > 50 without gzip (406 gzip_required).
const HEADERS = {
  accept: "application/json",
  "accept-encoding": "gzip",
  "user-agent": "Mozilla/5.0 (compatible; odds-reader)",
};

// ── Clocks and caps ────────────────────────────────────────────────────────

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

/** Discovery (which markets exist) is cached this long. Gamma itself is
 *  CDN-cached for 300 s, so a shorter one would buy nothing. */
export const DISCOVERY_TTL_MS = 150_000;
const DISCOVERY_FAIL_TTL_MS = 30_000;
/** A kept discovery older than this is not used. */
const DISCOVERY_KEEP_MS = 15 * MIN;
/** Live odds are re-read when older than this. */
export const PRICE_TTL_MS = 60_000;
/** A kept price older than this is not shown. */
export const PRICE_KEEP_MS = 5 * MIN;
/** After a failed price read, wait this long before asking again. */
const PRICE_RETRY_MS = 15_000;
const SPOT_TTL_MS = 60_000;
const SPOT_FAIL_TTL_MS = 20_000;
const SPOT_KEEP_MS = 10 * MIN;
const CANDLE_TTL_MS = 6 * HOUR;
const CANDLE_FAIL_TTL_MS = 10 * MIN;
const CANDLE_KEEP_MS = DAY;
/** Up/down windows opening this soon are priced already, so the first
 *  board after a window opens has its odds. */
const PRICE_AHEAD_MS = 90_000;
/** How far out the scan reads: the longest horizon of any timeframe (the
 *  monthly's 180 days). */
export const SCAN_SPAN_MS = Math.max(...Object.values(TF_HORIZON).map((h) => h.maxMs));
const TIMEOUT_MS = 8_000;
/** The board does not wait longer than this for the venues; the read goes on
 *  and lands in the cache, and the board answers `pending`, so the client asks
 *  again within seconds. Under the wheel's loader cap (MaxAiAdvanced
 *  LOADER_MAX_MS, 8 s), so a first read answers before the wheel settles. */
const BOARD_WAIT_MS = 7_000;
/** A reply larger than this is refused rather than parsed. The largest Gamma
 *  page seen was 3.1 MB with the exclusions above (7 MB without). */
const MAX_BODY_CHARS = 8_000_000;
const MAX_JSON_TEXT = 100_000;
const POLY_PAGES = 6;
const BAND_PAGES = 2;
const KALSHI_PAGES = 2;
const KALSHI_CONCURRENCY = 4;
const CANDLE_CONCURRENCY = 4;
/** /prices takes at most 500 entries, two per token. */
const CLOB_TOKENS_PER_CALL = 250;
const MAX_POLY_TOKENS = 1_000;
const KALSHI_TICKERS_PER_CALL = 50;
const MAX_KALSHI_TICKERS = 400;
const MAX_CANDLE_COINS = 400;
/** Builder venues whose own listing is kept (allMids per venue), least
 *  recently used first out. Only venues Hyperliquid lists are ever read. */
const MAX_VENUE_LISTINGS = 16;
/** Hyperliquid's list of builder venues (perpDexs) changes rarely. */
const DEXES_TTL_MS = 10 * MIN;
const DEXES_FAIL_TTL_MS = MIN;
const DEXES_KEEP_MS = 6 * HOUR;

// ── The board's rules (BASELINES, tuned in later passes) ──────────────────

/** THE SPREAD GUARD: a book wider than this (probability points, 0..1), or
 *  with an empty side, is not a price. */
export const MAX_SPREAD = 0.1;
/** A mid this close to 0 or 1 is a decided market: no direction is read. */
export const DECIDED = 0.02;
/** A strike market's direction is its odds of finishing above the strike
 *  against a flat market's (strikeDirection): this many points of excess is
 *  a full reading. */
export const STRIKE_FULL_EXCESS = 0.15;
/** A strike whose move left to expiry (daily volatility × √days) is under
 *  this share of price is not read. Near expiry a strike's fair odds swing
 *  with every small move of price, so the gap between the moment spot was
 *  read and the moment the odds were (and between Hyperliquid's mid and the
 *  price the venue settles on) would decide the reading, not the market. At
 *  2% a day that is the last six hours. */
export const STRIKE_MIN_SIGMA = 0.01;
/** Markets whose asset moves with the coin less than this are dropped. */
export const MIN_ABS_CORRELATION = 0.2;
export const MAX_BOARD_MARKETS = 12;
/** Liquidity for a live up/down window whose venue sent no volume (its event
 *  carries no series figure; the window's own volume fills in after the
 *  close). About $60. */
export const DEFAULT_LIQUIDITY = 0.3;
/** Liquidity for a strike or Kalshi market with no 24-hour volume: on these
 *  venues that means no trades, so it sits under any market that traded even
 *  a dollar (log10(2) / 6 ≈ 0.05). */
export const NO_TRADE_LIQUIDITY = 0.04;
/** The horizon fit at the strict cutoff (1 at the ideal, linear between). */
export const HORIZON_FLOOR = 0.2;
/** Realised correlation: daily log returns over the last 60 days, and only
 *  with at least 20 of them. */
export const CORR_WINDOW = 60;
export const MIN_RETURNS = 20;

// ── Polymarket tags (ids verified 2026-11-29) ──────────────────────────────

export const POLY_TAGS = {
  crypto: 21,
  upOrDown: 102127,
  hitPrice: 102134,
  negRisk: 102517,
  equities: 102676,
  stocks: 604,
  spx: 102683,
  spy: 104166,
  forex: 101705,
  commodities: 101031,
} as const;

/** One listing per up/down duration tag. */
export const UPDOWN_BANDS: readonly { tag: number; ms: number; label: string }[] = [
  { tag: 102892, ms: 5 * MIN, label: "5m" },
  { tag: 102467, ms: 15 * MIN, label: "15m" },
  { tag: 102175, ms: HOUR, label: "1h" },
  { tag: 102531, ms: 4 * HOUR, label: "4h" },
  { tag: 102281, ms: DAY, label: "1d" },
];

export interface Listing {
  key: string;
  tags: readonly number[];
  exclude: readonly number[];
  spanMs: number;
  maxPages: number;
}

export function polyListings(): Listing[] {
  const ex = [POLY_TAGS.hitPrice, POLY_TAGS.negRisk];
  return [
    { key: "crypto", tags: [POLY_TAGS.crypto], exclude: [POLY_TAGS.upOrDown, ...ex], spanMs: SCAN_SPAN_MS, maxPages: POLY_PAGES },
    {
      key: "equities",
      tags: [POLY_TAGS.equities, POLY_TAGS.stocks, POLY_TAGS.spx, POLY_TAGS.spy],
      exclude: ex,
      spanMs: SCAN_SPAN_MS,
      maxPages: POLY_PAGES,
    },
    // Each band ends past the discovery TTL, so the next window is already
    // known when the current one closes between two discoveries.
    ...UPDOWN_BANDS.map((b) => ({
      key: `updown-${b.label}`,
      tags: [b.tag],
      exclude: ex,
      spanMs: b.ms + DISCOVERY_TTL_MS + MIN,
      maxPages: BAND_PAGES,
    })),
  ];
}

const isoSec = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/** The listing's URL. Times are rounded down to the minute so the CDN can
 *  share one reply; the bands carry a minute of margin for that. */
export function listingUrl(l: Listing, now: number, cursor: string | null): string {
  const from = Math.floor(now / MIN) * MIN;
  const params = [
    ...l.tags.map((t) => `tag_id=${t}`),
    ...l.exclude.map((t) => `exclude_tag_id=${t}`),
    "closed=false",
    `end_date_min=${isoSec(from)}`,
    `end_date_max=${isoSec(from + l.spanMs + MIN)}`,
    "order=endDate",
    "ascending=true",
    "limit=100",
  ];
  if (cursor) params.push(`after_cursor=${encodeURIComponent(cursor)}`);
  return `${GAMMA_EVENTS_URL}?${params.join("&")}`;
}

// ── Assets ─────────────────────────────────────────────────────────────────

/** Crypto assets with price markets on either venue, and the Hyperliquid
 *  main-venue coin that stands for each (kSHIB is 1,000 SHIB). */
export const CRYPTO_PROXY: Readonly<Record<string, string>> = {
  BTC: "BTC",
  ETH: "ETH",
  SOL: "SOL",
  XRP: "XRP",
  DOGE: "DOGE",
  BNB: "BNB",
  HYPE: "HYPE",
  ZEC: "ZEC",
  NEAR: "NEAR",
  SHIB: "kSHIB",
};
/** The words Polymarket's slugs use for them. */
const POLY_CRYPTO_WORDS: Readonly<Record<string, string>> = {
  btc: "BTC",
  bitcoin: "BTC",
  eth: "ETH",
  ethereum: "ETH",
  sol: "SOL",
  solana: "SOL",
  xrp: "XRP",
  doge: "DOGE",
  dogecoin: "DOGE",
  bnb: "BNB",
  hype: "HYPE",
  hyperliquid: "HYPE",
  zec: "ZEC",
  zcash: "ZEC",
};
/** Index labels, and the builder-venue market whose daily candles stand for
 *  each in the correlation. No venue lists the Dow, so the S&P 500 market
 *  stands in for it (a proxy, documented; the two move nearly together). */
export const INDEX_PROXY: Readonly<Record<string, string>> = { SPX: "xyz:SP500", NDX: "xyz:XYZ100", DJI: "xyz:SP500" };
/** Where an index's strike is read against: its own level only. */
const INDEX_SPOT: Readonly<Record<string, string>> = { SPX: "xyz:SP500", NDX: "xyz:XYZ100" };
const INDEX_LABELS = new Set(Object.keys(INDEX_PROXY));
/** Other names for the indices, on the venues and on Hyperliquid's builder
 *  venues. The ETFs are read as their index for correlation, never for a
 *  strike (an ETF's price is not the index level). */
const EQUITY_ALIAS: Readonly<Record<string, string>> = {
  SPY: "SPX",
  SP500: "SPX",
  US500: "SPX",
  USA500: "SPX",
  QQQ: "NDX",
  XYZ100: "NDX",
  USA100: "NDX",
  USTECH: "NDX",
  DIA: "DJI",
  US30: "DJI",
  USA30: "DJI",
};
const ETFS = new Set(["SPY", "QQQ", "DIA"]);
const MAJORS = new Set(["ETH", "SOL", "XRP", "BNB", "DOGE", "HYPE"]);

export type AssetGroup = "crypto" | "tech";

export interface TradedAsset {
  coin: string;
  /** The label its correlation is read as: "BTC", "PEPE" (kPEPE), "NVDA",
   *  "SPX" (xyz:SP500). */
  label: string;
  group: AssetGroup | "other";
}

/** The traded coin as the board reads it. Main-venue coins are crypto (kPEPE
 *  is PEPE). Builder-venue coins take the index alias, then the crypto name
 *  table (flx:BTC is BTC), then the name table's kind: stocks, pre-IPO
 *  companies and indices are "tech"; commodities, currencies and unknown
 *  names are "other" (their correlations come from the candles alone). */
export function tradedAssetOf(coin: string): TradedAsset {
  if (!coin.includes(":")) return { coin, label: baseSymbol(coin).symbol.toUpperCase(), group: "crypto" };
  const ticker = tickerOf(coin);
  const upper = ticker.toUpperCase();
  const label = EQUITY_ALIAS[upper] ?? upper;
  if (INDEX_LABELS.has(label)) return { coin, label, group: "tech" };
  if (label in CRYPTO_PROXY || label in CRYPTO_NAMES) return { coin, label, group: "crypto" };
  const kind = BUILDER_NAMES[ticker]?.[1] ?? BUILDER_NAMES[upper]?.[1];
  if (kind === "stock" || kind === "preipo" || kind === "index") return { coin, label, group: "tech" };
  if (kind === "crypto") return { coin, label, group: "crypto" };
  return { coin, label, group: "other" };
}

/** The pattern every coin must match before anything is read for it (the
 *  route checks the same): "BTC", "kPEPE", "xyz:NVDA". */
export const BOARD_COIN_RE = /^[A-Za-z0-9]{1,20}(:[A-Za-z0-9]{1,20})?$/;
export const isBoardCoin = (v: unknown): v is string => typeof v === "string" && BOARD_COIN_RE.test(v);

/** Kalshi runs only when the server env says exactly "on". */
export const kalshiEnabled = (env: Readonly<Record<string, string | undefined>>): boolean => env.MAX_AI_KALSHI === "on";

// ── Parsing helpers ────────────────────────────────────────────────────────

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 300): string | null =>
  typeof v === "string" && v.trim() !== "" && v.length <= max ? v.trim() : null;

/** A finite number from a number or a numeric string; anything else null. */
export function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" && v.length <= 40 ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}
/** A probability 0..1, else null. */
const prob = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n >= 0 && n <= 1 ? n : null;
};
const nonNeg = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n >= 0 ? n : null;
};

/** The venue sends several arrays as JSON text inside the JSON. Accepts
 *  either form; anything else (bad JSON, not an array, very long) is null. */
export function parseList(v: unknown): unknown[] | null {
  if (Array.isArray(v)) return v;
  if (typeof v !== "string" || v.length > MAX_JSON_TEXT) return null;
  try {
    const parsed: unknown = JSON.parse(v);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const isoMs = (v: unknown): number | null => {
  const s = str(v, 40);
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
};
/** A fraction of odds → points, without float dust. */
const toPts = (fraction: number) => Math.round(fraction * 10_000) / 100;
const clamp1 = (x: number) => Math.max(-1, Math.min(1, x));
const round = (x: number, dp: number) => {
  const f = 10 ** dp;
  return Math.round(x * f) / f;
};

/** "58,000", "$145", "61,400", "60k", "7,300.5" → the number. A range
 *  ("54,000-56,000"), a bound ("<$125"), an arrow ("↑ 62,000") or anything
 *  else is null. */
export function parseStrike(v: unknown): number | null {
  const s = str(v, 40);
  if (!s) return null;
  const m = /^\$?\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s?([kK])?$/.exec(s);
  if (!m) return null;
  const n = Number(`${m[1].replace(/,/g, "")}${m[2] ?? ""}`) * (m[3] ? 1000 : 1);
  return Number.isFinite(n) && n > 0 ? n : null;
}
const QUESTION_STRIKE = /\babove\s+\$?\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s?([kK])?\b/i;
const strikeFromQuestion = (q: string): number | null => {
  const m = QUESTION_STRIKE.exec(q);
  return m ? parseStrike(`${m[1]}${m[2] ?? ""}${m[3] ?? ""}`) : null;
};

// ── Books: the spread guard ────────────────────────────────────────────────

export interface Book {
  bid: number;
  ask: number;
}

/** The mid of a usable book, or null: both sides present (a bid above 0 and
 *  an ask below 1), not crossed, at most MAX_SPREAD wide, and not decided
 *  (mid within DECIDED of 0 or 1). */
export function usableBook(bid: number | null, ask: number | null): { mid: number; spread: number } | null {
  const b = book(bid, ask);
  if (!b) return null;
  return b.mid < DECIDED || b.mid > 1 - DECIDED ? null : b;
}
/** The same guard without the decided rule (a day-old book, for a change). */
function book(bid: number | null, ask: number | null): { mid: number; spread: number } | null {
  if (bid === null || ask === null || !(bid > 0) || !(ask < 1) || ask < bid) return null;
  const spread = ask - bid;
  if (spread > MAX_SPREAD + 1e-9) return null;
  return { mid: (bid + ask) / 2, spread };
}

// ── Candidates: every market the scan can read a direction from ───────────

export type Venue = "polymarket" | "kalshi";

export interface Candidate {
  id: string;
  venue: Venue;
  question: string;
  asset: string;
  group: AssetGroup;
  shape: "updown" | "strike";
  /** +1: Yes is "ends above the strike" (and every up/down market); −1: Yes
   *  is "ends below". */
  side: 1 | -1;
  strike: number | null;
  /** The ladder a strike belongs to: only one strike per ladder is read. */
  ladder: string | null;
  /** Up/down windows: when the window opened, epoch ms. */
  opensAt: number | null;
  closesAt: number;
  /** The Hyperliquid mid the strike is compared with ("BTC", "xyz:NVDA"),
   *  or null when none is the same price (an ETF, the Dow). */
  spotKey: string | null;
  /** Polymarket: the Up / Yes token. Kalshi: the ticker. */
  quoteKey: string;
  /** The venue's day change of the YES price, in points, when it sent one. */
  yesChangePts: number | null;
  volume24hUsd: number | null;
  /** The book as discovery read it (Gamma: CDN-cached up to 300 s). Only used
   *  to pick a ladder's strike when no spot is known. */
  book: Book | null;
  url: string;
}

export interface Quote {
  bid: number | null;
  ask: number | null;
  /** Epoch ms the venue was read. */
  at: number;
  /** Kalshi: the day change worked out from this read (undefined: use the
   *  candidate's own). */
  yesChangePts?: number | null;
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,199}$/;
const TOKEN_RE = /^[0-9]{1,90}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const CURSOR_RE = /^[A-Za-z0-9_=+/.:-]{1,500}$/;

// The slug families read, a WHITELIST: a market outside them (touch and
// range ladders, market caps, ETF flows, launches …) has no direction rule.
const CRYPTO_UPDOWN_SLUG = /^([a-z]+)-updown-(?:5m|15m|1h|4h|1d)-(\d{9,11})$/;
const CRYPTO_ABOVE_SLUG = /^([a-z]+)-above-on-[a-z0-9-]+$/;
// Close-to-close only: an "opens up or down" market is decided by the opening
// print, so in its window (open to close) it is already settled.
const EQUITY_UPDOWN_SLUG = /^([a-z]{1,6})-up-or-down-on-[a-z0-9-]+$/;
const EQUITY_INTRADAY_SLUG = /^([a-z][a-z0-9]{0,6})-updown-(?:5m|15m|1h|4h)-(\d{9,11})$/;
const EQUITY_ABOVE_SLUG = /^([a-z]{1,6})-(?:close-above-on|closes-above-on|above-in|above-on)-[a-z0-9-]+$/;
const ABOVE_WORDS = /\babove\b/i;
const NOT_A_STRIKE = /\b(between|reach|reaches|dip|dips|hit|hits|touch|touches|below|under)\b|[↑↓<>≤≥]/i;

interface Family {
  group: AssetGroup;
  asset: string;
  spotKey: string | null;
  shape: "updown" | "strike";
  /** The window start a crypto up/down slug carries, epoch ms. */
  slugStart: number | null;
}

function equityFamily(word: string, shape: "updown" | "strike", slugStart: number | null): Family {
  const ticker = word.toUpperCase();
  const asset = EQUITY_ALIAS[ticker] ?? ticker;
  const spotKey = ETFS.has(ticker) ? null : INDEX_LABELS.has(asset) ? (INDEX_SPOT[asset] ?? null) : `xyz:${ticker}`;
  return { group: "tech", asset, spotKey, shape, slugStart };
}

/** Which family an event is, from its slug and tags; null when it is not
 *  one this board reads. */
export function polyFamily(slug: string, tagIds: ReadonlySet<number>, configAsset: string | null): Family | null {
  if (tagIds.has(POLY_TAGS.crypto)) {
    let m = CRYPTO_UPDOWN_SLUG.exec(slug);
    if (m) {
      const asset = (configAsset && POLY_CRYPTO_WORDS[configAsset.toLowerCase()]) || POLY_CRYPTO_WORDS[m[1]];
      if (!asset) return null;
      return { group: "crypto", asset, spotKey: CRYPTO_PROXY[asset] ?? null, shape: "updown", slugStart: Number(m[2]) * 1000 };
    }
    m = CRYPTO_ABOVE_SLUG.exec(slug);
    if (m) {
      const asset = POLY_CRYPTO_WORDS[m[1]];
      if (!asset) return null;
      return { group: "crypto", asset, spotKey: CRYPTO_PROXY[asset] ?? null, shape: "strike", slugStart: null };
    }
    return null;
  }
  const equity =
    (tagIds.has(POLY_TAGS.equities) || tagIds.has(POLY_TAGS.stocks) || tagIds.has(POLY_TAGS.spx) || tagIds.has(POLY_TAGS.spy)) &&
    !tagIds.has(POLY_TAGS.forex) &&
    !tagIds.has(POLY_TAGS.commodities);
  if (!equity) return null;
  let m = EQUITY_UPDOWN_SLUG.exec(slug);
  if (m) return equityFamily(m[1], "updown", null);
  m = EQUITY_INTRADAY_SLUG.exec(slug);
  if (m) return equityFamily(m[1], "updown", Number(m[2]) * 1000);
  m = EQUITY_ABOVE_SLUG.exec(slug);
  if (m) return equityFamily(m[1], "strike", null);
  return null;
}

const NY_DATE = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
const NY_OFFSET = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "shortOffset" });

/** New York's offset from UTC at an instant, ms (−5 h in winter, −4 h in
 *  summer). */
function nyOffsetMs(at: number): number {
  const name = NY_OFFSET.formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "";
  const m = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(name);
  if (!m) return -5 * HOUR;
  const mins = Number(m[2]) * 60 + Number(m[3] ?? 0);
  return (m[1] === "-" ? -1 : 1) * mins * 60_000;
}

/** The prior US session's close for a session closing at `closesAt`: 16:00
 *  New York time on the weekday before the session's own day, on that day's
 *  clock (so the week the clocks change is right). Market holidays are not
 *  known here: the session after one is read from the holiday's close, a
 *  day LATER than the real prior close. That is the safe direction (a market
 *  is never read before its reference close exists). */
export function priorSessionClose(closesAt: number): number {
  const parts = Object.fromEntries(NY_DATE.formatToParts(closesAt).map((p) => [p.type, p.value]));
  let day = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day));
  if (!Number.isFinite(day)) return closesAt - DAY;
  for (let i = 0; i < 7; i++) {
    day -= DAY;
    const wd = new Date(day).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    // 16:00 on that New York day: 21:00 UTC in winter, 20:00 in summer. The
    // offset is read at 16:00 UTC that day (late morning in New York, after
    // any 2 a.m. clock change), so it is that afternoon's.
    const fourPmUtc = day + 16 * HOUR;
    return fourPmUtc - nyOffsetMs(fourPmUtc);
  }
  return closesAt - DAY;
}

/** One Gamma event → its readable markets, and how many open markets it
 *  had (what was scanned). Pure. */
export function parsePolyEvent(raw: unknown, now: number): { candidates: Candidate[]; markets: number } {
  const none = { candidates: [], markets: 0 };
  if (!isObj(raw) || raw.closed === true || raw.active === false) return none;
  const id = str(raw.id, 64);
  const slug = str(raw.slug, 200);
  if (!id || !ID_RE.test(id) || !slug || !SLUG_RE.test(slug)) return none;
  const series = str(raw.seriesSlug, 200) ?? "";
  // The venue's own test series.
  if (slug.startsWith("polyv2-soak") || series.startsWith("polyv2-soak")) return none;
  const tagIds = new Set<number>();
  for (const t of Array.isArray(raw.tags) ? raw.tags : []) {
    const n = isObj(t) ? num(t.id) : null;
    if (n !== null) tagIds.add(n);
  }
  const rawMarkets = Array.isArray(raw.markets) ? raw.markets.slice(0, 500) : [];
  const open = rawMarkets.filter((m) => isObj(m) && m.closed !== true && m.active !== false);
  const out = { candidates: [] as Candidate[], markets: open.length };

  const firstMarket = open[0];
  const config = isObj(firstMarket) && isObj(firstMarket.cryptoMarketConfig) ? str(firstMarket.cryptoMarketConfig.asset, 20) : null;
  const fam = polyFamily(slug, tagIds, config);
  if (!fam) return out;
  // A recurring up/down window's own volume is window-to-date while it runs
  // (seen live 2026-11-29: a minute-old BTC 5m window at $20 while its
  // series did $8.5M that day; ZEC 15m's series $279), so an up/down
  // market's volume is its SERIES' 24-hour volume when the event carries it.
  const seriesVolume = Array.isArray(raw.series) && isObj(raw.series[0]) ? nonNeg(raw.series[0].volume24hr) : null;

  for (const m of open) {
    if (!isObj(m) || m.acceptingOrders === false) continue;
    const marketId = str(m.id, 64);
    if (!marketId || !ID_RE.test(marketId)) continue;
    const outcomes = parseList(m.outcomes)?.map((o) => (typeof o === "string" ? o.trim().toLowerCase() : ""));
    const tokens = parseList(m.clobTokenIds);
    if (!outcomes || outcomes.length !== 2 || !tokens || tokens.length !== 2) continue;
    const closesAt = isoMs(m.endDate) ?? isoMs(raw.endDate);
    if (closesAt === null || closesAt <= now) continue;
    const question = str(m.question, 300) ?? str(raw.title, 300);
    if (!question) continue;

    let idx: number;
    let opensAt: number | null = null;
    let strike: number | null = null;
    if (fam.shape === "updown") {
      idx = outcomes.indexOf("up");
      if (idx < 0 || outcomes[1 - idx] !== "down") continue;
      // A stock's or index's daily up/down resolves this session's close
      // against the PRIOR session's close, so it is live from that close —
      // not from the opening bell its event start names.
      opensAt =
        fam.group === "tech" && fam.slugStart === null
          ? priorSessionClose(closesAt)
          : (isoMs(m.eventStartTime) ?? isoMs(raw.startTime) ?? fam.slugStart);
      if (opensAt === null || opensAt >= closesAt) continue;
    } else {
      idx = outcomes.indexOf("yes");
      if (idx < 0 || outcomes[1 - idx] !== "no") continue;
      // The slug says "above"; the sentence must too, and must be nothing else.
      if (!ABOVE_WORDS.test(question) || NOT_A_STRIKE.test(question)) continue;
      const label = m.groupItemTitle;
      if (typeof label === "string" && NOT_A_STRIKE.test(label)) continue;
      strike = parseStrike(label) ?? strikeFromQuestion(question);
      if (strike === null) continue;
    }
    const token = tokens[idx];
    if (typeof token !== "string" || !TOKEN_RE.test(token)) continue;

    // The venue quotes the change and the best bid / ask for the FIRST
    // outcome; for the second they are the mirror.
    const change = num(m.oneDayPriceChange);
    const yesChange = change === null || Math.abs(change) > 1 ? null : toPts(idx === 0 ? change : -change);
    const bid = prob(m.bestBid);
    const ask = prob(m.bestAsk);
    const discovered: Book | null = bid === null || ask === null ? null : idx === 0 ? { bid, ask } : { bid: 1 - ask, ask: 1 - bid };

    out.candidates.push({
      id: `polymarket:${marketId}`,
      venue: "polymarket",
      question,
      asset: fam.asset,
      group: fam.group,
      shape: fam.shape,
      side: 1,
      strike,
      ladder: fam.shape === "strike" ? `polymarket:${id}` : null,
      opensAt,
      closesAt,
      spotKey: fam.spotKey,
      quoteKey: token,
      yesChangePts: yesChange,
      volume24hUsd: fam.shape === "updown" ? (seriesVolume ?? nonNeg(m.volume24hr)) : nonNeg(m.volume24hr),
      book: discovered,
      url: `${POLY_EVENT_PAGE}${slug}`,
    });
  }
  return out;
}

// ── Kalshi parsing ─────────────────────────────────────────────────────────

export interface KalshiSeries {
  series: string;
  asset: string;
  group: AssetGroup;
  shape: "updown" | "strike";
}

const ks = (series: string, asset: string, shape: "updown" | "strike"): KalshiSeries => ({
  series,
  asset,
  group: INDEX_LABELS.has(asset) ? "tech" : "crypto",
  shape,
});
/** The series read (the research's list, 2026-11-28). The RANGE series
 *  (KXBTC, KXETH, KXSOLE, KXXRP, KXDOGE, KXBNB, KXHYPE, KXINX, KXNASDAQ100)
 *  are not: a band has no direction rule in this baseline. 15M and *DUD are
 *  up/down (YES = up); the rest are above/below ladders. */
export const KALSHI_SERIES: readonly KalshiSeries[] = [
  ks("KXBTC15M", "BTC", "updown"),
  ks("KXETH15M", "ETH", "updown"),
  ks("KXSOL15M", "SOL", "updown"),
  ks("KXXRP15M", "XRP", "updown"),
  ks("KXDOGE15M", "DOGE", "updown"),
  ks("KXBNB15M", "BNB", "updown"),
  ks("KXHYPE15M", "HYPE", "updown"),
  ks("KXZEC15M", "ZEC", "updown"),
  ks("KXNEAR15M", "NEAR", "updown"),
  ks("KXBTCD", "BTC", "strike"),
  ks("KXETHD", "ETH", "strike"),
  ks("KXSOLD", "SOL", "strike"),
  ks("KXXRPD", "XRP", "strike"),
  ks("KXDOGED", "DOGE", "strike"),
  ks("KXBNBD", "BNB", "strike"),
  ks("KXHYPED", "HYPE", "strike"),
  ks("KXSHIBAD", "SHIB", "strike"),
  ks("KXINX15M", "SPX", "updown"),
  ks("KXINXDUD", "SPX", "updown"),
  ks("KXINXU", "SPX", "strike"),
  ks("KXNDQ15M", "NDX", "updown"),
  ks("KXNASDAQDUD", "NDX", "updown"),
  ks("KXNASDAQ100U", "NDX", "strike"),
  ks("KXDJI", "DJI", "strike"),
];

const KALSHI_TICKER_RE = /^[A-Z0-9][A-Z0-9._-]{0,99}$/;

/** A ladder market's strike and side: greater / greater_or_equal read the
 *  floor (YES = at or above it), less / less_or_equal the cap (YES = below).
 *  "custom" carries both inside custom_strike as strings (KXDOGED: top-level
 *  floor_strike is null). between / functional / structured: null. */
export function kalshiStrike(raw: Record<string, unknown>): { side: 1 | -1; strike: number } | null {
  let type = str(raw.strike_type, 40);
  let floor = num(raw.floor_strike);
  let cap = num(raw.cap_strike);
  if (type === "custom") {
    const cs = isObj(raw.custom_strike) ? raw.custom_strike : null;
    if (!cs) return null;
    type = str(cs.strike_type, 40);
    floor = num(cs.floor_strike);
    cap = num(cs.cap_strike);
  }
  if ((type === "greater" || type === "greater_or_equal") && floor !== null && floor > 0) return { side: 1, strike: floor };
  if ((type === "less" || type === "less_or_equal") && cap !== null && cap > 0) return { side: -1, strike: cap };
  return null;
}

/** The day change of the YES price, in points, from the venue's own day-old
 *  book (previous_yes_bid / ask): only when the market has been open a full
 *  day and both books pass the spread guard. Never a guess. */
export function kalshiDayChange(raw: Record<string, unknown>, now: number): number | null {
  const opened = isoMs(raw.open_time);
  if (opened === null || opened > now - DAY) return null;
  const today = book(prob(raw.yes_bid_dollars), prob(raw.yes_ask_dollars));
  const before = book(prob(raw.previous_yes_bid_dollars), prob(raw.previous_yes_ask_dollars));
  return today && before ? toPts(today.mid - before.mid) : null;
}

/** One Kalshi market → a candidate, or null (not active, not this series, a
 *  band, no strike, malformed). Pure. */
export function parseKalshiMarket(raw: unknown, series: KalshiSeries, now: number): Candidate | null {
  if (!isObj(raw) || raw.status !== "active") return null;
  const ticker = str(raw.ticker, 100);
  if (!ticker || !KALSHI_TICKER_RE.test(ticker) || !ticker.startsWith(`${series.series}-`)) return null;
  const closesAt = isoMs(raw.close_time);
  const opensAt = isoMs(raw.open_time);
  if (closesAt === null || closesAt <= now) return null;
  let side: 1 | -1 = 1;
  let strike: number | null = null;
  if (series.shape === "strike") {
    const s = kalshiStrike(raw);
    if (!s) return null;
    side = s.side;
    strike = s.strike;
  } else if (opensAt === null || opensAt >= closesAt) return null;
  const eventTicker = str(raw.event_ticker, 100);
  const title = str(raw.title, 200);
  const sub = str(raw.yes_sub_title, 100);
  const question =
    series.shape === "strike" && sub ? (title ? `${title} (${sub})` : `${series.asset}: ${sub}`) : (title ?? `${series.asset} up or down`);
  const bid = prob(raw.yes_bid_dollars);
  const ask = prob(raw.yes_ask_dollars);
  const spotKey = series.group === "crypto" ? (CRYPTO_PROXY[series.asset] ?? null) : (INDEX_SPOT[series.asset] ?? null);
  return {
    id: `kalshi:${ticker}`,
    venue: "kalshi",
    question,
    asset: series.asset,
    group: series.group,
    shape: series.shape,
    side,
    strike,
    ladder: series.shape === "strike" ? `kalshi:${eventTicker && KALSHI_TICKER_RE.test(eventTicker) ? eventTicker : ticker}` : null,
    opensAt,
    closesAt,
    spotKey,
    quoteKey: ticker,
    yesChangePts: kalshiDayChange(raw, now),
    // Contracts traded; each pays $1, which is how the venue's own pages
    // count volume in dollars.
    volume24hUsd: nonNeg(raw.volume_24h_fp),
    book: bid !== null && ask !== null ? { bid, ask } : null,
    url: `${KALSHI_PAGE}${series.series.toLowerCase()}`,
  };
}

// ── Prices, spot and candles: reply parsers ────────────────────────────────

/** The CLOB /prices reply → a quote per asked token. A token missing from
 *  the reply has no book (null sides), so it is not re-asked every request. */
export function parseClobPrices(body: unknown, asked: readonly string[], at: number): Map<string, Quote> {
  if (!isObj(body)) throw new Error("unexpected reply shape");
  const out = new Map<string, Quote>();
  for (const token of asked) {
    const row = body[token];
    out.set(token, isObj(row) ? { bid: prob(row.BUY), ask: prob(row.SELL), at } : { bid: null, ask: null, at });
  }
  return out;
}

/** A Kalshi ?tickers= reply → a quote per asked ticker (day change from the
 *  same read). */
export function parseKalshiQuotes(body: unknown, asked: readonly string[], at: number): Map<string, Quote> {
  if (!isObj(body) || !Array.isArray(body.markets)) throw new Error("unexpected reply shape");
  const want = new Set(asked);
  const out = new Map<string, Quote>();
  for (const m of body.markets) {
    if (!isObj(m)) continue;
    const ticker = str(m.ticker, 100);
    if (!ticker || !want.has(ticker)) continue;
    const live = m.status === "active";
    out.set(ticker, {
      bid: live ? prob(m.yes_bid_dollars) : null,
      ask: live ? prob(m.yes_ask_dollars) : null,
      at,
      yesChangePts: live ? kalshiDayChange(m, at) : null,
    });
  }
  for (const t of asked) if (!out.has(t)) out.set(t, { bid: null, ask: null, at });
  return out;
}

/** An allMids reply → coin → mid (positive numbers only). */
export function parseAllMids(body: unknown): Map<string, number> {
  if (!isObj(body)) throw new Error("unexpected reply shape");
  const out = new Map<string, number>();
  let n = 0;
  for (const [k, v] of Object.entries(body)) {
    if (++n > 5_000) break;
    const mid = num(v);
    if (k.length <= 40 && mid !== null && mid > 0) out.set(k, mid);
  }
  return out;
}

/** A candleSnapshot reply → day (epoch ms, 00:00 UTC) → close, closed days
 *  only (the forming candle is left out). */
export function parseCandles(body: unknown, now: number): Map<number, number> {
  if (!Array.isArray(body)) throw new Error("unexpected reply shape");
  const out = new Map<number, number>();
  for (const row of body.slice(-400)) {
    if (!isObj(row)) continue;
    const t = num(row.t);
    const closeT = num(row.T);
    const c = num(row.c);
    if (t === null || !Number.isInteger(t) || c === null || !(c > 0)) continue;
    if (closeT !== null && closeT >= now) continue;
    out.set(t, c);
  }
  return out;
}

// ── Correlation ────────────────────────────────────────────────────────────

/** Pearson correlation of aligned daily log returns, the last `window` days
 *  both series have (a day counts when both have it and the day before).
 *  Null with fewer than MIN_RETURNS returns or no variance. */
export function realizedCorrelation(
  a: ReadonlyMap<number, number>,
  b: ReadonlyMap<number, number>,
  window = CORR_WINDOW
): number | null {
  const days = [...a.keys()]
    .filter((t) => b.has(t) && a.has(t - DAY) && b.has(t - DAY))
    .sort((x, y) => x - y)
    .slice(-window);
  if (days.length < MIN_RETURNS) return null;
  const ra = days.map((t) => Math.log((a.get(t) as number) / (a.get(t - DAY) as number)));
  const rb = days.map((t) => Math.log((b.get(t) as number) / (b.get(t - DAY) as number)));
  const n = days.length;
  const ma = ra.reduce((s, x) => s + x, 0) / n;
  const mb = rb.reduce((s, x) => s + x, 0) / n;
  let cov = 0;
  let va = 0;
  let vb = 0;
  for (let i = 0; i < n; i++) {
    cov += (ra[i] - ma) * (rb[i] - mb);
    va += (ra[i] - ma) ** 2;
    vb += (rb[i] - mb) ** 2;
  }
  if (!(va > 0) || !(vb > 0)) return null;
  const r = cov / Math.sqrt(va * vb);
  return Number.isFinite(r) ? clamp1(r) : null;
}

/** THE STATIC PRIOR, used when either daily series is missing or too short.
 *  Same asset 1.0; BTC–ETH 0.85; BTC–another major 0.75; crypto–crypto 0.6;
 *  index–index 0.9; index–tech 0.8; tech–tech 0.6; crypto–tech 0.3;
 *  anything with a commodity, a currency or an unknown name 0.1 (below the
 *  board's floor: such a market only counts on its measured correlation). */
/** Inverse and short equity funds: they move AGAINST the market they track,
 *  so the fixed table reads them with the sign turned (the realised
 *  correlation, when there are candles, already has it). */
export const INVERSE_FUNDS: ReadonlySet<string> = new Set([
  "SQQQ", "SOXS", "SPXS", "SPXU", "SDS", "SH", "PSQ", "QID", "TZA", "SDOW", "DOG", "TECS", "LABD", "FAZ", "SRTY",
]);

export function staticCorrelation(a: { label: string; group: string }, b: { label: string; group: string }): number {
  // The same name is the same asset only within one kind (or where one kind
  // is not known): main-venue SPX (the SPX6900 coin, crypto) and the S&P 500
  // (an index, "SPX" too) share a name and nothing else.
  if (a.label === b.label && (a.group === b.group || a.group === "other" || b.group === "other")) return 1;
  // One side an inverse fund (and not both): the same size, the other sign.
  const inv = INVERSE_FUNDS.has(a.label) !== INVERSE_FUNDS.has(b.label);
  if (inv) return -staticMagnitude(a, b);
  return staticMagnitude(a, b);
}

function staticMagnitude(a: { label: string; group: string }, b: { label: string; group: string }): number {
  const pair = [a.label, b.label].sort().join("|");
  if (pair === "BTC|ETH") return 0.85;
  if (a.group === "crypto" && b.group === "crypto") {
    if ((a.label === "BTC" && MAJORS.has(b.label)) || (b.label === "BTC" && MAJORS.has(a.label))) return 0.75;
    return 0.6;
  }
  if (a.group === "tech" && b.group === "tech") {
    const ai = INDEX_LABELS.has(a.label);
    const bi = INDEX_LABELS.has(b.label);
    if (ai && bi) return 0.9;
    return ai || bi ? 0.8 : 0.6;
  }
  if ((a.group === "crypto" && b.group === "tech") || (a.group === "tech" && b.group === "crypto")) return 0.3;
  return 0.1;
}

/** The Hyperliquid coin whose candles stand for a market's asset, or null.
 *  A stock is its xyz market when that venue lists it (or when the listing
 *  is not known). */
export function proxyCoin(asset: string, group: AssetGroup, xyzListed: ReadonlySet<string> | null): string | null {
  if (group === "crypto") return CRYPTO_PROXY[asset] ?? (/^[A-Z0-9]{2,12}$/.test(asset) ? asset : null);
  if (INDEX_PROXY[asset]) return INDEX_PROXY[asset];
  const coin = `xyz:${asset}`;
  if (!/^xyz:[A-Z0-9]{1,12}$/.test(coin)) return null;
  return xyzListed === null || xyzListed.has(coin) ? coin : null;
}

// ── Reading a market ───────────────────────────────────────────────────────

/** The horizon fit: 0 outside the strict window (closed, closing sooner
 *  than the timeframe's minMs, or later than its maxMs), 1 from minMs to
 *  idealMs, then linearly down to HORIZON_FLOOR at maxMs. So a daily board is
 *  not led by five-minute windows, and a five-minute board by nothing days
 *  out. */
export function horizonFit(dtMs: number, tf: ConfidenceTf): number {
  const { minMs, idealMs, maxMs } = TF_HORIZON[tf];
  if (!(dtMs > 0) || dtMs < minMs || dtMs > maxMs) return 0;
  if (dtMs <= idealMs) return 1;
  return 1 - (1 - HORIZON_FLOOR) * ((dtMs - idealMs) / (maxMs - idealMs));
}

/** min(1, log10(1 + volume) / 6): $1M or more is 1, $1k is 0.5. With no
 *  volume sent: a live Polymarket up/down window (its volume fills in after
 *  the close) is DEFAULT_LIQUIDITY; anything else had no trades and is
 *  NO_TRADE_LIQUIDITY, under any market that traded. */
export function liquidityOf(volume: number | null, c?: Pick<Candidate, "shape" | "venue">): number {
  if (volume === null || !Number.isFinite(volume)) return c && (c.shape !== "updown" || c.venue !== "polymarket") ? NO_TRADE_LIQUIDITY : DEFAULT_LIQUIDITY;
  return Math.min(1, Math.log10(1 + Math.max(0, volume)) / 6);
}

/** What a strike's direction is read against: the asset's spot and its
 *  daily volatility, and the time left. */
export interface StrikeContext {
  spot: number | null;
  dailyVol: number | null;
  daysLeft: number;
}

/** THE DIRECTION RULES, in full.
 *  • up/down: direction = 2·P(up) − 1 (the current window only; the caller
 *    checks the window).
 *  • strike: its odds of finishing above the strike against a flat market's
 *    (strikeDirection), net of time decay; without the spot, a volatility or
 *    the time left, no direction (null).
 *  A "below" market (YES = ends below) is read inverted: P(up) = 1 − P(yes),
 *  Δup = −Δyes (the day change is shown, never read as a direction). Ranges
 *  and touch markets never reach here (not scanned). */
export function readDirection(
  c: Pick<Candidate, "shape" | "side" | "strike">,
  mid: number,
  yesChangePts: number | null,
  strikeCtx?: StrikeContext
): { up: number; changeUp: number | null; direction: number | null } {
  const up = c.side > 0 ? mid : 1 - mid;
  const changeUp = yesChangePts === null ? null : c.side > 0 ? yesChangePts : -yesChangePts;
  if (c.shape === "updown") return { up, changeUp, direction: clamp1(2 * up - 1) };
  const direction = strikeCtx ? strikeDirection(up, strikeCtx.spot, c.strike, strikeCtx.daysLeft, strikeCtx.dailyVol) : null;
  return { up, changeUp, direction };
}

/** The standard normal distribution function (Abramowitz & Stegun 7.1.26,
 *  error under 1.5e-7). */
export function normCdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return x >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/** A STRIKE market's direction, NET OF TIME. A strike's odds drift toward 0
 *  or 1 as its expiry nears even when price does not move, so their day
 *  change is not a direction. Instead the market's odds of finishing above
 *  the strike are read against the odds a FLAT market would give at today's
 *  spot, with the asset's own realised volatility and the time left (a
 *  driftless lognormal): what is left over is what the market expects beyond
 *  today's price. STRIKE_FULL_EXCESS points of excess is a full reading.
 *  Read on the strike nearest spot, where the volatility used matters least.
 *  Null without a spot, a strike, time left or a volatility, and inside
 *  STRIKE_MIN_SIGMA of expiry. */
export function strikeDirection(up: number, spot: number | null, strike: number | null, daysLeft: number, dailyVol: number | null): number | null {
  if (spot === null || strike === null || dailyVol === null) return null;
  if (!(spot > 0) || !(strike > 0) || !(daysLeft > 0) || !(dailyVol > 0) || !Number.isFinite(up)) return null;
  const s = dailyVol * Math.sqrt(daysLeft);
  if (s < STRIKE_MIN_SIGMA) return null;
  const fair = normCdf((Math.log(spot / strike) - (s * s) / 2) / s);
  return clamp1((up - fair) / STRIKE_FULL_EXCESS);
}

/** A spot price for a strike: the Hyperliquid mid, per unit (kSHIB / 1000). */
export function spotFor(spot: ReadonlyMap<string, number> | null, key: string | null): number | null {
  if (!spot || !key) return null;
  const v = spot.get(key);
  if (v === undefined || !(v > 0)) return null;
  return key.includes(":") ? v : v / baseSymbol(key).unit;
}

/** The one strike of a ladder that is read: the nearest to spot; with no
 *  spot, the one whose discovered odds are nearest 50% among usable books.
 *  Ties go to the lower strike. */
export function nearestStrike(rungs: readonly Candidate[], spot: number | null): Candidate | null {
  let best: Candidate | null = null;
  let bestD = Infinity;
  for (const r of rungs) {
    if (r.strike === null) continue;
    let d: number;
    if (spot !== null && spot > 0) d = Math.abs(r.strike - spot);
    else {
      const b = r.book ? usableBook(r.book.bid, r.book.ask) : null;
      if (!b) continue;
      d = Math.abs(b.mid - 0.5);
    }
    if (d < bestD - 1e-12 || (Math.abs(d - bestD) <= 1e-12 && best !== null && (r.strike as number) < (best.strike as number))) {
      best = r;
      bestD = d;
    }
  }
  return best;
}

/** Which candidates get live odds (independent of coin and timeframe, so
 *  every board shares one price read): up/down windows that are open or
 *  open within PRICE_AHEAD_MS, and one strike per ladder. */
export function selectQuotable(cands: readonly Candidate[], spot: ReadonlyMap<string, number> | null, now: number): Candidate[] {
  const out: Candidate[] = [];
  const ladders = new Map<string, Candidate[]>();
  for (const c of cands) {
    if (c.closesAt <= now) continue;
    if (c.shape === "updown") {
      if (c.opensAt !== null && c.opensAt <= now + PRICE_AHEAD_MS) out.push(c);
      continue;
    }
    const key = c.ladder ?? c.id;
    const rungs = ladders.get(key);
    if (rungs) rungs.push(c);
    else ladders.set(key, [c]);
  }
  for (const rungs of ladders.values()) {
    const pick = nearestStrike(rungs, spotFor(spot, rungs[0].spotKey));
    if (pick) out.push(pick);
  }
  return out;
}

// ── The board ──────────────────────────────────────────────────────────────

export type BoardRow = PredictionBoard["markets"][number];

export interface BoardInput {
  coin: string;
  tf: ConfidenceTf;
  now: number;
  traded: TradedAsset;
  priced: readonly { cand: Candidate; quote: Quote | null }[];
  /** Signed correlation of a market's asset with the traded coin. */
  correlationOf: (asset: string, group: AssetGroup) => number;
  /** A strike's spot (per unit), by its spot key. Absent: strikes read no
   *  direction. */
  spotOf?: (spotKey: string | null) => number | null;
  /** An asset's daily volatility (standard deviation of daily log returns).
   *  Absent: strikes read no direction. */
  volOf?: (asset: string, group: AssetGroup) => number | null;
  scanned: { polymarket: number; kalshi: number };
  errors: string[];
  /** Fallback read time when no market made the board. */
  asOf: number;
  stale: boolean;
  /** Some venue or its odds did not answer (see PredictionBoard.unread). */
  unread?: boolean;
}

/** The board from priced candidates. Pure.
 *  • A market counts only when it closes inside the timeframe's strict
 *    window (0 < closesAt − now ≤ maxMs), an up/down market only in its
 *    current window, with a usable live book and a direction.
 *  • weight = |correlation| × horizonFit × liquidity; |correlation| under
 *    MIN_ABS_CORRELATION is dropped.
 *  • Ranked by weight, then soonest close, then id; the top
 *    MAX_BOARD_MARKETS are kept.
 *  • strength = Σ weight × direction × sign(correlation) / Σ weight over the
 *    kept markets (a market on an asset that moves AGAINST the coin counts
 *    the other way), or null when none qualify. */
/** Whether a candidate can be on a timeframe's board at all, before its
 *  direction is read: inside the strict window, an up/down window already
 *  open, and a usable live book no older than PRICE_KEEP_MS. */
export function quotable(c: Candidate, quote: Quote | null, now: number, tf: ConfidenceTf): { fit: number; mid: number; quoteAt: number } | null {
  const fit = horizonFit(c.closesAt - now, tf);
  if (fit <= 0) return null;
  if (c.shape === "updown" && (c.opensAt === null || c.opensAt > now)) return null;
  if (!quote || now - quote.at > PRICE_KEEP_MS) return null;
  const b = usableBook(quote.bid, quote.ask);
  if (!b) return null;
  return { fit, mid: b.mid, quoteAt: quote.at };
}

/** What a candidate reads on a timeframe, or null when it cannot be on the
 *  board: not quotable, or no direction (a strike without its spot or
 *  volatility). */
export function readCandidate(
  c: Candidate,
  quote: Quote | null,
  now: number,
  tf: ConfidenceTf,
  strikeCtx?: Omit<StrikeContext, "daysLeft">
): { fit: number; mid: number; quoteAt: number; up: number; changeUp: number | null; direction: number } | null {
  const q = quotable(c, quote, now, tf);
  if (!q || !quote) return null;
  const read = readDirection(
    c,
    q.mid,
    quote.yesChangePts !== undefined ? quote.yesChangePts : c.yesChangePts,
    strikeCtx ? { ...strikeCtx, daysLeft: (c.closesAt - now) / DAY } : undefined
  );
  if (read.direction === null) return null;
  return { fit: q.fit, mid: q.mid, quoteAt: q.quoteAt, up: read.up, changeUp: read.changeUp, direction: read.direction };
}

export function buildBoard(input: BoardInput): PredictionBoard {
  const { now, tf } = input;
  // Each row with the time its live odds were read (for asOf and stale).
  const rows: { row: BoardRow; quoteAt: number }[] = [];
  for (const { cand: c, quote } of input.priced) {
    const strikeCtx =
      c.shape === "strike" && input.spotOf && input.volOf
        ? { spot: input.spotOf(c.spotKey), dailyVol: input.volOf(c.asset, c.group) }
        : undefined;
    const read = readCandidate(c, quote, now, tf, strikeCtx);
    if (!read) continue;
    const { fit } = read;
    const corr = input.correlationOf(c.asset, c.group);
    if (!Number.isFinite(corr) || Math.abs(corr) < MIN_ABS_CORRELATION) continue;
    const weight = Math.abs(corr) * fit * liquidityOf(c.volume24hUsd, c);
    if (!(weight > 0)) continue;
    const market: BoardMarket = {
      id: c.id,
      venue: c.venue,
      question: c.question,
      asset: c.asset,
      group: c.group,
      upProbability: round(read.up, 4),
      shape: c.shape,
      changePts24h: read.changeUp === null ? null : round(read.changeUp, 2),
      direction: round(read.direction, 4),
      volume24hUsd: c.volume24hUsd === null ? null : round(c.volume24hUsd, 2),
      closesAt: c.closesAt,
      url: c.url,
    };
    if (c.shape === "strike") market.yesProbability = round(read.mid, 4);
    rows.push({ row: { ...market, correlation: clamp1(corr), horizonFit: fit, weight }, quoteAt: read.quoteAt });
  }
  rows.sort(
    ({ row: a }, { row: b }) => b.weight - a.weight || a.closesAt - b.closesAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
  // ONE STRIKE PER ASSET: the same strike repeats across dated ladders (a
  // $60k BTC rung every day of the week), and counting each would let one
  // asset's ladder fill the board. The heaviest rung of each asset stands.
  const strikeSeen = new Set<string>();
  const deduped = rows.filter(({ row }) => {
    if (row.shape !== "strike") return true;
    if (strikeSeen.has(row.asset)) return false;
    strikeSeen.add(row.asset);
    return true;
  });
  const kept = deduped.slice(0, MAX_BOARD_MARKETS);
  const sumW = kept.reduce((s, { row }) => s + row.weight, 0);
  const strength =
    kept.length === 0 || !(sumW > 0)
      ? null
      : round(clamp1(kept.reduce((s, { row }) => s + row.weight * row.direction * Math.sign(row.correlation), 0) / sumW), 4);
  const asOf = kept.length > 0 ? Math.min(...kept.map((r) => r.quoteAt)) : input.asOf;
  const keptStale = kept.some((r) => now - r.quoteAt > PRICE_TTL_MS + 5_000);
  const board: PredictionBoard = {
    coin: input.coin,
    tf,
    asset: input.traded.label,
    markets: kept.map(({ row }) => ({
      ...row,
      correlation: round(row.correlation, 3),
      horizonFit: round(row.horizonFit, 4),
      weight: round(row.weight, 4),
    })),
    strength,
    scanned: input.scanned,
    errors: input.errors,
    asOf,
  };
  if (input.stale || keptStale) board.stale = true;
  if (input.unread) board.unread = true;
  return board;
}

// ── Network and caches ─────────────────────────────────────────────────────

export interface BoardDeps {
  fetch?: typeof fetch;
  now?: () => number;
  /** The server env (MAX_AI_KALSHI). Default: process.env. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Shared across calls when given; otherwise a fresh one whenever `fetch`
   *  is injected (the check), else the module's own. */
  cache?: BoardCache;
  waitMs?: number;
  log?: (message: string) => void;
}

interface Slot<T> {
  value: T | null;
  goodAt: number;
  triedAt: number;
  ttl: number;
  failed: boolean;
  partial: boolean;
  inflight: Promise<void> | null;
}
const newSlot = <T>(): Slot<T> => ({ value: null, goodAt: 0, triedAt: -Infinity, ttl: 0, failed: false, partial: false, inflight: null });

export interface VenueScan {
  candidates: Candidate[];
  /** Open markets read, in scope or not. */
  markets: number;
  at: number;
  /** Some listing did not answer (or stopped early). */
  partial: boolean;
  /** Some listing, or a later page of one, did not answer. */
  unanswered?: boolean;
  /** A healthy listing stopped at its page cap: markets resolving at or
   *  after this moment (epoch ms) may not have been read. Polymarket lists by end date,
   *  ascending, so it is the last event read; Kalshi's order is not, so it is
   *  the scan's own time (anything may be missing). Null: nothing capped. */
  cappedFrom?: number | null;
}

export interface BoardCache {
  poly: Slot<VenueScan>;
  kalshi: Slot<VenueScan>;
  spot: Slot<{ mids: Map<string, number>; partial: boolean }>;
  /** Hyperliquid's builder venues (perpDexs). */
  dexes: Slot<Set<string>>;
  /** A builder venue's listed coins, per venue (LRU). */
  venues: Map<string, Slot<Set<string>>>;
  candles: Map<string, Slot<Map<number, number>>>;
  quotes: Map<string, Quote>;
  pricing: Record<Venue, Promise<void> | null>;
  priceFailAt: Record<Venue, number>;
}

export function createBoardCache(): BoardCache {
  return {
    poly: newSlot(),
    kalshi: newSlot(),
    spot: newSlot(),
    dexes: newSlot(),
    venues: new Map(),
    candles: new Map(),
    quotes: new Map(),
    pricing: { polymarket: null, kalshi: null },
    priceFailAt: { polymarket: -Infinity, kalshi: -Infinity },
  };
}

// On globalThis so a dev hot-reload keeps the cache instead of refetching.
const g = globalThis as typeof globalThis & { __maxAiPredictionBoardCache?: BoardCache };

interface Ctx {
  fetch: typeof fetch;
  now: () => number;
  env: Readonly<Record<string, string | undefined>>;
  cache: BoardCache;
  log: (message: string) => void;
}

function contextFor(deps?: BoardDeps): Ctx {
  const cache = deps?.cache ?? (deps?.fetch ? createBoardCache() : (g.__maxAiPredictionBoardCache ??= createBoardCache()));
  // A cache made by an older build of this module (kept on globalThis across
  // a dev hot reload) may lack the slots added since.
  const c = cache as Partial<BoardCache>;
  c.dexes ??= newSlot();
  c.venues ??= new Map();
  return {
    fetch: deps?.fetch ?? ((input, init) => fetch(input, init)),
    now: deps?.now ?? Date.now,
    env: deps?.env ?? process.env,
    cache,
    log: deps?.log ?? ((m) => console.warn(`[predictionBoard] ${m}`)),
  };
}

/** The reply's text, refused the moment it passes MAX_BODY_CHARS. Counted on
 *  the decoded stream as it arrives (the fetch has already inflated a gzip
 *  body there), so neither a chunked reply with no length nor a small gzip
 *  that inflates to gigabytes is ever held whole. */
async function readCapped(res: Response): Promise<string> {
  const body = res.body;
  if (!body) {
    const text = await res.text();
    if (text.length > MAX_BODY_CHARS) throw new Error("reply too large");
    return text;
  }
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_BODY_CHARS) {
      await reader.cancel().catch(() => {
        // The body is being abandoned: the error thrown next is the one
        // that matters.
      });
      throw new Error("reply too large");
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

async function getJson(ctx: Ctx, url: string, body?: unknown): Promise<unknown> {
  const res = await ctx.fetch(url, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? HEADERS : { ...HEADERS, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    void res.body?.cancel().catch(() => {
      // The body is being abandoned: the error thrown next is the one
      // that matters.
    });
    throw new Error(`HTTP ${res.status}`);
  }
  const declared = Number(res.headers?.get?.("content-length") ?? NaN);
  if (Number.isFinite(declared) && declared > MAX_BODY_CHARS) {
    void res.body?.cancel().catch(() => {
      // The body is being abandoned: the error thrown next is the one
      // that matters.
    });
    throw new Error("reply too large");
  }
  const text = await readCapped(res);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error("reply was not JSON");
  }
}

/** Stale-while-revalidate: a usable kept value is returned at once while a
 *  due refresh runs; with none, the refresh is waited for. */
async function readSlot<T>(
  ctx: Ctx,
  slot: Slot<T>,
  o: { ttl: number; failTtl: number; keepMs: number; partialOf?: (v: T) => boolean },
  load: () => Promise<T>
): Promise<{ value: T | null; failed: boolean; partial: boolean }> {
  const t = ctx.now();
  if (!slot.inflight && t - slot.triedAt >= slot.ttl) {
    slot.triedAt = t;
    slot.inflight = load()
      .then(
        (v) => {
          slot.value = v;
          slot.goodAt = ctx.now();
          slot.failed = false;
          slot.partial = o.partialOf?.(v) === true;
          slot.ttl = slot.partial ? o.failTtl : o.ttl;
        },
        () => {
          slot.failed = true;
          slot.ttl = o.failTtl;
        }
      )
      .finally(() => {
        slot.inflight = null;
      });
  }
  const usable = () => slot.value !== null && ctx.now() - slot.goodAt <= o.keepMs;
  if (slot.inflight && !usable()) await slot.inflight;
  return usable() ? { value: slot.value, failed: slot.failed, partial: slot.partial } : { value: null, failed: true, partial: false };
}

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// ── Polymarket ─────────────────────────────────────────────────────────────

async function readListing(ctx: Ctx, l: Listing, now: number): Promise<{ events: unknown[]; complete: boolean; failed?: boolean; frontier?: number }> {
  const events: unknown[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < l.maxPages; page++) {
    let body: unknown;
    try {
      body = await getJson(ctx, listingUrl(l, now, cursor));
      if (!isObj(body) || !Array.isArray(body.events)) throw new Error("unexpected reply shape");
    } catch (err) {
      // A later page failing keeps what the earlier pages read.
      if (page === 0) throw err;
      ctx.log(`Polymarket ${l.key}: page ${page + 1} did not answer; later events were not read.`);
      return { events, complete: false, failed: true };
    }
    const pageEvents = body.events.slice(0, 100);
    events.push(...pageEvents);
    const next = typeof body.next_cursor === "string" && CURSOR_RE.test(body.next_cursor) ? body.next_cursor : null;
    if (!next || pageEvents.length === 0) return { events, complete: true };
    cursor = next;
  }
  ctx.log(`Polymarket ${l.key}: stopped after ${l.maxPages} pages; later events were not read.`);
  // Listed by end date, ascending: what was not read resolves after the last
  // event read.
  const frontier = events.reduce<number>((t, e) => Math.max(t, (isObj(e) ? isoMs(e.endDate) : null) ?? -Infinity), -Infinity);
  return { events, complete: false, frontier: Number.isFinite(frontier) ? frontier : now };
}

async function loadPolymarket(ctx: Ctx): Promise<VenueScan> {
  const now = ctx.now();
  const results = await Promise.all(
    polyListings().map((l) =>
      readListing(ctx, l, now).catch(() => {
        ctx.log(`Polymarket ${l.key}: did not answer.`);
        return null;
      })
    )
  );
  if (results.every((r) => r === null)) throw new Error("no Polymarket listing answered");
  const events = new Map<string, unknown>();
  for (const r of results) {
    for (const e of r?.events ?? []) {
      const id = isObj(e) ? str(e.id, 64) : null;
      if (id && !events.has(id)) events.set(id, e);
    }
  }
  const candidates = new Map<string, Candidate>();
  let markets = 0;
  for (const e of events.values()) {
    const parsed = parsePolyEvent(e, now);
    markets += parsed.markets;
    for (const c of parsed.candidates) if (!candidates.has(c.id)) candidates.set(c.id, c);
  }
  const capped = results.filter((r) => r !== null && !r.complete && !r.failed).map((r) => r!.frontier ?? now);
  return {
    candidates: [...candidates.values()],
    markets,
    at: now,
    partial: results.some((r) => r === null || !r.complete),
    unanswered: results.some((r) => r === null || r.failed === true),
    cappedFrom: capped.length > 0 ? Math.min(...capped) : null,
  };
}

async function fetchPolyQuotes(ctx: Ctx, tokens: readonly string[]): Promise<Map<string, Quote>> {
  const out = new Map<string, Quote>();
  for (let i = 0; i < tokens.length; i += CLOB_TOKENS_PER_CALL) {
    const chunk = tokens.slice(i, i + CLOB_TOKENS_PER_CALL);
    const body = chunk.flatMap((t) => [
      { token_id: t, side: "BUY" },
      { token_id: t, side: "SELL" },
    ]);
    const reply = await getJson(ctx, CLOB_PRICES_URL, body);
    for (const [k, q] of parseClobPrices(reply, chunk, ctx.now())) out.set(k, q);
  }
  return out;
}

// ── Kalshi (only ever reached with MAX_AI_KALSHI "on") ─────────────────────

async function readKalshiSeries(ctx: Ctx, s: KalshiSeries, now: number): Promise<{ markets: unknown[]; complete: boolean }> {
  const minClose = Math.floor(now / 1000);
  const maxClose = minClose + Math.floor(SCAN_SPAN_MS / 1000);
  const markets: unknown[] = [];
  let cursor = "";
  for (let page = 0; page < KALSHI_PAGES; page++) {
    const url =
      `${KALSHI_MARKETS_URL}?series_ticker=${s.series}&limit=1000&min_close_ts=${minClose}&max_close_ts=${maxClose}` +
      (cursor ? `&cursor=${encodeURIComponent(cursor)}` : "");
    const body = await getJson(ctx, url);
    if (!isObj(body) || !Array.isArray(body.markets)) throw new Error("unexpected reply shape");
    markets.push(...body.markets.slice(0, 1000));
    const next = typeof body.cursor === "string" && CURSOR_RE.test(body.cursor) ? body.cursor : "";
    if (!next || body.markets.length === 0) return { markets, complete: true };
    cursor = next;
  }
  ctx.log(`Kalshi ${s.series}: stopped after ${KALSHI_PAGES} pages; later markets were not read.`);
  return { markets, complete: false };
}

async function loadKalshi(ctx: Ctx): Promise<VenueScan> {
  const now = ctx.now();
  const results = await mapLimit(KALSHI_SERIES, KALSHI_CONCURRENCY, (s) =>
    readKalshiSeries(ctx, s, now).then(
      (r) => ({ s, r }),
      () => {
        ctx.log(`Kalshi ${s.series}: did not answer.`);
        return { s, r: null };
      }
    )
  );
  if (results.every((x) => x.r === null)) throw new Error("no Kalshi series answered");
  const candidates = new Map<string, Candidate>();
  let markets = 0;
  for (const { s, r } of results) {
    for (const raw of r?.markets ?? []) {
      if (!isObj(raw) || raw.status !== "active") continue;
      markets += 1;
      const c = parseKalshiMarket(raw, s, now);
      if (c && !candidates.has(c.id)) candidates.set(c.id, c);
    }
  }
  return {
    candidates: [...candidates.values()],
    markets,
    at: now,
    partial: results.some((x) => x.r === null || !x.r.complete),
    unanswered: results.some((x) => x.r === null),
    // Not listed by close time: a capped series may hide anything.
    cappedFrom: results.some((x) => x.r !== null && !x.r.complete) ? now : null,
  };
}

async function fetchKalshiQuotes(ctx: Ctx, tickers: readonly string[]): Promise<Map<string, Quote>> {
  const out = new Map<string, Quote>();
  for (let i = 0; i < tickers.length; i += KALSHI_TICKERS_PER_CALL) {
    const chunk = tickers.slice(i, i + KALSHI_TICKERS_PER_CALL);
    const reply = await getJson(ctx, `${KALSHI_MARKETS_URL}?tickers=${chunk.map(encodeURIComponent).join(",")}`);
    for (const [k, q] of parseKalshiQuotes(reply, chunk, ctx.now())) out.set(k, q);
  }
  return out;
}

/** FOR THE CHECK ONLY: the Kalshi scan and price read against an injected
 *  fetch (there is no default, so app code cannot reach Kalshi through it
 *  around the MAX_AI_KALSHI switch). */
export async function kalshiReadsForCheck(
  injected: typeof fetch,
  now: number
): Promise<{ scan: VenueScan; quotes: Map<string, Quote> }> {
  const ctx = contextFor({ fetch: injected, now: () => now, env: {}, log: () => {} });
  const scan = await loadKalshi(ctx);
  const picked = selectQuotable(scan.candidates, null, now);
  return { scan, quotes: await fetchKalshiQuotes(ctx, picked.map((c) => c.quoteKey)) };
}

// ── Live odds for the selected candidates (per key, one minute) ───────────

async function ensureQuotes(ctx: Ctx, venue: Venue, cands: readonly Candidate[]): Promise<{ failed: boolean }> {
  const c = ctx.cache;
  const keys = [...new Set(cands.map((x) => x.quoteKey))];
  const due = () => {
    const t = ctx.now();
    return keys.filter((k) => {
      const q = c.quotes.get(`${venue}:${k}`);
      return !q || t - q.at >= PRICE_TTL_MS;
    });
  };
  let need = due();
  if (need.length === 0) return { failed: false };
  // Wait for a read in flight, and for the one a waiter woken before us has
  // just started: only one read per venue at a time, however many boards ask.
  while (c.pricing[venue]) {
    await c.pricing[venue];
    need = due();
    if (need.length === 0) return { failed: false };
  }
  if (ctx.now() - c.priceFailAt[venue] < PRICE_RETRY_MS) return { failed: true };
  let failed = false;
  const cap = venue === "polymarket" ? MAX_POLY_TOKENS : MAX_KALSHI_TICKERS;
  const run = (venue === "polymarket" ? fetchPolyQuotes(ctx, need.slice(0, cap)) : fetchKalshiQuotes(ctx, need.slice(0, cap))).then(
    (got) => {
      for (const [k, q] of got) c.quotes.set(`${venue}:${k}`, q);
      c.priceFailAt[venue] = -Infinity;
    },
    () => {
      failed = true;
      c.priceFailAt[venue] = ctx.now();
    }
  );
  c.pricing[venue] = run.finally(() => {
    c.pricing[venue] = null;
  });
  await c.pricing[venue];
  // Forget what no board may show any more.
  const t = ctx.now();
  for (const [k, q] of c.quotes) if (t - q.at > PRICE_KEEP_MS) c.quotes.delete(k);
  return { failed };
}

// ── Hyperliquid: spot and daily candles ────────────────────────────────────

async function loadSpot(ctx: Ctx): Promise<{ mids: Map<string, number>; partial: boolean }> {
  const [main, xyz] = await Promise.all([
    getJson(ctx, HL_MAINNET_INFO_URL, { type: "allMids" }).then(parseAllMids),
    getJson(ctx, HL_MAINNET_INFO_URL, { type: "allMids", dex: "xyz" })
      .then(parseAllMids)
      .catch(() => null),
  ]);
  // A reply with no usable price is a failed read, not an empty market.
  if (main.size === 0) throw new Error("no mids");
  const mids = new Map(main);
  for (const [k, v] of xyz ?? []) if (k.startsWith("xyz:")) mids.set(k, v);
  return { mids, partial: xyz === null };
}

/** perpDexs → the builder venues' names ([null, {name: "xyz"}, …]). */
export function parseDexes(body: unknown): Set<string> {
  if (!Array.isArray(body)) throw new Error("unexpected reply shape");
  const out = new Set<string>();
  for (const d of body.slice(0, 200)) {
    const name = isObj(d) ? str(d.name, 20) : null;
    if (name && /^[A-Za-z0-9]{1,20}$/.test(name)) out.add(name);
  }
  return out;
}

/** Whether Hyperliquid lists the TRADED coin, so its own candles may be read
 *  (a made-up string must cost no candle read). The main venue and xyz are
 *  in the board's own mids. Another builder venue's coins are in that
 *  venue's own allMids, read only for a venue perpDexs lists, so a made-up
 *  prefix costs one shared, cached read and no more. Null: it could not be
 *  confirmed (a read failed), which the board says. */
async function tradedListing(ctx: Ctx, coin: string, spot: { mids: Map<string, number>; partial: boolean }): Promise<boolean | null> {
  if (spot.mids.has(coin)) return true;
  const i = coin.indexOf(":");
  const dex = i < 0 ? "" : coin.slice(0, i);
  if (dex === "") return false;
  if (dex === "xyz") return spot.partial ? null : false;
  const dexes = await readSlot(ctx, ctx.cache.dexes, { ttl: DEXES_TTL_MS, failTtl: DEXES_FAIL_TTL_MS, keepMs: DEXES_KEEP_MS }, async () =>
    parseDexes(await getJson(ctx, HL_MAINNET_INFO_URL, { type: "perpDexs" }))
  );
  if (!dexes.value) return null;
  if (!dexes.value.has(dex)) return false;
  const v = ctx.cache.venues;
  let slot = v.get(dex);
  if (slot) {
    v.delete(dex);
    v.set(dex, slot);
  } else {
    if (v.size >= MAX_VENUE_LISTINGS) {
      const oldest = v.keys().next().value;
      if (oldest !== undefined) v.delete(oldest);
    }
    slot = newSlot<Set<string>>();
    v.set(dex, slot);
  }
  const listed = await readSlot(ctx, slot, { ttl: SPOT_TTL_MS, failTtl: SPOT_FAIL_TTL_MS, keepMs: SPOT_KEEP_MS }, async () => {
    const mids = parseAllMids(await getJson(ctx, HL_MAINNET_INFO_URL, { type: "allMids", dex }));
    return new Set([...mids.keys()].filter((k) => k.startsWith(`${dex}:`)));
  });
  return listed.value ? listed.value.has(coin) : null;
}

async function dailyCloses(ctx: Ctx, coin: string): Promise<Map<number, number> | null> {
  const c = ctx.cache.candles;
  let slot = c.get(coin);
  if (slot) {
    // Least recently USED goes first: a hit moves the series to the back.
    c.delete(coin);
    c.set(coin, slot);
  } else {
    if (c.size >= MAX_CANDLE_COINS) {
      const oldest = c.keys().next().value;
      if (oldest !== undefined) c.delete(oldest);
    }
    slot = newSlot<Map<number, number>>();
    c.set(coin, slot);
  }
  const r = await readSlot(ctx, slot, { ttl: CANDLE_TTL_MS, failTtl: CANDLE_FAIL_TTL_MS, keepMs: CANDLE_KEEP_MS }, async () => {
    const now = ctx.now();
    const body = await getJson(ctx, HL_MAINNET_INFO_URL, {
      type: "candleSnapshot",
      req: { coin, interval: "1d", startTime: now - (CORR_WINDOW + 10) * DAY, endTime: now },
    });
    return parseCandles(body, now);
  });
  return r.value;
}

/** The signed correlation of every asset on the board with the traded coin:
 *  realised from daily candles when both series are long enough, else the
 *  static prior. `failed`: some series could not be read. */
/** Daily volatility: the standard deviation of daily log returns over the
 *  last CORR_WINDOW days, with at least MIN_RETURNS of them; else null. */
export function dailyVolatility(closes: ReadonlyMap<number, number>): number | null {
  const days = [...closes.keys()].sort((a, b) => a - b).slice(-(CORR_WINDOW + 1));
  const r: number[] = [];
  for (let i = 1; i < days.length; i++) {
    const a = closes.get(days[i - 1])!;
    const b = closes.get(days[i])!;
    if (a > 0 && b > 0) r.push(Math.log(b / a));
  }
  if (r.length < MIN_RETURNS) return null;
  const mean = r.reduce((x, y) => x + y, 0) / r.length;
  const v = r.reduce((x, y) => x + (y - mean) ** 2, 0) / (r.length - 1);
  return v > 0 ? Math.sqrt(v) : null;
}

async function correlations(
  ctx: Ctx,
  traded: TradedAsset,
  assets: readonly { asset: string; group: AssetGroup; shape: "updown" | "strike" }[],
  mids: ReadonlyMap<string, number> | null,
  listed: boolean | null
): Promise<{
  of: (asset: string, group: AssetGroup) => number;
  volOf: (asset: string, group: AssetGroup) => number | null;
  failed: boolean;
}> {
  const xyzListed = mids ? new Set([...mids.keys()].filter((k) => k.startsWith("xyz:"))) : null;
  // An asset is the TRADED one only by label AND group: main-venue SPX (the
  // SPX6900 coin) is crypto, the S&P 500 is "SPX" too but an index.
  const isTraded = (asset: string, group: AssetGroup) => asset === traded.label && group === traded.group;
  const keyOf = (asset: string, group: AssetGroup) => `${group}|${asset}`;
  // The traded coin's own candles are read only for a coin Hyperliquid lists
  // (tradedListing): any string the route accepts would otherwise cost a
  // candle read, and a cache slot. Another coin falls back to the static
  // table; one whose listing could not be confirmed says so.
  const tradedKnown = listed === true;
  // For correlation: each other asset's proxy coin.
  const want = new Map<string, string>();
  for (const a of assets) {
    const k = keyOf(a.asset, a.group);
    if (isTraded(a.asset, a.group) || want.has(k)) continue;
    const coin = proxyCoin(a.asset, a.group, xyzListed);
    if (coin && coin !== traded.coin) want.set(k, coin);
  }
  // For a strike's direction: its asset's volatility, read on the series its
  // spot comes from (the asset's own reference coin: BTC for a BTC strike
  // whichever venue's bitcoin is traded, xyz:SP500 for the S&P). Without
  // spot no strike can be read, so none is asked for.
  const volWant = new Map<string, string>();
  for (const a of mids ? assets : []) {
    const k = keyOf(a.asset, a.group);
    if (a.shape !== "strike" || volWant.has(k)) continue;
    const coin = proxyCoin(a.asset, a.group, xyzListed);
    if (coin) volWant.set(k, coin);
  }
  // The traded coin's listing could not be confirmed while its series was
  // wanted for a correlation: the board says so.
  let failed = listed === null && want.size > 0;
  const needTraded = tradedKnown && (want.size > 0 || [...volWant.values()].includes(traded.coin));
  const tradedSeries = needTraded ? await dailyCloses(ctx, traded.coin) : null;
  if (needTraded && tradedSeries === null) failed = true;
  const series = new Map<string, Map<number, number> | null>();
  if (tradedSeries) series.set(traded.coin, tradedSeries);
  const corrCoins = new Set(tradedSeries ? want.values() : []);
  // A strike's reference coin can be the traded coin itself (a BTC strike
  // while BTC is traded): read once, through the traded series when that was
  // read. Every coin here comes from a venue's market, never from the
  // request, so none of these reads is the caller's to multiply.
  const coins = [...new Set([...corrCoins, ...volWant.values()])].filter((c) => !(tradedSeries && c === traded.coin));
  const got = await mapLimit(coins, CANDLE_CONCURRENCY, (coin) => dailyCloses(ctx, coin));
  coins.forEach((coin, i) => {
    series.set(coin, got[i]);
    // A correlation read that failed is said; a volatility-only read that
    // failed just leaves that strike without a direction.
    if (got[i] === null && corrCoins.has(coin)) failed = true;
  });
  const memo = new Map<string, number>();
  const of = (asset: string, group: AssetGroup): number => {
    if (isTraded(asset, group)) return 1;
    const k = keyOf(asset, group);
    const hit = memo.get(k);
    if (hit !== undefined) return hit;
    const coin = want.get(k);
    const s = coin ? series.get(coin) : null;
    const measured = tradedSeries && s ? realizedCorrelation(tradedSeries, s) : null;
    const value = measured ?? staticCorrelation({ label: traded.label, group: traded.group }, { label: asset, group });
    memo.set(k, value);
    return value;
  };
  const volOf = (asset: string, group: AssetGroup): number | null => {
    const coin = volWant.get(keyOf(asset, group));
    const s = coin ? series.get(coin) : null;
    return s ? dailyVolatility(s) : null;
  };
  return { of, volOf, failed };
}

/** For the self-check only: the correlation step and the traded coin's
 *  listing, on the check's fake network. `fetch` is required, so these can
 *  never reach the real network or the shared cache (a fresh cache each
 *  call). */
export function correlationsForCheck(
  deps: BoardDeps & { fetch: typeof fetch },
  coin: string,
  assets: readonly { asset: string; group: AssetGroup; shape: "updown" | "strike" }[],
  mids: ReadonlyMap<string, number> | null,
  listed: boolean | null
) {
  return correlations(contextFor(deps), tradedAssetOf(coin), assets, mids, listed);
}
export function tradedListingForCheck(deps: BoardDeps & { fetch: typeof fetch }, coin: string, spot: { mids: Map<string, number>; partial: boolean }) {
  return tradedListing(contextFor(deps), coin, spot);
}

// ── The entry point ────────────────────────────────────────────────────────

export const BOARD_ERRORS = {
  polyDown: "Polymarket did not answer.",
  polyKept: "Polymarket did not answer; the markets read before are shown.",
  polyPart: "Part of Polymarket's listings did not answer.",
  polyPrices: "Polymarket odds did not answer.",
  kalshiDown: "Kalshi did not answer.",
  kalshiKept: "Kalshi did not answer; the markets read before are shown.",
  kalshiPart: "Part of Kalshi's listings did not answer.",
  kalshiPrices: "Kalshi odds did not answer.",
  spot: "Hyperliquid prices did not answer; strike markets and measured correlations are left out.",
  candles: "Hyperliquid candles did not answer for some assets; their correlation is the fixed table.",
  slow: "Prediction markets were still being read; the next refresh picks them up.",
  input: "Unknown market or timeframe.",
  broken: "The board could not be built.",
} as const;

function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      }
    );
  });
}

async function assemble(ctx: Ctx, coin: string, tf: ConfidenceTf): Promise<PredictionBoard> {
  const now = ctx.now();
  const traded = tradedAssetOf(coin);
  const kalshiOn = kalshiEnabled(ctx.env);
  const scanOpts = { ttl: DISCOVERY_TTL_MS, failTtl: DISCOVERY_FAIL_TTL_MS, keepMs: DISCOVERY_KEEP_MS, partialOf: (v: VenueScan) => v.partial };
  const [spotR, polyR, kalR] = await Promise.all([
    readSlot(ctx, ctx.cache.spot, { ttl: SPOT_TTL_MS, failTtl: SPOT_FAIL_TTL_MS, keepMs: SPOT_KEEP_MS }, () => loadSpot(ctx)),
    readSlot(ctx, ctx.cache.poly, scanOpts, () => loadPolymarket(ctx)),
    kalshiOn ? readSlot(ctx, ctx.cache.kalshi, scanOpts, () => loadKalshi(ctx)) : Promise.resolve(null),
  ]);

  const errors: string[] = [];
  let stale = false;
  if (!polyR.value) errors.push(BOARD_ERRORS.polyDown);
  else if (polyR.failed) {
    errors.push(BOARD_ERRORS.polyKept);
    stale = true;
  } else if (polyR.partial) errors.push(BOARD_ERRORS.polyPart);
  if (kalR) {
    if (!kalR.value) errors.push(BOARD_ERRORS.kalshiDown);
    else if (kalR.failed) {
      errors.push(BOARD_ERRORS.kalshiKept);
      stale = true;
    } else if (kalR.partial) errors.push(BOARD_ERRORS.kalshiPart);
  }
  const mids = spotR.value?.mids ?? null;
  if (!mids) errors.push(BOARD_ERRORS.spot);

  const polySel = polyR.value ? selectQuotable(polyR.value.candidates, mids, now) : [];
  const kalSel = kalR?.value ? selectQuotable(kalR.value.candidates, mids, now) : [];
  const [polyQ, kalQ] = await Promise.all([
    polySel.length > 0 ? ensureQuotes(ctx, "polymarket", polySel) : Promise.resolve({ failed: false }),
    kalSel.length > 0 ? ensureQuotes(ctx, "kalshi", kalSel) : Promise.resolve({ failed: false }),
  ]);
  if (polyQ.failed) errors.push(BOARD_ERRORS.polyPrices);
  if (kalQ.failed) errors.push(BOARD_ERRORS.kalshiPrices);

  // Only what can be on this board is read further: candles are asked for
  // the assets of markets inside the window with a live book and a direction.
  const priced = [...polySel, ...kalSel]
    .map((c) => ({ cand: c, quote: ctx.cache.quotes.get(`${c.venue}:${c.quoteKey}`) ?? null }))
    .filter((p) => quotable(p.cand, p.quote, now, tf) !== null);
  // Without spot nothing is measured (the spot line says so): no listing or
  // candle read is made.
  const listed = spotR.value ? await tradedListing(ctx, traded.coin, spotR.value) : false;
  const corr = await correlations(
    ctx,
    traded,
    priced.map((p) => p.cand),
    mids,
    listed
  );
  if (corr.failed) errors.push(BOARD_ERRORS.candles);
  // The odds themselves could not all be read: an empty board is then not an
  // empty horizon (the other lines are about the reading, not the odds).
  // Without spot no strike market can be read either; a listing that did not
  // answer (part of a venue) may have held the horizon's markets; and a
  // listing that stopped at its page cap hides only what resolves after its
  // last event, which matters only when this horizon reaches that far.
  const horizonEnd = now + TF_HORIZON[tf].maxMs;
  // (A scan cached by an older build, without `unanswered`, falls back to
  // `partial`.)
  const notAllRead = (v: VenueScan | null | undefined) =>
    !v || (v.unanswered ?? v.partial) === true || (v.cappedFrom != null && v.cappedFrom <= horizonEnd);
  const unread = notAllRead(polyR.value) || polyQ.failed || mids === null || (kalR !== null && (notAllRead(kalR.value) || kalQ.failed));

  const discoveredAt = Math.min(polyR.value?.at ?? now, kalR?.value?.at ?? now);
  return buildBoard({
    coin,
    tf,
    now,
    traded,
    priced,
    correlationOf: corr.of,
    spotOf: (key) => spotFor(mids, key),
    volOf: corr.volOf,
    scanned: { polymarket: polyR.value?.markets ?? 0, kalshi: kalR?.value?.markets ?? 0 },
    errors,
    asOf: discoveredAt,
    stale,
    unread,
  });
}

/** The prediction-market board for one traded coin and Confidence timeframe.
 *  Never throws and never rejects: a failure is an empty board (strength
 *  null) with a line in `errors`. Discovery is cached 2.5 minutes, odds one
 *  minute, spot one minute, daily candles six hours; concurrent callers share
 *  each read. Passing `deps.fetch` (the check) uses a fresh cache. */
export async function getPredictionBoard(coin: string, tf: ConfidenceTf, deps?: BoardDeps): Promise<PredictionBoard> {
  const safeCoin = typeof coin === "string" ? coin.slice(0, 41) : "";
  const safeTf: ConfidenceTf = isConfidenceTf(tf) ? tf : "1h";
  let started = Date.now();
  const empty = (error: string, flags: Pick<PredictionBoard, "unread" | "pending"> = {}): PredictionBoard => ({
    coin: safeCoin,
    tf: safeTf,
    asset: isBoardCoin(safeCoin) ? tradedAssetOf(safeCoin).label : "",
    markets: [],
    strength: null,
    scanned: { polymarket: 0, kalshi: 0 },
    errors: [error],
    asOf: started,
    ...flags,
  });
  try {
    const ctx = contextFor(deps);
    started = ctx.now();
    if (!isBoardCoin(coin) || !isConfidenceTf(tf)) return { ...empty(BOARD_ERRORS.input), receivedAt: started, servedAt: ctx.now() };
    const board = await within(
      assemble(ctx, coin, tf).catch(() => empty(BOARD_ERRORS.broken, { unread: true })),
      deps?.waitMs ?? BOARD_WAIT_MS
    );
    // Still reading when the wait ran out: nothing failed, and the read goes
    // on into the cache, so the client asks again within seconds.
    const out = board ?? empty(BOARD_ERRORS.slow, { pending: true });
    // The server's clock when the request came in and as the board is sent:
    // the client reads its offset from them and trims closed markets on it.
    return { ...out, receivedAt: started, servedAt: ctx.now() };
  } catch {
    return { ...empty(BOARD_ERRORS.broken, { unread: true }), receivedAt: started, servedAt: Date.now() };
  }
}
