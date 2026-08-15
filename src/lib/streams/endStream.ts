// One-live-per-account enforcement.
//
// The platform shows a single live space per account — the /streams read path
// dedupes by host (see livePageData.ts). Enforce the same invariant at WRITE
// time: when a host starts a new live space, supersede any OTHER stream still
// marked LIVE for that account. Otherwise a stale/ghost row (egress died, the
// host closed the tab, a local test was abandoned) lingers as status=LIVE, and
// the dedupe can surface it — including a just-went-live VIDEO row whose egress
// hasn't published yet — instead of the real space, leaving the hero/cards stuck
// on the cover image with no player.
//
// Each superseded stream is torn down the SAME way the manual "end space" route
// does (src/app/api/streams/[id]/end): flip LIVE→ENDED, disconnect any clients,
// stop the Max-bot, and stop egress (which clears hlsUrl). The LIVE→ENDED flip
// is atomic + awaited — that's what removes the ghost from the live query — while
// the slower broadcast/bot/egress teardown is fire-and-forget so going live never
// blocks on it.
import { prisma } from "@/lib/prisma";
import { supabaseAdmin } from "@/lib/supabase/server";
import { onStreamEnded } from "@/lib/max/bot-lifecycle";
import { endLiveKitRoom } from "@/lib/livekit";
import { stopStreamEgress } from "./egress";

/** Best-effort teardown for a stream that was just flipped to ENDED — mirrors the
 *  end-space route's side effects. Every call swallows its own errors; this never
 *  throws and is intentionally not awaited by callers. */
function teardownEndedStream(id: string, roomName: string): void {
  // Tell any connected clients to disconnect / navigate away.
  supabaseAdmin
    .channel(`stream:${id}`)
    .send({ type: "broadcast", event: "ended", payload: {} })
    .catch(() => {});
  // Stop the Max-bot if one is in the room (idempotent no-op otherwise).
  onStreamEnded(id).catch(() => {});
  // Stop the live HLS egress + clear hlsUrl/egressId so the card stops pointing
  // at a now-dead playlist (stopStreamEgress reads egressId, so we must NOT null
  // it before this runs). Then close the LiveKit room, so a superseded ghost
  // space cannot keep carrying live audio between whoever is still connected —
  // chained after egress so EGRESS_COMPLETE still lands (see end/route.ts).
  stopStreamEgress(id)
    .catch(() => {})
    .then(() => endLiveKitRoom(roomName, "streams/supersede"))
    .catch(() => {});
}

/**
 * Supersede every OTHER live stream for a host when one goes live, enforcing one
 * live space per account. The LIVE→ENDED flip is atomic (so a concurrent
 * end/go-live can't double-run teardown) and awaited (so the ghost rows are gone
 * from the live query by the time this resolves); the heavier teardown runs
 * fire-and-forget. Never throws — a failure here must not block the new space
 * going live.
 *
 * Accepted race: if a host fires two go-lives at the same instant, each may
 * supersede the other (ending with zero live rather than two). It's self-healing
 * (the next go-live is clean), leaks no egress (each ENDED row stops its own),
 * and the read-path dedupe tolerates a transient duplicate — so we don't add
 * locking for it.
 */
export async function endOtherLiveStreamsForHost(args: {
  creatorId: string;
  exceptStreamId: string;
}): Promise<void> {
  const stale = await prisma.stream
    .findMany({
      where: {
        creatorId: args.creatorId,
        status: "LIVE",
        id: { not: args.exceptStreamId },
      },
      // roomName is needed to close the LiveKit room in the teardown below.
      // Always read from the column, never rebuilt from the id: auto-provisioned
      // Sigma-launch rooms set roomName = id rather than the `sigma-…` shape.
      select: { id: true, roomName: true },
    })
    .catch((e) => {
      console.warn(
        `[streams/oneLive] stale lookup failed host=${args.creatorId}:`,
        e
      );
      return [] as { id: string; roomName: string }[];
    });
  if (!stale.length) return;

  await Promise.all(
    stale.map(async ({ id, roomName }) => {
      const flipped = await prisma.stream
        .updateMany({
          where: { id, status: "LIVE" },
          data: { status: "ENDED", endedAt: new Date() },
        })
        .catch((e) => {
          console.warn(
            `[streams/oneLive] supersede flip failed stream=${id}:`,
            e
          );
          return { count: 0 };
        });
      // count 0 ⇒ another end/go-live raced us to it; skip the duplicate teardown.
      if (!flipped.count) return;
      console.info(
        `[streams/oneLive] superseded stale LIVE stream=${id} host=${args.creatorId}`
      );
      teardownEndedStream(id, roomName);
    })
  );
}
