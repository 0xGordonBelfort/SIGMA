// One-shot realtime SIGNALS for the DM routes (dm:{id}, inbox:{uid}).
//
// `supabaseAdmin` is a module-level singleton: every `.channel(topic)` call
// registers a RealtimeChannel on it, and the DM routes never removed theirs —
// one leaked channel object per send, pin, reaction and member add for the
// life of the process (the notifications half of this was fixed in
// broadcastNotification; this is the DM half). sendSignal always removes the
// channel after the send.
//
// Signals only: the channels are public until RLS lands
// (docs/realtime-channel-privacy.md) — callers pass ids/ticks, never content.
import "server-only";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase/server";

/** Concurrent sends per burst — a big group's inbox ticks must not become
 *  thousands of simultaneous HTTP posts. */
const SIGNAL_CONCURRENCY = 50;

/** Send one broadcast on `ch`, then remove it. Never throws. */
export async function sendSignal(
  ch: RealtimeChannel,
  event: string,
  payload: Record<string, unknown>
): Promise<void> {
  try {
    await ch.send({ type: "broadcast", event, payload });
  } catch {
    // Best-effort — clients also refetch on focus/poll.
  } finally {
    void supabaseAdmin.removeChannel(ch);
  }
}

/** Tick `inbox:{uid}` for every user id, in bounded bursts. */
export async function tickInboxes(userIds: string[]): Promise<void> {
  const ids = [...new Set(userIds)];
  for (let i = 0; i < ids.length; i += SIGNAL_CONCURRENCY) {
    await Promise.all(
      ids
        .slice(i, i + SIGNAL_CONCURRENCY)
        .map((uid) => sendSignal(supabaseAdmin.channel(`inbox:${uid}`), "update", {}))
    );
  }
}
