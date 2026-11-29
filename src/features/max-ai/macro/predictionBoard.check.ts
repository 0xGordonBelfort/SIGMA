// Runnable self-check for the prediction-market board (predictionBoard.ts):
//   NODE_OPTIONS=--conditions=react-server npx tsx src/features/max-ai/macro/predictionBoard.check.ts
// (the condition is what lets `import "server-only"` load outside Next — the
// same switch coinglass.check.ts and package.json's verify:robinhood-nft use).
// Prints one PASS / FAIL line per case and exits non-zero on any failure.
//
// FIXTURES ONLY. Global fetch is replaced before anything runs, so a real
// request fails the run; every read goes through an injected fake that
// answers from the fixtures below and records each URL (a request to any
// host or path it does not know also fails the run). The Polymarket and
// Hyperliquid fixtures follow replies seen live on 2026-11-29 (00:10–00:30
// UTC), trimmed to the fields read. The Kalshi fixtures are built from the
// example records in the API research (2026-11-28, 23:39 UTC); two are marked
// CONSTRUCTED (same shape, invented values) where the research had no record
// for the case. No request is ever made to a Kalshi host, and the Kalshi
// switch is never turned on here: the Kalshi reader is exercised through its
// parsers and kalshiReadsForCheck, which only runs against an injected fetch.
// The daily candles are synthetic (a seeded generator) so every correlation
// is known. Nothing here may reach the UI.
import { HL_MAINNET_INFO_URL } from "@/features/perps/config";
import { TF_HORIZON, type ConfidenceTf } from "../confidence/timeframes";
import type { PredictionBoard } from "../confidence/types";
import {
  BOARD_ERRORS,
  DECIDED,
  DEFAULT_LIQUIDITY,
  NO_TRADE_LIQUIDITY,
  dailyVolatility,
  normCdf,
  priorSessionClose,
  strikeDirection,
  STRIKE_MIN_SIGMA,
  parseDexes,
  correlationsForCheck,
  tradedListingForCheck,
  HORIZON_FLOOR,
  KALSHI_HOSTS,
  KALSHI_MARKETS_URL,
  KALSHI_SERIES,
  MAX_BOARD_MARKETS,
  MAX_SPREAD,
  MIN_ABS_CORRELATION,
  POLY_TAGS,
  UPDOWN_BANDS,
  buildBoard,
  createBoardCache,
  getPredictionBoard,
  horizonFit,
  isBoardCoin,
  kalshiDayChange,
  kalshiEnabled,
  kalshiReadsForCheck,
  kalshiStrike,
  liquidityOf,
  nearestStrike,
  parseAllMids,
  parseCandles,
  parseClobPrices,
  parseKalshiMarket,
  parseKalshiQuotes,
  parseList,
  parsePolyEvent,
  parseStrike,
  readDirection,
  realizedCorrelation,
  selectQuotable,
  spotFor,
  staticCorrelation,
  tradedAssetOf,
  usableBook,
  type BoardInput,
  type Candidate,
  type KalshiSeries,
  type Quote,
} from "./predictionBoard";

let failed = 0;
function check(name: string, ok: boolean, got: string) {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${got}`);
}
const near = (a: number | null | undefined, b: number, eps = 1e-6) => typeof a === "number" && Math.abs(a - b) <= eps;

// ── No network, ever ──────────────────────────────────────────────────────
let netAttempts = 0;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  netAttempts += 1;
  throw new Error(`network is disabled in the check (${String(input).slice(0, 80)})`);
}) as typeof fetch;
delete process.env.MAX_AI_KALSHI;

// ── Clocks ────────────────────────────────────────────────────────────────
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
/** Polymarket / Hyperliquid fixtures: 00:17:30 UTC, inside the 00:15 5-minute
 *  window (btc-updown-5m-1795911300). */
const NOW = Date.parse("2026-11-29T00:17:30Z");
/** Kalshi fixtures: inside the 23:30–23:45 BTC 15-minute window. */
const NOW_K = Date.parse("2026-11-28T23:40:00Z");
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

// ── Fake fetch ────────────────────────────────────────────────────────────
type Handler = (url: URL, body: unknown) => Response | Promise<Response>;
const unexpected: string[] = [];
/** Every candleSnapshot coin asked for, in order (all runs). */
const CANDLE_ASKS: string[] = [];
function fakeFetch(handler: Handler, log?: string[]): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(href);
    log?.push(url.href);
    let body: unknown = undefined;
    if (typeof init?.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    const req = (body as { type?: string; req?: { coin?: string } } | undefined) ?? undefined;
    if (req?.type === "candleSnapshot" && typeof req.req?.coin === "string") CANDLE_ASKS.push(req.req.coin);
    return handler(url, body);
  }) as typeof fetch;
}
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });

// ── Polymarket fixtures (shapes as Gamma returned them) ──────────────────
const tag = (id: number, slug: string) => ({ id: String(id), slug, label: slug });
const CRYPTO_TAGS = [tag(21, "crypto"), tag(1312, "crypto-prices"), tag(102169, "hide-from-new")];
const EQUITY_TAGS = [tag(102676, "equities"), tag(604, "stocks"), tag(120, "finance")];

function market(o: {
  id: string;
  question: string;
  outcomes: string;
  tokens: string;
  start?: number | null;
  end: number;
  bid?: number | null;
  ask?: number | null;
  vol?: number | null;
  change?: number | null;
  label?: string;
  config?: string;
}) {
  return {
    id: o.id,
    question: o.question,
    outcomes: o.outcomes,
    outcomePrices: '["0.5", "0.5"]',
    clobTokenIds: o.tokens,
    groupItemTitle: o.label,
    bestBid: o.bid ?? null,
    bestAsk: o.ask ?? null,
    eventStartTime: o.start == null ? null : iso(o.start),
    endDate: iso(o.end),
    volume24hr: o.vol ?? null,
    oneDayPriceChange: o.change ?? null,
    cryptoMarketConfig: o.config ? { id: `${o.config}-x`, asset: o.config, duration: "5m" } : undefined,
    active: true,
    closed: false,
    acceptingOrders: true,
  };
}
function event(o: { id: string; slug: string; title: string; end: number; start?: number; tags: unknown[]; markets: unknown[] }) {
  return {
    id: o.id,
    slug: o.slug,
    title: o.title,
    startTime: o.start === undefined ? null : iso(o.start),
    endDate: iso(o.end),
    active: true,
    closed: false,
    tags: o.tags,
    markets: o.markets,
  };
}
const UP_DOWN = '["Up", "Down"]';
const YES_NO = '["Yes", "No"]';
const T5 = Date.parse("2026-11-29T00:15:00Z");

// The live window's own volume is window-to-date ($20.25 a minute in); its
// series carries the recurring market's 24-hour figure, which is read.
const btc5Now = {
  ...event({
    id: "e-btc5",
    slug: "btc-updown-5m-1795911300",
    title: "Bitcoin Up or Down - November 28, 7:15PM-7:20PM ET",
    start: T5,
    end: T5 + 5 * MIN,
    tags: [tag(102127, "up-or-down"), ...CRYPTO_TAGS, tag(102892, "5M")],
    markets: [
      market({ id: "m-btc5", question: "Bitcoin Up or Down - November 28, 7:15PM-7:20PM ET", outcomes: UP_DOWN, tokens: '["111", "112"]', start: T5, end: T5 + 5 * MIN, bid: 0.5, ask: 0.51, vol: 20.25, config: "btc" }),
    ],
  }),
  series: [{ id: "10684", slug: "btc-up-or-down-5m", recurrence: "5m", volume24hr: 8500682.785776, volume: 64402.31 }],
};
// Pre-created: opens at 00:20, 150 s after NOW.
const btc5Next = event({
  id: "e-btc5n",
  slug: "btc-updown-5m-1795911600",
  title: "Bitcoin Up or Down - November 28, 7:20PM-7:25PM ET",
  start: T5 + 5 * MIN,
  end: T5 + 10 * MIN,
  tags: [tag(102127, "up-or-down"), ...CRYPTO_TAGS, tag(102892, "5M")],
  markets: [
    market({ id: "m-btc5n", question: "Bitcoin Up or Down - November 28, 7:20PM-7:25PM ET", outcomes: UP_DOWN, tokens: '["121", "122"]', start: T5 + 5 * MIN, end: T5 + 10 * MIN, bid: 0.5, ask: 0.51, config: "btc" }),
  ],
});
// Outcomes in the other order: the Up token is the SECOND id, and the venue's
// change (quoted for the first outcome, Down) is mirrored.
const eth15 = event({
  id: "e-eth15",
  slug: "eth-updown-15m-1795911300",
  title: "Ethereum Up or Down - November 28, 7:15PM-7:30PM ET",
  start: T5,
  end: T5 + 15 * MIN,
  tags: [tag(102127, "up-or-down"), ...CRYPTO_TAGS, tag(102467, "15M")],
  markets: [
    market({ id: "m-eth15", question: "Ethereum Up or Down - November 28, 7:15PM-7:30PM ET", outcomes: '["Down", "Up"]', tokens: '["131", "132"]', start: T5, end: T5 + 15 * MIN, bid: 0.58, ask: 0.6, change: 0.04, config: "eth" }),
  ],
});
const T1H = Date.parse("2026-11-29T00:00:00Z");
const sol1h = event({
  id: "e-sol1h",
  slug: "sol-updown-1h-1795910400",
  title: "Solana Up or Down - November 28, 7PM ET",
  start: T1H,
  end: T1H + HOUR,
  tags: [tag(102127, "up-or-down"), ...CRYPTO_TAGS, tag(102175, "1H")],
  markets: [
    market({ id: "m-sol1h", question: "Solana Up or Down - November 28, 7PM ET", outcomes: UP_DOWN, tokens: '["141", "142"]', start: T1H, end: T1H + HOUR, bid: 0.26, ask: 0.27, vol: 177.392157, change: -0.24, config: "sol" }),
  ],
});
const T1D = Date.parse("2026-11-28T17:00:00Z");
const btc1d = event({
  id: "e-btc1d",
  slug: "btc-updown-1d-1795885200",
  title: "Bitcoin Up or Down on November 29?",
  start: T1D,
  end: T1D + DAY,
  tags: [tag(102127, "up-or-down"), ...CRYPTO_TAGS, tag(102281, "daily")],
  markets: [
    market({ id: "m-btc1d", question: "Bitcoin Up or Down on November 29?", outcomes: UP_DOWN, tokens: '["181", "182"]', start: T1D, end: T1D + DAY, bid: 0.38, ask: 0.39, vol: 4546.688155, change: -0.115, config: "btc" }),
  ],
});
const LADDER_END = Date.parse("2026-11-29T17:00:00Z");
const btcLadder = event({
  id: "e-btcabove",
  slug: "bitcoin-above-on-november-29-2026",
  title: "Bitcoin above ___ on November 29?",
  end: LADDER_END,
  tags: [...CRYPTO_TAGS, tag(102516, "multi-strikes"), tag(102264, "weekly")],
  markets: [
    market({ id: "m-btc58k", label: "58,000", question: "Will the price of Bitcoin be above $58,000 on November 29?", outcomes: YES_NO, tokens: '["151", "1510"]', end: LADDER_END, bid: 0.904, ask: 0.915, vol: 16294.33, change: -0.0245 }),
    market({ id: "m-btc60k", label: "60,000", question: "Will the price of Bitcoin be above $60,000 on November 29?", outcomes: YES_NO, tokens: '["152", "1520"]', end: LADDER_END, bid: 0.22, ask: 0.23, vol: 10586.966122, change: -0.27 }),
    market({ id: "m-btc62k", label: "62,000", question: "Will the price of Bitcoin be above $62,000 on November 29?", outcomes: YES_NO, tokens: '["153", "1530"]', end: LADDER_END, bid: 0.014, ask: 0.015, vol: 14499.56, change: -0.0405 }),
  ],
});
const ETH_LADDER_END = Date.parse("2026-12-02T17:00:00Z");
const ethLadder = event({
  id: "e-ethabove",
  slug: "ethereum-above-on-december-2-2026",
  title: "Ethereum above ___ on December 2?",
  end: ETH_LADDER_END,
  tags: [...CRYPTO_TAGS, tag(102516, "multi-strikes")],
  markets: [
    market({ id: "m-eth1600", label: "1,600", question: "Will the price of Ethereum be above $1,600 on December 2?", outcomes: YES_NO, tokens: '["191", "1910"]', end: ETH_LADDER_END, bid: 0.7, ask: 0.72, vol: 900, change: 0.05 }),
    market({ id: "m-eth1650", label: "1,650", question: "Will the price of Ethereum be above $1,650 on December 2?", outcomes: YES_NO, tokens: '["192", "1920"]', end: ETH_LADDER_END, bid: 0.48, ask: 0.5, vol: 2500, change: -0.08 }),
    market({ id: "m-eth1700", label: "1,700", question: "Will the price of Ethereum be above $1,700 on December 2?", outcomes: YES_NO, tokens: '["193", "1930"]', end: ETH_LADDER_END, bid: 0.25, ask: 0.27, vol: 700, change: -0.06 }),
  ],
});
// A range ladder and a touch ladder: neither is a family this board reads.
const rangeEvent = event({
  id: "e-btcrange",
  slug: "bitcoin-price-on-november-29-2026",
  title: "Bitcoin price on November 29?",
  end: LADDER_END,
  tags: [...CRYPTO_TAGS, tag(102517, "neg-risk")],
  markets: [
    market({ id: "m-range", label: "56,000-58,000", question: "Will the price of Bitcoin be between $56,000 and $58,000 on November 29?", outcomes: YES_NO, tokens: '["201", "2010"]', end: LADDER_END, bid: 0.068, ask: 0.072, vol: 900 }),
  ],
});
const touchEvent = event({
  id: "e-btctouch",
  slug: "what-price-will-bitcoin-hit-on-november-28-2026",
  title: "What price will Bitcoin hit on November 28?",
  end: Date.parse("2026-11-29T05:00:00Z"),
  tags: [...CRYPTO_TAGS, tag(102134, "hit-price")],
  markets: [
    market({ id: "m-touch", label: "↓ 57,000", question: "Will Bitcoin dip to $57,000 on November 28?", outcomes: YES_NO, tokens: '["211", "2110"]', end: Date.parse("2026-11-29T05:00:00Z"), bid: 0.013, ask: 0.014, vol: 125871.71, change: 0.002 }),
  ],
});
const SPY_END = Date.parse("2026-11-30T21:00:00Z");
// SPY: an ETF, so no spot: the strike is picked from the odds (nearest 50%).
const spyLadder = event({
  id: "e-spy",
  slug: "spy-closes-above-on-november-30-2026",
  title: "S&P 500 (SPY) closes above ___ on November 30?",
  end: SPY_END,
  tags: [...EQUITY_TAGS, tag(104166, "spy"), tag(102127, "up-or-down")],
  markets: [
    market({ id: "m-spy745", label: "$745", question: "S&P 500 (SPY) closes above $745 on November 30?", outcomes: YES_NO, tokens: '["161", "1610"]', end: SPY_END, bid: 0.03, ask: 0.11, vol: 34.98, change: -0.06 }),
    market({ id: "m-spy740", label: "$740", question: "S&P 500 (SPY) closes above $740 on November 30?", outcomes: YES_NO, tokens: '["162", "1620"]', end: SPY_END, bid: 0.45, ask: 0.49, vol: 20, change: 0.06 }),
    market({ id: "m-spy735", label: "$735", question: "S&P 500 (SPY) closes above $735 on November 30?", outcomes: YES_NO, tokens: '["163", "1630"]', end: SPY_END, bid: 0.8, ask: 0.86, vol: 12, change: 0.03 }),
  ],
});
const NVDA_START = Date.parse("2026-11-30T14:30:00Z");
const NVDA_END = Date.parse("2026-11-30T21:00:00Z");
// Monday's session window: live since Friday's close (priorSessionClose),
// but its book (0.35 / 0.72) is too wide to be a price, so it is not read.
// With a tight book (nvdaTight) it is read on a weekend.
const nvdaUpDown = event({
  id: "e-nvdaud",
  slug: "nvda-up-or-down-on-november-30-2026",
  title: "NVIDIA (NVDA) Up or Down on November 30?",
  end: NVDA_END,
  tags: [tag(100266, "nvda"), ...EQUITY_TAGS, tag(102127, "up-or-down"), tag(102281, "daily")],
  markets: [
    market({ id: "m-nvdaud", question: "NVIDIA (NVDA) Up or Down on November 30?", outcomes: UP_DOWN, tokens: '["171", "1710"]', start: NVDA_START, end: NVDA_END, bid: 0.35, ask: 0.72, vol: 1.44, change: -0.13 }),
  ],
});
// Spot xyz:NVDA 148.15: the nearest strike is $150, which carries no day
// change, so the ladder gives no direction (never an invented one).
const nvdaClose = event({
  id: "e-nvdaclose",
  slug: "nvda-close-above-on-november-30-2026",
  title: "NVIDIA (NVDA) close above ___ on November 30?",
  end: NVDA_END,
  tags: [tag(100266, "nvda"), ...EQUITY_TAGS],
  markets: [
    market({ id: "m-nvda145", label: "$145", question: "Will NVIDIA (NVDA) close above $145 on November 30?", outcomes: YES_NO, tokens: '["173", "1730"]', start: NVDA_START, end: NVDA_END, bid: 0.64, ask: 0.7, change: 0.38 }),
    market({ id: "m-nvda150", label: "$150", question: "Will NVIDIA (NVDA) close above $150 on November 30?", outcomes: YES_NO, tokens: '["172", "1720"]', start: NVDA_START, end: NVDA_END, bid: 0.4, ask: 0.48 }),
    market({ id: "m-nvda155", label: "$155", question: "Will NVIDIA (NVDA) close above $155 on November 30?", outcomes: YES_NO, tokens: '["174", "1740"]', start: NVDA_START, end: NVDA_END, bid: 0.12, ask: 0.2, change: 0.145 }),
  ],
});
// FX and a commodity in the daily band: not equities, never read.
const fxEvent = event({
  id: "e-eurusd",
  slug: "eurusd-up-or-down-on-november-30-2026",
  title: "EUR/USD Up or Down on November 30?",
  end: NVDA_END,
  tags: [tag(101705, "forex"), tag(104152, "finance-updown"), tag(102127, "up-or-down"), tag(102281, "daily")],
  markets: [market({ id: "m-eur", question: "EUR/USD Up or Down on November 30?", outcomes: UP_DOWN, tokens: '["221", "2210"]', start: T1D, end: NVDA_END, bid: 0.5, ask: 0.51 })],
});
const ngEvent = event({
  id: "e-ng",
  slug: "ng-up-or-down-on-november-30-2026",
  title: "Natural Gas (NG) Up or Down on November 30?",
  end: NVDA_END,
  tags: [tag(101031, "commodities"), tag(104152, "finance-updown"), tag(102281, "daily")],
  markets: [market({ id: "m-ng", question: "Natural Gas (NG) Up or Down on November 30?", outcomes: UP_DOWN, tokens: '["231", "2310"]', start: T1D, end: NVDA_END, bid: 0.5, ask: 0.51 })],
});
// Malformed markets inside an otherwise readable equities ladder.
const malformedEvent = event({
  id: "e-bad",
  slug: "aapl-close-above-on-november-30-2026",
  title: "Apple (AAPL) close above ___ on November 30?",
  end: NVDA_END,
  tags: [tag(102680, "aapl"), ...EQUITY_TAGS],
  markets: [
    { ...market({ id: "m-bad1", label: "$280", question: "Will Apple (AAPL) close above $280 on November 30?", outcomes: "not json", tokens: '["241", "2410"]', end: NVDA_END }) },
    { ...market({ id: "m-bad2", label: "$285", question: "Will Apple (AAPL) close above $285 on November 30?", outcomes: YES_NO, tokens: '["abc", "def"]', end: NVDA_END }) },
    { ...market({ id: "m-bad3", label: "$290", question: "Will Apple (AAPL) close above $290 on November 30?", outcomes: YES_NO, tokens: '["243", "2430"]', end: NOW - MIN }) },
    { ...market({ id: "m-bad4", label: "$295", question: "Will Apple (AAPL) close above $295 on November 30?", outcomes: YES_NO, tokens: '["244", "2440"]', end: NVDA_END }), closed: true },
    { ...market({ id: "m-bad5", label: "$300", question: "Will Apple (AAPL) close above $300 on November 30?", outcomes: YES_NO, tokens: '["245", "2450"]', end: NVDA_END }), acceptingOrders: false },
    { ...market({ id: "m-bad6", label: "$305", question: "Will Apple (AAPL) close above $305 on November 30?", outcomes: '["Yes", "No", "Maybe"]', tokens: '["246", "2460", "2461"]', end: NVDA_END }) },
    { ...market({ id: "bad id with spaces", label: "$310", question: "Will Apple (AAPL) close above $310 on November 30?", outcomes: YES_NO, tokens: '["247", "2470"]', end: NVDA_END }) },
    { ...market({ id: "m-ok", label: "$315", question: "Will Apple (AAPL) close above $315 on November 30?", outcomes: YES_NO, tokens: '["248", "2480"]', end: NVDA_END, bid: 7, ask: 0.5 }) },
  ],
});

/** CLOB /prices: token → [best bid (BUY), best ask (SELL)]. */
const PRICES: Record<string, [string, string]> = {
  "111": ["0.55", "0.56"],
  "121": ["0.5", "0.51"],
  "132": ["0.4", "0.42"],
  "141": ["0.26", "0.27"],
  "152": ["0.22", "0.23"],
  "162": ["0.45", "0.49"],
  "172": ["0.4", "0.48"],
  "181": ["0.38", "0.39"],
  "192": ["0.48", "0.5"],
  "248": ["0.3", "0.32"],
};

// ── Hyperliquid fixtures ──────────────────────────────────────────────────
const MIDS_MAIN = { BTC: "59249.5", ETH: "1644.45", SOL: "70.3445", XRP: "0.938045", kSHIB: "0.003555", kPEPE: "0.003367", "@1": "1.2" };
const MIDS_XYZ = { "xyz:NVDA": "148.15", "xyz:SP500": "7286.1", "xyz:XYZ100": "26644.0", "xyz:AAPL": "358.58" };

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}
const TODAY = Math.floor(NOW / DAY) * DAY;
const N_DAYS = 66;
const draws = (seed: number) => {
  const r = rng(seed);
  return Array.from({ length: N_DAYS }, () => (r() - 0.5) * 0.06);
};
const BASE = draws(11);
const N1 = draws(21);
const N2 = draws(22);
const N3 = draws(23);
const N4 = draws(24);
/** Daily candles ending with today's (still forming: T is after NOW). */
function candles(f: (i: number) => number, start: number, days = N_DAYS) {
  const out: Record<string, unknown>[] = [];
  let c = start;
  for (let i = 0; i < days; i++) {
    const t = TODAY - (days - 1 - i) * DAY;
    if (i > 0) c *= Math.exp(f(N_DAYS - days + i));
    out.push({ t, T: t + DAY - 1, s: "x", i: "1d", o: String(c), c: String(c), h: String(c), l: String(c), v: "1", n: 1 });
  }
  return out;
}
const CANDLES: Record<string, Record<string, unknown>[]> = {
  BTC: candles((i) => BASE[i], 59_000),
  ETH: candles((i) => 1.2 * BASE[i] + 0.3 * N1[i], 1_600),
  SOL: candles((i) => BASE[i] + N2[i], 70),
  kPEPE: candles((i) => 1.5 * BASE[i] + 0.5 * N3[i], 0.0034),
  // Moves AGAINST bitcoin: its markets must count the other way.
  "xyz:SP500": candles((i) => -0.8 * BASE[i] + 0.3 * N4[i], 7_300),
  // Ten days only: too short, so the static prior stands in.
  "xyz:NVDA": candles((i) => BASE[i], 148, 10),
  // Listed and long enough: its strike reads a volatility.
  "xyz:AAPL": candles((i) => 0.4 * BASE[i] + 0.6 * N1[i], 358),
  // Main-venue SPX: the SPX6900 coin, a crypto that moves much more than the
  // S&P 500 (which is "SPX" too, as an index).
  SPX: candles((i) => 3 * BASE[i] + N3[i], 1.2),
  // A young builder-venue bitcoin: twelve days, too short for a volatility.
  "km:BTC": candles((i) => BASE[i], 59_100, 12),
};
/** Hyperliquid's builder venues, and the coins two of them list. */
const DEXES = [null, { name: "xyz" }, { name: "flx" }, { name: "km" }];
const MIDS_FLX = { "flx:BTC": "59200", "flx:GOLD": "2400" };
const MIDS_KM = { "km:USTECH": "21000", "km:BTC": "59100" };
const series = (coin: string) => parseCandles(CANDLES[coin], NOW);
const CORR_ETH = realizedCorrelation(series("BTC"), series("ETH")) as number;
const CORR_SOL = realizedCorrelation(series("BTC"), series("SOL")) as number;
const CORR_SPX = realizedCorrelation(series("BTC"), series("xyz:SP500")) as number;

// ── The venue fake (Polymarket + Hyperliquid) ─────────────────────────────
interface VenueOpts {
  hlDown?: boolean;
  /** perpDexs fails (the builder venues' list). */
  dexesDown?: boolean;
  /** Monday's NVDA daily up/down gets a tight book. */
  nvdaTight?: boolean;
  /** Every Hyperliquid request body, in order. */
  hlBodies?: unknown[];
  /** The two big Polymarket listings (crypto, equities) do not answer; the
   *  up/down bands do. */
  bigListingsDown?: boolean;
  /** The crypto listing's second page does not answer. */
  cryptoPage2Down?: boolean;
  clobDown?: boolean;
  /** The crypto listing answers a next_cursor for ever. */
  endlessCrypto?: boolean;
  kalshi?: Handler;
}
function venueHandler(o: VenueOpts = {}): Handler {
  return (url, body) => {
    if (url.host === "gamma-api.polymarket.com" && url.pathname === "/events/keyset") {
      const tags = url.searchParams.getAll("tag_id").map(Number);
      const after = url.searchParams.get("after_cursor");
      if (o.bigListingsDown && (tags.includes(POLY_TAGS.crypto) || tags.includes(POLY_TAGS.equities))) return new Response("busy", { status: 503 });
      if (o.cryptoPage2Down && tags.includes(POLY_TAGS.crypto) && after === "page2") return new Response("busy", { status: 503 });
      if (tags.includes(POLY_TAGS.crypto)) {
        if (o.endlessCrypto) return json({ events: [btcLadder], next_cursor: `c${Number(after?.slice(1) ?? 0) + 1}` });
        return json(after === "page2" ? { events: [touchEvent, ethLadder], next_cursor: null } : { events: [btcLadder, rangeEvent], next_cursor: "page2" });
      }
      if (tags.includes(POLY_TAGS.equities)) return json({ events: [spyLadder, nvdaUpDown, nvdaClose, malformedEvent], next_cursor: null });
      if (tags.includes(102892)) return json({ events: [btc5Now, btc5Next] });
      if (tags.includes(102467)) return json({ events: [eth15] });
      if (tags.includes(102175)) return json({ events: [sol1h] });
      if (tags.includes(102531)) return json({ events: [] });
      if (tags.includes(102281)) return json({ events: [btc1d, fxEvent, ngEvent, nvdaUpDown] });
    }
    if (url.href === "https://clob.polymarket.com/prices") {
      if (o.clobDown) return new Response("busy", { status: 503 });
      const out: Record<string, { BUY: string; SELL: string }> = {};
      for (const e of Array.isArray(body) ? body : []) {
        const t = (e as { token_id?: string }).token_id;
        if (o.nvdaTight && t === "171") out[t] = { BUY: "0.55", SELL: "0.57" };
        else if (t && PRICES[t]) out[t] = { BUY: PRICES[t][0], SELL: PRICES[t][1] };
      }
      return json(out);
    }
    if (url.href === HL_MAINNET_INFO_URL) {
      o.hlBodies?.push(body);
      if (o.hlDown) return new Response("null", { status: 500 });
      const b = body as { type?: string; dex?: string; req?: { coin?: string } };
      if (b?.type === "perpDexs") return o.dexesDown ? new Response("busy", { status: 503 }) : json(DEXES);
      if (b?.type === "allMids") {
        if (!b.dex) return json(MIDS_MAIN);
        if (b.dex === "xyz") return json(MIDS_XYZ);
        if (b.dex === "flx") return json(MIDS_FLX);
        if (b.dex === "km") return json(MIDS_KM);
        return new Response("null", { status: 500 });
      }
      if (b?.type === "candleSnapshot") {
        const c = b.req?.coin ?? "";
        // flx:BTC trades as bitcoin.
        const k = c === "flx:BTC" ? "BTC" : c;
        return CANDLES[k] ? json(CANDLES[k]) : new Response("null", { status: 500 });
      }
    }
    if (o.kalshi && KALSHI_HOSTS.includes(url.host)) return o.kalshi(url, body);
    unexpected.push(url.href);
    return new Response("not found", { status: 404 });
  };
}
const quiet = () => {};
const boardFor = (coin: string, tf: ConfidenceTf, o: VenueOpts = {}, log?: string[], env: Record<string, string | undefined> = {}) =>
  getPredictionBoard(coin, tf, { fetch: fakeFetch(venueHandler(o), log), now: () => NOW, env, log: quiet, waitMs: 20_000 });

// ── Kalshi fixtures (from the research's example records) ─────────────────
const K_BTC15M = {
  ticker: "KXBTC15M-26NOV281845-45",
  event_ticker: "KXBTC15M-26NOV281845",
  title: "BTC price up in next 15 mins?",
  strike_type: "greater_or_equal",
  floor_strike: 59337.02,
  yes_sub_title: "Target Price: $59,337.02",
  yes_bid_dollars: "0.5300",
  yes_ask_dollars: "0.5400",
  last_price_dollars: "0.5300",
  volume_fp: "2796456.15",
  volume_24h_fp: "125127.34",
  open_interest_fp: "845346.30",
  open_time: "2026-11-28T23:30:00Z",
  close_time: "2026-11-28T23:45:00Z",
  expected_expiration_time: "2026-11-28T23:50:00Z",
  status: "active",
};
const K_BTC15M_NEXT = { ...K_BTC15M, ticker: "KXBTC15M-26NOV281900-00", event_ticker: "KXBTC15M-26NOV281900", open_time: "2026-11-28T23:45:00Z", close_time: "2026-11-29T00:00:00Z", status: "initialized", yes_bid_dollars: "0.0000", yes_ask_dollars: "0.0000" };
const K_BTCD_A = {
  ticker: "KXBTCD-26NOV2819-T59299.99",
  event_ticker: "KXBTCD-26NOV2819",
  title: "Bitcoin price on Nov 28, 2026 at 7pm EST?",
  yes_sub_title: "$59,300 or above",
  strike_type: "greater",
  floor_strike: 59299.99,
  yes_bid_dollars: "0.7200",
  yes_ask_dollars: "0.7300",
  last_price_dollars: "0.7300",
  volume_24h_fp: "78481.47",
  open_interest_fp: "33445.30",
  open_time: "2026-11-28T23:00:00Z",
  close_time: "2026-11-29T00:00:00Z",
  status: "active",
};
const K_BTCD_B = { ...K_BTCD_A, ticker: "KXBTCD-26NOV2819-T59399.99", yes_sub_title: "$59,400 or above", floor_strike: 59399.99, yes_bid_dollars: "0.1600", yes_ask_dollars: "0.1800", last_price_dollars: "0.1700", volume_24h_fp: "72669.30" };
// CONSTRUCTED (same shape): a daily-cadence strike open for more than a day,
// with the venue's day-old book, so a day change exists.
const K_BTCD_DAILY = {
  ...K_BTCD_A,
  ticker: "KXBTCD-26NOV2917-T59499.99",
  event_ticker: "KXBTCD-26NOV2917",
  title: "Bitcoin price on Nov 29, 2026 at 5pm EST?",
  yes_sub_title: "$59,500 or above",
  floor_strike: 59499.99,
  yes_bid_dollars: "0.3000",
  yes_ask_dollars: "0.3200",
  previous_yes_bid_dollars: "0.4000",
  previous_yes_ask_dollars: "0.4200",
  volume_24h_fp: "50000.00",
  open_time: "2026-11-27T22:00:00Z",
  close_time: "2026-11-29T22:00:00Z",
};
// The legacy integer fields only (gone from live replies): no book is read.
const K_LEGACY = { ticker: "KXBTCD-26NOV2819-T59199.99", event_ticker: "KXBTCD-26NOV2819", strike_type: "greater", floor_strike: 59199.99, yes_bid: 80, yes_ask: 82, volume_24h: 100, open_time: "2026-11-28T23:00:00Z", close_time: "2026-11-29T00:00:00Z", status: "active" };
const K_RANGE = { ticker: "KXBTC-26NOV2819-B59350", event_ticker: "KXBTC-26NOV2819", strike_type: "between", floor_strike: 59300, cap_strike: 59399.99, yes_bid_dollars: "0.4700", yes_ask_dollars: "0.5200", volume_24h_fp: "2768.14", open_time: "2026-11-28T23:00:00Z", close_time: "2026-11-29T00:00:00Z", status: "active" };
const K_TAIL_LOW = { ticker: "KXBTC-26NOV2819-T52200", event_ticker: "KXBTC-26NOV2819", strike_type: "less", cap_strike: 52200, yes_sub_title: "$52,199.99 or below", yes_bid_dollars: "0.0300", yes_ask_dollars: "0.0500", open_time: "2026-11-27T23:00:00Z", close_time: "2026-11-29T00:00:00Z", status: "active", previous_yes_bid_dollars: "0.0100", previous_yes_ask_dollars: "0.0300" };
const K_INXU = {
  ticker: "KXINXU-26NOV30H1000-T7299.9999",
  event_ticker: "KXINXU-26NOV30H1000",
  title: "Will the S&P 500 be above 7299.9999 on Nov 30, 2026 at 10am EST?",
  strike_type: "greater_or_equal",
  floor_strike: 7300,
  custom_strike: { Index: "S&P 500" },
  yes_bid_dollars: "0.2800",
  yes_ask_dollars: "0.7300",
  last_price_dollars: "0.6000",
  volume_24h_fp: "166.58",
  open_time: "2026-11-27T15:00:00Z",
  close_time: "2026-11-30T15:00:00Z",
  status: "active",
};
const K_NDQ_DUD = {
  ticker: "KXNASDAQDUD-26NOV30H1600-T26726.39",
  event_ticker: "KXNASDAQDUD-26NOV30H1600",
  title: "Will the Nasdaq-100 close up on Nov 30?",
  strike_type: "greater",
  floor_strike: 26726.39,
  yes_bid_dollars: "0.3600",
  yes_ask_dollars: "0.6200",
  last_price_dollars: "0.6000",
  open_time: "2026-11-27T21:05:00Z",
  close_time: "2026-11-30T21:00:00Z",
  expected_expiration_time: "2026-12-01T00:00:00Z",
  status: "active",
};
const K_DOGED = {
  ticker: "KXDOGED-26NOV2819-T0.0049999",
  event_ticker: "KXDOGED-26NOV2819",
  title: "Dogecoin price on Nov 28, 2026 at 7pm EST?",
  yes_sub_title: "$0.0050 or above",
  strike_type: "custom",
  floor_strike: null,
  custom_strike: { floor_strike: "0.0049999", strike_type: "greater", round_digits: "7" },
  yes_bid_dollars: "0.5500",
  yes_ask_dollars: "0.5700",
  volume_24h_fp: "1200.00",
  open_time: "2026-11-28T23:00:00Z",
  close_time: "2026-11-29T00:00:00Z",
  status: "active",
};
const seriesOf = (s: string): KalshiSeries => KALSHI_SERIES.find((x) => x.series === s) as KalshiSeries;
/** A strike series the board does not scan (KXBTC is the range series),
 *  only to exercise the parser on its tails and bands. */
const RANGE_SERIES: KalshiSeries = { series: "KXBTC", asset: "BTC", group: "crypto", shape: "strike" };

// ── A pure board helper ───────────────────────────────────────────────────
function cand(o: Partial<Candidate> & { id: string }): Candidate {
  return {
    venue: "polymarket",
    question: o.id,
    asset: "BTC",
    group: "crypto",
    shape: "updown",
    side: 1,
    strike: null,
    ladder: null,
    // Inside the 1h board's full-fit band (15 minutes to 4 hours), where
    // most of the pure cases below are read.
    opensAt: NOW - MIN,
    closesAt: NOW + 30 * MIN,
    spotKey: "BTC",
    quoteKey: o.id,
    yesChangePts: null,
    volume24hUsd: null,
    book: null,
    url: `https://polymarket.com/event/${o.id}`,
    ...o,
  };
}
const q = (bid: number, ask: number, extra: Partial<Quote> = {}): Quote => ({ bid, ask, at: NOW, ...extra });
const BTC_TRADE = tradedAssetOf("BTC");
const PURE_SPOT: Record<string, number> = { BTC: 59_249.5, ETH: 1_644.45, SOL: 70.3445 };
function pure(
  priced: BoardInput["priced"],
  tf: ConfidenceTf,
  corr: (a: string) => number = () => 1,
  strike: { spotOf?: BoardInput["spotOf"]; volOf?: BoardInput["volOf"] } = { spotOf: (k) => (k ? (PURE_SPOT[k] ?? null) : null), volOf: () => 0.02 }
): PredictionBoard {
  return buildBoard({
    spotOf: strike.spotOf,
    volOf: strike.volOf,
    coin: "BTC",
    tf,
    now: NOW,
    traded: BTC_TRADE,
    priced,
    correlationOf: (a) => corr(a),
    scanned: { polymarket: priced.length, kalshi: 0 },
    errors: [],
    asOf: NOW,
    stale: false,
  });
}
const strengthOf = (b: PredictionBoard) => {
  const w = b.markets.reduce((s, m) => s + m.weight, 0);
  return b.markets.reduce((s, m) => s + m.weight * m.direction * Math.sign(m.correlation), 0) / w;
};

async function main() {
  // ── Parsing: JSON-string fields, strikes, books ───────────────────────────
  check(
    "parseList reads the venue's JSON-text arrays and refuses anything else",
    JSON.stringify(parseList('["Up", "Down"]')) === '["Up","Down"]' &&
      parseList("not json") === null &&
      parseList('{"a":1}') === null &&
      parseList(5) === null &&
      parseList(`[${"1,".repeat(60_000)}1]`) === null &&
      JSON.stringify(parseList(["a"])) === '["a"]',
    "array / null / null / null / null (too long) / array"
  );
  check(
    "parseStrike reads ladder labels and refuses ranges, bounds and arrows",
    parseStrike("58,000") === 58_000 &&
      parseStrike("$145") === 145 &&
      parseStrike("60k") === 60_000 &&
      parseStrike("7,300.5") === 7300.5 &&
      parseStrike("54,000-56,000") === null &&
      parseStrike("<$125") === null &&
      parseStrike("↑ 62,000") === null &&
      parseStrike("") === null &&
      parseStrike(58000) === null,
    `${parseStrike("58,000")} ${parseStrike("$145")} ${parseStrike("60k")} ${parseStrike("7,300.5")} …`
  );
  check(
    `the spread guard: both sides, not crossed, ≤ ${MAX_SPREAD} wide, not decided (±${DECIDED})`,
    usableBook(0.35, 0.48) === null &&
      usableBook(0, 0.78) === null &&
      usableBook(0.22, 1) === null &&
      usableBook(0.6, 0.5) === null &&
      usableBook(null, 0.5) === null &&
      usableBook(0.001, 0.002) === null &&
      usableBook(0.985, 0.995) === null &&
      near(usableBook(0.5, 0.51)?.mid, 0.505) &&
      near(usableBook(0.45, 0.55)?.mid, 0.5),
    "0.35/0.48 wide, 0/0.78 and 0.22/1 one-sided, 0.6/0.5 crossed, 0.001/0.002 and 0.985/0.995 decided → null; 0.5/0.51 and 0.45/0.55 → mids"
  );
  const thin = parseClobPrices({ "61400": { BUY: "0", SELL: "0.78" }, "59600": { BUY: "0.02", SELL: "0.022" } }, ["61400", "59600", "999"], NOW);
  check(
    "CLOB /prices: a one-sided book (BUY \"0\") is no price; a token missing from the reply has no book",
    usableBook(thin.get("61400")?.bid ?? null, thin.get("61400")?.ask ?? null) === null &&
      thin.get("999")?.bid === null &&
      near(thin.get("59600")?.bid, 0.02),
    JSON.stringify([...thin.entries()].map(([k, v]) => [k, v.bid, v.ask]))
  );

  // ── Polymarket events ─────────────────────────────────────────────────────
  const pBtc5 = parsePolyEvent(btc5Now, NOW).candidates[0];
  check(
    "up/down event: the Up token, the window from eventStartTime → endDate, crypto asset from cryptoMarketConfig",
    pBtc5?.shape === "updown" &&
      pBtc5.quoteKey === "111" &&
      pBtc5.asset === "BTC" &&
      pBtc5.group === "crypto" &&
      pBtc5.opensAt === T5 &&
      pBtc5.closesAt === T5 + 5 * MIN &&
      pBtc5.url === "https://polymarket.com/event/btc-updown-5m-1795911300",
    JSON.stringify({ key: pBtc5?.quoteKey, asset: pBtc5?.asset, opens: pBtc5?.opensAt, closes: pBtc5?.closesAt })
  );
  check(
    "a live up/down window's volume is its series' 24-hour volume, not the window-to-date figure",
    pBtc5?.volume24hUsd === 8500682.785776 && liquidityOf(pBtc5.volume24hUsd) === 1 && parsePolyEvent(eth15, NOW).candidates[0]?.volume24hUsd === null,
    `BTC 5m ${pBtc5?.volume24hUsd} (window-to-date 20.25), ETH 15m with no series and no volume → ${parsePolyEvent(eth15, NOW).candidates[0]?.volume24hUsd}`
  );
  const pEth = parsePolyEvent(eth15, NOW).candidates[0];
  check(
    "outcomes in the other order: the Up token is the second id and the venue's change is mirrored",
    pEth?.quoteKey === "132" && pEth.yesChangePts === -4 && near(pEth.book?.bid, 0.4) && near(pEth.book?.ask, 0.42),
    JSON.stringify({ key: pEth?.quoteKey, change: pEth?.yesChangePts, book: pEth?.book })
  );
  const ladder = parsePolyEvent(btcLadder, NOW);
  check(
    "strike ladder: every rung parsed with its strike, the Yes token and the day change in points",
    ladder.candidates.length === 3 &&
      ladder.candidates.every((c) => c.shape === "strike" && c.side === 1 && c.ladder === "polymarket:e-btcabove") &&
      ladder.candidates[1].strike === 60_000 &&
      ladder.candidates[1].quoteKey === "152" &&
      ladder.candidates[1].yesChangePts === -27,
    JSON.stringify(ladder.candidates.map((c) => [c.strike, c.quoteKey, c.yesChangePts]))
  );
  const skipped = [rangeEvent, touchEvent, fxEvent, ngEvent].map((e) => parsePolyEvent(e, NOW));
  check(
    "range, touch, FX and commodity events give no candidates (but their open markets are counted)",
    skipped.every((p) => p.candidates.length === 0 && p.markets === 1),
    JSON.stringify(skipped.map((p) => [p.candidates.length, p.markets]))
  );
  const bad = parsePolyEvent(malformedEvent, NOW);
  check(
    "malformed markets (bad JSON, bad token ids, ended, closed, not accepting, three outcomes, bad id) are dropped; the good one stays",
    bad.candidates.length === 1 && bad.candidates[0].id === "polymarket:m-ok" && bad.candidates[0].book === null && bad.markets === 7,
    `kept ${JSON.stringify(bad.candidates.map((c) => c.id))}, open markets ${bad.markets}`
  );
  const spy = parsePolyEvent(spyLadder, NOW).candidates;
  check(
    "SPY is read as the S&P 500 for correlation, with no spot (an ETF's price is not the index level)",
    spy.length === 3 && spy.every((c) => c.asset === "SPX" && c.group === "tech" && c.spotKey === null),
    JSON.stringify(spy.map((c) => [c.asset, c.spotKey]))
  );
  const nv = parsePolyEvent(nvdaClose, NOW).candidates;
  check("a stock ladder reads against its xyz market", nv.every((c) => c.asset === "NVDA" && c.spotKey === "xyz:NVDA"), String(nv[0]?.spotKey));
  check(
    "garbage events are ignored without throwing",
    [null, 1, "x", [], { id: {}, slug: [] }, { id: "1", slug: "btc-updown-5m-1795911300", tags: "x", markets: [null, { id: "z", outcomes: "[[[", clobTokenIds: 7 }] }].every(
      (e) => parsePolyEvent(e, NOW).candidates.length === 0
    ),
    "all empty"
  );

  // ── Current windows and strike selection ──────────────────────────────────
  const pNext = parsePolyEvent(btc5Next, NOW).candidates[0];
  const sel = selectQuotable([pBtc5, pNext, ...ladder.candidates], parseAllMids(MIDS_MAIN), NOW);
  check(
    "pricing selection: the open window and the nearest strike to spot (59,249.5 → 60,000); a window opening in 150 s waits",
    sel.map((c) => c.id).join(",") === "polymarket:m-btc5,polymarket:m-btc60k",
    sel.map((c) => c.id).join(",")
  );
  const soon = { ...pNext, opensAt: NOW + 60_000 };
  check("a window opening within 90 s is priced ahead", selectQuotable([soon], null, NOW).length === 1, "priced");
  const futureOnly = pure([{ cand: pBtc5, quote: q(0.55, 0.56) }, { cand: soon, quote: q(0.8, 0.82) }], "5m");
  check(
    "only the CURRENT window counts: a pre-created window (sitting near 0.5 until it opens) is skipped",
    futureOnly.markets.length === 1 && futureOnly.markets[0].id === "polymarket:m-btc5",
    futureOnly.markets.map((m) => m.id).join(",")
  );
  const spyPick = nearestStrike(spy, null);
  check("no spot: the strike whose odds sit nearest 50% (among usable books) is read", spyPick?.id === "polymarket:m-spy740", String(spyPick?.id));
  const tie = nearestStrike([cand({ id: "a", shape: "strike", strike: 100 }), cand({ id: "b", shape: "strike", strike: 90 })], 95);
  check("an exact tie goes to the lower strike", tie?.id === "b", String(tie?.id));
  check("kSHIB's mid is per 1,000 SHIB", near(spotFor(parseAllMids(MIDS_MAIN), "kSHIB"), 0.000003555, 1e-12), String(spotFor(parseAllMids(MIDS_MAIN), "kSHIB")));

  // ── Kalshi parsing ────────────────────────────────────────────────────────
  const k15 = parseKalshiMarket(K_BTC15M, seriesOf("KXBTC15M"), NOW_K);
  check(
    "Kalshi 15M: up/down, *_dollars strings read as numbers, contract volume, no day change (open 10 minutes)",
    k15?.shape === "updown" &&
      k15.asset === "BTC" &&
      near(k15.book?.bid, 0.53) &&
      near(k15.book?.ask, 0.54) &&
      near(k15.volume24hUsd, 125127.34) &&
      k15.yesChangePts === null &&
      k15.question === "BTC price up in next 15 mins?" &&
      k15.url === "https://kalshi.com/markets/kxbtc15m",
    JSON.stringify({ book: k15?.book, vol: k15?.volume24hUsd, change: k15?.yesChangePts, url: k15?.url })
  );
  const kA = parseKalshiMarket(K_BTCD_A, seriesOf("KXBTCD"), NOW_K);
  check(
    "Kalshi ladder (greater): the floor is the strike, YES = at or above, grouped by event",
    kA?.shape === "strike" && kA.strike === 59299.99 && kA.side === 1 && kA.ladder === "kalshi:KXBTCD-26NOV2819" && kA.question.endsWith("($59,300 or above)"),
    JSON.stringify({ strike: kA?.strike, side: kA?.side, ladder: kA?.ladder, q: kA?.question })
  );
  const kDoge = parseKalshiMarket(K_DOGED, seriesOf("KXDOGED"), NOW_K);
  check(
    "Kalshi DOGE gotcha: strike_type custom with floor_strike null reads custom_strike.floor_strike (a string)",
    kDoge?.strike === 0.0049999 && kDoge.side === 1 && kDoge.asset === "DOGE",
    JSON.stringify({ strike: kDoge?.strike, side: kDoge?.side })
  );
  const kTail = parseKalshiMarket(K_TAIL_LOW, RANGE_SERIES, NOW_K);
  check(
    "Kalshi less: the cap is the strike and YES = below (side −1)",
    kTail?.side === -1 && kTail.strike === 52200 && kalshiStrike(K_RANGE) === null && parseKalshiMarket(K_RANGE, RANGE_SERIES, NOW_K) === null,
    JSON.stringify({ side: kTail?.side, strike: kTail?.strike, band: parseKalshiMarket(K_RANGE, RANGE_SERIES, NOW_K) })
  );
  const kLegacy = parseKalshiMarket(K_LEGACY, seriesOf("KXBTCD"), NOW_K);
  check(
    "Kalshi legacy integer fields are ignored: no *_dollars, no book",
    kLegacy !== null && kLegacy.book === null && kLegacy.volume24hUsd === null,
    JSON.stringify({ book: kLegacy?.book, vol: kLegacy?.volume24hUsd })
  );
  check(
    "Kalshi: an unopened window, another series' ticker or a bad ticker is not read",
    parseKalshiMarket(K_BTC15M_NEXT, seriesOf("KXBTC15M"), NOW_K) === null &&
      parseKalshiMarket(K_BTC15M, seriesOf("KXETH15M"), NOW_K) === null &&
      parseKalshiMarket({ ...K_BTC15M, ticker: "KXBTC15M-<script>" }, seriesOf("KXBTC15M"), NOW_K) === null,
    "null / null / null"
  );
  check(
    "Kalshi day change: from the venue's day-old book, only after a full day open",
    kalshiDayChange(K_BTCD_DAILY, NOW_K) === -10 &&
      kalshiDayChange(K_BTCD_A, NOW_K) === null &&
      kalshiDayChange({ ...K_BTCD_DAILY, previous_yes_bid_dollars: "0.0000" }, NOW_K) === null,
    `${kalshiDayChange(K_BTCD_DAILY, NOW_K)} / ${kalshiDayChange(K_BTCD_A, NOW_K)} / one-sided day-old book → null`
  );
  const kq = parseKalshiQuotes({ markets: [{ ...K_BTC15M, yes_bid_dollars: "0.5500", yes_ask_dollars: "0.5600" }] }, [K_BTC15M.ticker, "KXBTC15M-GONE"], NOW_K);
  check(
    "Kalshi ?tickers= reply: a quote per asked ticker, a missing one has no book",
    near(kq.get(K_BTC15M.ticker)?.bid, 0.55) && kq.get("KXBTC15M-GONE")?.bid === null,
    JSON.stringify([...kq.entries()].map(([k, v]) => [k, v.bid, v.ask]))
  );
  const kBoardOf = (tf: ConfidenceTf, priced: BoardInput["priced"]) =>
    buildBoard({
      coin: "BTC",
      tf,
      now: NOW_K,
      traded: BTC_TRADE,
      priced,
      correlationOf: () => 1,
      scanned: { polymarket: 0, kalshi: priced.length },
      errors: [],
      asOf: NOW_K,
      stale: false,
    });
  // The index markets close 39 h and 45 h out: inside a weekly board's
  // horizon, so only the spread guard can keep them off it.
  const inxu = parseKalshiMarket(K_INXU, seriesOf("KXINXU"), NOW_K) as Candidate;
  const ndq = parseKalshiMarket(K_NDQ_DUD, seriesOf("KXNASDAQDUD"), NOW_K) as Candidate;
  const kWide = kBoardOf("1w", [
    { cand: inxu, quote: { bid: 0.28, ask: 0.73, at: NOW_K } },
    { cand: ndq, quote: { bid: 0.36, ask: 0.62, at: NOW_K } },
  ]);
  const kTight = kBoardOf("1w", [{ cand: ndq, quote: { bid: 0.6, ask: 0.62, at: NOW_K } }]);
  check(
    "Kalshi wide books (S&P 10am 0.28/0.73, Nasdaq daily 0.36/0.62) are dropped by the spread guard; the same Nasdaq market with a tight book is read",
    kWide.markets.length === 0 && kTight.markets.length === 1 && kTight.markets[0].id === `kalshi:${K_NDQ_DUD.ticker}`,
    `wide ${kWide.markets.length}, tight ${JSON.stringify(kTight.markets.map((m) => m.id))}`
  );
  const kBoard = kBoardOf("5m", [{ cand: k15 as Candidate, quote: { bid: 0.53, ask: 0.54, at: NOW_K } }]);
  check(
    "the live Kalshi 15M window (5 minutes left) is on a 5m board, read as Up 0.535",
    kBoard.markets.length === 1 && kBoard.markets[0].id === `kalshi:${K_BTC15M.ticker}` && near(kBoard.markets[0].direction, 0.07),
    JSON.stringify(kBoard.markets.map((m) => [m.id, m.direction]))
  );

  // Kalshi reader against an injected fetch (no switch, no network).
  const kLog: string[] = [];
  const kalshiHandler: Handler = (url) => {
    if (url.host !== new URL(KALSHI_MARKETS_URL).host || url.pathname !== new URL(KALSHI_MARKETS_URL).pathname) {
      unexpected.push(url.href);
      return new Response("not found", { status: 404 });
    }
    const series = url.searchParams.get("series_ticker");
    const tickers = url.searchParams.get("tickers");
    if (tickers) {
      const asked = tickers.split(",");
      const all = [K_BTC15M, K_BTCD_A, K_BTCD_B, K_BTCD_DAILY, K_DOGED, K_INXU, K_NDQ_DUD].map((m) =>
        m.ticker === K_BTC15M.ticker ? { ...m, yes_bid_dollars: "0.5500", yes_ask_dollars: "0.5600" } : m
      );
      return json({ markets: all.filter((m) => asked.includes(m.ticker)), cursor: "" });
    }
    if (series === "KXETH15M") return new Response('{"error":{"code":"too_many_requests"}}', { status: 429 });
    if (series === "KXBTC15M") return json({ markets: [K_BTC15M, K_BTC15M_NEXT], cursor: "" });
    if (series === "KXBTCD") {
      return url.searchParams.get("cursor") === "p2"
        ? json({ markets: [K_BTCD_B, K_BTCD_DAILY], cursor: "" })
        : json({ markets: [K_BTCD_A, K_LEGACY], cursor: "p2" });
    }
    if (series === "KXDOGED") return json({ markets: [K_DOGED], cursor: "" });
    if (series === "KXINXU") return json({ markets: [K_INXU], cursor: "" });
    if (series === "KXNASDAQDUD") return json({ markets: [K_NDQ_DUD], cursor: "" });
    return json({ markets: [], cursor: "" });
  };
  const kRead = await kalshiReadsForCheck(fakeFetch(kalshiHandler, kLog), NOW_K);
  const seriesCalls = kLog.filter((u) => u.includes("series_ticker="));
  const tickerCall = kLog.find((u) => u.includes("tickers=")) ?? "";
  const askedTickers = new URL(tickerCall || "https://x").searchParams.get("tickers")?.split(",") ?? [];
  check(
    "Kalshi scan: one listing per series (no status param, close-time window, limit 1000), cursor paging, a failed series marks the scan partial",
    seriesCalls.length === KALSHI_SERIES.length + 1 &&
      seriesCalls.every((u) => /limit=1000/.test(u) && /min_close_ts=\d+/.test(u) && /max_close_ts=\d+/.test(u) && !/status=/.test(u)) &&
      seriesCalls.some((u) => u.includes("series_ticker=KXBTCD") && u.includes("cursor=p2")) &&
      kRead.scan.partial === true,
    `${seriesCalls.length} series calls, partial ${kRead.scan.partial}`
  );
  check(
    "Kalshi scan: active markets counted and parsed; the unopened window, the band-less legacy rung stays without a book",
    kRead.scan.markets === 8 &&
      kRead.scan.candidates.some((c) => c.id === `kalshi:${K_DOGED.ticker}`) &&
      !kRead.scan.candidates.some((c) => c.id === `kalshi:${K_BTC15M_NEXT.ticker}`),
    `${kRead.scan.markets} active, ${kRead.scan.candidates.length} candidates`
  );
  check(
    "Kalshi prices: one ?tickers= read for the open window and one strike per ladder (picked from the odds without spot); the S&P ladder's only rung has no usable book",
    askedTickers.includes(K_BTC15M.ticker) &&
      askedTickers.includes(K_BTCD_A.ticker) &&
      !askedTickers.includes(K_BTCD_B.ticker) &&
      askedTickers.includes(K_BTCD_DAILY.ticker) &&
      askedTickers.includes(K_DOGED.ticker) &&
      !askedTickers.includes(K_INXU.ticker) &&
      near(kRead.quotes.get(K_BTC15M.ticker)?.bid, 0.55) &&
      kRead.quotes.get(K_BTCD_DAILY.ticker)?.yesChangePts === -10,
    askedTickers.join(",")
  );
  check("the Kalshi reader only asked the Kalshi fixture host", kLog.every((u) => new URL(u).host === "external-api.kalshi.com"), `${kLog.length} requests`);

  // ── Direction rules ───────────────────────────────────────────────────────
  check("up/down: direction = 2·P(up) − 1 (0.30 → −0.40)", near(readDirection({ shape: "updown", side: 1, strike: null }, 0.3, null).direction, -0.4), "−0.4");
  check("normCdf: Φ(0) = 0.5, Φ(1.96) ≈ 0.975, Φ(−1.96) ≈ 0.025", near(normCdf(0), 0.5, 1e-7) && near(normCdf(1.96), 0.975, 1e-3) && near(normCdf(-1.96), 0.025, 1e-3), "");
  // A strike is read against a flat market's odds at today's spot, its own
  // volatility and the time left: time decay moves both the same way.
  const atm = strikeDirection(0.5, 100, 100, 1, 0.02);
  check("strike: a flat market at the money reads about neutral", atm !== null && Math.abs(atm) < 0.05, String(atm));
  // The review's case: 'BTC above $60,000', 16 h left, spot 59,209.5, 1.97%
  // a day. Read by its day change it was −0.64 for a flat price; net of
  // time it is about neutral.
  const decay = strikeDirection(0.205, 59_209.5, 60_000, 16 / 24, 0.0197);
  check("strike: the same rung a day-change rule read as −0.64 on a flat price reads neutral net of time", decay !== null && Math.abs(decay) < 0.1, String(decay));
  const fairAt = normCdf((Math.log(100 / 102) - 0.0002) / 0.02);
  check(
    "strike: odds above a flat market's lean up, below it lean down, by the excess over 15 points",
    near(strikeDirection(fairAt + 0.06, 100, 102, 1, 0.02), 0.4, 1e-6) && near(strikeDirection(fairAt - 0.06, 100, 102, 1, 0.02), -0.4, 1e-6),
    `${strikeDirection(fairAt + 0.06, 100, 102, 1, 0.02)} / ${strikeDirection(fairAt - 0.06, 100, 102, 1, 0.02)}`
  );
  const below = readDirection({ shape: "strike", side: -1, strike: 100 }, 0.2, 6, { spot: 100, dailyVol: 0.02, daysLeft: 1 });
  check(
    "strike below inverts: P(up) = 1 − P(yes), Δup = −Δyes, and it is read as P(above) against the flat market",
    near(below.up, 0.8) && below.changeUp === -6 && near(below.direction, strikeDirection(0.8, 100, 100, 1, 0.02) ?? NaN),
    JSON.stringify(below)
  );
  check(
    "a strike without a spot, a volatility or time left has no direction (never an invented one)",
    readDirection({ shape: "strike", side: 1, strike: 100 }, 0.5, 6).direction === null &&
      strikeDirection(0.5, null, 100, 1, 0.02) === null &&
      strikeDirection(0.5, 100, 100, 1, null) === null &&
      strikeDirection(0.5, 100, 100, 0, 0.02) === null,
    "null"
  );
  // Near expiry the fair odds swing with every small move of price: the
  // reading would be the gap between the spot read and the odds read.
  check(
    `a strike inside its last ${STRIKE_MIN_SIGMA * 100}% of move (σ√T) is not read: BTC at 2% a day with 2 h left has none, with 10 h left it has one`,
    strikeDirection(0.5, 100, 100, 2 / 24, 0.02) === null && strikeDirection(0.5, 100, 100, 10 / 24, 0.02) !== null,
    `${strikeDirection(0.5, 100, 100, 2 / 24, 0.02)} / ${strikeDirection(0.5, 100, 100, 10 / 24, 0.02)}`
  );
  const belowCand = cand({ id: "k-below", shape: "strike", side: -1, strike: 59_000, yesChangePts: 6, volume24hUsd: 999, closesAt: NOW + 10 * HOUR });
  const belowBoard = pure([{ cand: belowCand, quote: q(0.39, 0.41) }], "1h");
  check(
    "a below market on the board: upProbability is 1 − Yes, yesProbability is its own Yes price, direction net of time",
    near(belowBoard.markets[0]?.upProbability, 0.6) &&
      near(belowBoard.markets[0]?.yesProbability, 0.4) &&
      near(belowBoard.markets[0]?.direction, Math.round((strikeDirection(0.6, 59_249.5, 59_000, 10 / 24, 0.02) ?? NaN) * 1e4) / 1e4, 1e-4),
    JSON.stringify(belowBoard.markets[0] && { up: belowBoard.markets[0].upProbability, yes: belowBoard.markets[0].yesProbability, dir: belowBoard.markets[0].direction })
  );
  const noSpot = pure([{ cand: cand({ id: "s", shape: "strike", strike: 60_000, spotKey: null, closesAt: NOW + DAY }), quote: q(0.4, 0.42) }], "1d");
  check("…and such a strike is left off the board", noSpot.markets.length === 0 && noSpot.strength === null, `${noSpot.markets.length} markets`);
  const dated = [0, 1, 2].map((d) =>
    cand({ id: `btc60k-d${d}`, shape: "strike", strike: 60_000, closesAt: NOW + (d + 1) * DAY, volume24hUsd: 5000, ladder: `ladder-${d}` })
  );
  const oneRung = pure(
    dated.map((c) => ({ cand: c, quote: q(0.3, 0.32) })),
    "1w"
  );
  check("one strike per asset: the same $60k rung on three dated ladders counts once (the heaviest)", oneRung.markets.length === 1, `${oneRung.markets.length} markets`);

  // ── The strict horizon ────────────────────────────────────────────────────
  const fits = (Object.keys(TF_HORIZON) as ConfidenceTf[]).map((tf) => {
    const { minMs, idealMs, maxMs } = TF_HORIZON[tf];
    return (
      horizonFit(idealMs, tf) === 1 &&
      near(horizonFit(maxMs, tf), HORIZON_FLOOR) &&
      horizonFit(maxMs + 1, tf) === 0 &&
      horizonFit(0, tf) === 0 &&
      horizonFit(-5, tf) === 0 &&
      near(horizonFit((idealMs + maxMs) / 2, tf), (1 + HORIZON_FLOOR) / 2) &&
      horizonFit(Math.max(minMs, 1), tf) === 1 &&
      (minMs <= 0 || horizonFit(minMs - 1, tf) === 0)
    );
  });
  check(
    "horizonFit on every timeframe: 0 under the lower bound, 1 from it to the ideal (from now on the 5m), the floor at the cutoff, 0 past it or once closed",
    fits.every(Boolean),
    JSON.stringify(fits)
  );
  const fiveMinWindow = cand({ id: "in4m", opensAt: NOW - MIN, closesAt: NOW + 4 * MIN });
  const dailyOf5m = pure([{ cand: fiveMinWindow, quote: q(0.6, 0.62) }], "1d");
  check("strict both ways: a daily board leaves out a window closing in 4 minutes", dailyOf5m.markets.length === 0, `${dailyOf5m.markets.length} markets`);
  const fiveMinOf5m = pure([{ cand: fiveMinWindow, quote: q(0.6, 0.62) }], "5m");
  check("…which is exactly what a 5m board reads, at full fit", fiveMinOf5m.markets.length === 1 && fiveMinOf5m.markets[0].horizonFit === 1, JSON.stringify(fiveMinOf5m.markets.map((m) => m.horizonFit)));
  const in2h = cand({ id: "in2h", opensAt: NOW - 2 * HOUR, closesAt: NOW + 2 * HOUR });
  const in50m = cand({ id: "in50m", opensAt: NOW - 10 * MIN, closesAt: NOW + 50 * MIN });
  const fiveMin = pure([{ cand: in2h, quote: q(0.6, 0.62) }, { cand: in50m, quote: q(0.6, 0.62) }], "5m");
  check(
    "a 5m board never includes a market closing in 2 hours (cutoff 60 minutes); one closing in 50 minutes is in at a reduced fit",
    fiveMin.markets.length === 1 && fiveMin.markets[0].id === "in50m" && near(fiveMin.markets[0].horizonFit, 1 - 0.8 * (35 / 45), 1e-4),
    JSON.stringify(fiveMin.markets.map((m) => [m.id, m.horizonFit]))
  );
  const in3d = cand({ id: "in3d", shape: "strike", strike: 1, yesChangePts: 3, opensAt: null, closesAt: NOW + 3 * DAY });
  const in15d = cand({ id: "in15d", shape: "strike", strike: 1, yesChangePts: 3, opensAt: null, closesAt: NOW + 15 * DAY });
  const daily = pure([{ cand: in3d, quote: q(0.5, 0.52) }, { cand: in15d, quote: q(0.5, 0.52) }], "1d");
  check(
    "a 1d board includes a market closing in 3 days (full fit) and not one closing in 15 (cutoff 14 days)",
    daily.markets.length === 1 && daily.markets[0].id === "in3d" && daily.markets[0].horizonFit === 1,
    JSON.stringify(daily.markets.map((m) => [m.id, m.horizonFit]))
  );
  const fiveMinOf3d = pure([{ cand: in3d, quote: q(0.5, 0.52) }], "5m");
  check("…and the same 3-day market is not on a 5m board", fiveMinOf3d.markets.length === 0, `${fiveMinOf3d.markets.length} markets`);

  // ── Correlation ───────────────────────────────────────────────────────────
  check(
    "realised correlation of the synthetic candles: ETH and SOL move with BTC, the S&P stand-in against it",
    CORR_ETH > 0.8 && CORR_SOL > 0.4 && CORR_SOL < CORR_ETH && CORR_SPX < -0.6,
    `ETH ${CORR_ETH.toFixed(3)}, SOL ${CORR_SOL.toFixed(3)}, SPX ${CORR_SPX.toFixed(3)}`
  );
  check(
    "fewer than 20 returns (or none) is no measured correlation",
    realizedCorrelation(series("BTC"), series("xyz:NVDA")) === null && realizedCorrelation(new Map(), series("BTC")) === null,
    "null / null"
  );
  check(
    "the forming candle is left out of the series",
    !series("BTC").has(TODAY) && series("BTC").size === N_DAYS - 1,
    `${series("BTC").size} closed days`
  );
  check(
    "the static prior table",
    staticCorrelation({ label: "BTC", group: "crypto" }, { label: "BTC", group: "crypto" }) === 1 &&
      staticCorrelation({ label: "ETH", group: "crypto" }, { label: "BTC", group: "crypto" }) === 0.85 &&
      staticCorrelation({ label: "BTC", group: "crypto" }, { label: "SOL", group: "crypto" }) === 0.75 &&
      staticCorrelation({ label: "PEPE", group: "crypto" }, { label: "SOL", group: "crypto" }) === 0.6 &&
      staticCorrelation({ label: "SPX", group: "tech" }, { label: "NDX", group: "tech" }) === 0.9 &&
      staticCorrelation({ label: "NVDA", group: "tech" }, { label: "NDX", group: "tech" }) === 0.8 &&
      staticCorrelation({ label: "NVDA", group: "tech" }, { label: "TSLA", group: "tech" }) === 0.6 &&
      staticCorrelation({ label: "NVDA", group: "tech" }, { label: "BTC", group: "crypto" }) === 0.3 &&
      staticCorrelation({ label: "GOLD", group: "other" }, { label: "BTC", group: "crypto" }) === 0.1,
    "1 / 0.85 / 0.75 / 0.6 / 0.9 / 0.8 / 0.6 / 0.3 / 0.1"
  );
  const signs = pure(
    [
      { cand: cand({ id: "with", asset: "ETH" }), quote: q(0.74, 0.76) },
      { cand: cand({ id: "against", asset: "SPX", group: "tech" }), quote: q(0.74, 0.76) },
    ],
    "1h",
    (a) => (a === "ETH" ? 0.8 : -0.8)
  );
  check(
    "correlation sign: the same bullish reading on an asset moving WITH the coin and one moving AGAINST it cancel; weight uses |corr|",
    signs.markets.length === 2 && signs.strength === 0 && near(signs.markets[0].weight, signs.markets[1].weight) && signs.markets.some((m) => m.correlation === -0.8),
    `strength ${signs.strength}, weights ${signs.markets.map((m) => m.weight).join(" / ")}`
  );
  const negBear = pure([{ cand: cand({ id: "nb", asset: "SPX", group: "tech" }), quote: q(0.24, 0.26) }], "1h", () => -0.6);
  check("a bearish reading on an asset moving against the coin reads bullish for it", near(negBear.strength, 0.5), String(negBear.strength));
  const weak = pure([{ cand: cand({ id: "weak", asset: "GOLD" }), quote: q(0.74, 0.76) }], "1h", () => MIN_ABS_CORRELATION - 0.01);
  check(`|correlation| under ${MIN_ABS_CORRELATION} is dropped`, weak.markets.length === 0 && weak.strength === null, `${weak.markets.length} markets`);

  check(
    "static table: an inverse fund reads the market it tracks with the sign turned (SOXS against NVDA, SQQQ against the Nasdaq)",
    staticCorrelation({ label: "SOXS", group: "tech" }, { label: "NVDA", group: "tech" }) === -0.6 &&
      staticCorrelation({ label: "SQQQ", group: "tech" }, { label: "NDX", group: "tech" }) === -0.8 &&
      staticCorrelation({ label: "SOXS", group: "tech" }, { label: "SQQQ", group: "tech" }) === 0.6,
    `${staticCorrelation({ label: "SOXS", group: "tech" }, { label: "NVDA", group: "tech" })}`
  );

  check(
    "a stock's daily up/down is live from the PRIOR session's close: Monday's from Friday's, Tuesday's from Monday's",
    priorSessionClose(Date.parse("2026-11-30T21:00:00Z")) === Date.parse("2026-11-27T21:00:00Z") &&
      priorSessionClose(Date.parse("2026-12-01T21:00:00Z")) === Date.parse("2026-11-30T21:00:00Z"),
    `${new Date(priorSessionClose(Date.parse("2026-11-30T21:00:00Z"))).toISOString()}`
  );
  check(
    "the prior close is 16:00 New York on that day's clock: across the March and November changes it is the real close, never an hour off",
    priorSessionClose(Date.parse("2026-03-09T20:00:00Z")) === Date.parse("2026-03-06T21:00:00Z") &&
      priorSessionClose(Date.parse("2026-11-02T21:00:00Z")) === Date.parse("2026-10-30T20:00:00Z"),
    `${new Date(priorSessionClose(Date.parse("2026-03-09T20:00:00Z"))).toISOString()} / ${new Date(priorSessionClose(Date.parse("2026-11-02T21:00:00Z"))).toISOString()}`
  );
  check(
    "after a market holiday the session is read from the holiday's close: a day late, never early (Friday after Thanksgiving from Thursday)",
    priorSessionClose(Date.parse("2026-11-27T21:00:00Z")) === Date.parse("2026-11-26T21:00:00Z"),
    new Date(priorSessionClose(Date.parse("2026-11-27T21:00:00Z"))).toISOString()
  );

  // ── Ranking and strength ─────────────────────────────────────────────────
  const rank = pure(
    [
      { cand: cand({ id: "low", volume24hUsd: 10, closesAt: NOW + 25 * MIN }), quote: q(0.6, 0.62) },
      { cand: cand({ id: "tie-late", closesAt: NOW + 40 * MIN }), quote: q(0.6, 0.62) },
      { cand: cand({ id: "tie-soon", closesAt: NOW + 20 * MIN }), quote: q(0.6, 0.62) },
      { cand: cand({ id: "high", volume24hUsd: 5_000_000, closesAt: NOW + 50 * MIN }), quote: q(0.6, 0.62) },
    ],
    "1h"
  );
  check(
    "ranked by weight, ties by the soonest close",
    rank.markets.map((m) => m.id).join(",") === "high,tie-soon,tie-late,low",
    rank.markets.map((m) => `${m.id}:${m.weight}`).join(" ")
  );
  const many = pure(
    Array.from({ length: 15 }, (_, i) => ({ cand: cand({ id: `m${String(i).padStart(2, "0")}`, volume24hUsd: 10 ** (i % 7) }), quote: q(0.6, 0.62) })),
    "1h"
  );
  check(
    `at most ${MAX_BOARD_MARKETS} markets are kept, the lightest dropped`,
    many.markets.length === MAX_BOARD_MARKETS && Math.min(...many.markets.map((m) => m.weight)) >= liquidityOf(10),
    `${many.markets.length} kept`
  );
  const maths = pure(
    [
      { cand: cand({ id: "A", asset: "BTC" }), quote: q(0.69, 0.71) },
      { cand: cand({ id: "B", asset: "ETH" }), quote: q(0.09, 0.11) },
      { cand: cand({ id: "C", asset: "SPX", group: "tech" }), quote: q(0.64, 0.66) },
    ],
    "1h",
    (a) => (a === "BTC" ? 1 : a === "ETH" ? 0.5 : -0.6)
  );
  // A: w 0.5, dir +0.4; B: w 0.25, dir −0.8; C: w 0.3, dir +0.3, against.
  const expected = (0.5 * 0.4 + 0.25 * -0.8 + 0.3 * 0.3 * -1) / (0.5 + 0.25 + 0.3);
  check(
    "strength = Σ weight × direction × sign(corr) / Σ weight (by hand: −0.0857)",
    near(maths.strength, Math.round(expected * 1e4) / 1e4),
    `${maths.strength} (expected ${expected.toFixed(6)})`
  );
  check(
    "liquidity: log10(1 + volume) / 6, capped at 1; no volume is the default",
    near(liquidityOf(999), 0.5) &&
      liquidityOf(5_000_000) === 1 &&
      liquidityOf(null, { shape: "updown", venue: "polymarket" }) === DEFAULT_LIQUIDITY &&
      liquidityOf(null, { shape: "strike", venue: "polymarket" }) === NO_TRADE_LIQUIDITY &&
      liquidityOf(null, { shape: "updown", venue: "kalshi" }) === NO_TRADE_LIQUIDITY &&
      NO_TRADE_LIQUIDITY < liquidityOf(1) &&
      liquidityOf(0) === 0,
    `${liquidityOf(999)} / ${liquidityOf(5_000_000)} / ${liquidityOf(null)} / ${liquidityOf(0)}`
  );
  const staleQ = pure([{ cand: cand({ id: "old" }), quote: { bid: 0.6, ask: 0.62, at: NOW - 3 * MIN } }], "1h");
  const goneQ = pure([{ cand: cand({ id: "gone" }), quote: { bid: 0.6, ask: 0.62, at: NOW - 6 * MIN } }], "1h");
  check(
    "a kept price older than a minute marks the board stale; older than five minutes it is not shown",
    staleQ.stale === true && staleQ.markets.length === 1 && goneQ.markets.length === 0,
    `stale ${staleQ.stale}, gone ${goneQ.markets.length}`
  );

  // ── The whole read, against the fixtures ──────────────────────────────────
  const log: string[] = [];
  const b1d = await boardFor("BTC", "1d", {}, log);
  const ids = b1d.markets.map((m) => m.id);
  check(
    "BTC 1d board: strict both ways — the daily window and the nearest strikes; the 5m, 15m and 1h windows resolve too soon for it, and the SPY strike has no spot to read it against",
    ids.length === 4 &&
      ["polymarket:m-btc60k", "polymarket:m-btc1d", "polymarket:m-eth1650", "polymarket:m-ok"].every((i) => ids.includes(i)) &&
      !["polymarket:m-btc5", "polymarket:m-eth15", "polymarket:m-sol1h", "polymarket:m-spy740"].some((i) => ids.includes(i)),
    ids.join(", ")
  );
  check(
    "…ranked by weight: the nearest-to-spot daily strike first (|corr| 1 × fit 1 × liquidity 0.67), then the daily window",
    ids[0] === "polymarket:m-btc60k" && ids[1] === "polymarket:m-btc1d" && b1d.markets.every((m, i, a) => i === 0 || a[i - 1].weight >= m.weight),
    b1d.markets.map((m) => `${m.id.slice(11)}:${m.weight}`).join(" ")
  );
  const eth1650 = b1d.markets.find((m) => m.id === "polymarket:m-eth1650");
  const aaplRow = b1d.markets.find((m) => m.id === "polymarket:m-ok");
  // A strike's direction is read net of time: against a flat market at the
  // fixture's spot, its asset's own daily volatility and the time left.
  const netOfTime = (id: string, spot: number, strike: number, coin: string) => {
    const row = b1d.markets.find((m) => m.id === id);
    if (!row) return { got: null as number | null, want: NaN };
    const want = strikeDirection(row.upProbability, spot, strike, (row.closesAt - NOW) / DAY, dailyVolatility(series(coin)));
    return { got: row.direction, want: want ?? NaN };
  };
  check(
    "…correlations: BTC 1; ETH and AAPL measured from the candles",
    b1d.markets.filter((m) => m.asset === "BTC").every((m) => m.correlation === 1) &&
      near(eth1650?.correlation, Math.round(CORR_ETH * 1000) / 1000) &&
      near(aaplRow?.correlation, Math.round((realizedCorrelation(series("BTC"), series("xyz:AAPL")) as number) * 1000) / 1000),
    `ETH ${eth1650?.correlation}, AAPL ${aaplRow?.correlation}`
  );
  check(
    "…directions: each strike net of time (the $60k rung, ETH $1,650, AAPL $315), never its raw day change",
    [netOfTime("polymarket:m-btc60k", 59_249.5, 60_000, "BTC"), netOfTime("polymarket:m-eth1650", 1_644.45, 1_650, "ETH"), netOfTime("polymarket:m-ok", 358.58, 315, "xyz:AAPL")].every(
      (x) => near(x.got, x.want, 2e-3)
    ),
    JSON.stringify(b1d.markets.map((m) => [m.id.slice(11), m.direction]))
  );
  check(
    "…strength is the weighted sum the board's own rows give, and the contract fields are echoed",
    near(b1d.strength, Math.round(strengthOf(b1d) * 1e4) / 1e4, 1e-4) &&
      b1d.coin === "BTC" &&
      b1d.tf === "1d" &&
      b1d.asset === "BTC" &&
      b1d.errors.length === 0 &&
      b1d.stale === undefined &&
      b1d.scanned.kalshi === 0 &&
      // Every open market of every event read, in scope or not: crypto 3 + 1
      // + 1 + 3, equities 3 + 1 + 3 + 7, bands 7 (the NVDA up/down twice).
      b1d.scanned.polymarket === 29 &&
      b1d.asOf === NOW,
    `strength ${b1d.strength}, scanned ${JSON.stringify(b1d.scanned)}, errors ${JSON.stringify(b1d.errors)}`
  );
  const candleCoins = log
    .filter((u) => u === HL_MAINNET_INFO_URL)
    .length;
  const asked = [...CANDLE_ASKS];
  check(
    "candles are read only for assets with a market that can be on the board (BTC, ETH, the S&P stand-in, and NVDA and AAPL for their strikes' volatility; not SOL, whose only market resolves too soon for a daily board)",
    candleCoins === 2 + 5 && asked.join(",") === "BTC,ETH,xyz:SP500,xyz:NVDA,xyz:AAPL",
    `${candleCoins} Hyperliquid reads (2 allMids + candles: ${asked.join(", ")})`
  );
  const gamma = log.filter((u) => u.startsWith("https://gamma-api.polymarket.com/events/keyset"));
  const cryptoListing = gamma.find((u) => u.includes("tag_id=21&")) ?? "";
  const equityListing = gamma.find((u) => u.includes("tag_id=102676")) ?? "";
  check(
    "the scan recipe: crypto without up/down, touch or range ladders; equities as one OR listing; one band per duration; keyset paging",
    /exclude_tag_id=102127/.test(cryptoListing) &&
      /exclude_tag_id=102134/.test(cryptoListing) &&
      /exclude_tag_id=102517/.test(cryptoListing) &&
      /closed=false/.test(cryptoListing) &&
      /order=endDate&ascending=true&limit=100/.test(cryptoListing) &&
      ["tag_id=102676", "tag_id=604", "tag_id=102683", "tag_id=104166"].every((t) => equityListing.includes(t)) &&
      UPDOWN_BANDS.every((b) => gamma.some((u) => u.includes(`tag_id=${b.tag}&`))) &&
      gamma.some((u) => u.includes("after_cursor=page2")) &&
      gamma.length === 2 + 1 + UPDOWN_BANDS.length,
    `${gamma.length} listing requests`
  );
  const band5 = new URL(gamma.find((u) => u.includes("tag_id=102892&")) ?? "https://x");
  const bandSpan = Date.parse(band5.searchParams.get("end_date_max") ?? "") - Date.parse(band5.searchParams.get("end_date_min") ?? "");
  check(
    "the 5-minute band reads to the window's length plus the discovery TTL plus margin (the next window is known before this one ends)",
    bandSpan === 5 * MIN + 150_000 + 2 * MIN && band5.searchParams.get("end_date_min") === "2026-11-29T00:17:00Z",
    `span ${bandSpan / 1000} s from ${band5.searchParams.get("end_date_min")}`
  );
  const clobCalls = log.filter((u) => u === "https://clob.polymarket.com/prices");
  check(
    "live odds: one CLOB /prices read for every board's selection; Gamma's cached prices are never the odds",
    clobCalls.length === 1 && near(b1d.markets.find((m) => m.id === "polymarket:m-btc1d")?.upProbability, 0.385),
    `${clobCalls.length} CLOB read(s)`
  );
  const hosts = new Set(log.map((u) => new URL(u).host));
  check(
    "only Polymarket and Hyperliquid were asked (no Kalshi host)",
    [...hosts].every((h) => ["gamma-api.polymarket.com", "clob.polymarket.com", "api.hyperliquid.xyz"].includes(h)),
    [...hosts].join(", ")
  );

  const b5 = await boardFor("BTC", "5m");
  check(
    "BTC 5m board: only markets resolving within the hour (the 5m, 15m and 1h windows); the daily window and ladders are out",
    b5.markets.length === 3 && b5.markets.every((m) => m.closesAt - NOW <= 60 * MIN && m.closesAt > NOW) && !b5.markets.some((m) => m.id === "polymarket:m-btc1d"),
    b5.markets.map((m) => `${m.id.slice(11)} in ${Math.round((m.closesAt - NOW) / MIN)}m`).join(", ")
  );
  const b1h = await boardFor("BTC", "1h");
  check(
    "BTC 1h board: the daily window (16.7 h out) is in at a reduced fit; the 3.7-day ETH ladder and the 44.7 h SPY ladder are out",
    near(b1h.markets.find((m) => m.id === "polymarket:m-btc1d")?.horizonFit, 1 - 0.8 * ((LADDER_END - NOW - 4 * HOUR) / (20 * HOUR)), 1e-4) &&
      !b1h.markets.some((m) => m.id === "polymarket:m-eth1650" || m.id === "polymarket:m-spy740"),
    b1h.markets.map((m) => `${m.id.slice(11)}:${m.horizonFit}`).join(" ")
  );
  const nvda = await boardFor("xyz:NVDA", "1d");
  check(
    "xyz:NVDA 1d board: read as NVDA; its candles are too short, so the static prior stands in (crypto–tech 0.3, tech–tech 0.6), and its own strike, with no volatility to read it against, is left off",
    nvda.asset === "NVDA" &&
      nvda.markets.filter((m) => m.group === "crypto").every((m) => m.correlation === 0.3) &&
      nvda.markets.find((m) => m.asset === "AAPL")?.correlation === 0.6 &&
      !nvda.markets.some((m) => m.asset === "NVDA"),
    nvda.markets.map((m) => `${m.asset}:${m.correlation}`).join(" ")
  );
  const pepe = await boardFor("kPEPE", "1h");
  check(
    "kPEPE 1h board: read as PEPE, every BTC market weighted by the measured PEPE–BTC correlation",
    pepe.asset === "PEPE" && pepe.markets.length > 0 && pepe.markets.filter((m) => m.asset === "BTC").every((m) => m.correlation > 0.8 && m.correlation < 1),
    pepe.markets.map((m) => `${m.asset}:${m.correlation}`).join(" ")
  );

  const asksBeforeDown = CANDLE_ASKS.length;
  const hlDown = await boardFor("BTC", "1d", { hlDown: true });
  check(
    "Hyperliquid down: no candle (correlation or volatility) is even asked for, and the board says its odds are not all read (strikes need spot)",
    CANDLE_ASKS.length === asksBeforeDown && hlDown.unread === true,
    `${CANDLE_ASKS.length - asksBeforeDown} candle reads, unread ${hlDown.unread}`
  );
  check(
    "Hyperliquid down: no spot, so no strike can be read net of time and none is shown; no candle is asked for an unlisted-looking coin; correlations fall back to the table; and it is said",
    hlDown.errors.includes(BOARD_ERRORS.spot) &&
      !hlDown.markets.some((m) => m.shape === "strike") &&
      hlDown.markets.some((m) => m.id === "polymarket:m-btc1d") &&
      hlDown.markets.every((m) => m.asset !== "ETH" || m.correlation === 0.85),
    JSON.stringify(hlDown.errors)
  );
  const clobDown = await boardFor("BTC", "1d", { clobDown: true });
  check(
    "CLOB down: no odds, so no market is shown (Gamma's cached prices never stand in), and it is said",
    clobDown.markets.length === 0 && clobDown.strength === null && clobDown.errors.includes(BOARD_ERRORS.polyPrices) && clobDown.unread === true,
    JSON.stringify(clobDown.errors)
  );

  // ── The traded coin's own venue ──────────────────────────────────────────
  // A builder-venue coin outside xyz is listed in its own venue's allMids:
  // its candles are read and the board's correlations are measured.
  const flx = await boardFor("flx:BTC", "1d");
  const flxEth = flx.markets.find((m) => m.asset === "ETH");
  check(
    "flx:BTC: listed on its own venue, so ETH's correlation is MEASURED (not the static 0.85), with no error line",
    flx.asset === "BTC" && flxEth !== undefined && near(flxEth.correlation, Math.round(CORR_ETH * 1000) / 1000, 1e-3) && flx.errors.length === 0,
    `${flxEth?.correlation} vs ${CORR_ETH.toFixed(3)}, errors ${JSON.stringify(flx.errors)}`
  );
  const fakeBodies: unknown[] = [];
  const fakeListed = await tradedListingForCheck(
    { fetch: fakeFetch(venueHandler({ hlBodies: fakeBodies })), now: () => NOW, env: {}, log: quiet },
    "zzz:FAKE",
    { mids: new Map(Object.entries(MIDS_MAIN).map(([k, v]) => [k, Number(v)])), partial: false }
  );
  check(
    "a made-up venue prefix costs one perpDexs read and nothing else: not listed, no allMids for it, no candles",
    fakeListed === false && fakeBodies.length === 1 && (fakeBodies[0] as { type?: string }).type === "perpDexs",
    `${fakeListed}, ${JSON.stringify(fakeBodies)}`
  );
  const kmListed = await tradedListingForCheck(
    { fetch: fakeFetch(venueHandler()), now: () => NOW, env: {}, log: quiet },
    "km:USTECH",
    { mids: new Map(), partial: false }
  );
  check("km:USTECH is listed on its own venue (perpDexs, then that venue's allMids)", kmListed === true, String(kmListed));
  const dexesDown = await boardFor("flx:BTC", "1d", { dexesDown: true });
  check(
    "when the venue list does not answer, the traded coin's correlation is the fixed table and it is said",
    dexesDown.errors.includes(BOARD_ERRORS.candles) && dexesDown.markets.every((m) => m.asset !== "ETH" || m.correlation === 0.85),
    JSON.stringify(dexesDown.errors)
  );
  check("parseDexes: the named venues only (the main venue is null)", [...parseDexes(DEXES)].join(",") === "xyz,flx,km", [...parseDexes(DEXES)].join(","));

  // Main-venue SPX is the SPX6900 coin (crypto); the S&P 500 is "SPX" as an
  // index. An S&P strike must read the index's correlation and volatility.
  const spxAsks = CANDLE_ASKS.length;
  const spx = await correlationsForCheck(
    { fetch: fakeFetch(venueHandler()), now: () => NOW, env: {}, log: quiet },
    "SPX",
    [{ asset: "SPX", group: "tech", shape: "strike" }],
    new Map([...Object.entries(MIDS_MAIN), ...Object.entries(MIDS_XYZ), ["SPX", "1.2"]].map(([k, v]) => [k, Number(v)])),
    true
  );
  const spxVol = spx.volOf("SPX", "tech");
  check(
    "static table: the same name in another kind is not the same asset (SPX6900, crypto, against the S&P 500, an index, is the crypto–tech 0.3); within one kind, or with an unknown kind, it is",
    staticCorrelation({ label: "SPX", group: "crypto" }, { label: "SPX", group: "tech" }) === 0.3 &&
      staticCorrelation({ label: "SPX", group: "tech" }, { label: "SPX", group: "tech" }) === 1 &&
      staticCorrelation({ label: "FOO", group: "other" }, { label: "FOO", group: "crypto" }) === 1,
    `${staticCorrelation({ label: "SPX", group: "crypto" }, { label: "SPX", group: "tech" })}`
  );
  const spxNoData = await correlationsForCheck(
    { fetch: fakeFetch(venueHandler()), now: () => NOW, env: {}, log: quiet },
    "SPX",
    [{ asset: "SPX", group: "tech", shape: "updown" }],
    null,
    false
  );
  check("…and with no measured data at all (Hyperliquid down) SPX6900 still never reads the S&P 500 at 1", spxNoData.of("SPX", "tech") === 0.3, String(spxNoData.of("SPX", "tech")));
  check(
    "main-venue SPX (SPX6900) is not the S&P 500: the S&P strike's correlation is measured against the index, its volatility is the index's",
    spx.of("SPX", "tech") !== 1 &&
      spx.of("SPX", "crypto") === 1 &&
      spxVol !== null &&
      near(spxVol, dailyVolatility(series("xyz:SP500")) ?? NaN, 1e-9) &&
      CANDLE_ASKS.slice(spxAsks).includes("xyz:SP500"),
    `corr ${spx.of("SPX", "tech")}, vol ${spxVol}, asks ${CANDLE_ASKS.slice(spxAsks).join(",")}`
  );

  // A builder-venue coin's own strike reads its volatility on the series its
  // spot comes from (BTC's), whether or not the coin's own listing could be
  // confirmed or is long enough; and an unconfirmed listing is an error line
  // only when the traded series was wanted for a correlation.
  const btcMids = new Map([...Object.entries(MIDS_MAIN), ...Object.entries(MIDS_XYZ)].map(([k, v]) => [k, Number(v)]));
  const flxOwn = await correlationsForCheck(
    { fetch: fakeFetch(venueHandler()), now: () => NOW, env: {}, log: quiet },
    "flx:BTC",
    [{ asset: "BTC", group: "crypto", shape: "strike" }],
    btcMids,
    null
  );
  check(
    "flx:BTC's own BTC strike reads BTC's volatility even with its listing unconfirmed, and nothing needed correlating, so no error line",
    near(flxOwn.volOf("BTC", "crypto"), dailyVolatility(series("BTC")) ?? NaN, 1e-9) && flxOwn.of("BTC", "crypto") === 1 && flxOwn.failed === false,
    `vol ${flxOwn.volOf("BTC", "crypto")}, failed ${flxOwn.failed}`
  );
  const kmYoung = await correlationsForCheck(
    { fetch: fakeFetch(venueHandler()), now: () => NOW, env: {}, log: quiet },
    "km:BTC",
    [{ asset: "BTC", group: "crypto", shape: "strike" }],
    btcMids,
    true
  );
  check(
    "a young builder-venue listing (km:BTC, 12 days) keeps its own BTC strike: the volatility is BTC's, not the short listing's",
    near(kmYoung.volOf("BTC", "crypto"), dailyVolatility(series("BTC")) ?? NaN, 1e-9) && dailyVolatility(series("km:BTC")) === null,
    `${kmYoung.volOf("BTC", "crypto")}`
  );
  const flxEthUnconfirmed = await correlationsForCheck(
    { fetch: fakeFetch(venueHandler()), now: () => NOW, env: {}, log: quiet },
    "flx:BTC",
    [{ asset: "ETH", group: "crypto", shape: "updown" }],
    btcMids,
    null
  );
  check("…with an ETH market to correlate, the unconfirmed listing is said", flxEthUnconfirmed.failed === true && flxEthUnconfirmed.of("ETH", "crypto") === 0.85, `${flxEthUnconfirmed.failed}`);

  // A HEALTHY listing that stopped at its page cap hides only what resolves
  // after its last event: a 5M board (an hour) is fully read, a 1W board is
  // not.
  const capped5m = await boardFor("BTC", "5m", { endlessCrypto: true });
  const capped1w = await boardFor("BTC", "1w", { endlessCrypto: true });
  check(
    "a page-capped listing makes a board 'unread' only when its horizon reaches past the last event read (5M no, 1W yes)",
    capped5m.unread !== true && capped1w.unread === true,
    `5m ${capped5m.unread}, 1w ${capped1w.unread}`
  );
  check("every board says when the server sent it (its clock), so the page trims on the server's time", capped5m.servedAt === NOW && capped5m.receivedAt === NOW, String(capped5m.servedAt));
  // With a clock that moves while the board is read, the receive stamp is the
  // start and the send stamp the end of the server's work.
  let ticking = NOW;
  const timed = await getPredictionBoard("BTC", "5m", { fetch: fakeFetch(venueHandler()), now: () => (ticking += 5), env: {}, log: quiet, waitMs: 20_000 });
  check(
    "the server stamps when the request came in (receivedAt) and when the board went out (servedAt), its work in between",
    typeof timed.receivedAt === "number" && typeof timed.servedAt === "number" && timed.servedAt > timed.receivedAt && timed.receivedAt >= NOW,
    `${timed.receivedAt} → ${timed.servedAt}`
  );
  // A listing whose later page did not answer is not a cap: anything may be
  // missing, so even a 5M board is not fully read.
  const page2 = await boardFor("BTC", "5m", { cryptoPage2Down: true });
  check("a listing whose second page did not answer makes even a 5M board 'unread'", page2.unread === true && page2.errors.includes(BOARD_ERRORS.polyPart), `${page2.unread} ${JSON.stringify(page2.errors)}`);
  // A capped Kalshi series (switched on, through the fake only) may hide
  // anything: Kalshi does not list by close time.
  let kPage = 0;
  const endlessKalshi: Handler = (url) => {
    const series = url.searchParams.get("series_ticker");
    if (series === "KXBTCD") return json({ markets: [K_BTCD_A], cursor: `kpage${++kPage}` });
    if (series) return json({ markets: [], cursor: "" });
    return json({ markets: [], cursor: "" });
  };
  const kCapped = await boardFor("BTC", "5m", { kalshi: endlessKalshi }, undefined, { MAX_AI_KALSHI: "on" });
  check("a Kalshi series stopped at its page cap makes even a 5M board 'unread'", kCapped.unread === true && kCapped.scanned.kalshi > 0, `${kCapped.unread} kalshi ${kCapped.scanned.kalshi}`);

  // Part of Polymarket's listings not answering is not an empty horizon: the
  // 1W board depends on the big listings alone.
  const partialWeek = await boardFor("BTC", "1w", { bigListingsDown: true });
  check(
    "a 1W board whose big listings did not answer is 'unread' (odds could not be read), never 'no market resolves'",
    partialWeek.markets.length === 0 && partialWeek.unread === true && partialWeek.errors.includes(BOARD_ERRORS.polyPart),
    `${partialWeek.markets.length} markets, unread ${partialWeek.unread}, ${JSON.stringify(partialWeek.errors)}`
  );

  // A stock's daily up/down is live from the prior session's close: on a
  // Saturday, Monday's NVDA daily is read once its book is a price.
  const nvdaWeekend = await boardFor("xyz:NVDA", "1d", { nvdaTight: true });
  check(
    "Monday's NVDA daily is read on the weekend (open since Friday's close) once its book is tight",
    nvdaWeekend.markets.some((m) => m.id === "polymarket:m-nvdaud"),
    nvdaWeekend.markets.map((m) => m.id).join(",")
  );
  const capLog: string[] = [];
  const capLines: string[] = [];
  await getPredictionBoard("BTC", "1d", {
    fetch: fakeFetch(venueHandler({ endlessCrypto: true }), capLog),
    now: () => NOW,
    env: {},
    log: (m) => capLines.push(m),
  });
  check(
    "a listing that never ends stops at its page cap and says so in the log",
    capLog.filter((u) => u.includes("tag_id=21&")).length === 6 && capLines.some((l) => /crypto: stopped after 6 pages/.test(l)),
    capLines.join(" | ")
  );

  // A shared cache: a second board within the TTLs asks nothing new.
  const cache = createBoardCache();
  const shared: string[] = [];
  const sharedDeps = { fetch: fakeFetch(venueHandler(), shared), now: () => NOW, env: {}, cache, log: quiet };
  await getPredictionBoard("BTC", "1d", sharedDeps);
  const afterFirst = shared.length;
  const second = await getPredictionBoard("ETH", "1h", sharedDeps);
  const thirdNoNew = await getPredictionBoard("BTC", "5m", sharedDeps);
  check(
    "one discovery, one price read and one candle read per coin serve every board within their TTLs (the shorter boards add only SOL's candles, which the daily board had no market for)",
    shared.length - afterFirst === 1 && second.asset === "ETH" && thirdNoNew.tf === "5m",
    `${afterFirst} requests, then ${shared.length - afterFirst} more for two other boards`
  );

  // ── Kalshi switch ─────────────────────────────────────────────────────────
  const kalshiHits: string[] = [];
  const kalshiTrap: Handler = (url) => {
    kalshiHits.push(url.href);
    return json({ markets: [], cursor: "" });
  };
  for (const env of [{}, { MAX_AI_KALSHI: "off" }, { MAX_AI_KALSHI: "ON" }, { MAX_AI_KALSHI: "1" }, { MAX_AI_KALSHI: "true" }, { MAX_AI_KALSHI: " on" }]) {
    const seen: string[] = [];
    const b = await boardFor("BTC", "1h", { kalshi: kalshiTrap }, seen, env);
    check(
      `MAX_AI_KALSHI ${JSON.stringify(env)} ⇒ zero Kalshi requests, a Polymarket-only board`,
      !seen.some((u) => KALSHI_HOSTS.includes(new URL(u).host)) && b.scanned.kalshi === 0 && b.markets.every((m) => m.venue === "polymarket"),
      `${seen.length} requests, ${seen.filter((u) => KALSHI_HOSTS.includes(new URL(u).host)).length} to Kalshi`
    );
  }
  const viaProcessEnv: string[] = [];
  await getPredictionBoard("BTC", "1h", { fetch: fakeFetch(venueHandler({ kalshi: kalshiTrap }), viaProcessEnv), now: () => NOW, log: quiet });
  check(
    "the default env (process.env, MAX_AI_KALSHI unset) asks no Kalshi host either",
    !viaProcessEnv.some((u) => KALSHI_HOSTS.includes(new URL(u).host)) && kalshiHits.length === 0,
    `${kalshiHits.length} Kalshi requests in all`
  );
  check(
    "the switch reads exactly \"on\" and nothing else",
    kalshiEnabled({ MAX_AI_KALSHI: "on" }) && !kalshiEnabled({}) && !kalshiEnabled({ MAX_AI_KALSHI: "ON" }) && !kalshiEnabled({ NEXT_PUBLIC_MAX_AI_KALSHI: "on" }),
    "on → true; unset / ON / a NEXT_PUBLIC name → false"
  );

  // ── Never throws ──────────────────────────────────────────────────────────
  const garbage: [string, Handler][] = [
    ["every reply is HTML", () => new Response("<html>oops</html>", { status: 200 })],
    ["every reply is a 500", () => new Response("null", { status: 500 })],
    [
      "fetch itself throws",
      () => {
        throw new TypeError("socket hang up");
      },
    ],
    ["JSON of the wrong shape", (url) => json(url.host.includes("gamma") ? { events: "nope", next_cursor: 42 } : url.host.includes("clob") ? [] : "x")],
    [
      "events and prices full of junk",
      (url) =>
        url.host.includes("gamma")
          ? json({ events: [null, 1, "x", [], { id: {}, slug: [] }, { id: "1", slug: "btc-updown-5m-1795911300", tags: "x", markets: [null, { id: "z", outcomes: "[[[", clobTokenIds: 7 }] }] })
          : url.host.includes("clob")
            ? json({ "111": "x", "152": { BUY: "NaN", SELL: "Infinity" } })
            : json({ BTC: "abc", ETH: -5 }),
    ],
    ["a reply that says it is 9 MB", () => new Response("{}", { status: 200, headers: { "content-length": "9000000" } })],
    ["a reply that is 9 MB", () => new Response(`{"events":[],"pad":"${"x".repeat(9_000_000)}"}`, { status: 200 })],
  ];
  for (const [name, handler] of garbage) {
    let threw = false;
    let b: PredictionBoard | null = null;
    try {
      b = await getPredictionBoard("BTC", "1h", { fetch: fakeFetch(handler), now: () => NOW, env: {}, log: quiet, waitMs: 20_000 });
    } catch {
      threw = true;
    }
    const leaked = b?.errors.some((e) => /<html>|socket|oops|HTTP|NaN/.test(e)) ?? true;
    // Every case here leaves Hyperliquid without a usable price, so each one
    // says so; junk that is well-formed JSON is otherwise an empty market.
    check(
      `never throws: ${name}`,
      !threw &&
        b !== null &&
        Array.isArray(b.markets) &&
        b.markets.length === 0 &&
        b.strength === null &&
        b.coin === "BTC" &&
        b.tf === "1h" &&
        b.errors.includes(BOARD_ERRORS.spot) &&
        b.errors.every((e) => (Object.values(BOARD_ERRORS) as string[]).includes(e)) &&
        !leaked,
      threw ? "threw" : JSON.stringify(b?.errors)
    );
  }
  const hang = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;
  const t0 = Date.now();
  const slow = await getPredictionBoard("BTC", "1h", { fetch: hang, now: () => NOW, env: {}, log: quiet, waitMs: 40 });
  check(
    "a venue that never answers: an empty board saying it is still being read (pending, so the client asks again within seconds), without waiting for it",
    slow.errors[0] === BOARD_ERRORS.slow && slow.markets.length === 0 && slow.pending === true && slow.unread === undefined && slow.servedAt === NOW && Date.now() - t0 < 2_000,
    `${Date.now() - t0} ms, ${JSON.stringify(slow.errors)}`
  );
  const probes: string[] = [];
  const badCoin = await getPredictionBoard("../../etc/passwd", "1h", { fetch: fakeFetch(venueHandler(), probes), now: () => NOW, env: {} });
  const badTf = await getPredictionBoard("BTC", "2h" as ConfidenceTf, { fetch: fakeFetch(venueHandler(), probes), now: () => NOW, env: {} });
  check(
    "bad input never reaches a venue: an empty board with one plain line",
    probes.length === 0 && badCoin.errors[0] === BOARD_ERRORS.input && badTf.errors[0] === BOARD_ERRORS.input && badTf.tf === "1h" && badCoin.servedAt === NOW,
    `${probes.length} requests`
  );
  check(
    "the coin pattern (the route checks the same)",
    isBoardCoin("BTC") && isBoardCoin("kPEPE") && isBoardCoin("xyz:NVDA") && !isBoardCoin("xyz:NVDA:X") && !isBoardCoin("BTC?x=1") && !isBoardCoin("") && !isBoardCoin("a/b") && !isBoardCoin(null),
    "BTC, kPEPE, xyz:NVDA in; xyz:NVDA:X, BTC?x=1, \"\", a/b, null out"
  );
  check(
    "traded coins: kPEPE is PEPE, flx:BTC is BTC (crypto), xyz:SP500 the S&P, km:USTECH the Nasdaq-100, xyz:GOLD other",
    tradedAssetOf("kPEPE").label === "PEPE" &&
      tradedAssetOf("flx:BTC").group === "crypto" &&
      tradedAssetOf("xyz:SP500").label === "SPX" &&
      tradedAssetOf("km:USTECH").label === "NDX" &&
      tradedAssetOf("xyz:NVDA").group === "tech" &&
      tradedAssetOf("xyz:GOLD").group === "other",
    JSON.stringify(["kPEPE", "flx:BTC", "xyz:SP500", "km:USTECH", "xyz:GOLD"].map((c) => tradedAssetOf(c)))
  );

  check("no unexpected host or path was asked", unexpected.length === 0, unexpected.slice(0, 3).join(", ") || "none");
  check("no real network request was attempted", netAttempts === 0, `${netAttempts}`);
  console.log(failed === 0 ? "\nAll prediction-board checks passed." : `\n${failed} check(s) FAILED.`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
