// Live room moderation — force-mute, kick and ban, applied to the RUNNING
// LiveKit room and not just to somebody's screen.
//
// WHY ONE ROUTE FOR THREE VERBS. Every action here shares the same four-step
// shape: authorize the moderator, refuse the forbidden targets, COMMIT THE
// DURABLE ROW, then project onto LiveKit. Split across three files that
// sequence gets copy-pasted three times and drifts — which is exactly how the
// four hand-rolled cron auth checks this codebase already had to consolidate
// ended up with two different comparison bugs between them. The action is a
// discriminated union so each verb still gets its own argument validation.
//
// ORDERING IS A SECURITY PROPERTY, NOT A STYLE CHOICE. The row is always
// written before the LiveKit call, for the reason spelled out in
// src/lib/livekit.ts: a successful eject on top of a failed row write is
// someone who is gone for three seconds and then back with full rights.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { removeLiveKitParticipant } from "@/lib/livekit";
import {
  projectHostPublishPermission,
  resolveLiveParticipantIdentity,
} from "@/lib/streams/hostPermissions";

const Schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("mute"), userId: z.string().min(1) }),
  z.object({ action: z.literal("unmute"), userId: z.string().min(1) }),
  z.object({ action: z.literal("muteAll") }),
  z.object({ action: z.literal("unmuteAll") }),
  z.object({ action: z.literal("kick"), userId: z.string().min(1) }),
  z.object({
    action: z.literal("ban"),
    userId: z.string().min(1),
    reason: z.string().max(280).optional(),
  }),
  z.object({ action: z.literal("unban"), userId: z.string().min(1) }),
]);

/** ── THE PERMISSION MODEL, IN ONE PLACE ──────────────────────────────────
 *
 *  CREATOR    — everything, over anyone but themselves.
 *  CO-HOST    — may kick a listener. Nothing else.
 *  AUDIENCE   — nothing (403 at the gate below).
 *
 *  WHY CO-HOSTS CANNOT TOUCH EACH OTHER, INCLUDING IN BULK. This schema has
 *  no speaker/co-host split: `StreamHost` IS the co-host row ("0..3 — Sigma
 *  supports up to 4 equal hosts"), so every possible mute target is a PEER
 *  moderator. The single-target guard below already refuses a co-host
 *  moderating another co-host; leaving muteAll/unmuteAll open to co-hosts
 *  would have handed them the identical power in one request that takes no
 *  `userId` and therefore skips that guard entirely — co-host A silencing
 *  co-host B, and the creator's own co-hosts, wholesale.
 *
 *  So the bulk verbs are creator-only. A co-host keeps the power that is
 *  actually theirs to have — ejecting a disruptive LISTENER — and cannot
 *  reach a peer by any route, single or bulk.
 *
 *  ban/unban are creator-only for the separate reason that barring someone
 *  from a creator's room for good is the room owner's call — the same line
 *  `DELETE .../hosts/[userId]` draws when it refuses co-host removal to
 *  anyone but the creator. */
const CREATOR_ONLY = new Set(["ban", "unban", "muteAll", "unmuteAll"]);

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { id } = await params;

  let body: z.infer<typeof Schema>;
  try {
    body = Schema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const stream = await prisma.stream.findUnique({
    where: { id },
    include: { hosts: true },
  });
  if (!stream) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });

  const isCreator = stream.creatorId === me.id;

  // ⚠️ A FORCE-MUTED HOST IS NOT A MODERATOR. `mutedAt == null` is doing real
  // security work here, not tidiness.
  //
  // Being muted does not delete the StreamHost row — that is the entire point,
  // it is what makes the mute survive a rejoin. But it means a muted speaker
  // still satisfies a naive `hosts.some(h => h.userId === me.id)` co-host
  // test, and could therefore call this very route to undo their own
  // punishment. The single-target guards below happen to stop the direct
  // `unmute` of themselves (a speaker targeting a speaker is refused to
  // anyone but the creator), but the BULK verbs take no `userId` at all and
  // skip those guards entirely: a muted co-host could call `unmuteAll` and
  // clear `mutedAt` for the whole stage, themselves included.
  //
  // Fixing it at the source rather than per-verb means no future verb can
  // re-open it by forgetting a check.
  const isCoHost = stream.hosts.some(
    (h) => h.userId === me.id && h.mutedAt == null
  );

  if (!isCreator && !isCoHost) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  if (CREATOR_ONLY.has(body.action) && !isCreator) {
    return NextResponse.json({ error: "CREATOR_ONLY" }, { status: 403 });
  }

  // ── TARGET GUARDS ────────────────────────────────────────────────────────
  // Applied before any write, and to every single-target verb at once, so a
  // new verb cannot be added that quietly skips them.
  if ("userId" in body) {
    /* ── THE TARGET MUST BE A REAL USER ───────────────────────────────────
       `ban` writes a row whose userId is a foreign key onto User. A userId
       that does not exist raises P2003 mid-request, which surfaces as a 500 —
       and the client has ALREADY optimistically stripped that person from the
       roster, so the moderator sees a server error over a roster that now
       disagrees with the database.
       This is not hypothetical: the v2 room's stage roster is still seeded
       from fixtures (`mockParticipant` → "u-junodelta"), so every target it
       offers in a demo-mode room is a synthetic id. A clean 404 lets the
       client roll back and say so instead of throwing. */
    const target = await prisma.user.findUnique({
      where: { id: body.userId },
      select: { id: true },
    });
    if (!target) {
      return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
    }

    // The creator cannot be muted, kicked or banned from their own space —
    // by anyone, including themselves. Without this a co-host could eject
    // the room owner, which is a takeover, not moderation.
    if (body.userId === stream.creatorId) {
      return NextResponse.json(
        { error: "CANNOT_MODERATE_CREATOR" },
        { status: 400 }
      );
    }
    // Only the creator may moderate another co-host. Co-hosts are peers; if
    // they could mute each other the last one to click wins, and a co-host
    // could clear the stage of every other moderator.
    const targetIsCoHost = stream.hosts.some((h) => h.userId === body.userId);
    if (targetIsCoHost && !isCreator) {
      return NextResponse.json(
        { error: "CANNOT_MODERATE_COHOST" },
        { status: 403 }
      );
    }
  }

  const roomName = stream.roomName;

  switch (body.action) {
    // ── FORCE MUTE / UNMUTE ────────────────────────────────────────────────
    // The durable half is StreamHost.mutedAt; the live half is the permission
    // projection, which flips canPublish AND force-mutes whatever is already
    // on air. Both come from the same derivation, so a mute survives a rejoin
    // instead of evaporating on refresh.
    case "mute":
    case "unmute": {
      const muted = body.action === "mute";
      const { count } = await prisma.streamHost.updateMany({
        where: { streamId: id, userId: body.userId },
        data: { mutedAt: muted ? new Date() : null },
      });
      // No host row means they are not a speaker, so there is nothing to
      // mute. Reported rather than silently "succeeding".
      if (count === 0) {
        return NextResponse.json({ error: "NOT_A_SPEAKER" }, { status: 404 });
      }

      const live = await projectHostPublishPermission({
        streamId: id,
        roomName,
        creatorId: stream.creatorId,
        userId: body.userId,
        scope: `moderation/${body.action}`,
      });

      await broadcast(id, "speaker_muted", {
        userId: body.userId,
        muted,
        by: me.id,
      });
      return NextResponse.json({ ok: true, muted, live });
    }

    // ── MUTE / UNMUTE EVERY SPEAKER ────────────────────────────────────────
    // This is what the ⋯ menu's "Mute All Speakers" used to do to a React
    // array and nothing else. The creator is excluded on both legs: they are
    // never muted (the projection short-circuits them anyway, so including
    // them would just log a no-op), and unmuteAll must not hand the mic to
    // someone who was individually muted for cause... which it DOES, because
    // "unmute all" is exactly that request. Stated so it is a decision, not
    // an accident.
    case "muteAll":
    case "unmuteAll": {
      const muted = body.action === "muteAll";
      const targets = stream.hosts.filter((h) => h.userId !== stream.creatorId);

      await prisma.streamHost.updateMany({
        where: { streamId: id, userId: { in: targets.map((t) => t.userId) } },
        data: { mutedAt: muted ? new Date() : null },
      });

      // Projected one at a time on purpose: each is an independent LiveKit
      // round trip with its own failure mode, and Promise.all would let one
      // rejection mask the rest. `allSettled` keeps every outcome.
      const results = await Promise.allSettled(
        targets.map((t) =>
          projectHostPublishPermission({
            streamId: id,
            roomName,
            creatorId: stream.creatorId,
            userId: t.userId,
            scope: `moderation/${body.action}`,
          })
        )
      );
      const applied = results.filter(
        (r) => r.status === "fulfilled" && r.value.status === "applied"
      ).length;
      // Ground truth for the moderator: anyone we could not confirm silent.
      const stillPublishing = results.filter(
        (r) => r.status === "fulfilled" && r.value.stillPublishing
      ).length;
      /* ⚠️ AND THE ONES THAT NEVER REACHED LIVEKIT AT ALL.
         This branch used to return `applied` and `stillPublishing` only. When
         LiveKit is unreachable EVERY projection fails, and every failure path
         reports stillPublishing:false — so the route answered
         {ok:true, applied:0, stillPublishing:0} and the client, seeing no
         `live` key and a zero count, showed nothing. The moderator watched the
         whole stage go grey while every speaker stayed on air: the same lie
         the single-target path was just fixed for, in the one branch that fix
         did not cover. */
      const failed = results.filter(
        (r) =>
          r.status === "rejected" ||
          r.value.status === "failed" ||
          r.value.status === "not_configured"
      ).length;

      await broadcast(id, "all_speakers_muted", { muted, by: me.id });
      return NextResponse.json({
        ok: true,
        muted,
        speakers: targets.length,
        applied,
        failed,
        stillPublishing,
      });
    }

    // ── KICK ───────────────────────────────────────────────────────────────
    // Ejects the current connection and nothing more. They MAY rejoin — that
    // is the documented difference from ban, and the response says so rather
    // than letting the UI imply permanence.
    case "kick": {
      // Drop any speaker row first so a kicked co-host does not come back
      // with a live mic if they rejoin. Committed before the eject.
      await prisma.streamHost.deleteMany({
        where: { streamId: id, userId: body.userId },
      });

      const { identity, inRoom } = await resolveLiveParticipantIdentity({
        roomName,
        userId: body.userId,
        scope: "moderation/kick",
      });
      const live = identity
        ? await removeLiveKitParticipant({
            roomName,
            identity,
            scope: "moderation/kick",
          })
        : "not_in_room";

      await broadcast(id, "participant_kicked", {
        userId: body.userId,
        by: me.id,
      });
      return NextResponse.json({ ok: true, live, wasInRoom: inRoom });
    }

    // ── BAN ────────────────────────────────────────────────────────────────
    // Row first — it is the part that has to be true. The eject is best
    // effort: even if LiveKit is unreachable, the token gate refuses them a
    // token from this moment on, so the worst case is that they finish the
    // current session and can never come back.
    case "ban": {
      await prisma.streamBan.upsert({
        where: { streamId_userId: { streamId: id, userId: body.userId } },
        create: {
          streamId: id,
          userId: body.userId,
          bannedById: me.id,
          reason: body.reason ?? null,
        },
        update: { bannedById: me.id, reason: body.reason ?? null },
      });
      await prisma.streamHost.deleteMany({
        where: { streamId: id, userId: body.userId },
      });

      const { identity, inRoom } = await resolveLiveParticipantIdentity({
        roomName,
        userId: body.userId,
        scope: "moderation/ban",
      });
      const live = identity
        ? await removeLiveKitParticipant({
            roomName,
            identity,
            scope: "moderation/ban",
          })
        : "not_in_room";

      await broadcast(id, "participant_banned", {
        userId: body.userId,
        by: me.id,
      });
      return NextResponse.json({ ok: true, live, wasInRoom: inRoom });
    }

    case "unban": {
      await prisma.streamBan.deleteMany({
        where: { streamId: id, userId: body.userId },
      });
      await broadcast(id, "participant_unbanned", {
        userId: body.userId,
        by: me.id,
      });
      // Nothing to project: an unban only changes what the NEXT token says,
      // and they are by definition not connected.
      return NextResponse.json({ ok: true });
    }
  }
}

/** GET — the current ban list, for a host-only management surface. */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;
  const stream = await prisma.stream.findUnique({
    where: { id },
    include: { hosts: true },
  });
  if (!stream) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  // Same predicate as POST, including the `mutedAt == null` clause — a
  // force-muted co-host has no moderator standing, and that has to mean the
  // read side too, not just the writes.
  if (
    stream.creatorId !== me.id &&
    !stream.hosts.some((h) => h.userId === me.id && h.mutedAt == null)
  ) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const bans = await prisma.streamBan.findMany({
    where: { streamId: id },
    orderBy: { createdAt: "desc" },
    select: {
      userId: true,
      reason: true,
      createdAt: true,
      bannedById: true,
      user: { select: { username: true, displayName: true, avatarUrl: true } },
    },
  });
  const mutedSpeakers = await prisma.streamHost.findMany({
    where: { streamId: id, mutedAt: { not: null } },
    select: { userId: true, mutedAt: true },
  });

  return NextResponse.json({ bans, mutedSpeakers });
}

/** Realtime fan-out. Never allowed to fail the moderation action: the row is
 *  already committed and the LiveKit projection has already happened, so a
 *  dropped broadcast costs a UI refresh, not correctness. */
async function broadcast(
  streamId: string,
  event: string,
  payload: Record<string, unknown>
) {
  await supabaseAdmin
    .channel(`stream:${streamId}:moderation`)
    .send({ type: "broadcast", event, payload })
    .catch(() => {});
}
