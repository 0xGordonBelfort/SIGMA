// Listener-side: create a speak request (raise hand or request to speak).
// Hosts/creator-side: list pending requests.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";

const PostSchema = z.object({
  kind: z.enum(["HAND", "SPEAK"]),
});

export async function GET(
  _: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { id } = await params;

  // Stage-side only. The rows carry the requester's identity, so an open
  // GET let anyone holding a stream id enumerate who is trying to get on
  // stage in any room — including private spaces they were never admitted
  // to. Same creator-or-active-host check every host-gated endpoint in this
  // directory runs (canonical pattern: /requests/[reqId]/route.ts).
  const stream = await prisma.stream.findUnique({
    where: { id },
    include: { hosts: true },
  });
  if (!stream) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });

  const isCreator = stream.creatorId === me.id;
  const isStageMember = stream.hosts.some(
    (h) => h.userId === me.id && h.leftAt === null
  );
  if (!isCreator && !isStageMember)
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  const requests = await prisma.speakRequest.findMany({
    where: { streamId: id, status: "PENDING" },
    include: {
      user: {
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      },
    },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json({ requests });
}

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
  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let kind: z.infer<typeof PostSchema>["kind"];
  try {
    ({ kind } = PostSchema.parse(await req.json()));
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  // Needed both to 404 cleanly (instead of a P2003 FK 500 on the insert)
  // and to know whether a PROMOTED SPEAK row doubles as the private-space
  // access grant (see the guard below).
  const stream = await prisma.stream.findUnique({
    where: { id },
    select: { requestAccessRequired: true },
  });
  if (!stream) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });

  // ONE row per (stream, user, kind) — a re-raise revives the same row back
  // to PENDING with a fresh createdAt instead of stacking a new row next to
  // the old terminal one (the old status-in-unique design crashed with P2002
  // on the second raise→cancel cycle). Idempotent: raising while already
  // PENDING just refreshes the timestamp.
  //
  // Deliberately NO relation `include` on the upsert: any nested read
  // disqualifies Prisma's native `INSERT ... ON CONFLICT DO UPDATE` and
  // silently falls back to the emulated find-then-create upsert, whose
  // create branch races under concurrent first-time POSTs (double-tap on
  // mobile) and throws the very P2002 this redesign exists to kill.
  // Verified against this schema: no include → one atomic ON CONFLICT
  // statement. The broadcast below only needs the requester's identity, and
  // that's the caller — build it from `me` instead of re-reading the
  // relation.
  //
  // PROMOTED guard — in a private space (requestAccessRequired) the token
  // route treats a kind=SPEAK status=PROMOTED row as the durable ACCESS
  // grant (token/route.ts). Blindly upserting to PENDING would destroy that
  // grant the moment an approved-then-demoted listener taps "Request to
  // speak" (PROMOTED→PENDING→DISMISSED → locked out on next token fetch).
  // So for that one case we take a guarded revive-or-create path instead of
  // the blind upsert: revive only non-PROMOTED rows, and answer 409 if the
  // row is the grant. Everywhere else (public streams, HAND) the atomic
  // upsert stays.
  const identity = { streamId: id, userId: me.id, kind };
  const guardPromoted = kind === "SPEAK" && stream.requestAccessRequired;

  let request: { id: string; kind: string; status: string } | null = null;
  if (!guardPromoted) {
    request = await prisma.speakRequest.upsert({
      where: { streamId_userId_kind: identity },
      update: { status: "PENDING", createdAt: new Date(), resolvedAt: null },
      create: { ...identity, status: "PENDING" },
    });
  } else {
    // Revive an existing row ONLY if it isn't the PROMOTED access grant.
    const revived = await prisma.speakRequest.updateMany({
      where: { ...identity, status: { not: "PROMOTED" } },
      data: { status: "PENDING", createdAt: new Date(), resolvedAt: null },
    });
    if (revived.count === 0) {
      // No revivable row — either no row at all (create it) or the row is
      // PROMOTED (create collides with the unique → P2002 → inspect it).
      try {
        request = await prisma.speakRequest.create({
          data: { ...identity, status: "PENDING" },
        });
      } catch (e) {
        // P2002 = a row exists after all (PROMOTED grant, or a concurrent
        // double-tap won the create race). Anything else is a real error.
        if ((e as { code?: string }).code !== "P2002") throw e;
      }
    }
    if (!request) {
      const row = await prisma.speakRequest.findUnique({
        where: { streamId_userId_kind: identity },
      });
      // Row vanished between conflict and read — vanishingly rare; the
      // client treats non-ok as a silent no-op and the user can re-tap.
      if (!row)
        return NextResponse.json({ error: "CONFLICT" }, { status: 409 });
      if (row.status === "PROMOTED") {
        // The durable access grant — refuse to downgrade it. 409 is a
        // no-op on the client (toggleSpeakRequest only refetches on ok).
        return NextResponse.json(
          { error: "ALREADY_APPROVED" },
          { status: 409 }
        );
      }
      request = row; // revived by us or by a concurrent POST — same row
    }
  }

  // Tell the room (hosts especially) about the new request
  await supabaseAdmin
    .channel(`stream:${id}:requests`)
    .send({
      type: "broadcast",
      event: "request_created",
      payload: {
        id: request.id,
        kind: request.kind,
        // The requester IS the authenticated caller — same fields the old
        // relation include selected, minus the extra SELECT.
        user: {
          id: me.id,
          username: me.username,
          displayName: me.displayName,
          avatarUrl: me.avatarUrl,
        },
      },
    })
    .catch(() => {});

  return NextResponse.json({ request });
}
