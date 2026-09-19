// LiveKit CLIENT configuration predicate — the one place the browser decides
// whether live audio is available in this environment.
//
// WHY THIS EXISTS. Three separate client call sites used to read
// `process.env.NEXT_PUBLIC_LIVEKIT_URL` inline and each invented its own
// fallback (`?? ""`, `?? null`, an early return). When the var is missing —
// which is the case on the real-prod `sigma` project's Production env today —
// every one of them degrades SILENTLY: no socket opens, no error is raised,
// and the room paints its full broadcast chrome with a mic button that does
// nothing. A dead mic that looks live is the worst possible failure mode for
// a live-audio product, so the "is this configured?" question gets ONE
// answer, and callers are expected to say so out loud when it is `null`.
//
// Mirrors getEgressConfig() (src/lib/streams/egress.ts) deliberately:
//   • returns null instead of throwing — an unprovisioned env is a known
//     quiet skip, not a crash;
//   • warns at most once per process;
//   • names the missing variable, NEVER its value.
//
// Server-side config is NOT resolved here. `createLiveKitToken` throws on a
// missing LIVEKIT_API_KEY / LIVEKIT_API_SECRET and `getRoomService()` returns
// null — both already exist in src/lib/livekit.ts, and pulling server secrets
// into a module that client components import would inline them as `undefined`
// in the browser bundle and invite exactly the confusion this file removes.

export interface LiveKitClientConfig {
  /** The wss:// URL the browser connects to. */
  serverUrl: string;
}

// One-shot guard so the warning fires at most once per process/page load.
let _warnedUnconfigured = false;

/**
 * Resolve the browser-side LiveKit config, or null when live audio is not
 * provisioned for this environment.
 *
 * `process.env.NEXT_PUBLIC_LIVEKIT_URL` must stay written out as that literal
 * expression — Next.js inlines public env vars by textual substitution at
 * build time, so destructuring or dynamic indexing would resolve to undefined
 * in the client bundle.
 */
export function getLiveKitClientConfig(): LiveKitClientConfig | null {
  const serverUrl = process.env.NEXT_PUBLIC_LIVEKIT_URL;
  if (!serverUrl) {
    if (!_warnedUnconfigured) {
      _warnedUnconfigured = true;
      // Names only. Never log the URL, key or token.
      console.warn(
        "[livekit] NEXT_PUBLIC_LIVEKIT_URL is not set — live audio is disabled in this environment. Rooms render without sound and say so."
      );
    }
    return null;
  }
  return { serverUrl };
}

/** True when the browser can open a LiveKit session at all. */
export function isLiveKitConfigured(): boolean {
  return getLiveKitClientConfig() !== null;
}
