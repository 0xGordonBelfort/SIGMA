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
  /** The issued token carries canPublish:false — i.e. this viewer is audience. */
  notPermitted:
    "You're in this space as a listener, so your mic can't go on air — nothing was published. If a host just brought you up, leave and rejoin to pick up mic rights.",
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
