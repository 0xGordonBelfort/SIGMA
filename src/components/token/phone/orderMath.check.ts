// Self-check for the chart's orders (orderMath.ts).
// Run:
//   npx tsx src/components/token/phone/orderMath.check.ts
// Pure: fetches nothing, stores nothing.
import { ORDER_ABOVE, ORDER_NAME, ORDER_TONE, levelProblem, orderLevels, orderWords, soundOrder, withOrder, type TokenOrder } from "./orderMath";

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) pass += 1;
  else {
    fail += 1;
    console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
  }
}

// ── Names, colours, sides ──
check("names", ORDER_NAME["limit-buy"] === "Limit buy" && ORDER_NAME["limit-sell"] === "Limit sell" && ORDER_NAME["take-profit"] === "Take profit" && ORDER_NAME["stop-loss"] === "Stop loss");
check("a buy and a take profit are green, a sell and a stop rose", ORDER_TONE["limit-buy"] === "up" && ORDER_TONE["take-profit"] === "up" && ORDER_TONE["limit-sell"] === "down" && ORDER_TONE["stop-loss"] === "down");
check("a limit sell and a take profit wait over the price; a limit buy and a stop under it", ORDER_ABOVE["limit-sell"] && ORDER_ABOVE["take-profit"] && !ORDER_ABOVE["limit-buy"] && !ORDER_ABOVE["stop-loss"]);

// ── Which side of today's price a level may stand on ──
check("a limit buy under the price stands", levelProblem("limit-buy", 90, 100) === null);
check("a limit buy over the price does not wait", levelProblem("limit-buy", 110, 100) === "Set it under today's price");
check("a limit buy AT the price does not wait", levelProblem("limit-buy", 100, 100) === "Set it under today's price");
check("a limit sell over the price stands", levelProblem("limit-sell", 110, 100) === null);
check("a limit sell under the price does not wait", levelProblem("limit-sell", 90, 100) === "Set it over today's price");
check("a take profit over the price stands", levelProblem("take-profit", 150, 100) === null);
check("a take profit under the price would go off at once", levelProblem("take-profit", 99, 100) === "Set it over today's price");
check("a stop under the price stands", levelProblem("stop-loss", 80, 100) === null);
check("a stop over the price would go off at once", levelProblem("stop-loss", 101, 100) === "Set it under today's price");
check("a stop AT the price would go off at once", levelProblem("stop-loss", 100, 100) === "Set it under today's price");
check("no level yet: nothing to say", levelProblem("limit-buy", null, 100) === null && levelProblem("stop-loss", 0, 100) === null);
check("no price today: nothing to say", levelProblem("limit-buy", 90, null) === null && levelProblem("limit-buy", 90, 0) === null);
check("tiny prices compare as numbers", levelProblem("limit-buy", 0.00000031, 0.00000042) === null && levelProblem("limit-sell", 0.00000031, 0.00000042) !== null);

// ── What an order says of itself ──
check("a buy", orderWords({ kind: "limit-buy", priceUsd: 1400, usd: 100, pct: null }) === "Buy $100.00 at $1,400", orderWords({ kind: "limit-buy", priceUsd: 1400, usd: 100, pct: null }));
check("a sell by share", orderWords({ kind: "limit-sell", priceUsd: 1650, usd: null, pct: 25 }) === "Sell 25% at $1,650");
check("a sell by dollars", orderWords({ kind: "limit-sell", priceUsd: 1650, usd: 250, pct: null }) === "Sell $250.00 at $1,650");
check("a sell of all of it", orderWords({ kind: "limit-sell", priceUsd: 2000, usd: null, pct: 100 }) === "Sell all at $2,000");
check("a take profit sells all", orderWords({ kind: "take-profit", priceUsd: 2000, usd: null, pct: null }) === "Sell all at $2,000");
check("a stop sells all", orderWords({ kind: "stop-loss", priceUsd: 900.5, usd: null, pct: null }) === "Sell all at $900.50", orderWords({ kind: "stop-loss", priceUsd: 900.5, usd: null, pct: null }));

// ── The chart's levels ──
{
  const orders: TokenOrder[] = [
    { id: "a", kind: "limit-buy", priceUsd: 50, usd: 100, pct: null, at: 1 },
    { id: "b", kind: "take-profit", priceUsd: 200, usd: null, pct: null, at: 2 },
  ];
  const levels = orderLevels(orders, 100, 1_000_000);
  check("levels are in the chart's unit (market cap)", levels.length === 2 && levels[0].value === 500_000 && levels[1].value === 2_000_000);
  check("levels carry the order's name and its figure", levels[0].label === "Limit buy" && levels[0].text === "$50" && levels[1].label === "Take profit" && levels[1].text === "$200");
  check("no price or no cap: no levels", orderLevels(orders, null, 1e6).length === 0 && orderLevels(orders, 100, null).length === 0 && orderLevels(orders, 0, 1e6).length === 0);
}

// ── Laying a new order into the list ──
{
  const buy1: TokenOrder = { id: "1", kind: "limit-buy", priceUsd: 90, usd: 100, pct: null, at: 1 };
  const buy2: TokenOrder = { id: "2", kind: "limit-buy", priceUsd: 80, usd: 50, pct: null, at: 2 };
  const tp1: TokenOrder = { id: "3", kind: "take-profit", priceUsd: 150, usd: null, pct: null, at: 3 };
  const tp2: TokenOrder = { id: "4", kind: "take-profit", priceUsd: 170, usd: null, pct: null, at: 4 };
  const sl: TokenOrder = { id: "5", kind: "stop-loss", priceUsd: 70, usd: null, pct: null, at: 5 };
  const a = withOrder([buy1], buy2);
  check("limit orders stand side by side, newest first", a.length === 2 && a[0].id === "2" && a[1].id === "1");
  const b = withOrder([tp1, buy1], tp2);
  check("a new take profit takes the old one's place", b.length === 2 && b[0].id === "4" && b.some((o) => o.id === "1") && !b.some((o) => o.id === "3"));
  const c = withOrder([tp2, buy1], sl);
  check("a stop does not displace the take profit", c.length === 3 && c[0].id === "5" && c.some((o) => o.id === "4"));
  check("the same limit order is not kept twice", withOrder([buy1], buy1).length === 1);
}

// ── What is read back from storage ──
check("a whole order reads back", JSON.stringify(soundOrder({ id: "x", kind: "limit-buy", priceUsd: 5, usd: 10, pct: null, at: 7 })) === JSON.stringify({ id: "x", kind: "limit-buy", priceUsd: 5, usd: 10, pct: null, at: 7 }));
check("a buy with no size is not an order", soundOrder({ id: "x", kind: "limit-buy", priceUsd: 5, usd: null, pct: null, at: 7 }) === null);
check("an unknown kind is left out", soundOrder({ id: "x", kind: "trailing", priceUsd: 5, usd: 1 }) === null);
check("a level of nothing is left out", soundOrder({ id: "x", kind: "stop-loss", priceUsd: 0 }) === null && soundOrder({ id: "x", kind: "stop-loss", priceUsd: Number.NaN }) === null);
check("no id is left out", soundOrder({ kind: "stop-loss", priceUsd: 5 }) === null);
check("a share over the whole is dropped", soundOrder({ id: "x", kind: "limit-sell", priceUsd: 5, pct: 140 })?.pct === null);
check("junk is left out", soundOrder(null) === null && soundOrder("order") === null && soundOrder(42) === null);

console.log(`orderMath: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
