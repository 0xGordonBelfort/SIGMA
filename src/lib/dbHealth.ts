// Database liveness for /api/build-info: "can the build I'm looking at reach
// its database?"
//
// WHY IT EXISTS. From 2026-11-25 17:12Z sigma-beta production's DATABASE_URL
// was not a postgresql:// URL, so every signed-in page and DB-backed API route
// threw PrismaClientInitializationError for about 48 hours. Nobody noticed:
// the post-deploy check is `curl /api/build-info`, nothing in that route
// touched the database, and it kept answering healthy. build-info now carries
// a `db` reading taken here.
//
// The route is public and unauthenticated, so a reading has three properties:
//
//   1. BOUNDED. It settles within DB_PROBE_BOUND_MS whatever the database
//      does. A dead one answers "error" as fast as Prisma fails; a hung one
//      answers "timeout" at the bound. No response waits longer than that.
//   2. CACHED, failures included. One reading per instance per
//      DB_HEALTH_TTL_MS. The board caches (callouts, points) drop a failed
//      read so the next request retries; doing that here would make every
//      request during an outage a fresh probe, hammering the pool exactly
//      when it is weakest.
//   3. ONE QUERY IN FLIGHT. Concurrent requests share the reading being taken,
//      and a SELECT 1 that outlived its bound is never joined by a second one:
//      while it is still unanswered, the next reading is "timeout" without
//      asking again.
//
// A reading is one of the three literals in DbHealth and nothing else: never
// the error, its message, the connection URL or any env value.
//
// Pure on purpose (no Prisma import, no server-only): the route passes the
// query in, and scripts/verify-cron-db-honesty.ts §5 drives this module
// against a dead database and a hung one.

export type DbHealth = "ok" | "error" | "timeout";

/** How long one reading may take before it is "timeout". */
export const DB_PROBE_BOUND_MS = 3_000;

/** How long a reading is reused for, per process: an outage or a recovery
 *  can take about this long to show. */
export const DB_HEALTH_TTL_MS = 20_000;

/** `work`'s result if it settles within `ms`, otherwise `fallback`. The timer
 *  is cleared either way, so a fast answer leaves nothing scheduled. A late
 *  rejection of `work` is absorbed by the race and never surfaces. */
export async function within<T, F>(
  work: PromiseLike<T>,
  ms: number,
  fallback: F
): Promise<T | F> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<F>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  try {
    return await Promise.race([work, expired]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A cached, bounded liveness check over `query` (the route passes
 * `() => prisma.$queryRaw\`SELECT 1\``). Build ONE per process, at module
 * scope: the cache and the in-flight guard live in this closure.
 *
 * The returned function never rejects.
 */
export function createDbHealthCheck(
  query: () => PromiseLike<unknown>,
  {
    boundMs = DB_PROBE_BOUND_MS,
    ttlMs = DB_HEALTH_TTL_MS,
  }: { boundMs?: number; ttlMs?: number } = {}
): () => Promise<DbHealth> {
  let last: { value: DbHealth; at: number } | null = null;
  let reading: Promise<DbHealth> | null = null;
  // The last SELECT 1 has not settled yet. It can outlive its bound by as long
  // as Prisma takes to give up (connect and pool timeouts run to 5-10 s).
  let unanswered = false;

  const take = (): Promise<DbHealth> => {
    // Still waiting on the last one: that silence IS the reading. A second
    // query would only queue behind the first.
    if (unanswered) return Promise.resolve("timeout");
    unanswered = true;
    const answered = Promise.resolve()
      .then(() => query())
      .then(
        () => "ok" as const,
        () => "error" as const
      )
      .finally(() => {
        unanswered = false;
      });
    return within(answered, boundMs, "timeout" as const);
  };

  return () => {
    if (last && Date.now() - last.at < ttlMs) return Promise.resolve(last.value);
    if (!reading) {
      reading = take().then((value) => {
        last = { value, at: Date.now() };
        reading = null;
        return value;
      });
    }
    return reading;
  };
}
