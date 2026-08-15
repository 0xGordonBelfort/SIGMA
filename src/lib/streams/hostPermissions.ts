// Project a stage change onto the RUNNING LiveKit room.
//
// Every path that adds or removes a StreamHost row changes who is allowed to
// speak — but only for the NEXT token. LiveKit latches a participant's grants
// at connect and does not re-check them, so without this module a promoted
// listener has to leave and rejoin before their mic works, and a removed
// speaker keeps broadcasting until they happen to disconnect. The second half
// is the security half: "remove this person" has to mean now.
//
// This is the ONE place routes call after committing a host-row write.

import { prisma } from "@/lib/prisma";
import {
  setLiveRoomPublishPermission,
  type LivePermissionResult,
  listLiveKitParticipants,
} from "@/lib/livekit";

/**
 * Re-derive publish rights from the database and push the answer to the live
 * room. Call this AFTER the StreamHost row has been committed — the row is the
 * source of truth and this is a projection of it (see the ordering note in
 * src/lib/livekit.ts).
 *
 * The caller does NOT pass canPublish. It is recomputed here from the same
 * predicate the token route enforces at join time
 * (src/app/api/streams/[id]/token/route.ts: `stream.creatorId === user.id ||
 * stream.hosts.some(h => h.userId === user.id)`), so the live room and the
 * durable gate cannot drift apart. Two consequences worth stating out loud:
 *
 *   • Removing the CREATOR's host row does not silence them, because the
 *     creator check still passes — matching what they would get on rejoin.
 *     (PATCH /api/streams/[id] action:"removeHost" has no creator guard, unlike
 *     DELETE .../hosts/[userId]; deriving rather than assuming is what keeps
 *     that from becoming a live-mute bug.)
 *   • `leftAt` is deliberately NOT filtered on, because the token route does
 *     not filter on it either. Nothing in the codebase writes that column
 *     today; adding the filter here alone would desync the two gates.
 *
 * Never throws. Returns the projection outcome for the route to report.
 */
export async function projectHostPublishPermission(args: {
  streamId: string;
  /** Stream.roomName — read from the row, never reconstructed: auto-provisioned
   *  Sigma-launch rooms set roomName to the stream id rather than the
   *  `sigma-…` shape (see src/lib/stream/loadStreamRoomData.ts). */
  roomName: string;
  creatorId: string;
  /** The user whose stage status just changed. */
  userId: string;
  /** Short call-site label for logs, e.g. "requests/promote". */
  scope: string;
}): Promise<LivePermissionResult> {
  const { streamId, roomName, creatorId, userId, scope } = args;

  try {
    // LiveKit identity is User.username — both token issuance paths mint it
    // that way (local `createLiveKitToken` and the sidecar proxy body). It is
    // the mutable handle, so a username change mid-session would desync it
    // from the row; it is also the only key LiveKit knows, and every host
    // route is keyed by userId, which is why this lookup exists.
    const [user, hostRow] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { username: true },
      }),
      prisma.streamHost.findUnique({
        where: { streamId_userId: { streamId, userId } },
        select: { id: true },
      }),
    ]);

    const canPublish = userId === creatorId || !!hostRow;

    // ⚠️ RESOLVE THE PARTICIPANT BY IMMUTABLE userId, NOT BY USERNAME.
    //
    // LiveKit identity is User.username, which is MUTABLE: PATCH /api/me lets
    // any user rename themselves at will, mid-session. The LiveKit participant
    // record keeps the identity it joined with, so a username lookup goes
    // stale the moment the target renames.
    //
    // That is not a race, it is an EVASION — and it failed in the most
    // dangerous direction. A renamed co-host being removed would 404 the
    // lookup, which reads as "not in the room", and the moderator would be
    // told "They weren't connected, so there was nothing to cut off" while
    // that person was still publishing.
    //
    // The token mints an IMMUTABLE metadata.userId, and listLiveKitParticipants
    // already parses it. So: find the live participant whose metadata.userId
    // matches, and address THAT identity. The username is only a fallback for
    // the case where metadata is absent (older sessions).
    const live = await listLiveKitParticipants(roomName);
    const byUserId = live.find((p) => p.userId === userId);
    const identity = byUserId?.identity ?? user?.username ?? null;

    if (!identity) {
      console.warn(
        `[streams/stage] ${scope}: cannot address user=${userId} in LiveKit (no live participant, no username)`
      );
      return { status: "failed", mutedTracks: 0, stillPublishing: false };
    }

    // A userId present in the room under a DIFFERENT identity is precisely the
    // rename case. Log it, because "not_in_room" must never be reported for
    // someone we can actually see.
    if (byUserId && user?.username && byUserId.identity !== user.username) {
      console.warn(
        `[streams/stage] ${scope}: user=${userId} is in the room as "${byUserId.identity}" but the row says "${user.username}" — addressing the live identity`
      );
    }

    return await setLiveRoomPublishPermission({
      roomName,
      identity,
      canPublish,
      scope,
    });
  } catch (e) {
    // A projection failure must never turn into a failed moderation action —
    // the row is already committed and the next join will honour it.
    console.warn(`[streams/stage] ${scope}: projection threw`, e);
    return { status: "failed", mutedTracks: 0, stillPublishing: false };
  }
}
