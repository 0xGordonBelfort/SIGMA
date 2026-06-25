// POST /api/streams/hls-ready — egress webhook. Once LiveKit HLS egress is configured it
// POSTs here when a stream's HLS playlist becomes available (and with hlsUrl=null on stream
// end / egress stop) so /streams cards can play a per-card preview from Stream.hlsUrl.
//
// STATUS: the handler is wired + auth'd; the LiveKit egress config that CALLS it is OPS-GATED
// (enable RoomComposite -> HLS output + storage/CDN, then point the egress webhook at this
// route). Until configured, Stream.hlsUrl stays null and cards fall back to their cover.
//
// Auth: server-to-server bearer matching SIGMA_INTERNAL_TOKEN or CRON_SECRET (reuses the
// internal-token pattern from the cron routes).
import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";

// Uses node:crypto + Prisma — Node runtime, never edge.
export const runtime = "nodejs";

const Schema = z.object({
  streamId: z.string().min(1),
  // The HLS playlist URL, or null to clear it (stream end / egress stop).
  hlsUrl: z.string().url().nullable(),
});

function authorized(req: Request): boolean {
  const header = req.headers.get("authorization") ?? "";
  const tokens = [process.env.SIGMA_INTERNAL_TOKEN, process.env.CRON_SECRET].filter(
    (t): t is string => !!t
  );
  return tokens.some((t) => {
    const provided = Buffer.from(header);
    const expected = Buffer.from(`Bearer ${t}`);
    return provided.length === expected.length && timingSafeEqual(provided, expected);
  });
}

export async function POST(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  let body: z.infer<typeof Schema>;
  try {
    body = Schema.parse(await req.json());
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof z.ZodError ? e.issues[0]?.message ?? "Invalid request" : "Invalid request" },
      { status: 400 }
    );
  }
  // Conditional on the stream existing — updateMany returns count 0 for an unknown id (no
  // throw), so a stale egress event is a no-op rather than a 500.
  const res = await prisma.stream.updateMany({
    where: { id: body.streamId },
    data: { hlsUrl: body.hlsUrl },
  });
  return NextResponse.json({ ok: true, updated: res.count });
}
