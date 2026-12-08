// Self-check for when a tester's account is read (accountReads.ts), on a
// clock of its own with reads that only count themselves.
//   npx tsx src/features/perps/accountReads.check.ts
import { ACCOUNT_READ_TIMES, accountReads } from "./accountReads";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

/** The venue's weights for the three reads (hl/readBudget.ts): the balance
 *  read, the open orders, and the slow list's three reads together. */
const WEIGHT = { state: 2, orders: 20, slow: 60 };

/** An account whose mark is whatever the test sets, and reads that note the
 *  time they were made at. */
function account() {
  let now = 0;
  let mark = "cash:100|BTC:1";
  const made = { state: [] as number[], orders: [] as number[], slow: [] as number[] };
  const fail = { state: false, orders: false, slow: false };
  const read = accountReads({
    readState: async () => {
      made.state.push(now);
      if (fail.state) throw new Error("state");
      return { mark };
    },
    readOrders: async () => {
      made.orders.push(now);
      if (fail.orders) throw new Error("orders");
      return [`orders@${now}`];
    },
    readSlow: async () => {
      made.slow.push(now);
      return !fail.slow;
    },
    markOf: (s: { mark: string }) => s.mark,
    now: () => now,
  });
  return {
    made,
    fail,
    read,
    trade() {
      mark = `${mark}+`;
    },
    /** One pass every 5 s from the time it is at, for `ms`; a pass that
     *  rejects is counted and the next one still runs. */
    async run(ms: number) {
      let rejected = 0;
      const end = now + ms;
      for (; now < end; now += 5_000) {
        await read().catch(() => {
          rejected += 1;
        });
      }
      return rejected;
    },
    at: () => now,
    weight: () => made.state.length * WEIGHT.state + made.orders.length * WEIGHT.orders + made.slow.length * WEIGHT.slow,
  };
}

async function main() {
  const T = ACCOUNT_READ_TIMES;
  eq("the times in use", T, { ordersMs: 30_000, ordersHotMs: 12_000, slowMs: 60_000, slowSoonMs: 10_000, slowRetryMs: 5_000 });

  // A start: everything at once, the lists again over the next seconds.
  {
    const a = account();
    const first = await a.read();
    eq("the first pass reads all three", [a.made.state, a.made.orders, a.made.slow], [[0], [0], [0]]);
    eq("and hands back the state with the open orders", first, { state: { mark: "cash:100|BTC:1" }, orders: ["orders@0"] });
  }
  {
    const a = account();
    await a.run(60_000);
    eq("the balance is read on every pass", a.made.state, [0, 5_000, 10_000, 15_000, 20_000, 25_000, 30_000, 35_000, 40_000, 45_000, 50_000, 55_000]);
    eq("the open orders on every pass while the start is fresh, then at their interval", a.made.orders, [0, 5_000, 10_000, 40_000]);
    eq("the slow list once more soon after the start", a.made.slow, [0, 10_000]);
  }

  // Standing open, nothing happening.
  {
    const a = account();
    await a.run(60_000);
    const before = { ...{ state: a.made.state.length, orders: a.made.orders.length, slow: a.made.slow.length }, weight: a.weight() };
    await a.run(600_000);
    const state = a.made.state.length - before.state;
    const orders = a.made.orders.length - before.orders;
    const slow = a.made.slow.length - before.slow;
    eq("ten quiet minutes: a balance read every 5 s, the orders every 30 s, the slow list every 60 s", [state, orders, slow], [120, 20, 10]);
    eq("which is 124 of the venue's weight a minute, where reading all of it every 5 s and the slow list every 30 s was 384", [(a.weight() - before.weight) / 10, 12 * (WEIGHT.state + WEIGHT.orders) + 2 * WEIGHT.slow], [124, 384]);
    eq("the orders keep to their interval", a.made.orders.slice(-3), [600_000, 630_000, 660_000].map((t) => t - 20_000));
  }

  // A trade.
  {
    const a = account();
    await a.run(120_000);
    const orders = a.made.orders.length;
    const slow = a.made.slow.length;
    a.trade();
    await a.run(30_000);
    eq("the pass that sees the account's mark move reads the open orders and the slow list", [a.made.orders[orders], a.made.slow[slow]], [120_000, 120_000]);
    eq("the open orders are read on every pass for a short while after it (they can trail the balance)", a.made.orders.slice(orders), [120_000, 125_000, 130_000]);
    eq("and the slow list once more soon after (so can the fills)", a.made.slow.slice(slow), [120_000, 130_000]);
    await a.run(60_000);
    eq("then both are back at their intervals", [a.made.orders.slice(orders), a.made.slow.slice(slow)], [
      [120_000, 125_000, 130_000, 160_000, 190_000],
      [120_000, 130_000, 190_000],
    ]);
  }
  {
    const a = account();
    await a.run(5_000);
    a.trade();
    await a.run(20_000);
    eq("a move soon after the start does not cancel the read the start still owed: one follows the move", a.made.slow, [0, 5_000, 15_000]);
    eq("and it keeps the open orders on every pass a while longer", a.made.orders, [0, 5_000, 10_000, 15_000]);
  }

  // Failures.
  {
    const a = account();
    await a.run(120_000);
    const orders = a.made.orders.length;
    const slow = a.made.slow.length;
    a.trade();
    a.fail.orders = true;
    eq("a pass whose orders read fails rejects", await a.run(5_000), 1);
    eq("before it reached the slow list", a.made.slow.length - slow, 0);
    a.fail.orders = false;
    eq("the next pass sees the same move", await a.run(5_000), 0);
    eq("and reads both", [a.made.orders.slice(orders), a.made.slow.slice(slow)], [[120_000, 125_000], [125_000]]);
    await a.run(30_000);
    eq("and then goes on as after any move", [a.made.orders.slice(orders), a.made.slow.slice(slow)], [
      [120_000, 125_000, 130_000, 135_000],
      [125_000, 135_000],
    ]);
  }
  {
    const a = account();
    a.fail.slow = true;
    await a.run(80_000);
    eq("a slow list that cannot be read is asked for again after 5 s, then 10, 20 and 40", a.made.slow, [0, 5_000, 15_000, 35_000, 75_000]);
    await a.run(130_000);
    eq("and then once a minute, never on every pass", a.made.slow.slice(5), [135_000, 195_000]);
    eq("which, failing all the while, is under a fifth of what asking on every pass would be", [a.made.slow.length, a.made.state.length], [7, 42]);
    a.fail.slow = false;
    await a.run(120_000);
    eq("once it can be read it is back at its interval", a.made.slow.slice(7), [255_000, 315_000]);
  }
  {
    const a = account();
    a.fail.slow = true;
    await a.run(5_000);
    a.fail.slow = false;
    await a.run(80_000);
    eq("a slow list that fails once and then reads is not asked for again until its interval", a.made.slow, [0, 5_000, 65_000]);
  }
  {
    const a = account();
    a.fail.state = true;
    eq("a pass whose balance read fails rejects", await a.run(10_000), 2);
    eq("and reads nothing else", [a.made.orders, a.made.slow], [[], []]);
    a.fail.state = false;
    await a.read();
    eq("the first pass that gets through reads all three", [a.made.orders, a.made.slow], [[10_000], [10_000]]);
  }

  // A long absence (a hidden tab makes no passes: visiblePoll.ts).
  {
    let now = 0;
    const made = { orders: 0, slow: 0 };
    const read = accountReads({
      readState: async () => ({ mark: "m" }),
      readOrders: async () => {
        made.orders += 1;
        return [];
      },
      readSlow: async () => {
        made.slow += 1;
        return true;
      },
      markOf: (s: { mark: string }) => s.mark,
      now: () => now,
    });
    for (; now < 60_000; now += 5_000) await read();
    const before = { ...made };
    now = 660_000;
    await read();
    eq("the first pass after ten minutes away finds both lists due, with nothing reset", [made.orders - before.orders, made.slow - before.slow], [1, 1]);
    now += 5_000;
    await read();
    eq("and the one after it does not read them again", [made.orders - before.orders, made.slow - before.slow], [1, 1]);
  }

  console.log(failed ? `\n${failed} FAILED` : "\nall pass");
  process.exitCode = failed ? 1 : 0;
}

void main();
