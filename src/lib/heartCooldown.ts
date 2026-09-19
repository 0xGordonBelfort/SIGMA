// heartCooldown — the app-standard "one diamond per subject per hour"
// window, in one shared place.
//
// WHY THIS EXISTS
// ---------------
// The points engine (src/lib/points.ts) is DERIVED, not incremental: the
// liker earns from `like.count({ where: { userId } })` and the author from
// the likes-RECEIVED aggregate, both reading the SAME single Like row that
// POST /api/posts/[id]/like upserts. Prediction markets work the same way
// (one MarketEngagement row per user+subject+kind, symmetric increment /
// decrement on the cached counter). So un-reacting and re-reacting mints
// NOTHING new server-side — the totals are already idempotent.
//
// What was NOT idempotent is the CLIENT reward: every fresh
// not-reacted → reacted transition replayed the DiamondRewards flyer and
// bumped the footer PTS bonus, so unlike + re-like drifted the on-screen
// balance ABOVE what the server reports on refresh. That drift is the
// double-reward this module stops.
//
// CONVENTION (not a new one — the platform's existing one)
// --------------------------------------------------------
// `sigma:heart:<...>` in localStorage holding the last AWARD time as epoch
// ms, with a 60-minute window. Already used by useCardEngagement
// (sigma:heart:<mint>), BountyCard (sigma:heart:bounty:<id>),
// LiveCardReactions, TerminalTokenRow, CommunitiesView, useCollectionHeart,
// and enforced SERVER-side on the same window by /api/cue-hearts and
// /api/bagwork/bounties/[id]/heart. CueCardAvatar exports the identical
// constant for the star/heart chips; this module is the home for the
// surfaces that had no gate at all (timeline posts, market engagement
// rows) so no fourth hard-coded copy is introduced.
//
// ⚠️ SCOPE LIMITATION — READ BEFORE TRUSTING THIS
// -----------------------------------------------
// localStorage is per-BROWSER, not per-USER, and the database is frozen so
// no server-side stamp can be added for these two surfaces. `viewerId`
// below narrows the key so switching accounts IN THE SAME BROWSER does not
// share a window, but the SAME account in a different browser / profile /
// incognito still gets a fresh one. This is a client-side drift guard, not
// an anti-abuse guarantee. The real guarantee is the derived points engine,
// which already refuses to pay twice for one row.

/** One hour — the app-standard heart window. Identical value to the copies
 *  in /api/cue-hearts, /api/bagwork/bounties/[id]/heart, useCardEngagement
 *  and CueCardAvatar. */
export const HEART_COOLDOWN_MS = 60 * 60 * 1000;

/**
 * Build the localStorage key for a heart reward window.
 *
 * @param kind     Subject family — "post", "market", … Keeps the post and
 *                 market namespaces from colliding on a shared id, the same
 *                 way BountyCard namespaces `sigma:heart:bounty:<id>`.
 * @param id       Subject id (post id / market id).
 * @param viewerId Current viewer's User.id when the surface knows it.
 *                 Omitted / null (signed out, or a surface with no session)
 *                 → the unscoped key, which is what every pre-existing
 *                 sigma:heart:* caller already uses. IMPORTANT: a given
 *                 subject must be keyed CONSISTENTLY across every surface
 *                 that can reward it, or the window won't hold between
 *                 them.
 */
export function heartRewardKey(
  kind: string,
  id: string,
  viewerId?: string | null
): string {
  return viewerId
    ? `sigma:heart:${kind}:${viewerId}:${id}`
    : `sigma:heart:${kind}:${id}`;
}

/**
 * THE key for a LIVE SPACE's heart window — one per space, shared by every
 * surface that can heart it.
 *
 * ⚠️ IT IS DELIBERATELY UNPREFIXED (`sigma:heart:<spaceId>`, i.e. NOT
 * heartRewardKey("market", id)). Live Spaces already had a window before the
 * timeline row existed: the grid card, the top-bar drawer bubble and the
 * Docking Station module all stamp the bare cue key via CueCardAvatar's
 * onCooldown/stamp. When the Discover slot moved its metrics onto
 * MarketEngagementRow (2026-08-04) that row keyed the SAME space under
 * `sigma:heart:market:<spaceId>` instead, so localStorage held two independent
 * windows and one space could pay the reward twice inside the hour. Converging
 * on the pre-existing key (rather than migrating four surfaces onto a new one)
 * keeps every already-stamped window valid.
 *
 * Space ids are opaque room ids (`ls_…`), so they cannot collide with the
 * mints useCardEngagement stamps under the same unprefixed shape.
 */
export function spaceHeartKey(spaceId: string): string {
  return `sigma:heart:${spaceId}`;
}

/** Cross-mount sync for a live-space heart: `detail` is the space id.
 *  The grid / dock / drawer cards listen so a space hearted from the timeline
 *  row instantly reads as hearted on the other mounts too, instead of only
 *  after a reload. Purely presentational — the reward gate is the stamp. */
export const SPACE_HEART_EVENT = "sigma:space-heart";

/** True while a reward for `key` was already paid inside the window.
 *  SSR / disabled-storage / corrupt value → false ("no cooldown"), so a
 *  broken stamp can never silently withhold a reward forever. */
export function heartRewardOnCooldown(key: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return false;
    const t = Number(raw);
    if (!Number.isFinite(t)) return false;
    const elapsed = Date.now() - t;
    // Negative elapsed = a future stamp (clock change / tampering) — treat
    // it as corrupt rather than locking the reward out for hours.
    if (elapsed < 0) return false;
    return elapsed < HEART_COOLDOWN_MS;
  } catch {
    return false;
  }
}

/** Record that a reward was just paid for `key`. */
export function stampHeartReward(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, String(Date.now()));
  } catch {
    /* storage unavailable (private mode / quota) — the FX simply stays
       ungated on this surface, which is today's behavior. */
  }
}

/**
 * Claim the reward for `key`: returns true and opens a fresh window when
 * nothing was paid in the last hour, false when it is still cooling down.
 *
 * Call this at the LAST possible moment — after every other guard (the
 * `!wasLiked` transition check, the presence of the rewards bus and a
 * measurable heart rect) — so the window is never burned on a tap that
 * would not have animated anyway.
 *
 * NOTE ON FAILED WRITES: the stamp is deliberately NOT cleared when the
 * subsequent POST is rejected. The flyer already flew and the footer bonus
 * was already added client-side; neither can be un-fired, so the stamp
 * correctly records "a reward was already shown for this subject".
 */
export function claimHeartReward(key: string): boolean {
  if (heartRewardOnCooldown(key)) return false;
  stampHeartReward(key);
  return true;
}
