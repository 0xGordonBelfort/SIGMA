// Max-bot reconciliation on Node server boot.
//
// The bot registry is in-process state (a Map<streamId, MaxBot>),
// so it's empty whenever this process starts up. If there are any
// LIVE streams in the DB with coPilotEnabled=true at that moment,
// their bots silently disappeared from the LiveKit room when the
// previous process exited. This module walks the DB at startup and
// re-spawns every bot that SHOULD be running.
//
// Architecture:
//
//   1. Boot waits a small fixed delay so the HTTP listener is
//      definitely accepting connections (the Next.js side may need
//      to call back into us during the spawn flow if any token
//      refresh paths are introduced later — defensive).
//
//   2. Fetch the canonical list from the Next.js side via a single
//      internal-key-gated GET to
//      `${NEXT_PUBLIC_APP_URL}/api/internal/max-bot/live-streams`.
//      The DB is the source of truth — we don't keep a parallel
//      list in this process.
//
//   3. For each row, call MaxBot.start() locally + register.
//      Failures on individual bots are logged but don't abort the
//      reconcile loop — one busted token shouldn't deny service to
//      the other rooms.
//
//   4. Retry the LIST step (not the per-bot spawn) up to 3 times
//      with exponential backoff. The Next.js side may not have
//      booted yet when this worker comes up; a short retry window
//      handles the deploy race.
//
// Quiet skip if:
//   • NEXT_PUBLIC_APP_URL isn't set (no Next.js side to query). ⚠️ That is the
//     DEFAULT under launchd: ops/launchd/com.sigma.realtime.plist.template
//     injects only PATH, and server/.env has no NEXT_PUBLIC_APP_URL — so the
//     reconcile that exists to survive reboots never runs there, and the skip
//     is logged at info level as if it were expected. It works under
//     scripts/ops/run-sidecars.sh only because that supervisor sources the
//     repo-root .env into every child. Set NEXT_PUBLIC_APP_URL in server/.env.
//   • INTERNAL_API_KEY isn't set (no SUPABASE_SERVICE_ROLE_KEY fallback — the
//     admin key is never sent as a bearer; see ../internalKey.ts)
//   • NEXT_PUBLIC_APP_URL is plain http to a non-localhost host in production
//     (the key would travel in cleartext)
//   • The GET returns 0 streams (normal: no live rooms right now)
//
// Hard fail (logs error, returns) if:
//   • The GET keeps 5xx-ing past the retry budget — the worker
//     still starts up and serves /max-bot/spawn for new streams;
//     just the existing-LIVE-streams won't have their bots back
//     until someone hits Go Live again or this fn is re-fired
//     manually.

import { MaxBot } from "./MaxBot.js";
import { getBot, registerBot } from "./registry.js";
import { internalKey, internalUrl } from "../internalKey.js";

interface LiveStreamRow {
  streamId: string;
  roomName: string;
}

const BOOT_DELAY_MS = 1500;
const MAX_LIST_ATTEMPTS = 3;
const LIST_BACKOFF_MS = [500, 2000, 5000]; // applied per attempt

async function fetchLiveStreams(): Promise<LiveStreamRow[] | null> {
  const appUrl = internalUrl(process.env.NEXT_PUBLIC_APP_URL);
  const key = internalKey();
  if (!appUrl || !key) {
    console.info(
      "[max-bot/reconcile] skipping — NEXT_PUBLIC_APP_URL (https in production) or INTERNAL_API_KEY not set"
    );
    return null;
  }

  const url = `${appUrl}/api/internal/max-bot/live-streams`;

  for (let attempt = 0; attempt < MAX_LIST_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "x-internal-key": key },
      });
      if (res.ok) {
        const body = (await res.json()) as { streams?: LiveStreamRow[] };
        return body.streams ?? [];
      }
      console.warn(
        `[max-bot/reconcile] list attempt=${attempt + 1} status=${res.status}`
      );
    } catch (err) {
      console.warn(
        `[max-bot/reconcile] list attempt=${attempt + 1} threw:`,
        err
      );
    }
    // Backoff before next attempt (skipped after the last try).
    if (attempt < MAX_LIST_ATTEMPTS - 1) {
      await new Promise((r) => setTimeout(r, LIST_BACKOFF_MS[attempt] ?? 1000));
    }
  }
  console.error(
    `[max-bot/reconcile] giving up on list after ${MAX_LIST_ATTEMPTS} attempts`
  );
  return null;
}

async function spawnOne(row: LiveStreamRow): Promise<void> {
  // Skip if a bot is already running (defensive — shouldn't happen
  // on a fresh boot, but covers the case where reconcile is called
  // twice in quick succession).
  if (getBot(row.streamId)) {
    console.info(
      `[max-bot/reconcile] already running stream=${row.streamId}`
    );
    return;
  }
  const bot = new MaxBot({
    streamId: row.streamId,
    roomName: row.roomName,
  });
  try {
    await bot.start();
    registerBot(row.streamId, bot);
    console.info(
      `[max-bot/reconcile] re-spawned stream=${row.streamId} room=${row.roomName}`
    );
  } catch (err) {
    console.error(
      `[max-bot/reconcile] spawn failed stream=${row.streamId}:`,
      err
    );
  }
}

/** Public entry point. Fire-and-forget from the server boot path.
 *  Never throws — all errors are logged. */
export async function reconcileOnBoot(): Promise<void> {
  await new Promise((r) => setTimeout(r, BOOT_DELAY_MS));
  const streams = await fetchLiveStreams();
  if (!streams || streams.length === 0) {
    console.info(
      `[max-bot/reconcile] nothing to reconcile (${streams === null ? "list-failed" : "no-live-streams"})`
    );
    return;
  }
  console.info(
    `[max-bot/reconcile] reconciling ${streams.length} live stream(s)`
  );
  // Spawn sequentially (not Promise.all) so we don't hammer LiveKit
  // with N parallel join requests on boot. The list is small (active
  // live rooms only) so latency is fine.
  for (const row of streams) {
    await spawnOne(row);
  }
  console.info("[max-bot/reconcile] done");
}
