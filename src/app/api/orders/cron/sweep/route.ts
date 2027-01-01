// GET|POST /api/orders/cron/sweep — the watcher. Every minute (vercel.json),
// and for as long as there are live orders it looks every SWEEP_EVERY_MS
// until the minute is nearly up, so an order is looked at about four times a
// minute by a job that is only started once.
//
// A look is the service's `sweep` (src/lib/orders/service.ts): judge every
// waiting and ready order against a fresh price, and bring every slide in
// flight to its end. Reaching a level tells the owner, who fills the order; or,
// where its owner has allowed that and it is switched on, the same look makes the
// trade (src/lib/orders/hand/hand.ts). THIS ROUTE HOLDS NO KEY AND SIGNS NOTHING,
// and no other route begins a trade.
//
// Auth is the cron's own (a bearer token, or a signed-in admin running it by
// hand). There is no owner's session here and no owner's data in any answer:
// counts only.
//
// ── WHAT IT ANSWERS, AND WHY EACH IS WHAT IT IS ──
//   401 { error: "UNAUTHORIZED" }           not the cron and not an admin.
//   500 { error: "SWEEP_FAILED" }           the database could not be asked,
//       a look threw, or the run had no time left to look even once.
//       ⚠️ A JOB THAT CANNOT REACH THE DATABASE MUST NOT ANSWER 2xx
//       (src/lib/pgProbe.ts): a quiet "nothing to do" during an outage reads
//       as healthy to everything that watches this job's status. The lease
//       is given back first; the next minute's run picks up.
//   500 { error: "SWEEP_BLIND", passes, totals }  there were orders to judge
//       and not one price could be read (the chain's node or the dollar rate
//       does not answer). Nothing was watched.
//   200 { ok, skipped: "NOT_READY" }        the database answered, and the
//       orders table is not there yet. Truly nothing to do.
//   200 { ok, skipped: "ANOTHER_RUN" }      another run held the lease for this
//       one's whole minute: two never look together. With `passes` and `totals` when this run lost
//       the lease part-way (it was slower than the lease lasts) and stopped.
//   200 { ok, paused: true, passes, totals } the watcher is switched off.
//       THE LOOK STILL HAPPENS, ONCE: it judges nothing and reads no price,
//       and it settles the slides already made, so a pause never leaves an
//       order filling. This route does not read the switch to decide whether
//       to look; the service decides what a paused look does.
//   200 { ok, passes, totals }              it looked `passes` times.
//
// One run at a time, per network: the lease (src/lib/orders/server/lease.ts).
// The loop and its rules, including when a look may still start and what
// ends a run: src/lib/orders/server/sweepLoop.ts.

import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/cronAuth";
import {
  SWEEP_EVERY_MS,
  SWEEP_JITTER_MS,
  SWEEP_LEASE_RETRY_MS,
  SWEEP_LEASE_TTL_MS,
  SWEEP_LEASE_WAIT_MS,
  SWEEP_MARGIN_MS,
  SWEEP_RUN_MS,
} from "@/lib/orders/constants";
import { networkScope } from "@/lib/orders/server/assets";
import { acquire, lookStoppedAt, markLooked, release, renew } from "@/lib/orders/server/lease";
import { ordersReadyStrict } from "@/lib/orders/server/ready";
import { fillsKnown, fillsNot, getOrderService } from "@/lib/orders/server/runtime";
import { orderSwitches } from "@/lib/orders/server/switches";
import { lookedName, runSweepLoop, sawNothing, sweepLeaseName, waitForLease, type SweepRun } from "@/lib/orders/server/sweepLoop";
import { NO_STORE, errorLine } from "../../_shape";

export const dynamic = "force-dynamic";
// Uses node:crypto and the database client: the Node runtime, never edge.
export const runtime = "nodejs";
// The platform ends the function here, mid-statement if it must. The loop is
// handed this figure less a margin and starts no look that would not be over
// by then.
export const maxDuration = 60;

function json(body: Record<string, unknown>, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

/** The loop's clock: milliseconds on a clock that only runs forward. The loop
 *  asks how long a look took and how much of the limit is left, and the time
 *  of day can be set back under a running process. */
const elapsed = (): number => performance.now();

/** One line when a run did something, or ended in a way worth knowing. Counts
 *  only. A run that looked and changed nothing says nothing. */
function note(run: SweepRun): void {
  const t = run.totals;
  // A look that ran out of time, or of the orders one look may go through,
  // left some for the next. That is said every time, and loudly: orders are
  // then being looked at less often than their owners are told.
  if (t.capped > 0) {
    console.error(`[orders/cron/sweep] TOO MANY LIVE ORDERS FOR ONE LOOK: ${t.capped} of ${run.passes} looks could not go through them all`);
  }
  // Orders that could not be judged are always said, and so is a slide whose
  // proof had to wait: a run that saw nothing must not be a quiet one.
  const worth =
    t.triggered + t.rearmed + t.expired + t.filled + t.released + t.failed + t.sent + t.handedBack + t.errors + t.blind + t.deferred;
  if (worth === 0 && run.stopped !== "lease-lost") return;
  const line =
    `[orders/cron/sweep] passes=${run.passes} stopped=${run.stopped} scanned=${t.scanned} priced=${t.priced} ` +
    `blind=${t.blind} unread=${t.unread} triggered=${t.triggered} rearmed=${t.rearmed} expired=${t.expired} ` +
    `sent=${t.sent} handedBack=${t.handedBack} filled=${t.filled} released=${t.released} failed=${t.failed} deferred=${t.deferred} errors=${t.errors}` +
    (run.because === null ? "" : ` first handed back: ${errorLine(run.because)}`) +
    (run.trouble === null ? "" : ` first error: ${errorLine(run.trouble)}`);
  if (run.stopped === "lease-lost" || t.errors > 0 || t.unread > 0) console.warn(line);
  else console.log(line);
}

async function handle(req: Request): Promise<Response> {
  // Taken first: the platform's limit runs from here, so the loop's does too.
  const startedAt = elapsed();
  try {
    if (!(await isCronAuthorized(req))) return json({ error: "UNAUTHORIZED" }, 401);

    // Throws when the database cannot be asked: the 500 below, never a skip.
    if (!(await ordersReadyStrict())) return json({ ok: true, skipped: "NOT_READY" });

    const service = getOrderService();
    const scope = networkScope();
    const lease = sweepLeaseName(scope);
    const holder = randomUUID();
    // Another run may still be finishing: this one waits for it, for part of
    // its own minute (sweepLoop.ts waitForLease). `takenAt` is when the asking
    // that succeeded began, so the lease is never thought to last longer than
    // it does.
    const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    let takenAt = 0;
    const took = await waitForLease(
      {
        now: elapsed,
        sleep,
        acquire: () => {
          takenAt = Date.now();
          return acquire(lease, holder, SWEEP_LEASE_TTL_MS);
        },
      },
      { startedAt, retryMs: SWEEP_LEASE_RETRY_MS, untilMs: SWEEP_LEASE_WAIT_MS }
    );
    if (!took) {
      // Another run held it for this one's whole minute: it is looking, or it
      // was cut off holding it and the lease has not run out. Said, because
      // the second of those means that orders went unwatched.
      console.warn("[orders/cron/sweep] skipped: another run held the lease throughout");
      return json({ ok: true, skipped: "ANOTHER_RUN" });
    }

    // The lease ends one length after it was TAKEN, whatever is renewed in
    // between. A renewal is how a slow run finds out it has been replaced
    // (sweepLoop.ts, rule 6); it must not also push the end further out, or a
    // run the platform cut off at its limit would leave the lease held for
    // two more minutes and two more runs would go unwatched. This way it is
    // at most one.
    const leaseEndsAt = takenAt + SWEEP_LEASE_TTL_MS;
    const leaseLeftMs = () => Math.max(1_000, leaseEndsAt - Date.now());

    // Orders were to fill by themselves, and something for that is missing: said
    // each time, or a switch that does nothing would look like one that works.
    await fillsKnown();
    const not = fillsNot();
    if (not !== null) console.warn(`[orders/cron/sweep] no order fills by itself: ${not}`);

    // From here the lease is this run's, and the loop gives it back whatever
    // happens (sweepLoop.ts, rule 8).
    const run = await runSweepLoop(
      {
        now: elapsed,
        sleep,
        watching: () => orderSwitches().watching,
        renew: () => renew(lease, holder, leaseLeftMs()),
        from: () => lookStoppedAt(lookedName(scope)),
        sweep: (withinMs, after) => service.sweep({ withinMs, after }),
        jitter: () => (Math.random() * 2 - 1) * SWEEP_JITTER_MS,
        looked: (next) => markLooked(lookedName(scope), next),
        release: () => release(lease, holder),
      },
      {
        startedAt,
        everyMs: SWEEP_EVERY_MS,
        runMs: SWEEP_RUN_MS,
        hardStopMs: maxDuration * 1000 - SWEEP_MARGIN_MS,
      }
    );
    note(run);

    const { passes, totals } = run;
    // Not one price could be read for any order, at any look: nothing was
    // watched, and a job that answered well then would be believed.
    if (sawNothing(totals)) return json({ error: "SWEEP_BLIND", passes, totals }, 500);
    if (run.stopped === "paused") return json({ ok: true, paused: true, passes, totals });
    if (run.stopped === "lease-lost") return json({ ok: true, skipped: "ANOTHER_RUN", passes, totals });
    return json({ ok: true, passes, totals });
  } catch (e) {
    console.error("[orders/cron/sweep]", errorLine(e));
    return json({ error: "SWEEP_FAILED" }, 500);
  }
}

// Vercel Cron calls GET; POST is for a scheduler or a person running it by
// hand.
export function GET(req: Request) {
  return handle(req);
}

export function POST(req: Request) {
  return handle(req);
}
