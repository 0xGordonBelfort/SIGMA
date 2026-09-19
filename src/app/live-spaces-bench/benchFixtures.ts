// Bench fixtures for /live-spaces-bench.
//
// INVENTED DATA — supplied DIRECTLY as props to the real room by a route that
// `notFound()`s outside `next dev` (see page.tsx). This is the same seam
// /preview uses for its columns: fixtures never travel through the global
// NEXT_PUBLIC_DEMO_MODE flag, which stays at 0. Nothing in this file is
// imported by any production surface — the only importers are the bench page
// and the bench client, both of which live under the dev-only route.

import type { UserBadge } from "@/components/org/BadgeIcon";
import type { PreviewCurrentUser } from "@/components/liveroom/NewLiveRoomPreview";

/** Gold check + Δ — the same pair the room's own mock profiles carry, so the
 *  bench host renders with the badge row the design expects. */
const BENCH_BADGES: UserBadge[] = [
  { orgSlug: "sigma", orgName: "Sigma", badgeUrl: null, goldCheck: true },
  { kind: "DELTA", orgSlug: "sigma", orgName: "Sigma", badgeUrl: null },
];

/** Stand-in for the signed-in viewer when the bench is opened without a
 *  session (the normal case on a no-auth dev route). */
export const BENCH_HOST: PreviewCurrentUser = {
  id: "bench-viewer",
  username: "maxgains",
  displayName: "Max",
  avatarUrl: null,
  badges: BENCH_BADGES,
};

/** Copy for the two embedded mounts. `viewerIsHost` is the ONLY thing that
 *  separates them — that is the room's real host predicate. */
export const BENCH_OWN_ROOM_TITLE = "Sigma Live — The Social Σxchange";
export const BENCH_JOINED_ROOM_TITLE = "Trenches Roundtable — Fair Launch Hour";

/** Listener counts shown in the top bar for each mount. */
export const BENCH_OWN_ROOM_LISTENERS = 1284;
export const BENCH_JOINED_ROOM_LISTENERS = 863;

/** The handle of the OTHER person hosting the joined room. Must never equal
 *  the viewer's own handle, or the room's id/handle match would promote the
 *  viewer to host and the audience views would silently become host views. */
export function joinedRoomHostUsername(viewerUsername: string): string {
  return viewerUsername.toLowerCase() === "aurelia" ? "aurelia_live" : "aurelia";
}
