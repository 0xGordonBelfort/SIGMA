// SOL/USD oracle used by the indexer's aggregate sweep to compute
// USD-denominated price / market cap / volume. Three things this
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
//
// Default endpoint is the public CoinGecko `simple/price` route —
// no auth, generous free-tier rate limits. The exact response shape
// is `{ "solana": { "usd": <number> } }`; we parse defensively so a
// custom endpoint that uses a different envelope can still work as
// long as it returns a recognizable number.

const ORACLE_URL =
  process.env.SOL_USD_ORACLE_URL ??
  "https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd";

const CACHE_TTL_MS = 60_000;

interface Cache {
  price: number;
  fetchedAt: number;
}

let cache: Cache | null = null;

/** Fetch the current SOL price in USD. Returns the cached value
 *  when fresh; otherwise re-fetches and updates the cache. Throws
 *  `SolOracleError` on every error path (network, malformed JSON,
 *  no recognizable number) — callers should catch + degrade. */
export async function fetchSolUsd(): Promise<number> {
  if (cache && Date.now() - cache.fetchedAt < CACHE_TTL_MS) {
    return cache.price;
  }
  let res: Response;
  try {
    res = await fetch(ORACLE_URL, {
      headers: { accept: "application/json" },
      // Indexer is server-side; no CORS concerns.
    });
  } catch (e) {
    throw new SolOracleError(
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
    throw new SolOracleError(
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
  cache = { price, fetchedAt: Date.now() };
  return price;
}

/** Reset the cache. Useful in tests + when an operator wants to
 *  force a fresh fetch from a new oracle URL. */
export function clearSolUsdCache(): void {
  cache = null;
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
 *  Returns null if nothing matches. */
function extractPrice(body: unknown): number | null {
  if (typeof body === "number" && Number.isFinite(body) && body > 0) {
    return body;
  }
  if (!body || typeof body !== "object") return null;
  const obj = body as Record<string, unknown>;
  // CoinGecko
  const cgInner = obj.solana;
  if (cgInner && typeof cgInner === "object") {
    const usd = (cgInner as Record<string, unknown>).usd;
    if (typeof usd === "number" && Number.isFinite(usd) && usd > 0) {
      return usd;
    }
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
