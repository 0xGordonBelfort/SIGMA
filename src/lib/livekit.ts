// LiveKit token issuance + room introspection — used in API route handlers
// and server-side rendering of timeline cards.
import { AccessToken, RoomServiceClient } from "livekit-server-sdk";

export type LiveKitGrants = {
  identity: string;
  name?: string;
  roomName: string;
  canPublish?: boolean;
  canSubscribe?: boolean;
  canPublishData?: boolean;
  /** JSON metadata visible to all participants (avatar, displayName, etc.) */
  metadata?: string;
};

export async function createLiveKitToken({
  identity,
  name,
  roomName,
  canPublish = true,
  canSubscribe = true,
  canPublishData = true,
  metadata,
}: LiveKitGrants): Promise<string> {
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  if (!apiKey || !apiSecret) {
    throw new Error("LIVEKIT_API_KEY / LIVEKIT_API_SECRET not configured");
  }

  const at = new AccessToken(apiKey, apiSecret, {
    identity,
    name,
    ttl: "10m",
    metadata,
  });

  at.addGrant({
    room: roomName,
    roomJoin: true,
    canPublish,
    canSubscribe,
    canPublishData,
  });

  return at.toJwt();
}

// ──────────────────────────────────────────────────────────
// Room participant introspection
// ──────────────────────────────────────────────────────────
/**
 * The three SERVER-side vars every RoomServiceClient needs. Resolved in one
 * place so the introspection client and the moderation client below can never
 * disagree about whether LiveKit is provisioned.
 *
 * NOTE this is `LIVEKIT_URL`, NOT `NEXT_PUBLIC_LIVEKIT_URL`. They are different
 * variables with different resolution (the public one is inlined textually at
 * build time; this one is read at runtime), so an environment can easily have
 * one and not the other — see src/lib/livekit-config.ts.
 */
function resolveRoomServiceEnv():
  | { url: string; apiKey: string; apiSecret: string }
  | null {
  const url = process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  if (!url || !apiKey || !apiSecret) return null;
  return { url, apiKey, apiSecret };
}

// Lazily-built singleton — cheaper than instantiating per-call when timelines
// fan out a dozen LIVE streams in a single render pass.
let _roomService: RoomServiceClient | null = null;
function getRoomService(): RoomServiceClient | null {
  const env = resolveRoomServiceEnv();
  if (!env) return null;
  if (!_roomService) {
    _roomService = new RoomServiceClient(env.url, env.apiKey, env.apiSecret);
  }
  return _roomService;
}

// A SECOND client, for moderation only, with a short request timeout. The SDK
// default is 60s — acceptable for a background timeline fetch, unacceptable
// inside a "remove this disruptive speaker" request, where the moderator is
// watching a spinner. Separate instance so tightening this can never slow or
// change the timeline introspection path above.
const MODERATION_TIMEOUT_SECONDS = 5;
let _moderationRoomService: RoomServiceClient | null = null;
function getModerationRoomService(): RoomServiceClient | null {
  const env = resolveRoomServiceEnv();
  if (!env) return null;
  if (!_moderationRoomService) {
    _moderationRoomService = new RoomServiceClient(
      env.url,
      env.apiKey,
      env.apiSecret,
      { requestTimeout: MODERATION_TIMEOUT_SECONDS }
    );
  }
  return _moderationRoomService;
}

export interface LiveKitParticipantSummary {
  identity: string;
  userId: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  isCreator: boolean;
  /**
   * Whether the participant has at least one published, unmuted CAMERA
   * track right now. Drives the timeline live-card video preview that
   * swaps in the live feed when the host's camera is on.
   */
  hasCameraOn: boolean;
}

/**
 * Fetch the current participant list for a LiveKit room. Returns [] if the
 * room is empty / not found / LiveKit is unreachable so callers can fall back
 * to "no listeners" gracefully on the timeline.
 */
export async function listLiveKitParticipants(
  roomName: string
): Promise<LiveKitParticipantSummary[]> {
  const svc = getRoomService();
  if (!svc) return [];
  try {
    const participants = await svc.listParticipants(roomName);
    return participants.map((p) => {
      let meta: any = {};
      try {
        meta = p.metadata ? JSON.parse(p.metadata) : {};
      } catch {
        /* malformed metadata — fall back to defaults */
      }
      // Detect a published+unmuted camera track. The LiveKit SDK encodes
      // track source as a numeric enum (CAMERA = 1) and exposes a
      // `muted` flag. We fall through to a string check too in case a
      // future SDK upgrade swaps to string sources.
      const hasCameraOn = (p.tracks ?? []).some((t: any) => {
        const isCamera = t.source === 1 || t.source === "CAMERA";
        return isCamera && !t.muted;
      });
      return {
        identity: p.identity,
        userId: meta.userId ?? null,
        displayName: meta.displayName ?? null,
        avatarUrl: meta.avatarUrl ?? null,
        isCreator: !!meta.isCreator,
        hasCameraOn,
      };
    });
  } catch {
    return [];
  }
}

// ──────────────────────────────────────────────────────────
// Live moderation — projecting host rows onto the RUNNING room
// ──────────────────────────────────────────────────────────
//
// WHY THIS EXISTS. A LiveKit access token is validated at CONNECT; its grants
// are then latched into the server-side participant record for the life of the
// session. They do NOT expire mid-session. So the 10-minute token TTL in
// createLiveKitToken is not a revoke window: a demoted co-host keeps
// canPublish:true until they disconnect — minutes, hours, the whole space.
// Writing a StreamHost row (or deleting one) therefore only changes what the
// NEXT token says. The running room hears nothing about it.
//
// These helpers close that gap. The database stays the source of truth — every
// join re-derives allowPublish from StreamHost in
// src/app/api/streams/[id]/token/route.ts — and the LiveKit call is a
// PROJECTION of the row that was just written. Hence the ordering rule every
// call site follows: COMMIT THE ROW FIRST, project second.
//
//   • row committed, projection fails  → the grant/revoke is durable and takes
//     effect on their next (re)connect. Degraded, but converging, and for a
//     revoke the durable gate is already shut so they cannot come back as a
//     publisher.
//   • projection first, row write fails → LiveKit and the database disagree in
//     the UNSAFE direction: a revoked speaker whose StreamHost row survived
//     simply rejoins with publish rights. That ordering is never used.
//
// A failed projection is REPORTED, never swallowed and never converted into a
// failed moderation action.

/**
 * Outcome of projecting a host-row change onto the live room. Every value is
 * meant to be surfaced — the route must never claim a live change that did not
 * happen. See STAGE_COPY in src/components/liveroom/audioCopy.ts for the
 * sentence each one gets.
 */
export type LivePermissionStatus =
  /** The connected participant's permission was actually changed. */
  | "applied"
  /** Nobody with that identity is connected right now — nothing to change. */
  | "not_in_room"
  /** LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET absent in this env. */
  | "not_configured"
  /** LiveKit was called and did not succeed (network, timeout, 401, 5xx). */
  | "failed";

export interface LivePermissionResult {
  status: LivePermissionStatus;
  /**
   * REVOKE ONLY — how many in-flight published tracks we explicitly muted.
   * May be 0 on a successful revoke either because they were not publishing,
   * or because the permission downgrade already unpublished them.
   */
  mutedTracks: number;
  /**
   * REVOKE ONLY — ground truth, re-read AFTER the flip and the mute sweep:
   * does this participant still have an unmuted published track? `true` is the
   * one outcome a moderator must be told about, because it means the person
   * they removed is still audible. Always false for a grant (not measured).
   */
  stillPublishing: boolean;
}

/**
 * Twirp reports "no such participant" / "no such room" as a 404. That is the
 * NORMAL case for us, not an error: hosts get promoted from a listener card or
 * an invite accepted before they have joined, and revokes land on people who
 * already closed the tab. Either way the durable gate in token/route.ts gives
 * them the right grants when they do connect.
 */
function isLiveKitNotFound(e: unknown): boolean {
  const err = e as { status?: number; code?: string } | null;
  return err?.status === 404 || err?.code === "not_found";
}

/** Shape returned by RoomServiceClient.getParticipant, without importing the
 *  protobuf package directly into this module. */
type LiveKitParticipantInfo = Awaited<
  ReturnType<RoomServiceClient["getParticipant"]>
>;

/** One-shot guard so the unconfigured warning fires at most once per process. */
let _warnedModerationUnconfigured = false;

function logLiveKitCallFailure(scope: string, e: unknown): void {
  const err = e as { status?: number; code?: string; message?: string } | null;
  // Names and status codes only — never the key, secret or URL.
  const hint =
    err?.status === 401 || err?.status === 403
      ? " — LIVEKIT_API_KEY may lack roomAdmin rights (token issuance would still work, so this is invisible outside these logs)"
      : "";
  console.warn(
    `[livekit/moderation] ${scope} failed (status=${err?.status ?? "?"} code=${
      err?.code ?? "?"
    })${hint}`
  );
}

/**
 * Grant or revoke publish rights on a participant who is connected RIGHT NOW.
 *
 * Never throws. An unprovisioned environment, an absent participant and a
 * LiveKit error are all reported as statuses so the caller can answer honestly
 * instead of failing a moderation action that already succeeded in the DB.
 *
 * On revoke this additionally force-mutes whatever they are publishing. LiveKit
 * *may* unpublish on a permission downgrade by itself, but that is
 * version-dependent behaviour we deliberately do not rely on: the permission is
 * flipped FIRST (so nothing new can go up, and they cannot unmute themselves
 * back), then the in-flight tracks are muted, then the participant is re-read
 * to confirm silence.
 */
export async function setLiveRoomPublishPermission(args: {
  roomName: string;
  /** LiveKit identity — this app mints tokens with identity = User.username. */
  identity: string;
  canPublish: boolean;
  /** Short call-site label for logs, e.g. "requests/promote". */
  scope: string;
}): Promise<LivePermissionResult> {
  // MODERATION_TIMEOUT_SECONDS bounds each individual round trip, but a revoke
  // makes several (read, flip, one mute per live track, verify), so the
  // sequence needs its own ceiling — a moderator is watching a spinner. On
  // expiry we report "failed", which for a revoke renders as the pessimistic
  // "they may still be audible" sentence. The in-flight calls are NOT aborted:
  // they may well land a moment later, and the durable row is already written
  // either way, so letting them finish is strictly better than cancelling.
  return Promise.race([
    applyLiveRoomPublishPermission(args),
    new Promise<LivePermissionResult>((resolve) =>
      setTimeout(() => {
        console.warn(
          `[livekit/moderation] ${args.scope} exceeded ${STAGE_DEADLINE_MS}ms — reporting unconfirmed`
        );
        resolve({ status: "failed", mutedTracks: 0, stillPublishing: !args.canPublish });
      }, STAGE_DEADLINE_MS)
    ),
  ]);
}

const STAGE_DEADLINE_MS = 8_000;

async function applyLiveRoomPublishPermission(args: {
  roomName: string;
  identity: string;
  canPublish: boolean;
  scope: string;
}): Promise<LivePermissionResult> {
  const { roomName, identity, canPublish, scope } = args;
  /* ⚠️ `stillPublishing: !canPublish` IS THE HONEST DEFAULT ON EVERY PATH
     WHERE THE REVOKE DID NOT DEMONSTRABLY HAPPEN — the same convention the
     deadline race at the top of setLiveRoomPublishPermission already uses.

     These paths used to hard-code `false`, which reads as "confirmed silent"
     to every caller and to the moderator's UI. But nothing was confirmed: on
     a revoke we could not even reach LiveKit, so the target is still
     connected with the permissions they had, still on air. Claiming silence
     we never verified is the one thing this module is not allowed to do.

     For a GRANT, `!canPublish` is false, which is also correct — stillPublishing
     is documented as revoke-only and unmeasured for grants. */
  const idle: LivePermissionResult = {
    status: "not_configured",
    mutedTracks: 0,
    stillPublishing: !canPublish,
  };

  const svc = getModerationRoomService();
  if (!svc) {
    if (!_warnedModerationUnconfigured) {
      _warnedModerationUnconfigured = true;
      // Names only. Never log the URL, key or secret.
      console.warn(
        "[livekit/moderation] LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET not set — stage changes are saved but cannot be applied to a running room in this environment."
      );
    }
    return idle;
  }

  // 1. Read the participant. Three jobs at once: it tells us whether they are
  //    connected at all, it hands us the metadata + permission block we must
  //    preserve, and it gives us the track list for the revoke sweep.
  let before: LiveKitParticipantInfo;
  try {
    before = await svc.getParticipant(roomName, identity);
  } catch (e) {
    if (isLiveKitNotFound(e)) {
      return { status: "not_in_room", mutedTracks: 0, stillPublishing: false };
    }
    logLiveKitCallFailure(`${scope} getParticipant`, e);
    // Could not even READ them — see the `idle` note above.
    return { status: "failed", mutedTracks: 0, stillPublishing: !canPublish };
  }

  // 2. Flip the permission. UpdateParticipant replaces the permission block
  //    ATOMICALLY — "all desired permissions would need to be set" — so we
  //    spread what they already have and override only the two publish bits.
  //    canPublishData MIRRORS canPublish on purpose: token/route.ts grants it
  //    the same way, and letting a demoted speaker keep the data channel would
  //    re-open the listener-spoofing surface that decision closed.
  //
  //    metadata and name are passed back through EXPLICITLY rather than left
  //    undefined. Whether an omitted metadata field means "preserve" or "clear"
  //    is a server-version detail, and listLiveKitParticipants above parses
  //    that metadata for the timeline live-cards (userId / avatarUrl /
  //    displayName / isCreator) — clearing it would blank those cards.
  const basePermission = before.permission;
  try {
    await svc.updateParticipant(roomName, identity, {
      metadata: before.metadata,
      name: before.name,
      permission: {
        ...(basePermission ?? {}),
        // A connected participant should always carry a permission block. If
        // one is somehow missing, the protobuf zero value for canSubscribe is
        // FALSE — projecting that would deafen them as a side effect of a
        // publish change, so it is pinned true, matching every token we mint.
        canSubscribe: basePermission?.canSubscribe ?? true,
        canPublish,
        canPublishData: canPublish,
      },
    });
  } catch (e) {
    if (isLiveKitNotFound(e)) {
      // They disconnected between the read and the write.
      return { status: "not_in_room", mutedTracks: 0, stillPublishing: false };
    }
    logLiveKitCallFailure(`${scope} updateParticipant`, e);
    // The permission flip THREW: no track was muted, the sweep never ran.
    return { status: "failed", mutedTracks: 0, stillPublishing: !canPublish };
  }

  if (canPublish) {
    console.info(
      `[livekit/moderation] ${scope} granted publish room=${roomName} identity=${identity}`
    );
    return { status: "applied", mutedTracks: 0, stillPublishing: false };
  }

  // 3. Revoke only — cut the audio that is already on air. Muting a track that
  //    the permission flip already tore down 404s; that is success, not an
  //    error, so it is swallowed.
  const liveBefore = (before.tracks ?? []).filter((t) => !t.muted && !!t.sid);
  let mutedTracks = 0;
  for (const track of liveBefore) {
    try {
      await svc.mutePublishedTrack(roomName, identity, track.sid, true);
      mutedTracks += 1;
    } catch (e) {
      if (isLiveKitNotFound(e)) {
        // The permission downgrade already unpublished it — count it as cut.
        mutedTracks += 1;
      } else {
        logLiveKitCallFailure(`${scope} mutePublishedTrack`, e);
      }
    }
  }

  // 4. Re-read and report ground truth. This is the question the moderator
  //    actually has — "are they off the air?" — and answering it from a fresh
  //    read rather than from our own optimism is also what makes the "does
  //    this LiveKit version auto-unpublish on a permission downgrade?"
  //    question self-reporting in production logs.
  let stillPublishing = false;
  try {
    const after = await svc.getParticipant(roomName, identity);
    stillPublishing = (after.tracks ?? []).some((t) => !t.muted);
  } catch (e) {
    if (isLiveKitNotFound(e)) {
      // Gone from the room entirely ⇒ definitively silent.
      stillPublishing = false;
    } else {
      logLiveKitCallFailure(`${scope} getParticipant(verify)`, e);
      // Could not confirm. Fall back to what we know we did, and stay
      // pessimistic: any track we failed to cut is assumed still audible.
      stillPublishing = mutedTracks < liveBefore.length;
    }
  }

  console.info(
    `[livekit/moderation] ${scope} revoked publish room=${roomName} identity=${identity} mutedTracks=${mutedTracks} stillPublishing=${stillPublishing}`
  );
  return { status: "applied", mutedTracks, stillPublishing };
}

/**
 * Eject ONE participant from a running room — the live half of a kick/ban.
 *
 * `removeParticipant` disconnects them immediately and tears down everything
 * they were publishing, so it is strictly stronger than the permission flip
 * above; there is no track sweep to do afterwards and nothing left to verify.
 *
 * ⚠️ THIS ALONE IS NOT A BAN, AND THE DIFFERENCE IS THE WHOLE POINT. LiveKit
 * has no memory of an ejection: the moment they hit rejoin, the token route
 * mints a fresh token and they walk straight back in. What keeps them out is
 * the StreamBan row and the gate in api/streams/[id]/token/route.ts. So:
 *
 *   kick = this call only            → gone now, may return
 *   ban  = StreamBan row, then this  → gone now, and refused a token after
 *
 * and the row is always committed FIRST, for the same reason every other
 * moderation path in this file commits first: a successful eject on top of a
 * failed row write is someone who is out for three seconds and then back with
 * full rights, which is the failure direction that matters.
 *
 * Never throws. "not_in_room" is the normal outcome for banning someone who is
 * not currently connected, and it is a SUCCESS for the caller — the durable
 * gate is already shut.
 */
export async function removeLiveKitParticipant(args: {
  roomName: string;
  identity: string;
  scope: string;
}): Promise<LivePermissionStatus> {
  const { roomName, identity, scope } = args;
  const svc = getModerationRoomService();
  if (!svc) {
    if (!_warnedModerationUnconfigured) {
      _warnedModerationUnconfigured = true;
      console.warn(
        "[livekit/moderation] LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET not set — moderation is saved but cannot be applied to a running room in this environment."
      );
    }
    return "not_configured";
  }
  try {
    await svc.removeParticipant(roomName, identity);
    console.info(
      `[livekit/moderation] ${scope} removed room=${roomName} identity=${identity}`
    );
    return "applied";
  } catch (e) {
    // Not connected (or already gone) — the desired end state, reached
    // without us. Never reported as a failure.
    if (isLiveKitNotFound(e)) return "not_in_room";
    logLiveKitCallFailure(`${scope} removeParticipant`, e);
    return "failed";
  }
}

/**
 * Close a LiveKit room outright — the end-of-space revoke.
 *
 * Ending a stream used to flip the row to ENDED and stop egress while leaving
 * the LiveKit room running until its own empty-timeout, so anyone still
 * connected kept publishing to everyone else in a space the app considered
 * over. deleteRoom disconnects every participant at once, which is the
 * broadest revoke there is.
 *
 * Never throws, and returns a status for the same honesty reasons as above.
 * Call it AFTER stopStreamEgress has settled: deleting the room out from under
 * a running egress can land it in EGRESS_ABORTED instead of EGRESS_COMPLETE,
 * and the terminal EGRESS_COMPLETE webhook is what records the VOD replay URL.
 */
export async function endLiveKitRoom(
  roomName: string,
  scope: string
): Promise<LivePermissionStatus> {
  const svc = getModerationRoomService();
  if (!svc) return "not_configured";
  try {
    await svc.deleteRoom(roomName);
    console.info(`[livekit/moderation] ${scope} deleted room=${roomName}`);
    return "applied";
  } catch (e) {
    // Already gone (never created, or everyone left and it timed out) — the
    // desired end state, reached without us.
    if (isLiveKitNotFound(e)) return "not_in_room";
    logLiveKitCallFailure(`${scope} deleteRoom`, e);
    return "failed";
  }
}
