"use client";
// The thesis-market lists every surface reads (founder correction
// 2026-10-23): one hook, the per-token route or the global one, honest
// loading / error / empty states, and a reload the cards call after a buy.
import { useCallback, useEffect, useState } from "react";
import type { ThesisMarketRow } from "@/lib/thesisMarkets/list";

export function thesisMarketsEndpoint(mint: string | null): string {
  return mint ? `/api/launchpad/${encodeURIComponent(mint)}/thesis-markets` : "/api/thesis-markets";
}

export function useThesisMarkets(mint: string | null = null): {
  markets: ThesisMarketRow[] | null;
  error: boolean;
  reload: () => Promise<void>;
  setMarkets: (rows: ThesisMarketRow[]) => void;
} {
  const endpoint = thesisMarketsEndpoint(mint);
  const [markets, setMarkets] = useState<ThesisMarketRow[] | null>(null);
  const [error, setError] = useState(false);
  const reload = useCallback(async () => {
    try {
      const res = await fetch(endpoint, { cache: "no-store", credentials: "same-origin" });
      if (!res.ok) throw new Error(String(res.status));
      const d = (await res.json()) as { markets?: ThesisMarketRow[] };
      setMarkets(d.markets ?? []);
      setError(false);
    } catch {
      setError(true);
      setMarkets((m) => m ?? []);
    }
  }, [endpoint]);
  useEffect(() => {
    setMarkets(null);
    void reload();
  }, [reload]);
  return { markets, error, reload, setMarkets };
}
