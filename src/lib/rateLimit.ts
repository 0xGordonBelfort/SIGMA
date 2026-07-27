// Shared in-memory sliding-window rate limiter.
//
// ── Why in-memory (and the single-process caveat) ────────────────
// Sigma's beta runs as ONE dev-server process on devnet — there is
// no horizontal scaling, no serverless fan-out, one Node heap. So a
// plain in-process Map is a correct, zero-dependency limiter here:
// every request for a given user hits the same bucket. This mirrors
// the two limiters already in the codebase — /api/max/chat and
// /api/streams/[id]/max-stage-chat — both of which chose in-memory
// sliding windows for exactly this reason. (/api/clips instead uses
// a DB `count()` because clips are persisted rows it can count; the
// social toggles here are not something we want to add a table just
// to count, so the in-memory window is the right tool.)
//
// LIMITATION: state is per-process and resets on cold start. A
// multi-instance / serverless deployment would let a user's calls
// land on different processes, each with its own window, multiplying
// the effective cap by the instance count. When Sigma goes
// multi-instance, swap the Map for a shared store (Redis
// INCR+EXPIRE, or Upstash) behind THIS SAME `rateLimit()` signature
// — every call site stays untouched. See `swap for a shared store`
// note at the bottom.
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

/**
 * Record one event against `key` and report whether it is allowed.
 *
 * @param key     Caller-namespaced bucket id, e.g. `like:${userId}`.
 * @param opts.max       Max events permitted per window.
 * @param opts.windowMs  Sliding-window length in ms.
 * @returns `{ ok: true }` when allowed (the event IS recorded), or
 *          `{ ok: false, retryAfterMs }` when denied (nothing
 *          recorded — a denied call doesn't extend the window).
 */
export function rateLimit(
  key: string,
  opts: { max: number; windowMs: number }
): { ok: true } | { ok: false; retryAfterMs: number } {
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
 *   const gate = rateLimit(`like:${me.id}`, { max: 120, windowMs: 60_000 });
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

// ── Swapping for a shared store (multi-instance) ─────────────────
// Replace the body of `rateLimit()` with a Redis call and keep the
// signature identical so no call site changes:
//   const n = await redis.incr(key);
//   if (n === 1) await redis.pexpire(key, windowMs);   // fixed window
//   return n > max ? { ok:false, retryAfterMs: await redis.pttl(key) }
//                  : { ok:true };
// (A fixed window is simpler in Redis; for a true sliding window use
// a sorted-set of timestamps with ZREMRANGEBYSCORE + ZCARD.) The
// call sites and `rateLimited()` helper stay exactly as they are.
