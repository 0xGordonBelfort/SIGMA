// In-process registry of active MaxBot instances, keyed by streamId.
//
// Single source of truth for "is Max currently joined to room X?"
// Every HTTP handler that needs to touch a bot (spawn / stop / speak)
// resolves the bot through this module instead of holding direct
// references. Two reasons:
//
//   1. Concurrency safety. Multiple HTTP requests can land on the
//      same streamId near-simultaneously (e.g. a host clicks "Go
//      Live" twice, or the orchestrator fires /speak before the
//      previous /speak has settled). The registry's `getBot` /
//      `registerBot` / `stopAndDelete` shape lets every caller
//      reason about lifecycle through one synchronous map instead
//      of passing bot references around. There is NO `getOrSpawn`:
//      the map alone does not serialize a spawn, because
//      registerBot lands only after MaxBot.start() resolves. The
//      /spawn route owns the in-flight claim that closes that
//      window — see `spawning` in routes/max-bot.ts.
//
//   2. Process-local lifecycle. Bots are stateful (open LiveKit
//      connection + a queued speak buffer). They MUST be cleaned
//      up when the Stream ends, the worker shuts down, or a panic
//      kills the room mid-flight. Centralizing the map makes that
//      cleanup tractable from one place.
//
// Scaling note: this registry is in-memory per Node process. The
// current architecture assumes a single Node worker handles all
// rooms (which scales to dozens of concurrent rooms fine on a
// single instance). If we ever multi-worker, this needs to become
// a distributed lock — Redis with `SET NX EX` is the standard
// pattern. Not needed for v1.

import type { MaxBot } from "./MaxBot.js";

const bots = new Map<string, MaxBot>();

/** Returns the bot for `streamId` if one is currently registered,
 *  else undefined. Cheap synchronous lookup. */
export function getBot(streamId: string): MaxBot | undefined {
  const bot = bots.get(streamId);
  // A bot that stopped itself (LiveKit dropped it → the Disconnected handler
  // runs stop()) never left the map, so spawn answered "already running"
  // forever and Max could not rejoin until the sidecar restarted. A dead
  // entry is evicted here, on read, so every caller sees it as gone.
  if (bot && (bot.lifecycle === "stopping" || bot.lifecycle === "stopped")) {
    bots.delete(streamId);
    return undefined;
  }
  return bot;
}

/** Register a freshly-created bot. Caller is responsible for
 *  ensuring `.start()` has been awaited (or errored) before
 *  publishing the registration — the registry tracks "active"
 *  bots, not pending ones. */
export function registerBot(streamId: string, bot: MaxBot): void {
  bots.set(streamId, bot);
}

/** Stop a registered bot and remove its entry. Idempotent — calling
 *  on an unknown streamId is a no-op, calling on an already-stopped
 *  bot just deletes the entry. Returns whether a bot was actually
 *  stopped. */
export async function stopAndDelete(streamId: string): Promise<boolean> {
  const bot = bots.get(streamId);
  if (!bot) return false;
  bots.delete(streamId);
  try {
    await bot.stop();
  } catch (err) {
    console.error(
      `[max-bot/registry] bot.stop() threw for stream=${streamId}:`,
      err
    );
  }
  return true;
}

/** Diagnostic: list every active stream. Useful for a future
 *  /max-bot/list admin endpoint + for shutdown-hook cleanup. */
export function activeStreamIds(): string[] {
  return Array.from(bots.keys());
}

/** Shutdown-hook helper — stop every active bot gracefully. Called
 *  on SIGTERM / SIGINT from index.ts so a redeploy doesn't leave
 *  ghost participants in LiveKit rooms. */
export async function stopAll(): Promise<void> {
  const ids = activeStreamIds();
  await Promise.all(ids.map((id) => stopAndDelete(id)));
}
