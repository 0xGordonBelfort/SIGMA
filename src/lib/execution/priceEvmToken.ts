// Valuing a cross-chain position in USD.
//
// ══════════════════════════════════════════════════════════════════════════
//  THIS PRODUCES AN ESTIMATE. THE LEDGER PRODUCES MONEY. NEVER CONFUSE THEM.
// ══════════════════════════════════════════════════════════════════════════
// Every other USD figure in this system is settled, double-entry, reconciled
// micro-USD: it is backed by a stablecoin someone can withdraw. What this file
// returns is none of those things — it is what a Uniswap pool said it would pay
// a moment ago, and it moves every block.
//
// So the return type is deliberately NOT a bare bigint that could be added to a
// ledger amount by accident. It is a tagged result carrying its own provenance,
// and the field is named `estimateMicroUsd` rather than `microUsd`. If you find
// yourself passing this into anything that decides what a user may SPEND or
// WITHDRAW, stop: that path must read the ledger, not this.
//
// ── WHY REALIZABLE VALUE, NOT MARK-TO-MARKET ──
// The quote is taken at the user's ACTUAL position size, so it includes price
// impact. A mid-price would flatter thin pools — and these are thin, illiquid,
// cross-chain tokens. The number sits directly above a "Sell to balance" button
// that will deliver approximately this amount; if the total said $10 and the
// sale returned $6, the total was a lie. Measured on the real position: impact
// at that size was 0.06%, so the two agree when the pool is deep and diverge
// exactly when the user most needs to know.
//
// ── COST, MEASURED ──
// Cold, a price costs 8 RPC round-trips (4 fee tiers × getPool + quote) and
// ~520ms. Remembering which tier won collapses that to 1 round-trip and ~173ms.
// A remembered tier that has gone stale was measured 1.07% low — wrong enough to
// re-discover periodically, cheap enough that it is never worth 8 calls per
// page load. Hence two caches with very different lifetimes.

import { createPublicClient, http, type PublicClient } from "viem";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import { assetFor } from "@/lib/ledger/assets";
import { CHAINS, isNativeEvmToken, type SigmaChain } from "@/lib/wallets/chains";
import {
  FACTORY_ABI,
  FEE_TIERS,
  QUOTER_ABI,
  UNISWAP,
  WRAPPED_NATIVE,
} from "@/lib/execution/sameChainSwap";

export type PriceEstimate =
  | {
      ok: true;
      /** Micro-USD. An ESTIMATE — see the header. Never a ledger amount. */
      estimateMicroUsd: bigint;
      /** Which Uniswap fee tier produced it, for debugging a surprising number. */
      feeTier: number;
      /** True when served from cache rather than quoted just now. */
      cached: boolean;
    }
  | {
      ok: false;
      /**
       * NO_DEX     — no exchange exists on this chain. Permanent, not transient.
       * NO_POOL    — the exchange exists but this pair has no liquidity.
       * RPC_FAILED — we could not ASK. Transient, and NOT the same as worthless.
       */
      reason: "NO_DEX" | "NO_POOL" | "RPC_FAILED";
      detail: string;
    };

/** Winning fee tier per (chain, token). Pools are created rarely; an hour is
 *  conservative, and a stale tier costs ~1% rather than a wrong answer. */
const TIER_TTL_MS = 60 * 60 * 1000;
/** The price itself. Short — this is the number a user watches. */
const PRICE_TTL_MS = 45 * 1000;

/** How long a transient RPC failure is remembered, so a dead endpoint is not
 *  hammered once per position per render. Shorter than the price TTL so a
 *  recovered RPC comes back quickly. Mirrors solUsdOracle's FAILURE_BACKOFF_MS.
 *  Note what this caches: a failure, which still reports UNKNOWN. It never
 *  caches a zero. */
const FAILURE_BACKOFF_MS = 15 * 1000;

const tierCache = new Map<string, { fee: number; at: number }>();
const priceCache = new Map<string, { value: PriceEstimate; at: number }>();
const failureCache = new Map<string, { value: PriceEstimate; at: number }>();

/** Coalesce concurrent identical requests, the way solUsdOracle does. Four
 *  positions rendering at once must not become four identical quote storms
 *  against an endpoint documented to rate-limit bursts. */
const inFlight = new Map<string, Promise<PriceEstimate>>();

/** Module-level caches are per server instance and per amount, which is what we
 *  want: a different position size is a different quote, not a cache hit. */
/**
 * Order-of-magnitude bucket for an amount. Bounded: a uint256 spans ~78
 * decades, so the whole key space is (chains x tokens x ~78), not one entry per
 * distinct amount.
 */
export function sizeBucket(amountRaw: bigint): number {
  let n = amountRaw < 0n ? -amountRaw : amountRaw;
  let d = 0;
  while (n >= 10n) {
    n /= 10n;
    d += 1;
  }
  return d;
}

/**
 * Key for the winning-fee-tier memo.
 *
 * ⚠️ THE SIZE BUCKET IS LOAD-BEARING. This was `${chain}:${token}` with no size
 * component, so the tier discovered at ONE amount was binding on every other
 * amount for an hour. nativeSpotToMicroUsd made that acute: it quotes a fixed
 * 0.01 ETH reference on every call, from the treasury cron and the market
 * indexer, at which size price impact is ~0 and the winner is decided almost
 * purely by fee — and the fast path then re-quotes that same shallow pool for
 * the treasury's ENTIRE balance and returns it as soon as `out > 0n`, without
 * the four-tier comparison ever re-running.
 *
 * Bucketing by decade keeps the memo useful (a 1.1 ETH quote reuses a 1.5 ETH
 * discovery) while forcing rediscovery when the size is a different animal.
 */
export function tierKey(chain: SigmaChain, token: string, amountRaw: bigint): string {
  return `${chain}:${token.toLowerCase()}:e${sizeBucket(amountRaw)}`;
}

function cacheKey(chain: SigmaChain, token: string, amountRaw: bigint): string {
  return `${chain}:${token.toLowerCase()}:${amountRaw.toString()}`;
}

/**
 * Hard ceiling on entries per cache.
 *
 * ⚠️ THE KEY INCLUDES THE AMOUNT AND NOTHING EVER REMOVED AN ENTRY.
 * TTLs were checked on READ but expired entries were never deleted — the only
 * deletions in this module are tierCache's and inFlight's, plus a test-only
 * clear. That is fine for a request-scoped process and a leak in a long-lived
 * one: scripts/sigma-indexer.ts ends in `await new Promise(() => {})` and each
 * 5-minute sweep quotes a fresh priceWeiPerMillion and a fresh quoteWei per
 * market, so ~200 markets adds ~400 permanently-retained entries every sweep —
 * roughly 115,000 a day — until the process OOMs and takes the price and holder
 * indexers down with it.
 */
export const MAX_CACHE_ENTRIES = 2_000;

/** Drop expired entries, then oldest-first until the map is inside the cap.
 *  Called on write: no timer to leak, and the work is proportional to what was
 *  just added. */
export function prune<T extends { at: number }>(cache: Map<string, T>, ttlMs: number): void {
  const now = Date.now();
  for (const [k, v] of cache) {
    if (now - v.at >= ttlMs) cache.delete(k);
  }
  if (cache.size <= MAX_CACHE_ENTRIES) return;
  // Map iterates in insertion order, so the front is the oldest.
  const excess = cache.size - MAX_CACHE_ENTRIES;
  let dropped = 0;
  for (const k of cache.keys()) {
    cache.delete(k);
    dropped += 1;
    if (dropped >= excess) break;
  }
}

async function quoteAtTier(
  client: PublicClient,
  quoter: `0x${string}`,
  tokenIn: `0x${string}`,
  tokenOut: `0x${string}`,
  amountIn: bigint,
  fee: number
): Promise<bigint> {
  const sim = await client.simulateContract({
    address: quoter,
    abi: QUOTER_ABI,
    functionName: "quoteExactInputSingle",
    args: [{ tokenIn, tokenOut, amountIn, fee, sqrtPriceLimitX96: 0n }],
  });
  return (sim.result as readonly bigint[])[0] ?? 0n;
}

/**
 * What this position is worth right now, in micro-USD.
 *
 * Returns a FAILURE rather than a zero whenever the answer is unknown. A caller
 * that sums these must treat `ok: false` as "exclude and disclose", never as
 * "add nothing" — silently adding nothing understates someone's net worth
 * without telling them, which is the single most repeated bug on this branch.
 */
export async function priceTokenInUsd(args: {
  chain: SigmaChain;
  /** The position's token. The native sentinel is handled for you. */
  token: string;
  /** Raw units of that token — the position size, not a reference amount. */
  amountRaw: bigint;
}): Promise<PriceEstimate> {
  const key = cacheKey(args.chain, args.token, args.amountRaw);

  const hit = priceCache.get(key);
  if (hit && Date.now() - hit.at < PRICE_TTL_MS) {
    return hit.value.ok ? { ...hit.value, cached: true } : hit.value;
  }
  const failed = failureCache.get(key);
  if (failed && Date.now() - failed.at < FAILURE_BACKOFF_MS) return failed.value;

  const existing = inFlight.get(key);
  if (existing) return existing;

  // ── THIS FUNCTION NEVER REJECTS ──
  // Two reasons. First, its callers sum it into a headline, and an exception
  // there is indistinguishable from a zero. Second, the promise below is SHARED
  // between every concurrent caller for this key — so a single unanticipated
  // rejection would be delivered to all of them at once. An unexpected failure
  // is still just "we could not value this", which is a value the type can
  // already express.
  const run = priceUncached(args)
    .catch(
      (e): PriceEstimate => ({
        ok: false,
        reason: "RPC_FAILED",
        detail: `Could not value this right now (${String(e).slice(0, 80)}). This is a read failure, not a valuation of zero.`,
      })
    )
    .finally(() => inFlight.delete(key));
  inFlight.set(key, run);
  return run;
}

async function priceUncached(args: {
  chain: SigmaChain;
  token: string;
  amountRaw: bigint;
}): Promise<PriceEstimate> {
  const { chain, amountRaw } = args;
  const token = args.token.toLowerCase();

  if (amountRaw <= 0n) {
    return { ok: true, estimateMicroUsd: 0n, feeTier: 0, cached: false };
  }

  // Solana positions are the existing DEX's job; this file is EVM-only.
  if (chain === "solana") {
    return { ok: false, reason: "NO_DEX", detail: "Solana is priced elsewhere." };
  }

  const key = cacheKey(chain, token, amountRaw);
  const uni = UNISWAP[chain];
  if (!uni) {
    // Permanent and knowable without touching the network. Robinhood Chain has
    // no Uniswap deployment, so its positions have no on-chain price here.
    const out: PriceEstimate = {
      ok: false,
      reason: "NO_DEX",
      detail: `No exchange has deployed on ${CHAINS[chain].label}, so there is no on-chain price for this token.`,
    };
    priceCache.set(key, { value: out, at: Date.now() });
    prune(priceCache, PRICE_TTL_MS);
    return out;
  }

  // The native coin has no pool of its own — quote its wrapped form, which is
  // the same asset by construction.
  const tokenIn = (isNativeEvmToken(token) ? WRAPPED_NATIVE[chain] : token) as
    | `0x${string}`
    | undefined;
  if (!tokenIn) {
    return {
      ok: false,
      reason: "NO_DEX",
      detail: `No wrapped ${CHAINS[chain].nativeSymbol} address is known for ${CHAINS[chain].label}.`,
    };
  }

  const stable = assetFor(chain);
  const stableAddr = stable.address as `0x${string}`;

  // Pricing a stablecoin against itself has no pool and needs none.
  if (tokenIn.toLowerCase() === stableAddr.toLowerCase()) {
    const scaled = scaleToMicroUsd(amountRaw, stable.decimals);
    return { ok: true, estimateMicroUsd: scaled, feeTier: 0, cached: false };
  }

  const client = createPublicClient({ transport: http(evmRpcUrl(chain)) });

  // ── FAST PATH: we already know which tier wins for this pair ──
  const remembered = tierCache.get(tierKey(chain, tokenIn, amountRaw));
  if (remembered && Date.now() - remembered.at < TIER_TTL_MS) {
    try {
      const out = await quoteAtTier(
        client, uni.quoter, tokenIn, stableAddr, amountRaw, remembered.fee
      );
      if (out > 0n) {
        const value: PriceEstimate = {
          ok: true,
          estimateMicroUsd: scaleToMicroUsd(out, stable.decimals),
          feeTier: remembered.fee,
          cached: false,
        };
        priceCache.set(key, { value, at: Date.now() });
        prune(priceCache, PRICE_TTL_MS);
        return value;
      }
      // Zero out of a previously-good tier means the pool drained. Fall through
      // and re-discover rather than reporting the position as worthless.
    } catch {
      // Fall through to full discovery — one failed call is not an answer.
    }
    tierCache.delete(tierKey(chain, tokenIn, amountRaw));
  }

  // ── SLOW PATH: discover the best tier, sequentially ──
  // Sequential, never concurrent. Bursting these against a public RPC is the
  // exact mistake that once reported "no liquidity" for a pair with two healthy
  // pools; the failures are indistinguishable from absent pools.
  const found: Array<{ fee: number; out: bigint }> = [];
  let rpcFailures = 0;

  for (const fee of FEE_TIERS) {
    let pool: string;
    try {
      pool = (await client.readContract({
        address: uni.factory,
        abi: FACTORY_ABI,
        functionName: "getPool",
        args: [tokenIn, stableAddr, fee],
      })) as string;
    } catch {
      rpcFailures++;
      continue;
    }
    if (/^0x0{40}$/i.test(pool)) continue;

    try {
      const out = await quoteAtTier(
        client, uni.quoter, tokenIn, stableAddr, amountRaw, fee
      );
      if (out > 0n) found.push({ fee, out });
    } catch (e) {
      if (/RPC Request failed|fetch failed|timeout|rate/i.test(String(e))) {
        rpcFailures++;
      }
    }
  }

  const best = found.sort((a, b) => (b.out > a.out ? 1 : -1))[0];

  if (!best) {
    // Distinguishing these two is the whole point. "We could not ask" must not
    // be cached as "worthless", so a transient failure gets no cache entry.
    const out: PriceEstimate =
      rpcFailures > 0
        ? {
            ok: false,
            reason: "RPC_FAILED",
            detail: `Could not reach ${CHAINS[chain].label} to price this — ${rpcFailures} of ${FEE_TIERS.length} checks failed. This is a temporary read failure, not a valuation of zero.`,
          }
        : {
            ok: false,
            reason: "NO_POOL",
            detail: `No pool with liquidity for this token on ${CHAINS[chain].label}.`,
          };
    // A missing pool is a real, stable answer and is cached as one. A failed
    // read is NOT — it goes to the short backoff instead, so it stops hammering
    // a dead endpoint without ever hardening into "this is worth nothing".
    if (out.reason === "NO_POOL") {
      priceCache.set(key, { value: out, at: Date.now() });
      prune(priceCache, PRICE_TTL_MS);
    } else {
      failureCache.set(key, { value: out, at: Date.now() });
      prune(failureCache, FAILURE_BACKOFF_MS);
    }
    return out;
  }

  // ⚠️ A PARTIAL SWEEP IS NOT A PRICE. `rpcFailures` was consulted ONLY in the
  // `!best` branch above, so when some tiers failed and at least one answered,
  // the best-of-what-answered was returned as a confident `ok: true` AND written
  // to the cache — where it then served every later read for the whole TTL.
  //
  // The tier that failed may have been the one that mattered: on hyperevm the
  // deep WHYPE/USDC pool is fee-3000 and the fee-500 pool holds ~$1 of dust
  // (sameChainSwap.ts:62-75 documents both). If the 3000 read times out and the
  // 500 read answers, the dust pool's price becomes the quoted price. That is
  // not a less precise number, it is a wrong one, and it sizes trades.
  //
  // The file already states the rule for the empty case — "Distinguishing these
  // two is the whole point. 'We could not ask' must not be cached as
  // 'worthless'." The partial case is the same distinction and never got it. A
  // failed read goes to the short backoff, never the price cache.
  if (rpcFailures > 0) {
    const partial: PriceEstimate = {
      ok: false,
      reason: "RPC_FAILED",
      detail:
        `Priced ${found.length} of ${FEE_TIERS.length} fee tiers on ${CHAINS[chain].label} — ` +
        `${rpcFailures} could not be read. The unread tiers may hold the deeper pool, so ` +
        `this is a temporary read failure, not a valuation.`,
    };
    failureCache.set(key, { value: partial, at: Date.now() });
    prune(failureCache, FAILURE_BACKOFF_MS);
    return partial;
  }

  tierCache.set(tierKey(chain, tokenIn, amountRaw), { fee: best.fee, at: Date.now() });
  prune(tierCache, TIER_TTL_MS);
  const value: PriceEstimate = {
    ok: true,
    estimateMicroUsd: scaleToMicroUsd(best.out, stable.decimals),
    feeTier: best.fee,
    cached: false,
  };
  priceCache.set(key, { value, at: Date.now() });
  prune(priceCache, PRICE_TTL_MS);
  return value;
}

/** Stablecoin raw units → micro-USD, without going through a float.
 *  USDC is 6dp and micro-USD is 6dp, so this is usually the identity — but
 *  writing it as arithmetic means a chain whose stable is 18dp does not
 *  silently produce a number 10¹² too large. */
export function scaleToMicroUsd(raw: bigint, decimals: number): bigint {
  if (decimals === 6) return raw;
  return decimals > 6
    ? raw / 10n ** BigInt(decimals - 6)
    : raw * 10n ** BigInt(6 - decimals);
}

/** Test seam: drop both caches. */
export function __clearPriceCaches(): void {
  tierCache.clear();
  priceCache.clear();
  failureCache.clear();
  inFlight.clear();
}
