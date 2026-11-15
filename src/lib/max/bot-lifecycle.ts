// Max-bot lifecycle orchestrator helpers.
//
// One thin module that wraps the three Max-bot HTTP control endpoints
// (/max-bot/spawn, /max-bot/stop) the Node realtime server exposes
// (see server/src/routes/max-bot.ts). Every Next.js route handler
// that transitions a stream's status calls into here so the bot's
// presence in the LiveKit room follows the stream's lifecycle:
//
//   stream → LIVE   + coPilotEnabled  → spawn  Max joins the room
//   stream → LIVE   + coPilot OFF     → no-op  no bot needed
//   stream → ENDED  (any)             → stop   Max leaves the room
//   coPilot toggle ON  mid-stream     → spawn  (only if status=LIVE)
//   coPilot toggle OFF mid-stream     → stop   (idempotent)
//
// Reconciliation on Node server boot also lives here as a list
// helper — given a fresh server process, walk every LIVE stream
// with coPilot enabled and bring its bot back. See
// `listLiveCopilotStreams` below.
//
// All operations are FAIL-SOFT. The caller route should not block
// on the bot side — if the bot service is down, the human side of
// the room still goes LIVE / ENDS correctly, the chat-mention path
// still runs (in text-only mode), and the next call into the bot
// service will retry. Errors are logged but never thrown.
//
// Env contract:
//   NEXT_PUBLIC_REALTIME_SERVER_URL  — base URL of the Node service
//   INTERNAL_API_KEY                 — shared secret for the
//                                       `x-internal-key` header. No
//                                       fallback: the service-role key
//                                       is never sent (see
//                                       src/lib/internalKey.ts).

import { prisma } from "@/lib/prisma";
import { internalKey, internalUrl } from "@/lib/internalKey";

/** Resolve the bot service base URL + internal key, or null when
 *  the env isn't configured (deploys that haven't stood up the
 *  realtime worker yet). All four lifecycle functions early-return
 *  on a null config — a missing worker is a known-quiet skip, not
 *  an error. */
function getBotConfig(): { url: string; internalKey: string } | null {
  // internalUrl strips the trailing slash (so `${url}/max-bot/...`
  // doesn't double up) and refuses plain-http public URLs in
  // production, where the key would travel in cleartext.
  const url = internalUrl(process.env.NEXT_PUBLIC_REALTIME_SERVER_URL);
  const key = internalKey();
  if (!url || !key) return null;
  return { url, internalKey: key };
}

/** Idempotently spawn the Max-bot for a stream. Safe to call
 *  multiple times — the bot service de-dupes by streamId. Fire and
 *  forget from a route handler: the returned promise never throws.
 *
 *  Pass the canonical `roomName` (from `Stream.roomName`) — that's
 *  the LiveKit room name the bot needs to join. */
export async function spawnMaxBot(args: {
  streamId: string;
  roomName: string;
  /** Optional. Passed through to the bot so it can attach
   *  participant metadata. Most callers can omit this. */
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const cfg = getBotConfig();
  if (!cfg) {
    // Bot service not configured for this environment — quiet skip.
    return;
  }
  try {
    const res = await fetch(`${cfg.url}/max-bot/spawn`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-internal-key": cfg.internalKey,
      },
      body: JSON.stringify({
        streamId: args.streamId,
        roomName: args.roomName,
        metadata: args.metadata,
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.warn(
        `[max-bot/lifecycle] spawn failed stream=${args.streamId} status=${res.status} body=${body}`
      );
      return;
    }
    console.info(
      `[max-bot/lifecycle] spawned stream=${args.streamId} room=${args.roomName}`
    );
  } catch (err) {
    console.warn(
      `[max-bot/lifecycle] spawn threw stream=${args.streamId}:`,
      err
    );
  }
}

/** Idempotently stop the Max-bot for a stream. Returns silently if
 *  the bot wasn't running. Fire and forget — never throws. */
export async function stopMaxBot(streamId: string): Promise<void> {
  const cfg = getBotConfig();
  if (!cfg) return;
  try {
    const res = await fetch(`${cfg.url}/max-bot/stop`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-internal-key": cfg.internalKey,
      },
      body: JSON.stringify({ streamId }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.warn(
        `[max-bot/lifecycle] stop failed stream=${streamId} status=${res.status} body=${body}`
      );
      return;
    }
    console.info(`[max-bot/lifecycle] stopped stream=${streamId}`);
  } catch (err) {
    console.warn(`[max-bot/lifecycle] stop threw stream=${streamId}:`, err);
  }
}

/** Combined "after stream goes LIVE" hook. Checks `coPilotEnabled`
 *  upstream — if Max is opted in for this room, spawns the bot;
 *  otherwise no-op. Called from every site that transitions a
 *  stream from SCHEDULED → LIVE. */
export async function onStreamLive(args: {
  streamId: string;
  roomName: string;
  coPilotEnabled: boolean;
}): Promise<void> {
  if (!args.coPilotEnabled) return;
  await spawnMaxBot({
    streamId: args.streamId,
    roomName: args.roomName,
  });
}

/** Combined "after stream goes ENDED" hook. Always stops the bot
 *  — even if `coPilotEnabled` was off (stop is idempotent and
 *  cheap, and this guards against the edge case where the host
 *  flipped coPilot off mid-stream but a stale bot is still in the
 *  room). */
export async function onStreamEnded(streamId: string): Promise<void> {
  await stopMaxBot(streamId);
}

/** List every LIVE stream that has `coPilotEnabled = true`, with
 *  the fields the bot service needs to spawn each one. Used by:
 *    • The reconciliation flow on Node server boot (the worker
 *      pings GET /api/internal/max-bot/live-streams which calls
 *      this and returns the result).
 *    • Any future admin / debug surface that wants to enumerate
 *      bots that should be running.
 *  The list is small (active live rooms only) so no pagination. */
export async function listLiveCopilotStreams(): Promise<
  Array<{ streamId: string; roomName: string }>
> {
  const rows = await prisma.stream.findMany({
    where: { status: "LIVE", coPilotEnabled: true },
    select: { id: true, roomName: true },
  });
  return rows.map((r) => ({ streamId: r.id, roomName: r.roomName }));
}
