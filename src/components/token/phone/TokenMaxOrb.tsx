"use client";

// The Max AI orb in the token page's top right corner.
//
// Founder 2026-12-23: "on the trading page, in the top right corner let's put
// the max AI orb there. Whatever is there now just move it slightly to the
// left just enough to make room for the orb." (The three tools moved left by
// the orb and its gap; phoneToken.module.css.)
//
// It is the homepage's orb, and opens what that one opens
// (feed/home/HomeBalanceHeader has the rule and his words): Max's drawer for an
// account Max AI is open to, the $49 a month offer for everyone else. The drawer
// is told what is on the screen behind it, so that "buy fifty of this" has a this.
//
// The one difference is how it learns which. The homepage is told by its
// server page. This page can open from anywhere, so it asks for itself, the
// first time the orb is tapped (max/phone/unlocked).
//
// A development build can look at either side whatever the account is, as on
// the homepage: ?maxOrb=offer or ?maxOrb=chat on the address.

import { useCallback, useState } from "react";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { MaxSubscribeDrawer } from "@/components/feed/home/MaxSubscribeDrawer";
import { MaxOrb } from "@/components/max/MaxOrb";
import { devOrbSide, maxUnlocked } from "@/components/max/phone/unlocked";
import type { Looking } from "@/lib/max/agent/types";
import s from "./phoneToken.module.css";

const maxSurface = warmableLazy(
  () => import("@/components/max/phone/MaxDrawer"),
  (m) => m.MaxDrawer
);
const MaxDrawer = maxSurface.Component;

export function TokenMaxOrb({ looking }: { /** The coin this page is about. */ looking?: Looking }) {
  const [maxOpen, setMaxOpen] = useState(false);
  const [offerOpen, setOfferOpen] = useState(false);
  const open = useCallback(async () => {
    const side = devOrbSide() ?? ((await maxUnlocked()) ? "chat" : "offer");
    if (side === "chat") setMaxOpen(true);
    else setOfferOpen(true);
  }, []);
  const closeMax = useCallback(() => setMaxOpen(false), []);
  const closeOffer = useCallback(() => setOfferOpen(false), []);

  return (
    <>
      <button type="button" className={s.orb} aria-label="Open Maxx AI" aria-haspopup="dialog" onPointerDown={() => void maxSurface.warm()} onClick={() => void open()}>
        <MaxOrb size={34} breathing className="pointer-events-none" />
      </button>
      {maxOpen ? <MaxDrawer looking={looking} onClose={closeMax} /> : null}
      {offerOpen ? <MaxSubscribeDrawer onClose={closeOffer} /> : null}
    </>
  );
}
