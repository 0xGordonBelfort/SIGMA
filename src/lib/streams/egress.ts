// LiveKit egress lifecycle — starts an HLS egress when a VIDEO stream goes
// LIVE and stops it when the stream ENDS, so /streams cards can play a live
// per-card preview from Stream.hlsUrl.
//
// One thin module (mirrors src/lib/max/bot-lifecycle.ts) that every Next.js
// route handler transitioning a stream's status calls into, so the egress
// follows the stream lifecycle:
//
//   stream → LIVE  + mode=VIDEO  → startStreamEgress  (RoomComposite → HLS → S3)
//   stream → LIVE  + mode=AUDIO  → no-op  (audio spaces need no video preview)
//   stream → ENDED (any)         → stopStreamEgress   (stop egress, clear hlsUrl)
//
// The actual Stream.hlsUrl write happens in the LiveKit webhook receiver once
// the egress goes ACTIVE and the playlist exists (see the egress webhook
// route) — this module only START/STOPs and records Stream.egressId so the
// webhook can correlate an egress event back to its stream and so stop can
// target the exact egress.
//
// All operations are FAIL-SOFT and fire-and-forget. A missing/broken egress
// must never block the human side of the room from going LIVE or ENDING, and
// the existing demo/.mp4 card preview still renders. Errors are logged, never
// thrown.
//
// Env contract (egress is OPS-GATED — every function quietly no-ops until ALL
// of these are set, exactly like getRoomService()/getBotConfig()):
//   LIVEKIT_URL                 — LiveKit server URL (also used by getRoomService)
//   LIVEKIT_API_KEY / _SECRET   — LiveKit credentials (also used for tokens)
//   EGRESS_S3_BUCKET            — bucket the HLS segments + playlist are written to
//   EGRESS_S3_REGION            — bucket region
//   EGRESS_S3_ACCESS_KEY        — egress storage access key (own creds, not the
//                                 app's media-upload creds)
//   EGRESS_S3_SECRET            — egress storage secret
//   EGRESS_HLS_PUBLIC_BASE      — public/CDN base URL the bucket is served from;
//                                 the live manifest URL the webhook publishes =
//                                 `${base}/${hlsLivePlaylistKey}` (live.m3u8)
//   EGRESS_S3_ENDPOINT          — optional, for S3-compatible stores (R2, MinIO…)
//   EGRESS_S3_FORCE_PATH_STYLE  — optional "true" for path-style endpoints

import {
  EgressClient,
  S3Upload,
  SegmentedFileOutput,
  SegmentedFileProtocol,
} from "livekit-server-sdk";
import { prisma } from "@/lib/prisma";

// ──────────────────────────────────────────────────────────
// Deterministic HLS object layout. These are the keys the egress PRODUCES;
// the egress webhook (chunk 2) builds the published Stream.hlsUrl via
// hlsPublicUrl() so the URL it advertises matches what egress writes. Keep
// these in lockstep with that webhook — they are not enforced by the type
// system, just by both sides calling these helpers.
// ──────────────────────────────────────────────────────────

/**
 * S3 key of the per-stream LIVE HLS manifest — continuously updated while the
 * stream is on air. This is the manifest cards tail for the live preview, and
 * the one hlsPublicUrl() points at.
 */
export function hlsLivePlaylistKey(streamId: string): string {
  return `hls/${streamId}/live.m3u8`;
}

/**
 * S3 key of the per-stream FINALIZED HLS manifest — written when the egress
 * ends. Not used for the live preview (hlsUrl is cleared on stop); reserved
 * for a future replay/VOD surface.
 */
export function hlsPlaylistKey(streamId: string): string {
  return `hls/${streamId}/playlist.m3u8`;
}

/** S3 key prefix for the per-stream HLS media segments. */
export function hlsSegmentPrefix(streamId: string): string {
  return `hls/${streamId}/segment`;
}

/**
 * Public/CDN URL of the per-stream LIVE HLS manifest — the URL a card plays for
 * the live preview. The egress webhook (chunk 2) writes this into Stream.hlsUrl
 * once the egress goes ACTIVE.
 */
export function hlsPublicUrl(streamId: string, hlsPublicBase: string): string {
  return `${hlsPublicBase.replace(/\/+$/, "")}/${hlsLivePlaylistKey(streamId)}`;
}

/**
 * Public/CDN URL of the per-stream FINALIZED HLS recording — the VOD manifest
 * egress writes when it ends. Recorded as Stream.recordingUrl on EGRESS_COMPLETE
 * so a past stream becomes a playable Replay. Built from the same hlsPlaylistKey()
 * the producer configures, so the URL provably matches what egress wrote.
 */
export function hlsRecordingUrl(streamId: string, hlsPublicBase: string): string {
  return `${hlsPublicBase.replace(/\/+$/, "")}/${hlsPlaylistKey(streamId)}`;
}

// ──────────────────────────────────────────────────────────
// Config + client
// ──────────────────────────────────────────────────────────

interface EgressConfig {
  url: string;
  apiKey: string;
  apiSecret: string;
  hlsPublicBase: string;
  s3: {
    accessKey: string;
    secret: string;
    region: string;
    bucket: string;
    endpoint?: string;
    forcePathStyle?: boolean;
  };
}

/**
 * Resolve the egress config from env, or null when egress isn't provisioned
 * for this environment. A null config means every lifecycle function is a
 * known-quiet skip (the ops gate) — not an error — exactly like getBotConfig().
 */
export function getEgressConfig(): EgressConfig | null {
  const url = process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  const bucket = process.env.EGRESS_S3_BUCKET;
  const region = process.env.EGRESS_S3_REGION;
  const accessKey = process.env.EGRESS_S3_ACCESS_KEY;
  const secret = process.env.EGRESS_S3_SECRET;
  const hlsPublicBase = process.env.EGRESS_HLS_PUBLIC_BASE;

  // Explicit boolean guard (narrows each var to string below). The map is only
  // for the partial-config warning's missing-key names.
  if (
    !url ||
    !apiKey ||
    !apiSecret ||
    !bucket ||
    !region ||
    !accessKey ||
    !secret ||
    !hlsPublicBase
  ) {
    // Only nag when the operator clearly STARTED configuring egress (at least
    // one EGRESS_* var set) but left it incomplete — a realistic deploy typo.
    // A fully-unprovisioned env (no EGRESS_* at all) stays an intentional
    // silent no-op, and LIVEKIT_* alone doesn't signal egress intent (they're
    // also used for token issuance). Warn once per process; names only.
    const egressIntent = !!(bucket || region || accessKey || secret || hlsPublicBase);
    if (egressIntent && !_warnedPartialConfig) {
      _warnedPartialConfig = true;
      const required: Record<string, string | undefined> = {
        LIVEKIT_URL: url,
        LIVEKIT_API_KEY: apiKey,
        LIVEKIT_API_SECRET: apiSecret,
        EGRESS_S3_BUCKET: bucket,
        EGRESS_S3_REGION: region,
        EGRESS_S3_ACCESS_KEY: accessKey,
        EGRESS_S3_SECRET: secret,
        EGRESS_HLS_PUBLIC_BASE: hlsPublicBase,
      };
      const missing = Object.keys(required).filter((k) => !required[k]);
      console.warn(
        `[streams/egress] partial config — egress disabled; missing: ${missing.join(", ")}`
      );
    }
    return null;
  }
  return {
    url,
    apiKey,
    apiSecret,
    hlsPublicBase,
    s3: {
      accessKey,
      secret,
      region,
      bucket,
      endpoint: process.env.EGRESS_S3_ENDPOINT || undefined,
      forcePathStyle: process.env.EGRESS_S3_FORCE_PATH_STYLE === "true",
    },
  };
}

// One-shot guard so the partial-config warning fires at most once per process.
let _warnedPartialConfig = false;

// Lazily-built singleton — cheaper than instantiating per-call, matching
// getRoomService()'s pattern in src/lib/livekit.ts. Intentionally pinned to the
// first resolved config: cfg comes only from getEgressConfig() reading
// process.env, which is stable for a process/deploy lifetime.
let _egressClient: EgressClient | null = null;
function getEgressClient(cfg: EgressConfig): EgressClient {
  if (!_egressClient) {
    _egressClient = new EgressClient(cfg.url, cfg.apiKey, cfg.apiSecret);
  }
  return _egressClient;
}

/** Build the HLS SegmentedFileOutput → S3 destination for a stream. */
function buildHlsOutput(streamId: string, cfg: EgressConfig): SegmentedFileOutput {
  return new SegmentedFileOutput({
    protocol: SegmentedFileProtocol.HLS_PROTOCOL,
    filenamePrefix: hlsSegmentPrefix(streamId),
    // Finalized manifest, written when the egress ends. Full key (contains a
    // path) so its location is deterministic regardless of how LiveKit joins
    // the prefix.
    playlistName: hlsPlaylistKey(streamId),
    // Continuously-updated LIVE manifest — this is what the per-card preview
    // tails while the stream is on air, and what hlsPublicUrl() points at.
    // Without it LiveKit only finalizes the playlist at egress end, so the
    // live preview would not be reliably playable mid-stream.
    livePlaylistName: hlsLivePlaylistKey(streamId),
    segmentDuration: 4,
    output: {
      case: "s3",
      value: new S3Upload({
        accessKey: cfg.s3.accessKey,
        secret: cfg.s3.secret,
        region: cfg.s3.region,
        bucket: cfg.s3.bucket,
        ...(cfg.s3.endpoint ? { endpoint: cfg.s3.endpoint } : {}),
        ...(cfg.s3.forcePathStyle ? { forcePathStyle: true } : {}),
      }),
    },
  });
}

// ──────────────────────────────────────────────────────────
// Lifecycle hooks
// ──────────────────────────────────────────────────────────

/**
 * Start the live HLS egress for a stream that just went LIVE. No-op for AUDIO
 * spaces (no video preview to produce) and when egress isn't configured.
 * Records Stream.egressId on success. Fire-and-forget — never throws.
 */
export async function startStreamEgress(args: {
  streamId: string;
  roomName: string;
  mode: "VIDEO" | "AUDIO";
}): Promise<void> {
  if (args.mode !== "VIDEO") return;
  const cfg = getEgressConfig();
  if (!cfg) {
    // Egress not provisioned for this environment — quiet skip.
    return;
  }

  // Idempotency: if an egress is already recorded for this stream, don't start
  // a second (billable) one. Defense-in-depth on top of the atomic go-live
  // transition — protects any other current/future caller of this function.
  const existing = await prisma.stream
    .findUnique({ where: { id: args.streamId }, select: { egressId: true } })
    .catch(() => null);
  if (existing?.egressId) {
    console.info(
      `[streams/egress] egress already active stream=${args.streamId} egress=${existing.egressId} — skip`
    );
    return;
  }

  try {
    const client = getEgressClient(cfg);
    const info = await client.startRoomCompositeEgress(
      args.roomName,
      buildHlsOutput(args.streamId, cfg)
    );

    // Persist the egress id ONLY while the stream is still LIVE, so stop can
    // target it and the webhook can correlate events back to this stream. If
    // the stream ENDED (or was deleted) during the start RPC, count is 0 and
    // the egress we just created is orphaned — compensate by stopping it now so
    // it isn't billed or leaked. updateMany (not update) so a missing row is a
    // no-op; a transient DB failure also yields count 0 → we stop, never leak.
    const persisted = await prisma.stream
      .updateMany({
        where: { id: args.streamId, status: "LIVE" },
        data: { egressId: info.egressId },
      })
      .catch((e) => {
        console.warn(
          `[streams/egress] persist egressId failed stream=${args.streamId}:`,
          e
        );
        return { count: 0 };
      });

    if (!persisted.count) {
      await client
        .stopEgress(info.egressId)
        .catch((e) =>
          console.warn(
            `[streams/egress] compensating stop of ${info.egressId} failed stream=${args.streamId}:`,
            e
          )
        );
      console.info(
        `[streams/egress] stream=${args.streamId} left LIVE during start — stopped orphan egress=${info.egressId}`
      );
      return;
    }

    console.info(
      `[streams/egress] started stream=${args.streamId} room=${args.roomName} egress=${info.egressId}`
    );
  } catch (err) {
    console.warn(
      `[streams/egress] start threw stream=${args.streamId} room=${args.roomName}:`,
      err
    );
  }
}

/**
 * Stop the live HLS egress for a stream that just ENDED and clear its hlsUrl so
 * cards stop pointing at a now-dead playlist. Idempotent + self-contained
 * (looks up egressId/roomName by id, mirroring stopMaxBot(streamId)). Stops the
 * recorded egress id and, belt-and-suspenders, any other active egress still
 * attached to the room. Fire-and-forget — never throws.
 */
export async function stopStreamEgress(streamId: string): Promise<void> {
  const cfg = getEgressConfig();
  if (!cfg) return;

  const stream = await prisma.stream
    .findUnique({
      where: { id: streamId },
      select: { egressId: true, roomName: true },
    })
    .catch(() => null);
  if (!stream) return;

  try {
    const client = getEgressClient(cfg);

    // Stop by the recorded egress id when we have one.
    if (stream.egressId) {
      await client
        .stopEgress(stream.egressId)
        .catch((e) =>
          console.warn(
            `[streams/egress] stopEgress(${stream.egressId}) failed stream=${streamId}:`,
            e
          )
        );
    }

    // Belt-and-suspenders: stop any straggler egress still active on the room
    // (e.g. egressId never persisted, or a duplicate start). Best-effort.
    try {
      const active = await client.listEgress({
        roomName: stream.roomName,
        active: true,
      });
      for (const e of active) {
        if (e.egressId && e.egressId !== stream.egressId) {
          await client
            .stopEgress(e.egressId)
            .catch((err) =>
              console.warn(
                `[streams/egress] stop straggler ${e.egressId} failed stream=${streamId}:`,
                err
              )
            );
        }
      }
    } catch (e) {
      console.warn(
        `[streams/egress] listEgress failed stream=${streamId}:`,
        e
      );
    }

    console.info(`[streams/egress] stopped stream=${streamId}`);
  } finally {
    // Clear hlsUrl regardless of stop outcome — the stream is over, so the
    // card must fall back to its cover even if the LiveKit stop call hiccuped.
    // Deliberately do NOT clear egressId: the trailing LiveKit EGRESS_COMPLETE
    // webhook correlates by egressId to record the VOD recordingUrl (and to
    // clear egressId itself). Nulling it here would make that terminal event
    // unmatched and no stream would ever get a Replay URL. Streams are
    // one-shot (only SCHEDULED→LIVE), so a lingering egressId on an ENDED row
    // is inert. updateMany so a deleted stream is a no-op.
    await prisma.stream
      .updateMany({
        where: { id: streamId },
        data: { hlsUrl: null },
      })
      .catch((e) =>
        console.warn(
          `[streams/egress] clear egress fields failed stream=${streamId}:`,
          e
        )
      );
  }
}
