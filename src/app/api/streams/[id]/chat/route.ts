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
import { getCurrentUser, requireUser } from "@/lib/auth";
import { checkStreamAccess } from "@/lib/streams/access";
import { supabaseAdmin } from "@/lib/supabase/server";
import { detectMaxMention } from "@/lib/max/mention";
import { respondToMaxMention } from "@/lib/max/respond";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";

export async function GET(
  _: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  const viewer = await getCurrentUser().catch(() => null);

  // ── THE GATE ITSELF IS THE EXPENSIVE PART, AND THIS IS A POLLING ROUTE ──
  // For a token-gated room checkStreamAccess loops the viewer's wallets calling
  // walletHoldsSplMint, which has no cache of any kind — straight to
  // getParsedTokenAccountsByOwner every call. Both chat clients were switched
  // to signal-only broadcasts that re-read this route, so ONE message in a
  // gated room makes every viewer issue an uncached Solana RPC round-trip. POST
  // was limited; GET, the one that fans out, was not. The community gate solved
  // the identical problem with a TTL cache and wrote down why; until the stream
  // gate gets one, this bounds the fan-out per viewer.
  const bucket = viewer?.id ?? "anon";
  const gate = await rateLimit(`stream:chat:read:${bucket}`, {
    max: 240,
    windowMs: 60_000,
  });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // The transcript is room-private content: a private / token-gated /
  // subscriber-only space must not leak it to a caller who would be 403'd
  // out of the join itself. checkStreamAccess is a no-op for ungated
  // rooms, so public spaces stay readable without a session.
  const access = await checkStreamAccess(id, viewer);
  if (!access.ok) {
    return NextResponse.json(access.body, { status: access.status });
  }

  // ── NEWEST 100, THEN REVERSED — NOT THE OLDEST 100 ──
  // `asc` + take returns the FIRST hundred messages the room ever had. That
  // was a latent hydration quirk while the realtime payload still carried the
  // message itself; the moment receivers were switched to re-read this route
  // (signal-only, so the broadcast no longer carries anything), it became
  // fatal: past a hundred messages the refetch window can NEVER contain the id
  // the signal names, so inbound chat simply stops — ChatPanel repaints the
  // stale window, MobileLiveLayout's find() misses, useRoomChat upserts the
  // same hundred ids forever, and Max's replies vanish with them.
  //
  // Same shape max/respond.ts:250 already uses for its history window.
  const rows = await prisma.chatMessage.findMany({
    where: { streamId: id },
    orderBy: { createdAt: "desc" },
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
  // Callers render oldest-first; the query is newest-first so the WINDOW is
  // the recent end of the transcript.
  const messages = rows.reverse();
  return NextResponse.json({ messages });
}

const PostSchema = z.object({ body: z.string().min(1).max(500) });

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

  const { id } = await params;
  let body: string;
  try {
    const parsed = PostSchema.parse(await req.json());
    body = parsed.body;
  } catch {
    return NextResponse.json({ error: "BAD_REQUEST" }, { status: 400 });
  }

  // Same gate as the join: being signed in is not membership. Without this
  // a user who was 403'd out of a private / token-gated / subscriber-only
  // room could still write into it — and, via the @mention pipeline below,
  // spend LLM budget from outside the room.
  const access = await checkStreamAccess(id, user);
  if (!access.ok) {
    return NextResponse.json(access.body, { status: access.status });
  }

  // ── PER-USER LIMIT, BECAUSE THIS ROUTE CAN SPEND MONEY ──
  // Every message runs detectMaxMention below, and a match fires askMax() with
  // the persona, the lore and 30 turns of history — billed to us. This was the
  // only Max entry point with no per-user bucket: the orchestrator's guard is a
  // per-STREAM cooldown, so one account could create N streams and multiply its
  // own spend by N with no 429 ever returned. A durable write per call besides.
  const gate = await rateLimit(`stream:chat:${user.id}`, SOCIAL_LIMITS.dm);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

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

  // Broadcast over Supabase Realtime channel — same wire format
  // for human + Max messages so connected clients have one
  // listener path. Best-effort: failure here doesn't fail the
  // POST (the DB row exists and a subsequent GET /chat will
  // surface it on next reload).
  // ── SIGNAL ONLY — NEVER THE MESSAGE ITSELF ──
  // This channel is default-public and the app itself broadcasts to it from
  // the browser, so anyone holding the bundled anon key could send a crafted
  // `message` payload on chat:<streamId> — including for a subscriber-only
  // room they were 403'd out of. Receivers cast it straight into state, so it
  // rendered under ANY handle the attacker chose: the creator's, or with
  // isSystemAI:true, as Max AI with the orb and the green verified name. It
  // persisted nowhere, so it never appeared in the moderator transcript and
  // vanished on refresh — a phishing line under the host's identity with no
  // audit trail.
  //
  // Sending only an id makes the payload worthless to forge: a receiver acts
  // by re-reading GET /api/streams/[id]/chat, which runs checkStreamAccess.
  // A spoofed signal costs the attacker one redundant fetch of gated,
  // server-authored state — the same shape as the DM route's fix
  // (conversations/[id]/messages: "SIGNAL ONLY — never the message itself").
  await supabaseAdmin
    .channel(`chat:${id}`)
    .send({
      type: "broadcast",
      event: "message",
      payload: { messageId: message.id, createdAt: message.createdAt },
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
      askerUserId: user.id,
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
