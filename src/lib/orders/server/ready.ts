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
// A third file, prisma/sql/2026-12-29-spot-order-permits.sql, is for orders that
// fill by themselves and for nothing else. Without it everything works as it does
// with that switched off (`fillsReady`).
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
import { PERMIT_TABLES } from "./permitStore";
import { SPOT_ORDER_TABLE } from "./prismaStore";
import { autofillSwitch } from "./switches";

/** The bell's type for news of an order (NotificationType.SPOT_ORDER). */
const BELL_TYPE = "SPOT_ORDER";

/** How long an answer of "not there" is believed before the database is asked
 *  again. */
const ASK_AGAIN_MS = 30_000;

// Seen once, both are there for good: this database is only ever added to. A
// yes is kept for the life of the process and costs no further query.
let seen = false;
/** ... and so are the two tables of orders that fill by themselves. */
let fillsSeen = false;
let askedAt: number | null = null;
/** The question while it is being asked. Everybody who comes meanwhile gets
 *  its answer: a fresh process gets several requests at once, and "not there"
 *  to all but the first would hide the owner's orders from their own page. */
let asking: Promise<boolean> | null = null;

/** One read-only look at the catalog. Throws when it cannot be made. */
async function look(): Promise<boolean> {
  const rows = await prisma.$queryRaw<{ ready: boolean; fills: boolean }[]>`
    SELECT (
      EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ${SPOT_ORDER_TABLE})
      AND EXISTS (
        SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
         WHERE t.typname = 'NotificationType' AND e.enumlabel = ${BELL_TYPE}
      )
    ) AS "ready", (
      EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ${PERMIT_TABLES[0]})
      AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ${PERMIT_TABLES[1]})
    ) AS "fills"`;
  if (rows[0]?.ready === true) seen = true;
  if (rows[0]?.fills === true) fillsSeen = true;
  return rows[0]?.ready === true;
}

/** May an order fill by itself, as far as the database goes? As it was last seen
 *  (by either of the two below, one of which every caller has asked by then). */
export const fillsReady = (): boolean => seen && fillsSeen;

export async function ordersReady(): Promise<boolean> {
  // (With the switch on, the two tables that it needs are asked for until they are
  // there as well.)
  if (seen && (fillsSeen || !autofillSwitch().on)) return true;
  // A no is asked again at most once in ASK_AGAIN_MS: a running instance
  // notices within that time that the SQL has been applied, and one small
  // query per instance in it is all that it costs until then.
  if (asking) return asking;
  const now = Date.now();
  if (askedAt !== null && now - askedAt < ASK_AGAIN_MS && now >= askedAt) return seen;
  asking = (async () => {
    try {
      await look();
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
  return look();
}
