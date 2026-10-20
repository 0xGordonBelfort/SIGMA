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
// The roster rules live in one place, so the room moderation PATCH's Kick and
// Ban out of a frat room answer to exactly what this edit enforces.
import {
  countVerifiedSeats,
  meetsMinMembers,
  meetsPayoutsRule,
  MIN_MEMBERS,
} from "@/lib/frats/roster";

export const dynamic = "force-dynamic";

const MAX_MEMBERS = 32;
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
  if (!meetsMinMembers(handles.length + 1)) return bad("NEED_ONE_MEMBER", 422);
  if (handles.length + 1 > MAX_MEMBERS) return bad("TOO_MANY_MEMBERS", 422);

  const users = await prisma.user.findMany({
    where: { username: { in: handles, mode: "insensitive" } },
    select: { id: true, username: true },
  });
  const idByHandle = new Map(users.map((u) => [u.username.toLowerCase(), u.id]));

  // ── PAYOUTS IS AN OPT-IN. THIS ROUTE MAY ONLY EVER REFUSE, NEVER GRANT. ──
  // A previous pass computed eligibility for every edit and wrote the result
  // back, reasoning that the flag should be "derived truth". It is not: it is
  // written exactly once, at frat creation, from the founder's own choice
  // (POST /api/frats), and there is no toggle route. Deriving it therefore
  // switched payouts ON for creators who never asked — and then their next
  // roster edit hit the refusal below, which only applies to payouts frats.
  // Turning a capability on for someone is not a documentation fix.
  //
  // ⚠️ OWED, NOT FIXED HERE: because DELETE (a member leaving) can clear the
  // flag and nothing can set it, payoutsEnabled is one-way. Restoring it needs
  // a founder-facing toggle that does not exist — src/app/api/frats/[id] is
  // GET-only. That is a missing route, not something to paper over by inferring
  // consent from a roster edit.
  if (frat.payoutsEnabled) {
    const badgeMap = await getBadgesForUsers([user.id, ...idByHandle.values()]);
    // The founder's seat is bound (badges only); an unbound handle counts
    // only through the demo cast's attestation, which flag-off returns false.
    const verified = countVerifiedSeats(
      [
        { userId: user.id, handle: founderHandle },
        ...handles.map((h) => ({ userId: idByHandle.get(h) ?? null, handle: h })),
      ],
      (uid) => isSyndicateEligible(badgeMap.get(uid) ?? [])
    );
    if (!meetsPayoutsRule(verified)) {
      return bad("PAYOUTS_NEEDS_3_VERIFIED", 422);
    }
  }

  // ── AN EXISTING ROW'S BINDING IS PRESERVED, NEVER RE-DERIVED ──
  // This rebuilt every row's userId from the submitted handle via
  // User.username. But FratMember.handle is frozen at roster time while
  // usernames are freely changeable, so the handle the client echoes back is
  // the OLD one — and re-resolving it does two wrong things at once: the
  // renamed member no longer resolves, so their row is recreated UNBOUND and
  // they are silently ejected (chat authz and ?mine=1 both match on userId),
  // and if anyone has since claimed that freed handle, the row is bound to the
  // STRANGER — handing them read and write on a private frat room plus a
  // public roster listing under their own live name and avatar.
  //
  // So the prior binding wins for any handle already on the roster, and the
  // username lookup is used only for handles that are genuinely new.
  const priorRows = await prisma.fratMember.findMany({
    where: { fratId: id },
    select: { handle: true, userId: true },
  });
  const priorUserId = new Map(
    priorRows.map((r) => [r.handle.toLowerCase(), r.userId])
  );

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
        // A REAL prior binding wins (that is the point — never re-derive an
        // identity from a handle that may have changed hands). A NULL one does
        // NOT: those rows are teammates named before they signed up, and the
        // username lookup is the only path that ever binds them. Preserving
        // null too would have frozen them unbindable forever.
        userId: priorUserId.get(h) ?? idByHandle.get(h) ?? null,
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

// ══════════════════════════════════════════════════════════════════════════
//  DELETE /api/frats/[id]/members — LEAVE A FRAT YOU NEVER AGREED TO JOIN.
// ══════════════════════════════════════════════════════════════════════════
// Membership is created by the frat's CREATOR naming handles (POST /api/frats
// requires at least one, and PATCH above replaces the roster wholesale). Those
// handles are resolved to real accounts on the spot, with no invitation and no
// acceptance — and until this route existed, the only roster mutation in the
// codebase was the creator-only PATCH above. So being named was permanent from
// the named person's side, and it is not cosmetic: the roster is published
// unauthenticated on the Frats board and on /sq/<id>/profile carrying the
// person's live display name and avatar, the frat shows up in their own chats
// dropdown (/api/frats?mine=1 matches on membership), and a FratMember row is
// what grants read AND write on the frat's chat room. On a launch platform
// that is a ready-made endorsement forgery — "@trusted_trader is in this frat,
// which is linked to $SCAM" — assembled from one authenticated request.
//
// This gives the named person the one thing they had no way to do: get out.
// It removes their OWN row only; the creator's roster powers are untouched.
//
// ⚠️ WHAT THIS DELIBERATELY DOES NOT FIX. It is removal after the fact, not
// consent before it. A real invite needs a PENDING state on FratMember, which
// means a new FratRole enum value — a schema migration, and migrations are
// blocked in this pass. Nulling `userId` at creation would have served as an
// unbound "pending" marker with no migration, but the payouts-eligibility rule
// (PAYOUT_MIN_VERIFIED verified teammates, re-derived from badges by userId)
// reads those bindings, so unbinding by default would silently disqualify
// every frat from payouts. That is a working feature, so the consent model is
// recorded as owed rather than half-built here.
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  let user;
  try {
    user = await requireUser();
  } catch {
    return bad("UNAUTHORIZED", 401);
  }

  const rl = rateLimit(`frats:leave:${user.id}`, {
    max: 30,
    windowMs: 10 * 60 * 1000,
  });
  if (!rl.ok) return rateLimited(rl.retryAfterMs);

  const frat = await prisma.frat.findUnique({
    where: { id },
    select: { id: true, creatorId: true, payoutsEnabled: true },
  });
  if (!frat) return bad("NOT_FOUND", 404);

  // The creator leaving would orphan the frat: nothing else can edit the
  // roster, link a mint, or moderate the room. Deleting the frat outright is a
  // different decision (and there is no delete route), so refuse clearly rather
  // than leaving an unowned shell behind.
  if (frat.creatorId === user.id) {
    return bad("CREATOR_CANNOT_LEAVE", 409);
  }

  // ── MATCH ON THE BINDING *OR* THE HANDLE ──
  // Both roster writers store `userId: idByHandle.get(h) ?? null`, so a handle
  // that had no account at roster-write time is published with a NULL binding —
  // and the serializer emits the handle regardless. Matching only on userId
  // therefore missed the exact person this route was written for: someone named
  // before they signed up, who then gets 404 NOT_A_MEMBER and still cannot
  // leave. The handle comparison is case-insensitive because the create route
  // resolves handles that way.
  //
  // Still only ever the caller: userId equality, or a handle equal to the
  // caller's OWN username. There is no path here to name someone else.
  const removed = await prisma.fratMember.deleteMany({
    where: {
      fratId: id,
      OR: [
        { userId: user.id },
        { userId: null, handle: { equals: user.username, mode: "insensitive" } },
      ],
    },
  });
  if (removed.count === 0) return bad("NOT_A_MEMBER", 404);

  // ── AND THE PAYOUTS FLAG MUST NOT OUTLIVE THE ROSTER THAT EARNED IT ──
  // PATCH re-derives PAYOUT_MIN_VERIFIED before mutating and refuses an edit
  // that would drop a payouts frat below it. Leaving cannot be refused on those
  // grounds — consent is the whole point of this route — so the flag is
  // corrected instead of the departure being blocked. Without this,
  // FratProfile keeps rendering payouts as unlocked on a roster that no longer
  // qualifies, reading `frat.payoutsEnabled` directly.
  if (frat.payoutsEnabled) {
    const rows = await prisma.fratMember.findMany({
      where: { fratId: id },
      select: { handle: true, userId: true },
    });
    const ids = rows.map((r) => r.userId).filter((x): x is string => !!x);
    const badges = await getBadgesForUsers(ids);
    let verified = 0;
    for (const r of rows) {
      if (r.userId && isSyndicateEligible(badges.get(r.userId) ?? [])) {
        verified += 1;
      } else if (isVerifiedHandle(r.handle)) {
        verified += 1;
      }
    }
    if (verified < PAYOUT_MIN_VERIFIED || rows.length < MIN_MEMBERS) {
      await prisma.frat.update({
        where: { id },
        data: { payoutsEnabled: false },
      });
    }
  }

  return NextResponse.json({ ok: true, left: removed.count });
}
