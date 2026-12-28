// Which room ids are DEMO rooms — the one contract every list, entry point
// and the live room itself agree on. Pure, zero imports: safe on client and
// server alike.
//
// The live room used to call a room "real" whenever its id did not start
// with `space-`, so every other fixture id below opened as a REAL room: it
// POSTed for a LiveKit token that 404'd, bound server chat to a stream that
// does not exist, and showed an empty roster instead of the demo.
//
// Prefixes and where they come from:
//   space-<handle>   synthesized demo rooms (header Live Spaces drawer,
//                    community / frat pins, dock ticket pills)
//   __fake_          FAKE_LIVE_SPACES (src/lib/fake-live-spaces.ts), injected
//                    by /api/streams/live, discovery and profile fallbacks
//   __demo_          demo token lives on the Live page (livePageData.ts)
//   ls_              MOCK_LIVE_SPACES (src/lib/mock-content.ts) and the Live
//                    page's DEMO_CONTENT_ROOMS (livePageData.ts)
//   sigma-live-      bridge rows the old room upserted on visit, with the
//                    VIEWER as creator (src/lib/stream/loadStreamRoomData.ts);
//                    demo creator rows in liveSpaces.ts also carry this shape
export const DEMO_ROOM_ID_PREFIXES = [
  "space-",
  "__fake_",
  "__demo_",
  "ls_",
  "sigma-live-",
] as const;

export function isDemoRoomId(id: string | null | undefined): boolean {
  return (
    typeof id === "string" && DEMO_ROOM_ID_PREFIXES.some((p) => id.startsWith(p))
  );
}

/** Whose room a synthesized one is, which carries nothing but their handle. */
const OF_HANDLE = DEMO_ROOM_ID_PREFIXES[0];
export const demoRoomHandle = (id: string): string | null =>
  id.startsWith(OF_HANDLE) ? id.slice(OF_HANDLE.length) || null : null;

/** The admin audio harness (/streams/test-audio-space) upserts a LIVE row
 *  with this id on every visit. It is a real DB row but never a real space. */
export const TEST_AUDIO_SPACE_ID = "test-audio-space";

/** May this Stream row appear in a list of real spaces? */
export function isListableStreamId(id: string): boolean {
  return !isDemoRoomId(id) && id !== TEST_AUDIO_SPACE_ID;
}
