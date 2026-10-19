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
//
// THE DEMO SWITCH IS AN ARGUMENT. Every builder here takes a REQUIRED
// trailing `demo` — the viewer's switch (useDemoMode() on the client,
// getDemoMode() on the server) — instead of reading the build flag. These are
// pure functions shared by both sides, and the switch is per viewer, so it
// cannot live in module scope; making it required turns a caller that forgot
// to pass it into a compile error rather than a silent demo leak.

import type { LiveRoomsInfo } from "./useLiveRooms";
import type { UserBadge } from "@/components/org/BadgeIcon";
import { EXTRA_AUDIENCE, PERSONAS } from "@/lib/mock-content";
import { FAKE_SIGMA_LAUNCHES } from "./fakeLaunches";

/** Minimal anchor the demo builders read — FakeSigmaLaunch satisfies it,
 *  and non-launch anchors (round 36: the predictions embed's market shim)
 *  can supply just these fields. */
export interface SpacesAnchor {
  mint: string;
  creator: string;
  imageUrl?: string | null;
  activeStreamId?: string | null;
  /** Token market cap in USD, when the caller has it (FakeSigmaLaunch and
   *  every DexRow launch do). DEMO-ONLY use: it tiers the fabricated
   *  listener counts so a $1.8B token's room is busier than a presale's,
   *  instead of every room landing in the same 5–30 band. Optional so the
   *  non-launch anchors (the predictions embed's market shim) still
   *  satisfy the shape. */
  marketCapUsd?: number | null;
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
    /** Creator's verification / org badges, when the caller has them
     *  (FakeSigmaLaunch seeds these for its live rows). Rendered by the
     *  drawer bubble's BadgeRow; absent renders nothing. */
    badges?: UserBadge[];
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
  /** The host's REAL user id, when the source knows it (real rows only).
   *  The live room decides host identity from its opener meta alone, so a
   *  creator joining their own space from a drawer without this lands as
   *  audience: no End, no Requests, no moderation. Demo rows leave it unset. */
  hostUserId?: string | null;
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
  /** Host verification / org badges, when the surface knows them. Rendered
   *  through the canonical BadgeRow inside the bubble; absent or empty
   *  renders nothing, so a host with no badges stays honest. */
  badges?: UserBadge[];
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

/* ── DEMO cohort: who hosts a community room ──────────────────────────
 *
 * These used to be twelve invented handles (degenmike, moonfarmer,
 * chartwizard…) that existed nowhere else in the product. Opening the Live
 * Spaces drawer therefore introduced a SECOND cast — a demo dies faster on
 * "@alphahunter here, @tobimakes there" than on emptiness. The pool below
 * is drawn from the canonical cohort in src/lib/mock-content.ts, so every
 * @handle in this drawer is the same person on the feed, the points
 * leaderboard and the callout board, with the same face and the same
 * badges.
 *
 * WHO IS EXCLUDED, AND WHY. The eight hero PERSONAS are already hosting a
 * CONTENT room somewhere in the demo (the /streams grid, the dock's Live
 * Spaces module, the For You live embed). One live space per account is a
 * real app rule — livePageData dedupes live cards by host id to enforce it —
 * so putting Tobi in a $WIF room while /streams has him running a design
 * crit would contradict itself in one click. The token-room cast is
 * therefore the AUDIENCE cohort plus the token creators themselves, which
 * are disjoint from the content-room hosts by construction.
 */
const CONTENT_ROOM_HOSTS: ReadonlySet<string> = new Set([
  ...PERSONAS.map((p) => p.username),
  // @nightcap (Sam) hosts "Late night founder therapy" in the shared
  // FAKE_LIVE_SPACES fixture the dock + /feed Live tab render.
  "nightcap",
]);

interface DemoHost {
  handle: string;
  displayName: string;
  avatarUrl: string;
  badges: UserBadge[];
}

/** Canonical community-room hosts, in a stable order (a deterministic
 *  index into this array is what keys a room to a host). */
const COMMUNITY_HOSTS: DemoHost[] = EXTRA_AUDIENCE.filter(
  (a) => !CONTENT_ROOM_HOSTS.has(a.username)
).map((a) => ({
  handle: a.username,
  displayName: a.displayName,
  avatarUrl: a.avatarUrl,
  badges: a.badges,
}));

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

/** Deterministic value in [min, max] for a seed string. */
function seeded(seed: string, min: number, max: number): number {
  const span = Math.max(1, max - min);
  return min + (hashStr(seed) % (span + 1));
}

/**
 * DEMO-ONLY listener count for a token's own creator room, tiered by the
 * token's market cap so the numbers read like a real board: the $1.8B names
 * pull five figures, presales pull a few hundred.
 *
 * EXPORTED because /streams renders the SAME rooms as cards
 * (livePageData's demo token lives) and must print the SAME number the
 * drawer does — a token whose card says 14,200 viewers and whose drawer row
 * says 340 listeners is one screenshot away from being noticed.
 *
 * Returns 0 when `demo` is off. Every call site is already behind its own
 * check, but a fabricated audience size must not be derivable with the
 * viewer's demo switch off.
 */
export function demoRoomListeners(
  mint: string,
  marketCapUsd: number | null | undefined,
  demo: boolean
): number {
  if (!demo) return 0;
  const mc = marketCapUsd ?? 0;
  if (mc >= 1_000_000_000) return seeded(`lst:${mint}`, 6_400, 15_200);
  if (mc >= 250_000_000) return seeded(`lst:${mint}`, 2_100, 6_300);
  if (mc >= 50_000_000) return seeded(`lst:${mint}`, 760, 2_400);
  if (mc >= 1_000_000) return seeded(`lst:${mint}`, 210, 940);
  // Presales + not-yet-trading rows (marketCapUsd 0 / null).
  return seeded(`lst:${mint}`, 70, 430);
}

/** Room-title templates. `%` is the $TICKER. Creator rooms draw from the
 *  first half, community rooms from the second, so a token's two rooms
 *  never read like the same room listed twice. */
const CREATOR_ROOM_TITLES = [
  "% holders call — live",
  "Deep dive: % tokenomics",
  "% launch talk with the team",
  "Alpha hour · %",
];
const COMMUNITY_ROOM_TITLES = [
  "% chart room — open mic",
  "Trading % live",
  "% community call",
  "Late tape: % flows",
];

/**
 * DEMO-ONLY room title for a token room. Exported for the same reason
 * demoRoomListeners is: /streams and the drawer render the same room and
 * must name it identically. Empty string when `demo` is off.
 */
export function demoRoomTitle(
  ticker: string,
  mint: string,
  kind: "creator" | "community",
  /** Distinguishes a token's SECOND community room from its first, so the
   *  board never lists one token twice under an identical title. */
  variant: number,
  demo: boolean
): string {
  if (!demo) return "";
  const pool = kind === "creator" ? CREATOR_ROOM_TITLES : COMMUNITY_ROOM_TITLES;
  const t = pool[(hashStr(`${kind}:${mint}`) + variant) % pool.length];
  return t.replace("%", `$${ticker}`);
}

export function buildLiveSpaces(
  launch: SpacesAnchor,
  live: LiveRoomsInfo | undefined,
  demo: boolean
): LiveSpaces {
  // REAL path — the endpoint returned actual LIVE rooms for this token, with
  // real hosts + live listener counts. Use them.
  if (live && live.rooms.length > 0) {
    return buildFromRealRooms(live);
  }
  // DEMO fallback — deterministic per-mint rooms so the drawer is fully
  // testable for any token even when nothing is live yet. Demo switch only:
  // with it off, no live rooms means an HONEST empty drawer (and a 0 badge)
  // — never invented hosts with invented listener counts.
  if (!demo) {
    return { creator: null, community: [], totalListeners: 0 };
  }
  return buildDemoSpaces(launch, demo);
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
    hostUserId: r.host.id,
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
 *  has content to test against, keyed off the mint so it's stable.
 *
 *  Round 41: the community hosts now come from the canonical cohort
 *  (COMMUNITY_HOSTS) with their real faces, display names and badges, and
 *  the counts are market-cap tiered via demoRoomListeners rather than the
 *  old flat 2–30 band that made every token on the platform look dead. */
function buildDemoSpaces(launch: SpacesAnchor, demo: boolean): LiveSpaces {
  const h = hashStr(launch.mint);
  const communityN = 2 + (h % 4); // 2..5 demo community rooms

  const creatorListeners = demoRoomListeners(launch.mint, launch.marketCapUsd, demo);

  // The canonical launch registry (lib/launchpad/demoLaunches.ts) makes
  // several hero PERSONAS token creators — @junodelta launched $AI16Z,
  // @kirawave launched $ZEREBRO — and those same people are already hosting a
  // CONTENT room on the Live page and in the dock's Live Spaces module. One
  // live space per account, so their token room does not exist: the drawer
  // shows this token's community rooms with no creator room pinned above
  // them, which is the honest "the creator isn't live right now" state the
  // LiveSpaces type already documents.
  const creator: LiveSpaceRoom | null = CONTENT_ROOM_HOSTS.has(launch.creator)
    ? null
    : {
        // NEVER the anchor's activeStreamId. On the fixture launches that is
        // a `sigma-live-*` id, which the drawers handed straight to openRoom
        // as if it were a real stream (and the old room upserted as a LIVE
        // row with the viewer as creator). A demo room has no stream: null
        // opens it as the synthesized `space-<handle>` demo room.
        streamId: null,
        handle: launch.creator,
        displayName: launch.mockHost?.displayName ?? null,
        avatarUrl:
          launch.imageUrl ??
          launch.mockHost?.avatarUrl ??
          // Deterministic stand-in face so no row in a demo drawer renders as
          // a bare initial tile. Keyed on the handle, so the same creator
          // wears the same face on every token they launched. DEMO path only
          // — the real rooms path (buildFromRealRooms) passes the account's
          // own avatar or null.
          `https://picsum.photos/seed/sigma-host-${launch.creator}/200/200`,
        // The same badge row the token's trade view prints for this creator.
        badges: launch.mockHost?.badges,
        listeners: creatorListeners,
        isCreator: true,
      };

  const community: LiveSpaceRoom[] = Array.from(
    { length: communityN },
    (_, i) => {
      const seed = hashStr(`${launch.mint}:${i}`);
      // Stride by a co-prime-ish offset so a token's own community rooms
      // never land on the same host twice.
      const host =
        COMMUNITY_HOSTS[(seed + i * 7) % COMMUNITY_HOSTS.length];
      return {
        streamId: null,
        handle: host.handle,
        displayName: host.displayName,
        avatarUrl: host.avatarUrl,
        badges: host.badges,
        // A community room runs 8–28% of the creator's room, floored so a
        // quiet token still lists a believable handful of listeners.
        listeners: Math.max(
          8,
          Math.round((creatorListeners * seeded(`cw:${launch.mint}:${i}`, 8, 28)) / 100)
        ),
        isCreator: false,
      };
    }
  );

  const totalListeners =
    (creator?.listeners ?? 0) +
    community.reduce((sum, r) => sum + r.listeners, 0);

  return { creator, community, totalListeners };
}

/* ── Round 36: the GLOBAL all-spaces list ─────────────────────────
 * Backs the header drawer's new default (list EVERY live space, not one
 * token's). DEMO-LABELED: this aggregates the same deterministic per-mint
 * demo rooms across the Terminal's launch pool, tagging each with its
 * token's ticker + a derived room title (the search facets). The REAL
 * global rows come from /api/streams/live (useLiveSpacesFeed in
 * src/lib/liveSpaces/liveSpacesFeed.ts) and the drawers put them FIRST;
 * this list only follows them, and only with the demo switch on. */

/**
 * Snap an anchor onto the CANONICAL launch row for its ticker, when one
 * exists.
 *
 * WHY. Two fixture sets describe the same tokens and disagree about who
 * launched them: FAKE_SIGMA_LAUNCHES (what the cue cards, the trade view and
 * the callout ledger render — $WIF by @wifgang at $1.84B) and
 * dexScreenerData's 50 synthesized rows (what the DEX table renders, which
 * hands $WIF to @chartwizard at its own hashed market cap). The global
 * drawer is built off the DEX rows, so before this it advertised a $WIF room
 * hosted by @chartwizard with 151 listeners, while opening $WIF's own page
 * showed @wifgang with 13,920. Same token, same drawer component, two
 * different hosts.
 *
 * Snapping to the canonical row where there is one means the header drawer,
 * the token page's scoped drawer and the /streams token card all name the
 * same host, the same room and the same count. Tickers with no canonical row
 * (the other 40 DEX names) pass through untouched.
 */
function canonicalAnchor<T extends SpacesAnchor & { ticker: string }>(
  anchor: T
): SpacesAnchor & { ticker: string } {
  const canon = FAKE_SIGMA_LAUNCHES.find((l) => l.ticker === anchor.ticker);
  if (!canon) return anchor;
  return {
    ...anchor,
    mint: canon.mint,
    creator: canon.creator,
    imageUrl: canon.imageUrl,
    marketCapUsd: canon.marketCapUsd,
    mockHost: canon.mockHost,
  };
}

/** How many rooms the global drawer lists. 18 (was 14): the panel scrolls
 *  at min(62vh, 540px) either way, and a demo audience scrolling a live
 *  board should not hit the bottom in four flicks. */
const GLOBAL_ROOM_CAP = 18;

export function buildGlobalDemoSpaces(
  launches: ReadonlyArray<SpacesAnchor & { ticker: string }>,
  demo: boolean
): LiveSpaceRoom[] {
  // Same honesty gate as buildLiveSpaces: fabricated global rooms exist only
  // behind the viewer's demo switch. The real rooms the header drawers list
  // come from /api/streams/live and are prepended by the caller.
  if (!demo) return [];
  const rooms: LiveSpaceRoom[] = [];
  // ONE ROOM PER HOST. Without this the board listed @chartwizard hosting
  // both the $WIF and the $BONK room simultaneously (dexScreenerData hands
  // the same creator handle to several tickers), which is the same
  // one-live-per-account rule /streams enforces by deduping on host id.
  const seenHost = new Set<string>();
  const take = (r: LiveSpaceRoom, ticker: string, title: string) => {
    if (seenHost.has(r.handle)) return;
    seenHost.add(r.handle);
    rooms.push({ ...r, ticker, title });
  };
  // 14 tokens (was 10) so the cap below is filled from a real spread of
  // market caps rather than the same handful of names.
  for (const raw of launches.slice(0, 14)) {
    const l = canonicalAnchor(raw);
    const s = buildDemoSpaces(l, demo);
    if (s.creator) {
      take(s.creator, l.ticker, demoRoomTitle(l.ticker, l.mint, "creator", 0, demo));
    }
    s.community.slice(0, 2).forEach((c, i) => {
      take(c, l.ticker, demoRoomTitle(l.ticker, l.mint, "community", i, demo));
    });
  }
  // Busiest rooms first, capped so the drawer stays scannable.
  return rooms.sort((a, b) => b.listeners - a.listeners).slice(0, GLOBAL_ROOM_CAP);
}
