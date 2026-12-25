// The trading surfaces the phone's bottom bar opens from its Sigma button
// (founder, 2026-12-22): DEX, Perps, Swap and Thesis Markets.
//
// ON A PHONE, THE DEX IS THE HOMEPAGE. Founder, 2026-12-22 (late), after
// tapping the Sigma button on his phone and landing on the desktop DEX page:
// "When I tap the sigma logo button on the bottom left it breaks the layout.
// That first landing page we have been working on is the Dex page itself."
// So the bar's DEX door is /feed, the phone homepage (its balance, banners
// and token board: feed/home/), and no longer /launchpad?tab=dex, which has
// no phone layout.
//
// SO ARE PERPS AND THESIS MARKETS, on that page's Perps and Thesis tabs
// (features/perps/phone, its drawings approved 2026-12-24; feed/home/
// ThesisBoard, the founder's order of 2026-12-25).
//
// Swap still opens on the DEX page (/launchpad), a view that page holds in
// state. The founder takes these pages one at a time ("we are going to edit
// those pages surgically one by one for this mobile layout").
//
// THREE ANNOUNCEMENTS, made by the bar before it navigates:
//   • DEX_VIEW_EVENT (detail: the DexView) for Swap. LaunchpadPageLayout
//     listens: it is what lets a tap on Swap open that view without a round
//     trip, and a tap on a tab close it. Arriving from another page, the
//     address does the same job (?tab=, and ?swap=1 for Swap).
//   • DEX_HOME_EVENT for the other three. FeedTabs listens: the homepage can
//     already be up on its Feed or Thesis surface (a sideways swipe moves
//     between them), where a push to /feed would change nothing. It goes back to
//     the landing surface and to the top.
//   • HOME_VIEW_EVENT (detail: the list) says which of the homepage's lists
//     was asked for. HomeBoard listens; one that is not up yet opens on the
//     list kept here for it (askHomeView).

export type DexView = "dex" | "perps" | "swap" | "thesis";

export const DEX_VIEW_EVENT = "sigma:dex-view";

export const DEX_HOME_EVENT = "sigma:dex-home";

/** The homepage's open list, as the device keeps it. A `sigma:` key, so the
 *  sign-out sweep (clearUserLocalState) takes it with the rest. */
export const HOME_VIEW_KEY = "sigma:home:view";
export const HOME_VIEW_EVENT = "sigma:home-view";

/** The homepage, on the list a door stands for. The DEX is its token lists: it
 *  leaves Perps and Thesis, and changes nothing when neither was open. */
export function askHomeView(door: "dex" | "perps" | "thesis"): void {
  let kept: string | null = null;
  try {
    kept = window.localStorage.getItem(HOME_VIEW_KEY);
  } catch {
    // Storage blocked: only a homepage that is already up hears it.
  }
  if (door === "dex" && kept !== null && kept !== "perps" && kept !== "thesis") return;
  const view = door === "dex" ? "tokens" : door;
  try {
    window.localStorage.setItem(HOME_VIEW_KEY, view);
  } catch {
    // As above.
  }
  window.dispatchEvent(new CustomEvent(HOME_VIEW_EVENT, { detail: view }));
}
