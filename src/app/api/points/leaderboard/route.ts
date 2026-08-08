// Top-N leaderboard + viewer's rank.
//
// The board is read from getRankedLeaderboard — the SAME 60s unstable_cache
// the /leaderboard page and the app layout's nav rank already share. This
// route used to inline the identical scan (every User row, then
// computePointsForUsers' ~10 engagement aggregates across it) and run it
// UNCACHED on every request, while DiamondLeaderboardPanel fetches this route
// on every mount — so opening the dock board cost a full O(users ×
// engagement rows) pass each time. Reading the shared cache costs one scan
// per 60s window across all three surfaces and leaves the payload identical.
//
// DEMO_MODE. This database has two real users, both on 0 points, so the
// board (the /leaderboard page AND its dock/modal twin
// DiamondLeaderboardPanel) reads as broken rather than empty. Behind the
// flag the shared persona cohort is MERGED IN — not substituted — by
// fetchRankedLeaderboard, so the viewer's own account still appears and
// still ranks honestly against the demo names. With the flag off that merge
// is a no-op and every figure on this route stays real.
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getRankedLeaderboard } from "@/lib/points-leaderboard";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const limit = Math.min(50, Number(url.searchParams.get("limit") ?? 20));
  const me = await getCurrentUser();

  // ONE implementation, shared with the /leaderboard PAGE, the layout's nav
  // counter and Max AI's router (src/lib/points-leaderboard.ts). The scan,
  // the sort and the DEMO_MODE merge all live there — this route used to
  // duplicate them, which is exactly why the docked board once showed 22 rows
  // while the full page showed 2.
  const ranked = await getRankedLeaderboard();

  const top = ranked.slice(0, limit);
  // Derive the viewer's position from the shared list rather than paying a
  // second scan — same trick the layout's diamond-rank counter uses. A miss
  // (-1 → rank 0) is only reachable for an account created inside the 60s
  // cache window; DiamondLeaderboardPanel already treats rank 0 as "unranked".
  const myIndex = me ? ranked.findIndex((u) => u.id === me.id) : -1;
  const myRank = me ? myIndex + 1 : null;
  const myPoints = me ? (myIndex >= 0 ? ranked[myIndex].points : 0) : null;

  return NextResponse.json({
    top,
    totalUsers: ranked.length,
    me: me
      ? {
          id: me.id,
          username: me.username,
          displayName: me.displayName,
          avatarUrl: me.avatarUrl,
          rank: myRank,
          points: myPoints,
        }
      : null,
  });
}
