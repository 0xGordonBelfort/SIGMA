// WHEN A TESTER'S ACCOUNT IS READ (useTesterPerps.ts runs this every few
// seconds while the tab is in view). hl/readBudget.ts says why it matters:
// every tab and device behind one network address shares one allowance of
// reads, and the account's reads were most of what an open tab spent of it.
//
// Three reads, three prices:
//   • the balance and positions (weight 2): on EVERY pass. They are what the
//     Account card and the position cards show, and their mark
//     (accountMark.ts) is what says whether anything else can have changed.
//   • the open orders (weight 20): when the mark moves, on every pass for a
//     short while after the reads start, and at an interval of their own.
//   • the slow list (fills, agents and the builder approval: weight 60
//     together): when the mark moves, once more soon after the reads start,
//     and at a longer interval of its own.
//
// "After the reads start" is what covers this tab's own actions: the hook
// restarts its reads whenever the tab places, cancels or changes anything, so
// the lists are read at once and again over the next seconds, as they were
// when everything was read every 5 s. The venue's lists can trail its answer
// to a send by a moment, and a resting order can fill a moment later.
//
// What waits for the interval: an order placed or cancelled with no trade
// somewhere other than this tab, and an agent approved or removed somewhere
// else.
//
// The clock and the reads are handed in; accountReads.check.ts runs this on
// a clock of its own. Nothing here sends, signs or holds a key.

export interface AccountReadTimes {
  /** The open orders are read at least this often. */
  ordersMs: number;
  /** After the reads start, the open orders are read on every pass for this long. */
  ordersHotMs: number;
  /** The slow list is read at least this often. */
  slowMs: number;
  /** Its second read after the reads start comes this soon. */
  slowSoonMs: number;
}

/** The times in use. Before 2026-12-07 everything but the slow list was read
 *  every 5 s, and the slow list every 30 s. */
export const ACCOUNT_READ_TIMES: AccountReadTimes = {
  ordersMs: 30_000,
  ordersHotMs: 12_000,
  slowMs: 60_000,
  slowSoonMs: 10_000,
};

export interface AccountReadsDeps<State, Orders> {
  readState: () => Promise<State>;
  readOrders: () => Promise<Orders>;
  /** Resolves to whether the slow list could be read. It keeps its own
   *  result; this file only decides when it is asked for. */
  readSlow: () => Promise<boolean>;
  /** accountMark.ts, for a state. */
  markOf: (state: State) => string;
  now: () => number;
  times?: AccountReadTimes;
}

/** One reader for one start of the reads. Each call is a pass: it reads the
 *  state, and the open orders and the slow list when they are due, and
 *  resolves to the state with the open orders as last read. A pass that
 *  fails rejects, and the next one makes up for it. */
export function accountReads<State, Orders>(
  deps: AccountReadsDeps<State, Orders>
): () => Promise<{ state: State; orders: Orders }> {
  const t = deps.times ?? ACCOUNT_READ_TIMES;
  const startedAt = deps.now();
  /** The open orders as last read, and when; null before the first read. */
  let orders: { list: Orders; at: number } | null = null;
  let slowTried = false;
  /** When the slow list's interval last started; null when it is due on the
   *  next pass whatever the clock says (before the first read, and after one
   *  that failed). */
  let slowAt: number | null = null;
  /** The account as the last complete pass saw it. */
  let seen: string | null = null;
  return async () => {
    const state = await deps.readState();
    const now = deps.now();
    const mark = deps.markOf(state);
    // A fill, a deposit or funding moves the mark; the price alone never does.
    const moved = mark !== seen;
    if (orders === null || moved || now - orders.at >= t.ordersMs || now - startedAt < t.ordersHotMs) {
      orders = { list: await deps.readOrders(), at: now };
    }
    if (slowAt === null || moved || now - slowAt >= t.slowMs) {
      const first = !slowTried;
      slowTried = true;
      const ok = await deps.readSlow();
      // A list that could not be read is asked for again on the next pass;
      // the first one of a start, again soon after.
      slowAt = !ok ? null : first ? now - t.slowMs + t.slowSoonMs : now;
    }
    // Only now: a pass that failed part-way sees the same move again.
    seen = mark;
    return { state, orders: orders.list };
  };
}
