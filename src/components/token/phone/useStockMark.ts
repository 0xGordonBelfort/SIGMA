"use client";

// What a registry stock trades at now, and its market cap, for the phone
// token page: GET /api/stocks/mark (the route has the case). Null until it
// answers, and when the venue has no pool deep enough to mark the stock.

import { useEffect, useState } from "react";
import type { StockToken } from "@/lib/stocks/spotEquities";

export interface StockMarkView {
  priceUsd: number;
  change24hPct: number | null;
  marketCapUsd: number | null;
}

/** As often as the server's own hold on a mark. */
const EVERY_MS = 60_000;

const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function useStockMark(stock: StockToken | null): StockMarkView | null {
  const [mark, setMark] = useState<StockMarkView | null>(null);
  const chain = stock?.chain ?? null;
  const address = stock?.address ?? null;
  useEffect(() => {
    setMark(null);
    if (!chain || !address || (chain !== "solana" && chain !== "base")) return;
    let live = true;
    const read = async () => {
      try {
        const res = await fetch(`/api/stocks/mark?chain=${chain}&address=${encodeURIComponent(address)}`);
        if (!res.ok) return;
        const body = (await res.json()) as { mark?: { priceUsd?: unknown; change24hPct?: unknown; marketCapUsd?: unknown } | null };
        const price = finite(body.mark?.priceUsd);
        if (!live) return;
        setMark(
          price !== null && price > 0
            ? { priceUsd: price, change24hPct: finite(body.mark?.change24hPct), marketCapUsd: finite(body.mark?.marketCapUsd) }
            : null
        );
      } catch {
        // No answer: the page keeps what it had.
      }
    };
    void read();
    const id = window.setInterval(() => void read(), EVERY_MS);
    return () => {
      live = false;
      window.clearInterval(id);
    };
  }, [chain, address]);
  return mark;
}
