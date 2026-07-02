// start-egress — local stand-in for the egress TRIGGER.
//
// In production egress starts on go-live, but that fires a beat BEFORE the host's
// browser joins the LiveKit room, so RoomComposite egress has no room to record.
// (The proper fix is to trigger on LiveKit's room_started webhook.) For local
// testing without a tunnel, run this AFTER you're in the room with your camera on:
// it starts the HLS egress for your live VIDEO stream and records the egressId,
// exactly like the go-live hook would once the room exists. Then run publish-hls.
//
//   npm run start-egress                 # the most recent LIVE video stream
//   npm run start-egress -- <streamId>   # a specific stream
import { PrismaClient } from "@prisma/client";
import {
  EgressClient,
  RoomServiceClient,
  S3Upload,
  SegmentedFileOutput,
  SegmentedFileProtocol,
} from "livekit-server-sdk";

const prisma = new PrismaClient(); // instantiating loads .env into process.env

// Mirrors buildHlsOutput() in src/lib/streams/egress.ts — keep in sync.
function buildHlsOutput(streamId: string): SegmentedFileOutput {
  return new SegmentedFileOutput({
    protocol: SegmentedFileProtocol.HLS_PROTOCOL,
    filenamePrefix: `hls/${streamId}/segment`,
    playlistName: `hls/${streamId}/playlist.m3u8`,
    livePlaylistName: `hls/${streamId}/live.m3u8`,
    segmentDuration: 4,
    output: {
      case: "s3",
      value: new S3Upload({
        accessKey: process.env.EGRESS_S3_ACCESS_KEY!,
        secret: process.env.EGRESS_S3_SECRET!,
        region: process.env.EGRESS_S3_REGION!,
        bucket: process.env.EGRESS_S3_BUCKET!,
      }),
    },
  });
}

async function main() {
  const streamIdArg = process.argv.slice(2).find((a) => !a.startsWith("--"));
  const url = process.env.LIVEKIT_URL;
  const key = process.env.LIVEKIT_API_KEY;
  const secret = process.env.LIVEKIT_API_SECRET;
  if (!url || !key || !secret) {
    console.error("[start-egress] LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET not set in .env");
    process.exit(1);
  }
  for (const v of ["EGRESS_S3_BUCKET", "EGRESS_S3_REGION", "EGRESS_S3_ACCESS_KEY", "EGRESS_S3_SECRET", "EGRESS_HLS_PUBLIC_BASE"]) {
    if (!process.env[v]) { console.error(`[start-egress] ${v} not set in .env`); process.exit(1); }
  }

  const sel = { id: true, title: true, roomName: true, mode: true, status: true, egressId: true } as const;
  const s = streamIdArg
    ? await prisma.stream.findUnique({ where: { id: streamIdArg }, select: sel })
    : await prisma.stream.findFirst({ where: { status: "LIVE", mode: "VIDEO" }, orderBy: { startedAt: "desc" }, select: sel });

  if (!s) { console.log("[start-egress] no LIVE video stream found. Go live with a VIDEO space first."); await prisma.$disconnect(); return; }
  if (s.mode !== "VIDEO") { console.error(`[start-egress] stream ${s.id} is mode=${s.mode}, not VIDEO.`); await prisma.$disconnect(); process.exit(1); }
  if (s.status !== "LIVE") { console.error(`[start-egress] stream ${s.id} is ${s.status}, not LIVE.`); await prisma.$disconnect(); process.exit(1); }
  if (s.egressId) { console.log(`[start-egress] stream ${s.id} already has egressId=${s.egressId} — skip. Run: npm run publish-hls`); await prisma.$disconnect(); return; }

  // RoomComposite egress needs the room to exist with participants — i.e. you must
  // be IN the room. Guard so we don't fire an egress at an empty/absent room.
  const rs = new RoomServiceClient(url, key, secret);
  const rooms = await rs.listRooms([s.roomName]);
  if (!rooms.length || rooms[0].numParticipants === 0) {
    console.error(`[start-egress] LiveKit room "${s.roomName}" isn't live (0 participants). Join the room, then re-run.`);
    await prisma.$disconnect();
    process.exit(1);
  }

  // CRUCIAL: RoomComposite egress is a headless-browser recorder that only sends its
  // "start" signal once it subscribes to a LIVE (published, unmuted) track. With an
  // empty/mediafree room it hangs in STARTING and aborts with 412 "Start signal not
  // received" — never writing a byte to S3. So require real media before starting.
  const parts = await rs.listParticipants(s.roomName).catch(() => []);
  const publishers = parts.filter((p) => (p.tracks || []).some((t) => !t.muted));
  if (publishers.length === 0) {
    console.error(`[start-egress] room is live but NO ONE is publishing camera/mic.`);
    console.error(`  RoomComposite egress can't start at a mediafree room (it would 412 "Start signal not received").`);
    console.error(`  → Turn your CAMERA or MIC on in the room (you should see your own tile / be unmuted), then re-run.`);
    await prisma.$disconnect();
    process.exit(1);
  }
  console.log(`[start-egress] room live, ${publishers.length} publisher(s) with media — starting egress for "${s.title}"...`);

  const eg = new EgressClient(url, key, secret);
  const info = await eg.startRoomCompositeEgress(s.roomName, buildHlsOutput(s.id));
  await prisma.stream.updateMany({ where: { id: s.id, status: "LIVE" }, data: { egressId: info.egressId } });
  console.log(`[start-egress] egress STARTED — egressId=${info.egressId}. Wait ~10s for segments, then: npm run publish-hls`);
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error("[start-egress] failed:", e);
  await prisma.$disconnect();
  process.exit(1);
});
