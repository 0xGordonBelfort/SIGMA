// publish-recording — local stand-in for the LiveKit webhook's EGRESS_COMPLETE
// recording step.
//
// In production, when an egress finishes, /api/livekit/webhook records the
// finalized VOD playlist URL into Stream.recordingUrl, turning the past stream
// into a playable Replay (Σ clip + click-to-play). Locally LiveKit can't reach
// your machine, so this script sets the SAME deterministic recordingUrl yourself.
//
// It HEAD-checks the finalized playlist actually exists in S3 first, so it never
// records a 404 (an old stream whose egress never ran is skipped, not broken).
//
// Usage:
//   npm run publish-recording                  # every ENDED video stream that
//                                              #  opted into recording + has a
//                                              #  real finalized playlist in S3
//   npm run publish-recording -- <streamId>    # one specific stream
//   npm run publish-recording -- --clear       # clear recordingUrl on ENDED video
//   npm run publish-recording -- <streamId> --clear
//
// Env (from .env): EGRESS_HLS_PUBLIC_BASE.
import { PrismaClient } from "@prisma/client";
import { generateThumbnail } from "./_thumbnail";

const prisma = new PrismaClient();

/** Deterministic finalized-recording URL — mirrors hlsRecordingUrl() /
 *  hlsPlaylistKey() in src/lib/streams/egress.ts. Keep in sync. */
function recordingUrlFor(base: string, streamId: string): string {
  return `${base.replace(/\/+$/, "")}/hls/${streamId}/playlist.m3u8`;
}

/** True when the finalized playlist actually exists (HTTP 200/206) in S3. */
async function playlistExists(url: string): Promise<boolean> {
  const res = await fetch(url, { method: "HEAD" }).catch(() => null);
  return !!res && (res.ok || res.status === 206);
}

async function main() {
  const args = process.argv.slice(2);
  const clear = args.includes("--clear");
  const streamIdArg = args.find((a) => !a.startsWith("--"));

  const base = process.env.EGRESS_HLS_PUBLIC_BASE;
  if (!clear && !base) {
    console.error("[publish-recording] EGRESS_HLS_PUBLIC_BASE is not set in .env — can't build the recording URL.");
    process.exit(1);
  }

  let streams: { id: string; title: string; recordingEnabled: boolean }[];
  if (streamIdArg) {
    const s = await prisma.stream.findUnique({
      where: { id: streamIdArg },
      select: { id: true, title: true, recordingEnabled: true },
    });
    if (!s) {
      console.error(`[publish-recording] no stream found with id ${streamIdArg}`);
      await prisma.$disconnect();
      process.exit(1);
    }
    streams = [s];
  } else {
    // Bulk: ENDED video streams that opted into recording and have none yet
    // (clear mode targets any ENDED video stream that has one).
    streams = await prisma.stream.findMany({
      where: clear
        ? { status: "ENDED", mode: "VIDEO", recordingUrl: { not: null } }
        : { status: "ENDED", mode: "VIDEO", recordingEnabled: true, recordingUrl: null },
      select: { id: true, title: true, recordingEnabled: true },
      orderBy: { endedAt: "desc" },
    });
  }

  if (streams.length === 0) {
    console.log(
      clear
        ? "[publish-recording] no ENDED video streams with a recordingUrl to clear."
        : "[publish-recording] no ENDED video streams awaiting a recording. End a recorded VIDEO space first (and run start-egress while live so a VOD is written)."
    );
    await prisma.$disconnect();
    return;
  }

  let ok = 0;
  for (const s of streams) {
    if (clear) {
      await prisma.stream.update({
        where: { id: s.id },
        data: { recordingUrl: null, thumbnailUrl: null },
      });
      ok++;
      console.log(`[publish-recording] cleared ${s.id} "${s.title}"`);
      continue;
    }
    const url = recordingUrlFor(base!, s.id);
    if (!(await playlistExists(url))) {
      console.log(`[publish-recording] SKIP ${s.id} "${s.title}" — no finalized playlist in S3 (egress never ran / not finished): ${url}`);
      continue;
    }
    // Auto-generate the card/hero thumbnail from the recording (best-effort), so a
    // new recording is fully wired here without a separate `npm run gen-thumbs`.
    const thumbUrl = await generateThumbnail(s.id, url);
    await prisma.stream.update({
      where: { id: s.id },
      data: { recordingUrl: url, ...(thumbUrl ? { thumbnailUrl: thumbUrl } : {}) },
    });
    ok++;
    console.log(
      `[publish-recording] recorded ${s.id} "${s.title}" -> ${url}${
        thumbUrl ? "  (+ thumbnail)" : "  (thumbnail skipped)"
      }`
    );
  }
  console.log(`[publish-recording] done: ${ok}/${streams.length} ${clear ? "cleared" : "recorded"}.`);
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error("[publish-recording] failed:", e);
  await prisma.$disconnect();
  process.exit(1);
});
