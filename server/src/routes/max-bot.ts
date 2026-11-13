// Max AI bot — HTTP control plane.
//
// Three internal-key-gated endpoints. The Next.js backend is the
// only legitimate caller (server-to-server), so every route runs
// through `requireInternalKey` like the existing /livekit/token
// endpoint. Browsers should never hit these directly.
//
//   POST /spawn  { streamId, roomName }
//        Idempotently spawns a MaxBot for the given stream. If a
//        bot already exists for `streamId`, returns immediately
//        with `{ ok: true, alreadyRunning: true }`. Otherwise
//        constructs a new MaxBot, awaits .start() (which mints a
//        token, connects to LiveKit, publishes the audio track),
//        registers it, and returns `{ ok: true }`. Connection
//        failures surface as 500s with the underlying error.
//
//   POST /stop   { streamId }
//        Disconnects the bot for `streamId`. Idempotent —
//        unknown streamIds get `{ ok: true, wasRunning: false }`.
//
//   POST /speak  { streamId, text }
//        Queue an utterance on the named bot. Returns 200 once the
//        utterance is enqueued (NOT once it finishes playing) so
//        the orchestrator gets snappy feedback. Bot's speak()
//        method handles its own FIFO so multiple /speak calls in
//        quick succession queue rather than overlap.
//
// All three return JSON. All three log a single info line per
// request so the bot's lifecycle is auditable end-to-end from
// the realtime server logs.

import { Router } from "express";
import { z } from "zod";
import { requireInternalKey } from "../middleware/auth.js";
import { MaxBot } from "../lib/max-bot/MaxBot.js";
import {
  getBot,
  registerBot,
  stopAndDelete,
} from "../lib/max-bot/registry.js";

const router = Router();

// Streams whose MaxBot.start() is in flight but not yet registered.
// registerBot() only runs AFTER the await in /spawn, so a bare getBot() check
// is check-then-act: two concurrent spawns for one streamId both passed it,
// both connected to LiveKit, and the second registerBot() orphaned the first
// bot — a ghost "Max" publishing audio that /stop and stopAll (both keyed off
// the registry) could never reach. Node is single-threaded, so this
// synchronous claim closes the window; it is released in the `finally` below.
const spawning = new Set<string>();
// Tombstones for in-flight spawns that a /stop arrived for. /stop can't reach
// a bot that isn't registered yet, so it used to answer wasRunning:false and
// the spawn then completed and registered a ghost Max for a stream that had
// just ended or toggled Co-Pilot off. The spawn checks this after start()
// and stops instead of registering.
const cancelledSpawns = new Set<string>();

const SpawnSchema = z.object({
  streamId: z.string().min(1).max(200),
  roomName: z.string().min(1).max(200),
  metadata: z.record(z.unknown()).optional(),
});

router.post("/spawn", requireInternalKey, async (req, res) => {
  let parsed: z.infer<typeof SpawnSchema>;
  try {
    parsed = SpawnSchema.parse(req.body);
  } catch (err) {
    return res
      .status(400)
      .json({ error: (err as Error).message });
  }
  const { streamId, roomName, metadata } = parsed;

  // Idempotent — second spawn for the same streamId is a no-op. TWO states
  // count as "already handled": a REGISTERED bot, and one whose .start() is
  // still in flight. The in-flight half is what makes the double-click case
  // (the same host clicks "Go Live" twice before the first request resolves)
  // genuinely idempotent — registration happens only after the await below.
  if (getBot(streamId) || spawning.has(streamId)) {
    // A newer spawn supersedes an earlier stop for the same in-flight start.
    cancelledSpawns.delete(streamId);
    console.info(
      `[max-bot] spawn idempotent stream=${streamId} (already running)`
    );
    return res.json({ ok: true, alreadyRunning: true });
  }

  cancelledSpawns.delete(streamId);
  spawning.add(streamId);
  const bot = new MaxBot({ streamId, roomName, metadata });
  try {
    await bot.start();
  } catch (err) {
    console.error(
      `[max-bot] spawn failed stream=${streamId} room=${roomName}:`,
      err
    );
    return res.status(500).json({
      error:
        err instanceof Error ? err.message : "spawn_failed",
    });
  } finally {
    // Always release the claim — a failed start must not wedge the stream into
    // permanent "already running". This runs synchronously right after the
    // await settles, with no await between it and registerBot below, so no
    // other request can slip into the gap.
    spawning.delete(streamId);
  }
  if (cancelledSpawns.has(streamId)) {
    cancelledSpawns.delete(streamId);
    console.info(
      `[max-bot] spawn cancelled by /stop during start stream=${streamId}`
    );
    void bot.stop().catch(() => {});
    return res.json({ ok: true, cancelled: true });
  }
  registerBot(streamId, bot);
  console.info(
    `[max-bot] spawned stream=${streamId} room=${roomName}`
  );
  return res.json({ ok: true });
});

const StopSchema = z.object({
  streamId: z.string().min(1).max(200),
});

router.post("/stop", requireInternalKey, async (req, res) => {
  let parsed: z.infer<typeof StopSchema>;
  try {
    parsed = StopSchema.parse(req.body);
  } catch (err) {
    return res
      .status(400)
      .json({ error: (err as Error).message });
  }
  const { streamId } = parsed;
  const pending = spawning.has(streamId);
  if (pending) cancelledSpawns.add(streamId);
  const wasRunning = (await stopAndDelete(streamId)) || pending;
  console.info(
    `[max-bot] stop stream=${streamId} wasRunning=${wasRunning} pendingSpawn=${pending}`
  );
  return res.json({ ok: true, wasRunning });
});

const SpeakSchema = z.object({
  streamId: z.string().min(1).max(200),
  text: z.string().min(1).max(2000),
});

router.post("/speak", requireInternalKey, async (req, res) => {
  let parsed: z.infer<typeof SpeakSchema>;
  try {
    parsed = SpeakSchema.parse(req.body);
  } catch (err) {
    return res
      .status(400)
      .json({ error: (err as Error).message });
  }
  const { streamId, text } = parsed;

  const bot = getBot(streamId);
  if (!bot) {
    // The orchestrator will hit this when /speak fires for a
    // room whose Max-bot wasn't spawned (e.g. the stream
    // lifecycle hook hasn't run yet, or the bot was stopped
    // mid-stream). 404 instead of 500 — the orchestrator
    // should treat this as "Max can't speak right now" not as
    // a server fault.
    return res.status(404).json({ error: "BOT_NOT_RUNNING" });
  }
  // Registered but not connected (still starting, or mid-stop): speak()
  // would reject and the utterance vanish while we reported success.
  if (bot.lifecycle !== "ready") {
    return res.status(409).json({ error: "BOT_NOT_READY", state: bot.lifecycle });
  }

  // Fire-and-forget at this layer — the bot's speak() resolves
  // when the utterance finishes playing, which is too long for
  // the orchestrator's POST to wait on. We return 200 as soon
  // as the utterance is queued. The bot logs its own
  // completion / failure separately.
  bot.speak(text).catch((err) => {
    console.error(
      `[max-bot] speak() rejected stream=${streamId}:`,
      err
    );
  });

  console.info(
    `[max-bot] speak queued stream=${streamId} chars=${text.length}`
  );
  return res.json({ ok: true });
});

export default router;
