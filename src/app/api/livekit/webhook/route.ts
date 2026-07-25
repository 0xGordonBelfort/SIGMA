// LiveKit webhook receiver — the endpoint LiveKit POSTs lifecycle events to.
//
// Point the LiveKit project's webhook URL at this route (LiveKit Cloud → project
// settings → Webhooks, or the self-hosted `webhook` config). LiveKit delivers a
// SIGNED WebhookEvent; we verify it with WebhookReceiver (LiveKit api key/secret)
// and translate EGRESS events into Stream.hlsUrl writes so /streams cards can
// play the live per-card preview:
//
//   egress status ACTIVE                         → publish Stream.hlsUrl
//   egress status ENDING/COMPLETE/FAILED/ABORTED/ → clear Stream.hlsUrl
//   LIMIT_REACHED                                   (defensive — the stream-end
//                                                    stop already clears it, but
//                                                    egress can also die on its
//                                                    own mid-stream)
//
// We correlate an event to a stream via EgressInfo.egressId, the Stream.egressId
// @unique column that startStreamEgress() persists. The published URL is built
// from hlsPublicUrl() — the SAME helper the egress producer uses — so the read
// URL provably matches what egress wrote.
//
// This is NOT /api/streams/hls-ready: that route is an internal-bearer manual
// setter; THIS route verifies LiveKit's signed JWT and parses the native event.
// We only act on egress events — other event types (room_*, participant_*,
// track_*, ingress_*) are acknowledged and ignored.
//
// Auth: LiveKit-signed JWT verified by WebhookReceiver. Ops-gated like the rest
// of egress — returns 503 until LIVEKIT_API_KEY/SECRET are set.
import { NextResponse } from "next/server";
import { WebhookReceiver, EgressStatus } from "livekit-server-sdk";
import { prisma } from "@/lib/prisma";
import { hlsPublicUrl, hlsRecordingUrl } from "@/lib/streams/egress";

// Uses node:crypto (JWT verification) + Prisma — Node runtime, never edge.
export const runtime = "nodejs";

// Statuses that mean the egress is winding down or dead — clear the live URL so
// cards fall back to their cover.
const DEAD_STATUSES = new Set<EgressStatus>([
  EgressStatus.EGRESS_ENDING,
  EgressStatus.EGRESS_COMPLETE,
  EgressStatus.EGRESS_FAILED,
  EgressStatus.EGRESS_ABORTED,
  EgressStatus.EGRESS_LIMIT_REACHED,
]);

let _receiver: WebhookReceiver | null = null;
function getReceiver(): WebhookReceiver | null {
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  if (!apiKey || !apiSecret) return null;
  if (!_receiver) _receiver = new WebhookReceiver(apiKey, apiSecret);
  return _receiver;
}

export async function POST(req: Request) {
  const receiver = getReceiver();
  if (!receiver) {
    // LiveKit creds not configured for this environment — we can't verify the
    // signature, so we can't trust the body. Ops-gated no-op.
    return NextResponse.json({ error: "NOT_CONFIGURED" }, { status: 503 });
  }

  // WebhookReceiver verifies the body hash against the signed JWT, so we must
  // hand it the RAW body text (not a re-serialized JSON object).
  const body = await req.text();
  const authHeader = req.headers.get("Authorization") ?? undefined;

  let evt;
  try {
    evt = await receiver.receive(body, authHeader);
  } catch (err) {
    // Bad / missing signature → reject. Never returns 2xx for an unverified
    // request, so a forged event can't drive a DB write. Log the reason
    // server-side (missing Authorization header vs JWT mismatch vs body-hash
    // mismatch are very different ops fixes during rollout) but keep the client
    // response opaque. console.warn, not error — unsigned probes are expected
    // noise on a public webhook URL; the SDK message text is non-sensitive.
    console.warn(
      "[livekit/webhook] verify failed:",
      err instanceof Error ? err.message : err
    );
    return NextResponse.json({ error: "INVALID_SIGNATURE" }, { status: 401 });
  }

  // Room lifecycle: when a room finishes (host closed the tab and the room
  // passed its empty-timeout, or all participants left), end any still-LIVE
  // stream bound to it. This is the ghost-room fix — AUDIO rooms have no
  // egress, so the egress COMPLETE branch below never fires for them, and
  // without this an abandoned room lingers forever as a LIVE row in the
  // directory. Clear hlsUrl too; egressId is intentionally left so a trailing
  // EGRESS_COMPLETE can still record the VOD (that handler keys on egressId,
  // not status).
  if (evt.event === "room_finished" && evt.room?.name) {
    const res = await prisma.stream.updateMany({
      where: { roomName: evt.room.name, status: "LIVE" },
      data: { status: "ENDED", endedAt: new Date(), hlsUrl: null },
    });
    return NextResponse.json({ ok: true, roomFinished: res.count });
  }

  // We only translate egress events. Anything without egress info (room_*,
  // participant_*, track_*, ingress_*) is acknowledged so LiveKit doesn't retry.
  const info = evt.egressInfo;
  if (!info?.egressId) {
    return NextResponse.json({ ok: true, ignored: evt.event });
  }
  const egressId = info.egressId;

  if (info.status === EgressStatus.EGRESS_ACTIVE) {
    const base = process.env.EGRESS_HLS_PUBLIC_BASE;
    if (!base) {
      // No CDN base configured → can't build a public URL. Ops-gated skip.
      return NextResponse.json({ ok: true, skipped: "no EGRESS_HLS_PUBLIC_BASE" });
    }
    // Correlate to the stream via the @unique egressId. If it's already cleared
    // (stream ended / egress stopped between events), this is a clean no-op —
    // updateMany returns count 0 rather than throwing, so we never resurrect a
    // stale hlsUrl onto an ended stream.
    const stream = await prisma.stream.findUnique({
      where: { egressId },
      select: { id: true },
    });
    if (!stream) {
      return NextResponse.json({ ok: true, unmatched: egressId });
    }
    // Gate on the stream still being LIVE: a late / reordered ACTIVE that
    // arrives after the stream ended is a count-0 no-op rather than
    // resurrecting a dead playlist URL. (The dead-status branch below also
    // clears egressId, which closes the mid-stream egress-death variant.)
    const res = await prisma.stream.updateMany({
      where: { egressId, status: "LIVE" },
      data: { hlsUrl: hlsPublicUrl(stream.id, base) },
    });
    return NextResponse.json({ ok: true, published: res.count });
  }

  if (DEAD_STATUSES.has(info.status)) {
    // On a SUCCESSFUL finish the finalized VOD playlist now exists in S3 — record
    // its URL so the past stream becomes a playable Replay (Σ clip + click-to-
    // play). Only on EGRESS_COMPLETE (failed/aborted/limit/ending leave no
    // reliable VOD), only when the host opted into recording (recordingEnabled),
    // and only when a CDN base is configured. Built from the same hlsPlaylistKey
    // the producer wrote, so the recorded URL provably matches the object.
    const isComplete = info.status === EgressStatus.EGRESS_COMPLETE;
    // ENDING is NOT terminal: LiveKit delivers it (egress_updated) BEFORE the
    // egress_ended COMPLETE event. Clearing egressId here would break the
    // findUnique-by-egressId correlation the COMPLETE handler needs to record
    // the VOD — recordingUrl could then never be written. On ENDING clear only
    // hlsUrl; break the correlation only on the truly terminal statuses
    // (COMPLETE/FAILED/ABORTED/LIMIT_REACHED).
    const isTerminal = info.status !== EgressStatus.EGRESS_ENDING;
    const base = process.env.EGRESS_HLS_PUBLIC_BASE;
    let recordingUrl: string | undefined;
    if (isComplete && base) {
      const stream = await prisma.stream.findUnique({
        where: { egressId },
        select: { id: true, recordingEnabled: true },
      });
      if (stream?.recordingEnabled) {
        recordingUrl = hlsRecordingUrl(stream.id, base);
      }
    }
    // Egress is winding down or dead — clear hlsUrl so the card falls back to
    // its cover. On terminal statuses ALSO clear egressId so a later
    // reordered/replayed ACTIVE for this egress can't re-publish a dead URL
    // (it then falls through to the unmatched no-op). Idempotent; safe against
    // chunk-1 stopStreamEgress, which sweeps any straggler egress by roomName,
    // not egressId.
    //
    // On a clean COMPLETE the broadcast is over, so also flip the stream to
    // ENDED: a host who closed the tab (egress finished, but they never hit
    // "End") would otherwise linger as a GHOST live row pointing at a now-frozen
    // (#EXT-X-ENDLIST) manifest, freezing the hero on a stale frame. Only on
    // COMPLETE — FAILED/ABORTED/ENDING can be transient while the room
    // continues; re-ending an already-ended stream is a harmless no-op.
    const res = await prisma.stream.updateMany({
      where: { egressId },
      data: {
        hlsUrl: null,
        ...(isTerminal ? { egressId: null } : {}),
        ...(isComplete ? { status: "ENDED" as const, endedAt: new Date() } : {}),
        ...(recordingUrl ? { recordingUrl } : {}),
      },
    });
    return NextResponse.json({
      ok: true,
      cleared: res.count,
      ended: isComplete,
      recorded: !!recordingUrl,
    });
  }

  // STARTING (or any other transitional status) — nothing to publish yet.
  return NextResponse.json({ ok: true, noop: evt.event });
}
