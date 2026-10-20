import "server-only";

// Bag Work — Top Earners leaderboard.
//
// Two-layer export (raw fetch + 60s unstable_cache) exactly like
// src/lib/points-leaderboard.ts. Ranks users by REDEEMED bounty claims.
// No FX oracle is assumed: we rank by number of bounties completed (then by
// SOL earned, then USDC) and display each currency total separately rather
// than inventing a blended dollar value.
//
// The caches hold REAL rows only. Each public reader takes the viewer's
// `demo` and applies the demo fallback AFTER the cached read, per request.

import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import { rawToNumber, displayCompact } from "./format";
import { estimateRewardUsd } from "./reward";
import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";
import { demoTopEarners, demoHighestOpen, demoRecentPayouts } from "./demo";
import type { HighestOpenVM, RecentPayoutVM, TopEarnerVM } from "./types";

async function fetchTopBountyEarners(limit: number): Promise<TopEarnerVM[]> {
  // Totals are aggregated DB-side. Loading every REDEEMED claim ever and
  // folding it in JS made the per-run cost grow with all-time payouts forever;
  // the 60s cache bounds how OFTEN this runs, never how much it reads.
  //
  // `rewardDecimals` is part of the group key because rewardRaw is in base
  // units at a per-row scale — summing across decimals would add lamports to
  // USDC units. Scale each group's sum, then add the scaled numbers.
  const groups = await prisma.bountyClaim.groupBy({
    by: ["claimerUserId", "currency", "rewardDecimals"],
    where: { status: "REDEEMED" },
    _sum: { rewardRaw: true },
    _count: { _all: true },
  });

  const byUser = new Map<
    string,
    {
      id: string;
      totalSol: number;
      totalUsdc: number;
      totalTokenBounties: number;
      completed: number;
    }
  >();

  for (const g of groups) {
    const entry =
      byUser.get(g.claimerUserId) ??
      {
        id: g.claimerUserId,
        totalSol: 0,
        totalUsdc: 0,
        totalTokenBounties: 0,
        completed: 0,
      };
    const amount = rawToNumber(g._sum.rewardRaw ?? 0n, g.rewardDecimals);
    if (g.currency === "SOL") entry.totalSol += amount;
    else if (g.currency === "USDC") entry.totalUsdc += amount;
    else entry.totalTokenBounties += g._count._all;
    entry.completed += g._count._all;
    byUser.set(g.claimerUserId, entry);
  }

  const ranked = Array.from(byUser.values()).sort(
    (a, b) =>
      b.completed - a.completed ||
      b.totalSol - a.totalSol ||
      b.totalUsdc - a.totalUsdc
  );

  // Profiles are hydrated only for rows that can still make the cut: the top
  // `limit` plus anyone tied with the last of them on all three numeric keys,
  // because the final tiebreak is username and we don't have usernames yet.
  const cut = ranked.length > limit ? ranked[limit - 1] : null;
  const candidates = cut
    ? ranked.filter(
        (e, i) =>
          i < limit ||
          (e.completed === cut.completed &&
            e.totalSol === cut.totalSol &&
            e.totalUsdc === cut.totalUsdc)
      )
    : ranked;

  const profiles = new Map(
    (
      await prisma.user.findMany({
        where: { id: { in: candidates.map((e) => e.id) } },
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      })
    ).map((u) => [u.id, u] as const)
  );

  const named: Omit<TopEarnerVM, "rank">[] = [];
  for (const e of candidates) {
    const u = profiles.get(e.id);
    if (!u) continue;
    named.push({
      ...e,
      username: u.username,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl,
    });
  }

  return named
    .sort(
      (a, b) =>
        b.completed - a.completed ||
        b.totalSol - a.totalSol ||
        b.totalUsdc - a.totalUsdc ||
        a.username.localeCompare(b.username)
    )
    .slice(0, limit)
    .map((e, i) => ({ ...e, rank: i + 1 }));
}

const getCached = unstable_cache(
  () => fetchTopBountyEarners(25),
  ["bagwork-top-earners"],
  { revalidate: 60 }
);

export async function getTopBountyEarners(demo: boolean, limit = 8): Promise<TopEarnerVM[]> {
  try {
    const all = await getCached();
    if (all.length > 0) return all.slice(0, limit);
    if (demo) return demoTopEarners(demo).slice(0, limit);
    return [];
  } catch (err) {
    // Same rule as getBounties: never swap in fake people/money outside
    // demo mode — a DB failure must read as an empty rail.
    console.warn("[bagwork] getTopBountyEarners failed:", err instanceof Error ? err.message : err);
    if (demo) return demoTopEarners(demo).slice(0, limit);
    return [];
  }
}

// ── Highest-value open bounties (right-rail "Top open" panel) ──
async function fetchHighestOpen(limit: number): Promise<HighestOpenVM[]> {
  // RE-PRICED, like the board (src/lib/bagwork/getBounties.ts). This is a LIVE
  // "highest-value open bounties" rail, so a SOL bounty frozen at the rate it
  // was posted at is the same stale figure that was fixed there — and having
  // the rail and the board disagree about the same bounty is worse than either
  // being stale alone.
  //
  // Contrast the payouts list below, which deliberately KEEPS the stored
  // value: that is a historical record of what someone was paid, and
  // re-pricing a past payout at today's rate would be the wrong answer.
  //
  // Over-fetch then re-rank in JS: ordering by the stored column while
  // displaying a live figure would put the rail in a visibly wrong order for
  // SOL bounties. The DB sort stays as a cheap pre-filter.
  const rows = await prisma.bounty.findMany({
    where: { status: "OPEN", escrowStatus: "FUNDED" },
    orderBy: [{ rewardUsd: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
    take: Math.max(limit * 4, 24),
    select: {
      id: true, title: true, rewardUsd: true, rewardRaw: true,
      rewardDecimals: true, rewardSymbol: true, currency: true,
    },
  });

  let solUsd: number | null = null;
  try {
    solUsd = await fetchSolUsd();
  } catch {
    // Oracle down: SOL rows price to null and sort last, exactly as a
    // never-priced row already does. Never a stale substitute.
  }

  return rows
    .map((r) => ({
      id: r.id,
      title: r.title,
      rewardUsd: estimateRewardUsd(
        r.currency,
        r.rewardRaw,
        r.rewardDecimals,
        solUsd
      ),
      rewardCompact: displayCompact(r.rewardRaw, r.rewardDecimals),
      rewardSymbol: r.rewardSymbol,
    }))
    .sort((a, b) => (b.rewardUsd ?? -1) - (a.rewardUsd ?? -1))
    .slice(0, limit);
}

const getHighestOpenCached = unstable_cache(() => fetchHighestOpen(6), ["bagwork-highest-open"], { revalidate: 60 });

export async function getHighestOpenBounties(demo: boolean, limit = 3): Promise<HighestOpenVM[]> {
  try {
    const all = await getHighestOpenCached();
    if (all.length > 0) return all.slice(0, limit);
    if (demo) return demoHighestOpen(demo).slice(0, limit);
    return [];
  } catch {
    if (demo) return demoHighestOpen(demo).slice(0, limit);
    return [];
  }
}

// ── Recent payouts (right-rail feed) ──
async function fetchRecentPayouts(limit: number): Promise<RecentPayoutVM[]> {
  const rows = await prisma.bountyClaim.findMany({
    where: { status: "REDEEMED" },
    orderBy: { redeemedAt: "desc" },
    take: limit,
    select: {
      id: true,
      rewardUsd: true,
      rewardRaw: true,
      rewardDecimals: true,
      rewardSymbol: true,
      claimer: { select: { username: true, displayName: true, avatarUrl: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    username: r.claimer.username,
    displayName: r.claimer.displayName,
    avatarUrl: r.claimer.avatarUrl,
    // STORED ON PURPOSE — see fetchHighestOpen. This is what the claimer was
    // actually paid at the time; re-pricing a settled payout at today's rate
    // would restate history.
    amountUsd: r.rewardUsd != null ? Number(r.rewardUsd) : null,
    amountCompact: displayCompact(r.rewardRaw, r.rewardDecimals),
    symbol: r.rewardSymbol,
  }));
}

const getRecentPayoutsCached = unstable_cache(() => fetchRecentPayouts(8), ["bagwork-recent-payouts"], { revalidate: 60 });

export async function getRecentPayouts(demo: boolean, limit = 5): Promise<RecentPayoutVM[]> {
  try {
    const all = await getRecentPayoutsCached();
    if (all.length > 0) return all.slice(0, limit);
    if (demo) return demoRecentPayouts(demo).slice(0, limit);
    return [];
  } catch {
    if (demo) return demoRecentPayouts(demo).slice(0, limit);
    return [];
  }
}
