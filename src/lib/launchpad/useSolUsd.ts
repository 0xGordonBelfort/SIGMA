"use client";

// useSolUsd / useNativeUsd — client-side live native-coin/USD price from
// /api/oracle/sol-usd and /api/oracle/eth-usd.
//
// One module-level cache PER ASSET is shared by every mounted consumer: N
// components calling this hook produce at most ONE fetch per 60s window per
// asset (in-flight requests are deduped), and a single 60s refresh interval
// runs per asset while ANY consumer of it is mounted. `price` is null until the
// first successful load AND stays null while that oracle is down — WITHHOLD the
// figure ("—", and disable any action that needs a rate) rather than
// substituting a constant. `price ?? SOL_USD` is precisely the pattern the
// USD-first rules forbid: see usdDisplay.ts ("Oracle down → the figure is
// WITHHELD ... NEVER fabricated") and readSolUsdSync below, which already says
// "Never a hardcoded fallback".
//
// ── WHY THE HOOK TAKES A CHAIN ──
// It didn't, and `useSolUsd()` was the only rate hook in the app, so every
// dual-chain surface reached for it and multiplied a Robinhood market's WEI
// figure by the SOL price. The chain is now an argument that cannot be
// defaulted away on a surface that renders both — see useNativeUsd. The
// no-argument `useSolUsd()` remains for the ~70 Solana-only components (vault,
// auctions, predictions, bagwork), where SOL is not an assumption but the fact.

import { useEffect, useState } from "react";
import type { FeeChain } from "@/lib/launchpad/fees";

const REFRESH_MS = 60_000;

const ENDPOINTS: Record<FeeChain, string> = {
  solana: "/api/oracle/sol-usd",
  robinhood: "/api/oracle/eth-usd",
};

interface AssetCache {
  price: number | null;
  fetchedAt: number;
  inflight: Promise<void> | null;
  timer: ReturnType<typeof setInterval> | null;
  listeners: Set<(price: number | null) => void>;
}

const CACHES: Record<FeeChain, AssetCache> = {
  solana: { price: null, fetchedAt: 0, inflight: null, timer: null, listeners: new Set() },
  robinhood: { price: null, fetchedAt: 0, inflight: null, timer: null, listeners: new Set() },
};

async function fetchPrice(chain: FeeChain): Promise<number | null> {
  try {
    const res = await fetch(ENDPOINTS[chain], {
      headers: { accept: "application/json" },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { usd?: unknown };
    return typeof body.usd === "number" && Number.isFinite(body.usd)
      ? body.usd
      : null;
  } catch {
    return null;
  }
}

function refresh(chain: FeeChain): Promise<void> {
  const c = CACHES[chain];
  if (!c.inflight) {
    c.inflight = fetchPrice(chain)
      .then((price) => {
        // Keep the last good price on a failed refresh — stale beats null.
        if (price !== null) {
          c.price = price;
          c.fetchedAt = Date.now();
        }
        for (const notify of c.listeners) notify(c.price);
      })
      .finally(() => {
        c.inflight = null;
      });
  }
  return c.inflight;
}

/** Synchronous read of the shared cache for CLICK-TIME conversions
 *  (USD-first fast-buy paths). Null when no consumer has loaded a price
 *  yet — callers fail closed ("try again in a moment"); a refresh is
 *  kicked so the next click has it. Never a hardcoded fallback. */
export function readNativeUsdSync(chain: FeeChain): number | null {
  const c = CACHES[chain];
  if (c.price === null || Date.now() - c.fetchedAt >= REFRESH_MS) {
    void refresh(chain);
  }
  return c.price;
}

/** How old a rate may be when it is converted into a value that can never be
 *  changed (Big Red's EVM trigger): two refresh windows. */
export const IMMUTABLE_RATE_MAX_AGE_MS = 2 * REFRESH_MS;

/** readNativeUsdSync for a conversion that becomes IMMUTABLE on chain: null
 *  unless the cached rate was fetched within `maxAgeMs`. The display hook keeps
 *  the last good price through an outage ("stale beats null"), which is right
 *  for a label and wrong for a constructor argument — an hour-old rate signed
 *  into a trigger with no setter is wrong forever. Kicks a refresh either way. */
export function readFreshNativeUsdSync(
  chain: FeeChain,
  maxAgeMs: number = IMMUTABLE_RATE_MAX_AGE_MS
): number | null {
  const c = CACHES[chain];
  if (c.price === null || Date.now() - c.fetchedAt >= REFRESH_MS) {
    void refresh(chain);
  }
  return c.price !== null && Date.now() - c.fetchedAt < maxAgeMs ? c.price : null;
}

/** Solana's rate, synchronously. See readNativeUsdSync. */
export function readSolUsdSync(): number | null {
  return readNativeUsdSync("solana");
}

/** Live native-coin/USD price for ONE chain — SOL on Solana, ETH on Robinhood.
 *  `price` is null until the first load (and stays null if that oracle is
 *  down) — render "—" and disable any action that needs a rate. Never a
 *  hardcoded fallback constant (usdDisplay.ts).
 *
 *  ⚠️ Pass the LAUNCH'S OWN chain. Quoting a Robinhood market at the SOL rate
 *  is a fabricated number, not an approximation. */
export function useNativeUsd(chain: FeeChain): { price: number | null } {
  const c = CACHES[chain];
  const [price, setPrice] = useState<number | null>(c.price);

  useEffect(() => {
    const cache = CACHES[chain];
    cache.listeners.add(setPrice);
    setPrice(cache.price);
    if (cache.timer === null) {
      cache.timer = setInterval(() => void refresh(chain), REFRESH_MS);
    }
    if (cache.price === null || Date.now() - cache.fetchedAt >= REFRESH_MS) {
      void refresh(chain);
    }
    return () => {
      cache.listeners.delete(setPrice);
      if (cache.listeners.size === 0 && cache.timer !== null) {
        clearInterval(cache.timer);
        cache.timer = null;
      }
    };
  }, [chain]);

  return { price };
}

/** Live SOL/USD price. For the many Solana-only surfaces; a surface that can
 *  render either chain must call useNativeUsd with that launch's chain. */
export function useSolUsd(): { price: number | null } {
  return useNativeUsd("solana");
}
