// WHEN A TESTER'S ACCOUNT IS READ (useTesterPerps.ts runs this every few
// seconds while the tab is in view). hl/readBudget.ts says why it matters:
// every tab and device behind one network address shares one allowance of
// reads, and the account's reads were most of what an open tab spent of it.
//
// Three reads, three prices:
//   • the balance and positions (weight 2): on EVERY pass. They are what the
//     Account card and the position cards show, and their mark
//     (accountMark.ts) is what says whether anything else can have changed.
//   • the open orders (weight 20): on every pass for a short while after the
//     reads start and after the mark moves, and at an interval of their own.
//   • the slow list (fills, agents and the builder approval: weight 60
//     together): when the reads start and when the mark moves, once more soon
//     after either, and at a longer interval of its own.
//
// "For a short while after" and "once more soon after" are there because the
// venue's lists can trail its balance by a moment: a fill can show in the
// balance one pass before it shows in the fills, and an order that has filled
// can still be listed as open. One look at the moment the mark moves would
// miss that, and the next look would be an interval away.
//
// "After the reads start" is also what covers this tab's own actions: the
// hook restarts its reads whenever the tab places, cancels or changes
// anything, so the lists are read at once and again over the next seconds, as
// they were when everything was read every 5 s.
//
// A slow list that cannot be read is asked for again after a few seconds,
// then after twice as long each time it fails again, up to its own interval:
// a venue that is failing is not asked for three lists on every pass.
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
  /** After the reads start, and after the mark moves, the open orders are
   *  read on every pass for this long. */
  ordersHotMs: number;
  /** The slow list is read at least this often. */
  slowMs: number;
  /** After its read at the start, and after a read made because the mark
   *  moved, the slow list is read once more this soon. */
  slowSoonMs: number;
  /** A slow list that could not be read is asked for again after this long,
   *  then twice as long each time it fails again, up to `slowMs`. */
  slowRetryMs: number;
}

/** The times in use. Before 2026-12-07 everything but the slow list was read
 *  every 5 s, and the slow list every 30 s. */
export const ACCOUNT_READ_TIMES: AccountReadTimes = {
  ordersMs: 30_000,
  ordersHotMs: 12_000,
  slowMs: 60_000,
  slowSoonMs: 10_000,
  slowRetryMs: 5_000,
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
  /** The open orders as last read, and when; null before the first read. */
  let orders: { list: Orders; at: number } | null = null;
  /** Until then the open orders are read on every pass. */
  let hotUntil = deps.now() + t.ordersHotMs;
  /** When the slow list is next due; null before its first read (due on the
   *  first pass, whatever the clock says). */
  let slowDue: number | null = null;
  /** How many slow reads in a row could not be read. */
  let slowFailures = 0;
  /** The account as the last complete pass saw it. */
  let seen: string | null = null;
  return async () => {
    const state = await deps.readState();
    const now = deps.now();
    const mark = deps.markOf(state);
    // A fill, a deposit or funding moves the mark; the price alone never does.
    const moved = mark !== seen;
    // A move the reader did not start with: the lists may trail it.
    if (moved && seen !== null) hotUntil = Math.max(hotUntil, now + t.ordersHotMs);
    if (orders === null || moved || now - orders.at >= t.ordersMs || now < hotUntil) {
      orders = { list: await deps.readOrders(), at: now };
    }
    if (slowDue === null || moved || now >= slowDue) {
      // The first read of a start, or one made because the mark moved: the
      // list may not have caught up yet, so one more follows soon. That
      // follow-up, and a read at the interval, are followed at the interval.
      const followedSoon = slowDue === null || moved;
      if (await deps.readSlow()) {
        slowFailures = 0;
        slowDue = now + (followedSoon ? t.slowSoonMs : t.slowMs);
      } else {
        slowFailures += 1;
        slowDue = now + Math.min(t.slowMs, t.slowRetryMs * 2 ** (slowFailures - 1));
      }
    }
    // Only now: a pass that failed part-way sees the same move again.
    seen = mark;
    return { state, orders: orders.list };
  };
}
