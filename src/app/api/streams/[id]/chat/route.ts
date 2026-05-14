// Chat: list recent + post new, broadcasting via Supabase Realtime.
//
// POST also runs the Max AI mention pipeline as a side effect:
// after the human's message is inserted + broadcast, we check the
// body for an @maxai / vocative "hey max" reference and — if the
// room has Max's Co-Pilot enabled — fire `respondToMaxMention()`
// without awaiting it. The user's POST returns at normal latency
// with their own message; Max's reply (when generated) arrives
// through the same Supabase Realtime channel a moment later.
//
// Fire-and-forget vs await: we deliberately don't block the
// human's POST response on the LLM round trip. Two reasons —
//   (1) latency: askMax() is 1-3s end-to-end and we want the user
//       to see their own message paint instantly,
//   (2) failure isolation: a flaky LLM call must NEVER take the
//       human chat write down with it.
// The orchestrator itself catches every exception internally, so
// the `.catch()` below is a belt-and-braces guard against an
// unhandled rejection sneaking through.

import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { detectMaxMention } from "@/lib/max/mention";
import { respondToMaxMention } from "@/lib/max/respond";

export async function GET(
  _: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const messages = await prisma.chatMessage.findMany({
    where: { streamId: id },
    orderBy: { createdAt: "asc" },
    take: 100,
    include: {
      user: {
        // `isSystemAI` + `displayName` are surfaced to clients so
        // the chat-row author renderer (`<AuthorAvatar />` +
        // `<MaxIdentityName />`) can distinguish Max AI from human
        // authors without an extra DB lookup. Same select for GET,
        // POST, and the realtime broadcast payload so every code
        // path sees the same shape.
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
          isSystemAI: true,
        },
      },
    },
  });
  return NextResponse.json({ messages });
}

const PostSchema = z.object({ body: z.string().min(1).max(500) });

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  // ── DEBUG LOGGING (TEMPORARY) ───────────────────────────────
  // These five log lines exist so we can pinpoint exactly which
  // stage of the POST handler the request reaches. The expected
  // log sequence on a successful @maxai mention is:
  //   [chat POST] route hit url=...
  //   [chat POST] auth ok user=...
  //   [chat POST] body parsed: {...}
  //   [chat POST] message inserted id=...
  //   [chat POST] max-mention form=handle stream=... msg=...
  // The FIRST line that DOESN'T appear in the terminal identifies
  // the stage that's failing. Remove this whole block once the
  // mention pipeline is confirmed working end-to-end.
  console.log("[chat POST] route hit url=", req.url);

  let user;
  try {
    user = await requireUser();
  } catch (authErr) {
    console.log("[chat POST] AUTH FAILED:", authErr);
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  console.log(
    `[chat POST] auth ok user=${user.id} username=${user.username}`
  );

  const { id } = await params;
  let body: string;
  try {
    const parsed = PostSchema.parse(await req.json());
    body = parsed.body;
  } catch (parseErr) {
    console.log("[chat POST] BODY PARSE FAILED:", parseErr);
    return NextResponse.json({ error: "BAD_REQUEST" }, { status: 400 });
  }
  console.log(`[chat POST] body parsed stream=${id} body=${JSON.stringify(body)}`);

  const message = await prisma.chatMessage.create({
    data: { streamId: id, userId: user.id, body },
    include: {
      user: {
        // `isSystemAI` + `displayName` are surfaced to clients so
        // the chat-row author renderer (`<AuthorAvatar />` +
        // `<MaxIdentityName />`) can distinguish Max AI from human
        // authors without an extra DB lookup. Same select for GET,
        // POST, and the realtime broadcast payload so every code
        // path sees the same shape.
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
          isSystemAI: true,
        },
      },
    },
  });

  console.log(
    `[chat POST] message inserted id=${message.id} userId=${message.userId} body=${JSON.stringify(message.body)}`
  );

  // Broadcast over Supabase Realtime channel — same wire format
  // for human + Max messages so connected clients have one
  // listener path. Best-effort: failure here doesn't fail the
  // POST (the DB row exists and a subsequent GET /chat will
  // surface it on next reload).
  await supabaseAdmin
    .channel(`chat:${id}`)
    .send({
      type: "broadcast",
      event: "message",
      payload: message,
    })
    .catch(() => {});

  // ── Max AI mention pipeline ─────────────────────────────────────
  // Pure regex match against the message body. Cheap — runs on every
  // message regardless of room state, with the actual gates (coPilot
  // on/off, cooldown, etc.) handled inside the orchestrator. The
  // detector returns `matched: false` for the overwhelming majority
  // of messages, so the conditional below short-circuits before we
  // pay the cost of a DB roundtrip.
  const mention = detectMaxMention(body);
  if (mention.matched) {
    // Fire-and-forget. The orchestrator owns its own error
    // handling, cooldown ledger, and timeout — see
    // src/lib/max/respond.ts. We log just the form here so
    // we can verify the wiring fired without leaking the
    // message body itself into logs.
    void respondToMaxMention({
      prisma,
      streamId: id,
      userMessageBody: body,
      userMessageId: message.id,
    }).catch((err) => {
      // Defensive — respondToMaxMention should never throw
      // (every internal step is wrapped), but if it does we
      // log without rethrowing so the human's POST response
      // is unaffected.
      console.error("[chat POST] respondToMaxMention threw:", err);
    });
    console.info(
      `[chat POST] max-mention form=${mention.form} stream=${id} msg=${message.id}`
    );
  }

  return NextResponse.json({ message });
}
