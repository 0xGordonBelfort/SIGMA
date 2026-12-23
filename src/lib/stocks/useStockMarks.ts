"use client";

// The Stocks board's price feed on the page: GET /api/stocks/marks, read once
// and shared by every list that draws stocks (the Stocks board, the phone's
// Watchlist), refreshed each minute while one of them is on screen.
//
// "loading" until the first answer; "failed" when the feed has never
// answered (the board then draws what it drew before there was a feed); a
// later failed refresh keeps the last prices rather than blanking the list.

import { useSyncExternalStore } from "react";
import type { EquityMark, EquityMarks } from "./equityFixture";

const EVERY_MS = 60_000;

let state: EquityMarks = "loading";
let timer: number | null = null;
let reading = false;
const listeners = new Set<() => void>();

const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

async function read() {
  if (reading) return;
  reading = true;
  let next: EquityMarks | null = null;
  try {
    const res = await fetch("/api/stocks/marks");
    const body = res.ok ? ((await res.json()) as { ok?: boolean; marks?: Record<string, Partial<Record<keyof EquityMark, unknown>>> }) : null;
    if (body?.ok && body.marks) {
      const byMint = new Map<string, EquityMark>();
      for (const [mint, m] of Object.entries(body.marks)) {
        const price = finite(m?.priceUsd);
        if (price !== null && price > 0) {
          byMint.set(mint, { priceUsd: price, change24hPct: finite(m?.change24hPct), marketCapUsd: finite(m?.marketCapUsd) });
        }
      }
      if (byMint.size > 0) next = byMint;
    }
  } catch {
    // No answer: handled below.
  }
  reading = false;
  // A refresh that fails keeps the prices already on screen.
  if (next === null && typeof state !== "string") return;
  state = next ?? "failed";
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    void read();
    timer = window.setInterval(() => void read(), EVERY_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
  };
}

const onServer = (): EquityMarks => "loading";

export function useStockMarks(): EquityMarks {
  return useSyncExternalStore(subscribe, () => state, onServer);
}
