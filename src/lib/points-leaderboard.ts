// Shared ranked points leaderboard — the single home of the
// "all users, scored + sorted" query that used to live inline in
// /leaderboard/page.tsx. Extracted (2026-07) because Max AI's
// router answers "who's on top?" from the same board; two copies
// of the scan would inevitably drift on tie-breaks or selects.
//
// Two exports, deliberately layered:
//   • fetchRankedLeaderboard — the RAW query (user scan +
//     computePointsForUsers + sort). No caching. Import this when
//     the caller owns its own cache window (Max's platform-data
//     module keeps a 45s in-process TTL cache) or from scripts
//     that run outside the Next runtime, where unstable_cache
//     isn't available.
//   • getRankedLeaderboard — the raw query wrapped in
//     unstable_cache(60s), same key + window the /leaderboard page
//     has always used ("Updates every minute" label). Pages /
//     route handlers should import this one.

import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import { computePointsForUsers } from "@/lib/points";
import { DEMO_MODE } from "@/lib/demoMode";
import { demoPointsLeaderboard } from "@/lib/mock-content";

export type RankedUser = {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  points: number;
};

/** The raw ranked scan — every user, scored via computePointsForUsers,
 *  sorted points desc with a stable username tie-break. Throws on DB
 *  failure; callers degrade (the page shows its banner, Max says he
 *  can't see the board right now). */
export async function fetchRankedLeaderboard(): Promise<RankedUser[]> {
  const allUsers = await prisma.user.findMany({
    select: {
      id: true,
      username: true,
      displayName: true,
      avatarUrl: true,
    },
  });
  const pointsMap = await computePointsForUsers(allUsers.map((u) => u.id));
  return mergeDemoLeaderboardRows(
    allUsers.map((u) => ({ ...u, points: pointsMap.get(u.id) ?? 0 }))
  );
}

/**
 * Merge the DEMO_MODE cohort into a real ranked scan, then sort.
 *
 * WHY THIS EXISTS AS A SHARED EXPORT. GET /api/points/leaderboard had this
 * logic inline while this module — which the /leaderboard PAGE and Max AI's
 * router both read — had none. So with the flag on, the docked board and the
 * API showed 22 rows and the full page showed 2. That is precisely the drift
 * this module's own header was extracted to prevent, so the merge lives here
 * once and the route imports it.
 *
 * Demo rows JOIN the array before the sort rather than being stapled on top,
 * so a real user who out-earns a persona genuinely outranks them. Real rows
 * win any handle collision — a persona is dropped if a real account already
 * holds that username, so a demo row can never shadow a real one.
 *
 * With the flag off this is the identity function plus the sort.
 */
export function mergeDemoLeaderboardRows(realRows: RankedUser[]): RankedUser[] {
  const realHandles = new Set(realRows.map((u) => u.username.toLowerCase()));
  const demoRows: RankedUser[] = DEMO_MODE
    ? demoPointsLeaderboard().filter(
        (d) => !realHandles.has(d.username.toLowerCase())
      )
    : [];
  return [...realRows, ...demoRows].sort(
    (a, b) => b.points - a.points || a.username.localeCompare(b.username)
  );
}

// Global leaderboard — identical for every viewer, so cache the
// all-users points scan for 60s instead of recomputing per request.
// Errors thrown inside aren't cached, so resilient fallbacks still
// work. (Same query + cache window the old /parlor page used; only
// the module moved.)
export const getRankedLeaderboard = unstable_cache(
  fetchRankedLeaderboard,
  ["leaderboard-ranked"],
  { revalidate: 60 }
);
