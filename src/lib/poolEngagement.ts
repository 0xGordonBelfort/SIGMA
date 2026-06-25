"use client";

// Shared client-side engagement store for liquidity Pools — heart (like) +
// share counts, plus the per-pool anti-farm cooldowns. Mirrors the
// liquidityReposts.ts pattern (localStorage + a custom change event + the
// cross-tab `storage` event) so EVERY surface that shows a pool stays in
// sync: hearting/sharing a pool from the For You feed Q-card updates the
// count on the Pools tab and vice-versa.
//
// Counts are a deterministic SEED (from the pool id) + the deltas stored
// here. Because both the pool card and the feed card seed off the same
// poolId and read the same delta record, they always display the same
// number — that's what makes the two surfaces consistent.
//
// Anti-farm (matches the token heart rule):
//   • Heart  — a pool can be hearted at most ONCE PER HOUR. Taps inside the
//     window are ignored (no count bump, no diamond).
//   • Share  — every share posts a real feed card and bumps the count, but
//     the DIAMOND reward for sharing is likewise capped at once per hour so
//     it can't be farmed by spamming reposts.

import { useEffect, useState } from "react";

/** One hour, in ms — the heart + share-diamond cooldown window. */
export const ENGAGEMENT_COOLDOWN_MS = 60 * 60 * 1000;

export interface PoolEngagementRecord {
  /** Hearts added on top of the seed. */
  heartsAdded: number;
  /** Shares added on top of the seed. 0 or 1 — a user can repost a pool at
   *  most ONCE (X-style), so their contribution to the count is +1 while
   *  reposted and back to 0 once undone. */
  sharesAdded: number;
  /** Timestamp (ms) of the last heart — gates the hourly heart limit. */
  lastHeartAt: number | null;
  /** Timestamp (ms) of the last repost that EARNED a diamond — gates the
   *  hourly repost-diamond limit so an undo→redo loop can't farm diamonds. */
  lastShareRewardAt: number | null;
  /** Id of the user's own feed card for this pool, or null when not
   *  reposted. Drives the "already reposted" button state + the undo. */
  repostId: string | null;
}

type Store = Record<string, PoolEngagementRecord>;

const KEY = "sigma:poolEngagement:v1";
const EVT = "sigma:poolEngagement";

const EMPTY: PoolEngagementRecord = {
  heartsAdded: 0,
  sharesAdded: 0,
  lastHeartAt: null,
  lastShareRewardAt: null,
  repostId: null,
};

function readStore(): Store {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Store) : {};
  } catch {
    return {};
  }
}

function writeStore(store: Store) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    /* ignore quota / serialization errors */
  }
  window.dispatchEvent(new Event(EVT));
}

/** The raw delta record for a pool (zeros when untouched). */
export function getPoolEngagement(poolId: string): PoolEngagementRecord {
  const rec = readStore()[poolId];
  return rec ? { ...EMPTY, ...rec } : { ...EMPTY };
}

/** Whether a pool is currently within its heart cooldown (i.e. the user has
 *  hearted it in the last hour, so the heart reads as "liked"). */
export function isHearted(poolId: string, now: number = Date.now()): boolean {
  const t = getPoolEngagement(poolId).lastHeartAt;
  return t != null && now - t < ENGAGEMENT_COOLDOWN_MS;
}

/** Attempt to heart a pool. Enforces the once-per-hour limit: returns true
 *  when the heart registered (count bumped, diamond should fly), or false
 *  when ignored because the pool is still on cooldown. */
export function heartPool(poolId: string): boolean {
  const store = readStore();
  const rec = store[poolId] ? { ...EMPTY, ...store[poolId] } : { ...EMPTY };
  const now = Date.now();
  if (rec.lastHeartAt != null && now - rec.lastHeartAt < ENGAGEMENT_COOLDOWN_MS) {
    return false; // rate limited — no farming
  }
  rec.heartsAdded += 1;
  rec.lastHeartAt = now;
  store[poolId] = rec;
  writeStore(store);
  return true;
}

/** Whether the user has already reposted (or quote-posted) this pool. */
export function isReposted(poolId: string): boolean {
  return getPoolEngagement(poolId).repostId != null;
}

/** The id of the user's own feed card for this pool, or null. */
export function getRepostId(poolId: string): string | null {
  return getPoolEngagement(poolId).repostId;
}

/** Mark a pool as reposted (or quote-posted) by the user — one per pool.
 *  Records the feed card's `repostId` (for undo) and bumps the count by one.
 *  No-ops if already reposted. Returns whether a diamond should be awarded
 *  (true unless within the hourly anti-farm window). */
export function setRepost(poolId: string, repostId: string): boolean {
  const store = readStore();
  const rec = store[poolId] ? { ...EMPTY, ...store[poolId] } : { ...EMPTY };
  if (rec.repostId != null) return false; // already reposted — ignore
  const now = Date.now();
  rec.repostId = repostId;
  rec.sharesAdded += 1;
  const rewarded =
    rec.lastShareRewardAt == null ||
    now - rec.lastShareRewardAt >= ENGAGEMENT_COOLDOWN_MS;
  if (rewarded) rec.lastShareRewardAt = now;
  store[poolId] = rec;
  writeStore(store);
  return rewarded;
}

/** Undo the user's repost of a pool. Clears the reposted state, decrements
 *  the count, and returns the removed feed card's id (so the caller can pull
 *  it from the feed). Returns null if the pool wasn't reposted. */
export function clearRepost(poolId: string): string | null {
  const store = readStore();
  const rec = store[poolId] ? { ...EMPTY, ...store[poolId] } : { ...EMPTY };
  const id = rec.repostId;
  if (id == null) return null;
  rec.repostId = null;
  rec.sharesAdded = Math.max(0, rec.sharesAdded - 1);
  store[poolId] = rec;
  writeStore(store);
  return id;
}

export interface PoolEngagementView {
  /** Total hearts to display (seed + delta). */
  hearts: number;
  /** Total shares to display (seed + delta). */
  shares: number;
  /** True while within the heart cooldown — render the heart as liked. */
  hearted: boolean;
  /** Ms remaining on the heart cooldown (0 when re-armed). */
  heartCooldownLeft: number;
  /** True when the user has reposted/quoted this pool — render the repost
   *  control in its "reposted" (green) state with an undo affordance. */
  reposted: boolean;
}

/** Subscribe to a pool's live engagement view. Re-renders whenever any
 *  surface hearts/shares the pool (same tab via the custom event, other tabs
 *  via `storage`) and ticks the clock so the heart re-arms after an hour.
 *  `seedHearts`/`seedShares` are the deterministic baselines (from poolId). */
export function usePoolEngagement(
  poolId: string,
  seedHearts: number,
  seedShares: number
): PoolEngagementView {
  const [rec, setRec] = useState<PoolEngagementRecord>(EMPTY);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const sync = () => setRec(getPoolEngagement(poolId));
    sync();
    window.addEventListener(EVT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [poolId]);

  const heartCooldownLeft = rec.lastHeartAt
    ? Math.max(0, ENGAGEMENT_COOLDOWN_MS - (now - rec.lastHeartAt))
    : 0;
  const onCooldown = heartCooldownLeft > 0;

  // Tick once a minute while cooling down so the heart re-arms on its own.
  useEffect(() => {
    if (!onCooldown) return;
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [onCooldown]);

  return {
    hearts: seedHearts + rec.heartsAdded,
    shares: seedShares + rec.sharesAdded,
    hearted: onCooldown,
    heartCooldownLeft,
    reposted: rec.repostId != null,
  };
}
