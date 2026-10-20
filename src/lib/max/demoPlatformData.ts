// Max AI — demo platform data (the viewer's demo switch).
//
// platform-data.ts reads the live tables and, by design, returns [] rather
// than ever inventing a name ("Callers can't get a fixture out of this module
// by construction"). That rule is right in production and wrong in a demo:
// with a frozen, empty database Max answers "no live rooms right now" and
// "board's empty" while the Terminal beside him is full of $WIF and $BONK and
// the Live rail is full of rooms. Max reading a different world than the rest
// of the app is worse than Max being quiet.
//
// So this module supplies the SAME fixtures the surfaces themselves render:
//   • live spaces  → MOCK_LIVE_SPACES (mock-content.ts)
//   • trending     → FAKE_SIGMA_LAUNCHES (the Terminal's board)
//   • leaderboard  → handled upstream: getLeaderboardForMax applies
//                    mergeDemoLeaderboardRows(rows, demo), the same merge the
//                    /leaderboard page runs. Exposed here too for CLIENT
//                    surfaces (the seeded Max thread), which can't import
//                    prisma.
//
// Everything returns [] when `demo` is false, and platform-data only ever
// consults these when the real query came back genuinely EMPTY — a live row
// always wins — and only OUTSIDE its shared cache, per caller. With `demo`
// false, platform-data is the honest fetcher.
//
// CLIENT-SAFE: no prisma, no server-only imports. The three row types are
// redeclared structurally rather than imported from platform-data (the same
// house pattern mock-content uses for MockLeaderboardRow) so a client bundle
// never reaches into a module that imports the DB client.

import { MOCK_LIVE_SPACES, demoPointsLeaderboard } from "@/lib/mock-content";
import { FAKE_SIGMA_LAUNCHES } from "@/components/launchpad/fakeLaunches";

/** Structural mirror of platform-data's MaxLiveSpace. */
export interface DemoMaxLiveSpace {
  host: string;
  title: string;
  listeners: number | null;
}

/** Structural mirror of platform-data's MaxTrendingLaunch. */
export interface DemoMaxTrendingLaunch {
  name: string;
  ticker: string;
  status: "LIVE" | "GRADUATED";
  priceUsd: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
}

/** Structural mirror of platform-data's MaxLeaderboardRow. */
export interface DemoMaxLeaderboardRow {
  username: string;
  points: number;
}

const MAX_ROWS = 5;

/**
 * The rooms the Live rail is showing, in the shape the router lists them.
 * One row per host (the same dedupe the real fetcher applies), newest first.
 *
 * [] unless demo.
 */
export function demoLiveSpacesForMax(demo: boolean): DemoMaxLiveSpace[] {
  if (!demo) return [];
  const seen = new Set<string>();
  const out: DemoMaxLiveSpace[] = [];
  const rows = MOCK_LIVE_SPACES.slice().sort(
    (a, b) => Date.parse(b.startedAt ?? "") - Date.parse(a.startedAt ?? "")
  );
  for (const s of rows) {
    const host = s.hosts[0]?.username ?? s.creator.username;
    if (seen.has(host)) continue;
    seen.add(host);
    out.push({ host, title: s.title, listeners: s.listenerEstimate ?? null });
    if (out.length === MAX_ROWS) break;
  }
  return out;
}

/**
 * The Terminal's board, top 5 by 24h volume — same ordering the real fetcher
 * uses (volume desc), same rows the cue-card grid renders, so a market cap Max
 * quotes is the market cap on the card. Presale rows are excluded: they have
 * no price or volume yet, which is exactly why the real query filters to
 * LIVE/GRADUATED.
 *
 * [] unless demo.
 */
export function demoTrendingForMax(demo: boolean): DemoMaxTrendingLaunch[] {
  if (!demo) return [];
  return FAKE_SIGMA_LAUNCHES.filter(
    (l) => l.phase === "live" || l.phase === "graduated"
  )
    .slice()
    .sort((a, b) => b.volumeUsd24h - a.volumeUsd24h)
    .slice(0, MAX_ROWS)
    .map((l) => ({
      name: l.name,
      ticker: l.ticker,
      status: (l.phase === "graduated" ? "GRADUATED" : "LIVE") as
        | "LIVE"
        | "GRADUATED",
      priceUsd: l.priceUsd > 0 ? l.priceUsd : null,
      marketCapUsd: l.marketCapUsd > 0 ? l.marketCapUsd : null,
      volume24hUsd: l.volumeUsd24h > 0 ? l.volumeUsd24h : null,
    }));
}

/**
 * Top of the demo points cohort, sorted with the SAME comparator
 * mergeDemoLeaderboardRows applies (points desc, username asc) — so this and
 * the real /leaderboard page can't disagree about who is #1.
 *
 * Server code should keep calling getLeaderboardForMax (it merges this cohort
 * with any real rows under the caller's `demo`). This exists for the
 * client-side seeded thread, which cannot import prisma.
 *
 * [] unless demo.
 */
export function demoLeaderboardForMax(demo: boolean, limit = MAX_ROWS): DemoMaxLeaderboardRow[] {
  if (!demo) return [];
  return demoPointsLeaderboard(demo)
    .slice()
    .sort((a, b) => b.points - a.points || a.username.localeCompare(b.username))
    .slice(0, limit)
    .map((r) => ({ username: r.username, points: r.points }));
}
