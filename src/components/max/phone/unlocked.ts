// Whether Max's drawer opens for this account, for the places that can be opened from anywhere. The
// home page is told by its server page that MAXX AI is theirs; everything else asks the same question
// itself, once, the first time it is tapped: GET /api/me/connected-apps, the route the Connected Apps
// settings read, with getMaxAiAccess's own verdict (`unlocked`). An answer that cannot be read is
// "no": the offer, never the conversation.
//
// An account without MAXX AI that gave a model a wallet before gets the drawer as well: the money in
// it is theirs, and there is no other way to it. Talking to him is refused there by the server.

let verdict: Promise<boolean> | null = null;
/** Asked once for each page load. */
export function maxUnlocked(): Promise<boolean> {
  verdict ??= fetch("/api/me/connected-apps", { credentials: "same-origin", cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((j: { unlocked?: unknown; modelWallet?: unknown } | null) => j?.unlocked === true || j?.modelWallet === true)
    .catch(() => false);
  return verdict;
}

/** A development build's way to look at either side whatever the account is: `?maxOrb=offer` or
 *  `?maxOrb=chat` on the address. Null in every other build, and when the address does not ask. */
export function devOrbSide(): "offer" | "chat" | null {
  if (process.env.NODE_ENV !== "development") return null;
  const side = new URLSearchParams(window.location.search).get("maxOrb");
  return side === "offer" || side === "chat" ? side : null;
}
