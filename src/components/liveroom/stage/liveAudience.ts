// liveAudience — the v2 room's REAL roster, as pure functions.
//
// WHY THIS EXISTS. The v2 room (NewLiveRoomPreview) used to build its
// listener list from the signed-in viewer plus three fixture accounts, and
// never read who was actually connected to LiveKit. In a real space the host
// therefore saw only invented people, a real joiner had no tile anywhere, and
// there was nobody real to invite to speak. LiveKit already knows exactly who
// is in the room: every joiner holds a token minted by
// /api/streams/[id]/token with identity = username and server-written
// metadata {userId, avatarUrl, displayName, isCreator}. Neither token issuer
// grants canUpdateOwnMetadata, so metadata.userId is the server's word, not
// the client's.
//
// Kept free of React and LiveKit imports so scripts/verify-liveroom-roster.ts
// can execute it directly.

import type { MobileHost } from "@/components/stream/MobileLiveLayout";
import { MAX_AI_USER_ID } from "@/lib/max/identity";

/** One real person connected to the room, as LiveKit reports them. */
export interface LiveParticipantRow {
  /** User.id, from the server-written token metadata. The roster key. */
  userId: string;
  /** LiveKit identity, which the token route sets to the app username. */
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  /** The token route's own "this is the stream's creator" flag. */
  isCreator: boolean;
}

/** The slice of a livekit-client Participant this module reads. */
export interface RawLiveParticipant {
  identity: string;
  name?: string | null;
  metadata?: string | null;
  /** livekit-client ParticipantKind. 0 = STANDARD (a person). */
  kind?: number;
}

const STANDARD_KIND = 0;

/** Read one LiveKit participant into a roster row, or null when it is not a
 *  person we can place: an ingress / egress / SIP / agent session, the Max AI
 *  bot, or a session whose metadata carries no userId (nothing to invite). */
export function readLiveParticipant(
  p: RawLiveParticipant
): LiveParticipantRow | null {
  if (!p || typeof p.identity !== "string" || p.identity.length === 0)
    return null;
  if (typeof p.kind === "number" && p.kind !== STANDARD_KIND) return null;
  if (p.identity === MAX_AI_USER_ID) return null;

  let meta: Record<string, unknown> | null = null;
  if (typeof p.metadata === "string" && p.metadata.length > 0) {
    try {
      const parsed: unknown = JSON.parse(p.metadata);
      if (parsed && typeof parsed === "object")
        meta = parsed as Record<string, unknown>;
    } catch {
      meta = null;
    }
  }
  const userId = meta?.userId;
  if (typeof userId !== "string" || userId.length === 0) return null;
  if (userId === MAX_AI_USER_ID) return null;

  const str = (v: unknown): string | null =>
    typeof v === "string" && v.length > 0 ? v : null;
  return {
    userId,
    username: p.identity,
    displayName: str(meta?.displayName) ?? str(p.name) ?? null,
    avatarUrl: str(meta?.avatarUrl),
    isCreator: meta?.isCreator === true,
  };
}

/** Every placeable person, deduped by userId (two tabs of one account are one
 *  listener) and sorted so the order is stable across events. */
export function collectLiveRoster(
  participants: Iterable<RawLiveParticipant>
): LiveParticipantRow[] {
  const byId = new Map<string, LiveParticipantRow>();
  for (const p of participants) {
    const row = readLiveParticipant(p);
    if (row && !byId.has(row.userId)) byId.set(row.userId, row);
  }
  return [...byId.values()].sort((a, b) =>
    a.username < b.username ? -1 : a.username > b.username ? 1 : 0
  );
}

/** Change-detection key: the bridge reports upward only when this moves. */
export function liveRosterKey(rows: LiveParticipantRow[]): string {
  return rows
    .map(
      (r) =>
        `${r.userId}|${r.username}|${r.displayName ?? ""}|${r.avatarUrl ?? ""}|${r.isCreator ? 1 : 0}`
    )
    .join("\n");
}

/** The listener rows of a REAL room: everyone connected who is not the host
 *  and not on stage, plus the viewer when they are a listener themselves.
 *
 *  The viewer comes from the room's own self-branch, not from LiveKit: the
 *  bridge reports REMOTE participants only, so a listener sees their own tile
 *  even before their session connects, and never twice. */
export function deriveLiveAudience(input: {
  live: LiveParticipantRow[];
  /** Stream.creatorId from GET /api/streams/[id], once hydrated. */
  creatorId: string | null;
  /** The displayed room host's handle (the opener's meta for a joiner). */
  roomHostUsername: string | null;
  /** userIds currently on stage (StreamHost rows minus the creator). */
  stageIds: ReadonlySet<string>;
  viewer: MobileHost;
  /** The viewer runs the room with host chrome (their own space). */
  isHost: boolean;
  /** The room's acting host id (the viewer, or the room host's tile id). */
  currentHostId: string;
}): MobileHost[] {
  const {
    live,
    creatorId,
    roomHostUsername,
    stageIds,
    viewer,
    isHost,
    currentHostId,
  } = input;

  const self: MobileHost[] =
    !isHost &&
    viewer.userId !== currentHostId &&
    viewer.userId !== creatorId &&
    !stageIds.has(viewer.userId)
      ? [{ ...viewer, isCreator: false }]
      : [];

  const others: MobileHost[] = [];
  const seen = new Set<string>([viewer.userId]);
  for (const r of live) {
    if (seen.has(r.userId)) continue;
    if (r.isCreator) continue;
    if (creatorId && r.userId === creatorId) continue;
    if (roomHostUsername && r.username === roomHostUsername) continue;
    if (r.userId === currentHostId) continue;
    if (stageIds.has(r.userId)) continue;
    if (r.username === viewer.username) continue;
    seen.add(r.userId);
    others.push({
      userId: r.userId,
      username: r.username,
      displayName: r.displayName,
      avatarUrl: r.avatarUrl,
      isCreator: false,
      badges: [],
    });
  }
  return [...self, ...others];
}
