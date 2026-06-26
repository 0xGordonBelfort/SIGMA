// POST /api/streams/hls-ready — INTERNAL manual setter for Stream.hlsUrl.
//
// This is NOT the LiveKit egress receiver. LiveKit's SIGNED egress webhook is handled by
// /api/livekit/webhook (WebhookReceiver-verified), which is what publishes/clears hlsUrl in
// production. This route is a server-to-server bearer endpoint kept for manual/ops use and
// internal tooling (e.g. backfilling or clearing an hlsUrl for a specific stream by hand).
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
