import "server-only";

// Bag Work — Top Earners leaderboard.
//
// Two-layer export (raw fetch + 60s unstable_cache) exactly like
// src/lib/points-leaderboard.ts. Ranks users by REDEEMED bounty claims.
// No FX oracle is assumed: we rank by number of bounties completed (then by
// SOL earned, then USDC) and display each currency total separately rather
// than inventing a blended dollar value.

import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import { DEMO_MODE } from "@/lib/demoMode";
import { rawToNumber, displayCompact } from "./format";
import { demoTopEarners, demoHighestOpen, demoRecentPayouts } from "./demo";
import type { HighestOpenVM, RecentPayoutVM, TopEarnerVM } from "./types";

async function fetchTopBountyEarners(limit: number): Promise<TopEarnerVM[]> {
  const claims = await prisma.bountyClaim.findMany({
    where: { status: "REDEEMED" },
    select: {
      claimerUserId: true,
      currency: true,
      rewardRaw: true,
      rewardDecimals: true,
      claimer: {
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      },
    },
  });

  const byUser = new Map<
    string,
    {
      id: string;
      username: string;
      displayName: string | null;
      avatarUrl: string | null;
      totalSol: number;
      totalUsdc: number;
      totalTokenBounties: number;
      completed: number;
    }
  >();

  for (const c of claims) {
    const key = c.claimerUserId;
    const entry =
      byUser.get(key) ??
      {
        id: c.claimer.id,
        username: c.claimer.username,
        displayName: c.claimer.displayName,
        avatarUrl: c.claimer.avatarUrl,
        totalSol: 0,
        totalUsdc: 0,
        totalTokenBounties: 0,
        completed: 0,
      };
    if (c.currency === "SOL") entry.totalSol += rawToNumber(c.rewardRaw, c.rewardDecimals);
    else if (c.currency === "USDC") entry.totalUsdc += rawToNumber(c.rewardRaw, c.rewardDecimals);
    else entry.totalTokenBounties += 1;
    entry.completed += 1;
    byUser.set(key, entry);
  }

  return Array.from(byUser.values())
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

export async function getTopBountyEarners(limit = 8): Promise<TopEarnerVM[]> {
  try {
    const all = await getCached();
    if (all.length > 0) return all.slice(0, limit);
    if (DEMO_MODE) return demoTopEarners().slice(0, limit);
    return [];
  } catch (err) {
    // Same rule as getBounties: never swap in fake people/money outside
    // demo mode — a DB failure must read as an empty rail.
    console.warn("[bagwork] getTopBountyEarners failed:", err instanceof Error ? err.message : err);
    if (DEMO_MODE) return demoTopEarners().slice(0, limit);
    return [];
  }
}

// ── Highest-value open bounties (right-rail "Top open" panel) ──
async function fetchHighestOpen(limit: number): Promise<HighestOpenVM[]> {
  const rows = await prisma.bounty.findMany({
    where: { status: "OPEN", escrowStatus: "FUNDED" },
    orderBy: [{ rewardUsd: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
    take: limit,
    select: { id: true, title: true, rewardUsd: true, rewardRaw: true, rewardDecimals: true, rewardSymbol: true },
  });
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    rewardUsd: r.rewardUsd != null ? Number(r.rewardUsd) : null,
    rewardCompact: displayCompact(r.rewardRaw, r.rewardDecimals),
    rewardSymbol: r.rewardSymbol,
  }));
}

const getHighestOpenCached = unstable_cache(() => fetchHighestOpen(6), ["bagwork-highest-open"], { revalidate: 60 });

export async function getHighestOpenBounties(limit = 3): Promise<HighestOpenVM[]> {
  try {
    const all = await getHighestOpenCached();
    if (all.length > 0) return all.slice(0, limit);
    if (DEMO_MODE) return demoHighestOpen().slice(0, limit);
    return [];
  } catch {
    if (DEMO_MODE) return demoHighestOpen().slice(0, limit);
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
    amountUsd: r.rewardUsd != null ? Number(r.rewardUsd) : null,
    amountCompact: displayCompact(r.rewardRaw, r.rewardDecimals),
    symbol: r.rewardSymbol,
  }));
}

const getRecentPayoutsCached = unstable_cache(() => fetchRecentPayouts(8), ["bagwork-recent-payouts"], { revalidate: 60 });

export async function getRecentPayouts(limit = 5): Promise<RecentPayoutVM[]> {
  try {
    const all = await getRecentPayoutsCached();
    if (all.length > 0) return all.slice(0, limit);
    if (DEMO_MODE) return demoRecentPayouts().slice(0, limit);
    return [];
  } catch {
    if (DEMO_MODE) return demoRecentPayouts().slice(0, limit);
    return [];
  }
}
