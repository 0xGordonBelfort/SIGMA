// ON A PHONE THE DEX IS THE HOMEPAGE, and Swap with the pools is a page of its own (dexView.ts).
// The boards, the Swap view and the pools of /launchpad are the desktop's, and so are the ticket
// their rows open and its one-press buttons. So every way into them leads a phone to its own page.
//
// Read by the page on the server, for a browser that calls itself a phone's, and by its layout,
// for any window that turns out to be as narrow as one.

import { PRESALES_SURFACED } from "@/lib/launchpad/presaleSurface";

export const DEX_ON_PHONE = "/feed";

/** The tabs of /launchpad that a phone opens there ("predictions": how older links say Thesis). */
const STAYS = ["creator", "thesis", "predictions", "perps", ...(PRESALES_SURFACED ? ["presale"] : [])];

/** The phone's own page for an address of /launchpad. Null where /launchpad has something for a
 *  phone itself: a coin's link, a shared market, a perp, the creators' hub, a way to create. */
export function phoneDexPage(asked: { get(name: string): string | null | undefined }): string | null {
  const pool = asked.get("liquidityPool");
  if (pool) return `/swap?pool=${encodeURIComponent(pool)}`;
  if (asked.get("swap") === "1") return "/swap?tab=swap";
  if (asked.get("v2") || asked.get("token") || asked.get("create")) return null;
  const tab = asked.get("tab") ?? "";
  return STAYS.includes(tab) ? null : DEX_ON_PHONE;
}
