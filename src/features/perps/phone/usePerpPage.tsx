"use client";

// Opens a perps market's page on a phone, from any row that names one. The page
// comes in on the first tap, as a token's does (dock/useOpenTokenSemi), and
// takes its figures from the row's own list as they move.

import { useCallback, useState, type ComponentType, type ReactNode } from "react";
import type { UniverseMarket } from "../hl/universe";
import type { PhonePerpPageProps } from "./PhonePerpPage";

export function usePerpPage(markets: readonly UniverseMarket[]): { openPerp: (coin: string) => void; portal: ReactNode } {
  const [coin, setCoin] = useState<string | null>(null);
  const [Page, setPage] = useState<ComponentType<PhonePerpPageProps> | null>(null);
  const openPerp = useCallback((next: string) => {
    void import("./PhonePerpPage").then((m) => {
      setPage(() => m.PhonePerpPage);
      setCoin(next);
    });
  }, []);
  const close = useCallback(() => setCoin(null), []);

  // A market missing from one answer of the list keeps its page.
  const found = coin === null ? null : (markets.find((m) => m.coin === coin) ?? null);
  const [last, setLast] = useState<UniverseMarket | null>(null);
  if (found !== null && found !== last) setLast(found);
  const market = found ?? (last !== null && last.coin === coin ? last : null);

  return { openPerp, portal: Page !== null && market !== null ? <Page key={market.coin} market={market} onClose={close} /> : null };
}
