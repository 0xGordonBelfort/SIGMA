// Get + end a stream, manage hosts
import { NextResponse } from "next/server";
import { z } from "zod";
import { PublicKey } from "@solana/web3.js";
import { prisma } from "@/lib/prisma";
import { getCurrentUser, requireUser } from "@/lib/auth";
import { fanoutGoLive } from "@/lib/notifications";
import { onStreamLive, onStreamEnded } from "@/lib/max/bot-lifecycle";
import { startStreamEgress, stopStreamEgress } from "@/lib/streams/egress";
import { endOtherLiveStreamsForHost } from "@/lib/streams/endStream";
import { PUBLIC_USER_SELECT } from "@/lib/streams/publicUser";
import { projectHostPublishPermission } from "@/lib/streams/hostPermissions";
import { endLiveKitRoom } from "@/lib/livekit";
import { supabaseAdmin } from "@/lib/supabase/server";
import { checkStreamAccess } from "@/lib/streams/access";

export async function GET(
  _: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  // This route is UNAUTHENTICATED (viewers hit it before joining a room), so
  // user rows must go through PUBLIC_USER_SELECT — never `creator: true` /
  // `user: true`, which would leak email / wallets / greenDiamonds / isAdmin.
  const stream = await prisma.stream.findUnique({
    where: { id },
    include: {
      creator: { select: PUBLIC_USER_SELECT },
      // ⚠️ `select`, NOT `include` — and the difference is a privacy one.
      // `include` on this relation returns EVERY StreamHost scalar, and this
      // route is deliberately unauthenticated (viewers hit it before joining).
      // StreamHost gained `mutedAt` with the moderation work, so an `include`
      // here would publish "who has been force-muted in this space" to anyone
      // who can guess a stream id. Moderation state belongs behind the
      // host-gated GET /api/streams/[id]/moderation, which is where the live
      // room's roster reads it from.
      hosts: {
        select: {
          id: true,
          streamId: true,
          userId: true,
          slot: true,
          joinedAt: true,
          leftAt: true,
          user: { select: PUBLIC_USER_SELECT },
        },
      },
      coHostInvites: {
        where: { status: "PENDING" },
        include: {
          invitedUser: {
            select: {
              id: true,
              username: true,
              displayName: true,
              avatarUrl: true,
            },
          },
        },
      },
      speakRequests: {
        where: { status: "PENDING" },
        include: {
          user: {
            select: {
              id: true,
              username: true,
              displayName: true,
              avatarUrl: true,
            },
          },
        },
        orderBy: { createdAt: "desc" },
      },
    },
  });
  if (!stream) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });

  // …and the Stream's OWN scalars need the same treatment: anyone holding the
  // id can read this route, including for a private / token-gated / subscriber
  // -only room. `getCurrentUser` returns null rather than throwing, so an
  // anonymous viewer simply lands in the non-host branch.
  const viewer = await getCurrentUser();
  const viewerId = viewer?.id ?? null;
  const isHost =
    !!viewerId &&
    (viewerId === stream.creatorId ||
      stream.hosts.some((h) => h.userId === viewerId));
  if (isHost) return NextResponse.json({ stream });

  // Host-private: the Max co-pilot seed prompt, the LiveKit egress handle, and
  // the super-chat payout override. Never leave the host branch.
  const {
    coPilotContext: _coPilotContext,
    egressId: _egressId,
    superChatReceiverWallet: _superChatReceiverWallet,
    ...publicStream
  } = stream;

  // ══════════════════════════════════════════════════════════════════════
  //  A GATED ROOM'S CONTENT IS NOT PUBLIC JUST BECAUSE ITS METADATA IS.
  // ══════════════════════════════════════════════════════════════════════
  // The redaction above used to be the whole story, under a comment saying
  // "gate flags, hlsUrl, pinnedState … advertised to viewers by design". That
  // is right for an UNGATED space and wrong for every other kind: hlsUrl is
  // the live video, replayUrl is the finished recording, and pinnedState is
  // the room's pinned layout. Handing those to an anonymous caller makes a
  // subscriber-only space — a paid product — readable by anyone who fetches a
  // URL, and does the same for token-gated and request-access rooms.
  //
  // src/lib/streams/access.ts states the rule this route was missing:
  // "Anything else that exposes room-private data has to run them too,
  // otherwise a viewer who was 403'd out of the join can still reach the
  // room's contents through the side door." The chat, super-chats and
  // pinned-state routes all obey it; this one, the widest of them, did not.
  //
  // The metadata deliberately STAYS public. The client renders the gate wall
  // itself from this payload — title, creator, and which gate applies — so
  // 404ing or 403ing the whole route would replace "subscribe to watch" with
  // a dead page. Only the content fields are withheld.
  const access = await checkStreamAccess(id, viewer);
  const gatedStream = access.ok
    ? publicStream
    : {
        ...publicStream,
        // The COLUMN is `recordingUrl` (schema.prisma model Stream). An
        // earlier version of this redaction nulled `replayUrl`, which does not
        // exist on the row — so it added a null key nobody reads while the
        // actual finished recording stayed readable. Names checked against the
        // schema, not guessed from the API's vocabulary.
        hlsUrl: null,
        recordingUrl: null,
        pinnedState: null,
      };
  // Pending invites / speak requests are the host's moderation queue. A
  // non-host sees only their OWN row, which is all the client needs for its
  // "hand raised" / "invite pending" state.
  return NextResponse.json({
    /** False when the caller is outside this room's gate: the content fields
     *  above are withheld and the client should render its gate wall. */
    contentGated: !access.ok,
    stream: {
      ...gatedStream,
      coHostInvites: viewerId
        ? stream.coHostInvites.filter((i) => i.invitedUserId === viewerId)
        : [],
      speakRequests: viewerId
        ? stream.speakRequests.filter((r) => r.userId === viewerId)
        : [],
    },
  });
}

const PatchSchema = z.object({
  action: z.enum([
    "end",
    "addHost",
    "removeHost",
    "edit",
    "goLive",
    "setCharityWallet",
  ]),
  userId: z.string().optional(),
  // edit-only — all optional; only provided fields are updated
  title: z.string().min(1).max(120).optional(),
  description: z.string().max(500).optional(),
  backgroundUrl: z.string().url().nullable().optional(),
  scheduledFor: z.string().datetime().optional(),
  // setCharityWallet-only — null/empty clears the wallet.
  charityWalletAddress: z.string().min(0).max(64).nullable().optional(),
});

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { id } = await params;
  const stream = await prisma.stream.findUnique({
    where: { id },
    include: { hosts: true },
  });
  if (!stream) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (stream.creatorId !== user.id)
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let body: z.infer<typeof PatchSchema>;
  try {
    body = PatchSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  if (body.action === "end") {
    await prisma.stream.update({
      where: { id },
      data: { status: "ENDED", endedAt: new Date() },
    });
    // This branch used to flip the row and stop egress, and nothing else — no
    // "ended" broadcast, so connected clients were never told to leave, and no
    // onStreamEnded, so the Max bot kept running. Both are what POST
    // /api/streams/[id]/end has always done; ending a space should not depend
    // on which of the two endpoints the caller happened to use.
    supabaseAdmin
      .channel(`stream:${id}`)
      .send({ type: "broadcast", event: "ended", payload: {} })
      .catch(() => {});
    onStreamEnded(id).catch(() => {});
    // Stop the live HLS egress (and clear hlsUrl). Idempotent + fire-and-forget
    // — a hung egress stop must not block the host ending the space. Then close
    // the LiveKit room so nobody keeps publishing into an ended space; chained
    // after egress so the EGRESS_COMPLETE webhook still lands (see end/route.ts).
    stopStreamEgress(id)
      .catch(() => {})
      .then(() => endLiveKitRoom(stream.roomName, "streams/patch-end"))
      .catch(() => {});
    return NextResponse.json({ ok: true });
  }

  if (body.action === "addHost") {
    if (!body.userId) return NextResponse.json({ error: "userId required" }, { status: 400 });
    if (stream.hosts.length >= 4)
      return NextResponse.json({ error: "MAX_HOSTS_REACHED" }, { status: 400 });
    // Already on stage → @@unique([streamId,userId]) would P2002 into an
    // opaque 500. Answer 409 so the host can tell "already up" from "broke".
    if (stream.hosts.some((h) => h.userId === body.userId))
      return NextResponse.json({ error: "ALREADY_HOST" }, { status: 409 });
    // First EMPTY slot, not hosts.length: removing a middle host leaves a hole
    // (slots [0,2,3] with length 3), and length would collide with the
    // existing slot-3 row on @@unique([streamId,slot]). Same scan as the
    // requests-promote and cohost-accept paths.
    const taken = new Set(stream.hosts.map((h) => h.slot));
    let slot = 0;
    while (slot < 4 && taken.has(slot)) slot += 1;
    await prisma.streamHost.create({
      data: { streamId: id, userId: body.userId, slot },
    });
    // Grant publish on the running room too — the row alone only changes what
    // their NEXT token says.
    const live = await projectHostPublishPermission({
      streamId: id,
      roomName: stream.roomName,
      creatorId: stream.creatorId,
      userId: body.userId,
      scope: "streams/addHost",
    });
    return NextResponse.json({ ok: true, live });
  }

  if (body.action === "removeHost") {
    if (!body.userId) return NextResponse.json({ error: "userId required" }, { status: 400 });
    await prisma.streamHost.deleteMany({
      where: { streamId: id, userId: body.userId },
    });
    // Revoke live + cut any track already on air. Unlike DELETE
    // /hosts/[userId], this branch has no "cannot remove the creator" guard,
    // so removing the creator's own row is reachable here. That is exactly why
    // projectHostPublishPermission RE-DERIVES the answer instead of assuming
    // "row deleted ⇒ silence them": the creator check still passes, so they
    // keep publishing, matching what a rejoin would give them.
    const live = await projectHostPublishPermission({
      streamId: id,
      roomName: stream.roomName,
      creatorId: stream.creatorId,
      userId: body.userId,
      scope: "streams/removeHost",
    });
    return NextResponse.json({ ok: true, live });
  }

  if (body.action === "edit") {
    // Only SCHEDULED streams can be edited — once a space is LIVE, the title
    // and graphic are baked in. Live streams use addHost/removeHost.
    if (stream.status !== "SCHEDULED") {
      return NextResponse.json(
        { error: "ONLY_SCHEDULED_CAN_BE_EDITED" },
        { status: 409 }
      );
    }
    const updated = await prisma.stream.update({
      where: { id },
      data: {
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.description !== undefined
          ? { description: body.description }
          : {}),
        ...(body.backgroundUrl !== undefined
          ? { backgroundUrl: body.backgroundUrl }
          : {}),
        ...(body.scheduledFor !== undefined
          ? { scheduledFor: new Date(body.scheduledFor) }
          : {}),
      },
    });
    return NextResponse.json({ stream: updated });
  }

  if (body.action === "setCharityWallet") {
    // Host-only update that works on any status (including LIVE) so the
    // creator can advertise / change a charity wallet mid-stream without
    // ending the space. Empty string is treated as "clear it".
    const next = (body.charityWalletAddress ?? "").trim();
    // Must be a real Solana address: the composer builds an SPL transfer to
    // it and the confirm route verifies against it — any other string turns
    // every charity tip into a failed transaction or a stranded PENDING row.
    if (next.length > 0) {
      try {
        new PublicKey(next);
      } catch {
        return NextResponse.json(
          { error: "INVALID_CHARITY_WALLET" },
          { status: 400 }
        );
      }
    }
    const updated = await prisma.stream.update({
      where: { id },
      data: { charityWalletAddress: next.length > 0 ? next : null } as any,
    });
    return NextResponse.json({ stream: updated });
  }

  if (body.action === "goLive") {
    // Flip a SCHEDULED stream to LIVE. Used by the edit page's "Go live now"
    // shortcut so creators don't have to wait for the scheduled time.
    if (stream.status !== "SCHEDULED") {
      return NextResponse.json(
        { error: "ONLY_SCHEDULED_CAN_GO_LIVE" },
        { status: 409 }
      );
    }
    // Atomic SCHEDULED→LIVE so concurrent go-live requests (double-click,
    // retry, multi-tab/device) can't BOTH fire the post/fanout/bot/egress side
    // effects — only the request that actually flips the row proceeds. The
    // earlier findUnique check above is just a fast 409; this is the real guard.
    const transition = await prisma.stream.updateMany({
      where: { id, status: "SCHEDULED" },
      data: { status: "LIVE", startedAt: new Date() },
    });
    if (transition.count !== 1) {
      return NextResponse.json({ error: "ALREADY_LIVE" }, { status: 409 });
    }
    const updated = await prisma.stream.findUnique({ where: { id } });
    if (!updated) {
      return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    }
    // Enforce one live space per account — supersede any other still-LIVE stream
    // for this host (stale/ghost rows) so the /streams dedupe can't surface one
    // with no hlsUrl instead of this space. Awaited (fast DB flip); the
    // egress/bot teardown runs fire-and-forget inside.
    await endOtherLiveStreamsForHost({ creatorId: user.id, exceptStreamId: id });
    // Auto-share to host's timeline at go-live. Idempotent: if a "share to
    // timeline" Post was already created at scheduling time we don't make a
    // second one. The scheduled card auto-rotates to the LIVE state since
    // the same Post.streamId points at the now-LIVE Stream.
    const existingShare = await prisma.post.findFirst({
      where: { streamId: id, authorId: user.id },
      select: { id: true },
    });
    if (!existingShare) {
      await prisma.post
        .create({
          data: {
            authorId: user.id,
            body: null,
            type: "TEXT",
            streamId: id,
          },
        })
        .catch((e) =>
          console.error("[go-live] auto post create failed", e)
        );
    }
    // Notify followers now that the space is actually live.
    fanoutGoLive({ creatorId: user.id, streamId: id }).catch(() => {});
    // Spawn the Max-bot if Co-Pilot is enabled for this stream.
    // Fire-and-forget: bot service may be unreachable / slow, and
    // the human side of the room shouldn't block on it. The bot
    // service is idempotent so duplicate calls (e.g., host clicks
    // Go Live twice) are safe. See src/lib/max/bot-lifecycle.ts.
    onStreamLive({
      streamId: id,
      roomName: updated.roomName,
      coPilotEnabled: updated.coPilotEnabled,
    }).catch(() => {});
    // Start the live HLS egress for VIDEO spaces (no-op for AUDIO / unprovisioned).
    // Fire-and-forget — see the same hook in POST /api/streams.
    startStreamEgress({
      streamId: id,
      roomName: updated.roomName,
      mode: updated.mode,
    }).catch(() => {});
    return NextResponse.json({ stream: updated });
  }

  return NextResponse.json({ error: "BAD_REQUEST" }, { status: 400 });
}
