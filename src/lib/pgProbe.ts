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
 *  restart long-running servers after migrating a fresh environment. */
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
      .catch(() => false);
    cache.set(table, hit);
  }
  return hit;
}
