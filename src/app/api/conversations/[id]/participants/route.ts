// Add people to a GROUP conversation after it was created.
//
// Founder 2026-10-23 (beta item 1): "Group chat creation works but adding
// members after creation is broken." There was no add path at all — the
// create route (POST /api/conversations) was the only way to put people in
// a group, and the thread header had nothing to click. This route is that
// path. Any current participant can add (the schema has no owner/role; see
// Conversation / ConversationParticipant in prisma/schema.prisma).
//
// Rules, mirroring the create route:
//   · viewer must be a participant, and the thread must be a group — a 1:1
//     is deduped by pairKey, so growing it in place would corrupt the dedupe
//     (start a group from the New Message modal instead)
//   · every added user must exist; blocks in EITHER direction between an
//     added user and ANY current participant refuse the whole add
//   · 20 people total, the same cap as creation
//   · the thread's updatedAt bumps so the inbox reorders
//   · realtime: a SIGNAL only (no content — the channels are public until
//     RLS lands, see docs/realtime-channel-privacy.md): `dm:{id}` gets a
//     members_changed tick so open threads re-read the roster over the
//     cookie-authed GET, and every participant's `inbox:{uid}` ticks.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { sendSignal } from "@/lib/messages/dmSignal";
import { getBadgesForUsers } from "@/lib/badges";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";
import { blockPairs, planGroupAdd } from "@/lib/messages/groupAdd";

// No group-size cap (founder correction 2026-10-23). The bound here is the
// REQUEST's — one picker's worth of ids per call, so a single body cannot
// carry an unbounded list — never a ceiling on the group.
const ADD_BATCH_MAX = 200;
const AddSchema = z.object({
  userIds: z.array(z.string().min(1)).min(1).max(ADD_BATCH_MAX),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Same limiter as creating a group: an add drops people into a thread they
  // never asked for, exactly like a create does.
  const gate = await rateLimit(`convo:create:${user.id}`, SOCIAL_LIMITS.convoCreate);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  let data: z.infer<typeof AddSchema>;
  try {
    data = AddSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const { id } = await params;
  const conv = await prisma.conversation.findUnique({
    where: { id },
    select: {
      id: true,
      isGroup: true,
      participants: { select: { userId: true } },
    },
  });
  if (!conv) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const memberIds = conv.participants.map((p) => p.userId);
  // The rules live in src/lib/messages/groupAdd.ts (executed by the gate).
  const plan = planGroupAdd({
    viewerId: user.id,
    memberIds,
    isGroup: conv.isGroup,
    requestedIds: data.userIds,
  });
  if (!plan.ok) {
    const { ok: _ok, status, ...body } = plan;
    void _ok;
    return NextResponse.json(body, { status });
  }
  const newIds = plan.add;

  const targets = await prisma.user.findMany({
    where: { id: { in: newIds } },
    select: { id: true },
  });
  if (targets.length !== newIds.length) {
    return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
  }

  // A block between an added person and ANYONE already in the room (either
  // direction) refuses the add — the same viewer-protective rule the create
  // route applies, extended to the people who are already inside.
  const blocked = await prisma.block.findFirst({
    where: { OR: blockPairs(memberIds, newIds) },
    select: { id: true },
  });
  if (blocked) return NextResponse.json({ error: "BLOCKED" }, { status: 403 });

  await prisma.$transaction([
    prisma.conversationParticipant.createMany({
      data: newIds.map((uid) => ({ conversationId: id, userId: uid })),
      skipDuplicates: true,
    }),
    prisma.conversation.update({
      where: { id },
      data: { updatedAt: new Date() },
    }),
  ]);

  // Fresh roster for the caller's header, badges included (the thread page
  // ships badges with `others`, so the live update carries the same shape).
  const roster = await prisma.conversationParticipant.findMany({
    where: { conversationId: id },
    include: {
      user: {
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      },
    },
    orderBy: { joinedAt: "asc" },
  });
  const badgeMap = await getBadgesForUsers(roster.map((r) => r.userId));
  const others = roster
    .filter((r) => r.userId !== user.id)
    .map((r) => ({ ...r.user, badges: badgeMap.get(r.userId) ?? [] }));
  const added = others.filter((o) => newIds.includes(o.id));

  // Signals only (see the header comment). sendSignal removes each channel
  // after its send — the singleton client must not accumulate one per add.
  await sendSignal(supabaseAdmin.channel(`dm:${id}`), "message", {
    type: "members_changed",
    timestamp: new Date().toISOString(),
  });
  for (let i = 0; i < roster.length; i += 50) {
    await Promise.all(
      roster
        .slice(i, i + 50)
        .map((r) => sendSignal(supabaseAdmin.channel(`inbox:${r.userId}`), "update", {}))
    );
  }

  return NextResponse.json({ added, others });
}
