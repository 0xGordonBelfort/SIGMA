// Self-check for what the coin in a wallet is for (book.ts).
// Run:
//   npx tsx src/lib/orders/book.check.ts
// Pure: fetches nothing, stores nothing.
import { countCoin, endedAs, goesBack, inPassing, leftBy, less, lesser, networkIn, onItsWay, swappedFor, swapsSince, toBook, type Counted, type SwappedFor } from "./book";
import { BACK_AGAIN_MS, BACK_FROM_USD, PRIOR_SLIDE_SEARCH_MS, SHOWN_AFTER_MS, SWAPPED_WAITS_MS, SWAP_FOR_MS } from "./constants";
import type { CoinBook, CoinHeld, CoinSwap, NetworkScope } from "./ports";
import { ORDER_KINDS, ORDER_SIDE, type OrderRecord } from "./types";
import { coinDecimals, inWhole } from "./units";

let pass = 0;
let fail = 0;
const text = (v: unknown) => JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? `${x}n` : x));
function check(name: string, ok: boolean, detail: unknown = "") {
  if (ok) pass += 1;
  else {
    fail += 1;
    const said = typeof detail === "string" ? detail : text(detail);
    console.error(`FAIL ${name}${said === "" ? "" : `: ${said}`}`);
  }
}
const same = (a: unknown, b: unknown) => text(a) === text(b);

const NOW = 1_800_000_000_000;
const SEC = 1_000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
/** One of the coin is worth $100 here, unless said: a cent is so many units of it. */
const CENT = 100_000n;
const usd = (n: number) => BigInt(Math.round(n * 100)) * CENT;

let made = 0;
const order = (over: Partial<OrderRecord>): OrderRecord =>
  ({
    id: `o${(made += 1)}`,
    kind: "limit-buy",
    chain: "solana",
    wallet: "w",
    status: "cancelled",
    attention: null,
    closedAt: NOW - HOUR,
    fillEndedAt: null,
    filledAt: null,
    filledAway: false,
    filledQuoteRaw: null,
    payMostRaw: usd(100),
    swappedRaw: usd(60),
    bookedAt: null,
    ...over,
  }) as OrderRecord;
/** One that waits, on so much of the coin. */
const waits = (payMostRaw: bigint, over: Partial<OrderRecord> = {}) => order({ status: "open", payMostRaw, swappedRaw: null, closedAt: null, ...over });
const FILLED = { status: "filled", filledAway: true } as const;

let swapped = 0;
const into = (units: bigint, over: Partial<CoinSwap> = {}): CoinSwap => ({ key: `s${(swapped += 1)}`, back: false, units, needs: units, askKey: "ask", begunAt: NOW - 10 * SEC, endedAt: null, moved: null, ...over });
const back = (units: bigint, over: Partial<CoinSwap> = {}): CoinSwap => ({ ...into(units, over), back: true, needs: null, askKey: null });
const told = (moved: bigint, ago: number) => ({ moved, endedAt: NOW - ago });
const book = (rest: bigint, ...swaps: CoinSwap[]): CoinBook => ({ turn: 3, rest, swaps });

// ─────────────────────────── which network ───────────────────────────
{
  const scope: NetworkScope = { cluster: "devnet", evmChainId: 46630 };
  check("Solana's wallets are on its cluster, Robinhood's on its chain", networkIn("solana", scope) === "devnet" && networkIn("robinhood", scope) === "46630");
  check("... where there is one here", networkIn("robinhood", { ...scope, evmChainId: null }) === null && networkIn("base", scope) === null);
  check("the least of two, and what is left of one", lesser(3n, 5n) === 3n && lesser(5n, 3n) === 3n && less(5n, 3n) === 2n && less(3n, 5n) === 0n && less(3n, 3n) === 0n);
}

// ─────────────────────────── what one order left ───────────────────────────
{
  const left = (over: Partial<OrderRecord>, now = NOW) => leftBy(order(over), now);
  check("a buy that came to nothing: what it had of its owner's dollars", left({}) === usd(60));
  check("... whatever ended it", (["cancelled", "expired"] as const).every((status) => left({ status, closedAt: NOW - 7 * HOUR }) === usd(60)));
  check("... but where nobody ever could say whether it had traded, it counts as having paid all: what is there may be its owner's own", left({ status: "failed", closedAt: NOW - 7 * HOUR }) === 0n && left({ status: "failed", swappedRaw: usd(100), closedAt: NOW - 7 * HOUR }) === 0n);
  check("... and none, where it had none", left({ swappedRaw: null }) === 0n);
  check("... which can be all that it had", left({ swappedRaw: usd(100) }) === usd(100));

  check("a buy that filled: what it did not pay", left({ ...FILLED, filledQuoteRaw: usd(80) }) === usd(20));
  check("... and no more than it had", left({ ...FILLED, filledQuoteRaw: usd(10) }) === usd(60));
  check("... whoever made the trade", left({ ...FILLED, filledAway: false, filledQuoteRaw: usd(80) }) === usd(20));
  check("... none, where it paid all of it, or its owner more by hand", left({ ...FILLED, filledQuoteRaw: usd(100) }) === 0n && left({ ...FILLED, filledQuoteRaw: usd(130) }) === 0n);
  check("... nobody can say what it paid: all that it set aside", left({ ...FILLED, filledQuoteRaw: null }) === 0n && left({ ...FILLED, swappedRaw: usd(100), filledQuoteRaw: null }) === 0n);
  check("... nor where it had none", left({ ...FILLED, swappedRaw: null, filledQuoteRaw: usd(10) }) === 0n);

  const sale = { payMostRaw: null, swappedRaw: null, filledQuoteRaw: usd(70) };
  for (const kind of ORDER_KINDS.filter((k) => ORDER_SIDE[k] === "sell")) {
    check(`a ${kind} that Sigma made: what it brought in`, left({ kind, ...sale, ...FILLED }) === usd(70));
    check("... and one that its owner slid is their page's", left({ kind, ...sale, status: "filled" }) === 0n);
    check("... one that sold nothing leaves nothing", (["cancelled", "expired"] as const).every((status) => left({ kind, ...sale, filledQuoteRaw: null, status }) === 0n));
    check("... nor does one of which nobody knows what it brought in", left({ kind, ...sale, ...FILLED, filledQuoteRaw: null }) === 0n);
  }

  // One whose last slide may have traded waits until nobody could find that any more.
  for (const over of [{ status: "failed" }, { status: "cancelled", attention: "unconfirmed-attempt" }, { status: "expired", attention: "earlier-attempt" }] as Partial<OrderRecord>[]) {
    const ended = { ...over, fillEndedAt: NOW - PRIOR_SLIDE_SEARCH_MS, closedAt: NOW };
    const then = over.status === "failed" ? 0n : usd(60);
    check(`${over.status}, and its last slide may have traded: that is settled first`, left(ended) === null);
    check("... and then all of it is left, or none", left({ ...ended, fillEndedAt: NOW - PRIOR_SLIDE_SEARCH_MS - 1 }) === then);
    check("... counted from the day it ended, where no slide is known to have", left({ ...over, closedAt: NOW - PRIOR_SLIDE_SEARCH_MS }) === null && left({ ...over, closedAt: NOW - PRIOR_SLIDE_SEARCH_MS - 1 }) === then);
  }
  check("one that filled in the end is settled", left({ ...FILLED, filledQuoteRaw: usd(80), fillEndedAt: NOW }) === usd(20));

  check("a book is to hear of a buy that had some of its owner's dollars, and of a sale that Sigma made", toBook(order({})) && toBook(order({ kind: "stop-loss", ...sale, ...FILLED })));
  check("... once", !toBook(order({ bookedAt: NOW })) && !toBook(order({ kind: "stop-loss", ...sale, ...FILLED, bookedAt: NOW })));
  check("... and of no other", !toBook(order({ swappedRaw: null })) && !toBook(order({ kind: "stop-loss", ...sale, status: "filled" })) && !toBook(order({ kind: "take-profit", ...sale, status: "cancelled" })) && !toBook(order({ swappedRaw: null, ...FILLED })));
}

// ─────────────────────────── what came of a swap ───────────────────────────
{
  check("what came in is the rest's", same(endedAs(into(usd(50)), usd(51), usd(4)), { moved: usd(51), rest: usd(55) }));
  check("... or nothing did", same(endedAs(into(usd(50)), 0n, usd(4)), { moved: 0n, rest: usd(4) }));
  // (A swap back has its coin out of the rest from when it began.)
  check("what went back went out of the rest as it began", same(endedAs(back(usd(50)), usd(50), usd(4)), { moved: usd(50), rest: usd(4) }));
  check("... what did not go is in it again", same(endedAs(back(usd(50)), 0n, usd(4)), { moved: 0n, rest: usd(54) }) && same(endedAs(back(usd(50)), usd(30), usd(4)), { moved: usd(30), rest: usd(24) }));
  check("... and no more went than was to", same(endedAs(back(usd(50)), usd(70), usd(4)), { moved: usd(50), rest: usd(4) }));
  check("the first word stands", [into, back].every((of) => [0n, usd(1), usd(50)].every((units) => endedAs(of(usd(50), told(usd(50), MIN)), units, usd(4)) === null)));
  check("... but for \"nothing\": it came in after all", same(endedAs(into(usd(50), told(0n, MIN)), usd(51), usd(4)), { moved: usd(51), rest: usd(55) }) && endedAs(into(usd(50), told(0n, MIN)), 0n, usd(4)) === null);
  check("... or it went after all, whoever has been counted on it since", same(endedAs(back(usd(50), told(0n, MIN)), usd(50), usd(54)), { moved: usd(50), rest: usd(4) }) && same(endedAs(back(usd(50), told(0n, MIN)), usd(50), usd(9)), { moved: usd(50), rest: -usd(41) }));
  check("an order was counted on it before anybody said so: it comes out even", same(endedAs(into(usd(50)), usd(51), -usd(50)), { moved: usd(51), rest: usd(1) }) && same(endedAs(back(usd(50)), 0n, -usd(50)), { moved: 0n, rest: 0n }));

  check("one is on its way for five minutes, or until something is said", [into, back].every((of) => onItsWay(of(1n, { begunAt: NOW - SWAP_FOR_MS + 1 }), NOW) && !onItsWay(of(1n, { begunAt: NOW - SWAP_FOR_MS }), NOW) && !onItsWay(of(1n, told(0n, 0)), NOW)));

  const since = swapsSince(NOW);
  check("a book is read with the swaps that ended lately, for as long as anything here still asks about one", since === NOW - 2 * SWAP_FOR_MS && since < NOW - SWAPPED_WAITS_MS && since < NOW - BACK_AGAIN_MS && since < NOW - 90 * SEC - SHOWN_AFTER_MS);
}

// ─────────────────────────── what is swapped for one placement ───────────────────────────
{
  const NONE: SwappedFor = { brought: 0n, needed: 0n, others: [], unsaid: 0n };
  check("nothing was", same(swappedFor("ask", book(0n), NOW), NONE));
  check("what came in for it, and how much of the coin it needed", same(swappedFor("ask", book(0n, into(usd(50), { needs: usd(52), ...told(usd(51), SEC) })), NOW), { ...NONE, brought: usd(51), needed: usd(52) }));
  const two = [into(usd(50), { needs: usd(52), ...told(usd(20), MIN) }), into(usd(33), { needs: usd(54), ...told(usd(34), SEC) })];
  check("... of all of them, and what it needed the last time", same(swappedFor("ask", book(0n, ...two), NOW), { ...NONE, brought: usd(54), needed: usd(54) }));
  check("... not of one that came to nothing", same(swappedFor("ask", book(0n, into(usd(50), told(0n, SEC))), NOW), NONE));
  const late = { begunAt: NOW - SWAP_FOR_MS };
  check("... nor of one that nobody has told of: but what is there may be of it", [{}, late].every((of) => same(swappedFor("ask", book(0n, into(usd(50), of)), NOW), { ...NONE, unsaid: usd(50) })));
  check("what is on its way in for another is not its own", same(swappedFor("ask", book(0n, into(usd(50), { askKey: "other" }), into(usd(7), { askKey: "third" })), NOW), { ...NONE, others: [usd(50), usd(7)] }));
  check("... until somebody has told: then it is the rest's", same(swappedFor("ask", book(usd(50), into(usd(50), { askKey: "other", ...told(usd(50), 0) })), NOW), NONE));
  check("... or it is late: then what is there may be of it, and is anybody's", same(swappedFor("ask", book(0n, into(usd(50), { askKey: "other", ...late }), into(usd(7), { askKey: "third", ...late })), NOW), { ...NONE, unsaid: usd(57) }));
  check("what goes back is no part of it", same(swappedFor("ask", book(0n, back(usd(50)), back(usd(50), told(usd(50), SEC))), NOW), NONE));
  check("... and where nobody has said by then that it went, it may be there still", same(swappedFor("ask", book(0n, back(usd(50), late), into(usd(7))), NOW), { ...NONE, unsaid: usd(57) }));
}

// ─────────────────────────── what is in passing ───────────────────────────
{
  const is = (rest: bigint, ...swaps: CoinSwap[]) => inPassing(book(rest, ...swaps), NOW);
  check("nothing is", is(usd(80)) === 0n && is(0n) === 0n);
  check("what is on its way in, or out", is(0n, into(usd(50))) === usd(50) && is(0n, back(usd(50))) === usd(50) && is(0n, into(usd(50)), back(usd(7))) === usd(57));
  check("... for as long as it may be", is(0n, into(usd(50), { begunAt: NOW - SWAP_FOR_MS })) === 0n);
  check("what has just come in, for the order that is about to be placed", is(usd(80), into(usd(50), told(usd(51), SWAPPED_WAITS_MS - 1))) === usd(51));
  check("... until that is, or for two minutes", is(0n, into(usd(50), told(usd(51), SEC))) === 0n && is(usd(5), into(usd(50), told(usd(51), SEC))) === usd(5) && is(usd(80), into(usd(50), told(usd(51), SWAPPED_WAITS_MS))) === 0n);
  check("... and nothing of a rest that is less than that", is(-usd(5), into(usd(50), told(usd(51), SEC))) === 0n && is(-usd(5), into(usd(50))) === usd(50));
  check("... and not what came to nothing, or went back", is(usd(80), into(usd(50), told(0n, SEC)), back(usd(50), told(usd(50), SEC))) === 0n);
}

// ─────────────────────────── a wallet's coin, counted ───────────────────────────
const at = NOW - 5 * SEC;
const counts = (units: bigint, of: CoinBook, live: readonly OrderRecord[] = [], over: readonly OrderRecord[] = [], doubted: (o: OrderRecord) => boolean = () => false, each = 0n) => countCoin({ units, at }, each, of, live, over, doubted, NOW);
{
  const all = (more: Partial<Counted>): Counted => ({ there: usd(100), aside: 0n, fees: 0n, doubt: 0n, leaving: 0n, rest: 0n, booked: [], lowered: [], moved: false, unsure: false, ...more });
  check("a wallet of which nobody has asked anything is its owner's own", same(counts(usd(100), book(0n)), all({})));
  check("what the buys that wait there pay at the most is set aside", same(counts(usd(100), book(0n), [waits(usd(30)), waits(usd(20))]), all({ aside: usd(50) })));
  const doubtful = waits(usd(20));
  check("... and of one that may have been paid for already, that is said", same(counts(usd(100), book(0n), [waits(usd(30)), doubtful], [], (o) => o === doubtful), all({ aside: usd(50), doubt: usd(20) })));
  check("... each of them with what its trade costs beside that", same(counts(usd(100), book(0n), [waits(usd(30)), waits(usd(20)), doubtful], [], (o) => o === doubtful, usd(1)), all({ aside: usd(73), fees: usd(3), doubt: usd(21) })) && same(counts(usd(100), book(0n), [], [], undefined, usd(1)), all({})));
  check("the rest is what no order has", same(counts(usd(100), book(usd(40)), [waits(usd(30))]), all({ aside: usd(30), rest: usd(40) })));

  const ended = [order({ swappedRaw: usd(8) }), order({ kind: "stop-loss", payMostRaw: null, swappedRaw: null, ...FILLED, filledAt: NOW - HOUR, filledQuoteRaw: usd(7) })];
  check("... with what the ones that are over left, each of which is booked", same(counts(usd(100), book(usd(40)), [], ended), all({ rest: usd(55), booked: ended.map((o) => o.id) })));
  check("... once, and not before it is settled", same(counts(usd(100), book(usd(40)), [], [order({ bookedAt: NOW }), order({ status: "failed", closedAt: NOW }), order({ swappedRaw: null })]), all({ rest: usd(40) })));
  const spentAll = order({ ...FILLED, filledAt: NOW - HOUR, swappedRaw: usd(60), filledQuoteRaw: usd(100) });
  check("... and one that left nothing is booked too: there is no more to see to", same(counts(usd(100), book(0n), [], [spentAll]), all({ booked: [spentAll.id] })));

  // Its owner has spent some of it: what is there is what there is. Their own coin went
  // first, then what no order has, and then what the buys that wait have.
  const has = (most: number, swapped: number, over: Partial<OrderRecord> = {}) => waits(usd(most), { swappedRaw: usd(swapped), ...over });
  /** What each of these has by then, in dollars, and what is in the rest. */
  const hold = (units: number, rest: bigint | CoinBook, live: readonly OrderRecord[], over: readonly OrderRecord[] = [], doubted?: (o: OrderRecord) => boolean) => {
    const c = counts(usd(units), typeof rest === "bigint" ? book(rest) : rest, live, over, doubted);
    return [c.rest, ...live.map((o) => c.lowered.find((l) => l.id === o.id)?.swappedRaw ?? o.swappedRaw)].map((u) => Number(u) / Number(usd(1)));
  };
  check("their own coin is what they spend first", same(counts(usd(70), book(usd(40)), [has(50, 20)]), all({ there: usd(70), aside: usd(50), rest: usd(40) })) && counts(usd(60), book(usd(40)), [has(50, 20)]).rest === usd(40));
  check("... then the rest, for what was swapped for the orders that wait is theirs", counts(usd(50), book(usd(40)), [has(50, 20)]).rest === usd(30) && counts(usd(50), book(usd(40)), [has(50, 20), has(9, 9)]).rest === usd(21));
  check("... and then that too", same(hold(20, usd(40), [has(50, 20)]), [0, 20]) && same(hold(19, usd(40), [has(50, 20)]), [0, 19]) && same(hold(0, usd(40), [has(50, 20)]), [0, 0]) && same(hold(19, 0n, [has(50, 20)]), [0, 19]));
  const [old, late1, late2] = [has(50, 20, { createdAt: NOW - HOUR }), has(50, 25, { createdAt: NOW - 3 * MIN }), has(50, 30, { createdAt: NOW - MIN })];
  check("... of the one that was placed last, first", [[old, late1, late2], [late2, late1, old], [late1, late2, old]].every((live) => {
    const of = (...by: number[]) => [0, ...live.map((o) => by[[old, late1, late2].indexOf(o)])];
    return same(hold(60, 0n, live), of(20, 25, 15)) && same(hold(45, 0n, live), of(20, 25, 0)) && same(hold(30, 0n, live), of(20, 10, 0)) && same(hold(12, usd(9), live), of(12, 0, 0));
  }));
  check("... and that is all that is written down: one that has what it had is not", same(counts(usd(60), book(0n), [old, late1, late2]).lowered, [{ id: late2.id, swappedRaw: usd(15) }]) && same(counts(usd(75), book(0n), [old, late1, late2]).lowered, []) && same(counts(usd(1), book(0n), [waits(usd(50))]).lowered, []));
  check("... so what comes in later is their own, and they can end each without its going back", same(hold(500, 0n, [has(50, 19)]), [0, 19]));
  check("... of a wallet with no orders all that is there", counts(usd(30), book(usd(40))).rest === usd(30));
  // An order was counted on what nobody has told of yet: until somebody has, that is less
  // than nothing here.
  const [asOne, ofOld] = [has(50, 50), { begunAt: NOW - SWAP_FOR_MS }];
  check("less than nothing stays that while a swap is to be told of, whichever way it went", [into, back].every((of) => counts(usd(100), book(-usd(40), of(usd(40), ofOld))).rest === -usd(40)));
  check("... or one that is over is not settled yet", counts(usd(100), book(-usd(40)), [], [order({ status: "failed", closedAt: NOW })]).rest === -usd(40));
  check("... and what is there is counted beside that: more of it is of dollars than the rest says", same(hold(60, book(-usd(40), into(usd(40), ofOld)), [has(200, 100)]), [-40, 100]) && same(hold(59, book(-usd(40), into(usd(40), ofOld)), [has(200, 100)]), [-40, 99]));
  check("... and else an order had what never came of dollars: it has so much less", same(hold(100, -usd(40), [asOne]), [0, 10]) && same(hold(100, -usd(40), [asOne], [], () => true), [0, 10]));
  check("... the one that was placed last, first; and what none of them has, one had that is over", same(hold(500, -usd(40), [old, late1, late2]), [0, 20, 15, 0]) && same(hold(500, -usd(40), [has(50, 30)]), [0, 0]) && same(hold(100, -usd(40), []), [0]) && same(hold(100, -usd(40), [has(50, 0)]), [0, 0]));
  check("... and what one of them left as it ended comes out even", counts(usd(100), book(-usd(40)), [], [order({ swappedRaw: usd(40) })]).rest === 0n && counts(usd(100), book(-usd(40), into(usd(40), ofOld)), [], [order({ swappedRaw: usd(50) })]).rest === usd(10));

  // One that is over, and may have traded without anybody knowing it yet.
  const dark = (swapped: number, over: Partial<OrderRecord> = {}) => order({ status: "cancelled", attention: "unconfirmed-attempt", payMostRaw: usd(100), swappedRaw: usd(swapped), closedAt: NOW - HOUR, ...over });
  const lacking = (units: number, rest: number, live: readonly OrderRecord[], over: readonly OrderRecord[]) => {
    const c = counts(usd(units), book(usd(rest)), live, over);
    return [c.rest, ...[...over, ...live].map((o) => c.lowered.find((l) => l.id === o.id)?.swappedRaw ?? o.swappedRaw)].map((u) => Number(u) / Number(usd(1)));
  };
  check("one that may have traded has what is not there any more, before anybody else has", [["cancelled", 60], ["failed", 60]].every(([status, swapped]) => {
    const it = dark(swapped as number, { status: status as "failed" });
    return same(lacking(200, 40, [asOne], [it]), [40, 60, 50]) && same(lacking(150, 40, [asOne], [it]), [40, 60, 50]) && same(lacking(149, 40, [asOne], [it]), [40, 59, 50]) && same(lacking(90, 40, [asOne], [it]), [40, 0, 50]) && same(lacking(80, 40, [asOne], [it]), [30, 0, 50]) && same(lacking(10, 40, [asOne], [it]), [0, 0, 10]);
  }));
  check("... and each of them, where there are more", same(lacking(100, 0, [], [dark(60), dark(70)]), [0, 30, 70]) && same(lacking(50, 0, [], [dark(60), dark(70)]), [0, 0, 50]));
  // Whether it has traded or not: what it left is the same, written down before or not.
  const comesOut = [30, 60, 100].flatMap((swapped) => [0, 10, 45].flatMap((own) => [70, 98, 100].map((paid) => {
    const it = dark(swapped);
    const c = counts(usd(100 + own - paid), book(0n), [], [it]);
    const by = c.lowered.find((l) => l.id === it.id)?.swappedRaw ?? usd(swapped);
    const settled = (swappedRaw: bigint) => leftBy(order({ ...FILLED, payMostRaw: usd(100), swappedRaw, filledQuoteRaw: usd(paid) }), NOW);
    return [settled(usd(swapped)), settled(by), by <= usd(100 + own - paid)];
  })));
  check("... and once its trade is found, it has left what it would have", comesOut.every(([a, b, holds]) => a === b && holds === true), comesOut);

  check("... but it is not written off while an order may have been paid for already", counts(usd(10), book(usd(40)), [doubtful], [], () => true).rest === usd(40) && same(hold(10, usd(40), [asOne], [], () => true), [40, 50]));

  // What has moved since it was read may not be shown yet.
  const late = [at, at + 4 * SEC, at - SHOWN_AFTER_MS];
  for (const filledAt of late) {
    const paid = order({ ...FILLED, filledAt, bookedAt: NOW, filledQuoteRaw: usd(30) });
    check(`a buy filled ${(filledAt - at) / SEC} s after it was read: what it paid is not there`, same(counts(usd(100), book(usd(80)), [], [paid]), all({ there: usd(70), rest: usd(80), moved: true, unsure: true })));
    check("... nor what its trade cost beside that", same(counts(usd(100), book(usd(80)), [], [paid], undefined, usd(1)), all({ there: usd(69), rest: usd(80), moved: true, unsure: true })));
    check("... not known what: all that it had set aside", counts(usd(100), book(0n), [], [order({ ...paid, filledQuoteRaw: null, payMostRaw: usd(35) })]).there === usd(65));
    check("... never less than nothing", counts(usd(20), book(0n), [], [paid]).there === 0n);
    check("a sale made then takes nothing out of it", same(counts(usd(100), book(usd(120)), [], [order({ kind: "take-profit", payMostRaw: null, swappedRaw: null, ...FILLED, filledAt, bookedAt: NOW, filledQuoteRaw: usd(30) })]), all({ rest: usd(120), moved: true, unsure: true })));
    check("a swap back that was done then: what went is not there", same(counts(usd(100), book(usd(80), back(usd(30), { moved: usd(25), endedAt: filledAt }))), all({ there: usd(75), rest: usd(80), moved: true, unsure: true })));
    check("... and what came in then takes nothing out of it", same(counts(usd(100), book(usd(120), into(usd(30), { moved: usd(30), endedAt: filledAt }))), all({ rest: usd(120), moved: true, unsure: true })));
    check("... which is no matter where as much is there as was counted", !counts(usd(100), book(usd(70)), [], [paid]).unsure && !counts(usd(100), book(usd(40)), [waits(usd(60), { swappedRaw: usd(30) })], [paid]).unsure && counts(usd(100), book(usd(41)), [waits(usd(60), { swappedRaw: usd(30) })], [paid]).unsure);
    check("... nor out of what an order has", same(hold(10, book(usd(20), into(usd(30), { moved: usd(30), endedAt: filledAt })), [asOne]), [20, 50]));
  }
  check("a swap that came to nothing moved nothing, however late that is known", same(counts(usd(100), book(usd(120), into(usd(30), told(0n, 0)), back(usd(30), told(0n, 0)))), all({ rest: usd(100) })));
  const earlier = at - SHOWN_AFTER_MS - 1;
  const before = [order({ ...FILLED, filledAt: earlier, bookedAt: NOW, filledQuoteRaw: usd(30) })];
  check("what moved before that is shown", same(counts(usd(100), book(usd(120), back(usd(30), { moved: usd(30), endedAt: earlier }), into(usd(30), { moved: usd(30), endedAt: earlier })), [], before), all({ rest: usd(100) })));

  check("what is on its way back is leaving, and is no part of the rest", same(counts(usd(100), book(usd(80), back(usd(30)))), all({ leaving: usd(30), rest: usd(80) })));
  check("... for as long as it may be: after that it has left", same(counts(usd(100), book(usd(80), back(usd(30), { begunAt: NOW - SWAP_FOR_MS }))), all({ rest: usd(80) })));
  check("... and one that is for more than there is has left by now, for it goes as a whole", same(counts(usd(100), book(usd(80), back(usd(100.01)))), all({ rest: usd(80) })) && same(counts(usd(100), book(usd(80), back(usd(100)))), all({ leaving: usd(100), rest: usd(80) })));
  check("... each by itself, and all of them no more than there is", same(counts(usd(100), book(usd(80), back(usd(200)), back(usd(30)))), all({ leaving: usd(30), rest: usd(80) })) && same(counts(usd(100), book(usd(80), back(usd(70)), back(usd(60)))), all({ leaving: usd(100), rest: usd(80) })));
  check("... but not where that is only so because something else has just gone, which the reading may show already", same(counts(usd(85), book(usd(80), back(usd(60)), back(usd(40), { moved: usd(40), endedAt: NOW - SEC }))), all({ there: usd(45), leaving: usd(45), rest: usd(80), moved: true, unsure: true })));
  check("... nor is it there any more, if it has just left", counts(usd(100), book(0n, back(usd(80)), back(usd(30), { moved: usd(30), endedAt: NOW - SEC }))).leaving === usd(70) && counts(usd(110), book(0n, back(usd(80)), back(usd(30), { moved: usd(30), endedAt: NOW - SEC }))).leaving === usd(80));
  check("what is on its way in is not there before it is told", same(counts(usd(100), book(usd(80), into(usd(30)))), all({ rest: usd(80) })));
}

// ─────────────────────────── what goes back of it ───────────────────────────
const KEEP = usd(2);
const holds = (units: bigint, more: Partial<CoinHeld> = {}): CoinHeld & { at: number } => ({ at, units, usd: 100, keep: KEEP, ...more });
const goes = (units: bigint, of: CoinBook, live: readonly OrderRecord[] = [], over: readonly OrderRecord[] = [], more: Partial<CoinHeld> = {}, doubted: (o: OrderRecord) => boolean = () => false, chain = "solana", each = 0n) =>
  goesBack(countCoin(holds(units, more), each, of, live, over, doubted, NOW), holds(units, more), of, chain, NOW);
{
  const all = (units: bigint, later = false) => ({ units, later });
  check("nothing of a wallet that is its owner's own", same(goes(usd(100), book(0n)), all(0n)));
  check("the rest does, all of it", same(goes(usd(100), book(usd(60))), all(usd(60))));
  check("... but for what stays there for a network fee", same(goes(usd(60), book(usd(60))), all(usd(58))) && same(goes(usd(61), book(usd(60))), all(usd(59))) && same(goes(usd(62), book(usd(60))), all(usd(60))));
  check("... and nothing where that is less than nothing", same(goes(usd(100), book(-usd(60), into(usd(60), { begunAt: NOW - SWAP_FOR_MS }))), all(0n)) && same(goes(usd(100), book(-usd(60), back(usd(60), told(0n, SEC))), [waits(usd(60), { swappedRaw: usd(60) })]), all(0n)));
  check("... and for what the buys that wait there have", same(goes(usd(100), book(usd(60)), [waits(usd(50))]), all(usd(48))) && same(goes(usd(52), book(usd(60)), [waits(usd(50))]), all(0n)));
  check("... and for what the trade of each of those costs", same(goes(usd(100), book(usd(60)), [waits(usd(25)), waits(usd(25))], [], {}, undefined, "solana", usd(1)), all(usd(46))));
  check("... with what the ones that are over left", same(goes(usd(100), book(usd(10)), [], [order({ swappedRaw: usd(20) })]), all(usd(30))));
  check("two dollars go back, and less does not", BACK_FROM_USD === 2 && same(goes(usd(100), book(usd(2))), all(usd(2))) && same(goes(usd(100), book(usd(1.99))), all(0n)));
  check("... by what the coin is worth now", same(goes(usd(100), book(usd(1)), [], [], { usd: 200 }), all(usd(1))) && same(goes(usd(100), book(usd(2)), [], [], { usd: 99 }), all(0n)));
  check("... and of what is left there without the fee", same(goes(usd(3.99), book(usd(3.99))), all(0n)) && same(goes(usd(4), book(usd(3.99))), all(usd(2))));
  check("Robinhood's coin has more decimals", same(goes(10n ** 18n, book(10n ** 17n), [], [], { keep: 10n ** 15n }, undefined, "robinhood"), all(10n ** 17n)) && same(goes(10n ** 18n, book(10n ** 10n), [], [], { keep: 10n ** 15n }, undefined, "robinhood"), all(0n)));

  // While something is on its way, or may be.
  const doubtful = waits(usd(50));
  check("one that waits may have been paid for already: what is free with it still there goes", same(goes(usd(112), book(usd(60)), [doubtful], [], {}, () => true), all(usd(60))) && same(goes(usd(100), book(usd(60)), [doubtful], [], {}, () => true), all(usd(48))));
  check("... and else in a while", same(goes(usd(52), book(usd(60)), [doubtful], [], {}, () => true), all(0n, true)));
  check("a swap into the coin is on its way: later, whatever is there", same(goes(usd(500), book(usd(60), into(usd(30)))), all(0n, true)) && same(goes(usd(500), book(0n, into(usd(30)))), all(0n, true)));
  check("... until nobody waits for it any more", same(goes(usd(500), book(usd(60), into(usd(30), { begunAt: NOW - SWAP_FOR_MS }))), all(usd(60))));
  check("what has just come in waits for its owner to try once more", same(goes(usd(500), book(usd(60), into(usd(60), told(usd(60), SWAPPED_WAITS_MS - 1)))), all(0n, true)));
  check("... for two minutes", same(goes(usd(500), book(usd(60), into(usd(60), told(usd(60), SWAPPED_WAITS_MS)))), all(usd(60))));
  check("... and is not asked about again where an order has had it", same(goes(usd(500), book(0n, into(usd(60), told(usd(60), SEC)))), all(0n)) && same(goes(usd(500), book(usd(1), into(usd(60), told(usd(60), SEC)))), all(0n)));
  check("one that came to nothing is tried again, but not at once", same(goes(usd(500), book(usd(60), back(usd(60), told(0n, BACK_AGAIN_MS - 1)))), all(0n, true)) && same(goes(usd(500), book(usd(60), back(usd(60), told(0n, BACK_AGAIN_MS)))), all(usd(60))));
  check("... which one that brought nothing in does not put off", same(goes(usd(500), book(usd(60), into(usd(60), told(0n, SEC)))), all(usd(60))));
  check("one is on its way back: more may go beside it", same(goes(usd(500), book(usd(60), back(usd(30)))), all(usd(60))));
  check("... out of what that one leaves there, and what is short is seen to later", same(goes(usd(92), book(usd(60), back(usd(30)))), all(usd(60))) && same(goes(usd(33), book(usd(60), back(usd(30)))), all(0n, true)));
  check("... and it is itself to be heard of again", same(goes(usd(500), book(0n, back(usd(30)))), all(0n, true)) && same(goes(usd(500), book(0n, back(usd(30), { begunAt: NOW - SWAP_FOR_MS }))), all(0n)));
  check("what has moved since the wallet was read may yet be shown", same(goes(usd(2), book(usd(60), back(usd(5), told(usd(5), SEC)))), all(0n, true)));
  check("... and else it is spent", same(goes(usd(2), book(usd(60))), all(0n)));
  // ... also where nothing is left that could go back: an order may have less by now.
  const its = waits(usd(50), { swappedRaw: usd(50) });
  check("where an order that waits may have less than it was swapped for, that is looked at again too", same(goes(usd(48), book(0n, back(usd(5), told(usd(5), SEC))), [its]), all(0n, true)) && same(goes(usd(60), book(0n, back(usd(5), told(usd(5), SEC))), [its]), all(0n)));
  check("... and written down when nothing else can be why", same(goes(usd(48), book(0n), [its]), all(0n)) && counts(usd(48), book(0n), [its]).lowered.length === 1);
}

// ─────────────────────────── ... whatever is there ───────────────────────────
{
  let state = 11;
  const drawn = () => (state = (state * 48271) % 2147483647) / 2147483647;
  const oneOf = <T>(xs: readonly T[]): T => xs[Math.floor(drawn() * xs.length)];
  const some = <T>(most: number, make: () => T): T[] => Array.from({ length: Math.floor(drawn() * (most + 1)) }, make);
  const total = (xs: readonly bigint[]) => xs.reduce((a, b) => a + b, 0n);
  const amiss: unknown[] = [];
  const seen = { all: 0, part: 0, none: 0, later: 0, written: 0, quiet: 0, booked: 0, under: 0, forgiven: 0, lowered: 0, two_lowered: 0, unproved: 0 };
  for (let i = 0; i < 60_000; i += 1) {
    const chain = oneOf(["solana", "robinhood"]);
    const scale = chain === "solana" ? 1n : 10n ** 9n;
    const rate = oneOf([100, 100, 7, 3_500]);
    const amount = () => usd(oneOf([0, 0.4, 1.99, 2, 5, 20, 60, 61, 500])) * scale;
    const calm = drawn() < 0.4;
    const ago = () => (calm ? oneOf([20 * MIN, HOUR]) : oneOf([0, SEC, 5 * SEC, 8 * SEC, 8 * SEC + 1, MIN, 3 * MIN, HOUR]));
    const swaps = some(3, () => {
      const units = amount() + 1n;
      const over = drawn() < (calm ? 1 : 0.7) ? told(oneOf([0n, units, units / 2n]), ago()) : { begunAt: NOW - oneOf([SEC, MIN, 4 * MIN, 6 * MIN]) };
      return drawn() < 0.5 ? into(units, over) : back(units, over);
    });
    const live = some(3, () => {
      const most = amount() + 1n;
      return waits(most, { chain, swappedRaw: oneOf([null, most, most / 3n + 1n]), createdAt: Math.floor(drawn() * NOW) });
    });
    const each = usd(oneOf([0, 0.5])) * scale;
    const doubted = new Set(calm ? [] : live.filter(() => drawn() < 0.2));
    const over = some(3, () => {
      const [filled, sells] = [drawn() < 0.5, drawn() < 0.3];
      const pays = amount();
      return order({
        chain,
        bookedAt: drawn() < 0.3 ? NOW : null,
        ...(sells ? { kind: "stop-loss" as const, payMostRaw: null, swappedRaw: null } : { payMostRaw: pays, swappedRaw: oneOf([null, pays, pays / 2n, pays / 3n]) }),
        ...(filled ? { status: "filled" as const, filledAt: NOW - ago(), filledAway: drawn() < 0.7, filledQuoteRaw: oneOf([null, pays, pays / 2n, amount()]) } : { status: oneOf(["cancelled", "expired", "failed"] as const), attention: oneOf([null, null, "unconfirmed-attempt" as const]), closedAt: NOW - (drawn() < 0.2 ? 7 * HOUR : ago()) }),
      });
    });
    const its = book(drawn() < 0.25 ? -amount() : amount(), ...swaps);
    const held = holds(oneOf([0n, amount(), amount() + amount(), amount() * 3n, amount() * 9n]), { usd: rate, keep: usd(oneOf([0, 0.3, 2])) * scale });
    const c = countCoin(held, each, its, live, over, (o) => doubted.has(o), NOW);
    const is = goesBack(c, held, its, chain, NOW);

    // The same, worked out another way.
    const since = NOW - 5 * SEC - 3 * SEC;
    const worth = (units: bigint) => inWhole(units, coinDecimals(chain)) * rate;
    const isBuy = (o: OrderRecord) => o.kind === "limit-buy";
    const lately = over.filter((o) => o.status === "filled" && (o.filledAt ?? 0) >= since);
    const swappedLately = swaps.filter((s) => (s.endedAt ?? 0) >= since && s.moved !== 0n);
    const gone = total(lately.filter(isBuy).map((o) => (o.filledQuoteRaw ?? o.payMostRaw ?? 0n) + each)) + total(swappedLately.filter((s) => s.back).map((s) => s.moved ?? 0n));
    const there = held.units > gone ? held.units - gone : 0n;
    const isToHear = over.filter((o) => o.bookedAt === null && (isBuy(o) ? o.swappedRaw !== null : o.status === "filled" && o.filledAway));
    const hears = isToHear.filter((o) => !((o.status === "failed" || o.attention !== null) && NOW - (o.closedAt ?? 0) <= PRIOR_SLIDE_SEARCH_MS));
    const leaves = (o: OrderRecord) => {
      if (!isBuy(o)) return o.filledQuoteRaw ?? 0n;
      const paid = o.status === "filled" ? (o.filledQuoteRaw ?? (o.payMostRaw as bigint)) : o.status === "failed" ? (o.payMostRaw as bigint) : 0n;
      const most = o.payMostRaw as bigint;
      const has = o.swappedRaw as bigint;
      const own = most > has ? most - has : 0n;
      const fromDollars = paid > own ? paid - own : 0n;
      return has > fromDollars ? has - fromDollars : 0n;
    };
    const most = its.rest + total(hears.map(leaves));
    const aside = total(live.map((o) => o.payMostRaw ?? 0n)) + BigInt(live.length) * each;
    const theirs = total(live.map((o) => o.swappedRaw ?? 0n));
    const unproved = isToHear.filter((o) => !hears.includes(o));
    const mayHave = total(unproved.map((o) => o.swappedRaw ?? 0n));
    const mayGo = total(swaps.filter((s) => s.back && s.endedAt === null && NOW - s.begunAt < 5 * MIN && s.units <= held.units).map((s) => s.units));
    const leaving = mayGo > there ? there : mayGo;
    const moves = lately.length + swappedLately.length > 0;
    const quiet = !moves && doubted.size === 0 && leaving === 0n;
    const free = there > aside + leaving + held.keep ? there - aside - leaving - held.keep : 0n;
    const coming = swaps.some((s) => !s.back && s.endedAt === null && NOW - s.begunAt < 5 * MIN);
    const waiting = coming || swaps.some((s) => s.endedAt !== null && NOW - s.endedAt < 2 * MIN && (s.back ? s.moved === 0n : s.moved !== 0n));
    const toHear = swaps.some((s) => s.endedAt === null && NOW - s.begunAt < 5 * MIN);
    /** Some of what is there may still be told to be of dollars, or not to be. */
    const untold = swaps.some((s) => s.endedAt === null) || isToHear.length > hears.length;
    // All that is of dollars there: no more than there is, where it can be told; and not
    // less than nothing, where all has been. It is the orders' first, then the rest, and
    // last of those that may have paid with it.
    const beforeAll = most + theirs;
    const capped = quiet && beforeAll > there ? there : beforeAll;
    const forThose = quiet && beforeAll + mayHave > there ? there - capped : mayHave;
    const ofDollars = !untold && capped < 0n ? 0n : capped;
    const rest = most < 0n ? (untold ? most : 0n) : ofDollars > theirs ? ofDollars - theirs : 0n;
    // ... and of the orders the ones that were placed first have theirs first.
    const lowered: Record<string, string> = {};
    const share = (all: bigint, orders: readonly OrderRecord[]) => {
      let stillThere = all;
      for (const o of orders) {
        const had = o.swappedRaw ?? 0n;
        const keeps = had < stillThere ? had : stillThere;
        if (keeps < had) lowered[o.id] = String(keeps);
        stillThere -= keeps;
      }
    };
    share(ofDollars - rest, [...live].sort((a, b) => a.createdAt - b.createdAt));
    share(forThose, [...unproved].reverse());
    const isLowered = Object.fromEntries(c.lowered.map((l) => [l.id, String(l.swappedRaw)]));
    const asPlaced = (of: Record<string, string>) => [...live, ...unproved].map((o) => of[o.id] ?? null);
    const might = rest < 0n ? 0n : rest < free ? rest : free;
    const faults = [
      c.there !== there || c.aside !== aside || c.fees !== BigInt(live.length) * each || c.leaving !== leaving || c.moved !== moves || c.unsure !== (!quiet && beforeAll + mayHave > there) ? "not counted right" : "",
      !same(c.booked, hears.map((o) => o.id)) ? "one is booked that is not settled, or left out" : "",
      // Written off only where nothing else can be why there is less.
      c.rest !== rest ? "the rest is not what is left" : "",
      !same(asPlaced(isLowered), asPlaced(lowered)) || c.lowered.length !== Object.keys(lowered).length ? "the orders have not what is left for them" : "",
      is.units > (most > 0n ? most : 0n) || (is.units > 0n && is.units + aside + leaving + held.keep > there) ? "something goes back that is not free" : "",
      is.units > 0n && (waiting || worth(is.units) < 2) ? "something goes back too soon, or too little for a trade" : "",
      !waiting && worth(might) >= 2 && is.units !== might ? "something that is free does not go back" : "",
      is.units === 0n && !quiet && worth(c.rest) >= 2 && !is.later ? "it is not looked at again, and may be there in a while" : "",
      is.units === 0n && !quiet && beforeAll + mayHave > there && !is.later ? "less may be there than was counted, and it is not looked at again" : "",
      is.later && quiet && !waiting && !toHear ? "it is looked at again for nothing" : "",
      toHear && is.units === 0n && !is.later ? "one is still to be told of, and nobody looks" : "",
      is.later && is.units > 0n ? "it goes, and is looked at again" : "",
    ].filter(Boolean);
    if (faults.length) amiss.push({ faults, held, its, live, over, c, is });
    seen.all += Number(is.units > 0n && is.units === c.rest);
    seen.part += Number(is.units > 0n && is.units < c.rest);
    seen.none += Number(is.units === 0n && !is.later);
    seen.later += Number(is.later);
    seen.written += Number(c.rest < most);
    seen.under += Number(c.rest < 0n);
    seen.lowered += Number(c.lowered.length > 0);
    seen.two_lowered += Number(c.lowered.length > 1);
    seen.unproved += Number(unproved.some((o) => o.id in lowered));
    seen.forgiven += Number(c.rest > most);
    seen.quiet += Number(quiet);
    seen.booked += c.booked.length;
  }
  check("over 60,000 wallets nothing goes back that is not free, and what is free does", amiss.length === 0 && Object.values(seen).every((n) => n > 1_500), amiss.length ? [amiss.length, amiss[0]] : seen);
}

console.log(`book: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
