import "server-only";

// stockCheck — is the price a stock is about to trade at any good?
//
// Founder, 2026-12-29: there have to be "multiple ways to verify price before
// they transact". Pyth is not one of them.
//
// A route is priced by the pools it runs through, and some of a stock's pools
// are small: one large trade moves them, and every price read from them. So
// before a purchase or a sale is built, what the route pays or asks for ONE
// SHARE is held against prices that do not come from those pools.
//
// ── WHO IS ASKED (measured 2026-12-29, 64 stocks) ──
//   Hyperliquid   the stock's own order book, day and night            38 of 64
//   Chainlink     its feeds on Ethereum and on chain 4663              22
//   Chain4663     the stock tokens of that network, in their own pools 48
//   CoinGecko     another issuer's tokens ("bStocks"), day and night   40
//   the company   its share price, which Jupiter sends with a token    63
//   our pools     stockPrices.ts                                       all
// Our pools are the ones the trade goes through. They are heard only against a
// lone source, never for a price: a pushed pool would vouch for itself.
//
// ── HOW IT IS DECIDED ──
//   1. The sources must agree: more than half of them, and at least two, lie
//      near the middle one. One wild source does not move the middle.
//   2. Another issuer's token (Chain4663, CoinGecko) confirms a price and does
//      not set it where a first-hand one is there: an order book, a feed, the
//      share price. The smaller of those pools jump 4% from trade to trade.
//   3. While the US exchanges rest (weekends, holidays) Chainlink stands still
//      and the share price may. Then the ones that trade day and night decide,
//      and Hyperliquid alone only near the last share price.
//   4. One first-hand source that nobody confirms is believed if our pools do
//      not contradict it, and the route is held to a tighter limit. Two that
//      contradict each other, or none: no trade.
//   5. The route may be a little worse than that price. It may also be better,
//      up to where only a wrong share count explains it (stockShares.ts).
//
// Everything is PER SHARE. A route deals in raw tokens and one raw token can be
// several shares, eight for SanDisk: use routePerShareUsd().

import { createPublicClient, fallback, http, parseAbi } from "viem";
import { FEEDS, RPC_URLS, STALE_S, toPrice } from "@/features/max-ai/macro/chainlink";
import { cgConfig } from "@/lib/marketTokens/coingecko7d";
import { ROBINHOOD_IS_TESTNET } from "@/lib/wallets/chains";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import { allSpotEquities, companyFor } from "@/lib/stocks/spotEquities";
import { stockMarkKey, stockMarks, type StockChain } from "@/lib/stocks/stockPrices";

export type StockSourceKind =
  /** An order book open day and night. */
  | "venue"
  /** Another issuer's token for the same stock, in other pools. Day and night. */
  | "sister"
  /** Chainlink. Written only while the exchanges' week runs. */
  | "feed"
  /** The share price itself. Rests with the exchanges. */
  | "company"
  /** The pools the trade goes through. */
  | "pool";

export type StockSource = {
  /** One name, one vote: Chainlink on two networks is still Chainlink. */
  name: string;
  perShareUsd: number;
  /** Since the source itself wrote it, where it says so; else since we asked. */
  ageMs: number;
  kind: StockSourceKind;
};

export type StockSide = "buy" | "sell";
export type StockRefusal =
  /** The route is worse than the market by more than the limit. */
  | "TOO_FAR"
  /** So much better that the share count must be wrong. */
  | "TOO_GOOD"
  | "SOURCES_DIFFER"
  | "NO_SOURCE"
  /** The route's own price is not a number. */
  | "NO_ROUTE_PRICE";

export type StockVerdict =
  | {
      ok: true;
      against: {
        perShareUsd: number;
        names: string[];
        /** How much worse than that the route is; negative when better. */
        worseBps: number;
        /** What the fill may still lose before it is over the limit. The order's
         *  own slippage must not be wider, or the check holds for the quote and
         *  not for the trade: the platform's default is 2,000. */
        roomBps: number;
      };
    }
  /** `seen` is for the server's log, never for a person. */
  | { ok: false; reason: StockRefusal; seen: string };

// ── THE LIMITS ──
// From 388 real Jupiter quotes ($25, $500, $5,000, both ways, all 65 Solana
// stocks) in the night of 2026-12-29 and eleven days of hourly prices. 21 of
// them are refused, 19 at $5,000: too much for the stock's pools.

/** From the middle source. Two may so be 3% apart: the widest gap seen between
 *  two first-hand ones was 2.1% (Costco's last night trade), the smallest wrong
 *  share count that costs real money 11.9% (STRCX). */
const AGREE_BPS = 150;
/** The boards call a stock thin from 3% on (STOCK_THIN_BPS); the 2% on top is
 *  that widest honest gap. */
const WORSE_BPS = 500;
/** Against a single source. It may itself be 2 or 3% off and nobody would say
 *  so: DeFi Development's share price jumped 2.6% within two minutes that night
 *  while its pools stood still. */
const LONE_WORSE_BPS = 300;
/** The best real quote was 4.1% better than the market (after that jump), the
 *  next 1.0%. In eleven days of hourly prices a pool was further off than this
 *  twice: BOT's when it was pushed, Costco's in an hour nobody traded. A share
 *  count used twice is 10.7% off at the least. */
const BETTER_BPS = 700;
/** Hyperliquid alone against the last share price. The widest move over the two
 *  weekends measured was 4.4%. */
const RESTED_BPS = 500;
/** What stays open for the fill when the quote is already at the limit. */
const LEAST_ROOM_BPS = 50;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const MAX_AGE_MS: Record<StockSourceKind, number> = {
  venue: MINUTE,
  sister: 10 * MINUTE,
  company: 5 * MINUTE,
  pool: 2 * MINUTE,
  // Every feed writes at least once a day while the week runs.
  feed: 26 * HOUR,
};
/** A clock may be a little ahead of ours. */
const AHEAD_MS = 10 * MINUTE;

const STANDS_STILL: ReadonlySet<StockSourceKind> = new Set(["feed", "company"]);
const isFirstHand = (s: StockSource) => s.kind !== "sister" && s.kind !== "pool";

/** Friday 8 p.m. to Sunday 8 p.m. in New York: no US share trades anywhere. */
export function isWeekend(now: number): boolean {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const day = parts.find((p) => p.type === "weekday")?.value;
  const hour = Number(parts.find((p) => p.type === "hour")?.value);
  return day === "Sat" || (day === "Fri" && hour >= 20) || (day === "Sun" && hour < 20);
}

const usable = (n: number) => Number.isFinite(n) && n > 0;
const apartBps = (a: number, b: number) => Math.abs(a / b - 1) * 10_000;

function middle(of: readonly number[]): number {
  const s = [...of].sort((a, b) => a - b);
  const i = s.length >> 1;
  return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2;
}

type Price = { perShareUsd: number; names: string[] };

const priceOf = (of: readonly StockSource[]): Price => ({
  perShareUsd: middle(of.map((s) => s.perShareUsd)),
  names: of.map((s) => s.name),
});

/** Rules 1 and 2. Null when they contradict each other, or are fewer than two. */
function agreed(of: readonly StockSource[]): Price | null {
  const { perShareUsd: m } = priceOf(of);
  const near = of.filter((s) => apartBps(s.perShareUsd, m) <= AGREE_BPS);
  if (near.length < 2 || near.length * 2 <= of.length) return null;
  const firstHand = near.filter(isFirstHand);
  return { ...priceOf(firstHand.length > 0 ? firstHand : near), names: near.map((s) => s.name) };
}

/** What one share costs or brings in a route. `usd` is the swap alone: with a
 *  bridge's or our own fee in it, a small order would look overpriced. */
export function routePerShareUsd(r: { usd: number; tokensRaw: bigint; decimals: number; sharesPerToken: number }): number {
  return r.usd / ((Number(r.tokensRaw) / 10 ** r.decimals) * r.sharesPerToken);
}

export function judgeStockPrice(q: {
  side: StockSide;
  routePerShareUsd: number;
  sources: readonly StockSource[];
  now: number;
  /** The exchanges are shut on a weekday, or nobody can tell
   *  (readStockSources finds out). */
  holiday?: boolean;
}): StockVerdict {
  const resting = q.holiday === true || isWeekend(q.now);

  // The youngest answer of each name, and none that is out of date.
  const byName = new Map<string, StockSource>();
  for (const s of q.sources) {
    const oldest = s.kind === "feed" && resting ? STALE_S * 1000 : MAX_AGE_MS[s.kind];
    if (!usable(s.perShareUsd) || !(s.ageMs <= oldest) || s.ageMs < -AHEAD_MS) continue;
    const had = byName.get(s.name);
    if (!had || s.ageMs < had.ageMs) byName.set(s.name, s);
  }
  const heard = [...byName.values()];
  const pool = heard.find((s) => s.kind === "pool") ?? null;
  const witnesses = heard.filter((s) => s.kind !== "pool");
  const asleep = resting ? witnesses.filter((s) => STANDS_STILL.has(s.kind)) : [];
  const awake = witnesses.filter((s) => !asleep.includes(s));

  const refuse = (reason: StockRefusal): StockVerdict => ({
    ok: false,
    reason,
    seen: `${q.side} at ${q.routePerShareUsd} a share${resting ? ", exchanges resting" : ""}; ${
      heard.map((s) => `${s.name} ${s.perShareUsd}`).join(", ") || "nobody answered"
    }`,
  });

  if (!usable(q.routePerShareUsd)) return refuse("NO_ROUTE_PRICE");

  let limit = WORSE_BPS;
  let price = agreed(awake);
  const firstHand = awake.filter(isFirstHand);
  if (!price && firstHand.length === 0) price = agreed([...awake, ...asleep]);
  if (!price && firstHand.length === 1 && asleep.length > 0) {
    // Rule 3: the order book that is awake, and the last share price behind it.
    if (apartBps(firstHand[0].perShareUsd, priceOf(asleep).perShareUsd) <= RESTED_BPS) price = priceOf(firstHand);
  } else if (!price && firstHand.length <= 1) {
    // Rule 4: nobody confirms it.
    const alone = firstHand.length === 1 ? firstHand : asleep;
    if (alone.length === 0) return refuse("NO_SOURCE");
    price = alone.length === 1 ? priceOf(alone) : agreed(alone);
    if (price && pool && apartBps(pool.perShareUsd, price.perShareUsd) > LONE_WORSE_BPS) price = null;
    limit = LONE_WORSE_BPS;
  }
  if (!price) return refuse("SOURCES_DIFFER");

  const gap = q.routePerShareUsd / price.perShareUsd - 1;
  const worseBps = (q.side === "buy" ? gap : -gap) * 10_000;
  if (worseBps > limit) return refuse("TOO_FAR");
  if (worseBps < -BETTER_BPS) return refuse("TOO_GOOD");
  // Slippage takes from what is received: shares in a purchase, dollars in a sale.
  const [worse, most] = [worseBps / 10_000, limit / 10_000];
  const room = q.side === "buy" ? 1 - (1 + worse) / (1 + most) : 1 - (1 - most) / (1 - worse);
  return { ok: true, against: { ...price, worseBps, roomBps: Math.max(LEAST_ROOM_BPS, Math.floor(room * 10_000)) } };
}

// ── THE READERS ──
// All at once, none ever throws, and a trade waits TOGETHER_MS for all of them.
// An answer that comes later is kept for the next trade, so the preview a buyer
// sees first has usually fetched what the purchase needs.

const TOGETHER_MS = 1_500;
const READ_MS = 4_000;

type Kept<T> = { value: T; at: number };
const kept = new Map<string, Kept<unknown>>();
const asking = new Map<string, Promise<Kept<unknown> | null>>();

/** Null when it takes too long or goes wrong. */
function inTime<T>(p: Promise<T | null>): Promise<T | null> {
  return new Promise((done) => {
    const late = setTimeout(() => done(null), TOGETHER_MS);
    const end = (v: T | null) => {
      clearTimeout(late);
      done(v);
    };
    p.then(end, () => end(null));
  });
}

/** One question to one source, shared by everyone who asks within `keepMs`.
 *  When the source is late or down, its last answer with its true age: the
 *  judge decides whether that is still young enough. */
async function once<T>(key: string, keepMs: number, read: () => Promise<T | null>): Promise<Kept<T> | null> {
  const had = (kept.get(key) as Kept<T> | undefined) ?? null;
  if (had && Date.now() - had.at < keepMs) return had;
  let reading = asking.get(key) as Promise<Kept<T> | null> | undefined;
  if (!reading) {
    reading = Promise.resolve()
      .then(read)
      .then((value) => {
        if (value === null) return null;
        const got = { value, at: Date.now() };
        kept.set(key, got);
        return got;
      })
      .finally(() => asking.delete(key));
    asking.set(key, reading);
  }
  return (await inTime(reading)) ?? had;
}

async function json<T>(url: string, more: { body?: unknown; headers?: Record<string, string> } = {}): Promise<T | null> {
  const res = await fetch(url, {
    method: more.body ? "POST" : "GET",
    headers: { accept: "application/json", ...(more.body ? { "content-type": "application/json" } : {}), ...more.headers },
    body: more.body ? JSON.stringify(more.body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(READ_MS),
  });
  return res.ok ? ((await res.json()) as T) : null;
}

// ── HYPERLIQUID ──
// The order book of the stock's market: a third of a second, and the venue's
// own time on it. Always the main network, whatever the perps page trades on.
// Two more are listed on its small "io" venue, Boeing and Lockheed, with less
// than $400 near the price; the depth asked for below would refuse them anyway.

const HYPERLIQUID = new Map<string, string>([
  ...(
    "AAPL AMZN AVGO BABA BB BOT COIN COST CRCL DELL DKNG DRAM GME GOOGL HIMS HOOD IBM INTC LLY META MRNA MRVL " +
    "MSFT MSTR MU NBIS NVDA PLTR RBLX RDDT RIVN SKHY SNDK SPCX STRC TSLA TTWO"
  )
    .split(" ")
    .map((t): [string, string] => [t, `xyz:${t}`]),
  ["GPRO", "io:GPRO"],
]);

type Level = { px: string; sz: string };
const MAX_SPREAD = 0.01;
/** On each side, within 1% of the middle. */
const MIN_BOOK_USD = 2_000;

/** The middle of a book, or null when it is too wide or too empty to say. */
export function bookMiddle(levels: readonly (readonly Level[])[] | undefined): number | null {
  const [bids = [], asks = []] = levels ?? [];
  const bid = Number(bids[0]?.px);
  const ask = Number(asks[0]?.px);
  if (!usable(bid) || !usable(ask) || ask < bid) return null;
  const mid = (bid + ask) / 2;
  if ((ask - bid) / mid > MAX_SPREAD) return null;
  const near = (side: readonly Level[]) =>
    side.reduce((usd, l) => (Math.abs(Number(l.px) / mid - 1) <= 0.01 ? usd + Number(l.px) * Number(l.sz) : usd), 0);
  return Math.min(near(bids), near(asks)) >= MIN_BOOK_USD ? mid : null;
}

async function hyperliquid(ticker: string): Promise<StockSource | null> {
  const coin = HYPERLIQUID.get(ticker);
  if (!coin) return null;
  const got = await once(`book:${coin}`, 5_000, async () => {
    const book = await json<{ time?: number; levels?: Level[][] }>("https://api.hyperliquid.xyz/info", { body: { type: "l2Book", coin } });
    const mid = bookMiddle(book?.levels);
    return mid === null || !book?.time ? null : { mid, time: book.time };
  });
  return got && { name: "Hyperliquid", kind: "venue", perShareUsd: got.value.mid, ageMs: Date.now() - got.value.time };
}

// ── CHAINLINK, AND THE STOCK TOKENS OF CHAIN 4663 ──
// Two reads, one per network, for every stock at once. Each address answered
// with its own name and 8 decimals on 2026-12-29. On chain 4663 a feed prices one
// TOKEN, so it is divided by that token's own share count.

const TOKENS_4663: Readonly<Record<string, `0x${string}`>> = {
  AAPL: "0xaf3d76f1834a1d425780943c99ea8a608f8a93f9",
  AMC: "0x05a3d1cd21d0c88145e82600e62e7e496e0f222b",
  AMZN: "0x12f190a9f9d7d37a250758b26824b97ce941bf54",
  AVGO: "0x156e175dd063a8ce274c50654ef40e0032b3fbcf",
  BA: "0x4d21483a44bf67a86b77e3da301411880797d452",
  BABA: "0xad25ac6c84d497db898fa1e8387bf6af3532a1c4",
  BB: "0x48e39e56acdba37b09020c0b734a613c9a2f100a",
  BULL: "0xcef9027c7d6985b85f0ba431125073529a947a68",
  COIN: "0x6330d8c3178a418788df01a47479c0ce7ccf450b",
  COST: "0x4ea005168d7f09a7a0ba9d1def21a479950e44c2",
  CRCL: "0xdf0992e440dd0be65bd8439b609d6d4366bf1cb5",
  DELL: "0x941ae714ec6d8130c7b75d67160ca08f1e7d11dd",
  DJT: "0x1d11f0496982706c5e14a514d4e79f2e6bde4516",
  DKNG: "0x0ef754390ff70ee1f2326b3be86f3e51bd0e425c",
  GME: "0x1b0e319c6a659f002271b69db8a7df2f911c153e",
  GOOGL: "0x2e0847e8910a9732eb3fb1bb4b70a580adad4fe3",
  HIMS: "0xccee82fe024c36fa15e1005ede3e9e4787e23d09",
  IBM: "0x980dcf6766fa79f5cf0c4aadb3ab477ff15a9619",
  INTC: "0xc72b96e0e48ecd4dc75e1e45396e26300bc39681",
  JNJ: "0x03dfbbe0ac4e7bcdafd08ed41a400326b77d8c80",
  KO: "0xd938e7a9dfc827151815f0caa2da82dca01de137",
  LLY: "0x8005d266423c7ea827372c9c864491e5786600ea",
  LMT: "0x329fcaceb9ad6f9580dd5f643fed0646900d043c",
  LULU: "0x4e62068525ab11fe768e29dfd00ef909b9803016",
  MCD: "0x2fdaa4604f10f4ae7f66fa48a174bcd25b1ece20",
  META: "0xc0d6457c16cc70d6790dd43521c899c87ce02f35",
  MRNA: "0x43b07d15ce533bec5476d70c22a78a1b2b662155",
  MRVL: "0x62fd0668e10d8b72339be2dcf7643001688ff13b",
  MSFT: "0xe93237c50d904957cf27e7b1133b510c669c2e74",
  MSTR: "0xec262a75e413fafd0df80480274532c79d42da09",
  MU: "0xff080c8ce2e5feadaca0da81314ae59d232d4afd",
  NBIS: "0x9d9c6684f596f66a64c030b93a886d51fd4d7931",
  NVDA: "0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec",
  PFE: "0x7066a64c24e4206cd62e83bf198c1e7eb361f51e",
  PLTR: "0x894e1ec2d74ffe5aef8dc8a9e84686accb964f2a",
  QQQ: "0xd5f3879160bc7c32ebb4dc785f8a4f505888de68",
  QUBT: "0x59818904ab4ce163b3ce4ffb64f2d6ca02c434b4",
  RBLX: "0xf0c4bf4c582cb3836e98394b1d4e7b7281101be8",
  RDDT: "0x05b37fb53a299a1b874a619e1c4c404d52c36f4c",
  RIVN: "0xb1bf26c1d20ff267a4f93550d1e0d06ac40a114b",
  SHOP: "0xf53f66751b1eff985311b693531e3290f600c410",
  SNAP: "0xf6589f11bc40b669e584073f428b05562f568733",
  SNDK: "0xb90a19ff0af67f7779aff50a882a9cff42446400",
  SPCX: "0x4a0e65a3eccec6dbe60ae065f2e7bb85fae35eea",
  SPY: "0x117cc2133c37b721f49de2a7a74833232b3b4c0c",
  TSLA: "0x322f0929c4625ed5bad873c95208d54e1c003b2d",
  TTWO: "0x5e81213613b6b86eab4c6c50d718d34359459786",
  UPS: "0xf23250dac154d05bb671cb0d0ebef3c635c79ce2",
};

/** Chainlink on chain 4663, US dollars for one of its tokens. */
const FEEDS_4663: Readonly<Record<string, `0x${string}`>> = {
  AAPL: "0x6B22A786bAa607d76728168703a39Ea9C99f2cD0",
  AMZN: "0xD5a1508ceD74c084eBf3cBe853e2C968fB2a651C",
  BABA: "0x62Cc8F9b5f56a33c9C8A60c8B92779f523c4E984",
  COIN: "0x30398b0B0df82a009bB2D507BC7fE1dc6d3ca294",
  CRCL: "0x6652eDf64bA3731C4F2D3ce821A0Fb1f1f6b482a",
  DELL: "0x1C6c8cADBe02E19129c39dDB92281cE4c0bf206b",
  GME: "0x27C71df6A64fB476468EdF256CF72c038baB5B67",
  GOOGL: "0xF6f373a037c30F0e5010d854385cA89185AE638b",
  INTC: "0x3f390C5C24628Ac7C489515402235FeAD71D1913",
  META: "0x7C38C00C30BEe9378381E7B6135d7283356D71b1",
  MSFT: "0x45C3C877C15E6BA2EBB19eA114Ea508d14C1Af2E",
  MSTR: "0x396118bdFB181e6240E74D243F266B061c0edc3D",
  MU: "0x425EEFdCf05ed6526C3cE61Af99429A228a6d596",
  NBIS: "0xE1D87B116Ba0fe898998f1D140339D1fA1E09705",
  NVDA: "0x379EC4f7C378F34a1B47E4F3cbeBCbAC3E8E9F15",
  PLTR: "0x820ABedFF239034956B7A9d2F0a331f9F075eB4c",
  QQQ: "0x80901d846d5D7B030F26B480776EE3b29374C2ae",
  SNDK: "0xfb133Fa4B7b385802B693a293606682Df47109A3",
  SPCX: "0xB265810950ba6c5C0Ff821c9963014a56fD8Bffb",
  SPY: "0x319724394D3A0e3669269846abE664Cd621f9f6A",
  TSLA: "0x4A1166a659A55625345e9515b32adECea5547C38",
};

/** Chainlink on Ethereum, US dollars for one share. STRC's writes only from
 *  9:30 to 16:00; the others from Sunday 20:00 to Friday 20:00. */
const ETHEREUM_FEEDS: Readonly<Record<string, `0x${string}`>> = {
  ...Object.fromEntries(FEEDS.map((f) => [f.symbol.replace("chainlink:", ""), f.address])),
  SPCX: "0xa4f8f863a192FB028c81E242740A48fFf89883AA",
  STRC: "0xf4d2076277fff631EFC4385Ab36b1f7734218d23",
};

const FEED_DECIMALS = 8;
/** The 21 feeds on chain 4663 were never all silent for longer than 66 minutes
 *  while the exchanges' week ran (23 to 29 December), and for 76 hours over
 *  Christmas. Longer than this on a weekday is a holiday. */
const HOLIDAY_AFTER_MS = 3 * HOUR;

const PUBLIC_4663 = "https://rpc.mainnet.chain.robinhood.com";
/** Stocks and their feeds are on the main network, whatever this deployment
 *  trades coins on. */
const urls4663 = () => (ROBINHOOD_IS_TESTNET ? [PUBLIC_4663] : [...new Set([evmRpcUrl("robinhood"), PUBLIC_4663])]);

/** At the same address on both networks. */
const MULTICALL = "0xcA11bde05977b3631167028862bE2a173976CA11";
const FEED_ABI = parseAbi(["function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)"]);
const TOKEN_ABI = parseAbi(["function uiMultiplier() view returns (uint256)"]);

type FeedPrice = { usd: number; writtenAt: number };
type OnChain = { feeds: Map<string, FeedPrice>; shares: Map<string, number> };

async function onChain(
  urls: readonly string[],
  feeds: Readonly<Record<string, `0x${string}`>>,
  tokens: Readonly<Record<string, `0x${string}`>>
): Promise<OnChain | null> {
  const client = createPublicClient({ transport: fallback(urls.map((u) => http(u, { timeout: READ_MS / 2, retryCount: 0 }))) });
  const [rounds, counts] = await Promise.all([
    client.multicall({
      multicallAddress: MULTICALL,
      contracts: Object.values(feeds).map((address) => ({ address, abi: FEED_ABI, functionName: "latestRoundData" as const })),
    }),
    client.multicall({
      multicallAddress: MULTICALL,
      contracts: Object.values(tokens).map((address) => ({ address, abi: TOKEN_ABI, functionName: "uiMultiplier" as const })),
    }),
  ]);
  const out: OnChain = { feeds: new Map(), shares: new Map() };
  Object.keys(tokens).forEach((ticker, i) => {
    const shares = counts[i].status === "success" ? Number(counts[i].result) / 1e18 : 0;
    if (usable(shares)) out.shares.set(ticker, shares);
  });
  Object.keys(feeds).forEach((ticker, i) => {
    const round = rounds[i];
    if (round.status !== "success") return;
    const usd = toPrice(round.result[1], FEED_DECIMALS);
    // A token's feed without the token's share count is not a share's price.
    const shares = ticker in tokens ? out.shares.get(ticker) : 1;
    if (usd !== null && shares) out.feeds.set(ticker, { usd: usd / shares, writtenAt: Number(round.result[3]) * 1000 });
  });
  return out.feeds.size > 0 ? out : null;
}

const on4663 = () => once("chain:4663", 20_000, () => onChain(urls4663(), FEEDS_4663, TOKENS_4663));
const onEthereum = () => once("chain:ethereum", 20_000, () => onChain(RPC_URLS, ETHEREUM_FEEDS, {}));

function chainlink(ticker: string, networks: readonly (Kept<OnChain> | null)[]): StockSource | null {
  let last: FeedPrice | null = null;
  for (const n of networks) {
    const f = n?.value.feeds.get(ticker);
    if (f && (!last || f.writtenAt > last.writtenAt)) last = f;
  }
  return last && { name: "Chainlink", kind: "feed", perShareUsd: last.usd, ageMs: Date.now() - last.writtenAt };
}

/** What the pools there are quoted in, besides another of those tokens. */
const QUOTES_4663: ReadonlySet<string> = new Set([
  "0x5fc5360d0400a0fd4f2af552add042d716f1d168", // USDG
  "0x0bd7d308f8e1639fab988df18a8011f41eacad73", // WETH
  ...Object.values(TOKENS_4663),
]);
const MIN_POOL_USD = 5_000;

type Pair = {
  baseToken?: { address?: string };
  quoteToken?: { address?: string };
  priceUsd?: string;
  liquidity?: { usd?: number };
};

async function chain4663(ticker: string, network: Promise<Kept<OnChain> | null>): Promise<StockSource | null> {
  const address = TOKENS_4663[ticker];
  if (!address) return null;
  const [got, chain] = await Promise.all([
    once(`pools:${ticker}`, 20_000, async () => {
      const pairs = await json<Pair[]>(`https://api.dexscreener.com/tokens/v1/robinhood/${address}`);
      const deepest = (Array.isArray(pairs) ? pairs : [])
        .filter((p) => p.baseToken?.address?.toLowerCase() === address && QUOTES_4663.has(p.quoteToken?.address?.toLowerCase() ?? ""))
        .sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0];
      return deepest && (deepest.liquidity?.usd ?? 0) >= MIN_POOL_USD && usable(Number(deepest.priceUsd)) ? Number(deepest.priceUsd) : null;
    }),
    network,
  ]);
  const shares = chain?.value.shares.get(ticker);
  return got && shares ? { name: "Chain4663", kind: "sister", perShareUsd: got.value / shares, ageMs: Date.now() - got.at } : null;
}

// ── COINGECKO ──
// Another issuer's tokens, "bStocks", on BNB: the closest to the share of all
// the issuers it lists (0.02% off as a rule, 1.2% at most that night; Costco's
// lags by 2% on Sundays). Pinned one by one: its names repeat, and Bank of
// America's token is called BAC. Needs COINGECKO_API_KEY in production, as
// every CoinGecko read here does.

const BSTOCKS: Readonly<Record<string, string>> = {
  AAPL: "apple-bstocks-tokenized-stock",
  AMC: "amc-entertainment-holdings-bstocks-tokenized-stock",
  AMZN: "amazon-bstocks-tokenized-stock",
  AVGO: "broadcom-bstocks-tokenized-stock",
  BABA: "alibaba-bstocks-tokenized-stock",
  BB: "blackberry-bstocks-tokenized-stock",
  BOT: "robostrategy-bstocks-tokenized-stock",
  "BRK.B": "berkshire-hathaway-bstocks-tokenized-stock",
  COIN: "coinbase-bstocks-tokenized-stock",
  COST: "costco-bstocks-tokenized-stock",
  CRCL: "circle-internet-group-bstock",
  DELL: "dell-bstocks-tokenized-stock",
  DJT: "trump-media-technology-group-cord-bstocks-tokenized-stock",
  DRAM: "roundhill-memory-etf-bstocks-tokenized-stock",
  GME: "gamestop-bstocks-tokenized-stock",
  GOOGL: "alphabet-bstocks-tokenized-stock",
  GPRO: "gopro-bstocks-tokenized-stock",
  HIMS: "hims-hers-bstocks-tokenized-stock",
  HOOD: "robinhood-bstocks-tokenized-stock",
  IBM: "ibm-bstocks-tokenized-stock",
  INTC: "intel-tokenized-bstocks",
  LLY: "eli-lilly-bstocks-tokenized-stock",
  META: "meta-platforms-bstocks-tokenized-stock",
  MRNA: "moderna-bstocks-tokenized-stock",
  MRVL: "marvell-technology-bstocks-tokenized-stock",
  MSFT: "microsoft-bstocks-tokenized-stock",
  MSTR: "strategy-tokenized-bstocks",
  MU: "micron-technology-bstock",
  NBIS: "nebius-bstocks-tokenized-stock",
  NVDA: "nvidia-bstocks",
  PLTR: "palantir-technologies-bstocks-tokenized-stock",
  QQQ: "invesco-qqq-trust-bstocks-tokenized-stock",
  RDDT: "reddit-bstocks-tokenized-stock",
  SKHY: "sk-hynix-bstocks-tokenized-stock",
  SNDK: "sandisk-bstocks-tokenized-stock",
  SPCX: "spacex-bstocks-tokenized-stock",
  SPY: "spy-bstocks-tokenized-stock",
  TSLA: "tesla-bstocks-tokenized-stock",
  TTWO: "take-two-interactive-software-bstocks-tokenized-stock",
  WEN: "wendy-s-bstocks-tokenized-stock",
};
const MIN_DAY_USD = 5_000;

async function coingecko(ticker: string): Promise<StockSource | null> {
  const id = BSTOCKS[ticker];
  const cg = id ? cgConfig() : null;
  if (!cg) return null;
  const got = await once("bstocks", 30_000, () =>
    json<Record<string, { usd?: number; usd_24h_vol?: number; last_updated_at?: number }>>(
      `${cg.base}/simple/price?ids=${Object.values(BSTOCKS).join(",")}&vs_currencies=usd&include_24hr_vol=true&include_last_updated_at=true`,
      { headers: cg.headers }
    )
  );
  const p = got?.value[id];
  if (!p?.usd || !p.last_updated_at || (p.usd_24h_vol ?? 0) < MIN_DAY_USD) return null;
  return { name: "CoinGecko", kind: "sister", perShareUsd: p.usd, ageMs: Date.now() - p.last_updated_at * 1000 };
}

// ── THE COMPANY'S SHARE PRICE ──
// Jupiter sends it beside a token's own price (`stockData`), from the issuer.
// It is not in Jupiter's documentation. If it goes away this source is silent
// and the others go on; eight stocks have no other (the list is in the check).
// Fifty stocks to a question, the most it takes: without a key it answers one
// question every two seconds, and one of these serves everybody.

const JUPITER_IDS = 50;

async function company(chain: StockChain, address: string, ticker: string): Promise<StockSource | null> {
  const mints = allSpotEquities().map((e) => e.mint);
  const at = chain === "solana" ? mints.indexOf(address) : mints.findIndex((m) => companyFor("solana", m)?.ticker === ticker);
  if (at < 0) return null;
  const page = Math.floor(at / JUPITER_IDS);
  const key = process.env.JUPITER_API_KEY?.trim();
  const got = await once(`shares:${page}`, 15_000, () =>
    json<Record<string, { stockData?: { price?: number } } | null>>(
      `https://api.jup.ag/price/v3?ids=${mints.slice(page * JUPITER_IDS, (page + 1) * JUPITER_IDS).join(",")}`,
      { headers: key ? { "x-api-key": key } : {} }
    )
  );
  const usd = got?.value[mints[at]]?.stockData?.price;
  return got && usd ? { name: "Company", kind: "company", perShareUsd: usd, ageMs: Date.now() - got.at } : null;
}

// ── OUR OWN POOLS ──

async function pools(chain: StockChain, address: string): Promise<StockSource | null> {
  const marks = await inTime(stockMarks(chain, [address], { maxAgeMs: 20_000 }));
  const mark = marks?.get(stockMarkKey(chain, address));
  return mark ? { name: "Pools", kind: "pool", perShareUsd: mark.priceUsd, ageMs: Date.now() - mark.readAt } : null;
}

/** Who can be asked about a stock. For the check: a stock added to the lists
 *  without a source of its own shows up there. */
export const stockSourceNames = (ticker: string): string[] => [
  ...(HYPERLIQUID.has(ticker) ? ["Hyperliquid"] : []),
  ...(ticker in FEEDS_4663 || ticker in ETHEREUM_FEEDS ? ["Chainlink"] : []),
  ...(ticker in TOKENS_4663 ? ["Chain4663"] : []),
  ...(ticker in BSTOCKS ? ["CoinGecko"] : []),
  ...(allSpotEquities().some((e) => companyFor("solana", e.mint)?.ticker === ticker) ? ["Company"] : []),
];

/** Everything known about one stock right now. Never throws. */
export async function readStockSources(chain: StockChain, address: string): Promise<{ sources: StockSource[]; holiday: boolean }> {
  const ticker = companyFor(chain, address)?.ticker;
  if (!ticker) return { sources: [], holiday: false };
  const network = on4663();
  const [here, eth, ...others] = await Promise.all([
    network,
    ticker in ETHEREUM_FEEDS ? onEthereum() : null,
    hyperliquid(ticker),
    // A stock bought on that network goes through these very pools.
    chain === "robinhood" ? null : chain4663(ticker, network),
    coingecko(ticker),
    company(chain, address, ticker),
    pools(chain, address),
  ]);
  const newest = Math.max(0, ...[...(here?.value.feeds.values() ?? [])].map((f) => f.writtenAt));
  return {
    sources: [chainlink(ticker, [here, eth]), ...others].filter((s): s is StockSource => s !== null),
    // Also when that network did not answer and nobody can tell: on a working day
    // it refuses no more, on a holiday it keeps two prices that stand still from
    // outvoting the one that moves.
    holiday: Date.now() - newest > HOLIDAY_AFTER_MS,
  };
}

/** Before a stock's order is built: read, judge, and say why not in the log. */
export async function checkStockPrice(q: {
  chain: StockChain;
  address: string;
  side: StockSide;
  routePerShareUsd: number;
}): Promise<StockVerdict> {
  const { sources, holiday } = await readStockSources(q.chain, q.address);
  const verdict = judgeStockPrice({ side: q.side, routePerShareUsd: q.routePerShareUsd, sources, now: Date.now(), holiday });
  if (!verdict.ok) console.warn(`[stock-check] ${verdict.reason} ${companyFor(q.chain, q.address)?.ticker ?? q.address}: ${verdict.seen}`);
  return verdict;
}
