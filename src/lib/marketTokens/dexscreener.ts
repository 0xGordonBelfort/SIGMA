// dexscreener — the market-data client behind the Live Tokens board.
//
// ⚠️ NOT the app's only DexScreener caller, and not its only outbound
// market-data client — this header claimed both until 2026-08-29 and both
// were false. candidatePools() in src/lib/execution/solana/discovery.ts
// hits the SAME vendor at /latest/dex/tokens/<mint> for Solana pool
// discovery (reached today only by scripts/verify-solana-aggregator.ts, so
// it is a second client, not a second live surface), and
// src/lib/launchpad/solUsdOracle.ts polls CoinGecko for SOL/USD. A vendor
// swap made here covers neither of them.
//
// Founder 2026-08-27: real multi-chain token data on beta, sourced from
// DexScreener's public API (free, no key). CHAINS below is the SIX-chain
// board set. It is NOT "the chains we watch in ChainCursor": that set is
// DEPOSIT_WATCHED_CHAINS in src/lib/wallets/chains.ts and it is FIVE —
// hyperevm is excluded from deposit watching on purpose.
//
// Everything here is READ-ONLY and best-effort. A failed request returns
// an empty list rather than throwing, because the sweep's contract is
// "refresh what you can" — a dead vendor must never take the board down,
// and it must never blank rows that were valid a minute ago.

import { PUMP_PAIRS } from "@/lib/launchpad/pumpPairs";
import { stockTokenFor } from "@/lib/stocks/spotEquities";

/** DexScreener's own chain slugs. Stored verbatim on MarketToken.chain so
 *  adding a chain is a config change, not a migration. */
// ⚠️ SLUG TRUTH — AND THIS NOTE USED TO STATE IT BACKWARDS.
// Hyperliquid's EVM is "hyperevm" here (verified against the live API —
// "hyperliquid" returns nothing), and our wallet registry calls it
// "hyperevm" TOO. See the CHAINS.hyperevm entry in src/lib/wallets/
// chains.ts, which refuses the name "hyperliquid" deliberately: the chain
// Relay NAMES "hyperliquid" is id 1337, HyperCore's perps venue (USDC,
// 8dp), while ours is id 999 (HYPE, 18dp). Keying a chain id off the slug
// "hyperliquid" routes real funds to the wrong chain and nothing in this
// repo catches it. Never reintroduce "hyperliquid" as a slug in either
// vocabulary.
//
// All six names below happen to match their SigmaChain keys today. That is
// a coincidence to re-check, not an invariant: this list is DexScreener's
// vocabulary, it is stored VERBATIM on MarketToken.chain, and DexScreener
// can list a chain Sigma does not trade. Map explicitly; never cast a
// Chain to a SigmaChain.
export const CHAINS = [
  "solana",
  "base",
  "bsc",
  "ethereum",
  "hyperevm",
  "robinhood",
] as const;
export type Chain = (typeof CHAINS)[number];

/** Human labels for the UI's chain filter. */
export const CHAIN_LABEL: Record<Chain, string> = {
  solana: "Solana",
  base: "Base",
  bsc: "BNB",
  ethereum: "Ethereum",
  hyperevm: "Hyperliquid",
  robinhood: "Robinhood",
};

const API = "https://api.dexscreener.com";

// ── THERE IS DELIBERATELY NO MINIMUM-LIQUIDITY FLOOR ──
//
// An earlier version of this file enforced MIN_LIQUIDITY_USD = 25_000,
// justified as an anti-impostor guard. Founder 2026-08-28 removed it, and
// the reasoning is worth keeping so nobody reintroduces it:
//
//   A new pair bonding on Pump.fun launches with roughly $12K of
//   liquidity. A $25K floor excludes almost every fresh launch — which is
//   the single most interesting thing a DISCOVERY board can show.
//
// The floor was also not what actually stopped impostors. That is the
// per-ticker dedupe in fetchMarketTokens(): the real Trust Wallet at $191M
// beats the fake "TWT" at $1.59M on market cap, and the real DEGEN at
// $37.5M beats the $499K one, regardless of either's liquidity. The floor
// was removing honest small caps for a job something else was already
// doing.
//
// Liquidity is still INGESTED, surfaced on every row, and available as a
// board ordering — users who want to screen on it can. It is simply not a
// gate we impose for them.

/* (no MIN_LIQUIDITY_USD — see the note above before adding one) */

/** ⚠️ SEARCH-POLLUTION GUARD.
 *
 *  A live result from this API carries a `symbol` roughly TEN THOUSAND
 *  characters long — hundreds of real tickers concatenated
 *  ("BTCETHUSDTBNBUSDCXRPSOL…") so the token matches every symbol search
 *  anyone runs. Nothing else here would stop it: it clears the liquidity
 *  floor, it is not a stablecoin, and its cap/liquidity ratio is ordinary.
 *
 *  A ticker is a ticker. 24 characters is already generous — the longest
 *  legitimate symbol on this board is 8. Anything past that is not a name,
 *  it is an attack on the list, and it would also blow out every row it
 *  landed in. */
export const MAX_SYMBOL_LENGTH = 24;

/** ⚠️ LP-TOKEN GUARD, and it is the difference between a market board and
 *  a pool listing.
 *
 *  DexScreener indexes LP/pool tokens alongside real assets, and they look
 *  enormous: a "SOL-USDT" reporting a $310,092,917 market cap on
 *  $309,893,241 of liquidity. The tell is that the two figures are nearly
 *  equal — an LP token's market cap IS its pool, whereas a real asset's
 *  liquidity is a small fraction of its cap (real BONK: $269M cap on
 *  $149K liquidity). Without this guard, eight of the top rows on the
 *  board were pools, not tokens.
 *
 *  0.9 is deliberately loose: it only catches the mc≈liq signature and
 *  leaves genuinely liquid small caps alone. */
export const MAX_LIQUIDITY_TO_MCAP = 0.9;

/** ⚠️ VENDOR-ERROR CEILING.
 *
 *  DexScreener computes market cap from a token's reported supply, and on
 *  newer chains that supply is sometimes nonsense. Observed live on
 *  HyperEVM: "UBTC" at a $1,680,287,259,793 market cap — $1.68 TRILLION,
 *  about the whole of Bitcoin — on $7M of liquidity. No real asset is
 *  above this line, so a figure that crosses it is a data fault, not a
 *  discovery. Rejecting beats printing it. */
export const MAX_PLAUSIBLE_MCAP_USD = 1e12;
// Lowered from 3e12 (2026-11-17): a broken Raydium "PYTH" pair printed a
// $2,027,289,590,176 cap (price $257 on $189M of liquidity, 10,738× — under
// the ratio guard below) on the Trenches trending list. No asset traded on
// a DEX is anywhere near $1T (ETH, the largest, is well under half of it),
// so the bar still sits far above every real row.

/** ⚠️ THE GUARD THAT ACTUALLY CATCHES A BAD SUPPLY FIGURE.
 *
 *  An absolute ceiling is not enough: HyperEVM's "UBTC" reports
 *  $1,680,287,259,793 — enormous, but still UNDER a $3T bar, so it sailed
 *  through. What gives it away is the RATIO to its own market: a $1.68T
 *  cap sitting on $6.9M of liquidity is 241,082×.
 *
 *  Measured against real assets on this board:
 *      PEPE      55×
 *      LINK     831×
 *      BONK   1,805×
 *      UBTC 241,082×   ← the outlier
 *
 *  25,000× leaves an order of magnitude of headroom over the thinnest
 *  legitimate row observed while still rejecting a figure that is off by
 *  two orders. A token whose cap implies a market this far from its only
 *  pool is a supply bug, not a discovery. */
export const MAX_MCAP_TO_LIQUIDITY = 25_000;

/** A token nobody traded today is not a live market. Rows with no 24h
 *  flow are pools sitting dormant — observed live: a bridged "JUP" on
 *  Ethereum with $954M of liquidity and ZERO 24h volume. */
export const MIN_VOLUME_24H_USD = 1_000;

/** Stablecoins are not discovery. They dominate every ordering (USDC's
 *  GLOBAL market cap gets reported against a per-chain contract — $73B on
 *  HyperEVM), and this board is for memes and other tokens. Matched on
 *  symbol because that is what the vendor gives us consistently. */
const STABLE_SYMBOLS = new Set([
  "USDC", "USDT", "USDT0", "DAI", "FDUSD", "TUSD", "USDE", "SUSDE",
  "FEUSD", "USDB", "USDD", "PYUSD", "BUSD", "LUSD", "FRAX", "USDS",
]);

/** Vendor courtesy — the documented search limit is ~300 req/min.
 *
 *  This is the LAUNCH cadence, not a serialization. runFetchPlan reserves one
 *  launch instant every REQUEST_SPACING_MS across ALL in-flight workers, so
 *  the request RATE the vendor sees is exactly what the old strictly
 *  sequential loop produced. Concurrency below changes overlap, never rate. */
const REQUEST_SPACING_MS = 250;

/** How many upstream calls may be in flight at once.
 *
 *  The old loop paid every response's latency in series. getJson aborts at
 *  15s, so FOUR slow calls consumed the cron route's whole maxDuration = 60
 *  on their own and the invocation was killed BEFORE the first upsert — a run
 *  that had already fetched thirty good queries wrote nothing at all. */
const MAX_IN_FLIGHT = 4;

/** Wall-clock ceiling for the fetch phase.
 *
 *  /api/market-tokens/cron/sync declares maxDuration = 60 and the sweep still
 *  has ~100-200 upserts, one findMany and two deleteMany to run AFTER the
 *  fetch returns. So the fetch hands back whatever it has well before 60s:
 *  calls it never started are simply not in this batch, and the caller is
 *  told so (MarketFetch.budgetExhausted / .unstarted) instead of being killed
 *  mid-flight.
 *
 *  Failure direction, stated: a short budget costs COVERAGE — a smaller
 *  batch, rows left visibly stale via lastSyncedAt, and the prune withheld.
 *  It never costs rows: nothing is deleted on a truncated run. The sweep runs
 *  every 5 minutes (vercel.json), so the conservative side costs a wait. */
const FETCH_BUDGET_MS = 35_000;

/**
 * Seed queries per chain.
 *
 * DexScreener's free tier has no "top tokens by volume" endpoint, so
 * breadth comes from querying the assets that anchor each chain's deepest
 * pools and keeping whatever real tokens come back. This is deliberately
 * a fixed list rather than something clever: it is auditable, it cannot
 * drift, and a bad entry costs one wasted request rather than a wrong
 * board.
 */
const SEED_QUERIES: Record<Chain, string[]> = {
  solana: ["SOL/USDC", "BONK", "WIF", "JUP", "RAY", "PYTH", "POPCAT", "JTO"],
  base: ["WETH/USDC", "AERO", "BRETT", "DEGEN", "TOSHI", "cbBTC"],
  bsc: ["WBNB/USDT", "CAKE", "FLOKI", "TWT", "BNB/BUSD"],
  ethereum: ["WETH/USDC", "PEPE", "SHIB", "LINK", "UNI", "MOG"],
  // HyperEVM's venues are its own (prjx / hyperswap / kittenswap / ramses).
  // Seeded off HYPE rather than stablecoins — an earlier list of
  // USDC/USDT0/feUSD returned nothing but stables, which this board rejects.
  hyperevm: ["HYPE/USDC", "HYPE", "PURR", "hyperRAM", "xHYPE"],
  // Robinhood Chain is young and its pools are thin — measured live
  // 2026-08-28, its deepest PEPE pair holds $47K and DOGE $6.6K. That is
  // reported, not filtered: there is no liquidity floor (see the top of
  // this file), so thin pairs appear with their real numbers on the row.
  //
  // ⚠️ Thin chains ARE where the pollution lives, though — this same
  // search returned the ~10,000-character symbol MAX_SYMBOL_LENGTH exists
  // for. The guards that carry the weight here are that one and the
  // per-ticker dedupe, not a liquidity cutoff.
  robinhood: ["PEPE", "DOGE", "WETH/USDC", "SHIB"],
};

/* ── Vendor response shapes (only the fields we consume) ──────────── */

type DsToken = { address?: string; name?: string; symbol?: string };

export type DsPair = {
  chainId?: string;
  dexId?: string;
  url?: string;
  pairAddress?: string;
  baseToken?: DsToken;
  quoteToken?: DsToken;
  priceUsd?: string;
  marketCap?: number;
  fdv?: number;
  liquidity?: { usd?: number };
  volume?: { m5?: number; h1?: number; h6?: number; h24?: number };
  priceChange?: { m5?: number; h1?: number; h6?: number; h24?: number };
  txns?: {
    m5?: { buys?: number; sells?: number };
    h1?: { buys?: number; sells?: number };
    h6?: { buys?: number; sells?: number };
    h24?: { buys?: number; sells?: number };
  };
  /** Unix ms. Present on most pairs, absent on plenty of older ones. */
  pairCreatedAt?: number;
  info?: { imageUrl?: string };
};

/** One normalized token, ready to upsert. */
export type NormalizedToken = {
  chain: Chain;
  tokenAddress: string;
  symbol: string;
  name: string;
  imageUrl: string | null;
  pairAddress: string;
  dexId: string | null;
  dexUrl: string | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  volume24hUsd: number | null;
  liquidityUsd: number | null;
  change24hPct: number | null;
  // Shorter windows + tape. Every one nullable — the screener prints an em
  // dash for a window the vendor did not report, never a 0% that reads as
  // "flat" when the truth is "unknown".
  change5mPct: number | null;
  change1hPct: number | null;
  change6hPct: number | null;
  txns24h: number | null;
  // Per-window tape (beta item 16) — measured, nullable like the windows.
  volume5mUsd: number | null;
  volume1hUsd: number | null;
  volume6hUsd: number | null;
  txns5m: number | null;
  txns1h: number | null;
  txns6h: number | null;
  // The pool's paired asset (beta item 18). Null when the vendor omits it.
  quoteSymbol: string | null;
  quoteAddress: string | null;
  pairCreatedAt: Date | null;
};

/**
 * THE single definition of "does this row belong on the board".
 *
 * Exported so the sync sweep can re-apply it to ALREADY-STORED rows, not
 * just to incoming ones. That distinction is load-bearing: the first
 * version of these guards screened only new fetches, and every bad row a
 * previous run had written stayed on the board indefinitely, because its
 * ticker had no winner in later runs to displace it.
 *
 * Returns a reason string when the row must go, or null when it may stay.
 */
export function boardRuleViolation(row: {
  symbol: string;
  marketCapUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
}): string | null {
  const { symbol, marketCapUsd: mc, liquidityUsd: liq, volume24hUsd: vol } = row;
  if (symbol.length > MAX_SYMBOL_LENGTH) return "symbol-spam";
  if (STABLE_SYMBOLS.has(symbol.toUpperCase())) return "stablecoin";
  if (mc !== null && mc > MAX_PLAUSIBLE_MCAP_USD) return "implausible-mcap";
  if (mc !== null && mc > 0 && liq !== null && liq / mc > MAX_LIQUIDITY_TO_MCAP) {
    return "lp-token";
  }
  if (mc !== null && liq !== null && liq > 0 && mc / liq > MAX_MCAP_TO_LIQUIDITY) {
    return "implausible-mcap-vs-liquidity";
  }
  if (vol === null || vol < MIN_VOLUME_24H_USD) return "dormant";
  // No liquidity floor — see the note at the top of this file. A thin pool
  // is a fact about a token, not a reason to hide it.
  return null;
}

/* ── WHICH POOL A TOKEN'S PRICE IS TAKEN FROM ──
 * The deepest one, among those whose other side has a price of its own.
 *
 * DexScreener prices a pool, and values its liquidity, off whatever the QUOTE
 * token is said to be worth. Anyone can pair a real token with one of their
 * own making and have both figures read as they like: HYPE on Solana stood at
 * $659,429 a coin (2026-12-25), from a pool against a token called MM that
 * claimed $15.4M of liquidity, while its real pools said $70.
 *
 * A quote that is not listed here is not refused: a token that trades only
 * against such a quote keeps that pool. It gives way to a pool that is. */
const PRICED_QUOTES: Record<Chain, ReadonlySet<string>> = {
  solana: new Set([
    "So11111111111111111111111111111111111111112", // SOL
    "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
    "USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB", // USD1
    "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", // JitoSOL
    // What pump.fun lets a launch be paired with: USDC, ZEC, PUMP, the stocks.
    ...PUMP_PAIRS.flatMap((p) => p.address ?? []),
  ]),
  base: new Set([
    "0x0000000000000000000000000000000000000000", // ETH
    "0x4200000000000000000000000000000000000006", // WETH
    "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", // USDC
    "0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf", // cbBTC
  ]),
  bsc: new Set([
    "0x0000000000000000000000000000000000000000", // BNB
    "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c", // WBNB
    "0x55d398326f99059ff775485246999027b3197955", // USDT
    "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d", // USDC
    "0x8d0d000ee44948fc98c9b98a4fa4921476f08b0d", // USD1
  ]),
  ethereum: new Set([
    "0x0000000000000000000000000000000000000000", // ETH
    "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", // WETH
    "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", // USDC
    "0xdac17f958d2ee523a2206206994597c13d831ec7", // USDT
  ]),
  hyperevm: new Set([
    "0x0000000000000000000000000000000000000000", // HYPE
    "0x5555555555555555555555555555555555555555", // WHYPE
    "0xb88339cb7199b77e23db6e890353e22632ba630f", // USDC
  ]),
  robinhood: new Set([
    "0x0000000000000000000000000000000000000000", // ETH
    "0x0bd7d308f8e1639fab988df18a8011f41eacad73", // WETH
    "0x5fc5360d0400a0fd4f2af552add042d716f1d168", // USDG
  ]),
};

/** A pool holding less than this says little of a price: one trade moves it. */
const MIN_PRICING_LIQ_USD = 1_000;

/** Does this pool's other side have a price of its own? */
export function quoteHasPrice(chain: string, quote: string | null): boolean {
  if (!quote || !isChain(chain)) return false;
  return PRICED_QUOTES[chain].has(sameCase(chain, quote)) || stockTokenFor(chain, quote) !== null;
}

type PricedPool = Pick<NormalizedToken, "chain" | "quoteAddress" | "liquidityUsd">;

/** Does this pool's price say anything? One trade could move a shallower one,
 *  and one against a token nobody prices says what its maker likes. */
export const realPool = (p: PricedPool): boolean =>
  (p.liquidityUsd ?? 0) >= MIN_PRICING_LIQ_USD && quoteHasPrice(p.chain, p.quoteAddress);

/** Should a token's price come from `a` rather than from `b`? */
export function betterPool(a: PricedPool, b: PricedPool): boolean {
  return realPool(a) !== realPool(b) ? realPool(a) : (a.liquidityUsd ?? 0) > (b.liquidityUsd ?? 0);
}

/** A Solana address is case-sensitive, an EVM one is not. */
const sameCase = (chain: string, address: string) => (chain === "solana" ? address : address.toLowerCase());

/** One token, whatever case its address came in. */
export const tokenKey = (t: { chain: string; tokenAddress: string }) => `${t.chain}:${sameCase(t.chain, t.tokenAddress)}`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Finite positive numbers only. null is a REFUSAL, never a zero — a
 *  missing market cap must print "—", not "$0" (USD-first law). */
function num(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
}

/** Signed, so a -40% day survives; still refuses NaN. */
function signed(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
}

function isChain(v: unknown): v is Chain {
  return typeof v === "string" && (CHAINS as readonly string[]).includes(v);
}

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, {
      cache: "no-store",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      console.warn("[dexscreener] HTTP", res.status, url);
      return null;
    }
    return (await res.json()) as T;
  } catch (err) {
    console.warn("[dexscreener] request failed:", (err as Error).message);
    return null;
  }
}

/** A pair may join the board only if it is on a chain we serve, names a real
 *  base token, and clears every board rule: symbol length, the LP signature,
 *  supply plausibility, 24h flow, stablecoins.
 *
 *  There is NO liquidity floor. This docblock claimed one for a while,
 *  which is exactly the sentence that would talk the next reader into
 *  re-adding the floor the founder removed — read the note at the top of
 *  this file before touching that. */
function normalize(pair: DsPair): NormalizedToken | null {
  const t = readPair(pair);
  return t && boardRuleViolation(t) === null ? t : null;
}

/** What a pair says of its base token, or null when it names none we serve. */
function readPair(pair: DsPair): NormalizedToken | null {
  const chain = pair.chainId;
  if (!isChain(chain)) return null;

  const address = pair.baseToken?.address;
  const symbol = pair.baseToken?.symbol;
  const name = pair.baseToken?.name;
  if (!address || !symbol || !name || !pair.pairAddress) return null;
  // Reject BEFORE the slice below — truncating a 10,000-character symbol to
  // 32 would launder a search-pollution token into a plausible-looking row.
  if (symbol.length > MAX_SYMBOL_LENGTH) return null;

  // Null stays null so the row can print an em dash rather than a made-up $0.
  return {
    chain,
    tokenAddress: address,
    symbol: symbol.slice(0, 32),
    name: name.slice(0, 96),
    imageUrl: pair.info?.imageUrl ?? null,
    pairAddress: pair.pairAddress,
    dexId: pair.dexId ?? null,
    dexUrl: pair.url ?? null,
    priceUsd: num(pair.priceUsd),
    marketCapUsd: num(pair.marketCap),
    fdvUsd: num(pair.fdv),
    volume24hUsd: num(pair.volume?.h24),
    liquidityUsd: num(pair.liquidity?.usd),
    change24hPct: signed(pair.priceChange?.h24),
    change5mPct: signed(pair.priceChange?.m5),
    change1hPct: signed(pair.priceChange?.h1),
    change6hPct: signed(pair.priceChange?.h6),
    txns24h: txnCount(pair, "h24"),
    volume5mUsd: num(pair.volume?.m5),
    volume1hUsd: num(pair.volume?.h1),
    volume6hUsd: num(pair.volume?.h6),
    txns5m: txnCount(pair, "m5"),
    txns1h: txnCount(pair, "h1"),
    txns6h: txnCount(pair, "h6"),
    quoteSymbol: pair.quoteToken?.symbol ? pair.quoteToken.symbol.slice(0, 32) : null,
    quoteAddress: pair.quoteToken?.address ?? null,
    pairCreatedAt:
      typeof pair.pairCreatedAt === "number" && Number.isFinite(pair.pairCreatedAt)
        ? new Date(pair.pairCreatedAt)
        : null,
  };
}

/** buys + sells over 24h. Null when the vendor reports neither — a pair
 *  with an unknown tape must not read as a pair with zero trades. */
function txnCount(pair: DsPair, window: "m5" | "h1" | "h6" | "h24"): number | null {
  const b = pair.txns?.[window]?.buys;
  const s = pair.txns?.[window]?.sells;
  const buys = typeof b === "number" && Number.isFinite(b) ? b : null;
  const sells = typeof s === "number" && Number.isFinite(s) ? s : null;
  if (buys === null && sells === null) return null;
  return (buys ?? 0) + (sells ?? 0);
}

/** `null` means the CALL failed (HTTP error, 15s abort, unparseable body);
 *  `[]` means the call succeeded and the vendor genuinely had no pairs. The
 *  old signature collapsed both into `[]`, which is why a run could not tell
 *  a quiet market from a vendor outage — the distinction the sweep's whole
 *  contract rests on. */
async function search(query: string): Promise<DsPair[] | null> {
  const data = await getJson<{ pairs?: DsPair[] }>(
    `${API}/latest/dex/search?q=${encodeURIComponent(query)}`
  );
  if (data === null) return null;
  return Array.isArray(data.pairs) ? data.pairs : [];
}

/** ⚠️ THIS IS DEXSCREENER'S PAID PROMOTION BOARD, NOT A TRENDING BOARD.
 *
 *  `/token-boosts/top/v1` ranks by `totalAmount` — the number of Boosts
 *  someone PAID DexScreener for. Verified live 2026-08-29: 30 rows,
 *  totalAmount descending (500, 500, 500, 500, 500, 500, 300, 200, 130,
 *  100 …), and not one market figure anywhere in the payload (its keys are
 *  chainId, description, header, icon, links, openGraph, tokenAddress,
 *  totalAmount, url). A token is on this list because it was promoted, not
 *  because it moved.
 *
 *  It stays because it is the only source of NEW addresses between runs —
 *  SEED_QUERIES is a fixed list, so without it the sweep can only re-price
 *  the same tokens forever. It buys DISCOVERY, and that is all it buys:
 *
 *    • The boost RANK is discarded. The caller merges these addresses into
 *      the same pool as the seed results, and the board is ordered by
 *      volume / market cap / change (/api/market-tokens SORTS, and
 *      TokensPanel.view) — never by what anyone paid.
 *    • Every address still passes normalize() here and boardRuleViolation()
 *      in the sweep, so a paid token gets no exemption from the symbol, LP,
 *      supply-plausibility or dormancy rules.
 *
 *  ⚠️ Do not call these rows "trending" anywhere, and do not try to label
 *  them boosted at the read site either: MarketToken has no column to carry
 *  the flag, so provenance is gone the moment a row is upserted. Showing it
 *  honestly needs a schema field, not a guess from the figures. */
async function boostedAddresses(): Promise<Map<Chain, string[]> | null> {
  const data = await getJson<Array<{ chainId?: string; tokenAddress?: string }>>(
    `${API}/token-boosts/top/v1`
  );
  // null, not an empty map: "the boosts call failed" and "nobody is boosting"
  // are different facts and only one of them is degradation.
  if (!Array.isArray(data)) return null;
  const out = new Map<Chain, string[]>();
  for (const row of data) {
    if (!isChain(row.chainId) || !row.tokenAddress) continue;
    const list = out.get(row.chainId) ?? [];
    // The batch endpoint takes at most 30 addresses per call.
    if (list.length < 30) list.push(row.tokenAddress);
    out.set(row.chainId, list);
  }
  return out;
}

/** Same null-vs-empty convention as search(). */
async function pairsForTokens(addresses: string[]): Promise<DsPair[] | null> {
  if (addresses.length === 0) return [];
  const data = await getJson<{ pairs?: DsPair[] }>(
    `${API}/latest/dex/tokens/${addresses.slice(0, 30).join(",")}`
  );
  if (data === null) return null;
  return Array.isArray(data.pairs) ? data.pairs : [];
}

/* ── READING STORED TOKENS AGAIN ──
 * The sweep finds what its queries and today's boosts turn up: 92 of the
 * board's 330 tokens on 2026-12-25. The others kept the figures of the day
 * they were last found, for up to a week, under a board that said it was
 * fresh. These two reads ask for a token by name instead. */

/** The most tokens, or pairs, one call takes. */
const READ_BATCH = 30;

/** A token on the board: which one it is, and the pool its row names. */
export type StoredToken = { chain: string; tokenAddress: string; pairAddress: string };

/** The calls that read `rows`, each with the rows it is about. The order is
 *  the addresses' own, so the same board is asked for in the same calls. */
export function rereadPlan(rows: readonly StoredToken[]): { url: string; about: string[] }[] {
  const plan: { url: string; about: string[] }[] = [];
  for (const chain of CHAINS) {
    const mine = rows
      .filter((r) => r.chain === chain)
      .sort((a, b) => (a.tokenAddress < b.tokenAddress ? -1 : a.tokenAddress > b.tokenAddress ? 1 : 0));
    for (let i = 0; i < mine.length; i += READ_BATCH) {
      const batch = mine.slice(i, i + READ_BATCH);
      const about = batch.map(tokenKey);
      // BOTH, because each is wrong alone. By token, the vendor names one pool
      // of its own choosing, now and then a nearly empty one. By pool, a token
      // that has moved on from its bonding curve still reads the curve's last
      // price.
      plan.push({ url: `${API}/tokens/v1/${chain}/${batch.map((r) => r.tokenAddress).join(",")}`, about });
      plan.push({ url: `${API}/latest/dex/pairs/${chain}/${batch.map((r) => r.pairAddress).join(",")}`, about });
    }
  }
  return plan;
}

/** The pairs in an answer to one of them, or null when it is not an answer. */
export function pairsIn(answer: unknown): DsPair[] | null {
  if (Array.isArray(answer)) return answer as DsPair[];
  if (answer === null || typeof answer !== "object" || !("pairs" in answer)) return null;
  return Array.isArray(answer.pairs) ? (answer.pairs as DsPair[]) : [];
}

/**
 * What the answers to a reread plan say of each token, from its better pool.
 * NULL is an answer: both calls came back and neither knows a pool, so the
 * token trades nowhere now. A token that is ABSENT was not answered for, and
 * its row stands as it is. No board rule applies here: a token that has gone
 * quiet has a price all the same.
 */
export function readAgain(
  plan: readonly { about: string[] }[],
  pages: readonly (DsPair[] | null | undefined)[]
): Map<string, NormalizedToken | null> {
  const out = new Map<string, NormalizedToken | null>();
  const unanswered = new Set(plan.flatMap((p, i) => (pages[i] ? [] : p.about)));
  for (const p of plan) for (const key of p.about) if (!unanswered.has(key)) out.set(key, null);
  plan.forEach((p, i) => {
    const asked = new Set(p.about);
    for (const pair of pages[i] ?? []) {
      const t = readPair(pair);
      // Only where it is the BASE token: a pool quoted in it prices another.
      if (!t || !asked.has(tokenKey(t))) continue;
      const prev = out.get(tokenKey(t));
      if (!prev || betterPool(t, prev)) out.set(tokenKey(t), t);
    }
  });
  return out;
}

/** The same, asked now and at the sweep's own pace (see runFetchPlan). */
export async function rereadTokens(
  rows: readonly StoredToken[],
  budgetMs: number
): Promise<Map<string, NormalizedToken | null>> {
  const plan = rereadPlan(rows);
  const { pages } = await runFetchPlan(
    plan.map((p) => async () => pairsIn(await getJson<unknown>(p.url))),
    budgetMs,
    MAX_IN_FLIGHT
  );
  return readAgain(plan, pages);
}

/**
 * Collect every usable token across all six chains in CHAINS.
 *
 * TWO levels of collapsing, and they answer different problems:
 *
 * 1. SAME TOKEN, MANY POOLS → keep the pool with the DEEPEST liquidity,
 *    among those whose other side has a price of its own (betterPool).
 *    That is the pool whose price is hardest to push around, so it is the
 *    honest one to quote, and it makes the result deterministic when a
 *    token turns up in several queries.
 *
 * 2. SAME TICKER, DIFFERENT CONTRACTS → keep the one with the LARGEST
 *    MARKET CAP. DexScreener matches on symbol and every popular ticker
 *    has impostors: a "TWT" worth $1.59M beside the real Trust Wallet at
 *    $191M, a "DEGEN" at $499K beside the real one at $37.5M, a
 *    "Sol换Bonk" beside BONK. On a top-tokens board the user means the
 *    famous one, every time.
 *
 *    TRADEOFF, stated plainly: this can drop a genuinely different token
 *    that happens to share a ticker with a bigger one. That is the right
 *    call for a discovery board — three rows all called BONK is strictly
 *    worse than one — but it is a real loss, not a free win. Identity in
 *    the DB stays (chain, tokenAddress); only the board is collapsed.
 */
/* ── WHICH CONTRACT OWNS A TICKER ─────────────────────────────────
 * Both dedup passes — this file's ingest batch, and sync.ts's sweep over
 * stored rows, which DELETES the loser — used `marketCapUsd ?? -1`.
 *
 * That is not a missing value, it is a WRONG one: -1 sorts below a real
 * market cap of zero, so an unpriced token lost its ticker to ANY priced
 * contract, including a $50 impostor sharing the symbol of a token
 * DexScreener simply had no cap for at that moment. "Unknown" was being
 * scored as "smaller than nothing".
 *
 * Two rules, kept here so the two call sites cannot drift apart:
 *   1. Fall back before giving up — marketCapUsd, then fdvUsd, then
 *      volume24hUsd. All three exist on both NormalizedToken and the
 *      MarketToken model. A token with volume is demonstrably real even
 *      when it is uncapped.
 *   2. When size is genuinely unknown on BOTH sides they TIE, and
 *      liquidity breaks it. Unknown never loses to a number on its own.
 *
 * Deliberately NOT a filter and NOT a threshold: nothing is dropped for
 * being small and no floor is invented here. This only decides which of
 * two contracts claiming the same ticker survives.
 */
export function tickerSizeUsd(t: {
  marketCapUsd: number | null;
  fdvUsd: number | null;
  volume24hUsd: number | null;
}): number | null {
  return t.marketCapUsd ?? t.fdvUsd ?? t.volume24hUsd ?? null;
}

/** True when `cand` should displace `held` as the owner of a ticker. */
export function outranksForTicker(
  cand: { sizeUsd: number | null; liquidityUsd: number | null },
  held: { sizeUsd: number | null; liquidityUsd: number | null }
): boolean {
  const a = cand.sizeUsd;
  const b = held.sizeUsd;
  if (a !== null && b === null) return true;
  if (a === null && b !== null) return false;
  if (a !== null && b !== null && a !== b) return a > b;
  return (cand.liquidityUsd ?? 0) > (held.liquidityUsd ?? 0);
}

/** What one sweep of the vendor actually managed.
 *
 *  `tokens` is the same fully-deduped list the old array-returning signature
 *  handed back. The rest is COVERAGE, and it exists because the two facts the
 *  sweep must never confuse are "the market is quiet" and "we only got a
 *  third of the way through the plan". */
export type MarketFetch = {
  tokens: NormalizedToken[];
  /** Upstream calls this sweep intended to make: the boosts call, one batch
   *  per chain present in it, and every seed query. */
  planned: number;
  /** Calls that returned a usable payload. An empty payload counts as ok. */
  ok: number;
  /** Calls that ran and returned nothing usable — HTTP error, 15s abort,
   *  unparseable body. */
  failed: number;
  /** Calls the wall-clock budget never let start. */
  unstarted: number;
  /** True when the budget ran out with calls still unstarted. The caller MUST
   *  NOT prune on such a run: coverage is incomplete by construction, so a
   *  row missing from this batch is not evidence the vendor dropped it. */
  budgetExhausted: boolean;
};

/**
 * Run a plan of upstream calls under a launch cadence, a concurrency cap and
 * a hard wall-clock budget.
 *
 * Results are collected BY PLAN INDEX and merged by the caller in plan order,
 * so which response happens to land first cannot decide a liquidity or ticker
 * tie. (Both dedup comparisons use a strict `>`, so order changes only which
 * of two EQUAL rows survives — same count either way.)
 *
 * The returned array distinguishes three states, and the difference is what
 * the prune gate reads:
 *   undefined — never started; the budget ran out first
 *   null      — started and failed
 *   DsPair[]  — started and returned (possibly empty)
 */
async function runFetchPlan(
  plan: Array<() => Promise<DsPair[] | null>>,
  budgetMs: number,
  concurrency: number
): Promise<{
  pages: Array<DsPair[] | null | undefined>;
  budgetExhausted: boolean;
}> {
  const pages: Array<DsPair[] | null | undefined> = new Array(
    plan.length
  ).fill(undefined);
  const deadline = Date.now() + budgetMs;
  let cursor = 0;
  let budgetExhausted = false;
  let nextLaunchAt = Date.now();

  const worker = async (): Promise<void> => {
    for (;;) {
      const i = cursor++;
      if (i >= plan.length) return;
      // Reserve this call's launch instant SYNCHRONOUSLY, before any await,
      // so N workers can never wake together and burst N requests at a free
      // API. The cadence stays global and exact: one launch per spacing,
      // which is the same rate the old sequential loop produced.
      const launchAt = Math.max(Date.now(), nextLaunchAt);
      nextLaunchAt = launchAt + REQUEST_SPACING_MS;
      if (launchAt >= deadline) {
        // Do not start what the budget cannot pay for. Leaving pages[i]
        // undefined is the honest record: this call never ran.
        budgetExhausted = true;
        return;
      }
      const wait = launchAt - Date.now();
      if (wait > 0) await sleep(wait);
      try {
        pages[i] = await plan[i]();
      } catch (err) {
        // getJson already swallows network faults; this is belt and braces so
        // one unexpected throw cannot discard the pages that DID land.
        console.warn("[dexscreener] plan call threw:", (err as Error).message);
        pages[i] = null;
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(concurrency, plan.length)) }, () =>
      worker()
    )
  );
  return { pages, budgetExhausted };
}

export async function fetchMarketTokens(
  opts: { budgetMs?: number; concurrency?: number } = {}
): Promise<MarketFetch> {
  const startedAt = Date.now();
  const budgetMs = opts.budgetMs ?? FETCH_BUDGET_MS;
  const concurrency = opts.concurrency ?? MAX_IN_FLIGHT;

  let planned = 1; // the boosts call, below
  let ok = 0;
  let failed = 0;

  const best = new Map<string, NormalizedToken>();

  const consider = (pairs: DsPair[]) => {
    for (const pair of pairs) {
      const t = normalize(pair);
      if (!t) continue;
      const key = `${t.chain}:${t.tokenAddress}`;
      const prev = best.get(key);
      if (!prev || betterPool(t, prev)) best.set(key, t);
    }
  };

  // 1. PAID BOOSTS — discovery only, never a ranking. These addresses were
  //    promoted on DexScreener (see boostedAddresses): they enter the same
  //    pool as the seed results, clear the same guards, and the board sorts
  //    by volume/cap/change — so a boost buys a look, not a position.
  //
  //    This one call stays sequential because the plan below depends on its
  //    answer. Everything after it goes through runFetchPlan.
  const boosted = await boostedAddresses();
  if (boosted === null) failed++;
  else ok++;

  // 2. Build the plan. Seed queries are ROUND-ROBINED ACROSS CHAINS rather
  //    than run chain-at-a-time. Order is irrelevant when the whole plan runs
  //    — and decisive when the budget truncates it. The old order
  //    (`for chain of CHAINS { for query of SEED_QUERIES[chain] }`) always
  //    dropped the SAME tail, robinhood then hyperevm, so a persistently slow
  //    vendor would leave those two chains unrefreshed run after run while
  //    solana got every query it asked for. Interleaved, a truncation costs
  //    every chain a few queries instead of costing two chains all of theirs.
  //
  //    Seeds still give depth and guaranteed per-chain coverage, so a quiet
  //    boosts board never leaves Base or BNB empty. One live sample
  //    2026-08-29: the boosts list carried solana(24), robinhood(4), bsc(2)
  //    and nothing else — Base, Ethereum and HyperEVM came entirely from the
  //    seeds.
  const plan: Array<() => Promise<DsPair[] | null>> = [];
  if (boosted) {
    for (const addresses of boosted.values()) {
      plan.push(() => pairsForTokens(addresses));
    }
  }
  const deepest = Math.max(...CHAINS.map((c) => SEED_QUERIES[c].length));
  for (let round = 0; round < deepest; round++) {
    for (const chain of CHAINS) {
      const queries = SEED_QUERIES[chain];
      if (round >= queries.length) continue;
      const q = queries[round];
      plan.push(() => search(q));
    }
  }
  planned += plan.length;

  const { pages, budgetExhausted } = await runFetchPlan(
    plan,
    budgetMs - (Date.now() - startedAt),
    concurrency
  );

  // Merge in PLAN order, not completion order — see runFetchPlan.
  let unstarted = 0;
  for (const page of pages) {
    if (page === undefined) {
      unstarted++;
      continue;
    }
    if (page === null) {
      failed++;
      continue;
    }
    ok++;
    consider(page);
  }

  // Level 2 — collapse by ticker, largest market cap wins. Symbols are
  // compared case-insensitively ("Bonk" and "BONK" were separate rows).
  const byTicker = new Map<string, NormalizedToken>();
  for (const t of best.values()) {
    const key = `${t.chain}:${t.symbol.toUpperCase()}`;
    const prev = byTicker.get(key);
    if (!prev) {
      byTicker.set(key, t);
      continue;
    }
    // Size decides, with a fallback chain; liquidity breaks a genuine tie.
    // See outranksForTicker — "unknown" must not rank below zero.
    if (
      outranksForTicker(
        { sizeUsd: tickerSizeUsd(t), liquidityUsd: t.liquidityUsd },
        { sizeUsd: tickerSizeUsd(prev), liquidityUsd: prev.liquidityUsd }
      )
    ) {
      byTicker.set(key, t);
    }
  }

  return {
    tokens: [...byTicker.values()],
    planned,
    ok,
    failed,
    unstarted,
    budgetExhausted,
  };
}
