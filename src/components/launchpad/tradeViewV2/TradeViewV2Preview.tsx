"use client";

// TradeViewV2Preview — mounts <TradeViewV2/> as the CHILD of the real <AppShell/>
// so the Pump-style page shows framed by our true LeftSidebar nav (CHANGE #1).
// Mirrors TokenTradeFullPreview: take over AppShell's right-rail slot with an
// empty node (the design has its OWN right column) and go wide, so nothing from
// the app's contextual rail competes with it.
//
// `token` is the REAL launch resolved server-side by /trade-view-v2/[mint];
// it's provided through Tv2TokenProvider so the ~15 sub-components read one hook
// instead of prop-drilling.

import { useEffect } from "react";
import { useRightRailOverride } from "@/components/nav/RightRailOverrideContext";
import { Tv2TokenProvider, type Tv2TokenData } from "./tokenContext";
import { TradeViewV2 } from "./TradeViewV2";

export function TradeViewV2Preview({ token }: { token: Tv2TokenData }) {
  const { setRightRail, setWideMode } = useRightRailOverride();
  useEffect(() => {
    setRightRail(<div aria-hidden />);
    setWideMode(true);
    return () => {
      setRightRail(null);
      setWideMode(false);
    };
  }, [setRightRail, setWideMode]);

  return (
    <Tv2TokenProvider value={token}>
      <TradeViewV2 />
    </Tv2TokenProvider>
  );
}
