// Lightweight poll endpoint for live-card camera previews.
// Returns whether any host on the stream currently has their camera on,
// plus the LiveKit identity of that host so the card can swap its
// camera-preview subscription when ownership changes mid-stream.
//
// Cheap to call — no DB writes, just a single LiveKit listParticipants
// round-trip plus a tiny Stream lookup. Cards poll this every ~15s.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { listLiveKitParticipants } from "@/lib/livekit";

export async function GET(
  _: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const stream = await prisma.stream.findUnique({
    where: { id },
    select: {
      id: true,
      status: true,
      roomName: true,
      hosts: { select: { userId: true } },
    },
  });
  if (!stream) {
    return NextResponse.json(
      { error: "STREAM_NOT_FOUND" },
      { status: 404 }
    );
  }
  if (stream.status !== "LIVE") {
    return NextResponse.json({
      hostCameraOn: false,
      cameraHostIdentity: null,
    });
  }

  const participants = await listLiveKitParticipants(stream.roomName);
  const hostIds = new Set(stream.hosts.map((h) => h.userId));
  const hostParticipants = participants.filter(
    (p) => p.userId && hostIds.has(p.userId)
  );
  const cameraHost =
    hostParticipants.find((p) => p.isCreator && p.hasCameraOn) ??
    hostParticipants.find((p) => p.hasCameraOn) ??
    null;

  return NextResponse.json({
    hostCameraOn: !!cameraHost,
    cameraHostIdentity: cameraHost?.identity ?? null,
  });
}
