// The arithmetic and the sentences of a model's perps, on figures worked out by hand. Where a
// trade is lost is held against the pretend exchange, which works it out its own way.
//
//   tsx --tsconfig tsconfig.json src/lib/max/agent/perps/sums.check.ts

import { check, run, same, venue, wallet } from "./stage";
import { reasonIn, reasonOf, saysRepeat } from "./reasons";
import { dayOf, fit, freeOf, leastIn, LEAST_USD, levelPrice, levelsOn, levelWrong, liquidationOf, marketFor, meant, mostIn, nameOf, putInto, sizeOf } from "./sums";
import { NOTS, perpDoneOf, type Side } from "./types";
import * as w from "./words";

const markets = [
  { coin: "BTC", szDecimals: 5, maxLeverage: 40, markPx: 64_000 },
  { coin: "SOL", szDecimals: 2, maxLeverage: 10, markPx: 150 },
  { coin: "SOLV", szDecimals: 0, maxLeverage: 3, markPx: 0.02 },
  { coin: "kPEPE", szDecimals: 0, maxLeverage: 10, markPx: 0.01 },
];
const near = (a: number | null, b: number, off = 0.001) => a !== null && Math.abs(a / b - 1) < off;

const btc = { name: "Bitcoin", symbol: "BTC" };
const opening: w.Opening = { ...btc, side: "long", leverage: 10, putIn: 50, sizeUsd: 500, at: 60_000, now: 64_000, liquidation: 54_683.5, takeProfit: 66_000, stopLoss: 57_000 };
const none = { takeProfit: null, stopLoss: null };
const opened: w.Opened = { name: "Bitcoin", side: "long", leverage: 10, putIn: 50, price: 64_012, filled: "all", waitsFor: null, missing: [] };

void run({
  "which market is meant": () => {
    const of = (asked: string) => marketFor(markets, asked)?.coin ?? null;
    same("its key, its ticker, its name, any way it is written", ["BTC", "btc", "Bitcoin", " bitcoin ", "BTC-PERP", "BTC/USD", "solana", "Sol"].map(of), ["BTC", "BTC", "BTC", "BTC", "BTC", "BTC", "SOL", "SOL"]);
    same("one that is counted by the thousand, by either of its names", ["kPEPE", "PEPE", "pepe"].map(of), ["kPEPE", "kPEPE", "kPEPE"]);
    same("and never one that only looks alike", ["Bit", "SO", "SOLA", "", "-PERP", "Bitcoin Cash"].map(of), [null, null, null, null, null, null]);
    same("what it is called", [nameOf("BTC"), nameOf("kPEPE"), nameOf("WHO")], [btc, { name: "Pepe", symbol: "kPEPE" }, { name: "WHO", symbol: "WHO" }]);
  },

  "how much of it": () => {
    const cut = sizeOf(500, 64_000, 5);
    same("cut to its steps, never up", [cut.coins, cut.usd.toFixed(2)], [0.00781, "499.84"]);
    same("whole ones only", sizeOf(5, 0.02, 0), { coins: 250, usd: 5 });
    same("less than one step is none", sizeOf(1, 64_000, 3), { coins: 0, usd: 0 });
    same("no price, no size", sizeOf(50, 0, 2), { coins: 0, usd: 0 });
    for (const [price, decimals, leverage] of [[64_000, 5, 10], [150, 2, 3], [0.2, 0, 1], [3_333, 4, 25]] as const) {
      const least = leastIn(price, decimals, leverage, LEAST_USD.waits);
      check(`the least at ${price} is enough, and a step less isn't`, sizeOf(least * leverage * (1 + 1e-9), price, decimals).usd >= 10 && sizeOf(least * leverage - price * 10 ** -decimals, price, decimals).usd < 10, least);
    }
    same("what it costs has to be there as well: 0.095% of its size", [mostIn(50, 10), mostIn(50, 1), mostIn(0, 10)], [49.52, 49.95, 0]);
    same("free: what waits has its share set aside, counted by the exchange or not", [freeOf({ value: 100, used: 30, withdrawable: 70 }, 20), freeOf({ value: 100, used: 30, withdrawable: 50 }, 20), freeOf({ value: 10, used: 30, withdrawable: 0 }, 0)], [50, 50, 0]);
    same("what was put in stays what it was", [putInto(0.00781, 64_000, 10), putInto(-0.00781, 64_000, 10)], [49.984, 49.984]);
  },

  "where it is lost": () => {
    for (const [side, leverage, coins] of [["long", 10, 0.00781], ["short", 10, 0.00781], ["long", 40, 0.01], ["short", 3, 0.002], ["long", 2, 0.05]] as [Side, number, number][]) {
      const putIn = (coins * 64_000) / leverage;
      const ours = liquidationOf({ side, coins, price: 64_000, putIn, maxLeverage: 40 });
      const its = venue.liquidation("BTC", { szi: side === "long" ? coins : -coins, entry: 64_000, margin: putIn, leverage });
      check(`${leverage}x ${side}: where the exchange would close it`, near(ours, its), [ours, its]);
    }
    const two = liquidationOf({ side: "long", coins: 0.01, price: 60_000, putIn: 60, maxLeverage: 40, was: { coins: 0.01, entry: 64_000, putIn: 64 } });
    check("on top of one that is there", near(two, venue.liquidation("BTC", { szi: 0.02, entry: 62_000, margin: 124, leverage: 10 })), two);
    same("at 1x a long is never lost", liquidationOf({ side: "long", coins: 0.01, price: 64_000, putIn: 640, maxLeverage: 40 }), null);
    same("nothing is nothing", liquidationOf({ side: "long", coins: 0, price: 64_000, putIn: 0, maxLeverage: 40 }), null);
  },

  "its levels": () => {
    const at = { side: "long" as Side, base: 60_000, leverage: 10, coin: "BTC", szDecimals: 5 };
    same("as a price", levelPrice("takeProfit", { price: 66_000.4 }, at), 66_000);
    same("as a gain on what is put in, and a loss of it", [levelPrice("takeProfit", { percent: 100 }, at), levelPrice("stopLoss", { percent: 50 }, at), levelPrice("stopLoss", { percent: -50 }, at)], [66_000, 57_000, 57_000]);
    same("a short's are the other way round", [levelPrice("takeProfit", { percent: 100 }, { ...at, side: "short" }), levelPrice("stopLoss", { percent: 50 }, { ...at, side: "short" })], [54_000, 63_000]);
    const wrong = (kind: "takeProfit" | "stopLoss", price: number, side: Side = "long") => levelWrong(kind, price, { side, base: 60_000, liquidation: side === "long" ? 54_683.5 : 65_200 });
    same("on the right side they can stand", [wrong("takeProfit", 66_000), wrong("stopLoss", 57_000), wrong("takeProfit", 54_000, "short"), wrong("stopLoss", 63_000, "short")], [null, null, null, null]);
    same("on the wrong one they can't", [wrong("takeProfit", 59_000), wrong("stopLoss", 60_000), wrong("stopLoss", 59_000, "short")], ["On a long, the take profit has to be above $60,000.", "On a long, the stop loss has to be below $60,000.", "On a short, the stop loss has to be above $60,000."]);
    same("a stop loss after all is lost is none", [wrong("stopLoss", 54_000), wrong("stopLoss", 65_500, "short")], ["It would all be gone at about $54,700 already, before that stop loss. Pick one closer to the price.", "It would all be gone at about $65,200 already, before that stop loss. Pick one closer to the price."]);
    same("one that was misheard", wrong("takeProfit", 660_000), "That take profit is too far from the price.");
    same("by the thousand: nobody says it that way", [meant(0.000012, "kPEPE", 0.01), meant(0.012, "kPEPE", 0.01), meant(60_000, "BTC", 64_000)], [0.012, 0.012, 60_000]);
    same("as the exchange writes prices", [fit(60_000.7, 5), fit(151.2345, 2), fit(0.0100049, 0)], [60_001, 151.23, 0.010005]);
    const row = (o: object) => ({ coin: "BTC", side: "A", oid: 1, isTrigger: true, reduceOnly: true, orderType: "Stop Market", triggerPx: "57000", children: [], ...o });
    same(
      "those of what is open, the nearest first; one that belongs to a waiting order isn't",
      levelsOn([row({ triggerPx: "50000" }), row({ oid: 2 }), row({ oid: 3, orderType: "Take Profit Market", triggerPx: "70000" }), row({ oid: 4, side: "B" }), row({ oid: 5, coin: "ETH" }), row({ oid: 7, triggerPx: "40000" }), { ...row({ oid: 6, isTrigger: false, children: [{ oid: 7 }] }) }], "BTC", "long", 64_000),
      { takeProfit: [70_000], stopLoss: [57_000, 50_000] }
    );
  },

  "a day": () => {
    const fills = [{ made: -20, paid: 0.5, at: 100 }, { made: 5, paid: 0.5, at: 90 }, { made: -1_000, paid: 1, at: 10 }];
    same("what was closed, what was paid for it, and the open ones that are down", dayOf(fills, [{ profitUsd: -3 }, { profitUsd: 40 }], 50), -19);
    same("nothing is nothing", dayOf([], [], 50), 0);
  },

  "why not": () => {
    const says: [string, string][] = [
      ["Order 0: Insufficient margin to place order. asset=3", "money"], ["Must deposit before performing actions. User: 0x1", "money"], ["Order must have minimum value of $10. asset=0", "small"], ["Size is below this market's minimum.", "small"],
      ["Order could not immediately match against any resting orders. asset=0", "nobody"], ["No liquidity available for market order. asset=0", "nobody"], ["Order price too far from oracle asset=1", "price"],
      ["Invalid TP/SL price. asset=0", "level"], ["Stop Loss must be below the current price for a long.", "level"], ["No open position on this market.", "gone"], ["Reduce only order would increase position. asset=0", "gone"],
      ["Order was never placed, already canceled, or filled. asset=0", "gone"], ["Order would cause position to exceed margin tier limit at current leverage", "full"], ["User or API Wallet 0x1 does not exist.", "key"], ["something else", "refused"],
    ];
    for (const [said, why] of says) same(`"${said.slice(0, 50)}"`, reasonIn(said), why);
    same("what an order's own record says", ["perpMarginRejected", "iocCancelRejected", "badTriggerPxRejected", "canceled", "who knows"].map(reasonOf), ["money", "nobody", "level", "refused", "refused"]);
    same("the same number again is no refusal", [saysRepeat("Invalid nonce: duplicate nonce"), saysRepeat("Insufficient margin")], [true, false]);
    const key = `0x${"a".repeat(40)}`;
    same("what a device may hand in", [{ ready: key }, { did: key }, { not: "money", key }, { not: "key", key: null }, { unsure: true }].map(perpDoneOf), [{ ready: key }, { did: key }, { not: "money", key }, { not: "key", key: null }, { unsure: true }]);
    same("and what not", [null, "did", {}, { did: "0x1" }, { ready: key.toUpperCase() }, { not: "because", key }, { not: "money" }, { unsure: "yes" }].map(perpDoneOf), Array(8).fill(null));
  },

  "what is read back": () => {
    same("one that waits", w.openSaid({ ...opening, ...none }), "If Bitcoin falls to $60,000, I go 10x long with $50.");
    same("with both its levels", w.openSaid(opening), "If Bitcoin falls to $60,000, I go 10x long with $50. I take profit at $66,000 and stop at $57,000.");
    same("a short", w.openSaid({ ...opening, ...none, side: "short", leverage: 4, at: 70_000, stopLoss: 75_000 }), "If Bitcoin rises to $70,000, I go 4x short with $50. I stop at $75,000.");
    same("one that is made now", w.openSaid({ ...opening, ...none, at: null }), "Going 10x long on Bitcoin with $50, at about $64,000.");
    same("its card", [w.openTitle(opening), w.openLines(opening)], ["10x long BTC at $60,000", [["You put in", "$50"], ["Size", "$500"], ["Liquidation", "About $54,700"], ["Take profit", "$66,000"], ["Stop loss", "$57,000"]].map(([name, value]) => ({ name, value }))]);
    same("and now", [w.openTitle({ ...opening, at: null }), w.openLines({ ...opening, ...none, at: null, liquidation: null })], ["10x long BTC with $50", [{ name: "Size", value: "$500" }, { name: "Price now", value: "$64,000" }]]);
    const closing: w.Closing = { ...btc, side: "long", part: "all", backUsd: 62.4, profitUsd: 12.4, now: 65_600 };
    same("closing", [w.closeSaid(closing), w.closeSaid({ ...closing, part: "half" }), w.closeTitle({ ...closing, part: "25%" })], ["Closing your Bitcoin long. About $62.40 comes back.", "Closing half of your Bitcoin long. About $62.40 comes back.", "Close 25% of your BTC long"]);
    same("its card", w.closeLines({ ...closing, profitUsd: -7 }).map((l) => `${l.name} ${l.value}`), ["You get back About $62.40", "Down $7", "Price now $65,600"]);
    same("how much of it", [100, 99.97, 50, 49.6, 25, 0.2].map(w.partOf), ["all", "all", "half", "half", "25%", "1%"]);
    const ending = (was: object, is: object): w.Ending => ({ ...btc, side: "long", was: { ...none, ...was }, is: { ...none, ...is } });
    same("a level is set", [w.levelsSaid(ending({}, { stopLoss: 57_000 })), w.levelsTitle(ending({}, { stopLoss: 57_000 }))], ["On your Bitcoin long, I stop at $57,000.", "Stop loss on BTC"]);
    same("both, and one that was there isn't said again", [w.levelsSaid(ending({}, { takeProfit: 70_000, stopLoss: 57_000 })), w.levelsSaid(ending({ takeProfit: 70_000 }, { takeProfit: 70_000, stopLoss: 57_000 }))], ["On your Bitcoin long, I take profit at $70,000 and stop at $57,000.", "On your Bitcoin long, I stop at $57,000."]);
    same("one comes off", [w.levelsSaid(ending({ stopLoss: 57_000 }, {})), w.levelsSaid(ending({ stopLoss: 57_000 }, { takeProfit: 70_000 })), w.levelsTitle(ending({ stopLoss: 57_000 }, {}))], ["Taking the stop loss off your Bitcoin long.", "On your Bitcoin long, I take profit at $70,000. The stop loss comes off.", "No stop loss on BTC"]);
    const waiting: w.Waiting = { ...btc, side: "long", leverage: 10, at: 60_000, putIn: 50 };
    same("calling one off", [w.cancelSaid(waiting), w.cancelTitle(waiting), w.cancelLines(waiting)], ["Calling off the 10x long on Bitcoin at $60,000.", "Cancel 10x long BTC at $60,000", [{ name: "Free again", value: "$50" }]]);
    same("as it is listed", w.waitsWhat(waiting), { what: "10x long, $50", when: "At $60,000" });
  },

  "what became of it": () => {
    same("all of it", w.openedSaid(opened), "I'm 10x long on Bitcoin with $50, from $64,012.");
    same("it waits", w.openedSaid({ ...opened, filled: "none", price: null, waitsFor: 60_000 }), "It waits for $60,000.");
    same("some of it, and the rest waits", w.openedSaid({ ...opened, filled: "some", putIn: 20, waitsFor: 60_000 }), "I'm 10x long on Bitcoin with $20, from $64,012. The rest waits for $60,000.");
    same("some of it, and no more comes", w.openedSaid({ ...opened, filled: "some", putIn: 20 }), "Only some of it went through. I'm 10x long on Bitcoin with $20, from $64,012.");
    same("without its stop loss", w.openedSaid({ ...opened, missing: ["stopLoss"] }), "I'm 10x long on Bitcoin with $50, from $64,012. The stop loss isn't set. Say where, and I'll set it.");
    same("without both", w.openedSaid({ ...opened, missing: ["takeProfit", "stopLoss"] }), "I'm 10x long on Bitcoin with $50, from $64,012. The take profit and stop loss aren't set. Say where, and I'll set them.");
    same("closed", [w.closedSaid({ name: "Bitcoin", whole: true, part: "all", price: 65_000, profitUsd: 7.5 }), w.closedSaid({ name: "Bitcoin", whole: true, part: "half", price: 65_000, profitUsd: -3 }), w.closedSaid({ name: "Bitcoin", whole: false, part: "all", price: null, profitUsd: null })], ["It's closed at $65,000, up $7.50.", "Half of it is closed at $65,000, down $3.", "Only some of it closed. Say it again for the rest."]);
    same("its levels", [w.levelsSet({ takeProfit: 70_000, stopLoss: 57_000 }), w.levelsSet(none), w.levelsSet({ takeProfit: 70_000, stopLoss: 57_000 }, ["stopLoss"]), w.levelsSet({ takeProfit: 70_000, stopLoss: null }, [], ["stopLoss"])], ["Take profit at $70,000, stop loss at $57,000.", "There's no take profit or stop loss on it now.", "Take profit at $70,000. The stop loss isn't set. Say where, and I'll set it.", "Take profit at $70,000. The stop loss is still on it. Say it again."]);
    same("called off, and some of it was there by then", [w.cancelledSaid(null), w.cancelledSaid({ ...opened, putIn: 20 })], ["It's called off.", "It's called off. I'm 10x long on Bitcoin with $20, from $64,012."]);
    same("gone by then", [w.filledFirst(opened), w.filledFirst(null)], ["That one had gone through by then. I'm 10x long on Bitcoin with $50, from $64,012.", "That one had gone through by then."]);
    for (const why of NOTS) check(`"${why}" says what didn't happen`, w.notSaid(why, "open").endsWith("Nothing was traded.") && w.notSaid(why, "levels").endsWith("Nothing was changed."), w.notSaid(why, "open"));
    same("figures", [60_000, 1_234.5, 0.12345, 0.0000212, 151, 64_012.4].map(w.priceText), ["$60,000", "$1,234.50", "$0.12345", "$0.0000212", "$151", "$64,012"]);
    same("the least is never a cent too little", [w.atLeast(5.001), w.atLeast(1)], ["$5.01", "$1"]);
  },

  "nobody reads how it is done": () => {
    const never = /testnet|devnet|test network|\bagent|builder|sign(ature|ing|ed)|approv|margin mode|isolated|\bcross\b|\bvenue|\bexchange|nonce|\bkey\b|\bwallet|\bbridg|\brout|\bgas\b|\bchain|slippage|notional|oracle|demo|sample|preview|practice|coming soon|not live|may have|might have|unclear|undefined|null|NaN/i;
    const all = [
      w.openSaid(opening), w.openTitle(opening), ...w.openLines(opening).flatMap((l) => [l.name, l.value]), w.openedSaid({ ...opened, missing: ["stopLoss"] }), w.cancelledSaid(null), w.filledFirst(opened), ...Object.values(w.PERP_SAY), ...Object.values(w.MOVE_SAY),
      ...NOTS.flatMap((n) => [w.notSaid(n, "open"), w.notSaid(n, "cancel")]),
    ];
    same("none of it is in a sentence", all.filter((s) => never.test(s)), []);
    check("and each of them ends like one", all.filter((s) => s.length > 40).every((s) => s.endsWith(".")), all.filter((s) => s.length > 40 && !s.endsWith(".")));
    check("a wallet is a wallet", wallet().address !== wallet().address);
  },
});
