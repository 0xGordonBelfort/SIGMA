// dexscreener — the ONLY outbound client for external market data.
//
// Founder 2026-08-27: real multi-chain token data on beta, sourced from
// DexScreener's public API (free, no key, covers all three chains we
// already watch in ChainCursor).
//
// Everything here is READ-ONLY and best-effort. A failed request returns
// an empty list rather than throwing, because the sweep's contract is
// "refresh what you can" — a dead vendor must never take the board down,
// and it must never blank rows that were valid a minute ago.

/** DexScreener's own chain slugs. Stored verbatim on MarketToken.chain so
 *  adding a chain is a config change, not a migration. */
// ⚠️ THESE ARE DEXSCREENER'S SLUGS, NOT OUR SigmaChain KEYS. Hyperliquid's
// EVM is "hyperevm" here (verified against the live API — "hyperliquid"
// returns nothing), while our wallet registry calls the chain
// "hyperliquid". Never assume the two vocabularies agree; map explicitly.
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
export const MAX_PLAUSIBLE_MCAP_USD = 3e12;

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

/** Vendor courtesy — the documented search limit is ~300 req/min. */
const REQUEST_SPACING_MS = 250;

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
  volume?: { h24?: number };
  priceChange?: { m5?: number; h1?: number; h6?: number; h24?: number };
  txns?: {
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

/** A pair is usable only if it is on a chain we serve, names a real base
 *  token, and clears the board rules below: symbol length, the LP
 *  signature, supply plausibility, 24h flow, stablecoins.
 *
 *  There is NO liquidity floor. This docblock claimed one for a while,
 *  which is exactly the sentence that would talk the next reader into
 *  re-adding the floor the founder removed — read the note at the top of
 *  this file before touching that. */
function normalize(pair: DsPair): NormalizedToken | null {
  const chain = pair.chainId;
  if (!isChain(chain)) return null;

  const address = pair.baseToken?.address;
  const symbol = pair.baseToken?.symbol;
  const name = pair.baseToken?.name;
  if (!address || !symbol || !name || !pair.pairAddress) return null;
  // Reject BEFORE the slice below — truncating a 10,000-character symbol to
  // 32 would launder a search-pollution token into a plausible-looking row.
  if (symbol.length > MAX_SYMBOL_LENGTH) return null;

  // No floor — a $12K bond is exactly what this board is for. Null stays
  // null so the row can print an em dash rather than a fabricated $0.
  const liquidityUsd = num(pair.liquidity?.usd);

  // LP/pool tokens: market cap and liquidity move together because they
  // are the same money. Reject them — see MAX_LIQUIDITY_TO_MCAP.
  const marketCap = num(pair.marketCap);
  if (
    marketCap !== null &&
    marketCap > 0 &&
    liquidityUsd !== null &&
    liquidityUsd / marketCap > MAX_LIQUIDITY_TO_MCAP
  ) {
    return null;
  }
  // Vendor supply errors — see MAX_PLAUSIBLE_MCAP_USD / MAX_MCAP_TO_LIQUIDITY.
  if (marketCap !== null && marketCap > MAX_PLAUSIBLE_MCAP_USD) return null;
  if (
    marketCap !== null &&
    liquidityUsd !== null &&
    liquidityUsd > 0 &&
    marketCap / liquidityUsd > MAX_MCAP_TO_LIQUIDITY
  ) {
    return null;
  }

  // Dormant pools — see MIN_VOLUME_24H_USD.
  const volume24hUsd = num(pair.volume?.h24);
  if (volume24hUsd === null || volume24hUsd < MIN_VOLUME_24H_USD) return null;

  if (STABLE_SYMBOLS.has(symbol.toUpperCase())) return null;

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
    marketCapUsd: marketCap,
    fdvUsd: num(pair.fdv),
    volume24hUsd,
    liquidityUsd,
    change24hPct: signed(pair.priceChange?.h24),
    change5mPct: signed(pair.priceChange?.m5),
    change1hPct: signed(pair.priceChange?.h1),
    change6hPct: signed(pair.priceChange?.h6),
    txns24h: txnCount(pair),
    pairCreatedAt:
      typeof pair.pairCreatedAt === "number" && Number.isFinite(pair.pairCreatedAt)
        ? new Date(pair.pairCreatedAt)
        : null,
  };
}

/** buys + sells over 24h. Null when the vendor reports neither — a pair
 *  with an unknown tape must not read as a pair with zero trades. */
function txnCount(pair: DsPair): number | null {
  const b = pair.txns?.h24?.buys;
  const s = pair.txns?.h24?.sells;
  const buys = typeof b === "number" && Number.isFinite(b) ? b : null;
  const sells = typeof s === "number" && Number.isFinite(s) ? s : null;
  if (buys === null && sells === null) return null;
  return (buys ?? 0) + (sells ?? 0);
}

async function search(query: string): Promise<DsPair[]> {
  const data = await getJson<{ pairs?: DsPair[] }>(
    `${API}/latest/dex/search?q=${encodeURIComponent(query)}`
  );
  return Array.isArray(data?.pairs) ? data.pairs : [];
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
async function boostedAddresses(): Promise<Map<Chain, string[]>> {
  const out = new Map<Chain, string[]>();
  const data = await getJson<Array<{ chainId?: string; tokenAddress?: string }>>(
    `${API}/token-boosts/top/v1`
  );
  if (!Array.isArray(data)) return out;
  for (const row of data) {
    if (!isChain(row.chainId) || !row.tokenAddress) continue;
    const list = out.get(row.chainId) ?? [];
    // The batch endpoint takes at most 30 addresses per call.
    if (list.length < 30) list.push(row.tokenAddress);
    out.set(row.chainId, list);
  }
  return out;
}

async function pairsForTokens(addresses: string[]): Promise<DsPair[]> {
  if (addresses.length === 0) return [];
  const data = await getJson<{ pairs?: DsPair[] }>(
    `${API}/latest/dex/tokens/${addresses.slice(0, 30).join(",")}`
  );
  return Array.isArray(data?.pairs) ? data.pairs : [];
}

/**
 * Collect every usable token across the three chains.
 *
 * TWO levels of collapsing, and they answer different problems:
 *
 * 1. SAME TOKEN, MANY POOLS → keep the pool with the DEEPEST liquidity.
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

export async function fetchMarketTokens(): Promise<NormalizedToken[]> {
  const best = new Map<string, NormalizedToken>();

  const consider = (pairs: DsPair[]) => {
    for (const pair of pairs) {
      const t = normalize(pair);
      if (!t) continue;
      const key = `${t.chain}:${t.tokenAddress}`;
      const prev = best.get(key);
      if (!prev || (t.liquidityUsd ?? 0) > (prev.liquidityUsd ?? 0)) {
        best.set(key, t);
      }
    }
  };

  // 1. PAID BOOSTS — discovery only, never a ranking. These addresses were
  //    promoted on DexScreener (see boostedAddresses): they enter the same
  //    pool as the seed results, clear the same guards, and the board sorts
  //    by volume/cap/change — so a boost buys a look, not a position.
  const boosted = await boostedAddresses();
  for (const [, addresses] of boosted) {
    consider(await pairsForTokens(addresses));
    await sleep(REQUEST_SPACING_MS);
  }

  // 2. Seed queries — depth and guaranteed per-chain coverage, so a quiet
  //    boosts board never leaves Base or BNB empty. One live sample
  //    2026-08-29: the boosts list carried solana(24), robinhood(4),
  //    bsc(2) and nothing else — Base, Ethereum and HyperEVM came entirely
  //    from the seeds below.
  for (const chain of CHAINS) {
    for (const query of SEED_QUERIES[chain]) {
      consider(await search(query));
      await sleep(REQUEST_SPACING_MS);
    }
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

  return [...byTicker.values()];
}
