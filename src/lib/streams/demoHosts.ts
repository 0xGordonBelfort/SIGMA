// demoHosts — ONE identity for a demo live-space host, everywhere.
//
// THE PROBLEM THIS SOLVES. Two fixture files describe the same people. The
// shared live-space fixture (src/lib/fake-live-spaces.ts) writes canonical
// @handles — @shippingdaily, @junodelta, @ariascout, @kirawave, @ashbuilds,
// @nightcap — but gives them its OWN user ids and its own avatar seeds
// ("maya-avatar"), while the canonical cohort (src/lib/mock-content.ts)
// gives the same handles different ids and different seeds ("test-maya").
// Lorem Picsum returns a different photograph per seed, so @shippingdaily
// wore one face on the Live page and a different face on the feed, the
// leaderboard and her own profile. Same handle, two people.
//
// Every demo live surface now resolves its host through this one function:
// the /streams assembler (lib/streams/livePageData.ts), the live-spaces
// endpoint that feeds the dock module and the /feed Live tab
// (app/api/streams/live/route.ts), and the feed's own live rail
// (lib/feed/scoring.ts). Same handle ⇒ same id, same face, same display
// name, same badges.
//
// NOT GATED, DELIBERATELY. This is a pure lookup over data that already
// exists — it invents nothing and adds nobody. Called with a handle that is
// in neither cohort it hands back exactly what the caller passed in. The
// FIXTURES that decide whether any of these people appear at all stay behind
// DEMO_MODE at their own call sites; a resolver that returned different
// answers with the flag off would only make the real path harder to reason
// about.

import { EXTRA_AUDIENCE, getPersonaByHandle } from "@/lib/mock-content";
import type { UserBadge } from "@/components/org/BadgeIcon";

export interface DemoHostIdentity {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  badges?: UserBadge[];
}

/**
 * Canonical identity for a demo host @handle.
 *
 * Resolution order: hero PERSONA → audience extra → the caller's own
 * fallback. The fallback's avatar defaults to a deterministic handle-keyed
 * stand-in so a demo row never renders as a bare initial tile, and so the
 * same non-cohort handle (a token creator, say) wears one face on the Live
 * page and in the Live Spaces drawer, which derives its own fallback from
 * the identical seed.
 */
export function canonicalDemoHost(
  username: string,
  fallback?: {
    id?: string | null;
    displayName?: string | null;
    avatarUrl?: string | null;
    badges?: UserBadge[] | null;
  }
): DemoHostIdentity {
  const p = getPersonaByHandle(username);
  if (p) {
    return {
      id: p.id,
      username: p.username,
      displayName: p.displayName,
      avatarUrl: p.avatarUrl,
      badges: p.badges,
    };
  }
  const a = EXTRA_AUDIENCE.find((x) => x.username === username);
  if (a) {
    return {
      id: a.id,
      username: a.username,
      displayName: a.displayName,
      avatarUrl: a.avatarUrl,
      badges: a.badges,
    };
  }
  return {
    id: fallback?.id ?? `__demo_host_${username}__`,
    username,
    displayName:
      fallback?.displayName ??
      username.charAt(0).toUpperCase() + username.slice(1),
    avatarUrl:
      fallback?.avatarUrl ??
      `https://picsum.photos/seed/sigma-host-${username}/200/200`,
    badges: fallback?.badges ?? undefined,
  };
}
