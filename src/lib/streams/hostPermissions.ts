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
/**
 * Find the LiveKit identity for an app user in a running room.
 *
 * ⚠️ RESOLVES BY IMMUTABLE metadata.userId, NOT BY USERNAME — see the long
 * note at the call site below. Extracted so that kick and ban address people
 * exactly the way a permission change does: three moderation paths resolving
 * identity three different ways is how one of them ends up addressing the
 * wrong participant, or none.
 *
 * Returns null only when the user can be addressed no way at all.
 */
export async function resolveLiveParticipantIdentity(args: {
  roomName: string;
  userId: string;
  scope: string;
}): Promise<{ identity: string | null; inRoom: boolean }> {
  const { roomName, userId, scope } = args;

  const [user, live] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { username: true },
    }),
    listLiveKitParticipants(roomName),
  ]);

  const byUserId = live.find((p) => p.userId === userId);

  if (byUserId) {
    // A userId present in the room under a DIFFERENT identity is precisely the
    // rename case. Log it, because "not_in_room" must never be reported for
    // someone we can actually see.
    if (user?.username && byUserId.identity !== user.username) {
      console.warn(
        `[streams/stage] ${scope}: user=${userId} is in the room as "${byUserId.identity}" but the row says "${user.username}" — addressing the live identity`
      );
    }
    return { identity: byUserId.identity, inRoom: true };
  }

  // ── THE USERNAME FALLBACK, AND WHY IT IS NOW CONDITIONAL ─────────────────
  // It exists for sessions that connected before the token minted an
  // immutable metadata.userId, where matching on userId finds nothing.
  //
  // Unconditionally, though, it can point moderation AT THE WRONG PERSON.
  // Usernames are mutable and, once vacated, re-registerable: if the target
  // renames and somebody else takes their old handle, that handle now belongs
  // to an innocent participant — and muting or KICKING them is the failure we
  // would be causing ourselves, in a moderator's name.
  //
  // So the fallback is only used when nobody in the room is currently holding
  // that username under a different userId. When someone is, we refuse to
  // address anyone rather than address the wrong someone.
  const username = user?.username ?? null;
  if (!username) return { identity: null, inRoom: false };

  // ⚠️ NO `p.userId &&` TRUTHINESS CLAUSE HERE. Requiring a userId would make
  // exactly the participant class this fallback exists for — sessions with no
  // immutable metadata.userId — invisible to the very check meant to protect
  // them, so the fallback could still address one of them by handle alone.
  // An identity match whose userId is ABSENT is just as unproven as one whose
  // userId differs; both are "someone else is holding this handle".
  const impostor = live.find(
    (p) => p.identity === username && p.userId !== userId
  );
  if (impostor) {
    console.warn(
      `[streams/stage] ${scope}: refusing to address user=${userId} by username "${username}" — that identity is currently held by user=${impostor.userId}`
    );
    return { identity: null, inRoom: false };
  }

  return { identity: username, inRoom: false };
}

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

  /* Hoisted OUT of the try so the failure returns below can report honestly.
     They used to hard-code `stillPublishing: false` — "confirmed silent" — on
     paths where nothing was confirmed at all: we could not address the target,
     or the whole projection threw. On a REVOKE that reads as success to the
     moderator while the person is still on air. Seeded `true` so that a throw
     before the derivation even runs still errs toward "may be audible". */
  let intendedCanPublish = true;

  try {
    // LiveKit identity is User.username — both token issuance paths mint it
    // that way (local `createLiveKitToken` and the sidecar proxy body). It is
    // the mutable handle, so a username change mid-session would desync it
    // from the row; it is also the only key LiveKit knows, and every host
    // route is keyed by userId, which is why this lookup exists.
    const hostRow = await prisma.streamHost.findUnique({
      where: { streamId_userId: { streamId, userId } },
      select: { id: true, mutedAt: true },
    });

    // ── FORCE-MUTE IS PART OF THE DERIVATION, NOT A SEPARATE SWITCH ─────────
    // Everything about this projection assumes ONE answer to "may this person
    // speak?", recomputed from the database on every call. A force-mute that
    // lived anywhere else would be silently undone the next time any unrelated
    // path projected — promoting a co-host, accepting an invite, ending a
    // stage request — because that path would recompute `canPublish` as true
    // and hand the mic back to someone a moderator had just muted.
    //
    // The creator's own row is deliberately still short-circuited: they cannot
    // be force-muted in their own space, which is the same rule that stops
    // `removeHost` from silencing them (see the note above).
    const canPublish =
      userId === creatorId || (!!hostRow && hostRow.mutedAt == null);
    intendedCanPublish = canPublish;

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
    // already parses it — see resolveLiveParticipantIdentity above, which kick
    // and ban share so all three paths address the same person the same way.
    const { identity } = await resolveLiveParticipantIdentity({
      roomName,
      userId,
      scope,
    });

    if (!identity) {
      console.warn(
        `[streams/stage] ${scope}: cannot address user=${userId} in LiveKit (no live participant, no username)`
      );
      return {
        status: "failed",
        mutedTracks: 0,
        stillPublishing: !intendedCanPublish,
      };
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
    return {
      status: "failed",
      mutedTracks: 0,
      stillPublishing: !intendedCanPublish,
    };
  }
}
