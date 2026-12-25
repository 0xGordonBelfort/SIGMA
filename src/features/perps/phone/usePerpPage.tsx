"use client";

// Opens a perps market's page on a phone, from any row that names one. The page
// comes in on the first tap, as a token's does (dock/useOpenTokenSemi), and
// takes its figures from the row's own list as they move.

import { useCallback, useState, type ComponentType, type ReactNode } from "react";
import type { PageOpen } from "@/components/token/phone/TokenTabs";
import type { UniverseMarket } from "../hl/universe";
import type { PhonePerpPageProps } from "./PhonePerpPage";

export function usePerpPage(markets: readonly UniverseMarket[]): { openPerp: (coin: string, open?: PageOpen) => void; portal: ReactNode } {
  const [asked, setAsked] = useState<{ coin: string; open?: PageOpen } | null>(null);
  const [Page, setPage] = useState<ComponentType<PhonePerpPageProps> | null>(null);
  const openPerp = useCallback((coin: string, open?: PageOpen) => {
    void import("./PhonePerpPage").then((m) => {
      setPage(() => m.PhonePerpPage);
      setAsked({ coin, open });
    });
  }, []);
  const close = useCallback(() => setAsked(null), []);

  // A market missing from one answer of the list keeps its page.
  const found = asked === null ? null : (markets.find((m) => m.coin === asked.coin) ?? null);
  const [last, setLast] = useState<UniverseMarket | null>(null);
  if (found !== null && found !== last) setLast(found);
  const market = found ?? (last !== null && last.coin === asked?.coin ? last : null);

  return { openPerp, portal: Page !== null && market !== null ? <Page key={market.coin} market={market} open={asked?.open} onClose={close} /> : null };
}
