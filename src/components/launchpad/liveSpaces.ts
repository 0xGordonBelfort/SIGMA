// liveSpaces — shapes the per-token "Live Spaces" list that backs the
// header button + its bottom drawer: the token creator's own live room
// (if any) plus the community rooms talking about the same token, each
// with a live listener count.
//
// Listener counts: the per-token live-rooms endpoint tracks WHICH rooms
// feature a token but does not yet sum live listeners per room (that's a
// small endpoint addition — sum each LIVE room's LiveKit participant
// count). Until then we synthesize believable per-room listener counts
// deterministically from the mint, while honoring the REAL room *counts*
// the backend returns (featuredCount / othersCount). Real listener data
// drops straight in once the endpoint surfaces it.

import type { FakeSigmaLaunch } from "./fakeLaunches";
import type { LiveRoomsInfo } from "./useLiveRooms";

export interface LiveSpaceRoom {
  /** Stream id (deep-link / join target). Null for mock/demo rooms. */
  streamId: string | null;
  /** Host @handle, without the leading @. */
  handle: string;
  /** Optional display name for the host. */
  displayName?: string | null;
  /** Host avatar; null → the drawer derives one from the handle. */
  avatarUrl?: string | null;
  /** Live listeners (audio) / viewers (video) currently in this room. */
  listeners: number;
  /** Broadcast medium — drives the bubble icon + "Live Audio/Video" label. */
  media: "audio" | "video";
  /** True for the token creator's own room (green), false for community (blue). */
  isCreator: boolean;
}

export interface LiveSpaces {
  /** The token creator's own live room, or null if the creator isn't live. */
  creator: LiveSpaceRoom | null;
  /** Community rooms talking about this token. */
  community: LiveSpaceRoom[];
  /** Total live listeners across every room — the pulsing badge number. */
  totalListeners: number;
}

const HOST_NAMES = [
  "degenmike",
  "moonfarmer",
  "chartwizard",
  "gigabrain",
  "solsniper",
  "frogfather",
  "vibesonly",
  "earlybird",
  "tapeworm",
  "wagmiqueen",
  "papa_solana",
  "nightshade",
];

/** Deterministic 32-bit hash so a given mint always yields the same rooms
 *  + listener counts (no flicker across renders / polls). */
function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h | 0);
}

export function buildLiveSpaces(
  launch: FakeSigmaLaunch,
  live: LiveRoomsInfo
): LiveSpaces {
  const creatorLive = live.creatorLive || !!launch.isLive;
  const hasRealData = live.featuredCount > 0;
  const h = hashStr(launch.mint);

  // Community room COUNT: prefer the real backend number; else a small
  // deterministic mock for live demo tokens; else none.
  const communityN = hasRealData
    ? live.othersCount
    : launch.isLive
      ? 1 + (h % 4) // 1..4 demo community rooms
      : 0;

  const creator: LiveSpaceRoom | null = creatorLive
    ? {
        streamId: live.creatorStreamId ?? launch.activeStreamId ?? null,
        handle: launch.creator,
        displayName: launch.mockHost?.displayName ?? null,
        avatarUrl: launch.imageUrl ?? launch.mockHost?.avatarUrl ?? null,
        listeners: 5 + (h % 26), // 5..30 — creator room usually busiest
        media: launch.liveMode ?? "audio",
        isCreator: true,
      }
    : null;

  const community: LiveSpaceRoom[] = Array.from(
    { length: communityN },
    (_, i) => {
      const seed = hashStr(`${launch.mint}:${i}`);
      return {
        streamId: null,
        handle: HOST_NAMES[seed % HOST_NAMES.length],
        avatarUrl: null,
        listeners: 2 + (seed % 17), // 2..18
        // ~1 in 3 community rooms is video, the rest audio.
        media: seed % 3 === 0 ? "video" : "audio",
        isCreator: false,
      };
    }
  );

  const totalListeners =
    (creator?.listeners ?? 0) +
    community.reduce((sum, r) => sum + r.listeners, 0);

  return { creator, community, totalListeners };
}
