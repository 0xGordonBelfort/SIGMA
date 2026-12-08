// A POLL THAT RUNS ONLY WHILE SOMEONE CAN SEE THE PAGE, and that stands down
// while the venue is refusing reads for rate. hl/readBudget.ts says why both
// matter: every tab behind one network address shares a single allowance, and
// a tab nobody is looking at was spending as much of it as the one in front.
//
//   • One run at a time. The next is timed from the END of the last, so a
//     slow answer never stacks requests the way a fixed interval does.
//   • The first run always happens, hidden or not: the page loads once
//     whatever the browser says about its visibility.
//   • After that a hidden page runs nothing. When it is shown again, a run
//     that came due meanwhile starts at once.
//   • With a network named, no run starts while reads to it stand down. A
//     poll that is not always the venue's says for itself how long to hold.
//
// A run reports its own failures; whatever it throws is dropped here, and the
// next run is planned all the same.
//
// The browser's parts (the clock, the timers, visibility) come in through
// `env`, so visiblePoll.check.ts can run this on a clock of its own.
import { rateLimitedMs, type VenueNet } from "./hl/readBudget";

export interface PollEnv {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
  /** True while the page is hidden (another tab in front, a minimised or
   *  covered window). */
  hidden(): boolean;
  /** Calls `fn` whenever the page is hidden or shown; returns the undo. */
  onVisibility(fn: () => void): () => void;
  /** How long reads to `net` still stand down, in ms. */
  coolingMs(net: VenueNet): number;
}

const browserEnv: PollEnv = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  hidden: () => typeof document !== "undefined" && document.visibilityState === "hidden",
  onVisibility: (fn) => {
    if (typeof document === "undefined") return () => {};
    document.addEventListener("visibilitychange", fn);
    return () => document.removeEventListener("visibilitychange", fn);
  },
  coolingMs: (net) => rateLimitedMs(net),
};

/** How long until the next run may start: what is left of `everyMs` since the
 *  last one ended (nothing before the first), and never before a stand-down
 *  is over. */
export function nextRunIn(o: { now: number; lastEnd: number | null; everyMs: number; coolingMs: number }): number {
  const due = o.lastEnd === null ? 0 : Math.max(0, o.lastEnd + o.everyMs - o.now);
  return Math.max(due, o.coolingMs);
}

/** Runs `run` now, then again `everyMs` after each run ends, by the rules at
 *  the top of this file. Returns the stop. */
export function visiblePoll(
  run: () => Promise<unknown> | unknown,
  everyMs: number,
  opts: {
    net?: VenueNet;
    /** In place of `net`: how long this poll must still wait, in ms, asked
     *  each time a run is due. For a poll that is not always the venue's (the
     *  market list, which comes from this app's server while the venue is
     *  failing this browser: hl/client.ts). */
    hold?: () => number;
    env?: PollEnv;
  } = {}
): () => void {
  const env = opts.env ?? browserEnv;
  const cooling = () => (opts.hold ? Math.max(0, opts.hold()) : opts.net ? env.coolingMs(opts.net) : 0);
  let stopped = false;
  let running = false;
  /** The first run has started: from then on a hidden page runs nothing. */
  let ran = false;
  let lastEnd: number | null = null;
  let timer: unknown = null;

  const clear = () => {
    if (timer === null) return;
    env.clearTimeout(timer);
    timer = null;
  };
  const plan = () => {
    if (stopped || running) return;
    clear();
    // Picked up again when the page is shown.
    if (ran && env.hidden()) return;
    timer = env.setTimeout(start, nextRunIn({ now: env.now(), lastEnd, everyMs, coolingMs: cooling() }));
  };
  const start = () => {
    timer = null;
    if (stopped || running) return;
    if (ran && env.hidden()) return;
    // A stand-down that began while this run was waiting its turn.
    if (cooling() > 0) {
      plan();
      return;
    }
    running = true;
    ran = true;
    const done = () => {
      running = false;
      lastEnd = env.now();
      plan();
    };
    Promise.resolve().then(run).then(done, done);
  };
  const off = env.onVisibility(() => {
    if (stopped) return;
    if (env.hidden()) {
      if (ran) clear();
    } else {
      plan();
    }
  });
  plan();
  return () => {
    stopped = true;
    clear();
    off();
  };
}
