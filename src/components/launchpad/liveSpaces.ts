// liveSpaces — shapes the per-token "Live Spaces" list that backs the
// header button + its bottom drawer: the token creator's own live room
// (if any) plus the community rooms talking about the same token, each
// with a live listener count.
//
// Round 39: no audio-vs-video split anywhere in this file. A room is a
// LIVE SPACE and the people in it are LISTENERS — one word app-wide. The
// `media` / `liveMode` fields survive as deprecated optionals only for
// callers outside these files (see their doc comments).
//
// Two sources, in priority order:
//   1. REAL — when the live-rooms endpoint returns actual LIVE rooms (real
//      hosts + per-room LiveKit listener counts), we render those directly.
//   2. DEMO — when nothing is live yet, a deterministic per-mint fallback so
//      the drawer is always testable. (Drop the demo call once live data is
//      the norm; the real path needs no further work.)

import type { LiveRoomsInfo } from "./useLiveRooms";
import { DEMO_MODE } from "@/lib/demoMode";

/** Minimal anchor the demo builders read — FakeSigmaLaunch satisfies it,
 *  and non-launch anchors (round 36: the predictions embed's market shim)
 *  can supply just these fields. */
export interface SpacesAnchor {
  mint: string;
  creator: string;
  imageUrl?: string | null;
  activeStreamId?: string | null;
  /**
   * @deprecated Round 39 removed the audio-vs-video split from every Live
   * Spaces surface, so nothing here reads it any more. Kept on the shape
   * because callers outside these files still pass it (and the classic
   * trading modal reads `liveMode` off its own launch objects).
   */
  liveMode?: "audio" | "video" | null;
  mockHost?: {
    displayName?: string | null;
    avatarUrl?: string | null;
  } | null;
}

export interface LiveSpaceRoom {
  /** Stream id (deep-link / join target). Null for mock/demo rooms. */
  streamId: string | null;
  /** Host @handle, without the leading @. */
  handle: string;
  /** Optional display name for the host. */
  displayName?: string | null;
  /** Host avatar; null → the drawer derives one from the handle. */
  avatarUrl?: string | null;
  /** Everyone currently in this room. ONE word app-wide — "listeners" —
   *  whether the host is on a mic or a camera. */
  listeners: number;
  /**
   * @deprecated Round 39 removed the audio-vs-video split: the bubble no
   * longer branches on an icon or a "Live audio"/"Live video" label, so
   * nothing reads this. Left on the type (optional) because
   * /preview's fixtures and other callers outside these files still write
   * it — deleting it would be a compile break for them, not a design win.
   */
  media?: "audio" | "video";
  /** True for the token creator's own room (green accent + "Creator" tag). */
  isCreator: boolean;
  /** Round 36 (global drawer): the room's title line + the token it's
   *  about. Set on the global all-spaces list; scoped per-token rooms
   *  omit both (the drawer's header already names the token). */
  title?: string | null;
  ticker?: string | null;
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
  launch: SpacesAnchor,
  live?: LiveRoomsInfo
): LiveSpaces {
  // REAL path — the endpoint returned actual LIVE rooms for this token, with
  // real hosts + live listener counts. Use them.
  if (live && live.rooms.length > 0) {
    return buildFromRealRooms(live);
  }
  // DEMO fallback — deterministic per-mint rooms so the drawer is fully
  // testable for any token even when nothing is live yet. DEMO_MODE only:
  // on the real beta, no live rooms means an HONEST empty drawer (and a 0
  // badge) — never invented hosts with invented listener counts.
  if (!DEMO_MODE) {
    return { creator: null, community: [], totalListeners: 0 };
  }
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
function buildDemoSpaces(launch: SpacesAnchor): LiveSpaces {
  const h = hashStr(launch.mint);
  const communityN = 1 + (h % 4); // 1..4 demo community rooms

  const creator: LiveSpaceRoom = {
    streamId: launch.activeStreamId ?? null,
    handle: launch.creator,
    displayName: launch.mockHost?.displayName ?? null,
    avatarUrl: launch.imageUrl ?? launch.mockHost?.avatarUrl ?? null,
    listeners: 5 + (h % 26), // 5..30 — creator room usually busiest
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
        isCreator: false,
      };
    }
  );

  const totalListeners =
    creator.listeners + community.reduce((sum, r) => sum + r.listeners, 0);

  return { creator, community, totalListeners };
}

/* ── Round 36: the GLOBAL all-spaces list ─────────────────────────
 * Backs the header drawer's new default (list EVERY live space, not one
 * token's). DEMO-LABELED: no global live-rooms endpoint exists yet, so
 * this aggregates the same deterministic per-mint demo rooms across the
 * Terminal's launch pool, tagging each with its token's ticker + a
 * derived room title (the search facets). Swap the aggregation for a
 * real "all live rooms" endpoint when one lands — the drawer's global
 * mode consumes plain LiveSpaceRoom[]s either way. */

const ROOM_TITLES = [
  "Trading",
  "Charting",
  "Deep dive:",
  "Community call:",
  "Launch talk:",
  "Alpha hour:",
];

export function buildGlobalDemoSpaces(
  launches: ReadonlyArray<SpacesAnchor & { ticker: string }>
): LiveSpaceRoom[] {
  // Same honesty gate as buildLiveSpaces: fabricated global rooms are a
  // DEMO_MODE seam. The real beta's header drawer shows its empty state
  // (and the badge shows 0) until a global live-rooms endpoint exists.
  if (!DEMO_MODE) return [];
  const rooms: LiveSpaceRoom[] = [];
  for (const l of launches.slice(0, 10)) {
    const s = buildDemoSpaces(l);
    const h = hashStr(`${l.mint}:global`);
    const title = (i: number) =>
      `${ROOM_TITLES[(h + i) % ROOM_TITLES.length]} $${l.ticker}`;
    if (s.creator) {
      rooms.push({ ...s.creator, ticker: l.ticker, title: title(0) });
    }
    if (s.community[0]) {
      rooms.push({ ...s.community[0], ticker: l.ticker, title: title(1) });
    }
  }
  // Busiest rooms first, capped so the drawer stays scannable.
  return rooms.sort((a, b) => b.listeners - a.listeners).slice(0, 14);
}
