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
// Perps, Swap and Thesis Markets still open on the DEX page (/launchpad):
// two are its tabs, and Swap is a view that page holds in state. He means to
// take those one at a time ("we are going to edit those pages surgically one
// by one for this mobile layout").
//
// TWO ANNOUNCEMENTS, made by the bar before it navigates:
//   • DEX_VIEW_EVENT (detail: the DexView) for Perps, Swap and Thesis
//     Markets. LaunchpadPageLayout listens: it is what lets a tap on Swap
//     open that view without a round trip, and a tap on a tab close it.
//     Arriving from another page, the address does the same job (?tab=, and
//     ?swap=1 for Swap).
//   • DEX_HOME_EVENT for the DEX itself. FeedTabs listens: the homepage can
//     already be up on its Feed or Thesis surface (a sideways swipe moves
//     between them), where a push to /feed would change nothing. It goes
//     back to the landing surface and to the top.

export type DexView = "dex" | "perps" | "swap" | "thesis";

export const DEX_VIEW_EVENT = "sigma:dex-view";

export const DEX_HOME_EVENT = "sigma:dex-home";
