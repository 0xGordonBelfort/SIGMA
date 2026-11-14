// Cron-style endpoint: samples every LIVE stream's CURRENT listener count from LiveKit and
// bumps Stream.peakListenerCount (atomic GREATEST, so the peak never regresses). This is the
// precise periodic sampler that complements the passive on-/streams-load capture in
// livePageData.ts — it catches peaks even when nobody is loading the discovery page.
//
// Schedule every ~2 minutes via vercel.json. Until a scheduler invokes it, the passive capture
// still records peaks on page loads; this just makes them sharper.
//
// Auth: bearer token matching SIGMA_INTERNAL_TOKEN or CRON_SECRET (Vercel Cron invokes GET with
// the latter), with an admin fallback so the founder can run it manually.
import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import { listParticipantsCached } from "@/lib/streams/liveParticipantsCache";

// Uses node:crypto + LiveKit + Prisma — Node runtime, never edge.
export const runtime = "nodejs";
// Explicit cap (the other crons' 60 s) rather than the plan default, so a
// slow sweep is cut at a known bound and the next tick picks up the rest.
export const maxDuration = 60;

function bearerTokenMatches(authHeader: string, token: string): boolean {
  const provided = Buffer.from(authHeader);
  const expected = Buffer.from(`Bearer ${token}`);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

async function isCronAuthorized(req: Request): Promise<boolean> {
  const authHeader = req.headers.get("authorization") ?? "";
  const tokens = [process.env.SIGMA_INTERNAL_TOKEN, process.env.CRON_SECRET].filter(
    (t): t is string => !!t
  );
  if (tokens.some((t) => bearerTokenMatches(authHeader, t))) return true;
  const me = await getCurrentUser();
  return !!me && isAdminUser(me);
}

async function runSample() {
  const live = await prisma.stream.findMany({
    where: { status: "LIVE" },
    select: { id: true, roomName: true, peakListenerCount: true, hosts: { select: { userId: true } } },
  });

  let sampled = 0;
  let bumped = 0;
  for (const s of live) {
    // Synthesized bridge rooms ("sigma-live-*") have no real LiveKit room — skip.
    if (s.roomName.startsWith("sigma-live-")) continue;
    try {
      const participants = await listParticipantsCached(s.roomName);
      const hostIds = new Set(s.hosts.map((h) => h.userId));
      const current = participants.filter(
        (p) => !p.isCreator && p.userId && !hostIds.has(p.userId)
      ).length;
      sampled++;
      if (current > (s.peakListenerCount ?? 0)) {
        // Atomic GREATEST — never regresses, even if the passive capture or another run
        // interleaves with a different count.
        await prisma.$executeRaw`UPDATE "Stream" SET "peakListenerCount" = GREATEST(COALESCE("peakListenerCount", 0), ${current}) WHERE "id" = ${s.id}`;
        bumped++;
      }
    } catch (e) {
      console.error("[capture-peaks] sample failed", s.id, (e as Error).message);
    }
  }
  return NextResponse.json({ ok: true, live: live.length, sampled, bumped });
}

export async function GET(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return runSample();
}

export async function POST(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return runSample();
}
