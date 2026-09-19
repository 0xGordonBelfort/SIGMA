import "server-only";

// Postgres schema probe — the SURVIVOR of the badge-billing migration
// bridge (2026-07-19 cleanup). The raw-SQL data accessors and per-call
// column/enum probes are gone (native Prisma access now); this single
// cached table probe remains as legitimate runtime defense: it backs
// creatorSubsMigrated(), which keeps the creator-subs WRITE entry
// points answering an honest 503 NOT_MIGRATED on a fresh environment
// whose database hasn't been pushed yet, instead of 500ing.
import { prisma } from "@/lib/prisma";

const cache = new Map<string, Promise<boolean>>();

/** Does a table exist in the public schema? Cached per process —
 *  restart long-running servers after migrating a fresh environment.
 *  Only a SUCCESSFUL probe is cached: "query threw" (connection blip,
 *  pool exhaustion, timeout) is not "table absent", so a failed probe
 *  evicts itself and the next call re-probes — otherwise one transient
 *  DB error would freeze every creator-subs write at 503 NOT_MIGRATED
 *  until restart. Mirrors lib/max/platform-data.ts's failed-promise
 *  eviction. */
export function pgTableExistsStrict(table: string): Promise<boolean> {
  // Deliberately NOT cached and NOT caught. See the warning below.
  return prisma
    .$queryRawUnsafe<{ exists: boolean }[]>(
      `SELECT EXISTS (
           SELECT 1 FROM information_schema.tables
           WHERE table_name = $1
         ) AS "exists"`,
      table
    )
    .then((rows) => !!rows[0]?.exists);
}

/** ⚠️ THIS SWALLOWS. `false` means EITHER "table absent" OR "database
 *  unreachable" — the caller cannot tell which, and that ambiguity caused a
 *  two-day outage to go unalerted.
 *
 *  The docblock below already notes that "query threw" is not "table absent",
 *  and it handles that correctly FOR CACHING (a failed probe evicts itself so
 *  the next call re-probes). But the boolean handed back is identical in both
 *  cases. /api/creator-subs/cron/renewals branched on it and answered
 *  `200 {skipped:"NOT_MIGRATED"}` for two days while the database was
 *  unreachable, so every status-code monitor read that cron as healthy.
 *
 *  Use this where a fresh, un-pushed environment should degrade to 503 and a
 *  transient blip should not be fatal — i.e. the creator-subs WRITE routes.
 *  Use `pgTableExistsStrict` (above) anywhere the difference matters, such as
 *  any scheduled job whose status code is someone's alerting signal. */
export function pgTableExists(table: string): Promise<boolean> {
  let hit = cache.get(table);
  if (!hit) {
    hit = prisma
      .$queryRawUnsafe<{ exists: boolean }[]>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.tables
           WHERE table_name = $1
         ) AS "exists"`,
        table
      )
      .then((rows) => !!rows[0]?.exists)
      .catch(() => {
        cache.delete(table);
        return false;
      });
    cache.set(table, hit);
  }
  return hit;
}
