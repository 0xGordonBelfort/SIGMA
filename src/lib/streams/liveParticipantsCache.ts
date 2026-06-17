// Module-level TTL cache for LiveKit participant lookups on the Live page.
//
// getLivePageData() hits LiveKit once per LIVE stream on every (force-dynamic)
// /streams navigation; that uncached fan-out is on the critical path before the
// page can paint. Listener counts staling by up to TTL is imperceptible, and
// storing the IN-FLIGHT promise dedupes concurrent renders / overlapping
// navigations asking about the same room. Keyed by roomName (1:1 with stream
// id). Mirrors the feed's listParticipantsCached (src/lib/posts.ts) so the Live
// page shares the feed's caching behaviour instead of re-hitting LiveKit raw.
import "server-only";

import { listLiveKitParticipants } from "@/lib/livekit";

const PARTICIPANTS_TTL_MS = 12_000;
const participantsCache = new Map<
  string,
  { at: number; promise: ReturnType<typeof listLiveKitParticipants> }
>();

export function listParticipantsCached(roomName: string) {
  const hit = participantsCache.get(roomName);
  if (hit && Date.now() - hit.at < PARTICIPANTS_TTL_MS) return hit.promise;
  const promise = listLiveKitParticipants(roomName).catch((err) => {
    // listLiveKitParticipants resolves [] on failure today; if that ever
    // changes, don't pin a rejection in the cache for a full TTL.
    participantsCache.delete(roomName);
    throw err;
  });
  participantsCache.set(roomName, { at: Date.now(), promise });
  return promise;
}
