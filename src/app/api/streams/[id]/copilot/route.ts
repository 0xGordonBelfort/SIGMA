// PUT /api/streams/{id}/copilot
//
// Flip a stream's `coPilotEnabled` flag mid-stream. Host-only (the
// creator + on-stage hosts can change it; viewers can't). Drives
// the Max-bot lifecycle hooks AND broadcasts the new flag to every
// connected viewer over Supabase realtime so each client's UI
// updates immediately (Co-Pilot orb appears / disappears, Max
// cohost tile shows / hides).
//
// Behavior matrix:
//
//   current → desired     bot action              flag write
//   ---------------------------------------------------------------
//   OFF → OFF             no-op                    no-op
//   OFF → ON              if LIVE: spawn bot       update DB
//   ON  → OFF             if LIVE: stop bot        update DB
//   ON  → ON              no-op                    no-op
//
// The bot-side calls are fire-and-forget — the human side of the
// toggle should return 200 even if the bot service is unreachable,
// because the DB flag is the source of truth. The bot will get
// reconciled on its next boot (see reconcile flow in
// /api/internal/max-bot/live-streams).
//
// Realtime broadcast: posts on the `stream:{id}:copilot` channel
// with `{ coPilotEnabled }`. Every viewer's client subscribes on
// mount so the orb + tile flip in real time without a page reload.

import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { spawnMaxBot, stopMaxBot } from "@/lib/max/bot-lifecycle";

const PutSchema = z.object({
  coPilotEnabled: z.boolean(),
  // Optional context update piggybacks on the same toggle —
  // omitted to leave the existing context unchanged.
  // Capped at the same 1000 chars stream creation allows (api/streams
  // route) — this text is injected into EVERY Max prompt for the room, so an
  // unbounded value bills its full length on every reply.
  coPilotContext: z.string().max(1000).nullable().optional(),
});

export async function PUT(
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

  // Pull the stream + its host roster so we can run the multi-host
  // permission check (creator OR any on-stage host can flip Co-
  // Pilot mid-stream — matches the gate other host-only endpoints
  // in this directory use).
  const stream = await prisma.stream.findUnique({
    where: { id },
    include: { hosts: true },
  });
  if (!stream) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  const isCreator = stream.creatorId === user.id;
  // A host the creator force-muted (mutedAt set) has been sidelined — they
  // don't get to steer Max either.
  const isStageMember = stream.hosts.some(
    (h) => h.userId === user.id && h.leftAt === null && h.mutedAt === null
  );
  if (!isCreator && !isStageMember) {
    // Distinguish the muted co-host so the room can say why (they ARE on
    // stage; they were sidelined), rather than a generic refusal.
    const isMutedHost = stream.hosts.some(
      (h) => h.userId === user.id && h.leftAt === null && h.mutedAt !== null
    );
    return NextResponse.json(
      { error: isMutedHost ? "MUTED" : "FORBIDDEN" },
      { status: 403 }
    );
  }

  let patch: z.infer<typeof PutSchema>;
  try {
    patch = PutSchema.parse(await req.json());
  } catch (e: unknown) {
    const issues =
      e instanceof z.ZodError ? e.issues : null;
    return NextResponse.json(
      { error: "BAD_REQUEST", details: issues },
      { status: 400 }
    );
  }

  // The context is the creator's private brief to Max. Co-hosts may flip
  // the toggle mid-stream, but only the creator may rewrite the brief.
  if (patch.coPilotContext !== undefined && !isCreator) {
    return NextResponse.json(
      { error: "CREATOR_ONLY_CONTEXT" },
      { status: 403 }
    );
  }

  const wasEnabled = stream.coPilotEnabled;
  const willBeEnabled = patch.coPilotEnabled;

  // Write the new flag (always — context may have changed even if
  // the boolean didn't). Trim the context to null if it's empty so
  // the column stays clean.
  const updated = await prisma.stream.update({
    where: { id },
    data: {
      coPilotEnabled: willBeEnabled,
      ...(patch.coPilotContext !== undefined
        ? {
            coPilotContext:
              patch.coPilotContext?.trim() ? patch.coPilotContext.trim() : null,
          }
        : {}),
    },
  });

  // Bot lifecycle side-effect — only fire when the boolean actually
  // changed AND the stream is currently LIVE (no point spawning a
  // bot for a SCHEDULED or ENDED stream; the LIVE-transition hook
  // will spawn it when the time comes).
  if (updated.status === "LIVE" && wasEnabled !== willBeEnabled) {
    if (willBeEnabled) {
      spawnMaxBot({
        streamId: updated.id,
        roomName: updated.roomName,
      }).catch(() => {});
    } else {
      stopMaxBot(updated.id).catch(() => {});
    }
  }

  // Broadcast the new flag to every viewer so the Co-Pilot orb on
  // the video pane + Max cohost tile in the audience grid flip
  // immediately. Failure is silent — late joiners will get the
  // canonical value from the next stream GET / SSR.
  await supabaseAdmin
    .channel(`stream:${id}:copilot`)
    .send({
      type: "broadcast",
      event: "toggled",
      payload: { coPilotEnabled: willBeEnabled },
    })
    .catch(() => {});

  return NextResponse.json({
    coPilotEnabled: updated.coPilotEnabled,
    coPilotContext: updated.coPilotContext,
  });
}
