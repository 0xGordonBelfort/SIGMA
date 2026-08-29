// SOL/USD oracle used by the indexer's aggregate sweep to compute
// USD-denominated price / market cap / volume. Six things this
// module owns:
//
//   1. Cache the last fetched price for 60 seconds. SOL price moves
//      slowly enough relative to the indexer's 5-minute sweep that
//      a 60s cache is more than fine, and it keeps the public
//      CoinGecko endpoint from rate-limiting us into 429s.
//   2. Surface a deterministic error path. If the oracle is
//      unreachable, every aggregate write defaults to null rather
//      than persisting stale or bogus numbers — the UI gracefully
//      degrades to "—" for missing values.
//   3. Configurable endpoint via `SOL_USD_ORACLE_URL` so deployments
//      can point at Pyth, Helius's price feed, or a private quote
//      server without code changes.
//   4. Bound the wait. This is no longer sweep-only — /api/terminal/
//      board, /api/terminal/quote and the trade routes await it
//      before their own queries, so a hung upstream would stall the
//      hot path for the whole platform socket timeout. Every fetch
//      runs under an AbortController deadline.
//   5. Back off on failure. Only successes populate the 60s cache, so
//      without a negative cache a dead endpoint gets re-hit by every
//      request past the TTL — the exact 429 spiral (1) exists to
//      prevent. Failures are remembered briefly and re-thrown, and
//      concurrent misses share one in-flight request.
//   6. Refuse an implausible number. This price sizes real trades in
//      BOTH directions — /api/intents/quote MULTIPLIES a SOL amount by
//      it, and every Solana USD-entry surface DIVIDES by it — so one
//      corrupt reading is a money bug, not a display bug. See the
//      plausibility band below for the values and the failure
//      direction that was deliberately chosen.
//
// Default endpoint is the public CoinGecko `simple/price` route —
// no auth, generous free-tier rate limits. The exact response shape
// is `{ "solana": { "usd": <number> } }`; a custom endpoint using a
// different envelope still works, but "defensively" now has limits:
// a recognisable CoinGecko body is never mined for a fallback number
// (extractPrice), and whatever envelope matched, the result must
// clear the plausibility band (fetchFromOracle).
//
// STILL SINGLE-SOURCE AND UNAUTHENTICATED. The band bounds how wrong one
// compromised or malfunctioning source can make us; it does not remove the
// dependency, and nothing here should be read as closing that gap. A second
// independent feed means a new provider, a key, and a disagreement policy —
// an ops change, deliberately not half-built here.

const ORACLE_URL =
  process.env.SOL_USD_ORACLE_URL ??
  "https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd";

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
//   too LOW  — every Solana USD-entry surface DIVIDES by it
//              (ModalRightColumn, TradeViewV2, DexPageRightRail,
//              LaunchActionPanel, DockSemiExpanded, NewLiveRoomPreview), so
//              "$50" spends 50 SOL of the user's own wallet. This is the
//              larger of the two: nothing caps it at all.
//
// The band is deliberately absurd rather than tight. SOL's all-time range is
// roughly $0.50–$295, so [$1, $10,000] cannot fire on real market movement in
// this code's lifetime — while it does catch the shapes that actually occur:
// a raw integer price feed (18934000000), a cents-for-dollars unit slip
// (18934), a feed pointed at the wrong symbol (0.9998), a placeholder.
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
const BOUND_DEFAULT_MIN = 1;
const BOUND_DEFAULT_MAX = 10_000;
function envBound(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw == null || raw === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
const ENV_MIN = envBound("SOL_USD_MIN_USD", BOUND_DEFAULT_MIN);
const ENV_MAX = envBound("SOL_USD_MAX_USD", BOUND_DEFAULT_MAX);
// An inverted or equal band would reject EVERY price and take the platform's
// entire USD layer offline. One typo in one env var must not be able to do
// that, so an unusable pair falls back to BOTH defaults — falling back to
// only the offending one can still leave the pair inverted.
const BAND_USABLE = ENV_MAX > ENV_MIN;
const MIN_PLAUSIBLE_USD = BAND_USABLE ? ENV_MIN : BOUND_DEFAULT_MIN;
const MAX_PLAUSIBLE_USD = BAND_USABLE ? ENV_MAX : BOUND_DEFAULT_MAX;

interface Cache {
  price: number;
  fetchedAt: number;
}

let cache: Cache | null = null;
let lastFailure: { error: SolOracleError; at: number } | null = null;
// The in-flight promise, so concurrent cache misses share one upstream
// request instead of stampeding it. Cleared once it settles.
let inFlight: Promise<number> | null = null;

/** Fetch the current SOL price in USD. Returns the cached value
 *  when fresh; otherwise re-fetches and updates the cache. Throws
 *  `SolOracleError` on every error path (network, timeout, malformed
 *  JSON, no recognizable number) — callers should catch + degrade.
 *  Inside the failure-backoff window the most recent error is
 *  re-thrown without touching the network. */
export async function fetchSolUsd(): Promise<number> {
  if (cache && Date.now() - cache.fetchedAt < CACHE_TTL_MS) {
    return cache.price;
  }
  if (lastFailure && Date.now() - lastFailure.at < FAILURE_BACKOFF_MS) {
    throw lastFailure.error;
  }
  if (inFlight) return inFlight;
  inFlight = loadSolUsd().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** Reset the cache. Useful in tests + when an operator wants to
 *  force a fresh fetch from a new oracle URL. Also clears the
 *  failure backoff, so a manual reset retries immediately. */
export function clearSolUsdCache(): void {
  cache = null;
  lastFailure = null;
}

/** Fetch + record. Success refreshes the price cache and clears the
 *  backoff; failure arms it. */
async function loadSolUsd(): Promise<number> {
  try {
    const price = await fetchFromOracle();
    cache = { price, fetchedAt: Date.now() };
    lastFailure = null;
    return price;
  } catch (e) {
    const error =
      e instanceof SolOracleError
        ? e
        : new SolOracleError(
            `Unexpected oracle failure: ${(e as Error).message}`,
            "UNKNOWN"
          );
    lastFailure = { error, at: Date.now() };
    throw error;
  }
}

async function fetchFromOracle(): Promise<number> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    let res: Response;
    try {
      res = await fetch(ORACLE_URL, {
        headers: { accept: "application/json" },
        signal: controller.signal,
        // Indexer is server-side; no CORS concerns.
      });
    } catch (e) {
      throw controller.signal.aborted
        ? timeoutError()
        : new SolOracleError(
            `Network error fetching SOL/USD: ${(e as Error).message}`,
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
    const price = extractPrice(body);
    if (price === null) {
      throw new SolOracleError(
        `Oracle response didn't contain a recognizable SOL/USD value (got ${JSON.stringify(
          body
        ).slice(0, 200)})`,
        "NO_PRICE"
      );
    }
    // ONE gate, and it lives HERE rather than inside extractPrice so a sixth
    // envelope branch added to that function later cannot route around it.
    // Every path that produces a price passes through this line.
    if (price < MIN_PLAUSIBLE_USD || price > MAX_PLAUSIBLE_USD) {
      throw new SolOracleError(
        `Oracle returned an implausible SOL/USD value (${price}); the accepted ` +
          `band is $${MIN_PLAUSIBLE_USD}–$${MAX_PLAUSIBLE_USD}. Refusing rather ` +
          `than sizing trades from it. If the market really moved this far, ` +
          `widen it with SOL_USD_MIN_USD / SOL_USD_MAX_USD.`,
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
 *    1. CoinGecko: { solana: { usd: 189.34 } }
 *    2. Pyth-style: { price: 189.34 }  OR  { result: { price: ... } }
 *    3. Top-level number (some private endpoints just emit it raw)
 *    4. { sol: 189.34 } / { usd: 189.34 } — shorthand
 *  Returns null if nothing matches. A body that IS a CoinGecko envelope (it
 *  has a `solana` object) never falls through to 2-4: a broken CoinGecko
 *  reply is not an invitation to mine some other integer out of it.
 *  The plausibility band is NOT applied here — fetchFromOracle gates every
 *  envelope in one place, so do not duplicate it into these branches. */
function extractPrice(body: unknown): number | null {
  if (typeof body === "number" && Number.isFinite(body) && body > 0) {
    return body;
  }
  if (!body || typeof body !== "object") return null;
  const obj = body as Record<string, unknown>;
  // CoinGecko. If the body has a `solana` object it IS a CoinGecko envelope,
  // so a missing or malformed `solana.usd` means a broken or partial CoinGecko
  // reply — stop here rather than falling through to the generic branches and
  // picking some unrelated positive number out of an error body.
  const cgInner = obj.solana;
  if (cgInner && typeof cgInner === "object") {
    const usd = (cgInner as Record<string, unknown>).usd;
    return typeof usd === "number" && Number.isFinite(usd) && usd > 0 ? usd : null;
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
