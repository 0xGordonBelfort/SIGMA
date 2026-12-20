import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

// Shared sliding-window rate limiter: one store for every instance when
// Upstash is configured, per-instance memory otherwise (see "Shared store").
//
// ── Why in-memory, and the caveat that is ALREADY LIVE ───────────
// CORRECTION 2026-08-28. This block used to open with "Sigma's beta
// runs as ONE dev-server process — there is no horizontal scaling,
// no serverless fan-out, one Node heap", and then described
// multi-instance as a FUTURE problem. That premise is false for the
// deployed app, and it was the whole justification for the design.
//
// Sigma ships to Vercel: vercel.json declares 13 crons, every route
// here declares runtime = "nodejs", and Vercel Node functions scale
// out to many concurrent instances, each with its OWN heap and its
// own copy of the Map below. So the caveat is not something to
// handle "when Sigma goes multi-instance" — it is the live
// behaviour of every deployed environment today.
//
// WHAT THAT ACTUALLY COSTS: a user's calls land on whichever
// instance the platform picks, so the effective cap is
// `max` x instance_count, and instances multiply precisely under the
// concurrent load an abuser generates — the cap loosens exactly when
// it is supposed to bite. For the social toggles this file mostly
// guards that is spam-shaped and cheap. For the two endpoints that
// spend real third-party money it is not:
//   /api/max/chat  and  /api/streams/[id]/max-stage-chat  both bill
//   Anthropic per call and both rely on a per-process window.
// Neither persists a row, so there is no /api/clips-style DB
// `count()` available to them without a new table.
//
// THE FIX IS A SHARED STORE, and it is not something this file can
// do alone: Redis INCR+EXPIRE or Upstash behind THIS SAME
// `rateLimit()` signature, so every call site stays untouched. That
// needs infrastructure to be provisioned. Until it is, treat these
// caps as best-effort-per-instance, NOT as a spend ceiling.
//
// (/api/clips is genuinely different and stays as it is: clips are
// persisted rows, so it counts them in the DB and is correct across
// instances already. It is the pattern to copy where a countable row
// exists, which for the two Max endpoints it does not.)
//
// ── Semantics ────────────────────────────────────────────────────
// Sliding window keyed by a caller-supplied string. Callers build
// the key so different actions get independent buckets, e.g.
// `post:create:${userId}` vs `like:${userId}`. At most `max` events
// per `windowMs`; the (max+1)th within the window is denied with the
// time until the OLDEST in-window event expires (`retryAfterMs`).
//
// For TOGGLE routes (like / repost / bookmark / follow) callers key
// by ACTION, not by net state: an unlike-then-relike consumes two
// slots in the same generous bucket. This bounds rapid flip-flop
// abuse without ever 429-ing an honest single toggle — the caps are
// deliberately far above any human tap rate.

interface Bucket {
  /** Ascending event timestamps (ms) still within some window. */
  stamps: number[];
  /** Newest timestamp — used for cheap whole-bucket eviction. */
  newest: number;
  /** The window this bucket was created with. The sweep must evict using
   *  the bucket's OWN window, not the caller's — see the sweep below. */
  windowMs: number;
}

const buckets = new Map<string, Bucket>();

// Hard cap on distinct keys held at once. The opportunistic sweep
// below keeps this near the active-user set in practice, but this is
// the backstop: if a burst of distinct keys outruns the sweep we
// evict the oldest-touched entries so the Map can never grow
// unbounded (memory-safety, not fairness — an evicted idle bucket
// just means that user starts a fresh window, which is harmless).
const MAX_KEYS = 50_000;

// ── Shared store (H5) ───────────────────────────────────────────
// When UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN are set, every
// instance counts in one store (Upstash Redis), so a cap no longer multiplies
// with the instance count. When they are missing, the in-memory limiter below
// is used (dev / tests) and a warning is logged ONCE. Which of the two an
// instance is doing shows in its log: that warning, or one line the first
// time the store answers. Those two names are the only switch. The client's
// own loader also accepts KV_REST_API_URL and KV_REST_API_TOKEN, the names a
// host's store integration sets. They are not read here: a store connected to
// the project for something else is never taken into use, and one pair's
// token is never sent to the other pair's URL.
//
// The shared window is the library's, and differs from the in-memory one in
// two ways:
//   • it is an approximation (the current fixed window plus a weighted share
//     of the previous one), not an exact log of timestamps, so `max` is
//     approximate where two windows meet;
//   • `retryAfterMs` is the time to the end of the current fixed window, not
//     to the expiry of the oldest event.
//
// A store that is slow, down or misconfigured must neither take the limited
// routes down nor hold each of them up: one call to it gets
// SHARED_STORE_TIMEOUT_MS, and on a timeout or an error that call is answered
// by the in-memory limiter instead. That is the per-instance cap this file
// had before the shared store, never no cap at all. Once
// SKIP_STORE_AFTER_UNANSWERED calls have gone unanswered (timed out, or failed
// on the network) since the store last answered one, the store is not asked
// at all for SKIP_STORE_MS, so an outage costs a few calls the timeout rather
// than every call; after that it is asked again, and one more unanswered call
// starts the next pause. An error the store answers with comes back at once,
// so it never starts a pause: the in-memory limiter answers that one call and
// the next call asks the store again. Failures are logged, at most one line
// per FAILURE_LOG_EVERY_MS. The DB-state guards remain the hard double-spend
// gates.

type LimitResult = { ok: true } | { ok: false; retryAfterMs: number };

/** The longest one call to the shared store may hold a request up. */
const SHARED_STORE_TIMEOUT_MS = 1_000;
/** The pause before the one second try at a request the store did not take. */
const SHARED_STORE_RETRY_AFTER_MS = 50;
/** At most one failure line per this long, per instance. */
const FAILURE_LOG_EVERY_MS = 10_000;
/** After this many calls in a row that the shared store left unanswered, stop asking it. */
const SKIP_STORE_AFTER_UNANSWERED = 3;
/** How long the shared store then goes unasked, per instance. */
const SKIP_STORE_MS = 10_000;

let redis: Redis | null | undefined;
let warned = false;
let failuresSinceLog = 0;
let lastFailureLogAt = 0;
let unansweredInARow = 0;
let skipStoreUntil = 0;
let answerLogged = false;
const limiters = new Map<string, Ratelimit>();
/** The store's URL and token as read, so that a failure line can leave them out. */
let storeValues: string[] = [];

/** Whether a URL has a user or a password in it (https://user:password@host). */
function urlCarriesCredentials(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.username !== "" || parsed.password !== "";
  } catch {
    // Not a URL at all: the client's own check refuses it, or fetch does.
    return false;
  }
}

function sharedRedis(): Redis | null {
  if (redis !== undefined) return redis;
  // Trimmed, like the other secrets this app reads: a space or a line break
  // pasted with a value is not part of it. Left in, it made the URL unusable
  // and went out with the token.
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!url || !token) {
    if (!warned) {
      warned = true;
      console.warn(
        "[rateLimit] UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN not set — " +
          "falling back to the per-instance in-memory limiter (NOT a shared cap)."
      );
    }
    redis = null;
    return redis;
  }
  // The token goes out as a header value, and fetch will not send one with a
  // line break inside it (the ends were trimmed above): it refuses the request
  // with an error that quotes the whole value. Such a token never reaches the
  // client. Logged once per instance; the value is not printed.
  if (/[\r\n]/.test(token)) {
    console.error(
      "[rateLimit] the store's REST token (UPSTASH_REDIS_REST_TOKEN) has a line break inside it and " +
        "cannot be sent: check that the whole value is on one line — " +
        "falling back to the per-instance in-memory limiter (NOT a shared cap)."
    );
    redis = null;
    return redis;
  }
  try {
    // A URL with a user or a password in it passes the client's own check, and
    // fetch then refuses every request to it with an error that quotes the
    // whole URL. It is refused here, along with the URLs the client refuses.
    if (urlCarriesCredentials(url)) throw new Error("the URL carries a user or a password");
    redis = new Redis({
      url,
      token,
      // Abort a request the store has not answered in time (retries included),
      // so a hung store cannot leave an open socket behind every limited call.
      signal: () => AbortSignal.timeout(SHARED_STORE_TIMEOUT_MS),
      // One second try, then give up and report what went wrong. The client's
      // default is five retries with a growing pause, which runs past
      // SHARED_STORE_TIMEOUT_MS: a store that refused the connection at once
      // still held the call for the whole timeout, and the log line named the
      // timeout instead of the refusal.
      retry: { retries: 1, backoff: () => SHARED_STORE_RETRY_AFTER_MS },
    });
    storeValues = [url, token];
  } catch {
    // The client throws on a URL that is not http(s). Without this, every
    // limited route would answer 500 for as long as the value stayed wrong.
    // Logged once per instance; neither value is printed.
    console.error(
      "[rateLimit] the store's REST URL (UPSTASH_REDIS_REST_URL) is not a usable https:// URL: " +
        "check it for quotes around the value, for a space inside it, for a user or a password in it, " +
        "and that it is the REST URL, not the rediss:// one — " +
        "falling back to the per-instance in-memory limiter (NOT a shared cap)."
    );
    redis = null;
  }
  return redis;
}

function limiterFor(r: Redis, max: number, windowMs: number): Ratelimit {
  const id = `${max}:${windowMs}`;
  let l = limiters.get(id);
  if (!l) {
    l = new Ratelimit({
      redis: r,
      limiter: Ratelimit.slidingWindow(max, `${windowMs} ms`),
      prefix: "sigma:rl",
      analytics: false,
      // The library's default is 5000 ms, and when its timer wins it answers
      // "allowed" with reason "timeout". rateLimit() treats that as a failure.
      timeout: SHARED_STORE_TIMEOUT_MS,
    });
    limiters.set(id, l);
  }
  return l;
}

/**
 * Whether a failed call means the shared store did not answer at all: the
 * request failed on the network (fetch throws a TypeError) or was cut off by
 * SHARED_STORE_TIMEOUT_MS. Anything else is an error the store answered with.
 */
function storeDidNotAnswer(why: unknown): boolean {
  if (why instanceof TypeError) return true;
  const name = typeof why === "object" && why !== null ? (why as { name?: unknown }).name : undefined;
  return name === "TimeoutError" || name === "AbortError";
}

/**
 * A failed call as text for the log: each error's name and message, down its
 * causes, with the store's URL and token taken out. The error itself is never
 * logged: fetch quotes back a URL or a header value it refuses to send, and
 * whatever answers at the store's address may repeat a token in its error.
 */
function describeFailure(why: unknown): string {
  try {
    const said: string[] = [];
    let at: unknown = why;
    for (let depth = 0; depth < 4; depth++) {
      if (!(at instanceof Error)) {
        // A cause that is not there ends the chain; anything else is said as it is.
        if (depth === 0 || (at !== undefined && at !== null)) said.push(String(at));
        break;
      }
      // Several addresses refused at once come as an error with a code and no message.
      const code = (at as { code?: unknown }).code;
      const words = at.message || (typeof code === "string" ? code : "");
      said.push(words ? `${at.name}: ${words}` : at.name);
      at = (at as { cause?: unknown }).cause;
    }
    let text = said.join("; cause: ");
    for (const value of storeValues) text = text.split(value).join("[not printed]");
    return text;
  } catch {
    return "an error that could not be put into words";
  }
}

/**
 * Count a failed call to the shared store and log it, at most once per
 * interval. A call the store left unanswered also counts towards the pause,
 * which starts (or is renewed) once enough of them have come in a row.
 */
function sharedStoreFailed(why: unknown, unanswered: boolean): void {
  failuresSinceLog += 1;
  const now = Date.now();
  if (unanswered) {
    unansweredInARow += 1;
    if (unansweredInARow >= SKIP_STORE_AFTER_UNANSWERED) skipStoreUntil = now + SKIP_STORE_MS;
  }
  if (now - lastFailureLogAt < FAILURE_LOG_EVERY_MS) return;
  console.error(
    `[rateLimit] Upstash call failed (${failuresSinceLog} since the last line); ` +
      "answering from the per-instance limiter:",
    describeFailure(why)
  );
  lastFailureLogAt = now;
  failuresSinceLog = 0;
}

/**
 * The shared store answered a call: the run of unanswered calls is over. The first
 * answer on an instance is logged, once, as the sign that its limits are
 * being counted in the store.
 */
function sharedStoreAnswered(): void {
  unansweredInARow = 0;
  if (answerLogged) return;
  answerLogged = true;
  console.info("[rateLimit] the shared store answered: limits are counted across instances.");
}

/**
 * Record one event against `key` and report whether it is allowed.
 * ASYNC since the Upstash swap — callers `await rateLimit(...)`. Same result
 * shape as before: `{ ok: true }` or `{ ok: false, retryAfterMs }`.
 */
export async function rateLimit(
  key: string,
  opts: { max: number; windowMs: number }
): Promise<LimitResult> {
  const r = sharedRedis();
  if (!r) return rateLimitInMemory(key, opts);
  // The store has just left several calls in a row unanswered: leave it alone for now.
  if (Date.now() < skipStoreUntil) return rateLimitInMemory(key, opts);
  try {
    const res = await limiterFor(r, opts.max, opts.windowMs).limit(key);
    if (res.reason !== "timeout") {
      // The store answered. ("cacheBlock" is the library repeating a denial
      // from its own memory without asking the store, so it proves nothing.)
      if (res.reason !== "cacheBlock") sharedStoreAnswered();
      if (res.success) return { ok: true };
      return { ok: false, retryAfterMs: Math.max(0, res.reset - Date.now()) };
    }
    sharedStoreFailed(`no answer within ${SHARED_STORE_TIMEOUT_MS} ms`, true);
  } catch (e) {
    sharedStoreFailed(e, storeDidNotAnswer(e));
  }
  return rateLimitInMemory(key, opts);
}

/** Test hook: forget the cached client so env changes take effect. */
export function __resetRateLimitForTests(): void {
  redis = undefined;
  warned = false;
  failuresSinceLog = 0;
  lastFailureLogAt = 0;
  unansweredInARow = 0;
  skipStoreUntil = 0;
  answerLogged = false;
  storeValues = [];
  limiters.clear();
  buckets.clear();
}

/**
 * The previous in-memory sliding window, kept as the fallback: used when the
 * Upstash env is missing, for any call the shared store fails to answer, and
 * for every call while the store is being left alone after going unanswered.
 * `{ ok: true }` records the event; a denial records nothing.
 */
export function rateLimitInMemory(
  key: string,
  opts: { max: number; windowMs: number }
): LimitResult {
  const { max, windowMs } = opts;
  const now = Date.now();

  // ── Opportunistic sweep ──────────────────────────────────────
  // Evict buckets whose NEWEST event is already older than this
  // window: they cannot hold any fresh entry, so dropping them is
  // lossless. Cheap at beta scale (a handful of active users) and
  // keeps memory ~= active set. Mirrors the max/chat limiter's
  // eviction. Uses this call's windowMs as the yardstick — fine
  // because all social windows are within an order of magnitude.
  if (buckets.size > 64) {
    for (const [k, b] of buckets) {
      // Evict on the BUCKET's window, not this call's. Sweeping with the
      // caller's windowMs meant a 60s-window route could delete a 10-minute
      // bucket whose newest event was only 2 minutes old — silently handing
      // that key a fresh quota and defeating the longer limit (the bounty
      // create cap, the launch-metadata cap, the vanity-mint cap).
      if (now - b.newest >= b.windowMs) buckets.delete(k);
    }
  }

  // ── Backstop: hard size cap ──────────────────────────────────
  // If we're still over MAX_KEYS after the sweep (pathological
  // distinct-key burst), drop oldest-touched entries until under.
  if (buckets.size >= MAX_KEYS) {
    const victims = [...buckets.entries()]
      .sort((a, b) => a[1].newest - b[1].newest)
      .slice(0, buckets.size - MAX_KEYS + 1);
    for (const [k] of victims) buckets.delete(k);
  }

  // ── Sliding window ───────────────────────────────────────────
  const existing = buckets.get(key);
  const fresh = existing
    ? existing.stamps.filter((t) => now - t < windowMs)
    : [];

  if (fresh.length >= max) {
    // Denied. retryAfterMs = time until the oldest in-window event
    // ages out, freeing one slot. Don't record — a denied attempt
    // shouldn't push the window forward.
    const oldest = fresh[0];
    return { ok: false, retryAfterMs: Math.max(0, windowMs - (now - oldest)) };
  }

  fresh.push(now);
  buckets.set(key, { stamps: fresh, newest: now, windowMs });
  return { ok: true };
}

/**
 * House 429 body for a rate-limit denial, matching the shape the
 * existing routes emit (`{ error: "RATE_LIMITED", retryAfterMs }`).
 * Adds `retryAfterSeconds` (ceil) for clients/UI that prefer whole
 * seconds. Pass the `retryAfterMs` from a denied `rateLimit()`.
 *
 * Usage:
 *   const gate = await rateLimit(`like:${me.id}`, { max: 120, windowMs: 60_000 });
 *   if (!gate.ok) return rateLimited(gate.retryAfterMs);
 */
export function rateLimited(retryAfterMs: number): Response {
  const retryAfterSeconds = Math.ceil(retryAfterMs / 1000);
  return new Response(
    JSON.stringify({ error: "RATE_LIMITED", retryAfterMs, retryAfterSeconds }),
    {
      status: 429,
      headers: {
        "content-type": "application/json",
        // Standard hint for well-behaved clients / proxies.
        "retry-after": String(retryAfterSeconds),
      },
    }
  );
}

/**
 * Per-action caps for the social write routes, centralized so the
 * policy is readable in one place and call sites stay one-liners.
 * Beta-generous — far above human tap rates; these bound spam /
 * runaway clients, not real usage. Tune here, not at call sites.
 */
export const SOCIAL_LIMITS = {
  /** Durable post/quote creation. */
  postCreate: { max: 20, windowMs: 10 * 60_000 },
  /** Durable post edit (PATCH body edit within the edit window). */
  postEdit: { max: 40, windowMs: 10 * 60_000 },
  /** Durable comment/reply creation. */
  comment: { max: 40, windowMs: 10 * 60_000 },
  /** Like/reaction toggle (POST upsert + DELETE clear share a bucket). */
  like: { max: 120, windowMs: 60_000 },
  /** Repost toggle. */
  repost: { max: 60, windowMs: 60_000 },
  /** Bookmark toggle. */
  bookmark: { max: 120, windowMs: 60_000 },
  /** Follow/unfollow toggle. */
  follow: { max: 60, windowMs: 60_000 },
  /** Block/unblock toggle (POST upsert + DELETE clear share a bucket). */
  block: { max: 60, windowMs: 60_000 },
  /** DM send. Each message fans out a Notification row + realtime
   *  broadcast per recipient, so this is a durable write like a post —
   *  generous enough for a fast back-and-forth, closed to floods. */
  dm: { max: 60, windowMs: 60_000 },
  /** Conversation create (1:1 or a group of up to 20). */
  convoCreate: { max: 20, windowMs: 10 * 60_000 },
} as const;

// ── The shared store (multi-instance) ────────────────────────────
// In place: see "Shared store" above. `rateLimit()` is async because of
// it, so every call site must `await` it. An un-awaited call hands back a
// Promise, whose `.ok` is undefined: the route would then answer 429 to
// every request.
