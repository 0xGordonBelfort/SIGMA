// Self-check for the evaluator (evaluate.ts): every rule in its header, at its
// edges, and then whole price paths judged look by look.
// Run:
//   npx tsx src/lib/orders/evaluate.check.ts
// Pure: fetches nothing, stores nothing.
import { isDeepStrictEqual } from "node:util";
import {
  CONFIRM_AFTER_MS,
  CONFIRM_WITHIN_MS,
  MAX_CLOCK_SKEW_MS,
  MAX_PRICE_AGE_MS,
  MAX_TRIGGERS_PER_ORDER,
  REARM_AFTER_MS,
  REARM_BAND_FRACTION,
  SPLIT_FROM,
  STOCK_CONFIRM_AFTER_MS,
} from "./constants";
import {
  DEFAULT_WATCH_POLICY,
  evaluateOrder,
  inShares,
  isSplit,
  levelLeft,
  levelReached,
  nearerTo,
  splitLine,
  splitInto,
  usablePrice,
  type Decision,
  type WatchedOrder,
} from "./evaluate";
import { ORDER_KINDS, ORDER_WAITS_ABOVE, type OrderKind, type PriceObservation } from "./types";

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) pass += 1;
  else {
    fail += 1;
    console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
  }
}

const show = (v: unknown) => JSON.stringify(v);
const T = 1_800_000_000_000;
const SEC = 1_000;

const obs = (priceUsd: number, observedAt: number): PriceObservation => ({ priceUsd, observedAt, source: "solana-curve" });
/** A stock's price: one market feed's, each answer of which is kept a minute. */
const feed = (priceUsd: number, observedAt: number): PriceObservation => ({ priceUsd, observedAt, source: "stock-venue" });
const waiting = (kind: OrderKind, levelUsd: number, pendingSince: number | null = null): WatchedOrder => ({
  kind,
  levelUsd,
  status: "open",
  pendingSince,
  expiresAt: null,
});
/** A ready order. With no `triggeredAt` it carries no record of when it
 *  became ready, and nothing then holds it for its first minute. */
const ready = (kind: OrderKind, levelUsd: number, triggerCount?: number, triggeredAt?: number | null): WatchedOrder => ({
  kind,
  levelUsd,
  status: "triggered",
  pendingSince: null,
  expiresAt: null,
  ...(triggerCount === undefined ? {} : { triggerCount }),
  ...(triggeredAt === undefined ? {} : { triggeredAt }),
});
/** A price this share PAST the level (the side on which the order is reached). */
const past = (kind: OrderKind, level: number, by = 0.05) => (ORDER_WAITS_ABOVE[kind] ? level * (1 + by) : level * (1 - by));
/** A price this share SHORT of the level (the side the order waits on). */
const short = (kind: OrderKind, level: number, by = 0.05) => (ORDER_WAITS_ABOVE[kind] ? level * (1 - by) : level * (1 + by));

const eq = (a: unknown, b: unknown) => isDeepStrictEqual(a, b);
const near = (a: number | null | undefined, b: number) => typeof a === "number" && Math.abs(a - b) <= Math.abs(b) * 1e-12;
/** A decision against the one it must be, field for field. */
const is = (d: Decision, expected: Decision) => isDeepStrictEqual(d, expected);
/** The decisions that change an order. */
const moves = (d: Decision) => d.type !== "none" && d.type !== "unpriced";

// ── The policy in use is the constants, each by its own name ──
check(
  "the default policy is the constants",
  eq(DEFAULT_WATCH_POLICY, {
    maxPriceAgeMs: MAX_PRICE_AGE_MS,
    maxClockSkewMs: MAX_CLOCK_SKEW_MS,
    confirmAfterMs: CONFIRM_AFTER_MS,
    stockConfirmAfterMs: STOCK_CONFIRM_AFTER_MS,
    confirmWithinMs: CONFIRM_WITHIN_MS,
    rearmBandFraction: REARM_BAND_FRACTION,
    rearmAfterMs: REARM_AFTER_MS,
    maxTriggers: MAX_TRIGGERS_PER_ORDER,
  }),
  show(DEFAULT_WATCH_POLICY)
);
// The checks below lean on these; a tuning that broke one would make the rules
// themselves impossible to keep, so it is said here first.
check("a second sighting can come inside the window", CONFIRM_AFTER_MS > 0 && CONFIRM_AFTER_MS < CONFIRM_WITHIN_MS);
check(
  "a stock's second sighting waits for the feed's next answer (each is kept a minute), and can come well inside the window",
  STOCK_CONFIRM_AFTER_MS >= 60_000 && STOCK_CONFIRM_AFTER_MS > CONFIRM_AFTER_MS && 2 * STOCK_CONFIRM_AFTER_MS <= CONFIRM_WITHIN_MS
);
check("the band is a share of the level, over nothing and under all of it", REARM_BAND_FRACTION > 0 && REARM_BAND_FRACTION < 1);
check("an order may become ready at least once", MAX_TRIGGERS_PER_ORDER >= 1);
check("a ready order is held at least as long as it took to confirm it", REARM_AFTER_MS > 0 && REARM_AFTER_MS >= CONFIRM_AFTER_MS && REARM_AFTER_MS >= STOCK_CONFIRM_AFTER_MS);

// ─────────────────────────── Rule 1: no price is not a price ───────────────────────────
{
  // Each of these is a reading that must decide NOTHING, and each carries a
  // price far past the level: if it were used, a waiting order would start
  // counting, a counting one would become ready and a ready one would go back.
  const bad: [string, (kind: OrderKind, now: number) => PriceObservation | null | undefined, "no-price" | "old-price" | "bad-price"][] = [
    ["no reading (null)", () => null, "no-price"],
    ["no reading (undefined)", () => undefined, "no-price"],
    ["a price of zero", (_k, now) => obs(0, now), "bad-price"],
    ["a price under zero", (_k, now) => obs(-50, now), "bad-price"],
    ["a price that is not a number (NaN)", (_k, now) => obs(Number.NaN, now), "bad-price"],
    ["a price without end", (_k, now) => obs(Number.POSITIVE_INFINITY, now), "bad-price"],
    ["a price that is text", (k, now) => obs(String(past(k, 100)) as unknown as number, now), "bad-price"],
    ["a reading with no time (NaN)", (k) => obs(past(k, 100), Number.NaN), "bad-price"],
    ["a reading with a time without end", (k) => obs(past(k, 100), Number.POSITIVE_INFINITY), "bad-price"],
    ["a reading whose time is text", (k, now) => obs(past(k, 100), String(now) as unknown as number), "bad-price"],
    ["a reading one millisecond too old", (k, now) => obs(past(k, 100), now - MAX_PRICE_AGE_MS - 1), "old-price"],
    ["a reading from an hour ago", (k, now) => obs(past(k, 100), now - 3_600_000), "old-price"],
    ["a reading stamped one millisecond too far ahead", (k, now) => obs(past(k, 100), now + MAX_CLOCK_SKEW_MS + 1), "bad-price"],
    ["a reading stamped a minute ahead", (k, now) => obs(past(k, 100), now + 60_000), "bad-price"],
  ];
  for (const kind of ORDER_KINDS) {
    // A waiting order; one whose count is exactly old enough that ANY usable
    // reading past the level would make it ready; and a ready one that any
    // usable reading short of the level by the band would send back.
    const states: [string, WatchedOrder, (o: PriceObservation | null | undefined) => PriceObservation | null | undefined][] = [
      ["waiting", waiting(kind, 100), (o) => o],
      ["counting", waiting(kind, 100, T - CONFIRM_AFTER_MS), (o) => o],
      // For the ready order the same bad reading, with its price turned to the far side.
      ["ready", ready(kind, 100), (o) => (o && typeof o.priceUsd === "number" && o.priceUsd > 0 && Number.isFinite(o.priceUsd) ? { ...o, priceUsd: short(kind, 100, 0.5) } : o)],
    ];
    for (const [stateName, order, turn] of states) {
      for (const [what, make, why] of bad) {
        const d = evaluateOrder(order, turn(make(kind, T)), T);
        check(`${kind}, ${stateName}: ${what} decides nothing`, d.type === "unpriced" && d.why === why, show(d));
      }
    }
  }

  // The edges of "old" and "ahead", on the reading alone.
  const usable = (o: PriceObservation | null, now: number) => usablePrice(o, now);
  check("a reading exactly as old as the limit is still a price", eq(usable(obs(5, T - MAX_PRICE_AGE_MS), T), { ok: true, priceUsd: 5, observedAt: T - MAX_PRICE_AGE_MS }));
  check("one millisecond older is not", eq(usable(obs(5, T - MAX_PRICE_AGE_MS - 1), T), { ok: false, why: "old-price" }));
  check("a reading stamped exactly as far ahead as the clock may be off is a reading from now", eq(usable(obs(5, T + MAX_CLOCK_SKEW_MS), T), { ok: true, priceUsd: 5, observedAt: T }));
  check("one millisecond further ahead is refused", eq(usable(obs(5, T + MAX_CLOCK_SKEW_MS + 1), T), { ok: false, why: "bad-price" }));
  check("a reading from this very millisecond is itself", eq(usable(obs(5, T), T), { ok: true, priceUsd: 5, observedAt: T }));
  check("the smallest price there is, is a price", usable(obs(Number.MIN_VALUE, T), T).ok === true);
  check("no reading at all is no price", eq(usable(null, T), { ok: false, why: "no-price" }));

  // A count started from a reading stamped ahead starts at the clock, never
  // in the future: a count that began "later than now" could be confirmed by
  // a reading that is in truth older than it.
  const ahead = evaluateOrder(waiting("stop-loss", 100), obs(90, T + MAX_CLOCK_SKEW_MS), T);
  check("a first sighting stamped ahead of the clock starts its count at the clock", is(ahead, { type: "pending", since: T, priceUsd: 90, observedAt: T }), show(ahead));

  // The other way round: a reading at the edge of old is still judged in full.
  const oldButGood = evaluateOrder(waiting("stop-loss", 100, T - MAX_PRICE_AGE_MS - CONFIRM_AFTER_MS), obs(90, T - MAX_PRICE_AGE_MS), T);
  check("a reading at the very edge of old still confirms a count", oldButGood.type === "trigger", show(oldButGood));
}

// ─────────────────────────── Rule 3: reaching is inclusive ───────────────────────────
{
  for (const kind of ORDER_KINDS) {
    const above = ORDER_WAITS_ABOVE[kind];
    check(`${kind}: at the level is reached`, levelReached(kind, 100, 100));
    check(`${kind}: past the level is reached`, levelReached(kind, above ? 100.01 : 99.99, 100));
    check(`${kind}: a hair short of the level is not`, !levelReached(kind, above ? 99.999999 : 100.000001, 100));
    check(`${kind}: the next number a double can hold short of the level is not reached`, !levelReached(kind, above ? 99.99999999999999 : 100.00000000000001, 100));

    // The whole confirmation with the price exactly ON the level, twice.
    const first = evaluateOrder(waiting(kind, 100), obs(100, T), T);
    check(`${kind}: a first sighting exactly at the level starts the count`, is(first, { type: "pending", since: T, priceUsd: 100, observedAt: T }), show(first));
    const second = evaluateOrder(waiting(kind, 100, T), obs(100, T + CONFIRM_AFTER_MS), T + CONFIRM_AFTER_MS);
    check(`${kind}: a second sighting exactly at the level makes it ready`, is(second, { type: "trigger", priceUsd: 100, observedAt: T + CONFIRM_AFTER_MS }), show(second));

    // And a sub-cent level, where "at" is one float against the same float.
    const tiny = 0.00000031;
    const tinyAt = evaluateOrder(waiting(kind, tiny, T), obs(tiny, T + CONFIRM_AFTER_MS), T + CONFIRM_AFTER_MS);
    check(`${kind}: a sub-cent level is reached at itself`, tinyAt.type === "trigger", show(tinyAt));
    const tinyShort = evaluateOrder(waiting(kind, tiny, T), obs(above ? 0.00000030999 : 0.00000031001, T + CONFIRM_AFTER_MS), T + CONFIRM_AFTER_MS);
    check(`${kind}: and not reached a hair short of it`, tinyShort.type === "clear-pending", show(tinyShort));
  }
}

// ─────────────────────────── Rule 2: seen reached twice ───────────────────────────
{
  for (const kind of ORDER_KINDS) {
    const p = past(kind, 100);
    const s = short(kind, 100);

    const first = evaluateOrder(waiting(kind, 100), obs(p, T), T);
    check(`${kind}: one sighting never makes it ready, however far past`, first.type === "pending" && evaluateOrder(waiting(kind, 100), obs(past(kind, 100, 0.9), T), T).type === "pending", show(first));
    check(`${kind}: the count starts at the reading's own time`, is(first, { type: "pending", since: T, priceUsd: p, observedAt: T }), show(first));

    const at = (ms: number) => evaluateOrder(waiting(kind, 100, T), obs(p, T + ms), T + ms);
    check(`${kind}: a second sighting one millisecond too soon does not confirm`, is(at(CONFIRM_AFTER_MS - 1), { type: "none", priceUsd: p, observedAt: T + CONFIRM_AFTER_MS - 1 }), show(at(CONFIRM_AFTER_MS - 1)));
    check(`${kind}: one second after the first does not either`, at(SEC).type === "none");
    check(`${kind}: at exactly the wait it does`, is(at(CONFIRM_AFTER_MS), { type: "trigger", priceUsd: p, observedAt: T + CONFIRM_AFTER_MS }), show(at(CONFIRM_AFTER_MS)));
    check(`${kind}: and anywhere inside the window`, at(CONFIRM_AFTER_MS + 1).type === "trigger" && at((CONFIRM_AFTER_MS + CONFIRM_WITHIN_MS) / 2).type === "trigger");
    check(`${kind}: at exactly the end of the window it still does`, at(CONFIRM_WITHIN_MS).type === "trigger", show(at(CONFIRM_WITHIN_MS)));
    const late = at(CONFIRM_WITHIN_MS + 1);
    check(
      `${kind}: one millisecond after the window the count starts again, from the new reading`,
      is(late, { type: "pending", since: T + CONFIRM_WITHIN_MS + 1, priceUsd: p, observedAt: T + CONFIRM_WITHIN_MS + 1 }),
      show(late)
    );

    // One cached answer read twice is ONE reading: the clock moves on, the
    // reading's own time does not.
    for (const later of [0, CONFIRM_AFTER_MS, CONFIRM_AFTER_MS + 5 * SEC, MAX_PRICE_AGE_MS]) {
      const again = evaluateOrder(waiting(kind, 100, T), obs(p, T), T + later);
      check(`${kind}: the same reading looked at again ${later / SEC}s later confirms nothing`, is(again, { type: "none", priceUsd: p, observedAt: T }), show(again));
    }
    // And the other way: two looks a second apart, on readings far enough apart, do confirm.
    const twoReadings = evaluateOrder(waiting(kind, 100, T - CONFIRM_AFTER_MS), obs(p, T), T + SEC);
    check(`${kind}: it is the readings' own times that are compared, not the looks'`, twoReadings.type === "trigger", show(twoReadings));

    // A reading from BEFORE the first sighting says nothing new, whichever
    // side of the level it is on: it can neither confirm that sighting nor
    // un-see it. (Two looks can overlap, and the slower one's reading is the
    // older.)
    const olderPast = evaluateOrder(waiting(kind, 100, T), obs(p, T - 20 * SEC), T + SEC);
    check(`${kind}: a reading older than the first sighting, past the level, says nothing`, is(olderPast, { type: "none", priceUsd: p, observedAt: T - 20 * SEC }), show(olderPast));
    const olderShort = evaluateOrder(waiting(kind, 100, T), obs(s, T - 20 * SEC), T + SEC);
    check(`${kind}: a reading older than the first sighting, short of the level, says nothing either: the count is kept`, is(olderShort, { type: "none", priceUsd: s, observedAt: T - 20 * SEC }), show(olderShort));
    const hairOlder = evaluateOrder(waiting(kind, 100, T), obs(s, T - 1), T + SEC);
    check(`${kind}: ... even a reading one millisecond older`, hairOlder.type === "none", show(hairOlder));
    const sameMoment = evaluateOrder(waiting(kind, 100, T), obs(s, T), T + SEC);
    check(`${kind}: a reading short of the level from the very moment of the sighting, or after it, does drop the count`, sameMoment.type === "clear-pending" && evaluateOrder(waiting(kind, 100, T), obs(s, T + 1), T + SEC).type === "clear-pending", show(sameMoment));
    // And however long ago the count began, an older reading cannot confirm it.
    const olderLong = evaluateOrder(waiting(kind, 100, T), obs(past(kind, 100, 0.5), T - MAX_PRICE_AGE_MS), T);
    check(`${kind}: an older reading far past the level never makes the order ready`, olderLong.type === "none", show(olderLong));

    // A sighting that does not hold.
    const gone = evaluateOrder(waiting(kind, 100, T), obs(s, T + CONFIRM_AFTER_MS), T + CONFIRM_AFTER_MS);
    check(`${kind}: a sighting that did not hold drops the count`, is(gone, { type: "clear-pending", priceUsd: s, observedAt: T + CONFIRM_AFTER_MS }), show(gone));
    const goneSoon = evaluateOrder(waiting(kind, 100, T), obs(s, T + SEC), T + SEC);
    check(`${kind}: ... at once, without waiting for the second look's time`, goneSoon.type === "clear-pending", show(goneSoon));
    const nothing = evaluateOrder(waiting(kind, 100), obs(s, T), T);
    check(`${kind}: short of the level with no count: nothing to drop`, is(nothing, { type: "none", priceUsd: s, observedAt: T }), show(nothing));
    // After the drop the next sighting is a first sighting again.
    const afresh = evaluateOrder(waiting(kind, 100, null), obs(p, T + 2 * CONFIRM_AFTER_MS), T + 2 * CONFIRM_AFTER_MS);
    check(`${kind}: after the drop a sighting is a first sighting again`, afresh.type === "pending", show(afresh));
  }

  // ── A stock's two sightings are a full minute apart ──
  // Its price is one feed's, and one answer of it is kept a minute: two
  // sightings closer than that can be the same answer, asked for by two
  // processes that each stamped it with their own time.
  for (const kind of ORDER_KINDS) {
    const p = past(kind, 100);
    const s = short(kind, 100);
    const at = (ms: number, reading = feed) => evaluateOrder(waiting(kind, 100, T), reading(p, T + ms), T + ms);
    check(`${kind} on a stock: the wait that confirms a launch does not confirm a stock`, at(CONFIRM_AFTER_MS, obs).type === "trigger" && at(CONFIRM_AFTER_MS).type === "none", show(at(CONFIRM_AFTER_MS)));
    check(`${kind} on a stock: one millisecond short of the minute does not`, is(at(STOCK_CONFIRM_AFTER_MS - 1), { type: "none", priceUsd: p, observedAt: T + STOCK_CONFIRM_AFTER_MS - 1 }), show(at(STOCK_CONFIRM_AFTER_MS - 1)));
    check(`${kind} on a stock: at the minute it does`, is(at(STOCK_CONFIRM_AFTER_MS), { type: "trigger", priceUsd: p, observedAt: T + STOCK_CONFIRM_AFTER_MS }), show(at(STOCK_CONFIRM_AFTER_MS)));
    check(`${kind} on a stock: the window is the same one`, at(CONFIRM_WITHIN_MS).type === "trigger" && at(CONFIRM_WITHIN_MS + 1).type === "pending");
    check(`${kind} on a stock: one look back on the waiting side inside that minute drops the count`, evaluateOrder(waiting(kind, 100, T), feed(s, T + 30 * SEC), T + 30 * SEC).type === "clear-pending");
    check(`${kind} on a stock: the first sighting is no different`, is(evaluateOrder(waiting(kind, 100), feed(p, T), T), { type: "pending", since: T, priceUsd: p, observedAt: T }));
    const lone = (gap: number): string => evaluateOrder(waiting(kind, 100, T), { priceUsd: p, observedAt: T + gap, source: "solana-curve", oneAnswer: true }, T + gap).type;
    check(`${kind} on a launch whose rate is one answer waits the same minute`, lone(CONFIRM_AFTER_MS) === "none" && lone(STOCK_CONFIRM_AFTER_MS - 1) === "none" && lone(STOCK_CONFIRM_AFTER_MS) === "trigger");
    check(`${kind} on a stock: the minute is the policy's`, evaluateOrder(waiting(kind, 100, T), feed(p, T + SEC), T + SEC, { ...DEFAULT_WATCH_POLICY, stockConfirmAfterMs: SEC }).type === "trigger");
  }

  // ── Time only runs forward ──
  // A reading older than one the order has already been judged against is not
  // the news, whatever it would have said and whatever state the order is in.
  for (const kind of ORDER_KINDS) {
    const p = past(kind, 100);
    const far = short(kind, 100, 0.5);
    const judgedAt = T - 5 * SEC;
    const states: [string, WatchedOrder, number, Decision["type"]][] = [
      ["waiting", waiting(kind, 100), p, "pending"],
      ["counting, and the reading would confirm", waiting(kind, 100, T - 60 * SEC), p, "trigger"],
      ["counting, and the reading would drop the count", waiting(kind, 100, T - 60 * SEC), far, "clear-pending"],
      ["ready, and the reading would send it back", ready(kind, 100, 1, T - 10 * 60_000), far, "rearm"],
    ];
    for (const [name, order, price, would] of states) {
      const seen = { ...order, lastPriceAt: judgedAt };
      const older = evaluateOrder(seen, obs(price, judgedAt - 1), T);
      check(`${kind}, ${name}: a reading one millisecond older than the last one it was judged on decides nothing`, is(older, { type: "none", priceUsd: price, observedAt: judgedAt - 1 }), show(older));
      check(`${kind}, ${name}: one from that very moment, or later, is judged`, evaluateOrder(seen, obs(price, judgedAt), T).type === would && evaluateOrder(seen, obs(price, T), T).type === would, show(evaluateOrder(seen, obs(price, judgedAt), T)));
      check(`${kind}, ${name}: with no last reading, any fresh one is judged`, evaluateOrder({ ...order, lastPriceAt: null }, obs(price, judgedAt - 1), T).type === would && evaluateOrder(order, obs(price, judgedAt - 1), T).type === would);
      check(`${kind}, ${name}: an end date still ends it, whatever the reading's age`, evaluateOrder({ ...seen, expiresAt: T }, obs(price, judgedAt - 1), T).type === "expire");
      check(`${kind}, ${name}: a reading too old to be a price is still said to be that`, is(evaluateOrder(seen, obs(price, T - MAX_PRICE_AGE_MS - 1), T), { type: "unpriced", why: "old-price" }));
    }
  }

  // The count and the reading's age meet: a first sighting almost as old as
  // the window, confirmed by a reading that is itself almost too old.
  const edge = evaluateOrder(waiting("stop-loss", 100, T - CONFIRM_WITHIN_MS - MAX_PRICE_AGE_MS), obs(90, T - MAX_PRICE_AGE_MS), T);
  check("the window is measured between the two readings, whatever the clock says now", edge.type === "trigger", show(edge));
}

// ─────────────────────────── Rule 4: back to waiting, but not on a hair ───────────────────────────
{
  for (const kind of ORDER_KINDS) {
    const above = ORDER_WAITS_ABOVE[kind];
    // A level of 100 makes the band exactly 1, so every edge below is a
    // figure a double holds exactly.
    const inside = above ? 99.5 : 100.5;
    const edgeOfBand = above ? 99 : 101;
    const justPast = above ? 98.99 : 101.01;
    const far = above ? 20 : 500;

    const j = (price: number) => evaluateOrder(ready(kind, 100), obs(price, T), T);
    check(`${kind}: ready, price on the level: stays ready`, is(j(100), { type: "none", priceUsd: 100, observedAt: T }), show(j(100)));
    check(`${kind}: ready, price further past the level: stays ready`, j(past(kind, 100)).type === "none" && j(past(kind, 100, 0.9)).type === "none");
    check(`${kind}: ready, price back inside the band: stays ready`, j(inside).type === "none", show(j(inside)));
    check(`${kind}: ready, price back exactly to the band's edge: stays ready`, j(edgeOfBand).type === "none", show(j(edgeOfBand)));
    check(`${kind}: ready, price a cent past the band: waits again`, is(j(justPast), { type: "rearm", priceUsd: justPast, observedAt: T }), show(j(justPast)));
    check(`${kind}: ready, price far back: waits again`, j(far).type === "rearm", show(j(far)));

    check(`${kind}: levelLeft is strict at the band's edge`, !levelLeft(kind, edgeOfBand, 100) && levelLeft(kind, justPast, 100) && !levelLeft(kind, 100, 100) && !levelLeft(kind, inside, 100));
    check(`${kind}: levelLeft is never true on the reached side`, !levelLeft(kind, past(kind, 100), 100) && !levelLeft(kind, past(kind, 100, 0.99), 100));
    check(`${kind}: with no band, "left" is exactly "not reached"`, [20, 99, 99.99, 100, 100.01, 101, 500].every((price) => levelLeft(kind, price, 100, 0) === !levelReached(kind, price, 100)));
    check(`${kind}: with a band, there are prices that are neither reached nor left`, !levelReached(kind, inside, 100) && !levelLeft(kind, inside, 100));
    check(`${kind}: no price is both reached and left`, [20, 98.99, 99, 99.5, 100, 100.5, 101, 101.01, 500].every((price) => !(levelReached(kind, price, 100) && levelLeft(kind, price, 100))));

    // The band is a share of the level, so it scales from a sub-cent token to a stock.
    for (const level of [0.00000031, 0.0042, 7.25, 1400, 250_000]) {
      const band = level * REARM_BAND_FRACTION;
      const edge = above ? level - band : level + band;
      const hairPast = above ? edge * (1 - 1e-9) : edge * (1 + 1e-9);
      const hairInside = above ? edge * (1 + 1e-9) : edge * (1 - 1e-9);
      check(`${kind} at ${level}: a hair past the band goes back`, evaluateOrder(ready(kind, level), obs(hairPast, T), T).type === "rearm");
      check(`${kind} at ${level}: a hair inside it stays ready`, evaluateOrder(ready(kind, level), obs(hairInside, T), T).type === "none");
    }

    // A ready order is never sent anywhere but back: whatever the price, it
    // cannot start a count, drop one or become ready "again".
    const everywhere = [0.0001, 20, 98.99, 99, 99.5, 100, 100.5, 101, 101.01, 500, 1e9].map((price) => j(price).type);
    check(`${kind}: a ready order is only ever left ready or sent back`, everywhere.every((t) => t === "none" || t === "rearm"), show(everywhere));

    // A policy with another band is honoured.
    const wide = { ...DEFAULT_WATCH_POLICY, rearmBandFraction: 0.1 };
    check(`${kind}: a wider band in the policy holds the order longer`, evaluateOrder(ready(kind, 100), obs(justPast, T), T, wide).type === "none" && evaluateOrder(ready(kind, 100), obs(above ? 89.9 : 110.1, T), T, wide).type === "rearm");

    // ── Not in a hurry: ready for at least a minute ──
    // Only a reading taken a full REARM_AFTER_MS AFTER the order became ready
    // can send it back, however far the price has gone. A reading from before
    // then says nothing about now, and the minute keeps a price that crosses
    // a level back and forth from making the order ready on every look.
    const since = T - 10 * 60_000;
    const held = (readFor: number, price: number, policy = DEFAULT_WATCH_POLICY) =>
      evaluateOrder(ready(kind, 100, 1, since), obs(price, since + readFor), since + readFor, policy);
    check(`${kind}: ready for a second, price far back: still ready`, is(held(1_000, far), { type: "none", priceUsd: far, observedAt: since + 1_000 }), show(held(1_000, far)));
    check(`${kind}: one millisecond short of the minute: still ready`, held(REARM_AFTER_MS - 1, far).type === "none");
    check(`${kind}: at the minute exactly, it may go back`, is(held(REARM_AFTER_MS, far), { type: "rearm", priceUsd: far, observedAt: since + REARM_AFTER_MS }), show(held(REARM_AFTER_MS, far)));
    check(`${kind}: after the minute, the band is still the rule: inside it, ready`, held(REARM_AFTER_MS, inside).type === "none" && held(5 * REARM_AFTER_MS, edgeOfBand).type === "none" && held(5 * REARM_AFTER_MS, justPast).type === "rearm");
    // It is the READING's own time that must be a minute on, not the look's.
    const oldReading = evaluateOrder(ready(kind, 100, 1, since), obs(far, since + REARM_AFTER_MS - 1), since + REARM_AFTER_MS + 30_000);
    check(`${kind}: a look after the minute, on a reading from before it, does not send it back`, oldReading.type === "none", show(oldReading));
    const beforeReady = evaluateOrder(ready(kind, 100, 1, since), obs(far, since - 5_000), since + 1_000);
    check(`${kind}: a reading from before it became ready says nothing`, beforeReady.type === "none", show(beforeReady));
    check(`${kind}: the minute is the policy's`, held(1_000, far, { ...DEFAULT_WATCH_POLICY, rearmAfterMs: 0 }).type === "rearm" && held(REARM_AFTER_MS, far, { ...DEFAULT_WATCH_POLICY, rearmAfterMs: 5 * 60_000 }).type === "none");
    check(`${kind}: an order with no record of when it became ready is not held`, evaluateOrder(ready(kind, 100, 1, null), obs(far, T), T).type === "rearm" && evaluateOrder(ready(kind, 100, 1), obs(far, T), T).type === "rearm");
    check(`${kind}: inside its first minute an end date still ends it, and no price still decides nothing`, evaluateOrder({ ...ready(kind, 100, 1, since), expiresAt: since + 1_000 }, obs(far, since + 1_000), since + 1_000).type === "expire" && evaluateOrder(ready(kind, 100, 1, since), null, since + 1_000).type === "unpriced");

    // ── The bound on how many times an order may become ready ──
    const atBound = (count: number | undefined, price: number, policy = DEFAULT_WATCH_POLICY) => evaluateOrder(ready(kind, 100, count), obs(price, T), T, policy);
    check(`${kind}: one short of the bound, a ready order still goes back`, atBound(MAX_TRIGGERS_PER_ORDER - 1, far).type === "rearm");
    check(`${kind}: at the bound it stays ready however far the price goes back`, is(atBound(MAX_TRIGGERS_PER_ORDER, far), { type: "none", priceUsd: far, observedAt: T }) && atBound(MAX_TRIGGERS_PER_ORDER, justPast).type === "none", show(atBound(MAX_TRIGGERS_PER_ORDER, far)));
    check(`${kind}: and past the bound`, atBound(MAX_TRIGGERS_PER_ORDER + 1, far).type === "none" && atBound(10 * MAX_TRIGGERS_PER_ORDER, far).type === "none");
    check(`${kind}: an order that carries no count has none: it goes back`, atBound(undefined, far).type === "rearm" && atBound(0, far).type === "rearm");
    check(`${kind}: the bound is the policy's`, atBound(3, far, { ...DEFAULT_WATCH_POLICY, maxTriggers: 3 }).type === "none" && atBound(2, far, { ...DEFAULT_WATCH_POLICY, maxTriggers: 3 }).type === "rearm");
    check(`${kind}: at the bound, no price still decides nothing`, evaluateOrder(ready(kind, 100, MAX_TRIGGERS_PER_ORDER), null, T).type === "unpriced");
    check(`${kind}: at the bound, an end date still ends it`, evaluateOrder({ ...ready(kind, 100, MAX_TRIGGERS_PER_ORDER), expiresAt: T }, obs(far, T), T).type === "expire");
  }
}

// ─────────────────────────── Rule 5: an end date is an end date ───────────────────────────
{
  for (const kind of ORDER_KINDS) {
    const p = past(kind, 100);
    const states: [string, WatchedOrder][] = [
      ["waiting", waiting(kind, 100)],
      ["counting", waiting(kind, 100, T - CONFIRM_AFTER_MS)],
      ["ready", ready(kind, 100)],
    ];
    for (const [stateName, order] of states) {
      const ending = { ...order, expiresAt: T };
      check(`${kind}, ${stateName}: at its end date it ends, with no price`, is(evaluateOrder(ending, null, T), { type: "expire" }));
      check(`${kind}, ${stateName}: ... with an old price`, evaluateOrder(ending, obs(p, T - 3_600_000), T).type === "expire");
      check(`${kind}, ${stateName}: ... with a price that is not one`, evaluateOrder(ending, obs(Number.NaN, T), T).type === "expire");
      check(`${kind}, ${stateName}: ... and with a price that would have made it ready or sent it back`, evaluateOrder(ending, obs(p, T), T).type === "expire" && evaluateOrder(ending, obs(short(kind, 100, 0.5), T), T).type === "expire");
      check(`${kind}, ${stateName}: long after its end date too`, evaluateOrder(ending, obs(p, T + 86_400_000), T + 86_400_000).type === "expire");
      const notYet = evaluateOrder({ ...order, expiresAt: T + 1 }, obs(p, T), T);
      check(`${kind}, ${stateName}: one millisecond before its end date it is judged as ever`, notYet.type !== "expire" && is(notYet, evaluateOrder(order, obs(p, T), T)), show(notYet));
      check(`${kind}, ${stateName}: with no end date it never ends`, evaluateOrder(order, null, T + 10 * 365 * 86_400_000).type === "unpriced");
    }
  }
}

// ─────────────────────────── Rule 6: a split is not a fall ───────────────────────────
{
  // A buy at $400 of a stock at $500, one token of which is one share.
  const order = { sharesPerToken: 1, levelUsd: 400, placedPriceUsd: 500, triggeredPriceUsd: null };
  /** The stock's price in the feed's shares, one token standing for so many. */
  const told = (sharesPerToken: number | undefined, priceUsd: number): PriceObservation => ({ ...feed(priceUsd, T), ...(sharesPerToken === undefined ? {} : { sharesPerToken }) });

  // The order, by the token's own word.
  const ten = splitInto(order, 10);
  check("ten new shares for one: the level and the price it was placed at are a tenth", eq(ten, { sharesPerToken: 10, levelUsd: 40, placedPriceUsd: 50, triggeredPriceUsd: null }), show(ten));
  const ready = splitInto({ ...order, triggeredPriceUsd: 399 }, 10);
  check("... and the price it was ready at", near(ready?.triggeredPriceUsd, 39.9), show(ready));
  const one = splitInto({ ...order, sharesPerToken: 8 }, 1);
  check("shares put together, one for eight: eight times as much", eq(one, { sharesPerToken: 1, levelUsd: 3_200, placedPriceUsd: 4_000, triggeredPriceUsd: null }), show(one));

  // A reading, in the shares of the order it is for.
  const its = inShares(told(10, 50), 1);
  check("a reading in ten shares to the token, for an order in one: ten times the price of a share, and the rest as it was", eq(its, { ...told(10, 50), priceUsd: 500, sharesPerToken: 1 }), show(its));
  check("... and the other way round", eq(inShares(told(1, 500), 10), { ...told(1, 500), priceUsd: 50, sharesPerToken: 10 }));

  // What moves the count and is no split.
  const same = told(1, 390);
  check("the same shares as before: nothing", splitInto(order, 1) === null && inShares(same, 1) === same);
  check("a dividend, a year of them, or a share in ten given to each holder: nothing, and the level stays where its owner set it", [1.0028, 1.02, 1.118751, 1.1, 1 / 1.1].every((is) => {
    const reading = told(is, 390);
    return splitInto(order, is) === null && inShares(reading, 1) === reading;
  }));
  for (const [what, is, moves] of [
    ["a hair under a fifth more", SPLIT_FROM - 1e-9, false],
    ["a fifth more", SPLIT_FROM, true],
    ["six for five", 6 / 5, true],
    ["five for four", 5 / 4, true],
    ["a hair under a fifth less", 1 / SPLIT_FROM + 1e-9, false],
    ["five for six", 5 / 6, true],
  ] as const) {
    const reading = told(is, 400);
    check(`${what}: ${moves ? "a split, for the order and for a reading" : "it stays as it is"}`, (splitInto(order, is) !== null) === moves && (inShares(reading, 1) !== reading) === moves);
  }

  check("the same is asked by the factor alone", [SPLIT_FROM, 10, 1 / SPLIT_FROM, 0.1].every(isSplit) && ![1, 1.19, 1 / 1.19].some(isSplit));

  // Of what nothing is known, nothing is done.
  const reading = told(10, 50);
  check("a launch has no shares: its order stays, and its reading is as told", splitInto({ ...order, sharesPerToken: null }, 10) === null && inShares(reading, null) === reading);
  check("a token that does not say, or says a number that is none, moves no order", [null, 0, -8, Number.NaN, Number.POSITIVE_INFINITY].every((is) => [1, 8].every((was) => splitInto({ ...order, sharesPerToken: was }, is) === null)));
  check("nor is an order moved whose own count is none", [0, -1, Number.NaN].every((was) => splitInto({ ...order, sharesPerToken: was }, 10) === null));
  check("a reading that does not say its shares, or says a number that is none, is taken as told", [undefined, 0, -8, Number.NaN, Number.POSITIVE_INFINITY].every((is) => {
    const odd = told(is, 50);
    return [1, 8].every((count) => inShares(odd, count) === odd);
  }));
  check("... and so is one for an order whose count is none", [0, -1, Number.NaN].every((count) => inShares(reading, count) === reading));

  // What it is for. The stock is at $500, or $50 in the new shares, and the
  // buy at $400 is no nearer to being reached than it was.
  const buy = waiting("limit-buy", order.levelUsd);
  check("judged by the new share's price as told, the buy would look reached", evaluateOrder(buy, told(10, 50), T).type === "pending");
  check("in its own shares it is not", evaluateOrder(buy, its, T).type === "none");
  check("... nor in the new ones, once it is put into them", evaluateOrder({ ...buy, levelUsd: ten?.levelUsd ?? Number.NaN }, told(10, 50), T).type === "none");

  // And whatever count the reading has, right or wrong, the order is on the
  // side of its level that it is on: the token's own price has not moved.
  let state = 20261224;
  const rand = () => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return (state >>> 8) / 2 ** 23;
  };
  let crossed = 0;
  let moved = 0;
  let there = 0;
  for (let i = 0; i < 20_000; i += 1) {
    const kind = ORDER_KINDS[i % ORDER_KINDS.length];
    const was = 10 ** (rand() * 3 - 1);
    const is = was * 10 ** (rand() * 3 - 1.5);
    const token = 10 ** (rand() * 5 - 1);
    const level = (token / was) * (0.5 + rand());
    if (!isSplit(was / is) || Math.abs(level / (token / was) - 1) < 1e-9) continue;
    const next = splitInto({ sharesPerToken: was, levelUsd: level, placedPriceUsd: token / was, triggeredPriceUsd: null }, is);
    if (next === null) break;
    moved += 1;
    const onItsSide = levelReached(kind, token / was, level);
    if (levelReached(kind, inShares(told(is, token / is), was).priceUsd, level) !== onItsSide) crossed += 1;
    if (levelReached(kind, token / is, next.levelUsd) !== onItsSide) crossed += 1;
    const back = splitInto(next, was);
    if (back && Math.abs(back.levelUsd / level - 1) < 1e-12 && back.sharesPerToken === was) there += 1;
  }
  check(`over ${moved} splits of every size, no reading and no split puts an order on the other side of its level`, moved > 10_000 && crossed === 0, `${crossed} of ${moved}`);
  check("... and one taken back leaves the order as it was", there === moved, `${there} of ${moved}`);
  check("its history says both counts", splitLine(1, 10) === "1 to 10 shares to the token", splitLine(1, 10));

  // Which of two counts a level was set in.
  for (const [level, a, b, want] of [
    [140, 1_500, 150, "b"],
    [1_400, 1_500, 150, "a"],
    [14_000, 1_500, 15_000, "b"],
    [1_400, 1_500, 15_000, "a"],
    [300, 1_500, 150, "b"],
    // By how many times, not by how many dollars.
    [600, 1_500, 150, "a"],
    [90, 100, 100, "a"],
  ] as const) {
    check(`a level of $${level}, where a share is $${a} or $${b}, was set by the $${want === "a" ? a : b}`, nearerTo(level, a, b) === want);
  }
}

// ─────────────────────────── A level that is not a level ───────────────────────────
{
  for (const kind of ORDER_KINDS) {
    for (const level of [0, -100, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const prices = [0.000001, 1, 100, 1e12];
      const asWaiting = prices.map((price) => evaluateOrder(waiting(kind, level), obs(price, T), T));
      const asCounting = prices.map((price) => evaluateOrder(waiting(kind, level, T - CONFIRM_AFTER_MS), obs(price, T), T));
      const asReady = prices.map((price) => evaluateOrder(ready(kind, level), obs(price, T), T));
      const all = [...asWaiting, ...asCounting, ...asReady];
      check(`${kind}: a level of ${level} never moves an order, at any price`, all.every((d) => d.type === "unpriced" && d.why === "bad-price"), show(all.map((d) => d.type)));
      check(`${kind}: ... and it still ends on its end date`, evaluateOrder({ ...waiting(kind, level), expiresAt: T }, obs(100, T), T).type === "expire");
    }
  }
}

// ─────────────────────────── Whole paths, look by look ───────────────────────────
// The evaluator decides; whoever calls it writes. This is that writer at its
// smallest, so that a path of prices can be judged as the watcher would judge
// it and the EXACT run of decisions asserted.

/** One look: seconds since the start, the price (null: no reading), and the
 *  reading's own time in seconds where it is not the look's (a cached answer). */
type Look = [at: number, price: number | null, observedAt?: number];

function walk(start: WatchedOrder, looks: readonly Look[], reading = obs): { decisions: string[]; order: WatchedOrder; becameReady: number } {
  const order: WatchedOrder = { ...start, triggerCount: start.triggerCount ?? 0 };
  const decisions: string[] = [];
  let becameReady = 0;
  for (const [at, price, readAt] of looks) {
    const now = T + at * SEC;
    const d = evaluateOrder(order, price === null ? null : reading(price, T + (readAt ?? at) * SEC), now);
    decisions.push(d.type === "unpriced" ? `unpriced:${d.why}` : d.type);
    // As the store keeps it: the newest reading it has been judged against.
    if (d.type !== "unpriced" && d.type !== "expire") order.lastPriceAt = Math.max(order.lastPriceAt ?? 0, d.observedAt);
    if (d.type === "pending") order.pendingSince = d.since;
    else if (d.type === "clear-pending") order.pendingSince = null;
    else if (d.type === "trigger") {
      order.status = "triggered";
      order.pendingSince = null;
      order.triggerCount = (order.triggerCount ?? 0) + 1;
      order.triggeredAt = now;
      becameReady += 1;
    } else if (d.type === "rearm") {
      order.status = "open";
      order.pendingSince = null;
      order.triggeredAt = null;
    } else if (d.type === "expire") break;
  }
  return { decisions, order, becameReady };
}
/** Looks fifteen seconds apart, as the watcher takes them, from `from` seconds in. */
const every15 = (prices: readonly (number | null)[], from = 0): Look[] => prices.map((price, i) => [from + i * 15, price]);
const same = (got: string[], want: string[]) => eq(got, want);

{
  // A wick: one look sees the stop's level touched, the next sees the price back.
  const wick = walk(waiting("stop-loss", 80), every15([100, 96, 79, 91, 95, 100, 97]));
  check(
    "a wick that touches a stop once and returns sets nothing off",
    same(wick.decisions, ["none", "none", "pending", "clear-pending", "none", "none", "none"]) && wick.becameReady === 0 && wick.order.status === "open" && wick.order.pendingSince === null,
    show(wick.decisions)
  );

  // Two wicks, each alone: the second does not confirm the first.
  const twoWicks = walk(waiting("stop-loss", 80), every15([100, 79, 95, 79, 95, 78, 96]));
  check(
    "wicks one look apart, with the price back in between, never add up",
    same(twoWicks.decisions, ["none", "pending", "clear-pending", "pending", "clear-pending", "pending", "clear-pending"]) && twoWicks.becameReady === 0,
    show(twoWicks.decisions)
  );

  // The same on the way up, for a take profit.
  const spike = walk(waiting("take-profit", 150), every15([120, 151, 149, 130]));
  check("a spike through a take profit that is gone by the next look sets nothing off", same(spike.decisions, ["none", "pending", "clear-pending", "none"]) && spike.becameReady === 0, show(spike.decisions));

  // Held for two looks: that is the rule, and it is the right answer with
  // the owner filling by hand.
  const held = walk(waiting("stop-loss", 80), every15([100, 79, 78, 70, 60]));
  check("a price held past a stop for two looks makes it ready, once", same(held.decisions, ["none", "pending", "trigger", "none", "none"]) && held.becameReady === 1, show(held.decisions));
}

{
  // A slow grind up through a take profit, a rest above it, and a slow grind
  // back: reached AT the level, ready one look later, held all the way back
  // down to the band's edge, and waiting again only past it (the band of a
  // level of 150 is 1.5, so the edge is 148.5).
  const grind = walk(
    waiting("take-profit", 150),
    every15([147, 148.2, 149, 149.9, 150, 150.4, 151, 152, 150.5, 150, 149.5, 148.5, 148.4, 149, 149.99, 150, 151, 151])
  );
  check(
    "a slow grind through the level, and back",
    same(grind.decisions, [
      "none", // 147
      "none", // 148.2
      "none", // 149
      "none", // 149.9: a hair short
      "pending", // 150: AT the level
      "trigger", // 150.4, fifteen seconds on
      "none", // 151
      "none", // 152
      "none", // 150.5
      "none", // 150: back on the level, still ready
      "none", // 149.5: short of it, inside the band
      "none", // 148.5: exactly the band's edge
      "rearm", // 148.4: past it
      "none", // 149
      "none", // 149.99
      "pending", // 150 again: its own two sightings
      "trigger", // 151
      "none",
    ]) && grind.becameReady === 2,
    show(grind.decisions)
  );
}

{
  // A price resting ON a limit buy's level, look after look, then breathing a
  // little either side of it. The order must become ready once and then sit
  // still: a level of 100 has a band of 1, so 101 is the edge.
  const resting = walk(waiting("limit-buy", 100), every15([100, 100, 100, 100, 100, 100, 100.5, 99.7, 101, 100, 100.9, 100]));
  check(
    "a price resting on the level makes the order ready once and never flips it",
    same(resting.decisions, ["pending", "trigger", "none", "none", "none", "none", "none", "none", "none", "none", "none", "none"]) && resting.becameReady === 1 && resting.order.status === "triggered",
    show(resting.decisions)
  );

  // Then it does leave, and comes back to rest: a first sighting that is
  // followed by a look just off the level starts again from nothing. (The
  // looks go on from where the first twelve stopped.)
  const leaves = walk(resting.order, every15([101.01, 100.5, 100, 100.5, 100, 100, 100], 180));
  check(
    "once past the band it waits again, and a rest that is broken between two looks counts from nothing",
    same(leaves.decisions, ["rearm", "none", "pending", "clear-pending", "pending", "trigger", "none"]) && leaves.order.triggerCount === 2,
    show(leaves.decisions)
  );
}

{
  // The venue's answer is cached for a minute: four looks see ONE reading.
  const cached = walk(waiting("stop-loss", 80), [
    [0, 79, 0],
    [15, 79, 0],
    [30, 79, 0],
    [45, 79, 0],
    [60, 79, 60],
    [75, 79, 60],
  ]);
  check(
    "one cached answer looked at four times is one sighting; the next answer confirms it",
    same(cached.decisions, ["pending", "none", "none", "none", "trigger", "none"]) && cached.becameReady === 1,
    show(cached.decisions)
  );

  // What the two limits cost together: a venue that answers less often than
  // the window is long can never confirm anything. Its reading goes old
  // (rule 1) before the next one comes, and the next one is too late to
  // confirm the first (rule 2), so the count starts again every time. Pinned
  // here so that whoever writes a price source knows the pace it must keep.
  const slow: Look[] = [];
  const refreshEvery = CONFIRM_WITHIN_MS / SEC + 30;
  for (let at = 0; at <= 2 * refreshEvery + 15; at += 15) slow.push([at, 79, Math.floor(at / refreshEvery) * refreshEvery]);
  const never = walk(waiting("stop-loss", 80), slow);
  check("a venue that answers less often than the window is long never makes an order ready", never.becameReady === 0 && never.decisions.filter((d) => d === "pending").length === 3, show(never.decisions));
  check("... its reading is refused as old before the next one comes", never.decisions.includes("unpriced:old-price") && !never.decisions.includes("trigger"));
}

{
  // Two looks overlap: the watcher's own and an open page's. The page's
  // reading was taken BEFORE the watcher's and arrives after it, and it shows
  // the price still short of the level. It must not undo the sighting the
  // watcher has already made; the next reading in order confirms that one.
  const overlap = walk(waiting("stop-loss", 80), [
    [15, 81],
    [30, 79],
    [31, 95, 20],
    [32, 79, 25],
    [45, 79],
  ]);
  check(
    "a slower look's older reading neither confirms a sighting nor un-sees it",
    same(overlap.decisions, ["none", "pending", "none", "none", "trigger"]) && overlap.becameReady === 1,
    show(overlap.decisions)
  );
  // Nor does it start one: the newer reading said the price was away.
  const noCount = walk(waiting("stop-loss", 80), [
    [30, 95],
    [31, 79, 20],
    [32, 79, 29],
    [45, 95],
  ]);
  check("with no count standing, a slower look's older sighting starts none", same(noCount.decisions, ["none", "none", "none", "none"]) && noCount.order.pendingSince === null, show(noCount.decisions));

  // A stop that the slow look would have set off: the price was past it at 0
  // and at 14, and back at 16. The reading from 14 arrives last.
  const wickSeenLate = walk(waiting("stop-loss", 80), [
    [0, 79],
    [16, 95],
    [17, 79, 14],
    [31, 95],
  ]);
  check("a wick that is over cannot be confirmed by a reading that arrives late", same(wickSeenLate.decisions, ["pending", "clear-pending", "none", "none"]) && wickSeenLate.becameReady === 0, show(wickSeenLate.decisions));

  // The sighting itself can be written down late: by then a newer look had
  // found the price away. It counts for nothing, and the next one is the first.
  for (const [what, lastPriceUsd, lastPriceAt, want] of [
    ["a newer look found the price away", 95, T + 5 * SEC, "pending"],
    ["a newer look found it there", 79, T + 5 * SEC, "trigger"],
    ["the look that found it away was the older one", 95, T - 5 * SEC, "trigger"],
    ["nobody has looked since", null, null, "trigger"],
  ] as const) {
    const order = { ...waiting("stop-loss", 80, T), lastPriceUsd, lastPriceAt };
    const d = evaluateOrder(order, obs(79, T + 15 * SEC), T + 15 * SEC);
    check(`a first sighting that was written down late, and ${what}: ${want === "trigger" ? "it is confirmed" : "it is not confirmed, and this one is the first"}`, d.type === want && (d.type !== "pending" || d.since === T + 15 * SEC), show(d));
  }
}

{
  // A stock, looked at every fifteen seconds by a feed that answers once a
  // minute: ready on the look that sees the next minute's answer.
  const everyMinute: Look[] = [];
  for (let at = 0; at <= 75; at += 15) everyMinute.push([at, 79, Math.floor(at / 60) * 60]);
  const stock = walk(waiting("limit-buy", 80), everyMinute, feed);
  check("a stock is ready when the feed's next answer says the same", same(stock.decisions, ["pending", "none", "none", "none", "trigger", "none"]), show(stock.decisions));

  // Two processes, each keeping its own copy of the one answer the feed gave:
  // the second asked twenty seconds after the first and stamped it later.
  const twoCopies = walk(
    waiting("limit-buy", 80),
    [
      [0, 79, 0],
      [20, 79, 20],
      [40, 79, 20],
      [55, 79, 20],
    ],
    feed
  );
  check("one bad answer of the feed, kept by two processes, is not two sightings", twoCopies.becameReady === 0 && same(twoCopies.decisions, ["pending", "none", "none", "none"]), show(twoCopies.decisions));
}

{
  // The watcher goes blind between two sightings. A short spell costs
  // nothing; one longer than the window makes the count start again.
  const shortSpell = walk(waiting("stop-loss", 80), every15([79, null, null, 79, 79]));
  check("a count survives a short spell with no price", same(shortSpell.decisions, ["pending", "unpriced:no-price", "unpriced:no-price", "trigger", "none"]), show(shortSpell.decisions));

  const blindFor = CONFIRM_WITHIN_MS / SEC + 15;
  const longSpell = walk(waiting("stop-loss", 80), [
    [0, 79],
    [15, null],
    [blindFor, 79],
    [blindFor + 15, 79],
  ]);
  check("after a spell longer than the window the count starts again, and still needs its second sighting", same(longSpell.decisions, ["pending", "unpriced:no-price", "pending", "trigger"]), show(longSpell.decisions));

  // A ready order through a blind spell: nothing, in either direction.
  const readyBlind = walk(ready("take-profit", 150, 1), every15([null, null, 120, null, 151]));
  check("a ready order that cannot be priced stays as it is; the first real price is the one that moves it", same(readyBlind.decisions, ["unpriced:no-price", "unpriced:no-price", "rearm", "unpriced:no-price", "pending"]), show(readyBlind.decisions));
}

{
  // An end date in the middle of a count.
  const ending = walk({ ...waiting("stop-loss", 80), expiresAt: T + 20 * SEC }, every15([100, 79, 79, 79]));
  check("an end date that falls between two sightings ends the order before the second can confirm", same(ending.decisions, ["none", "pending", "expire"]), show(ending.decisions));
}

{
  // A price that swings across a stop on every third look, all day: under it
  // for two looks, back over it for one. The order becomes ready at the
  // second look; the look after cannot send it back (it has not been ready a
  // minute); the first look past the minute that sees the price away does.
  // So one turn of this takes six looks, a minute and a half, however fast
  // the price itself swings: seen, confirmed, held, held, held, gone back.
  const turns = MAX_TRIGGERS_PER_ORDER + 5;
  const day: (number | null)[] = [];
  for (let i = 0; i < turns * 2; i += 1) day.push(79, 79, 95);
  const chop = walk(waiting("stop-loss", 80), every15(day));
  const want: string[] = [];
  for (let i = 0; i < turns; i += 1) {
    if (i < MAX_TRIGGERS_PER_ORDER - 1) want.push("pending", "trigger", "none", "none", "none", "rearm");
    else if (i === MAX_TRIGGERS_PER_ORDER - 1) want.push("pending", "trigger", "none", "none", "none", "none");
    else want.push("none", "none", "none", "none", "none", "none");
  }
  check(`a price that crosses a level all day makes the order ready ${MAX_TRIGGERS_PER_ORDER} times and no more`, chop.becameReady === MAX_TRIGGERS_PER_ORDER && chop.order.triggerCount === MAX_TRIGGERS_PER_ORDER, `${chop.becameReady} times`);
  check("... look for look", same(chop.decisions, want), show(chop.decisions.slice(0, 14)));
  check("... and it ends ready, not waiting", chop.order.status === "triggered");
  // The minute, seen from outside: however fast the price swings, the order
  // becomes ready at most once in REARM_AFTER_MS.
  const readyAt = chop.decisions.map((d, i) => (d === "trigger" ? i * 15 * SEC : -1)).filter((t) => t >= 0);
  check("... never twice inside one minute", readyAt.length === MAX_TRIGGERS_PER_ORDER && readyAt.every((t, i) => i === 0 || t - readyAt[i - 1] >= REARM_AFTER_MS + CONFIRM_AFTER_MS));

  // The price gone for good, seen the moment the minute is up.
  const gone = walk(waiting("take-profit", 150), every15([151, 151, 100, 100, 100, 100, 100]));
  check("a price that ran back at once is held ready for the minute, and then let go", same(gone.decisions, ["pending", "trigger", "none", "none", "none", "rearm", "none"]) && gone.order.status === "open", show(gone.decisions));
}

// ─────────────────────────── Every decision, over a grid ───────────────────────────
// Not one named case: every kind, both statuses, a spread of counts and of
// readings, checked against the rules restated as plainly as they can be.
{
  let judged = 0;
  const wrong: string[] = [];
  const level = 100;
  const prices = [50, 98.99, 99, 99.5, 99.999, 100, 100.001, 100.5, 101, 101.01, 150];
  const readingAges = [0, 1, CONFIRM_AFTER_MS - 1, CONFIRM_AFTER_MS, CONFIRM_WITHIN_MS, CONFIRM_WITHIN_MS + 1, MAX_PRICE_AGE_MS, MAX_PRICE_AGE_MS + 1];
  const counts: (number | null)[] = [null, 0, 1, CONFIRM_AFTER_MS - 1, CONFIRM_AFTER_MS, STOCK_CONFIRM_AFTER_MS - 1, STOCK_CONFIRM_AFTER_MS, REARM_AFTER_MS - 1, REARM_AFTER_MS, CONFIRM_WITHIN_MS, CONFIRM_WITHIN_MS + 1, -5 * SEC];
  for (const kind of ORDER_KINDS) {
    const above = ORDER_WAITS_ABOVE[kind];
    for (const status of ["open", "triggered"] as const) {
      for (const price of prices) {
        for (const age of readingAges) {
          for (const sinceAgo of counts) for (const reading of [obs, feed]) for (const judgedAgo of [undefined, null, -1, 0, 1]) {
            const observedAt = T - age;
            // The count began `sinceAgo` before THIS reading was taken (a
            // negative figure: the count is newer than the reading).
            const pendingSince = status === "open" && sinceAgo !== null ? observedAt - sinceAgo : null;
            // For a ready order the same figure is read as how long BEFORE this
            // reading it became ready (none: no record of when).
            const readyFor = status === "triggered" ? sinceAgo : null;
            const order: WatchedOrder = { kind, levelUsd: level, status, pendingSince, expiresAt: null, triggerCount: 1, triggeredAt: readyFor === null ? null : observedAt - readyFor };
            // The last reading it was judged on: none, one a millisecond newer
            // than this one, this very one, or one older.
            if (judgedAgo !== undefined) order.lastPriceAt = judgedAgo === null ? null : observedAt - judgedAgo;
            const d = evaluateOrder(order, reading(price, observedAt), T);
            judged += 1;
            const apart = reading === feed ? STOCK_CONFIRM_AFTER_MS : CONFIRM_AFTER_MS;

            const reached = above ? price >= level : price <= level;
            const left = above ? price < level - level * REARM_BAND_FRACTION : price > level + level * REARM_BAND_FRACTION;
            let want: Decision["type"];
            if (age > MAX_PRICE_AGE_MS) want = "unpriced";
            else if (judgedAgo === -1) want = "none";
            else if (status === "triggered") want = left && (readyFor === null || readyFor >= REARM_AFTER_MS) ? "rearm" : "none";
            // A reading older than the count says nothing, whichever side it is on.
            else if (pendingSince !== null && sinceAgo !== null && sinceAgo < 0) want = "none";
            else if (!reached) want = pendingSince !== null ? "clear-pending" : "none";
            else if (pendingSince === null) want = "pending";
            else if (sinceAgo !== null && sinceAgo > CONFIRM_WITHIN_MS) want = "pending";
            else if (sinceAgo !== null && sinceAgo >= apart) want = "trigger";
            else want = "none";
            if (d.type !== want) wrong.push(`${kind} ${status} price ${price} age ${age} count ${sinceAgo} judged ${judgedAgo}: ${d.type}, want ${want}`);
            // And whatever the rule, the safety line: nothing becomes ready
            // on a reading that is old, or without a count old enough.
            if (d.type === "trigger" && (age > MAX_PRICE_AGE_MS || !reached || judgedAgo === -1 || sinceAgo === null || sinceAgo < apart || sinceAgo > CONFIRM_WITHIN_MS)) {
              wrong.push(`${kind} price ${price} age ${age} count ${sinceAgo}: became ready when it must not`);
            }
            if (moves(d) && age > MAX_PRICE_AGE_MS) wrong.push(`${kind} ${status}: moved on an old reading`);
          }
        }
      }
    }
  }
  check(`every decision over a grid of ${judged} cases is the rules'`, wrong.length === 0, wrong.slice(0, 4).join(" | "));
}

console.log(`evaluate: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
