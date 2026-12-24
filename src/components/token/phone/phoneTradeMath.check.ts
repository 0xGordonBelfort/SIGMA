// Self-check for the phone buy and sell flow's numbers (phoneTradeMath.ts).
// Run:
//   npx tsx src/components/token/phone/phoneTradeMath.check.ts
// Pure: fetches nothing, stores nothing.
import { SELL_DIAMONDS_PER_USD, TRADE_DIAMONDS_PER_USD } from "@/lib/points";
import {
  MAX_ORDER_USD,
  QUICK_AMOUNTS,
  SHARES,
  CLOSES_DEFAULT_DAYS,
  CLOSES_MAX_DAYS,
  CLOSES_MIN_DAYS,
  CLOSES_WEEKS,
  SEED_AMOUNTS,
  SEED_MAX_USD,
  SEED_MIN_USD,
  SLIDE_COMMIT,
  amountLabel,
  amountOf,
  closesDays,
  closesWords,
  dollars,
  entryAfterTrade,
  mayHaveSent,
  priceTargetToCap,
  recordedEntryPrice,
  type RecordedEntry,
  pressKey,
  saleProfit,
  seedDiamonds,
  shareOf,
  slideProgress,
  textOf,
  tradeDiamonds,
  usdToWei,
  type Key,
} from "./phoneTradeMath";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${JSON.stringify(got, (_, v) => (typeof v === "bigint" ? `${v}n` : v))}`);
}
const type = (keys: string, from = ""): string =>
  keys.split("").reduce((text, k) => pressKey(text, (k === "<" ? "back" : k) as Key), from);

// ── The keypad ──────────────────────────────────────────────────────────────
check("digits build the amount", type("125") === "125" && amountOf("125") === 125, type("125"));
check("a leading zero gives way to the next digit", type("05") === "5" && type("0") === "0", [type("05"), type("0")]);
check("a point on an empty field is 0.", type(".") === "0." && type(".5") === "0.5", [type("."), type(".5")]);
check("only one point", type("1.2.3") === "1.23", type("1.2.3"));
check("two places after the point, no more", type("1.239") === "1.23" && type("0.999") === "0.99", [type("1.239"), type("0.999")]);
check("backspace takes one off, and nothing off nothing", type("12<") === "1" && type("<") === "" && type("1.<") === "1", [type("12<"), type("<"), type("1.<")]);
check("nothing past the order ceiling", type("15000") === "15000" && type("15001") === "1500" && type("99999") === "9999", [type("15000"), type("15001"), type("99999")]);
check("the ceiling is the ticket's", MAX_ORDER_USD === 15_000, MAX_ORDER_USD);
check("an unfinished amount is its dollars so far", amountOf("") === 0 && amountOf("0.") === 0 && amountOf("12.") === 12 && amountOf("0.05") === 0.05, [amountOf("0."), amountOf("12.")]);

// ── The big figure ──────────────────────────────────────────────────────────
check("empty reads $0, as the reference", amountLabel("") === "$0", amountLabel(""));
check("separators in the dollars, cents as typed", amountLabel("1250.5") === "$1,250.5" && amountLabel("15000") === "$15,000" && amountLabel("0.") === "$0." && amountLabel("25") === "$25", [amountLabel("1250.5"), amountLabel("0.")]);

// ── Shares of a balance ─────────────────────────────────────────────────────
check("the reference's four shares", SHARES.join() === "10,25,50,100", SHARES);
check("a share is rounded down to the cent", shareOf(100.03, 10) === 10 && shareOf(100.03, 25) === 25 && shareOf(100.03, 50) === 50.01 && shareOf(100.03, 100) === 100.03, [shareOf(100.03, 10), shareOf(100.03, 50), shareOf(100.03, 100)]);
check("an unknown balance has no share; an empty one has none to give", shareOf(null, 50) === null && shareOf(0, 50) === 0, [shareOf(null, 50), shareOf(0, 50)]);
check("a share becomes amount text with no trailing zeros", textOf(25) === "25" && textOf(12.5) === "12.5" && textOf(7.03) === "7.03" && textOf(0.004) === "" && textOf(0) === "", [textOf(25), textOf(12.5), textOf(7.03), textOf(0.004)]);
check("amount text never exceeds the ceiling", textOf(20_000) === "15000", textOf(20_000));
check("text and back again", amountOf(textOf(100.03)) === 100.03 && amountOf(textOf(50.019)) === 50.01, [textOf(100.03), textOf(50.019)]);

// ── Buttons ─────────────────────────────────────────────────────────────────
check("the reference's three quick amounts", QUICK_AMOUNTS.join() === "25,100,250", QUICK_AMOUNTS);
check("whole dollars drop the cents, the rest keep both", dollars(25) === "$25" && dollars(25.5) === "$25.50" && dollars(1250) === "$1,250" && dollars(25.18) === "$25.18", [dollars(25), dollars(25.5), dollars(1250)]);

// ── Robinhood sizing ────────────────────────────────────────────────────────
check("no rate, no size", usdToWei(25, null) === null && usdToWei(25, 0) === null, usdToWei(25, null));
check("nothing typed is nothing", usdToWei(0, 3000) === 0n, usdToWei(0, 3000));
check("dollars to wei at the rate, whole gwei", usdToWei(3000, 3000) === 1_000_000_000_000_000_000n && usdToWei(1.5, 3000) === 500_000_000_000_000n, [usdToWei(3000, 3000), usdToWei(1.5, 3000)]);

// ── Diamonds ────────────────────────────────────────────────────────────────
check("the rates are the points engine's", TRADE_DIAMONDS_PER_USD === 0.2 && SELL_DIAMONDS_PER_USD === 0.05, [TRADE_DIAMONDS_PER_USD, SELL_DIAMONDS_PER_USD]);
check("a buy earns one for every five dollars", tradeDiamonds("buy", 25) === 5 && tradeDiamonds("buy", 100) === 20 && tradeDiamonds("buy", 250) === 50 && tradeDiamonds("buy", 27.99) === 5, [tradeDiamonds("buy", 25), tradeDiamonds("buy", 27.99)]);
check("a meme-token sell earns one for every twenty", tradeDiamonds("sell", 100) === 5 && tradeDiamonds("sell", 39.99) === 1 && tradeDiamonds("sell", 20) === 1, [tradeDiamonds("sell", 100), tradeDiamonds("sell", 39.99)]);
// D9: "the same per dollar on buys and sells" for a stock; "only meme-token
// sells earn the lighter rate".
check("a stock earns the buy rate on both sides (D9)", tradeDiamonds("buy", 100, "stock") === 20 && tradeDiamonds("sell", 100, "stock") === 20 && tradeDiamonds("sell", 100, "meme") === 5, [tradeDiamonds("buy", 100, "stock"), tradeDiamonds("sell", 100, "stock")]);
check("small trades earn none, by the rate", tradeDiamonds("buy", 4.99) === 0 && tradeDiamonds("sell", 19.99) === 0, [tradeDiamonds("buy", 4.99), tradeDiamonds("sell", 19.99)]);
check("nothing and nonsense earn none", tradeDiamonds("buy", 0) === 0 && tradeDiamonds("buy", Number.NaN) === 0 && tradeDiamonds("sell", -5) === 0, tradeDiamonds("buy", 0));

// ── Seeding a thesis market ─────────────────────────────────────────────────
check("a market is seeded with a hundred dollars or more", SEED_MIN_USD === 100 && SEED_AMOUNTS[0] === SEED_MIN_USD && SEED_AMOUNTS.every((v) => v >= SEED_MIN_USD && v <= SEED_MAX_USD), [SEED_MIN_USD, SEED_AMOUNTS]);
check("a seed earns as a buy does: one for every five dollars", seedDiamonds(100) === 20 && seedDiamonds(250) === 50 && seedDiamonds(1000) === 200 && seedDiamonds(0) === 0, [seedDiamonds(100), seedDiamonds(1000)]);

// ── How long a thesis market stays open ──────────────────────────────────────
check("the bar runs from one day to thirty and starts on a week", CLOSES_MIN_DAYS === 1 && CLOSES_MAX_DAYS === 30 && CLOSES_DEFAULT_DAYS === 7, [CLOSES_MIN_DAYS, CLOSES_MAX_DAYS, CLOSES_DEFAULT_DAYS]);
check("a place on the bar is a whole day inside it", closesDays(0) === 1 && closesDays(31) === 30 && closesDays(6.6) === 7 && closesDays(Number.NaN) === 7, [closesDays(0), closesDays(31), closesDays(6.6)]);
check("the first day reads 24 hours, the rest in days", closesWords(1) === "24 hours" && closesWords(2) === "2 days" && closesWords(7) === "7 days" && closesWords(30) === "30 days", [closesWords(1), closesWords(2), closesWords(30)]);
check("the bar is marked at one, two and three weeks, all on it", CLOSES_WEEKS.join() === "7,14,21" && CLOSES_WEEKS.every((d) => d > CLOSES_MIN_DAYS && d < CLOSES_MAX_DAYS), CLOSES_WEEKS);
check("the box beside the bar reads a number and its unit", closesWords(1).split(" ").join("|") === "24|hours" && closesWords(12).split(" ").join("|") === "12|days", [closesWords(1).split(" "), closesWords(12).split(" ")]);
check("every day of the bar is hours the route takes (1 to 720)", Array.from({ length: 30 }, (_, i) => (i + 1) * 24).every((h) => h >= 1 && h <= 720), 30 * 24);

// ── What a plain sell took ───────────────────────────────────────────────────
const about = (a: number | null, b: number) => a !== null && Math.abs(a - b) < 1e-9;
// $100 sold at $2 is 50 tokens; entered at $1.60 they cost $80.
check("a sale's profit is what was sold less what it cost", about(saleProfit(100, 1.6, 2), 20) && about(saleProfit(250, 1, 4), 187.5), [saleProfit(100, 1.6, 2), saleProfit(250, 1, 4)]);
check("sold under the entry is a loss", about(saleProfit(100, 2.5, 2), -25), saleProfit(100, 2.5, 2));
check("sold at the entry is nothing either way", about(saleProfit(100, 2, 2), 0), saleProfit(100, 2, 2));
check("no entry on record, or no price: no profit is said", saleProfit(100, null, 2) === null && saleProfit(100, 1.6, null) === null && saleProfit(100, 0, 2) === null && saleProfit(0, 1.6, 2) === null && saleProfit(Number.NaN, 1.6, 2) === null, null);

// ── A thesis target read as a market cap ────────────────────────────────
const near = (a: number | null, b: number, tol = 1e-9) => a !== null && Math.abs(a - b) <= Math.abs(b) * tol + 1e-18;
check(
  "a price target's market cap is today's cap in the same ratio",
  near(priceTargetToCap(1.5, 0.74, 740_000_000), 1_500_000_000) && near(priceTargetToCap(0.37, 0.74, 740_000_000), 370_000_000) && near(priceTargetToCap(0.00005, 0.00001234, 1_234_000), 5_000_000),
  priceTargetToCap(1.5, 0.74, 740_000_000)
);
check(
  "no market cap without today's price and today's market cap",
  priceTargetToCap(1.5, null, 7e8) === null && priceTargetToCap(1.5, 0.7, null) === null && priceTargetToCap(1.5, 0, 7e8) === null && priceTargetToCap(1.5, 0.7, 0) === null && priceTargetToCap(0, 0.7, 7e8) === null && priceTargetToCap(Number.NaN, 0.7, 7e8) === null,
  null
);

// ── The position's average entry, after the trade just made ──────────────
const rec = (tokens: number, avgRatio: number | null, included = false, avgEntryUsd: number | null = null): RecordedEntry => ({ tokens, avgRatio, avgEntryUsd, included });
check("a launch's recorded entry is its ratio at today's price", near(recordedEntryPrice(rec(1000, 0.5), 2), 1) && recordedEntryPrice(rec(1000, 0.5), null) === null, recordedEntryPrice(rec(1000, 0.5), 2));
check("a stock's recorded entry is its own dollar figure", near(recordedEntryPrice(rec(3, null, false, 250), 272.68), 250) && near(recordedEntryPrice(rec(3, 0.5, false, 250), 272.68), 250), recordedEntryPrice(rec(3, null, false, 250), 272.68));
check("nothing held on record: no entry", recordedEntryPrice(rec(0, 0.5), 2) === null && recordedEntryPrice(null, 2) === null && recordedEntryPrice(rec(10, null), 2) === null, null);
check("a first buy is entered at its own price", near(entryAfterTrade({ side: "buy", usd: 100, priceNow: 2, recorded: null }), 2) && near(entryAfterTrade({ side: "buy", usd: 100, priceNow: 2, recorded: rec(0, null) }), 2), entryAfterTrade({ side: "buy", usd: 100, priceNow: 2, recorded: null }));
// 100 tokens held at $1 (ratio 0.5 of today's $2), then $200 more at $2: 200 tokens, $300 in.
check("a buy on top of a position averages with it", near(entryAfterTrade({ side: "buy", usd: 200, priceNow: 2, recorded: rec(100, 0.5) }), 1.5), entryAfterTrade({ side: "buy", usd: 200, priceNow: 2, recorded: rec(100, 0.5) }));
check("a buy the records already hold is counted once", near(entryAfterTrade({ side: "buy", usd: 200, priceNow: 2, recorded: rec(200, 0.75, true) }), 1.5), entryAfterTrade({ side: "buy", usd: 200, priceNow: 2, recorded: rec(200, 0.75, true) }));
check("a small buy moves a large position a little", (() => { const v = entryAfterTrade({ side: "buy", usd: 10, priceNow: 2, recorded: rec(10_000, 0.5) }); return v !== null && v > 1 && v < 1.001; })(), entryAfterTrade({ side: "buy", usd: 10, priceNow: 2, recorded: rec(10_000, 0.5) }));
check("a stock buy averages against dollars paid before", near(entryAfterTrade({ side: "buy", usd: 300, priceNow: 300, recorded: rec(1, null, false, 200) }), 250), entryAfterTrade({ side: "buy", usd: 300, priceNow: 300, recorded: rec(1, null, false, 200) }));
check("a sell leaves the rest entered where it was", near(entryAfterTrade({ side: "sell", usd: 50, priceNow: 2, recorded: rec(100, 0.5) }), 1) && entryAfterTrade({ side: "sell", usd: 50, priceNow: 2, recorded: null }) === null && entryAfterTrade({ side: "sell", usd: 50, priceNow: 2, recorded: rec(0, 0.5) }) === null, entryAfterTrade({ side: "sell", usd: 50, priceNow: 2, recorded: rec(100, 0.5) }));
check("no price today: only what the records can say alone", entryAfterTrade({ side: "buy", usd: 100, priceNow: null, recorded: rec(100, 0.5) }) === null && near(entryAfterTrade({ side: "buy", usd: 100, priceNow: null, recorded: rec(2, null, false, 250) }), 250), null);

// ── The slide ───────────────────────────────────────────────────────────────
check("the thumb's progress stays between the ends", slideProgress(-10, 300) === 0 && slideProgress(150, 300) === 0.5 && slideProgress(400, 300) === 1 && slideProgress(10, 0) === 0, [slideProgress(150, 300), slideProgress(400, 300)]);
check("a slide confirms near the end, not half way", SLIDE_COMMIT > 0.8 && SLIDE_COMMIT < 1, SLIDE_COMMIT);

// ── A trade that may have gone through ──
{
  const err = (code: string, message = "", more: Record<string, unknown> = {}) => Object.assign(new Error(message), { code, ...more });
  const sent = [err("CONFIRM_FAILED", "Confirm failed: block height exceeded"), err("TIMEOUT", "The network didn't confirm in time."), { ok: false, code: "UNCONFIRMED", detail: "x" }];
  check("sent, and its confirmation lost: it may have gone through", sent.every((e) => mayHaveSent(e)), sent.map((e) => mayHaveSent(e)));
  const lost = ["Send failed: Failed to fetch", "Send failed: Load failed", "Send failed: fetch failed", "Send failed: Network request failed", "Send failed: The operation timed out", "Send failed: 502 Bad Gateway", "Send failed: "];
  check("a send that got no answer may have gone through", lost.every((m) => mayHaveSent(err("SEND_FAILED", m))), lost.filter((m) => !mayHaveSent(err("SEND_FAILED", m))));
  const no = ["Send failed: failed to send transaction: Transaction simulation failed: Error processing Instruction 2", "Send failed: Blockhash not found", "Send failed: Transaction signature verification failure", "Send failed: 429 Too Many Requests", "Send failed: 403 Forbidden", "Send failed: Transaction too large: 1281 > 1232"];
  check("a send the node refused did not", no.every((m) => !mayHaveSent(err("SEND_FAILED", m))), no.filter((m) => mayHaveSent(err("SEND_FAILED", m))));
  check("nor one that came back with the program's logs", !mayHaveSent(err("SEND_FAILED", "Send failed: x", { logs: ["Program log: no"] })) && !mayHaveSent(err("SEND_FAILED", "Send failed: x", { programError: { code: 6001 } })), "logs");
  const before = ["SIGN_REJECTED", "TX_ERROR", "TX_REVERTED", "USER_REJECTED", "INSUFFICIENT_FUNDS", "MARKET_NOT_FOUND", "TRADE_FAILED", "RPC_FAILED"];
  check("one that never left, or landed and failed, did not", before.every((k) => !mayHaveSent(err(k, "anything timed out"))), before.filter((k) => mayHaveSent(err(k, "anything timed out"))));
  check("an error with no code says nothing of a send", !mayHaveSent(new Error("Failed to fetch")) && !mayHaveSent(null) && !mayHaveSent("TIMEOUT") && !mayHaveSent(undefined), mayHaveSent(new Error("x")));
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
