// POST /api/streams/{id}/max-stage-chat
//
// The "shared stage" Max chat endpoint. Used by both the
// MaxStageChatDrawer (multi-party drawer for host + cohosts +
// speakers) AND the video-side title-row mic button (one-tap voice
// → Max, no drawer needed). Both surfaces share this single
// endpoint so the realtime fan-out is consistent regardless of how
// the host addressed Max.
//
// Flow:
//   1. Gate caller to stage members (creator OR an on-stage host).
//      Listeners hit the existing private /api/max/chat route
//      instead — their chat with Max is 1:1.
//   2. Pull the caller's profile so we can broadcast the message
//      with sender identity (every other stage member's drawer
//      shows "Alice: …" instead of an anonymous bubble).
//   3. Broadcast the user message on `stream:{id}:max-stage` so
//      every stage member's drawer renders it immediately —
//      EXCEPT private-mode messages, which go on
//      `stream:{id}:max-stage:private` (see PRIVATE_CHANNEL for
//      why, and for what that does and does not protect).
//   4. Call Max with `sender` context so he addresses the speaker
//      by name in his reply.
//   5. Broadcast Max's reply on the same channel.
//
// Why server-broadcast (not client-broadcast + each client calls
// Max separately): only ONE client should fetch a reply per user
// message, otherwise N stage members each POST and the room sees N
// different Max responses. Centralizing on the server makes the
// per-message reply unambiguous.
//
// No DB persistence in v1 — stage chat is transient. Late joiners
// see only messages broadcast after they subscribed. If we want
// history later, drop a `MaxStageMessage` table in here.

import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import {
  askMax,
  AnthropicNotConfiguredError,
  type MaxSenderContext,
} from "@/lib/max/llm";
import { getActiveLore } from "@/lib/max/lore";
import { routeReply } from "@/lib/max/router";

const PostSchema = z.object({
  body: z.string().min(1).max(2000),
  /** True when the user dictated via Web Speech API (vs typed). The
   *  broadcast payload includes this so the receiving drawer can
   *  badge dictated messages with a small mic glyph. */
  viaSTT: z.boolean().optional(),
  /** True when the sender is in private mode — server broadcasts
   *  the message on PRIVATE_CHANNEL (stage surface only, NOT the
   *  shared topic the audience-facing drawer subscribes to) so
   *  stage members see the back-channel chatter (rendered blue),
   *  and SKIPS the Max LLM call so Max doesn't respond. Lets
   *  hosts + cohosts communicate privately inside the shared stage
   *  chat without summoning Max. */
  private: z.boolean().optional(),
});

const CHANNEL = (streamId: string) => `stream:${streamId}:max-stage`;

// Private back-channel topic, deliberately NOT `CHANNEL`.
//
// The audience subscribes to CHANNEL. LaunchDetailModal.tsx:1657-1675 mounts
// the same MaxStageChatDrawer for EVERY signed-in viewer ("Everyone gets this
// regardless of role for this phase") with streamId = launch.activeStreamId,
// and streamToLaunch.ts:57 sets that to the REAL Stream.id for any card
// clicked on /streams. The drawer has no recipient-side filter — it renders
// `private` messages in blue with a "Private" badge (MaxStageChatDrawer.tsx
// :2048-2072) — so a host/cohost back-channel message put on CHANNEL showed
// up, labelled Private, in an ordinary viewer's live-room modal. Only the
// stage surface (StreamRoom, which mounts the drawer behind the server-derived
// on-stage flag and passes `stageMember`) subscribes here.
//
// THIS IS NOT CONFIDENTIALITY, and nothing downstream should be written as if
// it were. Both topics are default-PUBLIC Supabase Realtime channels — no
// .channel() call in this app passes `{ config: { private: true } }`, which
// would need RLS policies on realtime.messages that do not exist
// (docs/realtime-channel-privacy.md, blocked on a dashboard step). The anon
// key ships in every client bundle and GET /api/streams/live serves stream ids
// with no session, so this topic name is derivable and an eavesdropper who
// wants the back-channel can still have it. What this split buys is that the
// product no longer prints private host chatter into the audience's own UI.
const PRIVATE_CHANNEL = (streamId: string) =>
  `stream:${streamId}:max-stage:private`;

/* ── Rate limiting + dedupe ──────────────────────────────────────
 * In-memory guard against spam / duplicate rapid-fire messages
 * from stage members. Keyed by `${streamId}:${userId}` so each
 * speaker is limited per room (a host moderating multiple rooms
 * in parallel doesn't trip the same bucket). Resets on cold start.
 *
 * ⚠️ NOT A SPEND CEILING. This route bills Anthropic per call and
 * the bucket below is per-PROCESS. Sigma ships to Vercel, whose
 * Node functions scale out to many concurrent instances, each
 * holding its own copy — so the effective cap is MAX_PER_WINDOW x
 * instance_count and it loosens under exactly the concurrent load
 * it is meant to stop. A Redis-backed limiter is not "the next
 * iteration if abuse becomes a problem"; it is the thing standing
 * between this route and unmetered third-party spend, blocked on
 * infrastructure. Tracked as an open risk: findings.ts F214.
 *
 * Two distinct constraints:
 *   • RATE   — at most MAX_PER_WINDOW messages per WINDOW_MS.
 *              Returns 429 with `retryAfterMs` when exceeded.
 *   • DEDUPE — identical (case-insensitive, trimmed) body within
 *              DEDUPE_WINDOW_MS is silently rejected with 200 +
 *              `dedupeSkipped: true` so the client doesn't show
 *              an error — the message just doesn't fire. Common
 *              when SpeechRecognition emits the same final result
 *              twice on a flaky network. */
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 8;
const DEDUPE_WINDOW_MS = 4_000;
interface RateBucket {
  timestamps: number[];
  lastBody: string | null;
  lastBodyAt: number;
}
const rateBuckets = new Map<string, RateBucket>();

function checkRateAndDedupe(
  streamId: string,
  userId: string,
  body: string
): { ok: true } | { ok: false; reason: "RATE_LIMITED"; retryAfterMs: number } | { ok: false; reason: "DUPLICATE" } {
  const key = `${streamId}:${userId}`;
  const now = Date.now();
  const bucket = rateBuckets.get(key) ?? {
    timestamps: [],
    lastBody: null,
    lastBodyAt: 0,
  };

  // Dedupe — identical body within DEDUPE_WINDOW_MS is rejected.
  const norm = body.trim().toLowerCase();
  if (
    bucket.lastBody === norm &&
    now - bucket.lastBodyAt < DEDUPE_WINDOW_MS
  ) {
    return { ok: false, reason: "DUPLICATE" };
  }

  // Sliding window — drop timestamps older than WINDOW_MS, then
  // check the count.
  const fresh = bucket.timestamps.filter((t) => now - t < WINDOW_MS);
  if (fresh.length >= MAX_PER_WINDOW) {
    const oldest = fresh[0];
    return {
      ok: false,
      reason: "RATE_LIMITED",
      retryAfterMs: WINDOW_MS - (now - oldest),
    };
  }

  // Commit — record the new timestamp + body.
  fresh.push(now);
  rateBuckets.set(key, {
    timestamps: fresh,
    lastBody: norm,
    lastBodyAt: now,
  });
  return { ok: true };
}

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
  const { id: streamId } = await params;

  // Stream + host roster + caller profile in a single query.
  const [stream, profile] = await Promise.all([
    prisma.stream.findUnique({
      where: { id: streamId },
      include: { hosts: true },
    }),
    prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, username: true, displayName: true },
    }),
  ]);
  if (!stream) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  if (!profile) {
    return NextResponse.json({ error: "NO_PROFILE" }, { status: 401 });
  }

  // Stage gate — creator OR current on-stage host.
  const isCreator = stream.creatorId === user.id;
  const stageMember = stream.hosts.find(
    (h) => h.userId === user.id && h.leftAt === null
  );
  if (!isCreator && !stageMember) {
    return NextResponse.json({ error: "NOT_ON_STAGE" }, { status: 403 });
  }

  // Map host role → MaxSenderContext role. The `host` flag is
  // creator-only (one host per room). StreamHost has no role column, so
  // "cohost" is derived from real data: the stage member came up through
  // an ACCEPTED co-host invite. Everyone else on stage (promoted from the
  // raise-hand queue) is a speaker. Listeners can't reach this endpoint
  // (gated above).
  const acceptedCoHost =
    !isCreator && stageMember
      ? await prisma.coHostInvite.findFirst({
          where: {
            streamId: stream.id,
            invitedUserId: user.id,
            status: "ACCEPTED",
          },
          select: { id: true },
        })
      : null;
  const role: MaxSenderContext["role"] = isCreator
    ? "host"
    : acceptedCoHost
      ? "cohost"
      : "speaker";

  // (Co-Pilot enabled gate — keep stage chat working even when
  // coPilot is off, since the host might toggle it on mid-stream
  // and we don't want stage members to see a "feature disabled"
  // error in the drawer they just opened. Max replies in either
  // case; only the in-room bot presence is gated by coPilotEnabled.)

  let patch: z.infer<typeof PostSchema>;
  try {
    patch = PostSchema.parse(await req.json());
  } catch (e: unknown) {
    const issues = e instanceof z.ZodError ? e.issues : null;
    return NextResponse.json(
      { error: "BAD_REQUEST", details: issues },
      { status: 400 }
    );
  }
  const body = patch.body.trim();
  if (!body) {
    return NextResponse.json({ error: "EMPTY_BODY" }, { status: 400 });
  }

  // Rate limit + dedupe gate — see comment block above for the
  // policy. Duplicates return a 200 with `dedupeSkipped: true`
  // so the client treats them as benign (no error toast).
  const gate = checkRateAndDedupe(streamId, profile.id, body);
  if (!gate.ok) {
    if (gate.reason === "DUPLICATE") {
      return NextResponse.json(
        { ok: true, dedupeSkipped: true },
        { status: 200 }
      );
    }
    return NextResponse.json(
      {
        error: "RATE_LIMITED",
        retryAfterMs: gate.retryAfterMs,
        message: `Slow down — Maxx can't keep up. Try again in ${Math.ceil(gate.retryAfterMs / 1000)}s.`,
      },
      { status: 429 }
    );
  }

  // Broadcast the USER message first so the room sees the speaker's
  // bubble appear immediately. Max's reply lands a moment later
  // when the LLM round-trip completes.
  const userMsgId = `u-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const isPrivate = !!patch.private;
  const userMsg = {
    id: userMsgId,
    kind: "user" as const,
    body,
    viaSTT: !!patch.viaSTT,
    senderId: profile.id,
    senderUsername: profile.username,
    senderDisplayName: profile.displayName ?? null,
    role,
    timestamp: Date.now(),
    // Echo so receivers render the body in blue + skip
    // attaching a composing indicator.
    private: isPrivate,
  };
  await supabaseAdmin
    .channel(isPrivate ? PRIVATE_CHANNEL(streamId) : CHANNEL(streamId))
    .send({ type: "broadcast", event: "message", payload: userMsg })
    .catch((err) => {
      console.warn(
        `[max-stage-chat] user broadcast failed stream=${streamId}:`,
        err
      );
    });

  // Private-mode short-circuit. The user message has already been
  // broadcast above on PRIVATE_CHANNEL — which only the stage surface
  // subscribes to — so stage members still see the back-channel
  // chatter (rendered in blue by the drawer) and the audience-facing
  // LaunchDetailModal mount of that same drawer no longer does. We
  // deliberately skip the composing indicator + LLM call + reply
  // broadcast — private mode's whole purpose is to NOT summon Max.
  // Keep this return ABOVE both remaining sends: they use CHANNEL, and
  // that is the only reason no private content reaches the shared topic.
  if (isPrivate) {
    return NextResponse.json({
      ok: true,
      userMessage: userMsg,
      reply: null,
      private: true,
    });
  }

  // Broadcast "Max is composing" so every subscriber's drawer can
  // render the animated-dots indicator INLINE in the chat flow,
  // attached to this user message. Echoes back the user's message
  // id so receivers can position the indicator immediately after
  // their bubble and (crucially) clear it when the reply lands.
  await supabaseAdmin
    .channel(CHANNEL(streamId))
    .send({
      type: "broadcast",
      event: "composing",
      payload: {
        replyToMessageId: userMsgId,
        replyToSenderId: profile.id,
        replyToSenderUsername: profile.username,
        replyToSenderDisplayName: profile.displayName ?? null,
        timestamp: Date.now(),
      },
    })
    .catch((err) => {
      console.warn(
        `[max-stage-chat] composing broadcast failed stream=${streamId}:`,
        err
      );
    });

  // Call Max. Sender context lets him address the speaker by name.
  //
  // Resolution strategy is a two-tier fallback identical to the
  // listener path at /api/max/chat:
  //   1. PRIMARY  — askMax (Anthropic Messages API). Real LLM
  //      reply, sender-aware system prompt.
  //   2. FALLBACK — routeReply (keyword router). Runs whenever
  //      askMax throws for ANY reason: missing API key, network
  //      failure, rate limit, malformed response, 4xx from a
  //      deprecated model name, anything. The router consumes the
  //      SAME loaded lore so admin-curated knowledge still
  //      influences shell-mode replies — Max sounds like Max even
  //      when the LLM is down.
  //
  // Without this fallback the room saw a placeholder error string
  // every time the LLM call failed (which was apparently every
  // time, in the user's environment). With it, askMax failures are
  // invisible to the speaker — Max replies in his own voice using
  // the keyword router.
  let reply: string | null = null;
  let source: "llm" | "router-shell" = "router-shell";
  const lore = await getActiveLore().catch((loreErr) => {
    console.warn(
      `[max-stage-chat] lore load failed stream=${streamId}:`,
      loreErr
    );
    return [];
  });
  try {
    const result = await askMax({
      message: body,
      history: [], // v1: no history. Each turn is independent.
      lore,
      spaceContext: stream.coPilotContext ?? undefined,
      sender: {
        userId: profile.id,
        username: profile.username,
        displayName: profile.displayName,
        role,
      },
    });
    reply = result.reply.trim() || null;
    if (reply) source = "llm";
  } catch (err) {
    // AnthropicNotConfiguredError is the expected-config case
    // (no API key on this deployment). Don't spam the logs with a
    // stack for that — just info-level note. Anything else is a
    // real failure: log loud with name + message + stack so ops
    // can see what's actually going wrong upstream.
    if (err instanceof AnthropicNotConfiguredError) {
      console.info(
        `[max-stage-chat] Anthropic not configured stream=${streamId} — using router fallback.`
      );
    } else {
      const name = err instanceof Error ? err.name : "UnknownError";
      const message = err instanceof Error ? err.message : String(err);
      console.error(
        `[max-stage-chat] askMax FAILED stream=${streamId} sender=${profile.username} (${role}) name=${name} message=${message}`
      );
      if (err instanceof Error && err.stack) {
        console.error(`[max-stage-chat] askMax stack:\n${err.stack}`);
      }
    }
  }

  // Router fallback — runs whenever askMax didn't produce a reply
  // (threw, returned empty, etc.). Uses the same loaded lore so
  // admin facts surface even in shell mode. Wrapped in its own
  // try/catch so a router bug can't kill the whole response.
  if (!reply) {
    try {
      reply =
        (
          await routeReply(body, {
            spaceContext: stream.coPilotContext ?? undefined,
            lore,
            // Broadcast to every stage member — never one viewer's demo
            // fixtures.
            demo: false,
          })
        )?.trim() || null;
    } catch (routerErr) {
      console.error(
        `[max-stage-chat] router fallback FAILED stream=${streamId}:`,
        routerErr
      );
    }
  }

  // Absolute last-resort — neither the LLM nor the router
  // produced anything. Stay in Max's voice; the client renders
  // this as a normal reply bubble (no error UI).
  if (!reply) {
    reply =
      "Bear with me — something tripped on my end. Try that again in a sec, or rephrase it.";
  }

  // Broadcast the reply. `reply` is guaranteed non-null at this
  // point because the last-resort branch above always assigns a
  // string. The receiving drawer clears the composing indicator
  // when the matching `replyToMessageId` lands AND fires TTS
  // playback if the user has voice toggled on, so a working
  // broadcast here is what closes the visual loop on every send.
  const maxMsg = {
    id: `m-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    kind: "max" as const,
    body: reply,
    timestamp: Date.now(),
    // Echo who Max was replying to so the receiving drawer can
    // group reply ↔ speaker visually if it wants to.
    replyToSenderId: profile.id,
    replyToSenderUsername: profile.username,
    // Echo the user message id so subscribers can clear the
    // matching composing indicator when this reply lands.
    replyToMessageId: userMsgId,
  };
  await supabaseAdmin
    .channel(CHANNEL(streamId))
    .send({ type: "broadcast", event: "message", payload: maxMsg })
    .catch((err) => {
      console.warn(
        `[max-stage-chat] max broadcast failed stream=${streamId}:`,
        err
      );
    });

  return NextResponse.json({
    ok: true,
    userMessage: userMsg,
    reply,
    // Surface which path produced the reply so callers + devtools
    // can sanity-check the LLM health without parsing server logs.
    // "llm" = real Anthropic reply; "router-shell" = keyword
    // fallback (LLM was unreachable, missing key, or threw).
    source,
  });
}
