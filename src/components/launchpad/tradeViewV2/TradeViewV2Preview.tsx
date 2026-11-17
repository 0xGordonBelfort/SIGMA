"use client";

// TradeViewV2Preview — mounts <TradeViewV2/> as the CHILD of the real <AppShell/>
// so the Pump-style page shows framed by our true LeftSidebar nav (CHANGE #1).
// Clears AppShell's right-rail slot (the design has its OWN right column) and
// goes wide, so nothing from the app's contextual rail competes with it. It
// used to register an empty <div aria-hidden /> as the rail, but RightRailSlot
// renders its edge toggle + a 432px drawer for ANY registered node, so xl
// screens got a toggle that opened a blank drawer and squeezed the page.
// null is the slot's "no rail" (it renders nothing); wide mode alone does
// the work.
//
// `token` is the REAL launch resolved server-side by /trade-view-v2/[mint];
// it's provided through Tv2TokenProvider so the ~15 sub-components read one hook
// instead of prop-drilling.

import { useEffect } from "react";
import { useRightRailOverride } from "@/components/nav/RightRailOverrideContext";
import { useTopBarSlots } from "@/components/chrome/TopBarContext";
import { Tv2TokenProvider, type Tv2TokenData } from "./tokenContext";
import { TradeViewV2 } from "./TradeViewV2";

// Module-level so the identity is stable (useTopBarSlots re-registers on any
// object change). TradeViewV2 mounts its OWN SigmaTopBar copy, so the routes
// this wrapper hosts (/trade-view-v2 and /trade-view-v2/[mint]) rendered TWO
// stacked platform bars — TopBarContext's doctrine is that full-frame views
// that bring their own chrome register `hidden` instead. NOTE: the Terminal's
// ?v2= path ALSO renders this wrapper (LaunchpadPageLayout renders
// <TradeViewV2Preview/> in v2 mode), so there BOTH registrants are live —
// that's fine precisely because both say `hidden: true`; last-mounted wins
// and unmount hands back to the survivor. If either registration ever stops
// meaning "hidden", revisit both.
const OWN_CHROME_SLOTS = { hidden: true } as const;

export function TradeViewV2Preview({ token }: { token: Tv2TokenData }) {
  useTopBarSlots(OWN_CHROME_SLOTS);
  const { setRightRail, setWideMode } = useRightRailOverride();
  useEffect(() => {
    setRightRail(null);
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
