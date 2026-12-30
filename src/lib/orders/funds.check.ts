// Self-check for the money an order is placed on (funds.ts), and for the
// sentences that name it (copy.ts).
// Run:
//   npx tsx src/lib/orders/funds.check.ts
// Pure: fetches nothing, stores nothing.
import type { Counted, SwappedFor } from "./book";
import { MONEY_SLACK, SWAPPED_SLACK } from "./constants";
import { FUNDS_COPY, refusal } from "./copy";
import { canPay, canPayFee, cannotPay, cannotSell, ownTokens, type Paid } from "./funds";
import type { CoinHeld, Purse } from "./ports";
import type { OrderRefusal } from "./types";
import { coinDecimals, inWhole } from "./units";

let pass = 0;
let fail = 0;
const text = (v: unknown) => JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? `${x}n` : x));
function check(name: string, ok: boolean, detail: unknown = "") {
  if (ok) pass += 1;
  else {
    fail += 1;
    console.error(`FAIL ${name}${detail === "" ? "" : `: ${text(detail)}`}`);
  }
}
const same = (a: unknown, b: unknown) => text(a) === text(b);
const says = (r: OrderRefusal | null, code: string, message: string) => r !== null && r.code === code && r.message === message;

/** What one of the chain's coin is worth here, unless said. */
const COIN_USD = 200;
/** So many dollars of it, in its base units. */
const coin = (usd: number, coinUsd = COIN_USD, chain = "solana") => BigInt(Math.round((usd / coinUsd) * 1e9)) * 10n ** BigInt(coinDecimals(chain) - 9);
const usdOf = (units: bigint, coinUsd = COIN_USD, chain = "solana") => inWhole(units, coinDecimals(chain)) * coinUsd;
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/** A wallet with these dollars of the coin in it, `keep` of them for the network fee. */
const wallet = (usd: number, keep = 0, coinUsd = COIN_USD): CoinHeld => ({ units: coin(usd, coinUsd), usd: coinUsd, keep: coin(keep, coinUsd) });
/** What the account's own record makes of it, in dollars (book.ts). */
type Of = Partial<Record<"there" | "aside" | "fees" | "doubt" | "leaving" | "rest" | "brought" | "needed" | "unsaid", number>> & { moved?: true; others?: number[] };
const pays = (held: CoinHeld, sizeUsd: number, of: Of = {}, chain = "solana"): Paid => {
  const units = (usd: number | undefined) => coin(usd ?? 0, COIN_USD, chain);
  const counted: Counted = {
    there: of.there === undefined ? held.units : units(of.there),
    aside: units(of.aside),
    fees: units(of.fees),
    doubt: units(of.doubt),
    leaving: units(of.leaving),
    rest: units(of.rest),
    booked: [],
    lowered: [],
    moved: of.moved ?? false,
    unsure: false,
  };
  const its: SwappedFor = { brought: units(of.brought), needed: units(of.needed), others: (of.others ?? []).map(units), unsaid: units(of.unsaid) };
  return canPay(held, { chain, sizeUsd }, counted, its);
};
/** How much of the coin is the order's, in dollars; under nothing where it is not taken. */
const itsOwn = (is: Paid, coinUsd = COIN_USD): number => (is.ok ? usdOf(is.payMostRaw, coinUsd) : -1);
/** ... and how much of the rest it takes. */
const takes = (is: Paid): number => (is.ok ? usdOf(is.swappedRaw) : -1);
/** What is missing for it, and how much it needs in all; in dollars. */
const lacks = (is: Paid): [number, number] | null => (is.ok ? null : [usdOf(is.missing), usdOf(is.needs)]);

// ─────────────────────────── a buy, out of a wallet ───────────────────────────
{
  check("the money is there", pays(wallet(100), 50).ok);
  check("... with what is kept for the network fee", pays(wallet(52, 2), 50).ok);
  const short = pays(wallet(40.029, 2.1), 50);
  check("it is not: both figures are said, what it needs rounded up and what there is rounded down", !short.ok && short.soon === null && short.message === "You need $52.10 for this order with its fee, and you have $40.02.", short);
  const none = pays(wallet(0, 2), 50);
  check("an empty wallet", !none.ok && none.message === "You need $52.00 for this order with its fee, and you have $0.00.");
  check("where Sigma pays the network fee nothing is kept", pays(wallet(50, 0), 50).ok);

  // The page counted the coin at its own rate, and the server at one of its own.
  const least = 50 * (1 - MONEY_SLACK) + 2;
  check("a wallet that is short by what a rate moves has the money", pays(wallet(least, 2), 50).ok);
  check("... and one that is short by more has not", !pays(wallet(least - 0.01, 2), 50).ok);
  // That is of this order's own dollars. What is kept for the fee, and what the
  // others wait for, are figures with nothing to give.
  check("... and what else is to be paid out of it makes that no more", pays(wallet(least + 400, 2), 50, { aside: 400 }).ok && !pays(wallet(least + 399.99, 2), 50, { aside: 400 }).ok);

  // A dollar is not promised twice.
  check("what the other limit buys wait for is set aside", pays(wallet(100, 2), 50, { aside: 40 }).ok && !pays(wallet(90, 2), 50, { aside: 40 }).ok);
  const beside = pays(wallet(70, 2), 50, { aside: 30 });
  check("where the money would do for this one alone, the others are named", !beside.ok && beside.message === "Your other limit orders have $30.00 set aside. This one needs $52.00, and you have $70.00.", beside);
  const alone = pays(wallet(40, 2), 50, { aside: 20 });
  check("... and where it would not, only this one's own figures", !alone.ok && alone.message === FUNDS_COPY.short(52, 40));
  const leaving = pays(wallet(90, 2), 50, { leaving: 40 });
  check("what is on its way back is not there for it, and is not said to be", pays(wallet(92, 2), 50, { leaving: 40 }).ok && !leaving.ok && leaving.message === FUNDS_COPY.short(52, 50) && near(lacks(leaving)?.[0] ?? 0, 2), leaving);
  check("... not even for one that some was swapped for", !pays(wallet(92, 2), 50, { leaving: 41.01, rest: 52, brought: 52 }).ok && pays(wallet(92, 2), 50, { leaving: 40, rest: 52, brought: 52 }).ok);
  check("... nor beside what the others have set aside", same(lacks(pays(wallet(92, 2), 50, { leaving: 40, aside: 30 })), [30, 52]) && same(lacks(pays(wallet(92, 2), 50, { leaving: 40, aside: 60 })), [52, 52]));
  check("nor what has left since it was read", !pays(wallet(100, 2), 50, { there: 50.9 }).ok && pays(wallet(100, 2), 50, { there: 52 }).ok);
}

// ─────────────────────────── counted out in the coin ───────────────────────────
{
  const paid = pays(wallet(100, 2), 50);
  check("a buy's dollars are counted out in the chain's coin as it is placed", same(paid, { ok: true, payMostRaw: 250_000_000n, swappedRaw: 0n }), paid);
  check("... never more than its size, however much is there", near(itsOwn(pays(wallet(9_000, 2), 50)), 50));
  check("... at the coin's own rate, rounded up to the last unit", near(itsOwn(pays(wallet(100, 2, 100), 50), 100), 50) && same(canPay({ units: 10n ** 12n, usd: 3, keep: 0n }, { chain: "solana", sizeUsd: 50 }, { there: 10n ** 12n, aside: 0n, fees: 0n, doubt: 0n, leaving: 0n, rest: 0n, booked: [], lowered: [], moved: false, unsure: false }, { brought: 0n, needed: 0n, others: [], unsaid: 0n }), { ok: true, payMostRaw: 16_666_666_667n, swappedRaw: 0n }));
  const ether: CoinHeld = { units: coin(100, COIN_USD, "robinhood"), usd: COIN_USD, keep: coin(2, COIN_USD, "robinhood") };
  check("... and in a chain's own units", same(pays(ether, 50, {}, "robinhood"), { ok: true, payMostRaw: 25n * 10n ** 16n, swappedRaw: 0n }));
  check("one that is a little short is taken for what is there, less the fee", near(itsOwn(pays(wallet(51.5, 2), 50)), 49.5));
  check("... and never for what the others are to pay with", near(itsOwn(pays(wallet(91.5, 2), 50, { aside: 40 })), 49.5));

  // It takes what was made of dollars first, whichever order that was swapped for.
  check("what no order has is taken first, and its network fee stays there", near(takes(pays(wallet(500, 2), 50, { rest: 100 })), 50) && near(takes(pays(wallet(500, 2), 50, { rest: 52 })), 50));
  check("... as far as there is any, and the owner's own coin after it", near(takes(pays(wallet(500, 2), 50, { rest: 30 })), 30) && takes(pays(wallet(500, 2), 50)) === 0);
  check("... and of one that is a little short, all but that fee", near(takes(pays(wallet(51.5, 2), 50, { rest: 51.5 })), 49.5));

  // ... and of what may be of dollars, for nobody has said yet what came of a swap.
  check("what a swap that nobody has told the end of may have brought in counts as that too, and a little more", near(takes(pays(wallet(500, 2), 50, { unsaid: 30 })), 33) && near(takes(pays(wallet(500, 2), 50, { unsaid: 30, rest: 10 })), 43) && near(takes(pays(wallet(500, 2), 50, { unsaid: 48 })), 50));
  check("... less what another order was counted to have of it", near(takes(pays(wallet(500, 2), 50, { unsaid: 30, rest: -20 })), 13) && takes(pays(wallet(500, 2), 50, { unsaid: 30, rest: -40 })) === 0);
  check("... and so does what is on its way in for others, where it takes that for its owner's own", near(takes(pays(wallet(60, 2), 50, { others: [60.01] })), 50) && takes(pays(wallet(112, 2), 50, { others: [60] })) === 0);
  check("what the others count on beyond that is not made up for out of what was swapped for this one", !pays(wallet(82, 2), 50, { aside: 80, rest: 47, brought: 52, needed: 52 }).ok && pays(wallet(82, 2), 50, { aside: 80, rest: 52, brought: 52, needed: 52 }).ok);
  check("... and it is not asked for what they are short of", same(lacks(pays(wallet(10, 2), 50, { aside: 30, rest: -5 })), [52, 52]) && same(lacks(pays(wallet(82, 2), 50, { aside: 80, rest: 47, brought: 52, needed: 52 })), [5, 52]));
  // The rest is less than nothing: another was counted on a swap of which nobody has told.
  const lent = (unsaid: number) => pays(wallet(62, 2), 50, { aside: 30, rest: -5, unsaid, brought: 52, needed: 52 });
  check("what was swapped for it, and another was counted to have some of what nobody has told of: it has what else there may be of that", lent(60).ok && near(takes(lent(60)), 50) && lent(51).ok && !lent(50).ok && same(lacks(lent(0)), [20, 52]));
  const beside = (others: number[], unsaid = 0) => pays(wallet(62, 2), 50, { aside: 30, rest: -5, others, unsaid, brought: 52, needed: 52 });
  check("... or of what is on its way in for that other", beside([60]).ok && beside([51]).ok && !beside([50]).ok && beside([30, 20], 1).ok);

  // How much is missing: what its page makes of its owner's dollars.
  check("a refusal says how much of the coin is missing, its fee with it, and how much it needs", same(pays(wallet(20, 2), 50), { ok: false, missing: 160_000_000n, needs: 260_000_000n, soon: null, message: FUNDS_COPY.short(52, 20) }));
  check("... all of it, where the wallet is empty", same(lacks(pays(wallet(0, 2), 50)), [52, 52]));
  check("... beside what the others have set aside", same(lacks(pays(wallet(70, 2), 50, { aside: 30 })), [12, 52]));
  check("... and never what those are short of themselves", same(lacks(pays(wallet(10, 2), 50, { aside: 30 })), [52, 52]));

  // ... and once that has been swapped for it.
  const got = { rest: 32, brought: 32, needed: 52 };
  check("with what was missing swapped, it is there", near(itsOwn(pays(wallet(52, 2), 50, got)), 50) && near(takes(pays(wallet(52, 2), 50, got)), 32));
  const whole = { rest: 52, brought: 52, needed: 52 };
  check("what was swapped for it is its own, whatever the others are short of", near(itsOwn(pays(wallet(62, 2), 50, { ...whole, aside: 30 })), 50) && !pays(wallet(62, 2), 50, { aside: 30, rest: 52 }).ok);
  check("... and what is not, is theirs first", !pays(wallet(52, 2), 50, { aside: 40, rest: 12, brought: 12, needed: 52 }).ok);
  // (Three wait to pay $20 each, and each one's trade costs one more.)
  const three = (has: number, rest: number, brought = 112) => pays(wallet(has, 2), 50, { aside: 63, fees: 3, rest, brought, needed: 52 });
  const asks = (is: Paid) => Math.round((lacks(is)?.[0] ?? 0) * 100) / 100;
  check("... but for what the trades of others cost, which lies in the rest", three(115, 55).ok && near(itsOwn(three(114, 54)), 49) && asks(three(112, 52)) === 3 && asks(three(112, 52, 52)) === 3);
  check("... as far as it does: some of that may be there beside it", asks(three(109, 47)) === 6 && asks(three(111, 48)) === 4 && near(itsOwn(three(118, 52)), 50) && asks(three(113, 51)) === 2 && near(itsOwn(three(114, 51)), 49));
  check("... and so much is theirs, whatever else they are short of", asks(three(80, 52)) === 3 && asks(three(80, 52, 52)) === 3 && near(itsOwn(three(80, 55, 52)), 50) && near(itsOwn(three(80, 54.5, 52)), 49.5));
  check("... all of that is swapped at once, where it is not in the rest either", asks(three(60, 0, 0)) === 55 && asks(three(61, 1, 0)) === 54 && asks(three(20, 0, 0)) === 55 && asks(three(20, 5, 0)) === 52 && asks(three(62, 0, 0)) === 53 && asks(three(63, 0, 0)) === 52);
  check("... and then it is there", near(itsOwn(three(115, 55, 55)), 50) && near(itsOwn(three(75, 55, 55)), 50) && near(itsOwn(three(72, 57, 52)), 50));
  check("... as far as it is still there: another order may have had it since", !pays(wallet(62, 2), 50, { ...whole, rest: 40, aside: 30 }).ok && !pays(wallet(30, 2), 50, { ...whole }).ok);

  // The coin may be worth less by the time it is there: as much of it as was needed
  // then is enough now. The fee's part keeps its count too.
  const fallen = (units: number, coinUsd: number): CoinHeld => ({ units: coin(units), usd: coinUsd, keep: coin(2) });
  check("a coin that has fallen in that time by a little: it is for what is there", near(itsOwn(pays(fallen(52, 181), 50, whole)), 50), itsOwn(pays(fallen(52, 181), 50, whole)));
  check("... by more than a swap takes to come in, it is refused", !pays(fallen(52, 200 * (1 - SWAPPED_SLACK) - 1), 50, whole).ok && SWAPPED_SLACK > MONEY_SLACK);
  check("... and so it is where none was swapped for it", !pays(fallen(52, 181), 50).ok);
  check("one that has risen: its dollars of it, and no more", near(itsOwn(pays(fallen(52, 250), 50, whole), 250), 50));
  check("... and less of it than was needed then, where that is enough by now", near(itsOwn(pays(fallen(45, 250), 50, { rest: 13, brought: 13, needed: 52 }), 250), 50));
  const least = 52 - 50 * MONEY_SLACK;
  check("less of the coin than it needed is there: some of it is not shown yet, and it is not taken for less", !pays(wallet(least - 0.01, 2), 50, whole).ok && pays(wallet(least, 2), 50, whole).ok);
  const onlyFee = (needed: number) => pays({ units: coin(100), usd: 194, keep: coin(100) }, 2, { rest: 100, brought: 100, needed });
  check("nothing but the fee is there: it is not taken for nothing", !onlyFee(102).ok);
  check("... not even where that was enough when its money was swapped, for less was kept back then", !onlyFee(95).ok);
}

// ─────────────────────────── ... or it may only seem so ───────────────────────────
{
  const soon = (is: Paid) => (is.ok ? "it is there" : is.soon);
  check("one that waits may have been paid for already, and that is all that is short", soon(pays(wallet(60, 2), 50, { aside: 80, doubt: 80 })) === "doubt" && soon(pays(wallet(60, 2), 50, { aside: 80, doubt: 72 })) === "doubt");
  check("... and where it would not do without that one either, it is short", soon(pays(wallet(60, 2), 50, { aside: 80, doubt: 70 })) === null && soon(pays(wallet(40, 2), 50, { aside: 80, doubt: 80 })) === null);
  const allThere = pays(wallet(80, 2), 50, { aside: 80, doubt: 80 });
  check("... and where all that is set aside is there, the chances are that none of it has been paid yet: that is another word", soon(allThere) === "perhaps" && same(lacks(allThere), [52, 52]) && soon(pays(wallet(79.99, 2), 50, { aside: 80, doubt: 80 })) === "doubt" && soon(pays(wallet(80, 2), 50, { aside: 80, doubt: 40 })) === null);
  check("... which is no matter where there is enough", soon(pays(wallet(82, 2), 50, { aside: 30, doubt: 30 })) === "it is there");
  check("something has moved since the wallet was read", soon(pays(wallet(20, 2), 50, { moved: true })) === "moved" && soon(pays(wallet(60, 2), 50, { aside: 80, doubt: 80, moved: true })) === "moved" && soon(pays(wallet(52, 2), 50, { moved: true })) === "it is there");

  // What is there may have come in for another order, a moment ago.
  const beside = pays(wallet(60, 2), 50, { others: [52] });
  check("what is on its way in for another is not this one's, though it may be there by now", soon(beside) === "others" && same(lacks(beside), [44, 52]) && soon(pays(wallet(104, 2), 50, { others: [52] })) === "it is there");
  check("... of each of them", soon(pays(wallet(104, 2), 50, { others: [20, 34] })) === "others" && soon(pays(wallet(106, 2), 50, { others: [20, 34] })) === "it is there");
  check("... which is no matter where that is not why it is short", soon(pays(wallet(40, 2), 50, { others: [30] })) === null && soon(pays(wallet(60, 2), 50, { others: [20], aside: 30 })) === null);
  check("... and it takes none of it", near(itsOwn(pays(wallet(103.5, 2), 50, { others: [52] })), 49.5));
  check("where there is less than that it has not come in, and what is there is the owner's own", soon(pays(wallet(60, 2), 50, { others: [60.01] })) === "it is there" && soon(pays(wallet(90, 2), 50, { aside: 30, others: [60.01] })) === "it is there" && same(lacks(pays(wallet(30, 2), 50, { others: [52] })), [22, 52]));
  check("... beside what was swapped for this one", near(itsOwn(pays(wallet(52, 2), 50, { others: [40], rest: 22, brought: 22, needed: 52 })), 50) && near(itsOwn(pays(wallet(92, 2), 50, { others: [40], rest: 22, brought: 22, needed: 52 })), 50));
  check("... which is its own whatever comes in for others", near(itsOwn(pays(wallet(60, 2), 50, { others: [5, 8], rest: 52, brought: 52, needed: 52 })), 50));
}

// ─────────────────────────── a buy, out of a balance ───────────────────────────
{
  /** A balance, and a fee on top of what is bought: 1%, and 2% on Base. */
  const balance = (usd: number): NonNullable<Purse["balance"]> => ({ usd, cost: (n, chain) => n * (chain === "base" ? 1.02 : 1.01) });
  const stock = (sizeUsd: number, chain = "solana") => ({ chain, sizeUsd });
  check("a stock takes its fee too, to the cent", cannotPay(balance(50.5), stock(50), []) === null && cannotPay(balance(50.49), stock(50), []) !== null);
  check("... said as one figure", says(cannotPay(balance(50.49), stock(50), []), "NOT_ENOUGH_FUNDS", "You need $50.50 for this order with its fee, and you have $50.49."));
  check("... and so are the ones that wait", cannotPay(balance(101), stock(50), [stock(50)]) === null && says(cannotPay(balance(100.99), stock(50), [stock(50)]), "NOT_ENOUGH_FUNDS", "Your other limit orders have $50.50 set aside. This one needs $50.50, and you have $100.99."));
  check(
    "each at the fee of its own chain, whichever this one is on",
    cannotPay(balance(101.5), stock(50), [stock(50, "base")]) === null &&
      cannotPay(balance(101.49), stock(50), [stock(50, "base")]) !== null &&
      cannotPay(balance(101.5), stock(50, "base"), [stock(50)]) === null &&
      cannotPay(balance(101.49), stock(50, "base"), [stock(50)]) !== null
  );
  // (Sums of dollars in binary are a hair off what they are in cents.)
  const cents: number[] = [];
  for (let n = 100; n < 10_000; n += 7) {
    const usd = n / 100;
    if (cannotPay({ usd: (n + 333) / 100, cost: (x) => x + 3.33 }, stock(usd), []) !== null) cents.push(usd);
  }
  check("what is there to the cent is there", cents.length === 0, cents.slice(0, 5));
}

// ─────────────────────────── a sell ───────────────────────────
{
  const all = { sizeUsd: null, levelUsd: 2 };
  const worth = (sizeUsd: number) => ({ ...all, sizeUsd });
  check("tokens that are there can be sold", cannotSell(100, all, 0) === null);
  check("none are there", says(cannotSell(0, all, 0), "NOTHING_TO_SELL", refusal("NOTHING_TO_SELL").message));
  check("all of them have a plan of their own", says(cannotSell(100, all, 100), "NOTHING_TO_SELL", FUNDS_COPY.allPlanned));
  check("... all but a crumb of rounding", cannotSell(100.0000001, all, 100)?.message === FUNDS_COPY.allPlanned);
  check("... or more than there are (some were sold by hand)", cannotSell(60, all, 100)?.message === FUNDS_COPY.allPlanned);
  check("some have, and the rest can be sold", cannotSell(100, all, 60) === null);

  check("so many dollars of it, which are there at its level", cannotSell(100, worth(200), 0) === null);
  check("... and are not", says(cannotSell(100, worth(210), 0), "NOT_ENOUGH_FUNDS", "What you hold here is worth $200.00 at that price. Enter less."));
  check("... where some of what is held has a plan of its own, that is said", says(cannotSell(100, worth(90), 60), "NOT_ENOUGH_FUNDS", "What you hold here, without your limit buy, is worth $80.00 at that price. Enter less."));
  check("... by what no other plan is to sell", cannotSell(100, worth(80), 60) === null && says(cannotSell(100, worth(90), 60), "NOT_ENOUGH_FUNDS", FUNDS_COPY.lessThanAsked(80, true)));

  const fee = (has: number, of: Partial<Counted> = {}) => canPayFee(wallet(has, 0.2), { there: coin(has), aside: 0n, fees: 0n, doubt: 0n, leaving: 0n, rest: 0n, booked: [], lowered: [], moved: false, unsure: false, ...of });
  check("a sell needs the network fee, and only that", fee(0.2).ok && same(fee(0.19), { ok: false, missing: coin(0.01), needs: coin(0.2), soon: null, message: FUNDS_COPY.noFee }), fee(0.19));
  check("... and nothing where Sigma pays it", canPayFee(wallet(0), { there: 0n, aside: 0n, fees: 0n, doubt: 0n, leaving: 0n, rest: 0n, booked: [], lowered: [], moved: false, unsure: false }).ok);
  check("... out of what lies there for others, and not out of what is leaving", fee(1, { aside: coin(1) }).ok && fee(1, { leaving: coin(0.8) }).ok && !fee(1, { leaving: coin(0.81) }).ok);
  check("... or may be there in a moment", same(fee(0.05, { moved: true }), { ok: false, missing: coin(0.15), needs: coin(0.2), soon: "moved", message: FUNDS_COPY.noFee }));
  check("... or has left since the wallet was read", !fee(1, { there: 0n }).ok);
}

// ─────────────────────────── whatever is there ───────────────────────────
{
  // Whatever the coin is worth, and however its figures come out: nobody whose money is
  // there is refused, none is taken without it, and with as much more of it in the wallet
  // as was said to be missing the same is asked for and taken; also where the coin has
  // fallen by a little since.
  let state = 7;
  const drawn = () => (state = (state * 48271) % 2147483647) / 2147483647;
  const amiss: unknown[] = [];
  const seen = { taken: 0, own: 0, brought: 0, a_little_short: 0, short: 0, moved: 0, others: 0, doubt: 0, perhaps: 0, then_taken: 0, once_more: 0, fees: 0 };
  for (let i = 0; i < 40_000; i += 1) {
    const chain = drawn() < 0.5 ? "solana" : "robinhood";
    const rate = 10 ** (drawn() * 4);
    const some = (usd: number, chance = 1) => (drawn() < chance ? coin(drawn() * usd, rate, chain) : 0n);
    const sizeUsd = 2 + drawn() * 500;
    const keep = some(5);
    const units = some(2_000, 0.8);
    const aside = some(600, 0.5);
    const fees = aside / BigInt(20 + Math.floor(drawn() * 200));
    const doubt = aside > 0n && drawn() < 0.3 ? aside / BigInt(1 + Math.floor(drawn() * 3)) : 0n;
    const goes = some(300, 0.2);
    const mine = drawn() < 0.3;
    const its: SwappedFor = { brought: mine ? some(700) : 0n, needed: mine ? coin(sizeUsd / (0.85 + drawn() * 0.3), rate, chain) + keep : 0n, others: [some(400, 0.2), some(100, 0.1)].filter((u) => u > 0n), unsaid: some(200, 0.2) };
    // (Less than nothing is in the rest where another was counted on what nobody has told
    // of: that, and a little more.)
    const untold = its.others.reduce((a, b) => a + b, its.unsaid);
    const lent = drawn() < 0.5 ? (untold * BigInt(Math.floor(drawn() * 1_100))) / 1_000n : 0n;
    const rest = (lent > 0n && drawn() < 0.5 ? 0n : some(700, 0.6)) - lent;
    const counted: Counted = { there: units, aside, fees, doubt, leaving: goes < units ? goes : units, rest, booked: [], lowered: [], moved: drawn() < 0.1, unsure: false };
    const held: CoinHeld = { units, usd: rate, keep };
    const is = canPay(held, { chain, sizeUsd }, counted, its);

    const min = (a: bigint, b: bigint) => (a < b ? a : b);
    const most = (a: bigint, b: bigint) => (a > b ? a : b);
    /** What is this order's own there, if it is left as much as this; and at the worst, for
     *  any of what is on its way in for others may be in it. */
    const there = units - counted.leaving;
    /** As much of what is there may be of dollars that nobody else has. */
    const may = (unsaid: bigint) => most(rest + (unsaid * 11n) / 10n, 0n);
    const inRest = min(rest < 0n ? may(untold) : rest, there);
    // What there is beside that is what the others are to pay with, and then what their
    // trades cost. What is still missing of that is in the rest.
    const costs = (apart: bigint) => fees - min(fees, most(there - inRest - (apart - fees), 0n));
    const swapped = (apart: bigint) => min(its.brought, most(inRest - costs(apart), 0n));
    const brought = swapped(aside);
    const left = (apart: bigint, others: readonly bigint[] = [], coming = 0n) => {
      const [free, is] = [most(there - apart - coming, 0n), swapped(apart)];
      return most(is, free - others.reduce((all, u) => (u <= free - is ? all + u : all), 0n));
    };
    const own = left(aside, its.others);
    const worst = [[], ...its.others.map((u) => [u]), its.others].map((these) => left(aside, [], these.reduce((a, b) => a + b, 0n)));
    const needs = BigInt(Math.ceil((sizeUsd / rate) * 1e9)) * 10n ** BigInt(coinDecimals(chain) - 9) + keep;
    const least = Number(needs - keep);
    const paid = is.ok ? is.payMostRaw : 0n;
    /** (What would not be there yet, if it is for others, may be of what nobody has said.) */
    const isTheirs = (u: bigint) => u <= most(there - aside, 0n) - brought;
    const ofDollars = may(its.unsaid + its.others.filter((u) => !isTheirs(u)).reduce((a, b) => a + b, 0n));
    const isDoubt = left(aside - doubt) >= needs;
    const faults = [
      own >= needs && !is.ok ? "its money is there, and it is refused" : "",
      is.ok && paid + keep > own ? "it is taken with more than is its own" : "",
      is.ok && its.others.some((u, i) => paid + keep > worst[i + 1] && isTheirs(u)) ? "it is taken with what came in for another" : "",
      is.ok && Number(paid) < least * (its.needed > 0n ? 0.87 : 0.979) ? "it is taken with too little" : "",
      is.ok && paid > needs - keep ? "it pays more than its dollars" : "",
      is.ok && is.swappedRaw !== min(ofDollars, paid) ? "it does not take of what may be of dollars first" : "",
      !is.ok && is.missing !== is.needs - own + most(costs(aside) - inRest, 0n) ? "what is missing is not what is missing" : "",
      !is.ok && (is.missing <= 0n || is.missing > is.needs + fees || is.needs > needs) ? "it is asked for more than it needs, or for nothing" : "",
      !is.ok && counted.moved !== (is.soon === "moved") ? "something moved, and that is not said, or it did not" : "",
      !is.ok && is.soon === "others" && left(aside) <= own ? "others are named for nothing" : "",
      !is.ok && (is.soon === "doubt" || is.soon === "perhaps") && (left(aside - doubt) <= left(aside) || (there >= aside) !== (is.soon === "perhaps")) ? "a doubt is named for nothing" : "",
      !is.ok && is.soon === null && (left(aside) >= needs || isDoubt) ? "it only seems short, and that is not said" : "",
    ].filter(Boolean);
    if (is.ok) seen[brought === own && its.brought > 0n ? "brought" : paid + keep < needs ? "a_little_short" : "own"] += 1;
    else seen[is.soon ?? "short"] += 1;
    seen.taken += Number(is.ok);
    if (!is.ok && (is.soon === null || is.soon === "perhaps")) {
      const fell = drawn() < 0.5 ? 1 : 1 - drawn() * 0.09;
      const once = (asked: Extract<Paid, { ok: false }>, swapped: bigint): [Paid, bigint] => {
        const now: CoinHeld = { units: units + swapped, usd: rate * fell, keep };
        return [canPay(now, { chain, sizeUsd }, { ...counted, there: now.units, rest: rest + swapped }, { ...its, brought: swapped + its.brought, needed: asked.needs }), swapped];
      };
      const [then, swapped] = once(is, is.missing);
      // (Another was counted on what nobody has told of, and the others that wait are short
      // too: then that is what is still missing, with what this one had of it and what their
      // trades cost, and no more.)
      const [last] = then.ok || rest >= 0n ? [then] : once(then, swapped + then.missing);
      if (then.ok) seen.then_taken += 1;
      else if (last.ok && !then.ok && then.missing <= then.needs - is.missing - rest + fees) seen.once_more += 1;
      else faults.push("with what was missing it is refused once more");
    }
    const fee = canPayFee(held, counted);
    if (fee.ok !== there >= keep || (!fee.ok && (fee.missing !== keep - there || fee.needs !== keep))) faults.push("a sell's fee is not what it is");
    seen.fees += Number(!fee.ok);
    if (faults.length) amiss.push({ faults, chain, rate, sizeUsd, held, counted, its, is });
  }
  check("over 40,000 wallets none is refused that has its money, and none is taken that has not", amiss.length === 0 && Object.values(seen).every((n) => n > 60), amiss.length ? [amiss.length, amiss[0]] : seen);
}

// ─────────────────────────── whose tokens are whose ───────────────────────────
{
  check("nothing set aside: all of them", ownTokens(100, 0) === 100);
  check("some: the rest", ownTokens(100, 40) === 60);
  check("all, or more than there are: none", ownTokens(100, 100) === 0 && ownTokens(100, 130) === 0 && ownTokens(0, 0) === 0 && ownTokens(0, 5) === 0);
  check("what rounding leaves is none", ownTokens(100, 99.7) === 0 && ownTokens(100, 98) === 2);
}

// ─────────────────────────── the sentences ───────────────────────────
{
  const said = [FUNDS_COPY.short(1_234.561, 1_000), FUNDS_COPY.beside(30, 52.001, 70), FUNDS_COPY.noFee, FUNDS_COPY.allPlanned, FUNDS_COPY.lessThanAsked(0.309, false)];
  check("figures are dollars with their cents", said[0] === "You need $1,234.57 for this order with its fee, and you have $1,000.00." && said[4] === "What you hold here is worth $0.30 at that price. Enter less.", said);
  check("a figure that is whole to the cent is not moved by one", FUNDS_COPY.short(52.1, 40.02) === "You need $52.10 for this order with its fee, and you have $40.02.");
  check("no coin is named: the owner is shown dollars", said.every((s) => !/\b(SOL|ETH|USDC|wei|lamports?|gas)\b/i.test(s)));
}

console.log(`funds: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
