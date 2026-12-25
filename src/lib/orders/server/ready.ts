// Spot orders: have the two SQL files been applied? They are applied by hand,
// after the code that needs them is already deployed, so every entry point
// asks first and says "not available yet" instead of failing.
//
// ── ⚠️ BOTH, NOT ONE ──
// The first file makes the tables; the second adds the bell's new type. With
// only the first, orders can be placed and watched and can never become ready:
// the write that makes one ready also writes its bell row, and both roll back
// together. Every stop would look armed and none could ever ring. So the
// system is not ready until the tables AND the bell's type are there.
//
// Two askers, because the two callers need opposite things from a database
// that cannot be reached (read the warning in src/lib/pgProbe.ts):
//
//   ordersReady()        for the owner's routes. Never throws. "Not applied"
//                        and "could not be asked" both answer false, and the
//                        route answers 503.
//   ordersReadyStrict()  for the watcher's job. THROWS when the database
//                        cannot be asked. A job that answered "nothing to do"
//                        while the database was down would read as healthy to
//                        everything that watches its status, for as long as
//                        the outage lasted.

import "server-only";
import { prisma } from "@/lib/prisma";
import { SPOT_ORDER_TABLE } from "./prismaStore";

/** The bell's type for news of an order (NotificationType.SPOT_ORDER). */
const BELL_TYPE = "SPOT_ORDER";

/** How long an answer of "not there" is believed before the database is asked
 *  again. */
const ASK_AGAIN_MS = 30_000;

// Seen once, both are there for good: this database is only ever added to. A
// yes is kept for the life of the process and costs no further query.
let seen = false;
let askedAt: number | null = null;
/** The question while it is being asked. Everybody who comes meanwhile gets
 *  its answer: a fresh process gets several requests at once, and "not there"
 *  to all but the first would hide the owner's orders from their own page. */
let asking: Promise<boolean> | null = null;

/** One read-only look at the catalog. Throws when it cannot be made. */
async function bothApplied(): Promise<boolean> {
  const rows = await prisma.$queryRaw<{ ready: boolean }[]>`
    SELECT (
      EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ${SPOT_ORDER_TABLE})
      AND EXISTS (
        SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
         WHERE t.typname = 'NotificationType' AND e.enumlabel = ${BELL_TYPE}
      )
    ) AS "ready"`;
  return rows[0]?.ready === true;
}

export async function ordersReady(): Promise<boolean> {
  if (seen) return true;
  // A no is asked again at most once in ASK_AGAIN_MS: a running instance
  // notices within that time that the SQL has been applied, and one small
  // query per instance in it is all that it costs until then.
  if (asking) return asking;
  const now = Date.now();
  if (askedAt !== null && now - askedAt < ASK_AGAIN_MS && now >= askedAt) return false;
  asking = (async () => {
    try {
      if (await bothApplied()) seen = true;
      askedAt = Date.now();
    } catch {
      // Could not be asked. That is not a no: the next request asks again.
      askedAt = null;
    } finally {
      asking = null;
    }
    return seen;
  })();
  return asking;
}

export async function ordersReadyStrict(): Promise<boolean> {
  const applied = await bothApplied();
  if (applied) seen = true;
  return applied;
}
