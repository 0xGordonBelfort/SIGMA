// Max AI — real platform data fetchers.
//
// The keyword router (router.ts) used to answer "what's live /
// what's trending / who's on top" from hardcoded fixture arrays.
// These three fetchers replace them with the same queries the real
// surfaces run, narrowed to exactly what Max needs to SAY a thing:
//
//   • getLiveSpacesForMax      — mirrors /api/streams (status=LIVE,
//     newest first) with a tight select instead of the full
//     PUBLIC_USER_SELECT include.
//   • getTrendingLaunchesForMax — mirrors /api/terminal/board's
//     "trending" tab ordering (volume24hUsd desc, nulls last) over
//     LIVE/GRADUATED TokenLaunch rows. Numbers come straight off
//     the indexer aggregate columns — never fabricated.
//   • getLeaderboardForMax     — top slice of the SAME ranked scan
//     /leaderboard renders (fetchRankedLeaderboard in
//     lib/points-leaderboard.ts), so Max and the page can never
//     disagree about who's #1.
//
// Design rules:
//   1. HONEST EMPTINESS ≠ BLINDNESS — zero rows returns []. A DB
//      error returns null (logged server-side): the router phrases
//      [] as "nothing live right now" and null as "can't see the
//      board right now", never a made-up name and never a positive
//      claim about a state we couldn't observe.
//
//      ONE EXCEPTION, AND ONLY BEHIND THE CALLER'S `demo`. Every
//      fetcher takes a REQUIRED `demo` (the viewer's switch on the
//      private /api/max/chat; false on anything broadcast or persisted
//      — stage chat, @max mentions). When it is true AND the real query
//      came back genuinely empty, the live-spaces and trending fetchers
//      fall back to the SAME fixtures the surfaces themselves render
//      (MOCK_LIVE_SPACES / FAKE_SIGMA_LAUNCHES — see ./demoPlatformData),
//      and the leaderboard merges the demo cohort exactly as the
//      /leaderboard page does. The fallback is applied AFTER the cache
//      below, which holds REAL rows only — it is shared by every
//      request in the instance, so a fixture inside it would reach
//      viewers whose switch is off. A real row ALWAYS wins, a DB
//      failure still returns null (never a fixture), and with `demo`
//      false this module is byte-for-byte the honest fetcher it was.
//   2. Bounded — every query is take:MAX_ROWS (5) except the
//      leaderboard scan, which is the page's own cached-by-design
//      full scan sliced to 5.
//   3. TTL cache — router runs per chat message (stage chat +
//      copilot + mention paths), so a chat burst must not become a
//      Postgres burst. Module-scope Map, 45s window (same
//      shape as solUsdOracle's 60s price cache). The IN-FLIGHT
//      promise is cached, so concurrent misses share one query
//      instead of stampeding (the leaderboard load is a full-user
//      scan). Failed promises are evicted, so a recovered DB is
//      visible on the next message.
//
// NOTE: no `import "server-only"` here on purpose — the module
// already can't run client-side (it imports prisma), and keeping
// the marker off lets data-level proof scripts import the fetchers
// directly under tsx. router.ts stays the only Max module that
// client code could ever share types with.

import { prisma } from "@/lib/prisma";
import {
  fetchRankedLeaderboard,
  mergeDemoLeaderboardRows,
} from "@/lib/points-leaderboard";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import { demoLiveSpacesForMax, demoTrendingForMax } from "./demoPlatformData";

export type MaxLiveSpace = {
  /** Host handle, no leading @ (renderers add it). */
  host: string;
  title: string;
  /** Peak concurrent listeners observed — null until first sampled. */
  listeners: number | null;
};

export type MaxTrendingLaunch = {
  name: string;
  ticker: string;
  status: "LIVE" | "GRADUATED";
  /** USD figures from the indexer aggregates; null = not yet indexed. */
  priceUsd: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
};

export type MaxLeaderboardRow = {
  /** Username, no leading @. */
  username: string;
  points: number;
};

const MAX_ROWS = 5;
const CACHE_TTL_MS = 45_000;

// One entry per fetcher. The in-flight PROMISE is stored (as unknown,
// cast on the way out by the typed wrapper — the key is the only
// writer) and set synchronously on miss, so concurrent misses await
// the same load instead of each firing their own query.
const cache = new Map<string, { at: number; data: Promise<unknown> }>();

function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data as Promise<T>;
  const entry = { at: Date.now(), data: load() };
  cache.set(key, entry);
  // Evict failures so the next message retries — but only if OUR
  // entry is still the cached one (a later miss may have replaced it).
  entry.data.catch(() => {
    if (cache.get(key) === entry) cache.delete(key);
  });
  return entry.data as Promise<T>;
}

/** Top LIVE streams, newest first — title, host handle, peak
 *  listeners. One row per host (mirrors livePageData's bestByHost
 *  guard so Max never names a stale duplicate/ghost room that
 *  /streams hides). [] on none-live; null on DB failure (logged). */
export async function getLiveSpacesForMax(
  demo: boolean
): Promise<MaxLiveSpace[] | null> {
  try {
    const real = await cached("live-spaces", async () => {
      const streams = await prisma.stream.findMany({
        where: { status: "LIVE" },
        orderBy: { startedAt: "desc" },
        // Over-fetch so the per-host dedupe below doesn't under-fill.
        take: MAX_ROWS * 2,
        select: {
          title: true,
          peakListenerCount: true,
          creator: { select: { username: true } },
          // Slot-0 host is the display host everywhere else
          // (livePageData's toLiveCard: hosts[0]?.user ?? creator).
          hosts: {
            orderBy: { slot: "asc" },
            take: 1,
            select: { user: { select: { username: true } } },
          },
        },
      });
      // One card per host, newest wins (rows are startedAt desc) —
      // same shape as /streams' bestByHost, which exists precisely
      // because stale duplicate LIVE rows have slipped through
      // write-time enforcement before.
      const seenHosts = new Set<string>();
      const spaces: MaxLiveSpace[] = [];
      for (const s of streams) {
        const host = s.hosts[0]?.user.username ?? s.creator.username;
        if (seenHosts.has(host)) continue;
        seenHosts.add(host);
        spaces.push({ host, title: s.title, listeners: s.peakListenerCount });
        if (spaces.length === MAX_ROWS) break;
      }
      return spaces;
    });
    // Nothing live in the DB, caller in demo → speak the same rooms the
    // Live rail is showing. Outside the cache, per caller; a real LIVE row
    // always wins; [] with `demo` false.
    if (real.length === 0 && demo) return demoLiveSpacesForMax(demo);
    return real;
  } catch (err) {
    console.error("[max/platform-data] live spaces fetch failed:", err);
    return null;
  }
}

/** Top launches by 24h volume — the terminal board's "trending"
 *  ordering over LIVE/GRADUATED rows. [] on none; null on DB
 *  failure (logged). */
export async function getTrendingLaunchesForMax(
  demo: boolean
): Promise<MaxTrendingLaunch[] | null> {
  try {
    const real = await cached("trending-launches", async () => {
      const rows = await prisma.tokenLaunch.findMany({
        where: { status: { in: ["LIVE", "GRADUATED"] }, OR: [...ROBINHOOD_NETWORK_FILTER.OR] },
        orderBy: [
          { volume24hUsd: { sort: "desc", nulls: "last" } },
          { createdAt: "desc" },
        ],
        take: MAX_ROWS,
        select: {
          name: true,
          ticker: true,
          status: true,
          lastPriceUsd: true,
          marketCapUsd: true,
          volume24hUsd: true,
        },
      });
      return rows.map((r) => ({
        name: r.name,
        ticker: r.ticker,
        status: r.status as "LIVE" | "GRADUATED",
        priceUsd: r.lastPriceUsd ? Number(r.lastPriceUsd) : null,
        marketCapUsd: r.marketCapUsd ? Number(r.marketCapUsd) : null,
        volume24hUsd: r.volume24hUsd ? Number(r.volume24hUsd) : null,
      }));
    });
    // Indexer has nothing, caller in demo → speak the same board the
    // Terminal renders. Outside the cache, per caller; a real TokenLaunch
    // row always wins; [] with `demo` false.
    if (real.length === 0 && demo) return demoTrendingForMax(demo);
    return real;
  } catch (err) {
    console.error("[max/platform-data] trending launches fetch failed:", err);
    return null;
  }
}

/** Top of the real points leaderboard — same scan /leaderboard
 *  renders, sliced to 5. [] on empty board; null on DB failure
 *  (logged) — "can't see the board" is not "board is empty". */
export async function getLeaderboardForMax(
  demo: boolean
): Promise<MaxLeaderboardRow[] | null> {
  try {
    // The cache holds the REAL ranked scan; the demo cohort joins per
    // caller after it (the same merge the /leaderboard page applies), so
    // a persona never sits in an entry another request reads.
    const ranked = await cached("leaderboard", () => fetchRankedLeaderboard());
    return mergeDemoLeaderboardRows(ranked, demo)
      .slice(0, MAX_ROWS)
      .map((u) => ({ username: u.username, points: u.points }));
  } catch (err) {
    console.error("[max/platform-data] leaderboard fetch failed:", err);
    return null;
  }
}
