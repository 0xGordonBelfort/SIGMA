"use client";

// The Max AI orb in the token page's top right corner.
//
// Founder 2026-12-23: "on the trading page, in the top right corner let's put
// the max AI orb there. Whatever is there now just move it slightly to the
// left just enough to make room for the orb." (The three tools moved left by
// the orb and its gap; phoneToken.module.css.)
//
// It is the homepage's orb, and opens what that one opens
// (feed/home/HomeBalanceHeader has the rule and his words): the Max
// conversation for an account Max AI is open to, the $49 a month offer for
// everyone else.
//
// The one difference is how it learns which. The homepage is told by its
// server page. This page can open from anywhere, so it asks the same question
// itself, once, the first time the orb is tapped: GET /api/me/connected-apps,
// the route the Connected Apps settings page reads, which answers with the
// same getMaxAiAccess verdict (`unlocked`). An answer that cannot be read is
// "no": the offer, never the conversation.
//
// A development build can look at either side whatever the account is, as on
// the homepage: ?maxOrb=offer or ?maxOrb=chat on the address.

import { useCallback, useState } from "react";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { MaxSubscribeDrawer } from "@/components/feed/home/MaxSubscribeDrawer";
import { MaxOrb } from "@/components/max/MaxOrb";
import s from "./phoneToken.module.css";

const maxSurface = warmableLazy(
  () => import("@/components/max/MaxAIModal"),
  (m) => m.MaxAIModal
);
const MaxAIModal = maxSurface.Component;

function devOrbSide(): "offer" | "chat" | null {
  if (process.env.NODE_ENV !== "development") return null;
  const side = new URLSearchParams(window.location.search).get("maxOrb");
  return side === "offer" || side === "chat" ? side : null;
}

let verdict: Promise<boolean> | null = null;
/** Whether Max AI is open to this account. Asked once for each page load. */
function maxUnlocked(): Promise<boolean> {
  verdict ??= fetch("/api/me/connected-apps", { credentials: "same-origin", cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((j: { unlocked?: unknown } | null) => j?.unlocked === true)
    .catch(() => false);
  return verdict;
}

export function TokenMaxOrb() {
  const [maxOpen, setMaxOpen] = useState(false);
  const [offerOpen, setOfferOpen] = useState(false);
  const open = useCallback(async () => {
    const side = devOrbSide() ?? ((await maxUnlocked()) ? "chat" : "offer");
    if (side === "chat") setMaxOpen(true);
    else setOfferOpen(true);
  }, []);
  const closeOffer = useCallback(() => setOfferOpen(false), []);

  return (
    <>
      <button type="button" className={s.orb} aria-label="Open Max AI" aria-haspopup="dialog" onClick={() => void open()}>
        <MaxOrb size={34} breathing className="pointer-events-none" />
      </button>
      {maxOpen ? <MaxAIModal open onClose={() => setMaxOpen(false)} /> : null}
      {offerOpen ? <MaxSubscribeDrawer onClose={closeOffer} /> : null}
    </>
  );
}
