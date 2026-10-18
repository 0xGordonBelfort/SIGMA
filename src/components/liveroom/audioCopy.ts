// audioCopy — every sentence the live room says when audio is NOT working.
//
// HOUSE GRAMMAR (matches the room's existing "Swaps aren't available in rooms
// yet — no trade was made."): state what is not happening, then state the
// consequence plainly, in the same breath. Never imply that something worked.
// A mic notice always ends by confirming that nothing went on air, because the
// one thing a speaker must never wonder is whether the room heard them.
//
// Kept in ONE module so the room, the mic bridge and any future surface all
// degrade with the same voice, and so the strings can be reviewed as copy
// rather than hunted through JSX.

/** Room-level: why there is no sound. */
export const AUDIO_COPY = {
  /** NEXT_PUBLIC_LIVEKIT_URL missing — the environment has no LiveKit at all. */
  unconfigured:
    "Live audio isn't set up in this environment — this room is showing without sound.",
  /** Token minted but the socket never came up, or the token call failed. */
  connectFailed: "Audio couldn't connect — you won't hear this space.",
  /** LiveKit is retrying the socket. Audio is DEAD for the duration, so
   *  the room says so rather than presenting as live. */
  reconnecting: "Audio dropped — reconnecting. You can't be heard right now.",
  /** We were connected and the session dropped. */
  connectionLost:
    "Audio dropped out — you're not hearing this space right now.",
  // The three server gate codes. Byte-identical to the strings the room has
  // shipped since the subscriber gate landed — do not reword without also
  // checking SubscriberGateOverlay, which says the same thing with a price.
  subscriberOnly: "This space is for subscribers only.",
  accessRequired: "Request access to listen to this space.",
  tokenGate: "You need the required token to enter this space.",
} as const;

/** Mic-level: why the local mic did not go on air. */
export const MIC_COPY = {
  /** No LiveKit session bound yet (still connecting, or unconfigured). */
  notReady:
    "Audio isn't connected yet, so your mic can't go on air — nothing was published.",
  /** The issued token carries canPublish:false — i.e. this viewer is audience.
   *
   *  The old sentence ended "…leave and rejoin to pick up mic rights." That
   *  advice is retired: promoting someone now pushes canPublish onto the
   *  RUNNING participant (setLiveRoomPublishPermission in src/lib/livekit.ts),
   *  and RoomMicBridge re-syncs off RoomEvent.ParticipantPermissionsChanged, so
   *  the mic unlocks in place. What replaces it deliberately promises nothing
   *  about timing — it states the precondition, which stays true even in an
   *  environment whose server-side LIVEKIT_URL is missing and where the live
   *  push is therefore a no-op. */
  notPermitted:
    "You're in this space as a listener, so your mic can't go on air — nothing was published. A host has to bring you up to the stage first.",
  /** The server has this person ON STAGE but their running session still
   *  holds a listener grant (the live push failed, or LiveKit isn't
   *  configured server-side). The host has nothing left to do; a fresh
   *  session picks the grant up. */
  onStageNoGrant:
    "You're on stage, but this session hasn't picked up your mic yet — close the space and reopen it to speak. Nothing was published.",
  /** On stage but force-muted by a host. */
  onStageMuted:
    "A host muted you, so your mic can't go on air — nothing was published.",
  /** Browser permission prompt was denied or previously blocked. */
  blocked:
    "Microphone access is blocked in your browser — allow it in site settings and tap the mic again. Nothing was published.",
  /** No capture device. */
  noDevice:
    "No microphone was found on this device — nothing was published.",
  /** Device held by another application. */
  inUse:
    "Your microphone is in use by another app — close it and tap the mic again. Nothing was published.",
  /** Anything else. */
  unknown: "Couldn't turn your microphone on — nothing was published.",
} as const;

/**
 * Stage moderation — what the HOST is told after bringing someone up or taking
 * them down. Same house grammar, aimed at the person who acted.
 *
 * Two truths have to travel together, because they can disagree: the stage
 * change is always durable (the StreamHost row is committed before LiveKit is
 * ever called), while the LIVE half can fail independently — an environment
 * with no server-side LIVEKIT_URL, a participant who is not connected, or a
 * LiveKit error. So every sentence below confirms the durable half first and
 * then says plainly what did or did not happen on air. None of them claims a
 * live change that did not occur.
 *
 * The alarming case is REVOKE + stillPublishing: the moderator asked for
 * someone to be cut off and they are still audible. That must never be
 * softened into a generic success.
 */
export const STAGE_COPY = {
  grant: {
    applied: "They're up on stage — their mic works now.",
    notInRoom:
      "They're up on stage. They aren't in the room right now, so their mic will be live as soon as they join.",
    notConfigured:
      "They're up on stage, but live audio isn't set up in this environment — their mic won't work until they rejoin.",
    failed:
      "They're up on stage, but the live room didn't take the change — they'll need to rejoin before their mic works.",
  },
  revoke: {
    applied: "They're off the stage and off the air.",
    /** Permission was pulled and we still measured an unmuted track. */
    stillPublishing:
      "They're off the stage and can't come back up, but a track of theirs is still live — they may still be audible until they disconnect.",
    notInRoom:
      "They're off the stage. They weren't connected, so there was nothing to cut off.",
    notConfigured:
      "They're off the stage and can't rejoin as a speaker, but live audio isn't set up in this environment — nothing was cut off, so they stay on air until they leave.",
    failed:
      "They're off the stage and can't rejoin as a speaker, but the live room didn't take the change — they may still be audible until they leave.",
  },
} as const;

/** The `live` object every stage route now returns alongside `ok: true`. */
export interface StageChangeResult {
  status: "applied" | "not_in_room" | "not_configured" | "failed";
  mutedTracks: number;
  stillPublishing: boolean;
}

/**
 * One honest sentence for a stage change, given what the server reported.
 * `direction` is what the host asked for, not what happened.
 */
export function describeStageChange(
  direction: "grant" | "revoke",
  live: StageChangeResult | null | undefined
): string {
  // No `live` block at all — an older client/route pairing. Say only what we
  // actually know, which is that the row was written.
  if (!live) {
    return direction === "grant"
      ? "They're up on stage."
      : "They're off the stage and can't come back up.";
  }
  const copy = STAGE_COPY[direction];
  switch (live.status) {
    case "applied":
      return direction === "revoke" && live.stillPublishing
        ? STAGE_COPY.revoke.stillPublishing
        : copy.applied;
    case "not_in_room":
      return copy.notInRoom;
    case "not_configured":
      return copy.notConfigured;
    default:
      return copy.failed;
  }
}

/**
 * Map a getUserMedia / LiveKit publish failure to one honest sentence.
 * Mirrors AudioSpaceLayout's mapping (the legacy /streams room) so both rooms
 * explain a denied mic the same way — minus its `[mic] ▶` console spam.
 */
export function describeMicError(err: unknown): string {
  const e = err as { name?: string; message?: string } | null;
  switch (e?.name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
      return MIC_COPY.blocked;
    case "NotFoundError":
    case "DevicesNotFoundError":
      return MIC_COPY.noDevice;
    case "NotReadableError":
    case "TrackStartError":
      return MIC_COPY.inUse;
    default:
      return e?.message
        ? `Couldn't turn your microphone on: ${e.message}. Nothing was published.`
        : MIC_COPY.unknown;
  }
}

/**
 * The room's non-blocking status pill text for a given connection state, or
 * null when there is nothing honest to say (idle = no session was ever
 * expected here, e.g. the standalone design preview or a fixture space).
 */
export function describeAudioFailure(
  status: string,
  errorCode: string | null
): string | null {
  if (status === "unavailable") return AUDIO_COPY.unconfigured;
  // Surfaced WHILE the socket retries — audio is dead for the duration and
  // the room must not present as live. Clears itself on Reconnected.
  if (status === "reconnecting") return AUDIO_COPY.reconnecting;
  if (status !== "failed") return null;
  switch (errorCode) {
    case "SUBSCRIBER_ONLY":
      return AUDIO_COPY.subscriberOnly;
    case "ACCESS_REQUEST_REQUIRED":
      return AUDIO_COPY.accessRequired;
    case "TOKEN_GATE_FAILED":
      return AUDIO_COPY.tokenGate;
    case "CONNECTION_LOST":
      return AUDIO_COPY.connectionLost;
    default:
      return AUDIO_COPY.connectFailed;
  }
}
