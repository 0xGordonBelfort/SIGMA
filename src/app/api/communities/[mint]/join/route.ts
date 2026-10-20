// POST   /api/communities/[mint]/join  → join (only if the session wallet passes the gate;
//                                        an ungated community has none to pass,
//                                        and never while a live room ban stands:
//                                        403 BANNED)
// DELETE /api/communities/[mint]/join  → leave
//
// Both require auth and return { joined, memberCount }. Joining re-runs the
// token gate server-side against the user's registered wallet — a row in
// CommunityMembership therefore always means "passed the gate at join time"
// (for an ungated community, that the community had no gate then).
//
// memberCount is kept correct with an ATOMIC +1 / -1 on the Community row,
// applied ONLY when a membership row is actually inserted/deleted. Postgres
// row-locks the Community row for the delta, so concurrent joins/leaves compose
// without drift — unlike a count()-recompute, which under READ COMMITTED reads
// a snapshot that misses other in-flight writes and silently drifts low.
import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { checkCommunityAccessForUser } from "@/lib/communities/gate";
import { leaveCommunity } from "@/lib/communities/membership";
import { liveBansAmong, roomBanStatus } from "@/lib/rooms/bans";
import { communityBanScope } from "@/lib/rooms/roomKey";
import { roomUserLockKey, takeRoomLock } from "@/lib/rooms/locks";

export const dynamic = "force-dynamic";

/** Thrown inside the join's transaction to roll it back: a Ban committed
 *  while the gate was being read. */
class JoinBannedError extends Error {}

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ mint: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  const { mint } = await params;
  const community = await prisma.community.findFirst({
    where: { launch: { mint } },
    select: {
      id: true,
      gateMint: true,
      minHoldRaw: true,
      gated: true,
      launch: { select: { createdById: true } },
    },
  });
  if (!community) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });

  // ── A BANNED USER CANNOT SIMPLY REJOIN ──
  // A room Ban (the rooms API's moderation PATCH) removes the membership and
  // writes a RoomBan for community:<mint>. Without this refusal the banned
  // person would Join again and walk straight back in — membership skips the
  // read gate. Asked before the gate, so a ban costs no chain read. The
  // creator is never ban-checked ("exempt"), and a ban that cannot be READ
  // lets the join through with console.error ("unreadable", roomBanStatus)
  // rather than refusing every join on an infrastructure fault.
  const scope = communityBanScope(mint);
  const ban = await roomBanStatus({
    scope,
    userId: user.id,
    ownerId: community.launch.createdById,
  });
  if (ban === "banned") {
    return NextResponse.json({ error: "BANNED" }, { status: 403 });
  }

  // Re-check the gate server-side: on a gated community only holders may join
  // (requirement #3); an ungated one (Community.gated = false, founder
  // 2026-10-17) admits anyone signed in, decided by the same function with no
  // holding read. `fresh` skips the 30s TTL cache the read paths use: this
  // call grants a PERSISTENT membership row, and membership skips the gate
  // entirely from then on, so it must be decided on a live read rather than an
  // answer that may be up to half a minute old.
  //
  // Joining does not depend on Community.chatEnabled: the membership is the
  // community's, not the room's, and a chat-off community has no room to post
  // in anyway (the rooms API answers 409 CHAT_DISABLED).
  const access = await checkCommunityAccessForUser({
    userId: user.id,
    gateMint: community.gateMint,
    minHoldRaw: community.minHoldRaw,
    gated: community.gated,
    fresh: true,
  });
  if (!access.allowed) {
    return NextResponse.json({ error: "GATE_NOT_MET" }, { status: 403 });
  }

  // Insert the membership and bump the count atomically. The +1 fires only on a
  // real insert; a re-join by an existing member hits the unique constraint
  // (P2002) → caught as an idempotent no-op, no double-count.
  //
  // ── AND NOT IF A BAN LANDED WHILE THE GATE WAS READ ──
  // The fresh gate read above can take seconds, and a Ban committing inside
  // that window found no membership to remove — so this insert would leave a
  // live-banned user joined and counted. The transaction's first statement
  // takes the lock the moderation PATCH's Kick / Ban of this user also takes
  // (lib/rooms/locks), then re-asks the ban: a Ban already committed is seen
  // here and refuses (403 BANNED, nothing written); one still to come waits,
  // and its removal then finds this row. Re-asked only after a "clear"
  // answer: the owner is exempt, and an environment that could not read the
  // ban above stays fail-open rather than aborting every join here.
  try {
    const memberCount = await prisma.$transaction(async (tx) => {
      await takeRoomLock(tx, roomUserLockKey(scope, user.id));
      if (
        ban === "clear" &&
        (await liveBansAmong(tx, scope, [user.id], community.launch.createdById)).length > 0
      ) {
        throw new JoinBannedError();
      }
      await tx.communityMembership.create({
        data: { communityId: community.id, userId: user.id },
      });
      const c = await tx.community.update({
        where: { id: community.id },
        data: { memberCount: { increment: 1 } },
        select: { memberCount: true },
      });
      return c.memberCount;
    });
    return NextResponse.json({ joined: true, memberCount });
  } catch (e) {
    if (e instanceof JoinBannedError) {
      return NextResponse.json({ error: "BANNED" }, { status: 403 });
    }
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const c = await prisma.community.findUnique({
        where: { id: community.id },
        select: { memberCount: true },
      });
      return NextResponse.json({ joined: true, memberCount: c?.memberCount ?? 0 });
    }
    console.error("[community-join] join failed", e);
    return NextResponse.json({ error: "JOIN_FAILED" }, { status: 500 });
  }
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ mint: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  const { mint } = await params;
  const community = await prisma.community.findFirst({
    where: { launch: { mint } },
    select: { id: true },
  });
  if (!community) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });

  // Leaving needs no gate (and no ban check: leaving is always allowed). The
  // -1 fires only when a row was actually removed (deleteMany count > 0), so a
  // leave-when-not-a-member is a no-op and the count can't drift or go
  // negative — the one transaction body Kick and Ban share
  // (src/lib/communities/membership.ts).
  try {
    const { memberCount } = await leaveCommunity(community.id, user.id);
    return NextResponse.json({ joined: false, memberCount });
  } catch (e) {
    console.error("[community-join] leave failed", e);
    return NextResponse.json({ error: "LEAVE_FAILED" }, { status: 500 });
  }
}
