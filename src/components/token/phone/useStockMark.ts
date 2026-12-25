"use client";

// What a share of a registry stock trades at now, and its market cap, for the
// phone token page: GET /api/stocks/mark (the route has the case). Null until
// it answers, and when no feed has a pool deep enough to mark the stock.

import { useEffect, useState } from "react";
import type { StockToken } from "@/lib/stocks/spotEquities";
import { askAgainIn } from "@/lib/stocks/useStockMarks";

export interface StockMarkView {
  priceUsd: number;
  change24hPct: number | null;
  marketCapUsd: number | null;
}

const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function useStockMark(stock: StockToken | null): StockMarkView | null {
  const [mark, setMark] = useState<StockMarkView | null>(null);
  const chain = stock?.chain ?? null;
  const address = stock?.address ?? null;
  useEffect(() => {
    setMark(null);
    if (!chain || !address) return;
    let live = true;
    let timer = 0;
    let failed = 0;
    const read = async () => {
      let answered = false;
      try {
        const res = await fetch(`/api/stocks/mark?chain=${chain}&address=${encodeURIComponent(address)}`);
        if (res.ok) {
          const body = (await res.json()) as { mark?: { priceUsd?: unknown; change24hPct?: unknown; marketCapUsd?: unknown } | null };
          const price = finite(body.mark?.priceUsd);
          if (price !== null && price > 0) {
            answered = true;
            if (live) setMark({ priceUsd: price, change24hPct: finite(body.mark?.change24hPct), marketCapUsd: finite(body.mark?.marketCapUsd) });
          }
        }
      } catch {
        // No answer: the page keeps what it had, and asks again shortly.
      }
      failed = answered ? 0 : failed + 1;
      if (live) timer = window.setTimeout(() => void read(), askAgainIn(failed));
    };
    void read();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [chain, address]);
  return mark;
}
