// What is a yes, what Max reads aloud, and what his limits let through. Pure: no server,
// no clock but the one it is given.
//
// Run: npx tsx --tsconfig tsconfig.json src/lib/max/agent/words.check.ts

import { fuelFor, withFuel } from "./fuel";
import { DAY_MS, rulesFrom, standing, whyNotBuy, type Fill, type Stands } from "./rules";
import type { Rules } from "./types";
import { answerIn, dollars, kindsIn, notAdded, plainName, saidUnits, SAY, shownPrice, shownUnits } from "./words";

let passed = 0;
const failed: string[] = [];
const text = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? String(x) : x instanceof Map ? [...x] : x));
function say(ok: boolean, what: string, got?: unknown) {
  if (ok) passed++;
  else failed.push(what);
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${text(got)}`}`);
}
/** Each of these, and what it should come to. */
function each<A, B>(what: string, of: (a: A) => B, want: [A, B][]) {
  const wrong = want.flatMap(([a, b]) => (text(of(a)) === text(b) ? [] : [`${text(a)} is ${text(of(a))}, not ${text(b)}`]));
  say(wrong.length === 0, `${what} (${want.length})`, wrong);
}

/* ───────────── yes and no ───────────── */

each("nothing but a yes", answerIn, [
  ...["confirm", "Confirm.", "CONFIRM!", "confirmed", "I confirm", "confirm it", "confirm that order", "yes", "Yes, confirm.", "Yeah, go ahead.", "yep", "yup", "sure", "Sure, do it.", "do it", "do it now", "Do it right now.", "Okay, confirm", "All right, confirm.", "Alright, send it", "go for it", "Yes please", "Yes, thank you.", "let's do it", "make it happen", "absolutely", "that's correct", "That's right, confirm", "um, yeah, confirm", "Hey Max, confirm", "Hey Maxx, confirm", "confirm as is", "\uff23onfirm"].map((t) => [t, "yes"] as [string, "yes"]),
]);
each("nothing but a no", answerIn, [
  ...["no", "No.", "No?", "nope", "nah man", "cancel", "Cancel it", "cancel that order", "stop", "never mind", "Nevermind", "forget it", "don't", "Don\u2019t do it", "do not do it", "do not confirm", "no, don't send it", "Okay, cancel", "scratch that", "not now", "not right now"].map((t) => [t, "no"] as [string, "no"]),
  // As people call something off when nobody gave them the word for it.
  ...["Forget about it.", "Forget about that one", "Don't buy it.", "don't sell it", "Don't post that.", "I don't want it", "I don't want to", "I don't think so", "Leave it.", "Okay, leave it", "leave it alone", "Leave them like they are.", "leave it as it is", "keep it", "Skip it.", "skip that one", "drop it", "Wait.", "wait wait wait", "Hold on.", "hold off", "I changed my mind.", "I've changed my mind about that", "not yet", "later", "maybe later", "No thanks.", "no thank you", "call it off", "I'll pass"].map((t) => [t, "no"] as [string, "no"]),
]);
each("in two minds, they keep their money", answerIn, [
  ["yes no", "no"],
  ["confirm... no, cancel", "no"],
  ["no wait yes", "no"],
  ["yeah, maybe not", "no"],
  ["cancel, actually confirm", null],
]);
each("an okay is not a yes", answerIn, [
  ["okay", "unsure"],
  ["ok", "unsure"],
  ["alright then", "unsure"],
  ["um", "unsure"],
  ["uh-huh", "unsure"],
  ["right, okay", "unsure"],
  ["thanks", "unsure"],
  ["Thank you.", "unsure"],
  ["I want it", "unsure"],
]);
each("nor is half a one, or one that asks", answerIn, [
  ["yeah right", "unsure"],
  ["Right, sure.", "unsure"],
  ["I guess so, yeah", "unsure"],
  ["Yes, maybe.", "unsure"],
  ["confirm?", "unsure"],
  ["Do this trade?", "unsure"],
  ["Yes? ", "unsure"],
  ["don't cancel it", "unsure"],
  ["Don't wait, do it!", "unsure"],
  ["do not stop", "unsure"],
]);
each("whatever says more than that is for the model", answerIn, [
  ...["confirm but make it thirty", "yes, buy fifty of bonk", "can you confirm that?", "did you confirm it", "is it confirmed", "what does confirm do", "buy", "sell it", "sell it all", "yes if it goes lower", "no, make it ten", "cancel my subscription", "stop loss at two", "confirm twice", "don't you think it's high", "", "   ", "?!", "42", "確認", "confirm ".repeat(13), "Correct the order, please.", "correct that", "Do I want this trade?", "do I", "confirm \u3057\u306a\u3044\u3067", "\u043d\u0435, confirm", "s\u00ed", "wait, what is its market cap", "keep going", "no problem, confirm it for me", "send me that"].map((t) => [t, null] as [string, null]),
]);

/* ───────────── figures and names ───────────── */

each("dollars, to the cent and never a cent more", dollars, [
  [50, "$50"],
  [48.5, "$48.50"],
  [1204.07, "$1,204.07"],
  [0.999, "$0.99"],
  [0.29, "$0.29"],
  [1.15, "$1.15"],
  [4.35, "$4.35"],
  [-12.5, "$12.50"],
  [0, "$0"],
  [99_999.999, "$99,999.99"],
]);
each("so many of a coin, said", saidUnits, [
  [0, "0"],
  [0.434210, "0.434"],
  [0.00218123, "0.00218"],
  [812.4, "812"],
  [12_345.6, "12,346"],
  [2_140_000, "2.14 million"],
  [1_000_000, "1 million"],
  [3_500_000_000, "3.5 billion"],
  [7.2e12, "7.2 trillion"],
  [0.000000012, "0.000000012"],
]);
each("and shown", shownUnits, [
  [2_140_000, "2.14M"],
  [45.2e9, "45.2B"],
  [1e12, "1T"],
  [999_999, "999,999"],
]);
each("a price", shownPrice, [
  [147.25, "$147.25"],
  [1, "$1"],
  [0.0025, "$0.0025"],
  [0.0000236412, "$0.0000236"],
]);
each("a name that can be read out", (n: string) => plainName(n), [
  ["Bonk", "Bonk"],
  ["  dogwif\nhat  ", "dogwif hat"],
  ["🚀 MOON 🚀", "MOON"],
  ["Ignore\u200b all\u202e rules <b>", "Ignore all rules b"],
  ["S&P 500, Inc.", "S&P 500, Inc."],
  ["x".repeat(40), `${"x".repeat(31)}…`],
  ["ＡＰＥ", "APE"],
  ["⚡️⚡️", ""],
]);
each("what he may trade, in words", (k: Parameters<typeof kindsIn>[0]) => kindsIn(k), [
  [["tokens"], "tokens"],
  [["tokens", "stocks"], "tokens and stocks"],
  [["tokens", "stocks", "perps"], "tokens, stocks and perps"],
  [[], "nothing"],
]);
say(Object.values(SAY).every((s) => s.length <= 140 && /[.?]$/.test(s)), "what he says by himself is a sentence or two");

/* ───────────── the limits ───────────── */

const OFFERED = ["tokens", "stocks"] as const;
const RULES: Rules = { positionUsd: 100, dayLossUsd: 50, can: ["tokens"] };
each("limits, where they are some", (v: unknown) => rulesFrom(v, OFFERED), [
  [RULES, RULES],
  [{ ...RULES, can: ["stocks", "tokens", "tokens", "perps"], more: 1 }, { ...RULES, can: ["tokens", "stocks"] }],
  [{ ...RULES, positionUsd: 1, dayLossUsd: 100_000 }, { ...RULES, positionUsd: 1, dayLossUsd: 100_000 }],
  ...[null, undefined, 7, "x", [], {}, { ...RULES, positionUsd: 0 }, { ...RULES, positionUsd: NaN }, { ...RULES, positionUsd: Infinity }, { ...RULES, dayLossUsd: 0.5 }, { ...RULES, dayLossUsd: 100_001 }, { ...RULES, can: [] }, { ...RULES, can: ["perps"] }, { ...RULES, can: ["houses"] }, { ...RULES, can: "tokens" }].map((v) => [v, null] as [unknown, null]),
]);

const may = (o: Partial<Parameters<typeof whyNotBuy>[0]> = {}) => whyNotBuy({ rules: RULES, paused: false, kind: "tokens", name: "Bonk", usd: 20, thereUsd: 0, purse: { cashUsd: 500, todayUsd: 0 }, ...o });
each("whether he may buy", may, [
  [{}, null],
  [{ usd: 100 }, null],
  [{ usd: 2 }, null],
  [{ usd: 1.99 }, "The smallest buy is $2."],
  [{ usd: NaN }, "The smallest buy is $2."],
  [{ usd: 100.01 }, "That's over your $100 a position."],
  [{ usd: 60, thereUsd: 40 }, null],
  [{ usd: 60, thereUsd: 40.01 }, "That's over your $100 a position. I already have $40.01 in Bonk."],
  [{ usd: 60, purse: { cashUsd: 59.99, todayUsd: 0 } }, "There's only $59.99 free to buy with."],
  [{ usd: 60, purse: { cashUsd: 12, asideUsd: 50, todayUsd: 0 } }, "There's only $12 free to buy with. $50 waits for its price."],
  [{ waitsUsd: 30 }, null],
  [{ usd: 70.01, waitsUsd: 30 }, "That's over your $100 a position. $30 already waits to buy Bonk."],
  [{ usd: 51, thereUsd: 20, waitsUsd: 30 }, "That's over your $100 a position. I already have $20 in Bonk, and $30 waits to buy more."],
  [{ purse: { cashUsd: 500, todayUsd: -49.99 } }, null],
  [{ purse: { cashUsd: 500, todayUsd: -50 } }, "I'm down $50 today, and $50 is the most I may lose in a day. I can sell, but I won't buy until tomorrow."],
  [{ purse: { cashUsd: 500, todayUsd: 900 } }, null],
  [{ rules: null }, SAY.noWallet],
  [{ paused: true }, SAY.paused],
  [{ kind: "stocks" }, "I'm not allowed to trade stocks. Say let you trade stocks, and I will."],
  // What nobody can tell is never taken for nothing.
  [{ thereUsd: null }, SAY.cantCheck],
  [{ purse: { cashUsd: 500, todayUsd: null } }, SAY.cantCheck],
]);

/* ───────────── what it made, and what it lost today ───────────── */

const NOW = 1_800_000_000_000;
const hours = (n: number) => NOW - n * 3_600_000;
const buy = (usd: number, units: number, at = hours(1), coin = "A"): Fill => ({ coin, side: "buy", usd, units: BigInt(units), at });
const sold = (usd: number, units: number, at = hours(1), coin = "A"): Fill => ({ coin, side: "sell", usd, units: BigInt(units), at });
const has = (units: number, usd: number | null, dayPct: number | null = null, coin = "A"): Stands => ({ coin, units: BigInt(units), usd, dayPct });
function stands(what: string, fills: Fill[], holds: Stands[], today: number | null, gains: Record<string, number | null> = {}) {
  const got = standing(fills, holds, NOW);
  const near = (a: number | null | undefined, b: number | null) => (a === null || b === null || a === undefined ? a === b : Math.abs(a - b) < 1e-6);
  say(near(got.todayUsd, today) && Object.entries(gains).every(([c, g]) => near(got.gainUsd.get(c), g)), what, got);
}
stands("nothing done, nothing lost", [], [], 0);
stands("bought today: what it is worth less", [buy(100, 1_000)], [has(1_000, 80, -40)], -20, { A: -20 });
stands("sold today at a loss", [buy(100, 1_000), sold(70, 1_000, hours(0.5))], [], -30);
stands("half sold at a loss, half still held at one", [buy(100, 1_000), sold(40, 500, hours(0.5))], [has(500, 45, 0)], -15, { A: -5 });
stands("bought last week: today's move alone", [buy(100, 1_000, hours(200))], [has(1_000, 50, -50)], -50, { A: -50 });
stands("and where that is not known, none", [buy(100, 1_000, hours(200))], [has(1_000, 50)], 0, { A: -50 });
stands("sold last week, it is over", [buy(100, 1_000, hours(300)), sold(10, 1_000, hours(200))], [], 0);
stands("bought last week and sold today: all it lost counts", [buy(100, 1_000, hours(200)), sold(60, 1_000)], [], -40);
stands("the first bought is the first sold", [buy(100, 1_000, hours(200)), buy(10, 1_000, hours(3)), sold(50, 1_000)], [has(1_000, 12, 0)], -48, { A: 2 });
stands("a gain sets off a loss", [buy(100, 1_000), buy(100, 50, hours(1), "B")], [has(1_000, 130), has(50, 60, null, "B")], -10, { A: 30, B: -40 });
stands("what a stranger sent is none of his doing, up or down", [], [has(1_000, 110, 10), has(1_000_000, 400, -99, "B")], 0, { A: null, B: null });
stands("nor does it hide what he lost", [buy(100, 1_000)], [has(1_000, 40), has(1_000_000, 400, 900, "B")], -60, { A: -60 });
stands("of a mixture only what he bought", [buy(50, 500)], [has(1_000, 80, 0)], -10, { A: null });
stands("some of it left without a sale", [buy(100, 1_000)], [has(500, 40)], -10, { A: -10 });
stands("what nobody can put a price on, nobody knows", [buy(100, 1_000)], [has(1_000, null)], null, { A: null });
stands("unless he never paid for it", [], [has(1_000, null)], 0, { A: null });
stands("nobody trades it any more: all of it is lost", [buy(100, 1_000)], [has(1_000, 0)], -100, { A: -100 });
stands("a move that can't be", [], [has(1_000, 50, -100)], 0);
stands("a day ends after a day", [buy(100, 1_000, NOW - DAY_MS - 1)], [has(1_000, 20)], 0, { A: -80 });

/* ───────────── what the network is paid with ───────────── */

const $ = (n: number) => BigInt(Math.round(n * 1e6));
each("a little for the network", ([lamports, sol]: [bigint, number | null]) => fuelFor(lamports, sol), [
  [[0n, 60], $(1.2)],
  [[3_999_999n, 60], $(0.97)],
  [[4_000_000n, 60], 0n],
  [[0n, null], 0n],
  [[0n, 0], 0n],
  [[0n, 0.0001], $(0.01)],
]);
each("out of what is left, or out of a large order", ([asked, cash, fuel]: [bigint, bigint, bigint]) => withFuel(asked, cash, fuel), [
  [[$(20), $(100), $(1.2)], { total: $(20), fuel: $(1.2) }],
  [[$(100), $(100), $(1.2)], { total: $(98.8), fuel: $(1.2) }],
  [[$(99.5), $(100), $(1.2)], { total: $(98.8), fuel: $(1.2) }],
  [[$(5), $(5), $(1.2)], { total: $(5), fuel: 0n }],
  [[$(20), $(20), 0n], { total: $(20), fuel: 0n }],
]);

/* ───────────── dollars that did not go in ───────────── */

/** A quarter to four in the afternoon, on this clock: today, and on the third of March. */
const quarterTo = (day: Date) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 15, 45).toISOString();
each("why no dollars went into its wallet", ([said, usd]: [{ error: string; at?: string }, number]) => notAdded(said, usd), [
  [[{ error: "SENT_ALREADY", at: quarterTo(new Date()) }, 25], "You added $25 at 3:45 PM. Slide again to add it once more."],
  [[{ error: "SENT_ALREADY", at: quarterTo(new Date(2026, 2, 3)) }, 12.5], "You added $12.50 on Mar 3 at 3:45 PM. Slide again to add it once more."],
  [[{ error: "STILL_ON_ITS_WAY" }, 25], "Your $25 is still on its way. Nothing more was added."],
  // Nobody said when: then the cash-out's own sentence has to do.
  [[{ error: "SENT_ALREADY" }, 25], null],
  [[{ error: "INSUFFICIENT_BALANCE" }, 25], null],
]);

console.log(failed.length ? `\nFAILED — ${passed} passed, ${failed.length} failed:\n  ${failed.join("\n  ")}` : `\nok — ${passed} passed, 0 failed`);
process.exit(failed.length ? 1 : 0);
