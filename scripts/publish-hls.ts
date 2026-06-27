// publish-hls — local stand-in for the LiveKit egress webhook.
//
// In production, LiveKit POSTs to /api/livekit/webhook when an egress goes ACTIVE
// and that publishes Stream.hlsUrl, so the live card preview starts playing.
// Locally LiveKit can't reach your machine, so this script publishes the SAME
// deterministic URL yourself by calling the internal /api/streams/hls-ready
// endpoint (bearer-authed with SIGMA_INTERNAL_TOKEN) — no tunnel needed.
//
// Egress itself still runs and writes HLS to S3 the moment a VIDEO stream goes
// live (that's LiveKit -> S3, no tunnel). This just does the callback half.
//
// Usage:
//   npm run publish-hls                  # publish for every LIVE video stream
//   npm run publish-hls -- <streamId>    # publish for one specific stream
//   npm run publish-hls -- --clear       # clear hlsUrl for every LIVE video stream
//   npm run publish-hls -- <streamId> --clear
//
// Env (read from .env): EGRESS_HLS_PUBLIC_BASE, SIGMA_INTERNAL_TOKEN (or CRON_SECRET).
// Override the app URL with PUBLISH_HLS_APP_URL (default http://localhost:3000) if
// your dev server is on another port.
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

/** Deterministic live HLS manifest URL — mirrors hlsPublicUrl() in
 *  src/lib/streams/egress.ts. Keep in sync with that helper. */
function liveHlsUrl(base: string, streamId: string): string {
  return `${base.replace(/\/+$/, "")}/hls/${streamId}/live.m3u8`;
}

async function main() {
  const args = process.argv.slice(2);
  const clear = args.includes("--clear");
  const streamIdArg = args.find((a) => !a.startsWith("--"));

  const base = process.env.EGRESS_HLS_PUBLIC_BASE;
  const token = process.env.SIGMA_INTERNAL_TOKEN || process.env.CRON_SECRET;
  const appUrl = (process.env.PUBLISH_HLS_APP_URL || "http://localhost:3000").replace(/\/+$/, "");

  if (!clear && !base) {
    console.error("[publish-hls] EGRESS_HLS_PUBLIC_BASE is not set in .env — can't build the HLS URL.");
    process.exit(1);
  }
  if (!token) {
    console.error("[publish-hls] SIGMA_INTERNAL_TOKEN (or CRON_SECRET) is not set in .env — the endpoint would 401.");
    process.exit(1);
  }

  // Pick targets: one specific stream, or every LIVE video stream.
  let streams: { id: string; title: string; egressId: string | null }[];
  if (streamIdArg) {
    const s = await prisma.stream.findUnique({
      where: { id: streamIdArg },
      select: { id: true, title: true, egressId: true },
    });
    if (!s) {
      console.error(`[publish-hls] no stream found with id ${streamIdArg}`);
      await prisma.$disconnect();
      process.exit(1);
    }
    streams = [s];
  } else {
    // For PUBLISH, only target streams that actually have a started egress
    // (egressId set) — otherwise there is no HLS in S3 and we'd write a dead
    // hlsUrl the /streams hero/card would try (and fail) to play. For --clear we
    // must NOT require egressId: a stale ghost row (hlsUrl set, egress already
    // gone) is exactly what we want to clear. The explicit single-id path above
    // can still force either op for manual/ops cases.
    streams = await prisma.stream.findMany({
      where: clear
        ? { status: "LIVE", mode: "VIDEO" }
        : { status: "LIVE", mode: "VIDEO", egressId: { not: null } },
      select: { id: true, title: true, egressId: true },
      orderBy: { startedAt: "desc" },
    });
  }

  if (streams.length === 0) {
    // Be explicit about WHY — the usual causes are (a) a VIDEO space whose egress
    // hasn't started yet (no egressId → nothing in S3 to publish), or (b) an AUDIO
    // space (egress/HLS only runs for VIDEO), not that the script is broken.
    const [liveVideoNoEgress, liveAudio] = await Promise.all([
      prisma.stream.count({ where: { status: "LIVE", mode: "VIDEO", egressId: null } }),
      prisma.stream.count({ where: { status: "LIVE", mode: "AUDIO" } }),
    ]);
    if (liveVideoNoEgress > 0) {
      console.log(
        `[publish-hls] found ${liveVideoNoEgress} LIVE video stream(s) but NONE have an egressId yet —\n` +
          "  egress hasn't started, so there's no HLS in S3 to publish. Start it first:\n" +
          "    npm run start-egress         (join the room with your camera on, then run)\n" +
          "  then re-run publish-hls.\n" +
          "  Tip: force-publish a specific id anyway with: npm run publish-hls -- <streamId>"
      );
    } else if (liveAudio > 0) {
      console.log(
        `[publish-hls] no LIVE *video* streams — but found ${liveAudio} LIVE audio space(s).\n` +
          "  Egress/HLS only runs for mode=VIDEO, so an AUDIO space has no HLS to publish\n" +
          "  (no egress ever started for it). Start a VIDEO-mode space, then re-run.\n" +
          "  Tip: pass a stream id explicitly to force-publish anyway: npm run publish-hls -- <streamId>"
      );
    } else {
      console.log("[publish-hls] no LIVE streams at all. Go live with a VIDEO space first, then re-run.");
    }
    await prisma.$disconnect();
    return;
  }

  let ok = 0;
  for (const s of streams) {
    const hlsUrl = clear ? null : liveHlsUrl(base!, s.id);
    const res = await fetch(`${appUrl}/api/streams/hls-ready`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ streamId: s.id, hlsUrl }),
    }).catch((e: unknown) => {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(
        `[publish-hls] request failed for ${s.id} — is the dev server running at ${appUrl}? (${msg})`
      );
      return null;
    });
    if (!res) continue;
    const bodyText = await res.text().catch(() => "");
    if (res.ok) {
      ok++;
      const note = s.egressId ? "" : "  (heads-up: no egressId on this stream — egress may not have started)";
      console.log(
        `[publish-hls] ${clear ? "cleared" : "published"} ${s.id} "${s.title}"${clear ? "" : ` -> ${hlsUrl}`}${note}`
      );
    } else {
      console.error(`[publish-hls] ${s.id} -> HTTP ${res.status} ${bodyText}`);
    }
  }
  console.log(`[publish-hls] done: ${ok}/${streams.length} ${clear ? "cleared" : "published"}.`);
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error("[publish-hls] failed:", e);
  await prisma.$disconnect();
  process.exit(1);
});
