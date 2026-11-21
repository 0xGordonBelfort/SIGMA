// Server-only reader for the crypto Fear and Greed index published by
// Alternative.me: one public, keyless, read-only GET.
//
// It must never throw out of readFearGreed, never send a key, a cookie or
// any user data, never take a host, a path or a parameter from input (the
// URL is the constant below), and never invent a value: a reading that is
// missing, out of range or stale is null plus a line in `errors`.
//
// ── What was verified, with curl, on 2026-11-21 (05:28 UTC) ──────────────
// ENDPOINT. GET https://api.alternative.me/fng/?limit=2 → 200,
//   content-type application/json, access-control-allow-origin *. No key.
//   Documented optional parameters: limit (default 1, 0 = all history),
//   format (json | csv, default json), date_format (us | cn | kr | world;
//   default empty = unix time). Only limit is sent here.
// SHAPE, as returned that day (the fixture in fearGreed.check.ts):
//   { "name": "Fear and Greed Index",
//     "data": [
//       { "value": "12", "value_classification": "Extreme Fear",
//         "timestamp": "1795219200", "time_until_update": "66716" },
//       { "value": "12", "value_classification": "Extreme Fear",
//         "timestamp": "1795132800" } ],
//     "metadata": { "error": null } }
//   `value` is a STRING. `timestamp` is a STRING of unix SECONDS, midnight
//   UTC of the day the reading belongs to. Rows are newest first, so
//   limit=2 is today then yesterday. `time_until_update` (a string of
//   seconds) is on the newest row only.
// CADENCE. Once a day at 00:00 UTC: the two timestamps are 86,400 s apart
//   and time_until_update counted down to the next midnight.
// RATE LIMIT (alternative.me/crypto/api/): "The limit is set to 60 requests
//   per minute enforced over a 10 minute window." With the 10-minute cache
//   below this module makes at most 6 requests an hour per server instance.
// TERMS (alternative.me/crypto/fear-and-greed-index/, "Fear and Greed Index
//   API", Rules), quoted:
//     "You may not use our data to impersonate us or to create a service
//      that could be confused with our offering."
//     "You must properly acknowledge the source of the data and prominently
//      reference it accordingly."
//     "Commercial use is allowed as long as the attribution is given right
//      next to the display of the data."
//     "This applies to all of our fear and greed data, not just the API."
//   So every place the number is drawn must carry "via Alternative.me"
//   right beside it; `source` on the reading exists for that credit.
// SCOPE. The publisher's page says the index "is for bitcoin only". It is a
//   market-wide sentiment gauge here, the same reading for every market.
import "server-only";
import type { FearGreed } from "../core/analysisTypes";

/** The whole request. A constant: nothing from a caller reaches it. */
export const FEAR_GREED_URL = "https://api.alternative.me/fng/?limit=2";
export const FEAR_GREED_SOURCE = "Alternative.me";
const FETCH_TIMEOUT_MS = 8_000;
/** The index changes once a day, so a good reading is kept ten minutes. */
const TTL_MS = 10 * 60_000;
/** A failure is retried sooner, but not on every request. */
const FAIL_TTL_MS = 60_000;
/** A reading stamped longer ago than this is the publisher being behind,
 *  and is not shown as today's. */
export const FEAR_GREED_MAX_AGE_MS = 3 * 86_400_000;
/** A stamp further ahead than this is not a real reading (clock skew of a
 *  few minutes is). */
const MAX_FUTURE_MS = 86_400_000;

export interface FearGreedRead {
  reading: FearGreed | null;
  errors: string[];
}
/** For the offline check only: a fake fetch and a fixed clock. Passing it
 *  also bypasses the cache. */
export interface FearGreedDeps {
  fetch?: typeof fetch;
  now?: () => number;
}

const reason = (err: unknown) =>
  err instanceof Error ? (err.name === "TimeoutError" || err.name === "AbortError" ? "timed out" : err.message) : "unknown error";

/** The publisher's five classes. The label is drawn inside a sentence a
 *  user reads, so only these exact words pass: anything else from upstream
 *  (a new class, a slogan, a very long string) is no reading rather than
 *  third-party free text in house copy. */
export const FEAR_GREED_CLASSES = ["Extreme Fear", "Fear", "Neutral", "Greed", "Extreme Greed"] as const;

/** The index value in the publisher's own format: a whole number from 0 to
 *  100, sent as a string of one to three digits. Number() alone would also
 *  take "0x10", "1e2", "12.5" and padded strings, none of which the
 *  publisher sends, so those are null. An empty string is null, not 0. */
export function parseIndexValue(v: unknown): number | null {
  const n = typeof v === "string" && /^\d{1,3}$/.test(v) ? Number(v) : typeof v === "number" && Number.isInteger(v) ? v : NaN;
  return n >= 0 && n <= 100 ? n : null;
}

/** Turns one decoded reply into a reading. Pure; `now` is epoch ms. */
export function parseFearGreed(body: unknown, now: number): FearGreedRead {
  const none = (why: string): FearGreedRead => ({ reading: null, errors: [`Fear and Greed could not be read (${why}).`] });
  if (typeof body !== "object" || body === null) return none("the reply is not an object");
  const { data, metadata } = body as { data?: unknown; metadata?: { error?: unknown } | null };
  if (metadata?.error != null) return none("the publisher reported an error");
  if (!Array.isArray(data) || data.length === 0) return none("the reply has no readings");

  const row = data[0] as { value?: unknown; value_classification?: unknown; timestamp?: unknown } | null;
  const value = parseIndexValue(row?.value);
  if (value === null) return none("the value is not a whole number from 0 to 100");
  const given = typeof row?.value_classification === "string" ? row.value_classification.trim() : "";
  const label = FEAR_GREED_CLASSES.find((c) => c === given);
  if (label === undefined) return none("the classification is not one of the publisher's five");
  const seconds = typeof row?.timestamp === "string" && /^\d{9,11}$/.test(row.timestamp) ? Number(row.timestamp) : NaN;
  if (!Number.isFinite(seconds)) return none("the timestamp is not a time in seconds");
  const asOf = seconds * 1000;
  if (asOf > now + MAX_FUTURE_MS) return none("the timestamp is in the future");
  if (now - asOf > FEAR_GREED_MAX_AGE_MS) {
    return {
      reading: null,
      errors: [`Fear and Greed is stale: the latest reading is dated ${new Date(asOf).toISOString().slice(0, 10)}, more than 3 days ago, so it is not shown.`],
    };
  }

  // Yesterday's value is a nicety; a bad second row costs only the change.
  const previous = parseIndexValue((data[1] as { value?: unknown } | null | undefined)?.value);
  return { reading: { value, label, previous, asOf, source: FEAR_GREED_SOURCE }, errors: [] };
}

async function readUncached(deps: FearGreedDeps): Promise<FearGreedRead> {
  const doFetch = deps.fetch ?? fetch;
  const res = await doFetch(FEAR_GREED_URL, {
    // A plain agent with no project or contact details in it.
    headers: { accept: "application/json", "user-agent": "Mozilla/5.0 (compatible; index-reader)" },
    cache: "no-store",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  let body: unknown;
  try {
    body = JSON.parse(await res.text());
  } catch {
    throw new Error("the reply is not JSON");
  }
  return parseFearGreed(body, (deps.now ?? Date.now)());
}

interface Slot {
  at: number;
  ttl: number;
  value: FearGreedRead | null;
  inflight: Promise<FearGreedRead> | null;
}
// On globalThis so a dev hot-reload of this module keeps the cache.
const g = globalThis as typeof globalThis & { __maxAiFearGreedCache?: Slot };
const slot: Slot = (g.__maxAiFearGreedCache ??= { at: 0, ttl: 0, value: null, inflight: null });

/** The latest index reading, or null with the reason in `errors`. Never
 *  throws and never rejects. Cached ten minutes (one minute after a
 *  failure); concurrent callers share one request. */
export async function readFearGreed(deps?: FearGreedDeps): Promise<FearGreedRead> {
  const guarded = (d: FearGreedDeps) =>
    readUncached(d).catch(
      (err: unknown): FearGreedRead => ({ reading: null, errors: [`Fear and Greed could not be read (${reason(err)}).`] })
    );
  if (deps) return guarded(deps);
  if (slot.value && Date.now() - slot.at < slot.ttl) return slot.value;
  slot.inflight ??= guarded({}).then((read) => {
    slot.value = read;
    slot.at = Date.now();
    slot.ttl = read.reading ? TTL_MS : FAIL_TTL_MS;
    slot.inflight = null;
    return read;
  });
  return slot.inflight;
}
