"use client";

// HandleBadges — a user's affiliate / Δ badges right after their @handle,
// backed by ONE cached probe per handle (founder 2026-08-23: badges ride
// EVERY @handle across the semi-expanded modals and their drawers).
// Lives in the NEUTRAL org module so any surface — dock, launchpad,
// profile modals, shared rails — can mount it without importing the dock
// megafile (DockSemiExpanded re-exports these for its existing callers).

import { useEffect, useState } from "react";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { DEMO_MODE } from "@/lib/demoMode";

/* Module-level probe cache (founder 2026-08-23 badge round): the badge
   suffix now rides EVERY @handle row across the semi modals' tabs and
   drawers, so the same handle can mount dozens of probes per session.
   One fetch per handle, shared by every mount; in-flight requests are
   deduped. The demo seeding is deterministic per handle, so caching it
   is loss-free. */
const badgeProbeCache = new Map<
  string,
  { badges: UserBadge[]; fixture: boolean } | null
>();
const badgeProbeInflight = new Map<
  string,
  Promise<{ badges: UserBadge[]; fixture: boolean } | null>
>();

export function useCreatorBadgesProbe(handleIn: string | null | undefined) {
  const [creatorBadges, setCreatorBadges] = useState<{
    badges: UserBadge[];
    fixture: boolean;
  } | null>(() =>
    handleIn != null ? badgeProbeCache.get(handleIn) ?? null : null
  );
  useEffect(() => {
    const handle = handleIn ?? null;
    if (!handle) {
      setCreatorBadges(null);
      return;
    }
    if (badgeProbeCache.has(handle)) {
      setCreatorBadges(badgeProbeCache.get(handle) ?? null);
      return;
    }
    let cancelled = false;
    const inflight =
      badgeProbeInflight.get(handle) ??
      (() => {
        const p = probeBadges(handle).then((result) => {
          badgeProbeCache.set(handle, result);
          badgeProbeInflight.delete(handle);
          return result;
        });
        badgeProbeInflight.set(handle, p);
        return p;
      })();
    void inflight.then((result) => {
      if (!cancelled) setCreatorBadges(result);
    });
    return () => {
      cancelled = true;
    };
  }, [handleIn]);
  return creatorBadges;
}

/** The probe body — one fetch per handle (see the cache above). */
async function probeBadges(
  handle: string
): Promise<{ badges: UserBadge[]; fixture: boolean } | null> {
  try {
    const res = await fetch(`/api/users/${encodeURIComponent(handle)}/badges`);
    if (res.ok) {
      const { badges } = (await res.json()) as { badges?: UserBadge[] };
      return { badges: badges ?? [], fixture: false };
    }
    if (res.status === 404 && DEMO_MODE) {
      const seed = [...handle].reduce((a, ch) => a + ch.charCodeAt(0), 0);
      const badges: UserBadge[] = [];
      if (seed % 5 === 0)
        badges.push({
          kind: "ORG",
          orgSlug: "_demo_org",
          orgName: "Sigma Labs",
          badgeUrl: null,
          goldCheck: true,
        });
      if (seed % 2 === 0)
        badges.push({
          kind: "GREEN_MATRIX",
          orgSlug: "_matrix",
          orgName: "Matrix subscriber",
          badgeUrl: null,
        });
      // Δ always AFTER the check badges (founder 2026-08-19) — BadgeRow
      // canonicalizes anyway, but the seed shouldn't contradict it.
      if (seed % 3 === 0)
        badges.push({
          kind: "DELTA",
          orgSlug: "_demo_org",
          orgName: "Sigma Labs",
          badgeUrl: null,
        });
      return { badges, fixture: true };
    }
    return { badges: [], fixture: false };
  } catch {
    return null;
  }
}

/** A user's affiliate / Δ badges right after their @handle — the shared
 *  probe above (cached per handle). Renders nothing when there are none.
 *  Founder 2026-08-23: rides EVERY @handle across the three semi modals. */
export function HandleBadges({
  handle,
  size = 12,
}: {
  handle: string | null | undefined;
  size?: number;
}) {
  const probe = useCreatorBadgesProbe(handle ?? null);
  if (!probe || probe.badges.length === 0) return null;
  return <BadgeRow badges={probe.badges} size={size} />;
}
