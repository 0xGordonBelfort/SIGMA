// Self-check for the chart's orders (orderMath.ts).
// Run:
//   npx tsx src/components/token/phone/orderMath.check.ts
// Pure: fetches nothing, stores nothing.
import {
  LEVEL_START,
  LEVEL_STEPS,
  NOTES_MOST,
  ORDER_ABOVE,
  ORDER_LINES_ON,
  ORDER_NAME,
  ORDER_TONE,
  drawnOrders,
  exitWords,
  fillWords,
  gainBase,
  gainLevel,
  gainOf,
  gainPlaces,
  gainText,
  gainWithin,
  isLimit,
  levelAt,
  levelMetrics,
  levelProblem,
  levelText,
  limitSize,
  nearestPlace,
  orderLevels,
  noteLines,
  orderNotes,
  ordersOnChart,
  orderWords,
  soundOrder,
  stepWords,
  withOrder,
  type ExitKind,
  type GainTerms,
  type LimitKind,
  type TokenOrder,
} from "./orderMath";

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
check("a buy that has filled", orderWords({ kind: "limit-buy", priceUsd: 0.666, usd: 100, pct: null, filledAt: 9 }) === "Bought $100.00 at $0.666");
check("a fill: a buy", fillWords({ kind: "limit-buy", priceUsd: 0.666, usd: 100, pct: null }, "GOAT") === "Bought $100.00 of GOAT at $0.666", fillWords({ kind: "limit-buy", priceUsd: 0.666, usd: 100, pct: null }, "GOAT"));
check("a fill: a buy, its level as the reader reads it", fillWords({ kind: "limit-buy", priceUsd: 0.666, usd: 100, pct: null }, "GOAT", "$666M MC") === "Bought $100.00 of GOAT at $666M MC");
check("a fill: a share sold", fillWords({ kind: "limit-sell", priceUsd: 0.814, usd: null, pct: 25 }, "GOAT") === "Sold 25% of your GOAT at $0.814");
check("a fill: dollars sold", fillWords({ kind: "limit-sell", priceUsd: 0.814, usd: 50, pct: null }, "GOAT") === "Sold $50.00 of GOAT at $0.814");
check("a fill: all of it sold", fillWords({ kind: "limit-sell", priceUsd: 0.814, usd: null, pct: 100 }, "GOAT") === "Sold all your GOAT at $0.814");
check("a fill on a sample token says it is one", fillWords({ kind: "limit-buy", priceUsd: 0.666, usd: 100, pct: null }, "GOAT", undefined, true) === "Sample buy: $100.00 of GOAT at $0.666" && fillWords({ kind: "limit-sell", priceUsd: 0.814, usd: null, pct: 25 }, "GOAT", undefined, true) === "Sample sell: 25% of your GOAT at $0.814");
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
  const sell: TokenOrder = { id: "6", kind: "limit-sell", priceUsd: 120, usd: null, pct: 25, at: 6 };
  const a = withOrder([buy1, tp1], buy2);
  check("one limit order per chart: the new one takes the old one's place", a.length === 2 && a[0].id === "2" && a[1].id === "3", JSON.stringify(a));
  check("a buy or a sell, they share the one place", withOrder([buy1, sl], sell).map((o) => o.id).join() === "6,5" && withOrder([sell], buy1).map((o) => o.id).join() === "1");
  check("the two limit kinds, and no others", isLimit(buy1) && isLimit(sell) && !isLimit(tp1) && !isLimit(sl));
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
{
  const back = (v: object) => soundOrder({ id: "x", kind: "limit-buy", priceUsd: 5, usd: 10, pct: null, at: 7, ...v });
  const whole = back({ tpPct: 50, slPct: -20, filledAt: 11 });
  check("a buy reads back with its exits and its fill", whole?.tpPct === 50 && whole.slPct === -20 && whole.filledAt === 11, JSON.stringify(whole));
  check("a take profit that is no profit is dropped", back({ tpPct: 0 })?.tpPct === undefined && back({ tpPct: -5 })?.tpPct === undefined && back({ tpPct: Number.NaN })?.tpPct === undefined);
  check("a stop that is no loss, or loses more than all of it, is dropped", back({ slPct: 5 })?.slPct === undefined && back({ slPct: -100 })?.slPct === undefined && back({ slPct: 0 })?.slPct === undefined);
  const other = soundOrder({ id: "x", kind: "limit-sell", priceUsd: 5, usd: null, pct: 25, at: 7, tpPct: 50, slPct: -20, filledAt: 11 });
  check("only a buy carries exits or is held once filled", other !== null && !("tpPct" in other) && !("slPct" in other) && !("filledAt" in other), JSON.stringify(other));
}
check("junk is left out", soundOrder(null) === null && soundOrder("order") === null && soundOrder(42) === null);

// ── A level read as a price or as a market cap ──
check("a level in dollars", levelText(0.703, "usd", 0.74, 740e6) === "$0.703", levelText(0.703, "usd", 0.74, 740e6));
check("a level as market cap", levelText(0.703, "mc", 0.74, 740e6) === "$703M", levelText(0.703, "mc", 0.74, 740e6));
check("no market cap to scale by: the price", levelText(0.703, "mc", 0.74, null) === "$0.703" && levelText(0.703, "mc", null, 740e6) === "$0.703");
check("both, for the small print", levelMetrics(1.11, 0.74, 740e6) === "$1.11 \u00b7 $1.11B MC", levelMetrics(1.11, 0.74, 740e6));
check("the small print with no market cap", levelMetrics(1.11, 0.74, null) === "$1.11" && levelMetrics(1.11, null, 740e6) === "$1.11");
check("an order's words with its level as market cap", orderWords({ kind: "limit-buy", priceUsd: 0.703, usd: 50, pct: null }, "$703M MC") === "Buy $50.00 at $703M MC");
{
  const one: TokenOrder[] = [{ id: "a", kind: "limit-buy", priceUsd: 0.666, usd: 50, pct: null, at: 1 }];
  const texts = [orderLevels(one, 0.74, 740e6, "mc")[0].text, orderLevels(one, 0.74, 740e6, "usd")[0].text, orderLevels(one, 0.74, 740e6)[0].text];
  check("the chart's words for a level follow the unit", texts[0] === "$666M" && texts[1] === "$0.666" && texts[2] === "$0.666", texts.join(" | "));
  check("the unit never moves the level", orderLevels(one, 0.74, 740e6, "mc")[0].value === orderLevels(one, 0.74, 740e6, "usd")[0].value);
}

// ── A limit order's level is set by a bar ──
{
  const kinds: LimitKind[] = ["limit-buy", "limit-sell"];
  for (const kind of kinds) {
    const steps = LEVEL_STEPS[kind];
    check(`${kind}: the steps climb`, steps.every((v, i) => v > 0 && (i === 0 || v > steps[i - 1])));
    check(`${kind}: every step stands on the side the order waits on`, steps.every((pct) => levelProblem(kind, levelAt(kind, 100, pct), 100) === null));
    check(`${kind}: every step is a price above nothing`, steps.every((pct) => levelAt(kind, 100, pct) > 0));
    check(`${kind}: the drawer opens on a step its bar has`, steps.includes(LEVEL_START[kind]));
  }
  check("a limit buy 5% under 100 is 95", Math.abs(levelAt("limit-buy", 100, 5) - 95) < 1e-9);
  check("a limit sell 10% over 100 is 110", Math.abs(levelAt("limit-sell", 100, 10) - 110) < 1e-9);
  check("step words", stepWords("limit-buy", 5) === "5% under" && stepWords("limit-sell", 50) === "50% over" && stepWords("limit-buy", 7.5) === "7.5% under");
}

// ── The size of a limit order given in dollars ──
check("a buy spends the dollars given", JSON.stringify(limitSize("limit-buy", 50, null)) === JSON.stringify({ usd: 50, pct: null }) && limitSize("limit-buy", 50, 10).usd === 50);
check("a sell brings in the dollars given", JSON.stringify(limitSize("limit-sell", 50, 518)) === JSON.stringify({ usd: 50, pct: null }));
check("a sell of as much as is held, or more, is all of it", JSON.stringify(limitSize("limit-sell", 518, 518)) === JSON.stringify({ usd: null, pct: 100 }) && limitSize("limit-sell", 9999, 518).pct === 100);
check("a holding that is not known does not size the sell", limitSize("limit-sell", 50, null).usd === 50);

// ── A take profit and a stop are set by the gain ──
{
  check("with nothing held a gain is counted from today's price", gainBase(null, 2) === 2 && gainBase(0, 2) === 2 && gainBase(Number.NaN, 2) === 2);
  check("with a position it is counted from the entry", gainBase(1.5, 2) === 1.5);

  // Nothing held: the base is today's price.
  const tp = gainPlaces("take-profit", 100, 100);
  const sl = gainPlaces("stop-loss", 100, 100);
  check("nothing held: a take profit's gains", JSON.stringify(tp) === JSON.stringify([5, 10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200, 300, 500, 1000]), JSON.stringify(tp));
  check("nothing held: a stop's losses, nearest first", JSON.stringify(sl) === JSON.stringify([-5, -10, -15, -20, -25, -30, -40, -50, -60, -75, -90]), JSON.stringify(sl));
  const odd = gainPlaces("take-profit", 0.74, 0.74);
  check("today's price itself is never a place", odd[0] === 5 && gainPlaces("stop-loss", 0.74, 0.74)[0] === -5, JSON.stringify(odd));

  // A position up 80% (entered at 100, now 180).
  const tpUp = gainPlaces("take-profit", 100, 180);
  const slUp = gainPlaces("stop-loss", 100, 180);
  check("in profit: a take profit starts past today's gain", tpUp[0] === 100 && tpUp.length === 15, JSON.stringify(tpUp));
  check("in profit: a stop can lock a gain in", slUp[0] === 75 && slUp.includes(0) && slUp[slUp.length - 1] === -90, JSON.stringify(slUp));

  // A position down 40% (entered at 100, now 60).
  const tpDown = gainPlaces("take-profit", 100, 60);
  const slDown = gainPlaces("stop-loss", 100, 60);
  check("under water: a take profit starts at break-even, never under the entry", tpDown[0] === 0 && tpDown.every((g) => g >= 0), JSON.stringify(tpDown));
  check("under water: a stop starts past today's loss", slDown[0] === -50 && slDown[slDown.length - 1] === -90, JSON.stringify(slDown));

  // A position up a hundredfold and more still has a take profit to set.
  const tpMoon = gainPlaces("take-profit", 1, 150);
  check("a hundredfold up: the gains go on", tpMoon.length === 15 && tpMoon[0] === 15000, JSON.stringify(tpMoon));

  const cases: [ExitKind, number, number, number[]][] = [
    ["take-profit", 100, 100, tp],
    ["stop-loss", 100, 100, sl],
    ["take-profit", 100, 180, tpUp],
    ["stop-loss", 100, 180, slUp],
    ["take-profit", 100, 60, tpDown],
    ["stop-loss", 100, 60, slDown],
    ["take-profit", 1, 150, tpMoon],
  ];
  for (const [kind, base, now, places] of cases) {
    const tag = `${kind} from ${base} at ${now}`;
    check(`${tag}: every place waits on the right side of today's price`, places.length > 0 && places.every((g) => levelProblem(kind, gainLevel(base, g), now) === null));
    check(`${tag}: every place is a price above nothing`, places.every((g) => gainLevel(base, g) > 0));
    check(`${tag}: the places run outward from today's price`, places.every((g, i) => i === 0 || (kind === "take-profit" ? g > places[i - 1] : g < places[i - 1])));
    check(`${tag}: a level set on a place opens on that place again`, places.every((g, i) => nearestPlace(places, gainOf(base, gainLevel(base, g))) === i));
  }
  check("no price: no places", gainPlaces("take-profit", 0, 100).length === 0 && gainPlaces("stop-loss", 100, 0).length === 0);

  check("a gain's price", Math.abs(gainLevel(2, 50) - 3) < 1e-9 && Math.abs(gainLevel(2, -25) - 1.5) < 1e-9 && gainLevel(2, 0) === 2);
  check("a price's gain", Math.abs(gainOf(2, 3) - 50) < 1e-9 && Math.abs(gainOf(2, 1.5) + 25) < 1e-9);
  const words = [gainText(50), gainText(-20), gainText(0), gainText(7.5), gainText(1500), gainText(48.4), gainText(-0.04), gainText(-7.5)];
  check(
    "gain words",
    words.join(" ") === "+50% \u221220% 0% +7.5% +1,500% +48% 0% \u22127.5%",
    words.join(" ")
  );
  check("a pair on the buy screen, one of the two, and neither", exitWords(50, -20) === "TP +50% \u00b7 SL \u221220%" && exitWords(null, -5) === "SL \u22125%" && exitWords(100, null) === "TP +100%" && exitWords(null, null) === null, String(exitWords(50, -20)));
  check("the place nearest a kept gain", nearestPlace(tp, 48) === tp.indexOf(50) && nearestPlace(tp, 1) === 0 && nearestPlace(tp, 99999) === tp.length - 1 && nearestPlace(sl, -22) === sl.indexOf(-20));
  check("no places, no nearest", nearestPlace([], 5) === null && nearestPlace(tp, Number.NaN) === null);
}

// ── Which orders the chart draws ──
{
  const all: TokenOrder[] = [
    { id: "a", kind: "limit-buy", priceUsd: 90, usd: 50, pct: null, at: 1 },
    { id: "b", kind: "limit-sell", priceUsd: 120, usd: null, pct: 25, at: 2 },
    { id: "c", kind: "take-profit", priceUsd: 150, usd: null, pct: null, at: 3 },
    { id: "d", kind: "stop-loss", priceUsd: 80, usd: null, pct: null, at: 4 },
  ];
  const kinds = (limit: boolean, exit: boolean) =>
    ordersOnChart(all, { limit, exit })
      .map((o) => o.kind)
      .join(",");
  check("every order is drawn until a switch is turned off", ORDER_LINES_ON.limit && ORDER_LINES_ON.exit && ordersOnChart(all, ORDER_LINES_ON).length === 4);
  check("the clock's switch off: the take profit and the stop only", kinds(false, true) === "take-profit,stop-loss", kinds(false, true));
  check("the TP/SL switch off: the limit orders only", kinds(true, false) === "limit-buy,limit-sell", kinds(true, false));
  check("both off: nothing of the orders is drawn", kinds(false, false) === "");
  check("a switch hides lines and keeps the orders", all.length === 4 && orderLevels(ordersOnChart(all, { limit: false, exit: true }), 100, 1e6).length === 2);
}

// ── A limit buy is drawn with the exits it carries ──
{
  const buy: TokenOrder = { id: "b", kind: "limit-buy", priceUsd: 0.666, usd: 100, pct: null, at: 1, tpPct: 50, slPct: -20 };
  const line = (list: readonly TokenOrder[]) => drawnOrders(list).map((o) => `${o.kind} ${o.priceUsd.toFixed(4)}`).join(" | ");
  check("waiting: its level, its take profit and its stop", line([buy]) === "limit-buy 0.6660 | take-profit 0.9990 | stop-loss 0.5328", line([buy]));
  check("filled: only what still waits", line([{ ...buy, filledAt: 5 }]) === "take-profit 0.9990 | stop-loss 0.5328");
  check("filled, with no exits: nothing waits", line([{ ...buy, tpPct: undefined, slPct: undefined, filledAt: 5 }]) === "");
  check("one exit alone", line([{ ...buy, slPct: null }]) === "limit-buy 0.6660 | take-profit 0.9990");
  const plain: TokenOrder[] = [{ id: "s", kind: "limit-sell", priceUsd: 0.8, usd: null, pct: 25, at: 1 }, { id: "t", kind: "take-profit", priceUsd: 1, usd: null, pct: null, at: 2 }];
  check("every other order is drawn as it is", JSON.stringify(drawnOrders(plain)) === JSON.stringify(plain));
  check("each line has a name of its own", new Set(drawnOrders([buy, ...plain]).map((o) => o.id)).size === 5);
  const { notes, more } = orderNotes(drawnOrders([buy]), 0.74, 740e6, "mc");
  check("the whole plan is written on the chart's one line", more === 0 && notes.map((n) => n.text).join(" | ") === "Take profit $999M \u25b2 | Limit buy $666M \u25bc | Stop loss $532.8M \u25bc", notes.map((n) => n.text).join(" | "));
}

// ── The orders, written along the top of the chart ──
{
  const o = (id: string, kind: TokenOrder["kind"], priceUsd: number): TokenOrder => ({ id, kind, priceUsd, usd: null, pct: null, at: 1 });
  const three = [o("s", "stop-loss", 0.592), o("t", "take-profit", 1.11), o("b", "limit-buy", 0.666)];
  const text = (list: readonly TokenOrder[], unit: "usd" | "mc", cap: number | null = 740e6, now = 0.74) => {
    const { notes, more } = orderNotes(list, now, cap, unit);
    return [...notes.map((n) => n.text), ...(more ? [`+${more}`] : [])].join(" | ");
  };
  check("one line, highest first, in dollars", text(three, "usd") === "Take profit $1.11 \u25b2 | Limit buy $0.666 \u25bc | Stop loss $0.592 \u25bc", text(three, "usd"));
  check("the same line as market caps", text(three, "mc") === "Take profit $1.11B \u25b2 | Limit buy $666M \u25bc | Stop loss $592M \u25bc", text(three, "mc"));
  check("no market cap: dollars either way", text(three, "mc", null) === text(three, "usd"), text(three, "mc", null));
  const many = [...three, o("b1", "limit-buy", 0.73), o("b2", "limit-buy", 0.4), o("l1", "limit-sell", 0.76)];
  check("too many: the exits, a limit order, and a count of the rest", orderNotes(many, 0.74, 740e6, "usd").notes.length === NOTES_MOST && text(many, "usd") === "Take profit $1.11 \u25b2 | Limit buy $0.666 \u25bc | Stop loss $0.592 \u25bc | +3", text(many, "usd"));
  const btc = [o("t", "take-profit", 154321.55), o("b", "limit-buy", 98000.25), o("s", "stop-loss", 90000.5)];
  check("figures too long for one line: the names are written short", text(btc, "usd", 2e12, 104000) === "TP $154,321.55 \u25b2 | Buy $98,000.25 \u25bc | SL $90,000.50 \u25bc", text(btc, "usd", 2e12, 104000));
  check("nothing saved, or no price: no line", orderNotes([], 0.74, 740e6, "usd").notes.length === 0 && orderNotes(three, null, 740e6, "usd").notes.length === 0 && orderNotes(three, 0, 740e6, "usd").notes.length === 0);
  check("the list itself is left as it was", three[0].id === "s" && many[3].id === "b1");

  // A tap on the count brings the next order's figures.
  const at = (list: readonly TokenOrder[], turn: number, unit: "usd" | "mc" = "mc") => {
    const { notes, more } = orderNotes(drawnOrders(list), 0.74, 740e6, unit, turn);
    return [...notes.map((n) => n.text), ...(more ? [`+${more}`] : [])].join(" | ");
  };
  const buy: TokenOrder = { ...o("b", "limit-buy", 0.703), usd: 100, tpPct: 50, slPct: -20 };
  const trade = [o("s", "stop-loss", 0.6), o("t", "take-profit", 1.2)];
  const both = [buy, ...trade];
  const limits = "Take profit $1.054B \u25b2 | Limit buy $703M \u25bc | Stop loss $562.4M \u25bc | +2";
  const trades = "Take profit $1.2B \u25b2 | Stop loss $600M \u25bc | +3";
  check("a limit order with exits of its own, and an open trade's: the limit order's line first", at(both, 0) === limits, at(both, 0));
  check("the count tapped: the open trade's", at(both, 1) === trades, at(both, 1));
  check("tapped again: back to the first, and round again", at(both, 2) === limits && at(both, 3) === trades);
  check("whichever was set first", at([...trade, buy], 0) === limits && at([...trade, buy], 1) === trades);
  check("the unit turns on whichever line is shown", at(both, 1, "usd") === "Take profit $1.20 \u25b2 | Stop loss $0.60 \u25bc | +3", at(both, 1, "usd"));
  check("a limit order that carries none stands with the open trade's, as before", at([{ ...buy, tpPct: null, slPct: null }, ...trade], 0) === "Take profit $1.2B \u25b2 | Limit buy $703M \u25bc | Stop loss $600M \u25bc", at([{ ...buy, tpPct: null, slPct: null }, ...trade], 0));
  check("one exit carried is enough for a line of its own", at([{ ...buy, slPct: null }, trade[1]], 0) === "Take profit $1.054B \u25b2 | Limit buy $703M \u25bc | +1" && at([{ ...buy, slPct: null }, trade[1]], 1) === "Take profit $1.2B \u25b2 | +2", at([{ ...buy, slPct: null }, trade[1]], 0));
  check("once it has filled, its exits still stand apart from the open trade's", at([{ ...buy, filledAt: 5 }, ...trade], 0) === "Take profit $1.054B \u25b2 | Stop loss $562.4M \u25bc | +2", at([{ ...buy, filledAt: 5 }, ...trade], 0));
  check("one line alone: no count, however often it was tapped", at([buy], 7) === "Take profit $1.054B \u25b2 | Limit buy $703M \u25bc | Stop loss $562.4M \u25bc", at([buy], 7));
  const drawn = drawnOrders([{ ...buy, id: "c" }, ...many]);
  const laid = noteLines(drawn);
  check("every order is on one line, once, and no line is over full", laid.length === 3 && laid.every((l) => l.length > 0 && l.length <= NOTES_MOST) && laid.flat().length === drawn.length && new Set(laid.flat()).size === drawn.length, laid.map((l) => l.map((x) => x.id).join(",")).join(" / "));
}

// ── A leveraged trade: its gain is on its margin, long or short ──
{
  const near = (a: number, b: number, within: number) => Math.abs(a - b) <= within;
  const long: GainTerms = { side: 1, leverage: 10, liqUsd: 37_555 };
  const short: GainTerms = { side: -1, leverage: 10, liqUsd: 60_787 };
  check("x10 long: +100% is a tenth over the entry, -50% a twentieth under", near(gainLevel(49_133, 100, long), 54_046.3, 0.1) && near(gainLevel(49_133, -50, long), 46_676.35, 0.1));
  check("x10 short: the same gains the other way", near(gainLevel(49_133, 100, short), 44_219.7, 0.1) && near(gainLevel(49_133, -50, short), 51_589.65, 0.1));
  check("there and back", [long, short].every((t) => [-50, -5, 0, 12.5, 100, 300].every((g) => near(gainOf(49_133, gainLevel(49_133, g, t), t), g, 1e-6))));
  check("a token held is one up at one times", gainLevel(100, 50) === 150 && near(gainOf(100, 80), -20, 1e-9));

  const at = (kind: ExitKind, t: GainTerms, now: number, base = 49_133) => gainPlaces(kind, base, now, t).map((g) => gainLevel(base, g, t));
  check("a long's take profits stand over today's price, its stops under", at("take-profit", long, 49_316).every((p) => p > 49_316) && at("stop-loss", long, 49_316).every((p) => p < 49_316));
  check("a short's stand the other way", at("take-profit", short, 49_316).every((p) => p < 49_316) && at("stop-loss", short, 49_316).every((p) => p > 49_316));
  check("each bar has places to choose", [long, short].every((t) => at("take-profit", t, 49_316).length > 5 && at("stop-loss", t, 49_316).length > 5));
  check("no stop past the price the trade is closed at", at("stop-loss", { ...long, liqUsd: 47_000 }, 49_316).every((p) => p > 47_000) && at("stop-loss", { ...short, liqUsd: 51_000 }, 49_316).every((p) => p < 51_000));
  check("...and with none known, down to -90%", Math.min(...gainPlaces("stop-loss", 49_133, 49_316, { ...long, liqUsd: null })) === -90);
  check("no level further than the exchange takes: a short's profit never reaches nothing", at("take-profit", { side: -1, leverage: 1 }, 49_316).every((p) => p >= 49_316 * 0.1 - 1e-6 && p > 0));
  check("a stop may lock in a gain once there is one", gainPlaces("stop-loss", 49_133, 54_000, long).some((g) => g > 0));
  check("a gain is held to the farthest its bar offers", gainWithin("take-profit", 500, [5, 50, 100]) === 100 && gainWithin("stop-loss", -50, [-5, -20]) === -20);
  check("...one nearer is left, off stays off, and no places change nothing", gainWithin("stop-loss", -10, [-5, -20]) === -10 && gainWithin("take-profit", null, [5]) === null && gainWithin("stop-loss", -50, []) === -50);
  check("no price, no places", gainPlaces("take-profit", 0, 49_316, long).length === 0 && gainPlaces("stop-loss", 49_133, 0, long).length === 0);
}

console.log(`orderMath: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
