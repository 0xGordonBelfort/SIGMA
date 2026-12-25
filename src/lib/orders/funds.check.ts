// Self-check for the money an order is placed on (funds.ts), and for the
// sentences that name it (copy.ts).
// Run:
//   npx tsx src/lib/orders/funds.check.ts
// Pure: fetches nothing, stores nothing.
import { MONEY_SLACK } from "./constants";
import { FUNDS_COPY, refusal } from "./copy";
import { cannotPay, cannotSell, ownTokens } from "./funds";
import type { Purse } from "./ports";
import type { OrderRefusal } from "./types";

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail: unknown = "") {
  if (ok) pass += 1;
  else {
    fail += 1;
    console.error(`FAIL ${name}${detail === "" ? "" : `: ${JSON.stringify(detail)}`}`);
  }
}

/** What a wallet has: these dollars, `keep` of them for the network fee. */
const wallet = (usd: number, keep = 0, tokens: number | null = null): Purse => ({ at: 0, usd, keep, cost: (n) => n, tokens });
/** What a balance has, and a fee on top of what is bought: 1%, and 2% on Base. */
const balance = (usd: number): Purse => ({ at: 0, usd, keep: 0, cost: (n, chain) => n * (chain === "base" ? 1.02 : 1.01), tokens: null });
const launch = (sizeUsd: number) => ({ assetKind: "launch" as const, chain: "solana", sizeUsd });
const stock = (sizeUsd: number, chain = "solana") => ({ assetKind: "stock" as const, chain, sizeUsd });
const says = (r: OrderRefusal | null, code: string, message: string) => r !== null && r.code === code && r.message === message;

// ─────────────────────────── a buy ───────────────────────────
{
  check("the money is there", cannotPay(wallet(100), launch(50), []) === null);
  check("... with what is kept for the network fee", cannotPay(wallet(52, 2), launch(50), []) === null);
  const short = cannotPay(wallet(40.029, 2.1), launch(50), []);
  check("it is not: both figures are said, what it needs rounded up and what there is rounded down", says(short, "NOT_ENOUGH_FUNDS", "You need $52.10 for this order with its fee, and you have $40.02."), short);
  check("an empty wallet", says(cannotPay(wallet(0, 2), launch(50), []), "NOT_ENOUGH_FUNDS", "You need $52.00 for this order with its fee, and you have $0.00."));
  check("where Sigma pays the network fee nothing is kept", cannotPay(wallet(50, 0), launch(50), []) === null);

  // The page counted the coin at its own rate, and the server at one of its own.
  const least = 50 * (1 - MONEY_SLACK) + 2;
  check("a wallet that is short by what a rate moves has the money", cannotPay(wallet(least, 2), launch(50), []) === null);
  check("... and one that is short by more has not", cannotPay(wallet(least - 0.01, 2), launch(50), []) !== null);
  // That is of this order's own dollars. What is kept for the fee, and what the
  // others wait for, are the server's own figures, with nothing to give.
  check("... and what else is to be paid out of it makes that no more", cannotPay(wallet(least + 400, 2), launch(50), [launch(400)]) === null && cannotPay(wallet(least + 399.99, 2), launch(50), [launch(400)]) !== null);

  // A dollar is not promised twice.
  check("what the other limit buys wait for is set aside", cannotPay(wallet(100, 2), launch(50), [launch(40)]) === null && cannotPay(wallet(90, 2), launch(50), [launch(40)]) !== null);
  const beside = cannotPay(wallet(70, 2), launch(50), [launch(20), launch(10)]);
  check("where the money would do for this one alone, the others are named", says(beside, "NOT_ENOUGH_FUNDS", "Your other limit orders have $30.00 set aside. This one needs $52.00, and you have $70.00."), beside);
  check("... and where it would not, only this one's own figures", says(cannotPay(wallet(40, 2), launch(50), [launch(20)]), "NOT_ENOUGH_FUNDS", FUNDS_COPY.short(52, 40)));

  // A stock is paid for in dollars, and Sigma's fee is on top of them.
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
    if (cannotPay({ usd: (n + 333) / 100, keep: 0, cost: (x) => x + 3.33, tokens: null, at: 0 }, stock(usd), []) !== null) cents.push(usd);
  }
  check("what is there to the cent is there", cents.length === 0, cents.slice(0, 5));
}

// ─────────────────────────── a sell ───────────────────────────
{
  const all = { assetKind: "launch" as const, sizeUsd: null, levelUsd: 2 };
  const worth = (sizeUsd: number) => ({ ...all, sizeUsd });
  check("tokens that are there can be sold", cannotSell(wallet(5, 0.2, 100), all, 0) === null);
  check("none are there", says(cannotSell(wallet(5, 0.2, 0), all, 0), "NOTHING_TO_SELL", refusal("NOTHING_TO_SELL").message));
  check("... nor where nobody could count them", cannotSell(wallet(5, 0.2, null), all, 0)?.code === "NOTHING_TO_SELL");
  check("all of them have a plan of their own", says(cannotSell(wallet(5, 0.2, 100), all, 100), "NOTHING_TO_SELL", FUNDS_COPY.allPlanned));
  check("... all but a crumb of rounding", cannotSell(wallet(5, 0.2, 100.0000001), all, 100)?.message === FUNDS_COPY.allPlanned);
  check("... or more than there are (some were sold by hand)", cannotSell(wallet(5, 0.2, 60), all, 100)?.message === FUNDS_COPY.allPlanned);
  check("some have, and the rest can be sold", cannotSell(wallet(5, 0.2, 100), all, 60) === null);

  check("so many dollars of it, which are there at its level", cannotSell(wallet(5, 0.2, 100), worth(200), 0) === null);
  check("... and are not", says(cannotSell(wallet(5, 0.2, 100), worth(210), 0), "NOT_ENOUGH_FUNDS", "What you hold here is worth $200.00 at that price. Enter less."));
  check("... where some of what is held has a plan of its own, that is said", says(cannotSell(wallet(5, 0.2, 100), worth(90), 60), "NOT_ENOUGH_FUNDS", "What you hold here, without your limit buy, is worth $80.00 at that price. Enter less."));
  check("... by what no other plan is to sell", cannotSell(wallet(5, 0.2, 100), worth(80), 60) === null && says(cannotSell(wallet(5, 0.2, 100), worth(90), 60), "NOT_ENOUGH_FUNDS", FUNDS_COPY.lessThanAsked(80, true)));

  check("a sell needs the network fee, and only that", cannotSell(wallet(0.2, 0.2, 100), all, 0) === null && says(cannotSell(wallet(0.19, 0.2, 100), all, 0), "NOT_ENOUGH_FUNDS", FUNDS_COPY.noFee));
  check("... and nothing where Sigma pays it", cannotSell(wallet(0, 0, 100), all, 0) === null);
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
