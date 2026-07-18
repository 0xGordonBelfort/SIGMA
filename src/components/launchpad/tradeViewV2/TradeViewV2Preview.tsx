"use client";

// TradeViewV2Preview — mounts <TradeViewV2/> as the CHILD of the real <AppShell/>
// so the Pump-style page shows framed by our true LeftSidebar nav (CHANGE #1).
// Mirrors TokenTradeFullPreview: take over AppShell's right-rail slot with an
// empty node (the design has its OWN right column) and go wide, so nothing from
// the app's contextual rail competes with it.

import { useEffect } from "react";
import { useRightRailOverride } from "@/components/nav/RightRailOverrideContext";
import { TradeViewV2 } from "./TradeViewV2";

export function TradeViewV2Preview() {
  const { setRightRail, setWideMode } = useRightRailOverride();
  useEffect(() => {
    setRightRail(<div aria-hidden />);
    setWideMode(true);
    return () => {
      setRightRail(null);
      setWideMode(false);
    };
  }, [setRightRail, setWideMode]);

  return <TradeViewV2 />;
}
