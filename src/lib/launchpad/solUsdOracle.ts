// NATIVE-COIN/USD oracle. SOL/USD and ETH/USD, one implementation.
//
// ── WHY THIS MODULE COVERS TWO ASSETS AND NOT ONE ──
// It was SOL-only, and the second chain arrived without one. Every Robinhood
// USD figure therefore had two possible fates and both were wrong: withheld
// forever ("—" on a market that is trading fine), or — worse, and what actually
// shipped — computed by multiplying a WEI amount by the SOL price, because the
// only rate hook in the app was the SOL one. A 4.2 ETH raise rendered as
// "$840,000,000,000 in bonding curve". A fabricated number presented as fact is
// worse than no number.
//
// The band, the backoff, the in-flight dedup and the envelope handling below
// are load-bearing and were tuned once. Copying them into an `ethUsdOracle.ts`
// would have created a second set that drifts from this one — so the asset is a
// PARAMETER and there is exactly one of each mechanism. `fetchSolUsd()` keeps
// its name and behaviour for the ~20 Solana-only callers.
//
// Six things this module owns:
//
//   1. Cache the last fetched price for 60 seconds, PER ASSET. Prices move
//      slowly enough relative to the indexer's 5-minute sweep that a 60s cache
//      is more than fine, and it keeps the public CoinGecko endpoint from
//      rate-limiting us into 429s.
//   2. Surface a deterministic error path. If the oracle is unreachable, every
//      aggregate write defaults to null rather than persisting stale or bogus
//      numbers — the UI gracefully degrades to "—" for missing values.
//   3. Configurable endpoint via `SOL_USD_ORACLE_URL` / `ETH_USD_ORACLE_URL` so
//      deployments can point at Pyth, Helius's price feed, or a private quote
//      server without code changes.
//   4. Bound the wait. This is no longer sweep-only — /api/terminal/board,
//      /api/terminal/quote and the trade routes await it before their own
//      queries, so a hung upstream would stall the hot path for the whole
//      platform socket timeout. Every fetch runs under an AbortController
//      deadline.
//   5. Back off on failure. Only successes populate the 60s cache, so without a
//      negative cache a dead endpoint gets re-hit by every request past the TTL
//      — the exact 429 spiral (1) exists to prevent. Failures are remembered
//      briefly and re-thrown, and concurrent misses share one in-flight
//      request. All of this is PER ASSET: a dead ETH feed must not put SOL into
//      backoff, or one chain's outage takes the other chain's prices down.
//   6. Refuse an implausible number. This price sizes real trades in BOTH
//      directions — /api/intents/quote MULTIPLIES a SOL amount by it, and every
//      USD-entry surface DIVIDES by it — so one corrupt reading is a money bug,
//      not a display bug. See the plausibility band below.
//
// Default endpoint is the public CoinGecko `simple/price` route — no auth,
// generous free-tier rate limits. The exact response shape is
// `{ "<coingecko-id>": { "usd": <number> } }`; a custom endpoint using a
// different envelope still works, but "defensively" now has limits: a
// recognisable CoinGecko body is never mined for a fallback number
// (extractPrice), and whatever envelope matched, the result must clear the
// plausibility band (fetchFromOracle).
//
// STILL SINGLE-SOURCE AND UNAUTHENTICATED, for both assets. The band bounds how
// wrong one compromised or malfunctioning source can make us; it does not
// remove the dependency, and nothing here should be read as closing that gap. A
// second independent feed means a new provider, a key, and a disagreement
// policy — an ops change, deliberately not half-built here.

import type { FeeChain } from "@/lib/launchpad/fees";

const CACHE_TTL_MS = 60_000;

// Deadline for one upstream round trip, body read included. Short
// enough that a wedged oracle costs a trading request a beat rather
// than the platform socket timeout; long enough that CoinGecko's
// free tier on a slow day still answers.
const FETCH_TIMEOUT_MS = 4_000;

// How long a failure suppresses further upstream calls. Much shorter
// than CACHE_TTL_MS so a recovered oracle comes back quickly, but long
// enough that an outage costs us one request per window, not per call.
const FAILURE_BACKOFF_MS = 15_000;

// ── A SANITY BAND, NOT A MARKET VIEW ──
// This number sizes real money in BOTH directions, so a corrupt value is
// dangerous either way:
//   too HIGH — /api/intents/quote multiplies `amountSol` by it, so a "0.05
//              SOL" tap becomes an order many times the size the user was
//              shown. Bounded by their whole ledger balance, and no lower.
//   too LOW  — every USD-entry surface DIVIDES by it (ModalRightColumn,
//              TradeViewV2, DexPageRightRail, LaunchActionPanel,
//              DockSemiExpanded, NewLiveRoomPreview), so "$50" spends 50 SOL
//              of the user's own wallet. This is the larger of the two:
//              nothing caps it at all.
//
// Each band is deliberately absurd rather than tight. SOL's all-time range is
// roughly $0.50–$295 and ETH's roughly $0.43–$4,900, so neither band can fire
// on real market movement in this code's lifetime — while both do catch the
// shapes that actually occur: a raw integer price feed (18934000000), a
// cents-for-dollars unit slip (18934), a feed pointed at the wrong symbol
// (0.9998), a placeholder.
//
// ⚠️ THE BANDS ARE PER ASSET AND MUST STAY THAT WAY. A shared band wide enough
// for both is a band that no longer separates them, and "ETH quoted at the SOL
// price" is precisely the confusion this module exists to make impossible.
//
// FAILURE DIRECTION, chosen deliberately: firing wrongly costs a WAIT. Every
// USD figure degrades to "—" (every caller but the two portfolio routes
// null-checks already) and the SOL-denominated quote path 503s; an operator
// widens the band with an env var and nothing was mis-sized. Failing to fire
// costs nothing new — a corrupt price INSIDE the band behaves exactly as it
// does today. So this is a backstop against gross corruption, not a
// substitute for a second source.
//
// NOT a max-move / circuit-breaker guard, on purpose: the reference price
// only updates when a price is ACCEPTED, so a genuine 25% move would reject
// the new price, keep the stale reference, and then reject every price after
// it — permanently, until the process restarts.
function envBound(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw == null || raw === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** One native coin this module can quote. */
interface AssetSpec {
  /** Ticker, for error messages. */
  symbol: string;
  /** CoinGecko id — also the key of the CoinGecko envelope's inner object. */
  coingeckoId: string;
  url: string;
  minUsd: number;
  maxUsd: number;
}

function defineAsset(
  symbol: string,
  coingeckoId: string,
  envPrefix: string,
  defaultMin: number,
  defaultMax: number
): AssetSpec {
  const min = envBound(`${envPrefix}_MIN_USD`, defaultMin);
  const max = envBound(`${envPrefix}_MAX_USD`, defaultMax);
  // An inverted or equal band would reject EVERY price and take this asset's
  // entire USD layer offline. One typo in one env var must not be able to do
  // that, so an unusable pair falls back to BOTH defaults — falling back to
  // only the offending one can still leave the pair inverted.
  const usable = max > min;
  return {
    symbol,
    coingeckoId,
    url:
      process.env[`${envPrefix}_ORACLE_URL`] ??
      `https://api.coingecko.com/api/v3/simple/price?ids=${coingeckoId}&vs_currencies=usd`,
    minUsd: usable ? min : defaultMin,
    maxUsd: usable ? max : defaultMax,
  };
}

/** Keyed by the chain whose NATIVE coin this is — so a caller that already has
 *  a FeeChain in hand cannot pick the wrong rate by picking the wrong name. */
const ASSETS: Record<FeeChain, AssetSpec> = {
  solana: defineAsset("SOL", "solana", "SOL_USD", 1, 10_000),
  robinhood: defineAsset("ETH", "ethereum", "ETH_USD", 1, 100_000),
};

interface Cache {
  price: number;
  fetchedAt: number;
}

/** Per-asset state. One asset's outage must not affect the other's. */
interface AssetState {
  cache: Cache | null;
  lastFailure: { error: SolOracleError; at: number } | null;
  // The in-flight promise, so concurrent cache misses share one upstream
  // request instead of stampeding it. Cleared once it settles.
  inFlight: Promise<number> | null;
}

const STATE: Record<FeeChain, AssetState> = {
  solana: { cache: null, lastFailure: null, inFlight: null },
  robinhood: { cache: null, lastFailure: null, inFlight: null },
};

/** Fetch a chain's NATIVE coin price in USD — SOL for Solana, ETH for
 *  Robinhood. Returns the cached value when fresh; otherwise re-fetches and
 *  updates that asset's cache. Throws `SolOracleError` on every error path
 *  (network, timeout, malformed JSON, no recognizable number) — callers should
 *  catch + degrade. Inside the failure-backoff window the most recent error is
 *  re-thrown without touching the network. */
export async function fetchNativeUsd(chain: FeeChain): Promise<number> {
  const state = STATE[chain];
  const asset = ASSETS[chain];
  if (state.cache && Date.now() - state.cache.fetchedAt < CACHE_TTL_MS) {
    return state.cache.price;
  }
  if (state.lastFailure && Date.now() - state.lastFailure.at < FAILURE_BACKOFF_MS) {
    throw state.lastFailure.error;
  }
  if (state.inFlight) return state.inFlight;
  state.inFlight = loadNativeUsd(state, asset).finally(() => {
    state.inFlight = null;
  });
  return state.inFlight;
}

/** Fetch the current SOL price in USD. The Solana-only callers' entry point;
 *  identical behaviour to before this module learned about a second asset. */
export async function fetchSolUsd(): Promise<number> {
  return fetchNativeUsd("solana");
}

/** Fetch the current ETH price in USD — the quote asset on Robinhood Chain. */
export async function fetchEthUsd(): Promise<number> {
  return fetchNativeUsd("robinhood");
}

/** Reset the caches. Useful in tests + when an operator wants to
 *  force a fresh fetch from a new oracle URL. Also clears the
 *  failure backoff, so a manual reset retries immediately. */
export function clearSolUsdCache(): void {
  for (const state of Object.values(STATE)) {
    state.cache = null;
    state.lastFailure = null;
  }
}

/** Fetch + record. Success refreshes that asset's price cache and clears its
 *  backoff; failure arms it. */
async function loadNativeUsd(state: AssetState, asset: AssetSpec): Promise<number> {
  try {
    const price = await fetchFromOracle(asset);
    state.cache = { price, fetchedAt: Date.now() };
    state.lastFailure = null;
    return price;
  } catch (e) {
    const error =
      e instanceof SolOracleError
        ? e
        : new SolOracleError(
            `Unexpected oracle failure: ${(e as Error).message}`,
            "UNKNOWN"
          );
    state.lastFailure = { error, at: Date.now() };
    throw error;
  }
}

async function fetchFromOracle(asset: AssetSpec): Promise<number> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    let res: Response;
    try {
      res = await fetch(asset.url, {
        headers: { accept: "application/json" },
        signal: controller.signal,
        // Indexer is server-side; no CORS concerns.
      });
    } catch (e) {
      throw controller.signal.aborted
        ? timeoutError()
        : new SolOracleError(
            `Network error fetching ${asset.symbol}/USD: ${(e as Error).message}`,
            "NETWORK"
          );
    }
    if (!res.ok) {
      throw new SolOracleError(
        `Oracle returned ${res.status} ${res.statusText}`,
        "HTTP"
      );
    }
    let body: unknown;
    try {
      body = await res.json();
    } catch (e) {
      throw controller.signal.aborted
        ? timeoutError()
        : new SolOracleError(
            `Oracle returned non-JSON: ${(e as Error).message}`,
            "BAD_JSON"
          );
    }
    const price = extractPrice(body, asset.coingeckoId);
    if (price === null) {
      throw new SolOracleError(
        `Oracle response didn't contain a recognizable ${asset.symbol}/USD value (got ${JSON.stringify(
          body
        ).slice(0, 200)})`,
        "NO_PRICE"
      );
    }
    // ONE gate, and it lives HERE rather than inside extractPrice so a sixth
    // envelope branch added to that function later cannot route around it.
    // Every path that produces a price passes through this line.
    if (price < asset.minUsd || price > asset.maxUsd) {
      throw new SolOracleError(
        `Oracle returned an implausible ${asset.symbol}/USD value (${price}); the ` +
          `accepted band is $${asset.minUsd}–$${asset.maxUsd}. Refusing rather ` +
          `than sizing trades from it. If the market really moved this far, ` +
          `widen it with the *_MIN_USD / *_MAX_USD env vars.`,
        "IMPLAUSIBLE"
      );
    }
    return price;
  } finally {
    clearTimeout(timer);
  }
}

function timeoutError(): SolOracleError {
  return new SolOracleError(
    `Oracle timed out after ${FETCH_TIMEOUT_MS}ms`,
    "TIMEOUT"
  );
}

export class SolOracleError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.name = "SolOracleError";
    this.code = code;
  }
}

/** Try a few common JSON envelopes to find the price. Order:
 *    1. CoinGecko: { <coingeckoId>: { usd: 189.34 } }
 *    2. Pyth-style: { price: 189.34 }  OR  { result: { price: ... } }
 *    3. Top-level number (some private endpoints just emit it raw)
 *    4. { sol: 189.34 } / { usd: 189.34 } — shorthand
 *  Returns null if nothing matches.
 *
 *  ⚠️ THE COINGECKO BRANCH IS KEYED BY THE ASSET WE ASKED FOR. A body carrying
 *  `{ solana: {...} }` cannot answer an ETH request: the branch misses, and the
 *  generic branches below are then the only ones left — which is why a
 *  CoinGecko-shaped body for the WRONG asset must not fall through to them
 *  either. So the miss is checked explicitly rather than by absence.
 *
 *  A body that IS a CoinGecko envelope for our asset never falls through to
 *  2-4: a broken CoinGecko reply is not an invitation to mine some other
 *  integer out of it.
 *  The plausibility band is NOT applied here — fetchFromOracle gates every
 *  envelope in one place, so do not duplicate it into these branches. */
function extractPrice(body: unknown, coingeckoId: string): number | null {
  if (typeof body === "number" && Number.isFinite(body) && body > 0) {
    return body;
  }
  if (!body || typeof body !== "object") return null;
  const obj = body as Record<string, unknown>;
  // CoinGecko. If the body has our asset's id as an object it IS a CoinGecko
  // envelope, so a missing or malformed `.usd` means a broken or partial
  // CoinGecko reply — stop here rather than falling through to the generic
  // branches and picking some unrelated positive number out of an error body.
  const cgInner = obj[coingeckoId];
  if (cgInner && typeof cgInner === "object") {
    const usd = (cgInner as Record<string, unknown>).usd;
    return typeof usd === "number" && Number.isFinite(usd) && usd > 0 ? usd : null;
  }
  // A CoinGecko envelope for a DIFFERENT coin. Refuse outright: reading a
  // `{ solana: { usd } }` body in answer to an ETH request and then falling
  // through to the flat-key branches is how one asset's price gets served as
  // another's — the exact substitution this module was split up to prevent.
  for (const id of Object.values(ASSETS).map((a) => a.coingeckoId)) {
    const other = obj[id];
    if (other && typeof other === "object") return null;
  }
  // Pyth-style nested result
  const result = obj.result;
  if (result && typeof result === "object") {
    const p = (result as Record<string, unknown>).price;
    if (typeof p === "number" && Number.isFinite(p) && p > 0) return p;
  }
  // Flat keys
  for (const key of ["price", "sol", "usd", "value"]) {
    const v = obj[key];
    if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
  }
  return null;
}
