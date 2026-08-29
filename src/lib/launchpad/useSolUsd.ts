"use client";

// useSolUsd — client-side live SOL/USD price from /api/oracle/sol-usd.
//
// One module-level cache is shared by every mounted consumer: N components
// calling this hook produce at most ONE fetch per 60s window (in-flight
// requests are deduped), and a single 60s refresh interval runs while ANY
// consumer is mounted. `price` is null until the first successful load AND
// stays null while the oracle is down — WITHHOLD the figure ("—", and disable
// any action that needs a rate) rather than substituting a constant.
// `price ?? SOL_USD` is precisely the pattern the USD-first rules forbid: see
// usdDisplay.ts ("Oracle down → the figure is WITHHELD ... NEVER fabricated")
// and readSolUsdSync below, which already says "Never a hardcoded fallback".

import { useEffect, useState } from "react";

const REFRESH_MS = 60_000;

let cachedPrice: number | null = null;
let fetchedAt = 0;
let inflight: Promise<void> | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<(price: number | null) => void>();

async function fetchPrice(): Promise<number | null> {
  try {
    const res = await fetch("/api/oracle/sol-usd", {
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

function refresh(): Promise<void> {
  if (!inflight) {
    inflight = fetchPrice()
      .then((price) => {
        // Keep the last good price on a failed refresh — stale beats null.
        if (price !== null) {
          cachedPrice = price;
          fetchedAt = Date.now();
        }
        for (const notify of listeners) notify(cachedPrice);
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

/** Synchronous read of the shared cache for CLICK-TIME conversions
 *  (USD-first fast-buy paths). Null when no consumer has loaded a price
 *  yet — callers fail closed ("try again in a moment"); a refresh is
 *  kicked so the next click has it. Never a hardcoded fallback. */
export function readSolUsdSync(): number | null {
  if (cachedPrice === null || Date.now() - fetchedAt >= REFRESH_MS) {
    void refresh();
  }
  return cachedPrice;
}

/** Live SOL/USD price. `price` is null until the first load (and stays null
 *  if the oracle is down) — render "—" and disable any action that needs a
 *  rate. Never a hardcoded fallback constant (usdDisplay.ts). */
export function useSolUsd(): { price: number | null } {
  const [price, setPrice] = useState<number | null>(cachedPrice);

  useEffect(() => {
    listeners.add(setPrice);
    setPrice(cachedPrice);
    if (timer === null) {
      timer = setInterval(() => void refresh(), REFRESH_MS);
    }
    if (cachedPrice === null || Date.now() - fetchedAt >= REFRESH_MS) {
      void refresh();
    }
    return () => {
      listeners.delete(setPrice);
      if (listeners.size === 0 && timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    };
  }, []);

  return { price };
}
