"use client";

// useOpenMarketSemi — open a THESIS MARKET's semi-expanded ticket in the dock
// from anywhere, the useOpenNftSemi pattern for markets.
//
// Until now the market ticket existed only as page state inside
// PredictionMarketsPageLayout (the /launchpad?tab=thesis board): no other
// surface could dock one. The surface cycler needs to, so this is the
// page-independent opener. It renders the SAME ticket the board renders
// (DockMarketSemiRedesign in a bare + seamless DockTakeoverFrame) with the
// same ad-slot rule.
//
// No modal branch: the only caller is DockSurfaceDriver, which exists only
// where a dock column does. If the dock is unavailable anyway (a docked
// live room took the column), the click lands on the board with the market
// deep-linked rather than doing nothing.
//
// MODAL RULES (founder 2026-08-23): prediction markets are semi-expanded
// ONLY — DockMarketSemiRedesign never renders an expand control.

import { useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { useDockOrModal, DockTakeoverFrame } from "@/components/dock/useDockOrModal";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import type { LivePredictionCardData } from "@/components/prediction-markets/LivePredictionCard";

export function useOpenMarketSemi(): {
  openMarketSemi: (market: LivePredictionCardData) => void;
} {
  const router = useRouter();
  const demo = useDemoMode();
  const { dockAvailable, openInDock, close } = useDockOrModal();
  const openSeq = useRef(0);

  const openMarketSemi = useCallback(
    (market: LivePredictionCardData) => {
      if (!dockAvailable) {
        router.push(
          `/launchpad?tab=thesis&market=${encodeURIComponent(market.id)}`,
          { scroll: false }
        );
        return;
      }
      const seq = ++openSeq.current;
      void (async () => {
        const [semiMod, tv2Mod] = await Promise.all([
          import("@/components/dock/DockMarketSemiRedesign"),
          import("@/components/launchpad/tradeViewV2/TradeViewV2"),
        ]);
        if (seq !== openSeq.current) return; // a newer open superseded us
        const { DockMarketSemiRedesign, isLocalOnlyMarket } = semiMod;
        // Release first: openInDock no-ops while the slot is already ours.
        close();
        openInDock(
          <DockTakeoverFrame
            key={`market-${market.id}`}
            label="Thesis market"
            bare
            seamless
            onClose={close}
            surface={{ kind: "market", id: market.id }}
          >
            <DockMarketSemiRedesign
              market={market}
              ads={demo && isLocalOnlyMarket(market) ? tv2Mod.TV2_DEMO_ADS : []}
              onClose={close}
            />
          </DockTakeoverFrame>
        );
      })();
    },
    [dockAvailable, openInDock, close, demo, router]
  );

  return { openMarketSemi };
}
