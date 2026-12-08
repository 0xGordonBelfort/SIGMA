// Self-check for the poll that runs only while the page is in view and
// stands down while the venue refuses for rate (visiblePoll.ts). Run on a
// clock of its own: no real timer, no document.
//   npx tsx src/features/perps/visiblePoll.check.ts
import { nextRunIn, visiblePoll, type PollEnv } from "./visiblePoll";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

/** A page with its own clock: timers fire as `advance` passes them, and the
 *  promises they settle are run before the next one. */
function page() {
  let now = 0;
  let hidden = false;
  let coolUntil = 0;
  let nextId = 1;
  const timers: { id: number; at: number; fn: () => void }[] = [];
  const listeners = new Set<() => void>();
  const settle = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  };
  const env: PollEnv = {
    now: () => now,
    setTimeout: (fn, ms) => {
      const id = nextId++;
      timers.push({ id, at: now + Math.max(0, ms), fn });
      return id;
    },
    clearTimeout: (id) => {
      const i = timers.findIndex((t) => t.id === id);
      if (i >= 0) timers.splice(i, 1);
    },
    hidden: () => hidden,
    onVisibility: (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    coolingMs: () => Math.max(0, coolUntil - now),
  };
  return {
    env,
    listeners,
    timers,
    at: () => now,
    async advance(ms: number) {
      const end = now + ms;
      await settle();
      for (;;) {
        timers.sort((a, b) => a.at - b.at || a.id - b.id);
        const next = timers[0];
        if (!next || next.at > end) break;
        timers.shift();
        now = Math.max(now, next.at);
        next.fn();
        await settle();
      }
      now = end;
      await settle();
    },
    async show(on: boolean) {
      hidden = !on;
      listeners.forEach((fn) => fn());
      await settle();
    },
    /** Reads stand down until this time on the page's clock. */
    coolTo(t: number) {
      coolUntil = t;
    },
    /** A run that takes `ms` and notes when it started. */
    job(starts: number[], ms = 0) {
      return () => {
        starts.push(now);
        return ms > 0 ? new Promise<void>((done) => env.setTimeout(done, ms)) : undefined;
      };
    },
  };
}

async function main() {
  // The arithmetic.
  eq("the first run is due at once", nextRunIn({ now: 500, lastEnd: null, everyMs: 5_000, coolingMs: 0 }), 0);
  eq("the next, what is left of the interval since the last ended", nextRunIn({ now: 7_000, lastEnd: 4_000, everyMs: 5_000, coolingMs: 0 }), 2_000);
  eq("an interval already passed is due at once", nextRunIn({ now: 60_000, lastEnd: 4_000, everyMs: 5_000, coolingMs: 0 }), 0);
  eq("a stand-down outlasts the interval", nextRunIn({ now: 7_000, lastEnd: 4_000, everyMs: 5_000, coolingMs: 9_000 }), 9_000);
  eq("and holds the first run too", nextRunIn({ now: 0, lastEnd: null, everyMs: 5_000, coolingMs: 3_000 }), 3_000);

  // In view: at once, then the interval after each run ENDS.
  {
    const p = page();
    const starts: number[] = [];
    const stop = visiblePoll(p.job(starts, 300), 5_000, { env: p.env });
    await p.advance(16_000);
    eq("a run at once, then one the interval after each run ends", starts, [0, 5_300, 10_600, 15_900]);
    stop();
    await p.advance(60_000);
    eq("nothing after the stop", starts.length, 4);
    eq("and the stop takes its listener and its timer with it", [p.listeners.size, p.timers.length], [0, 0]);
  }

  // A slow answer never stacks requests.
  {
    const p = page();
    const starts: number[] = [];
    const stop = visiblePoll(p.job(starts, 12_000), 5_000, { env: p.env });
    await p.advance(40_000);
    eq("a run that outlasts the interval is not joined by another", starts, [0, 17_000, 34_000]);
    stop();
  }

  // Hidden: nothing; shown again: at once if a run came due.
  {
    const p = page();
    const starts: number[] = [];
    const stop = visiblePoll(p.job(starts, 300), 5_000, { env: p.env });
    await p.advance(1_000);
    await p.show(false);
    await p.advance(59_000);
    eq("a hidden page runs nothing", starts, [0]);
    await p.show(true);
    await p.advance(0);
    eq("shown again after longer than the interval, it runs at once", starts, [0, 60_000]);
    await p.advance(6_000);
    eq("and goes on as before", starts, [0, 60_000, 65_300]);
    stop();
  }
  {
    const p = page();
    const starts: number[] = [];
    const stop = visiblePoll(p.job(starts, 300), 5_000, { env: p.env });
    await p.advance(1_000);
    await p.show(false);
    await p.advance(2_000);
    await p.show(true);
    await p.advance(2_000);
    eq("hidden for less than the interval costs no extra run", starts, [0]);
    await p.advance(1_000);
    eq("the next comes when it was due anyway", starts, [0, 5_300]);
    stop();
  }
  {
    const p = page();
    const starts: number[] = [];
    const stop = visiblePoll(p.job(starts, 8_000), 5_000, { env: p.env });
    await p.advance(1_000);
    await p.show(false);
    await p.advance(20_000);
    eq("a run that was out when the page was hidden ends, and no other starts", starts, [0]);
    await p.show(true);
    await p.advance(0);
    eq("until it is shown", starts, [0, 21_000]);
    stop();
  }
  {
    const p = page();
    const starts: number[] = [];
    await p.show(false);
    const stop = visiblePoll(p.job(starts, 300), 5_000, { env: p.env });
    await p.advance(30_000);
    eq("the first run happens even on a page that starts hidden, and only the first", starts, [0]);
    await p.show(true);
    await p.advance(0);
    eq("the second when it is shown", starts, [0, 30_000]);
    stop();
  }

  // Standing down.
  {
    const p = page();
    const starts: number[] = [];
    const stop = visiblePoll(p.job(starts, 300), 5_000, { env: p.env, net: "testnet" });
    await p.advance(1_000);
    p.coolTo(20_000);
    await p.advance(18_999);
    eq("no run starts while reads to its network stand down", starts, [0]);
    await p.advance(1);
    eq("the next starts when the stand-down is over", starts, [0, 20_000]);
    await p.advance(6_000);
    eq("and the interval is as before", starts, [0, 20_000, 25_300]);
    stop();
  }
  {
    const p = page();
    const starts: number[] = [];
    const stop = visiblePoll(p.job(starts, 300), 5_000, { env: p.env });
    await p.advance(1_000);
    p.coolTo(20_000);
    await p.advance(10_000);
    eq("a poll with no network named is not held by one", starts, [0, 5_300, 10_600]);
    stop();
  }
  {
    const p = page();
    const starts: number[] = [];
    p.coolTo(4_000);
    const stop = visiblePoll(p.job(starts), 5_000, { env: p.env, net: "mainnet" });
    await p.advance(3_999);
    eq("a poll started during a stand-down waits for it", starts, []);
    await p.advance(1);
    eq("and runs when it ends", starts, [4_000]);
    stop();
  }

  // A poll that says for itself how long to hold.
  {
    const p = page();
    const starts: number[] = [];
    let viaServer = false;
    p.coolTo(40_000);
    // The market list's rule: no hold while it comes from this app's server.
    const stop = visiblePoll(p.job(starts, 300), 5_000, { env: p.env, net: "testnet", hold: () => (viaServer ? 0 : p.env.coolingMs("testnet")) });
    await p.advance(12_000);
    eq("a poll with a hold of its own waits while its hold says so", starts, []);
    viaServer = true;
    await p.advance(28_000);
    eq("and is not held by the network's stand-down once its hold is over (the hold is read when a run is due)", starts, [40_000]);
    p.coolTo(90_000);
    await p.advance(12_000);
    eq("a later stand-down of the network does not hold it either", starts, [40_000, 45_300, 50_600]);
    stop();
  }
  {
    const p = page();
    const starts: number[] = [];
    // What is left of a hold that ends at `until` on the page's clock; below
    // zero once it is over, as a careless caller might hand it back.
    let until = -50;
    const stop = visiblePoll(p.job(starts), 5_000, { env: p.env, hold: () => until - p.at() });
    await p.advance(1);
    eq("a hold below zero is no hold", starts, [0]);
    until = 7_000;
    await p.advance(11_000);
    eq("a hold that outlasts the interval is waited to its end, and no longer", starts, [0, 7_000]);
    stop();
  }

  // A run that fails.
  {
    const p = page();
    const starts: number[] = [];
    let n = 0;
    const stop = visiblePoll(
      () => {
        starts.push(p.at());
        n += 1;
        if (n === 1) throw new Error("thrown");
        if (n === 2) return Promise.reject(new Error("rejected"));
        return undefined;
      },
      5_000,
      { env: p.env }
    );
    await p.advance(11_000);
    eq("a run that throws, or one that rejects, does not end the poll", starts, [0, 5_000, 10_000]);
    stop();
  }

  console.log(failed ? `\n${failed} FAILED` : "\nall pass");
  process.exitCode = failed ? 1 : 0;
}

void main();
