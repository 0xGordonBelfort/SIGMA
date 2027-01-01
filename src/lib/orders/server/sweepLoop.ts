// Spot orders: one run of the watcher's minute job, as a loop over a clock, a
// sleep and a sweep that are all handed in. Pure: no database, no timer, no
// environment. The cron route (src/app/api/orders/cron/sweep/route.ts) hands
// it the real ones; routes.check.ts hands it a clock of its own and runs every
// rule below.
//
// ── THE RULES OF ONE RUN ──
// 1. THE FIRST LOOK IS MADE WITHOUT READING THE SWITCH. The service decides
//    what a paused look does (it settles the slides already made and judges
//    nothing), so a pause can never leave an order "filling" because this
//    loop chose not to call it.
// 2. A LOOK THAT SAYS IT WAS PAUSED IS THE LAST OF ITS RUN. There is nothing
//    to come back to in fifteen seconds while the watcher is off.
// 3. A LOOK THAT FOUND NO LIVE ORDER ENDS THE RUN. With nothing to watch, the
//    next minute's run is soon enough, and an idle job costs a few small
//    queries a minute instead of holding a function open for most of it.
// 4. OTHERWISE IT LOOKS AGAIN `everyMs` AFTER THE LAST LOOK STARTED (at once,
//    if that look took longer), for as long as a look may still start.
// 5. A LOOK MAY START only before `runMs` has passed since the route began,
//    and only if the longest look of this run, started now, would still end
//    by `hardStopMs`. The platform ends the function at its limit without
//    running anything more, so a look cut off there would leave the lease
//    held by a run that no longer exists. Asked three times, because each
//    thing between the asking and the look can take longer than it should:
//    before the wait (so a run never sleeps only to find it cannot go
//    again), after the wait, and after the lease's renewal.
//    A run with no time for even ONE look has done nothing, and says so by
//    throwing: its route must not answer as if the watcher had looked.
// 6. BEFORE EVERY LOOK THE LEASE IS RENEWED, AND A RENEWAL THAT REPORTS THE
//    LEASE GONE ENDS THE RUN AT ONCE. Gone means another run owns it now: this
//    one has been slow for longer than the lease lasts, and it must not keep
//    writing beside its successor. (The deposit watcher's assertStillLeader,
//    scripts/usdc-deposit-watcher.ts, is the same rule and says why a check
//    once per run is not enough.) Every write a look makes is a guarded move,
//    so two runs side by side cannot corrupt an order; the lease is what
//    keeps them from doing the same work twice.
// 7. BEFORE EVERY LOOK AFTER THE FIRST THE SWITCH IS READ, and the run ends if
//    the watcher has been switched off. The look just made already settled
//    what was in flight.
// 8. THE LEASE IS GIVEN BACK WHATEVER HAPPENED: a look that throws ends the
//    run with that error, after the lease is released, and the next minute's
//    run picks up.
// 9. A RUN NEVER LOOKS MORE TIMES THAN ITS SCHEDULE HAS ROOM FOR (`runMs` over
//    `everyMs`, rounded up), whatever its clock says. Looks are `everyMs`
//    apart and start inside `runMs`, so on a clock that runs forward this
//    never binds. Every other rule here is a difference between two readings
//    of the clock, and the time of day can be set back under a running
//    process: the route hands in a clock that only runs forward, and this
//    rule is what holds if a caller ever hands in one that does not.
// 10. A LOOK THAT WAS FINISHED IS WRITTEN DOWN, and nothing else is. The switch
//    says that the watcher may run; only this says that it does. A job that
//    is not being started, cannot reach the database, throws at every look or
//    cannot read a single price writes nothing, and within minutes every list
//    says that orders are not being watched, instead of drawing a stop as
//    armed.
// 11. A LOOK CUT SHORT SAYS WHERE THE NEXT ONE IS TO GO ON, and the next one
//    does, in this run or in the next one, which may be another process.
//    Every look starting at the beginning would leave the same orders, the
//    last ones, unwatched for ever.

import { SWEEP_LEASE_NAME, SWEEP_LOOKED_NAME, SWEEP_MARGIN_MS } from "../constants";
import type { NetworkScope } from "../ports";
import type { SweepResult } from "../service";

export { SWEEP_MARGIN_MS };

/**
 * The lease one deployment's watcher holds. Named by the networks it watches,
 * so that two deployments on different networks each run their own watcher
 * (neither looks at the other's launches; a stock's order is looked at by both,
 * and whatever either does to it is done once), and two instances of ONE
 * deployment share a name and never run together.
 */
export function sweepLeaseName(scope: NetworkScope): string {
  return `${SWEEP_LEASE_NAME}:${scope.cluster}:${scope.evmChainId ?? "none"}`;
}

/** The row that says when this deployment's watcher last finished a look. Named
 *  as the lease is, so each network's watcher speaks for itself. */
export function lookedName(scope: NetworkScope): string {
  return `${SWEEP_LOOKED_NAME}:${scope.cluster}:${scope.evmChainId ?? "none"}`;
}

/** Every count a look reports, added up over the looks of one run. Counts
 *  only: nothing here names an order, an asset or an account. */
export type SweepTotals = Omit<SweepResult, "paused" | "trouble" | "because" | "next">;

export function emptyTotals(): SweepTotals {
  return {
    scanned: 0,
    assets: 0,
    priced: 0,
    blind: 0,
    unread: 0,
    triggered: 0,
    rearmed: 0,
    expired: 0,
    filled: 0,
    released: 0,
    failed: 0,
    errors: 0,
    capped: 0,
    deferred: 0,
    sent: 0,
    handedBack: 0,
  };
}

/** Add one look's counts to the run's. */
export function addSweep(totals: SweepTotals, look: SweepResult): void {
  for (const key of Object.keys(totals) as (keyof SweepTotals)[]) totals[key] += look[key];
}

/** Did these looks see nothing at all? Orders to judge, and not one price
 *  could be read for any of them because its SOURCE did not answer. Such a
 *  look has watched nothing. (An order whose market simply has no price just
 *  now is not this: it is counted blind and not unread.) */
export function sawNothing(t: Pick<SweepTotals, "priced" | "unread">): boolean {
  return t.priced === 0 && t.unread > 0;
}

/**
 * Take the lease, asking again while another run holds it, for as long as
 * this run's own minute has room for a look. The job is started once a
 * minute but not to the second, and a run lasts most of one, so a run that
 * begins a little early finds the last one still finishing. Without this it
 * would throw its whole minute away, and orders would go two minutes unseen.
 */
export async function waitForLease(
  run: { now(): number; sleep(ms: number): Promise<void>; acquire(): Promise<boolean> },
  plan: { startedAt: number; retryMs: number; untilMs: number }
): Promise<boolean> {
  // Bounded by count as well as by the clock, as the looks are (rule 9).
  const most = Math.max(1, Math.ceil(plan.untilMs / plan.retryMs));
  for (let asked = 0; asked < most; asked += 1) {
    if (await run.acquire()) return true;
    if (run.now() - plan.startedAt + plan.retryMs > plan.untilMs) return false;
    await run.sleep(plan.retryMs);
  }
  return false;
}

/** Everything a run touches, handed in. */
export interface SweepRunner {
  /** Milliseconds. */
  now(): number;
  sleep(ms: number): Promise<void>;
  /** Is the watcher switched on right now? Read between looks only (rule 7). */
  watching(): boolean;
  /** Renew the lease. False ONLY when it is no longer this run's. */
  renew(): Promise<boolean>;
  /** Where the last look of the run before this one stopped (rule 11), or
   *  null for the start. Not knowing is the start. */
  from(): Promise<string | null>;
  /** One look at every live order, in no more than about this long: what is
   *  left of the route's own limit. `after`: where the last one stopped. */
  sweep(withinMs: number, after: string | null): Promise<SweepResult>;
  /** A little time either way, by chance, for when the next look starts. */
  jitter?(): number;
  /** Write down that a look at the orders has just been finished. Called after
   *  each one, and never for a paused look or one that threw: it is what lets
   *  a screen say that orders are being watched. `next`: where the look
   *  stopped, when it was cut short. A write that fails is not the look's
   *  failure. */
  looked(next: string | null): Promise<void>;
  /** Give the lease back. Called once, at the end, whatever happened. */
  release(): Promise<void>;
}

export interface SweepSchedule {
  /** When the route began. Its time limit is counted from here, so every
   *  other figure is too. */
  startedAt: number;
  /** How long after one look starts the next one does. */
  everyMs: number;
  /** No look starts once this long has passed. */
  runMs: number;
  /** A look must be expected to have ENDED by this long: the route's own time
   *  limit, less room to give the lease back and answer. */
  hardStopMs: number;
}

export type SweepStop =
  /** A look found no live order (rule 3). */
  | "idle"
  /** No further look could start in time (rule 5). */
  | "deadline"
  /** The watcher is switched off (rules 2 and 7). */
  | "paused"
  /** Another run owns the lease (rule 6). */
  | "lease-lost";

export interface SweepRun {
  /** How many looks were made. */
  passes: number;
  totals: SweepTotals;
  stopped: SweepStop;
  /** What the first error of the run said, for the log. */
  trouble: string | null;
  /** Why the first order that was to fill by itself was left to its owner. */
  because: string | null;
}

export async function runSweepLoop(run: SweepRunner, plan: SweepSchedule): Promise<SweepRun> {
  const totals = emptyTotals();
  let passes = 0;
  let longestMs = 0;
  let trouble: string | null = null;
  let because: string | null = null;
  let after: string | null = null;
  const done = (stopped: SweepStop): SweepRun => ({ passes, totals, stopped, trouble, because });
  // Rule 5.
  const mayStart = (at: number): boolean => {
    const since = at - plan.startedAt;
    return since < plan.runMs && since + longestMs <= plan.hardStopMs;
  };
  const outOfTime = (): SweepRun => {
    if (passes === 0) throw new Error("the sweep had no time left for a first look");
    return done("deadline");
  };
  // Rule 9.
  const mostLooks = Math.max(1, Math.ceil(plan.runMs / plan.everyMs));

  try {
    for (;;) {
      if (passes >= mostLooks) return done("deadline");
      // A look's time is counted from here, its renewal included.
      const at = run.now();
      if (!mayStart(at)) return outOfTime();
      // Rule 7.
      if (passes > 0 && !run.watching()) return done("paused");
      // Rule 6. The renewal is a write, and is slow when the database is.
      if (!(await run.renew())) return done("lease-lost");
      // Rule 11.
      if (passes === 0) after = await run.from().catch(() => null);
      if (!mayStart(run.now())) return outOfTime();

      const look = await run.sweep(plan.hardStopMs - (run.now() - plan.startedAt), after);
      passes += 1;
      after = look.next;
      addSweep(totals, look);
      trouble ??= look.trouble;
      because ??= look.because;
      longestMs = Math.max(longestMs, run.now() - at);

      // Rule 2.
      if (look.paused) return done("paused");
      // Rule 10.
      if (!sawNothing(look)) await run.looked(look.next).catch(() => {});
      // Rule 3.
      if (look.scanned === 0) return done("idle");

      // Rule 4.
      const next = Math.max(at + plan.everyMs + (run.jitter?.() ?? 0), run.now());
      if (!mayStart(next)) return done("deadline");
      const wait = next - run.now();
      if (wait > 0) await run.sleep(wait);
    }
  } finally {
    // Rule 8. A release that fails must not turn a good run into a failed one
    // or hide the error of a bad one: the lease ends by itself when its time
    // is up.
    try {
      await run.release();
    } catch {
      // Nothing to do.
    }
  }
}
