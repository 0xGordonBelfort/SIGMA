import "server-only";

// Postgres schema probes for the raw-SQL migration bridge (badge-billing
// phases 1–3). The shared Prisma client is intentionally stale and the
// database may not have the new tables/columns/enum values yet (the
// coordinated migration runs from the primary checkout —
// docs/badge-system-migration.md), so bridge code probes what exists and
// no-ops/nulls out gracefully instead of 500ing. Results are cached per
// process; restart long-running servers after migrating.
//
// ⚠️ TODO(badge-migration): delete this module together with the raw-SQL
// bridges once the migration + client regeneration have landed.
import { prisma } from "@/lib/prisma";

const cache = new Map<string, Promise<boolean>>();

function cached(key: string, probe: () => Promise<boolean>): Promise<boolean> {
  let hit = cache.get(key);
  if (!hit) {
    hit = probe().catch(() => false);
    cache.set(key, hit);
  }
  return hit;
}

/** Does a table exist in the public schema? */
export function pgTableExists(table: string): Promise<boolean> {
  return cached(`t:${table}`, async () => {
    const rows = await prisma.$queryRawUnsafe<{ exists: boolean }[]>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.tables
         WHERE table_name = $1
       ) AS "exists"`,
      table
    );
    return !!rows[0]?.exists;
  });
}

/** Does a column exist on a table? */
export function pgColumnExists(table: string, column: string): Promise<boolean> {
  return cached(`c:${table}.${column}`, async () => {
    const rows = await prisma.$queryRawUnsafe<{ exists: boolean }[]>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_name = $1 AND column_name = $2
       ) AS "exists"`,
      table,
      column
    );
    return !!rows[0]?.exists;
  });
}

/** Does an enum type carry a given label yet? (e.g. SubscriptionKind
 *  gaining ORG in the consolidated migration.) */
export function pgEnumValueExists(
  enumType: string,
  label: string
): Promise<boolean> {
  return cached(`e:${enumType}.${label}`, async () => {
    const rows = await prisma.$queryRawUnsafe<{ exists: boolean }[]>(
      `SELECT EXISTS (
         SELECT 1 FROM pg_type t
         JOIN pg_enum e ON e.enumtypid = t.oid
         WHERE t.typname = $1 AND e.enumlabel = $2
       ) AS "exists"`,
      enumType,
      label
    );
    return !!rows[0]?.exists;
  });
}
