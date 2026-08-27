// PATCH /api/frats/[id]/members — replace-all roster sync for the
// MembersPanel (the shape the client store's overlay used, now
// authoritative). Admin = the frat's creator, checked server-side, as the
// old localStorage store's TODO demanded.
//
// When the frat has payoutsEnabled, the post-edit roster must still carry
// ≥ PAYOUT_MIN_VERIFIED (3) verified teammates (Matrix or higher) —
// re-derived here from badges, never trusted from the client meter.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { getBadgesForUsers } from "@/lib/badges";
import { isSyndicateEligible } from "@/lib/syndicates/demo";
import { isVerifiedHandle, PAYOUT_MIN_VERIFIED } from "@/lib/frats/demo";
import { serializeFrat } from "@/lib/frats/serialize";

export const dynamic = "force-dynamic";

const MAX_MEMBERS = 32;
const MIN_MEMBERS = 2;
const HANDLE_RE = /^[a-z0-9_]{1,30}$/;

function bad(error: string, status = 400) {
  return NextResponse.json({ ok: false, error }, { status });
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  let user;
  try {
    user = await requireUser();
  } catch {
    return bad("UNAUTHORIZED", 401);
  }

  const rl = rateLimit(`frats:members:${user.id}`, {
    max: 30,
    windowMs: 10 * 60 * 1000,
  });
  if (!rl.ok) return rateLimited(rl.retryAfterMs);

  const frat = await prisma.frat.findUnique({
    where: { id },
    select: { id: true, creatorId: true, payoutsEnabled: true },
  });
  if (!frat) return bad("NOT_FOUND", 404);
  if (frat.creatorId !== user.id) return bad("NOT_ADMIN", 403);

  let body: { members?: unknown };
  try {
    body = (await req.json()) as { members?: unknown };
  } catch {
    return bad("INVALID_JSON");
  }

  const founderHandle = user.username.toLowerCase();
  const raw = Array.isArray(body.members) ? body.members : null;
  if (!raw) return bad("BAD_MEMBERS");
  const handles: string[] = [];
  for (const m of raw) {
    if (typeof m !== "string") return bad("BAD_MEMBER");
    const h = m.trim().replace(/^@/, "").toLowerCase();
    if (!HANDLE_RE.test(h)) return bad("BAD_MEMBER_HANDLE");
    if (h === founderHandle) continue;
    if (!handles.includes(h)) handles.push(h);
  }
  // Founder always stays — counts toward the totals.
  if (handles.length + 1 < MIN_MEMBERS) return bad("NEED_ONE_MEMBER", 422);
  if (handles.length + 1 > MAX_MEMBERS) return bad("TOO_MANY_MEMBERS", 422);

  const users = await prisma.user.findMany({
    where: { username: { in: handles, mode: "insensitive" } },
    select: { id: true, username: true },
  });
  const idByHandle = new Map(users.map((u) => [u.username.toLowerCase(), u.id]));

  if (frat.payoutsEnabled) {
    const badgeMap = await getBadgesForUsers([
      user.id,
      ...idByHandle.values(),
    ]);
    let verified = isSyndicateEligible(badgeMap.get(user.id) ?? []) ? 1 : 0;
    for (const h of handles) {
      const uid = idByHandle.get(h);
      if (uid) {
        if (isSyndicateEligible(badgeMap.get(uid) ?? [])) verified += 1;
      } else if (isVerifiedHandle(h)) {
        verified += 1; // demo-cast attestation; flag-off returns false
      }
    }
    if (verified < PAYOUT_MIN_VERIFIED) {
      return bad("PAYOUTS_NEEDS_3_VERIFIED", 422);
    }
  }

  // Replace-all sync (keep the FOUNDER row) — same discipline as the
  // launchpad whitelist: a resubmit is authoritative, no drift.
  const updated = await prisma.$transaction(async (tx) => {
    await tx.fratMember.deleteMany({
      where: { fratId: id, role: "MEMBER" },
    });
    await tx.fratMember.createMany({
      data: handles.map((h) => ({
        fratId: id,
        handle: h,
        userId: idByHandle.get(h) ?? null,
        role: "MEMBER" as const,
      })),
    });
    return tx.frat.findUniqueOrThrow({
      where: { id },
      include: {
        members: {
          include: {
            user: {
              select: { username: true, displayName: true, avatarUrl: true },
            },
          },
          orderBy: { createdAt: "asc" },
        },
      },
    });
  });

  return NextResponse.json({ ok: true, frat: serializeFrat(updated) });
}
