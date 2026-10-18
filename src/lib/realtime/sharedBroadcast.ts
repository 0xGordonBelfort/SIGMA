"use client";

// sharedBroadcast — ONE Supabase broadcast channel per topic, shared by every
// subscriber in the tab.
//
// WHY. The browser client is a singleton, and realtime-js's
// `channel(topic)` hands back the EXISTING channel when one already has that
// topic. Two components that each did `supabase.channel(t).on(…).subscribe()`
// therefore shared one channel without knowing it: the second subscribe() was
// a silent no-op (its status callback never fired), and whichever component
// unmounted first ran removeChannel() and killed the other's events for the
// rest of its life, with no error. The v2 live room and the legacy
// /streams/[id] room both listen on `stream:<id>:hosts` and `:requests`, so
// leaving one silently deafened the other.
//
// This keeps a reference count per topic. The channel is created on the first
// subscriber, fans every event out by name, reports (re)joins to every
// subscriber, and is removed only after the LAST subscriber has been gone for
// a moment (so a quick remount — React StrictMode, a keyed room switch — does
// not tear down and re-join the socket).
//
// Callbacks receive NOTHING from the message. These topics are public (anyone
// with the bundled anon key can send on them), so subscribers must treat an
// event as a signal to re-read the server, never as data.

import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";

type EventFilter = readonly string[] | "*";

interface Subscriber {
  events: EventFilter;
  onEvent: () => void;
  onSubscribed?: () => void;
}

interface Entry {
  client: SupabaseClient;
  channel: RealtimeChannel;
  subs: Set<Subscriber>;
  subscribed: boolean;
  releaseTimer: ReturnType<typeof setTimeout> | null;
}

const entries = new Map<string, Entry>();
const RELEASE_DELAY_MS = 1000;

// The client factory, replaceable ONLY by scripts/verify-liveroom-roster.ts,
// which drives this module against an in-memory fake (Node has no browser
// Supabase client). Production never calls the setter.
let makeClient: () => SupabaseClient = createClient;
export function __setBroadcastClientFactoryForTests(
  factory: () => SupabaseClient
): void {
  makeClient = factory;
  entries.clear();
}

function open(topic: string): Entry {
  const client = makeClient();
  const channel = client.channel(topic);
  const entry: Entry = {
    client,
    channel,
    subs: new Set(),
    subscribed: false,
    releaseTimer: null,
  };
  channel
    .on("broadcast", { event: "*" }, (message: { event?: unknown }) => {
      const name = typeof message?.event === "string" ? message.event : "";
      for (const s of [...entry.subs]) {
        if (s.events === "*" || s.events.includes(name)) s.onEvent();
      }
    })
    .subscribe((status: string) => {
      // Fires on the first join AND on every rejoin after a dropped socket —
      // the moment a subscriber may have missed events and should re-read.
      entry.subscribed = status === "SUBSCRIBED";
      if (!entry.subscribed) return;
      for (const s of [...entry.subs]) s.onSubscribed?.();
    });
  entries.set(topic, entry);
  return entry;
}

/** Listen for broadcast `events` on `topic`. Returns the unsubscribe.
 *  `onSubscribed` runs whenever the channel (re)joins, including right away
 *  when it is already joined — the hook for a catch-up refetch. */
export function onBroadcast(
  topic: string,
  events: EventFilter,
  onEvent: () => void,
  opts: { onSubscribed?: () => void } = {}
): () => void {
  const entry = entries.get(topic) ?? open(topic);
  if (entry.releaseTimer !== null) {
    clearTimeout(entry.releaseTimer);
    entry.releaseTimer = null;
  }
  const sub: Subscriber = { events, onEvent, onSubscribed: opts.onSubscribed };
  entry.subs.add(sub);
  if (entry.subscribed) opts.onSubscribed?.();

  let released = false;
  return () => {
    if (released) return;
    released = true;
    entry.subs.delete(sub);
    if (entry.subs.size > 0 || entry.releaseTimer !== null) return;
    entry.releaseTimer = setTimeout(() => {
      entry.releaseTimer = null;
      if (entry.subs.size > 0) return;
      if (entries.get(topic) === entry) entries.delete(topic);
      void entry.client.removeChannel(entry.channel);
    }, RELEASE_DELAY_MS);
  };
}
