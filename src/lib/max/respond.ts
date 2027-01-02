// Max AI — chat-mention response orchestrator.
//
// Called from the live-chat POST route after a user's message has
// been inserted. Owns the end-to-end "user said something that
// addressed Max → Max replies in chat" flow:
//
//   1. Gate on stream.coPilotEnabled — Max is silent in rooms that
//      didn't opt into him. (Mention detection itself is cheap and
//      doesn't care, but the orchestrator does.)
//   2. Per-stream cooldown — Max won't reply in the same room more
//      than once every MAX_REPLY_COOLDOWN_MS. Prevents @-spam from
//      one user (or a chat raid) from running up the LLM bill.
//   3. Load the rolling context window — last N chat messages in
//      this room, oldest first, formatted as ChatHistoryEntry[] for
//      askMax(). Max's own past messages get role="max", everyone
//      else gets role="user".
//   4. Resolve spaceContext from stream.coPilotContext (the
//      free-form blurb the host seeded at create time).
//   5. Call askMax() directly — NOT the /api/max/chat HTTP route —
//      because the route requires a signed-in viewer (getCurrentUser)
//      and we're already running server-side with no viewer context.
//      askMax handles all the LLM + lore complexity; we just consume
//      the resulting reply string.
//   6. ensureMaxAIUser to guarantee the FK is valid (idempotent +
//      fast on the warm path).
//   7. Insert a ChatMessage row with senderId = MAX_AI_USER_ID.
//   8. Broadcast over the same `chat:{streamId}` Supabase Realtime
//      channel the human messages use, so every connected client
//      receives Max's reply identically.
//
// Errors at every step are caught and logged — never propagated.
// The caller (chat POST) has already returned the user's own
// message to them; Max not replying is a degraded-but-OK state,
// crashing the request because Max's LLM blew up is not.

import type { PrismaClient, ChatMessage } from "@prisma/client";
import { askMax, isAnthropicConfigured } from "@/lib/max/llm";
import {
  buildLoreSystemBlock,
  getActiveLore,
  type MaxLoreEntry,
} from "@/lib/max/lore";
import { routeReply } from "@/lib/max/router";
import { ensureMaxAIUser } from "@/lib/max/bootstrap";
import { MAX_AI_USER_ID, sayable } from "@/lib/max/identity";
import { supabaseAdmin } from "@/lib/supabase/server";
import { internalKey, internalUrl } from "@/lib/internalKey";
import { spawnMaxBot } from "@/lib/max/bot-lifecycle";

/* ── Tunables ───────────────────────────────────────────────────── */

/** Minimum milliseconds between two consecutive Max replies in the
 *  same room. Protects against @-spam runs. 5 seconds keeps Max
 *  responsive while making "@maxai @maxai @maxai" not result in 3
 *  parallel LLM calls. */
const MAX_REPLY_COOLDOWN_MS = 5_000;

/** Number of prior chat messages to feed into the LLM as history.
 *  Bounded so the prompt stays tractable; askMax also enforces its
 *  own MAX_HISTORY_ENTRIES on top of this. */
const HISTORY_WINDOW = 30;

/** Per-message body size cap for context. askMax already truncates
 *  internally, but capping here makes the prompt size predictable
 *  before we hand it off. */
const HISTORY_BODY_CAP = 2000;

/** Hard timeout on the entire orchestrator. If we haven't posted a
 *  reply within this window we abandon the attempt so a slow LLM
 *  call doesn't keep a serverless function alive forever. */
const ORCHESTRATOR_TIMEOUT_MS = 25_000;

/* ── In-process cooldown ledger ─────────────────────────────────── */

// Map<streamId, lastMaxReplyTimestamp>. In-process; survives across
// requests in the same Node instance but resets on cold-start. Good
// enough for v1 — when we scale to multiple workers we'll move this
// to Redis or a DB row on Stream.
const lastReplyByStream = new Map<string, number>();

function isInCooldown(streamId: string): boolean {
  const last = lastReplyByStream.get(streamId);
  if (!last) return false;
  return Date.now() - last < MAX_REPLY_COOLDOWN_MS;
}

/**
 * Per-USER budget, separate from the per-stream cooldown.
 *
 * The cooldown is keyed on streamId — correct for its own purpose (Max must
 * not spam one room) and useless as a spend control, because streams are free
 * to create. One account could open 60 rooms and hold 60 independent cooldowns,
 * multiplying its billable completions by 60 while every individual room looked
 * perfectly well-behaved.
 */
const MAX_USER_WINDOW_MS = 5 * 60_000;
const MAX_USER_MAX_REPLIES = 20;
const userReplyTimes = new Map<string, number[]>();

function userOverBudget(userId: string): boolean {
  const now = Date.now();
  const recent = (userReplyTimes.get(userId) ?? []).filter(
    (t) => now - t < MAX_USER_WINDOW_MS
  );
  userReplyTimes.set(userId, recent);
  return recent.length >= MAX_USER_MAX_REPLIES;
}

function noteUserReply(userId: string): void {
  const now = Date.now();
  const recent = (userReplyTimes.get(userId) ?? []).filter(
    (t) => now - t < MAX_USER_WINDOW_MS
  );
  recent.push(now);
  userReplyTimes.set(userId, recent);
}

/** Release a reserved slot when the attempt failed — see the reserve call. */
function releaseSlot(streamId: string): void {
  lastReplyByStream.delete(streamId);
}

function markReplied(streamId: string): void {
  lastReplyByStream.set(streamId, Date.now());
}

/* ── Public API ─────────────────────────────────────────────────── */

export interface RespondToMaxMentionArgs {
  /** Prisma client to use. Passed in so callers can share a
   *  connection / honor request-scoped transactions if they want. */
  prisma: PrismaClient;
  /** The stream the mention happened in. */
  streamId: string;
  /** The user's message that triggered the mention. */
  userMessageBody: string;
  /** The user's chat-message id (already inserted by the caller).
   *  Currently used only for log tagging; future iterations might
   *  thread this into a `repliesTo` column on ChatMessage. */
  userMessageId: string;
  /** WHO asked. Required for the per-user spend budget — the per-stream
   *  cooldown cannot see that one account is driving N rooms. */
  askerUserId: string;
}

export type RespondResult =
  | { posted: true; message: ChatMessage }
  | {
      posted: false;
      reason:
        | "STREAM_NOT_FOUND"
        | "COPILOT_DISABLED"
        | "COOLDOWN"
        | "EMPTY_REPLY"
        | "LLM_ERROR"
        | "INSERT_FAILED"
        | "TIMEOUT";
    };

/** Orchestrator. Idempotency / dedupe is the caller's responsibility
 *  (in practice: only invoked when `detectMaxMention(body).matched`
 *  is true for a brand-new chat message). */
export async function respondToMaxMention(
  args: RespondToMaxMentionArgs
): Promise<RespondResult> {
  const { prisma, streamId, userMessageBody, userMessageId, askerUserId } = args;

  // Wrap the whole flow in a timeout so a stuck LLM call can't pin
  // a serverless function open indefinitely.
  return Promise.race([
    runOrchestrator(prisma, streamId, userMessageBody, userMessageId, askerUserId),
    new Promise<RespondResult>((resolve) =>
      setTimeout(
        () => resolve({ posted: false, reason: "TIMEOUT" }),
        ORCHESTRATOR_TIMEOUT_MS
      )
    ),
  ]);
}

async function runOrchestrator(
  prisma: PrismaClient,
  streamId: string,
  userMessageBody: string,
  userMessageId: string,
  askerUserId: string
): Promise<RespondResult> {
  // ── 1. Stream gate ──────────────────────────────────────────────
  const stream = await prisma.stream.findUnique({
    where: { id: streamId },
    select: {
      id: true,
      // Cast — `coPilotEnabled` / `coPilotContext` were already
      // declared in the Stream model (see schema.prisma). Using
      // `as any` here would mask drift if those columns ever move,
      // so we select them explicitly and let the Prisma client
      // surface a typecheck error if the column name changes.
      coPilotEnabled: true,
      coPilotContext: true,
      // For the speak path's re-spawn (see maybeSpeakViaMaxBot).
      status: true,
      roomName: true,
    },
  });
  if (!stream) {
    console.warn(
      `[max/respond] stream not found id=${streamId} msg=${userMessageId} — abandoning`
    );
    return { posted: false, reason: "STREAM_NOT_FOUND" };
  }
  if (!stream.coPilotEnabled) {
    // Quiet path — coPilot wasn't turned on for this room. We don't
    // even log this because mention detection runs on every message
    // and most rooms won't have Max enabled; this would dominate
    // the logs.
    return { posted: false, reason: "COPILOT_DISABLED" };
  }

  // ── 2. Cooldown ─────────────────────────────────────────────────
  if (isInCooldown(streamId)) {
    console.info(
      `[max/respond] in cooldown stream=${streamId} — skipping reply`
    );
    return { posted: false, reason: "COOLDOWN" };
  }

  // ── PER-USER BUDGET ──
  // The cooldown above is per STREAM, and streams are free to create — so one
  // account holding 60 rooms held 60 independent cooldowns and multiplied its
  // billable completions by 60 while every room looked well-behaved.
  if (userOverBudget(askerUserId)) {
    console.warn(
      `[max/respond] user ${askerUserId} over the Max budget ` +
        `(${MAX_USER_MAX_REPLIES}/${MAX_USER_WINDOW_MS / 60_000}min) — skipping`
    );
    return { posted: false, reason: "COOLDOWN" };
  }

  // ── RESERVE THE SLOT BEFORE THE MODEL CALL, NOT AFTER THE INSERT ──
  // markReplied() used to run only after the reply was written, so every
  // request that arrived DURING an in-flight completion passed the cooldown
  // check and started its own. The guard coalesced nothing; it only spaced out
  // replies that were already serialised.
  //
  // Reserving here keeps the original intent — a transient failure must not tie
  // up the slot — by RELEASING it on every failure path below, rather than by
  // leaving the window open.
  markReplied(streamId);
  noteUserReply(askerUserId);

  // ── 3. Load context window ──────────────────────────────────────
  // Pull the last HISTORY_WINDOW messages, oldest first. Includes
  // both human messages and Max's past replies (so the LLM has the
  // full conversational thread, including its own prior turns).
  const recent = await prisma.chatMessage.findMany({
    where: { streamId },
    orderBy: { createdAt: "desc" },
    take: HISTORY_WINDOW,
    select: {
      id: true,
      body: true,
      userId: true,
    },
  });
  // Reverse to oldest-first and drop the triggering message itself
  // (the most recent entry in the DB, since we were called after
  // it was inserted). askMax expects `message` separately from
  // `history`.
  const history = recent
    .reverse()
    .filter((m) => m.id !== userMessageId)
    .map((m) => ({
      role: m.userId === MAX_AI_USER_ID ? ("max" as const) : ("user" as const),
      body: m.body.slice(0, HISTORY_BODY_CAP),
    }));

  // ── 4. Space context ────────────────────────────────────────────
  const spaceContext = stream.coPilotContext?.trim() || undefined;

  // ── 5. LLM call ─────────────────────────────────────────────────
  // Lore load is best-effort — if it fails, we proceed with an
  // empty set rather than blocking Max's reply.
  let lore: MaxLoreEntry[] = [];
  try {
    lore = await getActiveLore();
  } catch (loreErr) {
    console.warn(
      `[max/respond] lore load failed stream=${streamId}:`,
      loreErr
    );
  }

  let reply = "";
  try {
    if (isAnthropicConfigured()) {
      const result = await askMax({
        message: userMessageBody,
        history,
        lore,
        spaceContext,
      });
      reply = result.reply;
    } else {
      // No API key — fall back to the keyword router so Max still
      // says SOMETHING (in his voice) instead of going dark. Same
      // degradation path /api/max/chat uses. demo: false — this reply
      // is persisted and broadcast to the whole room, so it never
      // carries one viewer's demo fixtures.
      reply = await routeReply(userMessageBody, { spaceContext, lore, demo: false });
    }
  } catch (llmErr) {
    console.error(
      `[max/respond] LLM call failed stream=${streamId} msg=${userMessageId}:`,
      llmErr
    );
    // Try the router as a last-ditch fallback so we don't go silent
    // on a mention. If THAT also fails, give up cleanly.
    try {
      reply = await routeReply(userMessageBody, { spaceContext, lore, demo: false });
    } catch (routerErr) {
      console.error(
        `[max/respond] router fallback also failed stream=${streamId}:`,
        routerErr
      );
      // Reserved the slot before the model call — hand it back so a
      // transient failure does not hold Max silent for the cooldown.
      releaseSlot(streamId);
      return { posted: false, reason: "LLM_ERROR" };
    }
  }

  const trimmed = reply?.trim() ?? "";
  if (!trimmed) {
    console.warn(
      `[max/respond] empty reply from LLM stream=${streamId} msg=${userMessageId} — not posting`
    );
    // Reserved the slot before the model call — hand it back so a
      // transient failure does not hold Max silent for the cooldown.
      releaseSlot(streamId);
      return { posted: false, reason: "EMPTY_REPLY" };
  }

  // ── 6. Ensure Max's User row exists ─────────────────────────────
  // Belt-and-braces — production seed should have created this, but
  // dev DBs and forks may not have run `prisma db seed` yet. The
  // upsert is cheap and idempotent.
  try {
    await ensureMaxAIUser(prisma);
  } catch (bootErr) {
    console.error(
      `[max/respond] ensureMaxAIUser failed stream=${streamId}:`,
      bootErr
    );
    // Reserved the slot before the model call — hand it back so a
      // transient failure does not hold Max silent for the cooldown.
      releaseSlot(streamId);
      return { posted: false, reason: "INSERT_FAILED" };
  }

  // ── 7. Insert Max's reply ───────────────────────────────────────
  let message: ChatMessage;
  try {
    message = await prisma.chatMessage.create({
      data: {
        streamId,
        userId: MAX_AI_USER_ID,
        body: trimmed,
      },
      include: {
        // Same shape the chat route's GET/POST return so the
        // realtime payload below is wire-identical to a human
        // message, and clients can render Max's reply through
        // exactly the same branch (AuthorAvatar reads
        // `isSystemAI` and substitutes the orb).
        user: {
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
  } catch (insertErr) {
    console.error(
      `[max/respond] chat insert failed stream=${streamId}:`,
      insertErr
    );
    // Reserved the slot before the model call — hand it back so a
      // transient failure does not hold Max silent for the cooldown.
      releaseSlot(streamId);
      return { posted: false, reason: "INSERT_FAILED" };
  }

  // The cooldown slot was RESERVED before the model call (see the gate above),
  // which is what actually coalesces concurrent arrivals. Re-stamping it here
  // keeps the 5s window measured from the reply rather than from the request,
  // which is the behaviour the original comment intended.
  markReplied(streamId);

  // ── 8. Broadcast over Supabase Realtime ─────────────────────────
  // Same channel + event the human chat messages use, so every
  // connected client picks up Max's reply via the same listener
  // they already have for live chat. Best-effort — if broadcast
  // fails the DB row still exists so a subsequent GET /chat will
  // surface it.
  await supabaseAdmin
    .channel(`chat:${streamId}`)
    .send({
        type: "broadcast",
        event: "message",
        // SIGNAL ONLY — see the chat POST route. Max's reply is a real row;
        // receivers re-read it through the gated GET like any other.
        payload: { messageId: message.id, createdAt: message.createdAt },
      })
    .catch((broadcastErr) => {
      console.warn(
        `[max/respond] supabase broadcast failed stream=${streamId}:`,
        broadcastErr
      );
    });

  // ── 9. Optional: Speak the reply through Max-bot (audio) ──────
  // When the realtime server is configured AND Max-bot audio is
  // explicitly enabled, fire the same reply text to the bot's
  // /speak endpoint. The bot synthesizes the text to PCM and pipes
  // it into the LiveKit room so EVERY participant (not just the
  // chatter) hears Max's voice.
  //
  // Three things must all be true for the speak path to fire:
  //   1. NEXT_PUBLIC_REALTIME_SERVER_URL is set (we know where the
  //      Max-bot worker is reachable)
  //   2. MAX_BOT_AUDIO_ENABLED is "1" / "true" (deliberate opt-in
  //      so deploys without the worker stay on text-only Layer 4)
  //   3. INTERNAL_API_KEY is set so the worker's `requireInternalKey`
  //      middleware accepts us (no SUPABASE_SERVICE_ROLE_KEY fallback —
  //      see src/lib/internalKey.ts)
  // If any of those is missing, we silently skip — text reply is
  // still posted and the audience reads it in chat, just no audio.
  //
  // Fire-and-forget: the bot's /speak endpoint returns when the
  // utterance is QUEUED, not when it finishes playing. We don't
  // wait — the next chat message could already be on its way. The
  // bot's internal FIFO handles ordering.
  void maybeSpeakViaMaxBot(streamId, trimmed, {
    prisma,
    live: stream.status === "LIVE",
    roomName: stream.roomName,
  }).catch((err) => {
    console.warn(
      `[max/respond] max-bot speak dispatch failed stream=${streamId}:`,
      err
    );
  });

  // Surface a meta block in the build log for ops visibility.
  // Intentionally low-noise: one line per successful reply, no
  // payload bodies (those can leak into logs aggregators).
  // Bonus: `loreBlockChars` lets us spot prompt-bloat regressions
  // from changes to the active lore set.
  let loreBlockChars = 0;
  try {
    loreBlockChars = buildLoreSystemBlock(lore).length;
  } catch {
    /* swallow */
  }
  console.info(
    `[max/respond] posted stream=${streamId} msg=${message.id} chars=${trimmed.length} loreBlockChars=${loreBlockChars}`
  );

  return { posted: true, message };
}

/** POST to the Max-bot worker's /speak endpoint with the reply
 *  text. Returns silently when the speak path isn't enabled —
 *  the orchestrator treats audio as additive on top of the
 *  always-shipped text reply.
 *
 *  Failure modes that DON'T error:
 *    • Missing env config → quiet skip
 *    • Worker not reachable → logs but doesn't throw upstream
 *    • Bot not running for this stream (404 BOT_NOT_RUNNING) →
 *      common during the lifecycle gap between stream LIVE and
 *      the spawn hook firing; logs at info level, not error.
 *
 *  Re-spawn on 404: Co-Pilot is ON (the orchestrator gated on it) but no
 *  bot is running. Besides the lifecycle gap, that is the state the
 *  bot's alone-watchdog leaves behind — it stops Max after minutes with
 *  no humans, but nothing flips Stream.coPilotEnabled, so a host who
 *  reconnects to the same LIVE room still sees Co-Pilot ON. Someone just
 *  @mentioned Max, so a person is in the room: spawn (idempotent on the
 *  worker) and retry the speak once. */
async function maybeSpeakViaMaxBot(
  streamId: string,
  text: string,
  respawn?: { prisma: PrismaClient; live: boolean; roomName: string | null },
  retried = false
): Promise<void> {
  const url = internalUrl(process.env.NEXT_PUBLIC_REALTIME_SERVER_URL);
  const enabled =
    process.env.MAX_BOT_AUDIO_ENABLED === "1" ||
    process.env.MAX_BOT_AUDIO_ENABLED === "true";
  const sidecarKey = internalKey();
  if (!url || !enabled || !sidecarKey) {
    // Quiet skip — this is the normal state for deploys that
    // haven't stood up the realtime worker yet.
    return;
  }
  let res: Response;
  try {
    res = await fetch(`${url}/max-bot/speak`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-internal-key": sidecarKey,
      },
      body: JSON.stringify({ streamId, text: sayable(text) }),
    });
  } catch (fetchErr) {
    console.warn(
      `[max/respond → max-bot] fetch threw stream=${streamId}:`,
      fetchErr
    );
    return;
  }
  if (!res.ok) {
    const status = res.status;
    const body = await res.text().catch(() => "");
    if (status === 404) {
      // BOT_NOT_RUNNING — orchestrator ran before the spawn hook
      // landed, or the watchdog stopped Max in an empty room.
      // Info-level: this is expected during the lifecycle window.
      console.info(
        `[max/respond → max-bot] bot not running stream=${streamId}`
      );
      if (!retried && respawn?.live && respawn.roomName) {
        // The `respawn` snapshot was taken before the model call, which
        // takes seconds. If the host turned Co-Pilot OFF (or ended the
        // room) in that window, the PUT's stopMaxBot is exactly why the
        // bot is gone — re-spawning from the stale snapshot would leave a
        // ghost Max in the LiveKit room while every tile says OFF. Re-read
        // the row and only re-spawn if it is still LIVE with Co-Pilot ON.
        let fresh: {
          status: string;
          coPilotEnabled: boolean;
          roomName: string | null;
        } | null = null;
        try {
          fresh = await respawn.prisma.stream.findUnique({
            where: { id: streamId },
            select: { status: true, coPilotEnabled: true, roomName: true },
          });
        } catch (readErr) {
          console.warn(
            `[max/respond → max-bot] re-spawn re-read failed stream=${streamId}:`,
            readErr
          );
          return;
        }
        if (
          !fresh ||
          fresh.status !== "LIVE" ||
          !fresh.coPilotEnabled ||
          !fresh.roomName
        ) {
          console.info(
            `[max/respond → max-bot] co-pilot off or room not live — dropping utterance stream=${streamId}`
          );
          return;
        }
        await spawnMaxBot({ streamId, roomName: fresh.roomName });
        await maybeSpeakViaMaxBot(
          streamId,
          text,
          { ...respawn, roomName: fresh.roomName },
          true
        );
      }
      return;
    }
    console.warn(
      `[max/respond → max-bot] speak failed stream=${streamId} status=${status} body=${body}`
    );
    return;
  }
  console.info(
    `[max/respond → max-bot] speak queued stream=${streamId} chars=${text.length}`
  );
}
