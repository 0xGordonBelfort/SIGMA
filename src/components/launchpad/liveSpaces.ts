// liveSpaces — shapes the per-token "Live Spaces" list that backs the
// header button + its bottom drawer: the token creator's own live room
// (if any) plus the community rooms talking about the same token, each
// with a live listener count.
//
// Two sources, in priority order:
//   1. REAL — when the live-rooms endpoint returns actual LIVE rooms (real
//      hosts + per-room LiveKit listener counts), we render those directly.
//   2. DEMO — when nothing is live yet, a deterministic per-mint fallback so
//      the drawer is always testable. (Drop the demo call once live data is
//      the norm; the real path needs no further work.)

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
  // REAL path — the endpoint returned actual LIVE rooms for this token, with
  // real hosts + live listener counts. Use them.
  if (live.rooms.length > 0) {
    return buildFromRealRooms(live);
  }
  // DEMO fallback — deterministic per-mint rooms so the drawer is fully
  // testable for any token even when nothing is live yet. (Remove this call
  // once live rooms are the norm; the real path above already handles them.)
  return buildDemoSpaces(launch);
}

/** Map the endpoint's real rooms into the creator/community split. The
 *  creator's own room (if any) is identified by `creatorStreamId`. */
function buildFromRealRooms(live: LiveRoomsInfo): LiveSpaces {
  const toRoom = (
    r: LiveRoomsInfo["rooms"][number],
    isCreator: boolean
  ): LiveSpaceRoom => ({
    streamId: r.streamId,
    handle: r.host.username ?? "host",
    displayName: r.host.displayName,
    avatarUrl: r.host.avatarUrl,
    listeners: r.listeners,
    media: r.media,
    isCreator,
  });

  const creatorRoom = live.creatorStreamId
    ? live.rooms.find((r) => r.streamId === live.creatorStreamId) ?? null
    : null;
  const creator = creatorRoom ? toRoom(creatorRoom, true) : null;
  const community = live.rooms
    .filter((r) => r.streamId !== live.creatorStreamId)
    .map((r) => toRoom(r, false));

  // Endpoint already sums listeners across the featured rooms.
  const totalListeners =
    live.totalListeners ||
    (creator?.listeners ?? 0) +
      community.reduce((sum, r) => sum + r.listeners, 0);

  return { creator, community, totalListeners };
}

/** Deterministic demo rooms (creator + a few community) so the drawer always
 *  has content to test against, keyed off the mint so it's stable. */
function buildDemoSpaces(launch: FakeSigmaLaunch): LiveSpaces {
  const h = hashStr(launch.mint);
  const communityN = 1 + (h % 4); // 1..4 demo community rooms

  const creator: LiveSpaceRoom = {
    streamId: launch.activeStreamId ?? null,
    handle: launch.creator,
    displayName: launch.mockHost?.displayName ?? null,
    avatarUrl: launch.imageUrl ?? launch.mockHost?.avatarUrl ?? null,
    listeners: 5 + (h % 26), // 5..30 — creator room usually busiest
    media: launch.liveMode ?? "audio",
    isCreator: true,
  };

  const community: LiveSpaceRoom[] = Array.from(
    { length: communityN },
    (_, i) => {
      const seed = hashStr(`${launch.mint}:${i}`);
      return {
        streamId: null,
        handle: HOST_NAMES[seed % HOST_NAMES.length],
        avatarUrl: null,
        listeners: 2 + (seed % 17), // 2..18
        media: seed % 3 === 0 ? "video" : "audio",
        isCreator: false,
      };
    }
  );

  const totalListeners =
    creator.listeners + community.reduce((sum, r) => sum + r.listeners, 0);

  return { creator, community, totalListeners };
}
