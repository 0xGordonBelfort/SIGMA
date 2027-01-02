// What a hold on Max's button comes to. Pure: no React, and no microphone.
//
// Founder, 2026-12-30: "Push-to-talk, walkie-talkie style: hold to speak, release to mute."

/** Let go before this, nothing was said: nothing shows, and nothing is sent. */
export const LEAST_HOLD_MS = 300;
/** A practice run has no microphone: a hold this long hears the next sentence of its list. */
export const PRACTICE_HOLD_MS = 500;

/** Whether what was held is sent. What the phone took the finger off (a call, its own question
 *  about the microphone) never is. */
export const isSaid = (heldMs: number, taken: boolean, least = LEAST_HOLD_MS): boolean => !taken && heldMs >= least;

const MP4 = "audio/mp4";
const OPUS = "audio/webm;codecs=opus";

/** What to record in: an iPhone's own kind on one, the others' elsewhere. Null: whatever the phone
 *  itself picks. */
export function recordType(apple: boolean, can: (type: string) => boolean): string | null {
  return (apple ? [MP4, OPUS] : [OPUS, MP4]).find(can) ?? null;
}

/** A recording is made out by its name too, where its kind alone is not believed. */
export function recordName(type: string): string {
  const kind = type.split(";")[0].trim().toLowerCase();
  return `said.${kind === "audio/webm" ? "webm" : kind === "audio/ogg" ? "ogg" : "m4a"}`;
}

/** How loud these samples are, 0 to 1. They stand around 128 (getByteTimeDomainData), and a voice at
 *  arm's length comes to a tenth or two of all there is: that is lit up well over halfway. */
export function loudness(samples: Uint8Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const s of samples) sum += ((s - 128) / 128) ** 2;
  return Math.min(1, Math.sqrt(sum / samples.length) * 5);
}

/** Why the microphone stayed shut, in one line: the browser's own name for it, off either way of
 *  listening. Null where there is nothing to say. */
export function micWords(name: string): string | null {
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "not-allowed":
    case "service-not-allowed":
      return "The microphone is off for Sigma. Turn it on in your browser's settings, or type.";
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "audio-capture":
      return "No microphone found. You can type instead.";
    case "NotReadableError":
    case "TrackStartError":
      return "Another app is using the microphone. Close it, or type.";
    case "network":
      return "Couldn't hear you. Check your connection, or type.";
    case "aborted":
    case "AbortError":
      return null;
    default:
      return "Can't use the microphone right now. You can type instead.";
  }
}

/** Nobody spoke, or nothing could be made out of it. */
export const NOT_CAUGHT = "I didn't catch that. Try again.";
