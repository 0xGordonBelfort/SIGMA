// Self-check for the page's fill events (fillEvents.ts): what counts as a new
// fill, and what it says. Pure, reads nothing, sends nothing — these are
// recorded venue rows, never an order. Run:
//   npx tsx src/features/perps/fillEvents.check.ts
import {
  NO_FILL_WATCH,
  fillKey,
  fillVerb,
  isForcedFill,
  watchFills,
  type AccountFill,
  type FillWatch,
} from "./fillEvents";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

const T0 = 1_700_000_000_000;
const A = "0xaaa";
const B = "0xbbb";
/** A venue row as the account read maps it. */
const fill = (tid: number, over: Partial<AccountFill> = {}): AccountFill => ({
  coin: "BTC",
  side: "buy",
  price: 50_000,
  size: 0.01,
  at: T0 + tid * 1_000,
  builderFee: null,
  tid,
  oid: 500 + tid,
  dir: "Open Long",
  startPosition: 0,
  ...over,
});
const ids = (w: FillWatch) => [...(w.seen ?? [])];
const brief = (events: ReturnType<typeof watchFills>["events"]) =>
  events.map((e) => `${fillVerb(e)} ${e.coin} ${e.size} @ ${e.price} = $${e.notionalUsd} (${e.rows})`);

// ── The first list is history ───────────────────────────────────────────────
const history = [fill(3), fill(2), fill(1)];
const first = watchFills(NO_FILL_WATCH, A, history);
eq("the first list for an account announces nothing", first.events, []);
eq("…and is remembered", ids(first.watch), ["t1", "t2", "t3"]);
{
  const w = watchFills(NO_FILL_WATCH, A, []).watch;
  eq("an account with no fills yet has a baseline too", [w.user, w.seen?.size], [A, 0]);
  eq("…so its first fill is news", watchFills(w, A, [fill(1)]).events.length, 1);
}

// ── A new row is news, once ─────────────────────────────────────────────────
const second = watchFills(first.watch, A, [fill(4), ...history]);
eq("a row that was not there is one event", brief(second.events), ["Opened long BTC 0.01 @ 50000 = $500 (1)"]);
eq("…with a stable id", second.events[0]?.id, "t4");
const third = watchFills(second.watch, A, [fill(4), ...history]);
eq("the same list again announces nothing", third.events, []);
eq("…and keeps the very same memory", third.watch === second.watch, true);
eq(
  "a row that has left the page's short list and comes back is not news",
  watchFills(watchFills(second.watch, A, [fill(4)]).watch, A, [fill(4), ...history]).events,
  []
);

// ── A read that failed changes nothing ──────────────────────────────────────
{
  const r = watchFills(second.watch, null, [fill(9)]);
  eq("no account: nothing new, nothing forgotten", [r.events, r.watch === second.watch], [[], true]);
}
{
  const r = watchFills(second.watch, A, null);
  eq("no list: nothing new, nothing forgotten", [r.events, r.watch === second.watch], [[], true]);
}
eq("…so a fill made meanwhile is announced by the next good read", watchFills(watchFills(second.watch, A, undefined).watch, A, [fill(5), fill(4)]).events.length, 1);
eq("before any list was read, a failed read is not a baseline", watchFills(NO_FILL_WATCH, A, null).watch === NO_FILL_WATCH, true);

// ── Another account starts over ─────────────────────────────────────────────
const switched = watchFills(second.watch, B, [fill(7), fill(6)]);
eq("another account's first list is history", switched.events, []);
eq("…and the first account's memory is gone", [switched.watch.user, ids(switched.watch)], [B, ["t6", "t7"]]);
eq("back on the first account, its list is history again", watchFills(switched.watch, A, [fill(4)]).events, []);

// ── One order, several rows ─────────────────────────────────────────────────
{
  const same = { oid: 900, at: T0 + 60_000 };
  // The venue's rows of one market order across three levels, newest first as
  // it lists them, all in one millisecond.
  const rows = [
    fill(13, { ...same, price: 50_020, size: 0.004, startPosition: 0.006 }),
    fill(12, { ...same, price: 50_010, size: 0.003, startPosition: 0.003 }),
    fill(11, { ...same, price: 50_000, size: 0.003, startPosition: 0 }),
  ];
  const got = watchFills(first.watch, A, rows);
  eq("an order filled across three levels is ONE event", got.events.length, 1);
  const e = got.events[0];
  eq("…of the rows' total size", [e.rows, Math.round(e.size * 1e6) / 1e6], [3, 0.01]);
  eq("…at their dollars", Math.round(e.notionalUsd * 100) / 100, 500.11);
  eq("…and their size-weighted price", Math.round(e.price * 100) / 100, 50_011);
  eq("…read as an open, from the position before the first row", [e.effect, e.position], ["open", "long"]);
  eq("…whatever order the rows came in", watchFills(first.watch, A, [...rows].reverse()).events[0], e);
}
{
  // A resting order filled in two reads: a later piece is a later event.
  const one = watchFills(first.watch, A, [fill(21, { oid: 950, size: 0.004 })]);
  const two = watchFills(one.watch, A, [fill(22, { oid: 950, size: 0.006, startPosition: 0.004 }), fill(21, { oid: 950, size: 0.004 })]);
  eq("a resting order's first piece is an event", brief(one.events), ["Opened long BTC 0.004 @ 50000 = $200 (1)"]);
  eq("…and its later piece is another, of that piece only", brief(two.events), ["Opened long BTC 0.006 @ 50000 = $300 (1)"]);
}
{
  const got = watchFills(first.watch, A, [
    fill(33, { coin: "ETH", price: 2_000, size: 0.5, oid: 31, at: T0 + 90_000 }),
    fill(32, { coin: "SOL", price: 100, size: 3, oid: 32, at: T0 + 80_000, side: "sell", dir: "Open Short" }),
    fill(31, { coin: "ETH", price: 2_000, size: 0.5, oid: 31, at: T0 + 70_000, startPosition: 0 }),
  ]);
  eq(
    "two orders in one read are two events, oldest first",
    brief(got.events),
    ["Opened short SOL 3 @ 100 = $300 (1)", "Opened long ETH 1 @ 2000 = $2000 (2)"]
  );
}
eq(
  "the same row listed twice in one read counts once",
  brief(watchFills(first.watch, A, [fill(41), fill(41)]).events),
  ["Opened long BTC 0.01 @ 50000 = $500 (1)"]
);

// ── What a fill did ─────────────────────────────────────────────────────────
const did = (over: Partial<AccountFill>) => {
  const e = watchFills(first.watch, A, [fill(50, over)]).events[0];
  return e ? [e.effect, e.position, fillVerb(e)] : null;
};
eq("a buy from flat opens a long", did({ side: "buy", startPosition: 0 }), ["open", "long", "Opened long"]);
eq("a sell from flat opens a short", did({ side: "sell", startPosition: 0 }), ["open", "short", "Opened short"]);
eq("a buy onto a long adds to it", did({ side: "buy", startPosition: 0.2 }), ["open", "long", "Opened long"]);
eq("a sell onto a short adds to it", did({ side: "sell", startPosition: -0.2 }), ["open", "short", "Opened short"]);
eq("a sell of a long's whole size closes it", did({ side: "sell", startPosition: 0.01 }), ["close", "long", "Closed long"]);
eq("a buy of a short's whole size closes it", did({ side: "buy", startPosition: -0.01 }), ["close", "short", "Closed short"]);
eq("a sell of part of a long closes long", did({ side: "sell", startPosition: 0.5 }), ["close", "long", "Closed long"]);
eq("a sell of more than the long flips to short", did({ side: "sell", startPosition: 0.004 }), ["flip", "short", "Flipped to short"]);
eq("a buy of more than the short flips to long", did({ side: "buy", startPosition: -0.004 }), ["flip", "long", "Flipped to long"]);
eq(
  "a hair of float in the venue's sizes is a close, not a flip",
  did({ side: "sell", size: 0.1 + 0.2, startPosition: 0.3 }),
  ["close", "long", "Closed long"]
);
eq(
  "rows that do not say what the position was read as a plain buy or sell",
  [did({ side: "buy", startPosition: undefined }), did({ side: "sell", startPosition: undefined })],
  [
    [null, null, "Bought"],
    [null, null, "Sold"],
  ]
);

// ── What is never announced ─────────────────────────────────────────────────
eq(
  "a liquidation, an auto-deleverage and a settlement are forced",
  ["Liquidated Cross Long", "Liquidated Isolated Short", "Auto-Deleveraging", "Settlement", "Open Long", "Close Short", undefined].map((dir) => isForcedFill(fill(1, { dir }))),
  [true, true, true, true, false, false, false]
);
{
  const got = watchFills(first.watch, A, [fill(61, { dir: "Liquidated Cross Long", side: "sell", startPosition: 0.01 })]);
  eq("a liquidation is not announced", got.events, []);
  eq("…and is remembered, so it never is", watchFills(got.watch, A, [fill(61, { dir: "Liquidated Cross Long", side: "sell", startPosition: 0.01 })]).events, []);
}
eq(
  "the account's spot trades are not perps fills",
  watchFills(first.watch, A, [fill(71, { coin: "PURR/USDC", dir: "Buy" }), fill(72, { coin: "@107", dir: "Sell", side: "sell" })]).events,
  []
);
eq(
  "a row with no usable figures is not announced",
  watchFills(first.watch, A, [
    fill(81, { price: 0 }),
    fill(82, { size: 0 }),
    fill(83, { price: Number.NaN }),
    fill(84, { coin: "" }),
    fill(85, { side: "hold" as unknown as "buy" }),
  ]).events,
  []
);
{
  const r = watchFills(first.watch, A, {} as unknown as AccountFill[]);
  eq("a list that is not one is a failed read", [r.events, r.watch === first.watch], [[], true]);
}

// ── A state without the venue's ids ─────────────────────────────────────────
{
  const bare = (at: number, over: Partial<AccountFill> = {}): AccountFill => ({ coin: "BTC", side: "buy", price: 50_000, size: 0.01, at, ...over });
  eq("a row with no trade id is keyed on its own figures", fillKey(bare(T0)), `rBTC|buy|50000|0.01|${T0}`);
  const base = watchFills(NO_FILL_WATCH, A, [bare(T0)]);
  const next = watchFills(base.watch, A, [bare(T0 + 5_000), bare(T0)]);
  eq("…and is still news exactly once", [brief(next.events), watchFills(next.watch, A, [bare(T0 + 5_000), bare(T0)]).events], [["Bought BTC 0.01 @ 50000 = $500 (1)"], []]);
}

// ── Memory is bounded ───────────────────────────────────────────────────────
{
  let w = watchFills(NO_FILL_WATCH, A, []).watch;
  let announced = 0;
  for (let i = 1; i <= 1_000; i++) {
    const r = watchFills(w, A, [fill(10_000 + i)]);
    announced += r.events.length;
    w = r.watch;
  }
  eq("a thousand fills, one at a time, are a thousand events", announced, 1_000);
  eq("…and the memory keeps the newest 400 ids", [w.seen?.size, w.seen?.has("t11000"), w.seen?.has("t10601"), w.seen?.has("t10600")], [400, true, true, false]);
}

console.log(failed === 0 ? "\nAll fill-event checks passed." : `\n${failed} check(s) FAILED.`);
process.exit(failed === 0 ? 0 : 1);
