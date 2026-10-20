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
// THE DEMO SWITCH. This database has two real users, both on 0 points, so the
// board (the /leaderboard page AND its dock/modal twin
// DiamondLeaderboardPanel) reads as broken rather than empty. With the
// viewer's demo switch on, the shared persona cohort is MERGED IN — not
// substituted — by mergeDemoLeaderboardRows, per request and after the cached
// read, so the viewer's own account still appears and still ranks honestly
// against the demo names. With it off that merge is a no-op and every figure
// on this route stays real.
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
import {
  getRankedLeaderboard,
  mergeDemoLeaderboardRows,
} from "@/lib/points-leaderboard";

export async function GET(req: Request) {
  const url = new URL(req.url);
  // ── CLAMP BOTH ENDS: THE CAP IS APPLIED BY `slice`, NOT BY PRISMA ──
  // `Math.min(50, Number(x))` bounds the value from above only, and the result
  // goes to `ranked.slice(0, limit)` over a list that holds EVERY user. Two
  // reachable outcomes, both measured against the live route:
  //   ?limit=-1   -> Math.min gives -1, and slice(0, -1) means "all but the
  //                  last" — 22 of 23 rows, so the 50-row cap is defeated by
  //                  a single unauthenticated request.
  //   ?limit=abc  -> NaN, and slice(0, NaN) is [] — an empty board served
  //                  with a populated totalUsers, i.e. a blank leaderboard
  //                  rather than an error.
  //
  // Deliberately NOT the comment the sibling routes carry. Theirs explains a
  // NaN reaching Prisma `take` as a client-triggerable 500 — there is no
  // Prisma take on this path and no 500; the mechanism here is entirely
  // Array.prototype.slice's negative `end`. Pasting that rationale would have
  // shipped a description of a mechanism this file does not have.
  //
  // Cap stays 50: the only consumer is DiamondLeaderboardPanel, which requests
  // limit=25 and renders "Top 25", so anything below that would silently
  // truncate its own header. Ordering is safe for slice — getRankedLeaderboard
  // returns points DESC with a username tie-break, so slice(0, n) really is
  // the top n.
  const rawLimit = Number(url.searchParams.get("limit") ?? 20);
  const limit = Math.min(
    50,
    Math.max(1, Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 20)
  );
  const me = await getCurrentUser();

  // ONE implementation, shared with the /leaderboard PAGE, the layout's nav
  // counter and Max AI's router (src/lib/points-leaderboard.ts). The scan,
  // the sort and the demo merge all live there — this route used to
  // duplicate them, which is exactly why the docked board once showed 22 rows
  // while the full page showed 2. The cache holds real rows only; the merge
  // follows this viewer's switch, so top / myRank / myPoints all come from
  // the merged list.
  const ranked = mergeDemoLeaderboardRows(
    await getRankedLeaderboard(),
    await getDemoMode()
  );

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
