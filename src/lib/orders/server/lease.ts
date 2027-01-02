// Spot orders: the lease that lets ONE run of the watcher's job look at a
// time. A row in the existing WatcherLease table (name, holder, expiresAt),
// with the semantics of the long-lived watchers (scripts/intent-watcher.ts,
// scripts/usdc-deposit-watcher.ts), because the reasons are the same:
//
//   - A row, not a session lock. The database is reached through a pooler, so
//     a session lock lands on a pooled connection and outlives the request
//     that took it. A row is plain state: it is taken, renewed and given back
//     by ordinary writes, and a holder that died is replaced when its time is
//     up, with nobody having to notice.
//   - Taking it is ONE statement whose WHERE is judged against the committed
//     row, so two runs that start together cannot both win.
//   - Only the holder renews or gives back. A run that was slow for longer
//     than the lease lasts finds, at its next renewal, that the row is no
//     longer its own, and stops (sweepLoop.ts, rule 6).
//
// The name comes from sweepLeaseName (sweepLoop.ts): one per network scope,
// so two deployments on different networks each run their own watcher and two
// instances of one deployment never overlap. The holder is a random id made
// for one run of the job.

import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

const RENEW_ATTEMPTS = 3;
const RENEW_RETRY_MS = 500;

/**
 * Take the lease if nobody holds it or its time is up. False: another run
 * holds it. THROWS when the database could not be asked: "could not ask" is
 * not "someone else has it", and the job that calls this must fail loudly
 * then, not report a quiet skip (see the warning in src/lib/pgProbe.ts).
 */
export async function acquire(name: string, holder: string, ttlMs: number): Promise<boolean> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMs);

  const taken = await prisma.watcherLease.updateMany({
    where: { name, expiresAt: { lt: now } },
    data: { holder, expiresAt },
  });
  if (taken.count > 0) return true;

  // No row yet, or one that is still held. Creating it settles which: a row
  // that exists refuses the insert on its primary key.
  try {
    await prisma.watcherLease.create({ data: { name, holder, expiresAt } });
    return true;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return false;
    throw e;
  }
}

/**
 * Push the lease's end out by `ttlMs`. False ONLY when no row was renewed:
 * the lease is someone else's now. A DROPPED CONNECTION IS NOT A LOST LEASE:
 * the pooler closes idle connections and the next query reconnects, so an
 * error here is retried, and if it still cannot be asked the answer is "not
 * known to be lost". The lease was good for its whole length when it was last
 * written, which is longer than one run of the job; and if the database is
 * really gone, the look that follows fails by itself.
 */
export async function renew(name: string, holder: string, ttlMs: number): Promise<boolean> {
  for (let attempt = 1; attempt <= RENEW_ATTEMPTS; attempt++) {
    try {
      const renewed = await prisma.watcherLease.updateMany({
        where: { name, holder },
        data: { expiresAt: new Date(Date.now() + ttlMs) },
      });
      return renewed.count > 0;
    } catch {
      if (attempt < RENEW_ATTEMPTS) await new Promise((r) => setTimeout(r, RENEW_RETRY_MS * attempt));
    }
  }
  return true;
}

/** How the row below says that a look was cut short, and after which order. */
const STOPPED_AFTER = "after:";

/**
 * Write down that the watcher has just finished a look. A second row in the
 * same table, under a name of its own (sweepLoop.ts `lookedName`): nobody
 * holds it, its `expiresAt` is simply the time of the look, and its `holder`
 * says where a look that was cut short stopped.
 */
export async function markLooked(name: string, next: string | null): Promise<void> {
  const expiresAt = new Date();
  const holder = next === null ? "looked" : `${STOPPED_AFTER}${next}`;
  await prisma.watcherLease.upsert({
    where: { name },
    create: { name, holder, expiresAt },
    update: { holder, expiresAt },
  });
}

/** Where the last look stopped, or null when it went through every order (or
 *  none was ever made). Throws when the database cannot be asked. */
export async function lookStoppedAt(name: string): Promise<string | null> {
  const row = await prisma.watcherLease.findUnique({ where: { name }, select: { holder: true } });
  return row?.holder.startsWith(STOPPED_AFTER) ? row.holder.slice(STOPPED_AFTER.length) : null;
}

/** When the watcher last finished a look, or null when it never has. Throws
 *  when the database cannot be asked. */
export async function lastLooked(name: string): Promise<number | null> {
  const row = await prisma.watcherLease.findUnique({ where: { name }, select: { expiresAt: true } });
  return row ? row.expiresAt.getTime() : null;
}

/**
 * Give the lease back, so the next minute's run does not wait out its time.
 * Only the holder's own row: a lease another run has since taken is left
 * alone. Best effort: if this fails the lease simply ends when its time is up.
 */
export async function release(name: string, holder: string): Promise<void> {
  await prisma.watcherLease
    .updateMany({ where: { name, holder }, data: { expiresAt: new Date(0) } })
    .catch(() => {});
}
