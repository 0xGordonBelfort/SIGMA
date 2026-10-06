// The profile's tab table — the TYPE, the DEFAULT and the ordered list.
//
// ⚠️ THIS MODULE HAS NO "use client" DIRECTIVE, AND THAT IS THE POINT.
//
// These values live here rather than in ProfileTabs.tsx because the server
// component (page.tsx) needs the DEFAULT to resolve `?tab=`, and a VALUE
// imported from a "use client" module into a server component does not
// survive a production build: it resolves to a client-reference object, not
// the string. Dev never builds those proxies, so it works locally and throws
// in production — which is exactly what it did on beta 2026-10-06:
//
//   TypeError: ((intermediate value) ?? l.DEFAULT_PROFILE_TAB).toLowerCase
//   is not a function   at /profile/[username]/page.js
//
// Every profile render 500'd. Components cross that boundary fine (that is
// what the boundary is FOR) and types are erased, so only plain values need
// a neutral home like this one.

/** The five surfaces a profile switches between (founder 2026-10-06):
 *
 *    Positions   the live book — FIRST, and the default.
 *    Call Outs   conviction markets and calls on other people's trades.
 *    Posts       the timeline, pinned post included.
 *    Holdings    the archive: open AND closed positions.
 *    Launches    what this account has put through the launchpad.
 */
export type ProfileTab =
  | "positions"
  | "callouts"
  | "posts"
  | "holdings"
  | "launches";

/** The tab a bare /profile/<handle> URL lands on, and the one whose Link
 *  carries no ?tab= param. */
export const DEFAULT_PROFILE_TAB: ProfileTab = "positions";

/** Render order, left to right. */
export const PROFILE_TABS: { id: ProfileTab; label: string }[] = [
  { id: "positions", label: "Positions" },
  { id: "callouts", label: "Call Outs" },
  { id: "posts", label: "Posts" },
  { id: "holdings", label: "Holdings" },
  { id: "launches", label: "Launches" },
];
