"use client";

// Refcounted Supabase broadcast subscriptions, keyed by market slug.
//
// Why this exists: supabase-js `client.channel(topic)` does NOT create a new
// channel per call — it returns the EXISTING instance when one with the same
// topic is already registered (realtime-js RealtimeClient.channel: "const
// exists = this.getChannels().find(...)"). So every consumer of
// `prediction-market:<slug>` shared ONE RealtimeChannel, and the first one to
// call `removeChannel` tore it down for all the others — they went silently
// realtime-dead with no recovery short of a remount.
//
// That was always latent on unmount; the 2026-07-26 viewport gate made it
// fire on every scroll-out, which is how it surfaced. Refcounting fixes both:
// the channel is created once for the first subscriber, fans out per event
// name, and is removed only when the LAST subscriber releases it.
//
// Two different events ride this one topic — `engagement:updated`
// (MarketEngagementRow) and `bet:created` (PredictionActivityStream) — so
// handlers are registered per event, not per channel.

import type { SupabaseClient } from "@supabase/supabase-js";

type Handler = (payload: unknown) => void;

type Entry = {
  channel: ReturnType<SupabaseClient["channel"]>;
  /** event name -> handlers */
  events: Map<string, Set<Handler>>;
  /** total handlers across every event — the refcount */
  count: number;
};

const entries = new Map<string, Entry>();

/**
 * Subscribe to one broadcast `event` on a market's channel. Returns an
 * unsubscribe function; the channel is torn down only once every subscriber
 * for that slug (across all events) has released it.
 */
export function subscribeMarketChannel(
  supabase: SupabaseClient,
  slug: string,
  event: string,
  handler: Handler
): () => void {
  let entry = entries.get(slug);

  if (!entry) {
    const events = new Map<string, Set<Handler>>();
    const channel = supabase.channel(`prediction-market:${slug}`);
    entry = { channel, events, count: 0 };
    entries.set(slug, entry);
  }

  let set = entry.events.get(event);
  if (!set) {
    set = new Set<Handler>();
    entry.events.set(event, set);
    // Register the listener for this event exactly once per channel.
    // `.on()` before `.subscribe()` is required by realtime-js, so the
    // subscribe call below is deliberately deferred to first use.
    entry.channel.on("broadcast", { event }, ({ payload }) => {
      // Copy before iterating — a handler may unsubscribe during dispatch.
      for (const h of [...(entries.get(slug)?.events.get(event) ?? [])]) {
        h(payload);
      }
    });
  }

  set.add(handler);
  entry.count += 1;
  if (entry.count === 1) entry.channel.subscribe();

  const active = entry;
  let released = false;
  return () => {
    if (released) return; // guard double-invocation from StrictMode/re-runs
    released = true;
    const s = active.events.get(event);
    s?.delete(handler);
    active.count -= 1;
    if (active.count <= 0) {
      entries.delete(slug);
      void supabase.removeChannel(active.channel);
    }
  };
}
