"use client";

// What the host linked to the room: its own page (a token's, token/phone/PhoneTokenPage,
// or a perp's) under the video, with its chart, its tabs and its Buy bar.

import { useEffect, useState, type ReactNode } from "react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import type { Linked } from "./roomDesk";

const nowhere = () => {};

export function RoomChart({ linked }: { linked: Linked }) {
  const demo = useDemoMode();
  const [page, setPage] = useState<{ of: Linked; shown: ReactNode } | null>(null);
  useEffect(() => {
    let on = true;
    const show = (shown: ReactNode) => {
      if (on) setPage({ of: linked, shown });
    };
    const { page: at } = linked;
    if ("coin" in at) {
      void Promise.all([import("@/features/perps/phone/PhonePerpPage"), import("@/features/perps/hooks").then((m) => m.warmPerpMarkets())]).then(([p, markets]) => {
        const market = markets.find((m) => m.coin === at.coin);
        if (market) show(<p.PhonePerpPage key={at.coin} market={market} inRoom onClose={nowhere} />);
      });
    } else {
      // As a row of the lists opens it (token/phone/usePhonePages).
      void Promise.all([import("@/components/token/phone/PhoneTokenPage"), import("@/components/launchpad/entryToTv2Token"), import("@/components/launchpad/terminalData")]).then(([p, convert, terminal]) => {
        const token = convert.entryToTv2Token({
          ...terminal.terminalEntryFromLaunch(at.launch, demo),
          ...(at.opts?.aggregated != null ? { isSigma: !at.opts.aggregated } : {}),
        });
        show(<p.PhoneTokenPage key={at.launch.mint} token={token} favoriteKey={at.opts?.favoriteKey} inRoom onClose={nowhere} />);
      });
    }
    return () => {
      on = false;
    };
  }, [linked, demo]);
  return page?.of === linked ? page.shown : null;
}
