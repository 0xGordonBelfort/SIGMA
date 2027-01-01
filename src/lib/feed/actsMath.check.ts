// The trades between the posts of the phone's Home: what each of them says, their order, and a
// page at a time. On tapes small enough to add up by hand.
//
// npx tsx --tsconfig tsconfig.json src/lib/feed/actsMath.check.ts

import type { Trader } from "@/components/feed/phone/feedRows";
import type { Held } from "@/components/profile/phone/book";
import type { LaunchNow, PerpFill, TapeFill } from "@/lib/profile/bookMath";
import { actsOf, followedBy, inOrder, isLarge, isPast, PAGE, pageOf, perpMade, readMark, spotMade, STRETCH, strangersTo, thinned, written, type Found, type Made, type Mark } from "./actsMath";

let good = 0;
let bad = 0;
const check = (what: string, ok: boolean, said?: unknown) => {
  if (ok) good += 1;
  else bad += 1;
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok || said === undefined ? "" : ` → ${JSON.stringify(said)}`}`);
};
const near = (got: number | null, want: number) => got !== null && Math.abs(got - want) <= Math.abs(want) * 1e-9;
const same = (got: unknown, want: unknown) => JSON.stringify(got) === JSON.stringify(want);

/* ───────────── what was launched here ───────────── */
console.log("\na launch");
const goat: Held = { assetClass: "MEME", name: "Goat", ticker: "GOAT", imageUrl: null, chain: "solana", marketMint: "So1goat" };
// Its newest trade paid 0.002 for a token that is worth 40 cents: one of the tape's coin is 200 dollars.
const now: LaunchNow = { on: goat, priceUsd: 0.4, capUsd: 400_000, newestRate: 0.002 };
const buy = (quote: number, tokens: number, at: number, key = `b${at}`): TapeFill => ({ key, side: "buy", quote, tokens, at });
const sell = (quote: number, tokens: number, at: number, key = `s${at}`): TapeFill => ({ key, side: "sell", quote, tokens, at });
const spot = (fills: TapeFill[], of: Partial<Parameters<typeof spotMade>[0]> = {}) => spotMade({ who: "ann", now, fills, whole: true, ...of });
const said = (rows: readonly Made[]) => rows.map((m) => `${m.id} ${m.did} ${m.usd === null ? "?" : Math.round(m.usd)} ${m.gainUsd === null ? "-" : Math.round(m.gainUsd)}`).join(", ");

const inAndOut = spot([buy(1, 1000, 10), sell(1, 400, 20), sell(3, 600, 40), buy(2, 1000, 50)]);
check("bought and sold in today's dollars, and what it made where a sale was the end of it", said(inAndOut) === "b10 bought 200 -, s20 sold 200 -, s40 sold 600 600, b50 bought 400 -", said(inAndOut));
check("the price of one, and the market cap it was made at", near(inAndOut[0].priceUsd, 0.2) && near(inAndOut[0].capUsd, 200_000) && near(inAndOut[2].capUsd, 1_000_000), inAndOut[0]);
check("it says who, on what and when", inAndOut[2].who === "ann" && inAndOut[2].on === goat && inAndOut[2].at === 40 && inAndOut[2].perp === undefined);
check("the end of it at a loss", said(spot([buy(2, 1000, 1), sell(1, 1000, 2)])).endsWith("s2 sold 200 -200"));
const oneSecond = spot([buy(1, 1000, 7, "one"), sell(2, 1000, 7, "two"), buy(1, 500, 7, "three"), sell(0.25, 500, 7, "four")]);
check("in and out twice within one moment: each end has its own", said(oneSecond) === "one bought 200 -, two sold 400 200, three bought 200 -, four sold 50 -150", said(oneSecond));
check("handed over in any order, the oldest comes first", said(spot([sell(3, 1000, 40), buy(1, 1000, 10)])) === "b10 bought 200 -, s40 sold 600 400");
check("a part of the tape says no gain", said(spot([buy(1, 1000, 10), sell(3, 1000, 40)], { whole: false })) === "b10 bought 200 -, s40 sold 600 -");
check("nor does a sale of what was never bought here", said(spot([sell(3, 1000, 40)])) === "s40 sold 600 -");
const noPrice = spot([buy(1, 1000, 10), sell(3, 1000, 40)], { now: { ...now, priceUsd: null, capUsd: null } });
check("a launch without a price has no figure, and none is made up", noPrice.length === 2 && noPrice.every((m) => m.usd === null && m.priceUsd === null && m.capUsd === null && m.gainUsd === null), noPrice);
check("blocks of one second keep the second", spot([{ ...buy(1, 1000, 0), at: 1234.000002 }])[0].at === 1234);

/* ───────────── for dollars ───────────── */
console.log("\nfor dollars");
const nvda: Held = { assetClass: "STOCK", name: "Nvidia", ticker: "NVDA", imageUrl: null, chain: "solana", marketMint: "solana:Nv" };
const shares = spot([buy(100, 0.5, 1), buy(60, 0.25, 2), sell(200, 0.75, 3)], { now: { on: nvda, priceUsd: null, capUsd: null } });
check("a stock is the dollars it was, by the share, and has no market cap", said(shares) === "b1 bought 100 -, b2 bought 60 -, s3 sold 200 40" && near(shares[0].priceUsd, 200) && near(shares[1].priceUsd, 240) && shares.every((m) => m.capUsd === null), shares);
const wif: Held = { assetClass: "MEME", name: "dogwifhat", ticker: "WIF", imageUrl: null, chain: "solana", marketMint: "solana:Wif" };
const outside = spot([buy(50, 200, 3), sell(30, 50, 8)], { now: { on: wif, priceUsd: 0.5, capUsd: 500_000 } });
check("a coin from outside, at the market cap of that moment", near(outside[0].capUsd, 250_000) && near(outside[1].capUsd, 600_000) && near(outside[1].usd, 30), outside);
check("one that trades nowhere any more has the dollars and no cap", spot([buy(50, 200, 3)], { now: { on: wif, priceUsd: 0, capUsd: null } }).every((m) => m.usd === 50 && m.capUsd === null));

/* ───────────── perps ───────────── */
console.log("\nperps");
const btc: Held = { assetClass: "PERP", name: "Bitcoin", ticker: "BTC", imageUrl: null, chain: "hyperevm", marketMint: "perp:BTC" };
let at = 0;
const fill = (order: string, dir: string, sz: number, px: number, start: number | null, pnl = 0, more: object = {}): PerpFill => ({
  order,
  dir,
  sz: String(sz),
  px: String(px),
  at: (at += 10),
  row: { ...(start === null ? {} : { startPosition: String(start) }), closedPnl: String(pnl), fee: "0.01", leverage: "10", marginUsed: "77", liquidationPx: "1", ...more },
});
const perp = (fills: PerpFill[], orders = [...new Set(fills.map((f) => f.order))], history: PerpFill[] | null = fills) =>
  perpMade({ who: "ann", on: btc, names: new Map(orders.map((o) => [o, `n${o}`])), pieces: fills.filter((f) => orders.includes(f.order)), history });
const did = (rows: readonly Made[]) => rows.map((m) => `${m.id} ${m.did} ${m.perp?.side} ${Math.round(m.usd ?? -1)} ${m.gainUsd === null ? "-" : m.gainUsd}`).join(", ");

const life = [fill("1", "Open Long", 1, 100, 0), fill("2", "Open Long", 2, 110, 1), fill("3", "Close Long", 1, 120, 3, 13), fill("4", "Close Long", 2, 130, 2, 47)];
check("opened, added to, closed in part and closed", did(perp(life)) === "n1-2 opened long 100 -, n2-2 increased long 220 -, n3-1 closed long 120 -, n4-1 closed long 260 60", did(perp(life)));
check("only the orders that are asked for, and the gain is the whole position's", did(perp(life, ["4"])) === "n4-1 closed long 260 60", did(perp(life, ["4"])));
check("without the record before it, no gain", did(perp(life, ["4"], null)) === "n4-1 closed long 260 -");
const slow = [fill("5", "Open Short", 1, 100, 0), fill("5", "Open Short", 1, 90, -1), fill("5", "Open Short", 2, 80, -2)];
const [whole] = perp(slow);
check("an order in pieces is one row, at the last of them and at their average", perp(slow).length === 1 && whole.did === "opened" && whole.usd === 350 && whole.priceUsd === 87.5 && whole.at === slow[2].at, whole);
const turned = [fill("6", "Open Long", 1, 100, 0), fill("7", "Long > Short", 3, 90, 1, -10)];
check("one that turned the position round closed it and opened the other", did(perp(turned, ["7"])) === "n7-1 closed long 90 -10, n7-2 opened short 180 -", did(perp(turned, ["7"])));
check("...and the opening stands above the closing", [...perp(turned, ["7"])].sort(inOrder).map((m) => m.did).join() === "opened,closed");
check("where the record does not say what there was before, it was opened", did(perp([fill("8", "Open Long", 1, 100, null)])) === "n8-2 opened long 100 -");
const twice = [fill("a", "Open Long", 1, 100, 0), fill("b", "Close Long", 1, 110, 1, 10), fill("c", "Open Long", 1, 100, 0), fill("b", "Close Long", 1, 130, 1, 30)];
check("one order that ended two positions made both", did(perp(twice, ["b"])) === "nb-1 closed long 240 40", did(perp(twice, ["b"])));
const moment = [fill("d", "Open Long", 2, 100, 0), fill("e", "Close Long", 1, 110, 2, 10), fill("f", "Close Long", 1, 110, 1, 10)].map((f, i) => ({ ...f, at: i === 0 ? 1 : 2 }));
check("a gain is said once, though two orders closed in one moment", perp(moment).filter((m) => m.gainUsd !== null).length === 1 && perp(moment).some((m) => m.gainUsd === 20), did(perp(moment)));
check("an order nobody has a piece of is no row", perp(life, ["9"]).length === 0);

/* ───────────── what is answered ───────────── */
console.log("\nwhat is answered");
const ann: Trader = { id: "ann", username: "ann", displayName: "Ann", avatarUrl: null, badges: [], place: 3, worthUsd: null };
const people = new Map([["ann", ann]]);
const everything = [...inAndOut, ...shares, ...perp(life), ...perp(turned)];
const answered = JSON.parse(JSON.stringify(actsOf(everything.map((m) => ({ ...m, margin: 9, leverage: 10, fee: 1, txHash: "0xsecret" })), people))) as unknown;
const keys = new Set<string>();
const walk = (v: unknown): void => {
  if (Array.isArray(v)) v.forEach(walk);
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) keys.add(k) && walk(x);
};
walk(answered);
const KNOWN = ["kind", "trade", "id", "who", "username", "displayName", "avatarUrl", "badges", "place", "worthUsd", "did", "on", "assetClass", "name", "ticker", "imageUrl", "chain", "marketMint", "perp", "side", "usd", "priceUsd", "capUsd", "gainUsd", "at"];
check("a row has these fields and no other, whatever it was made from", same([...keys].sort(), [...KNOWN].sort()), [...keys].filter((k) => !KNOWN.includes(k)));
check("none of them is anybody's margin, leverage, percent or transaction", ![...keys].some((k) => /margin|liq|lever|pct|percent|fee|tx|hash|wallet|address|balance/i.test(k)) && !JSON.stringify(answered).includes("secret"));
check("somebody who is not among the people is not answered", actsOf([{ ...inAndOut[0], who: "ben" }, inAndOut[0]], people).length === 1 && actsOf(everything, new Map()).length === 0);

/* ───────────── whose ───────────── */
console.log("\nwhose");
check("Following is the reader and whom they follow, each once", same(followedBy("me", ["ann", "ben", "ann"], []), ["me", "ann", "ben"]));
check("nobody on either side of a block", same(followedBy("me", ["ann", "ben"], ["ben", "cat"]), ["me", "ann"]));
check("For You is anybody but the reader, whom they follow, and a block", same(strangersTo("me", ["me", "ann", "ben", "cat", "dan", "cat"], ["ann"], ["dan"]), ["ben", "cat"]));
check("large is four hundred dollars and up, and nothing unknown", isLarge({ usd: 400 }) && !isLarge({ usd: 399.99 }) && !isLarge({ usd: null }));

/* ───────────── a stretch ───────────── */
console.log("\na stretch");
const row = (who: string, i: number) => ({ who, at: 1_000 - i, id: String(i) });
const busy = Array.from({ length: 200 }, (_, i) => row(i % 3 === 0 ? `p${i}` : "busy", i));
const thin = thinned(busy);
const closest = (rows: readonly { who: string }[]) => Math.min(...rows.map((r, i) => rows.findIndex((x, j) => j > i && x.who === r.who) - i).filter((d) => d > 0));
check("one person once in any ten rows", closest(thin) >= STRETCH && thin.filter((r) => r.who === "busy").length > 5, closest(thin));
check("their newest stands", thin.find((r) => r.who === "busy")?.id === "1");
check("everybody else is all there", thin.filter((r) => r.who !== "busy").length === 67, thin.filter((r) => r.who !== "busy").length);
check("one person alone is one row", thinned(Array.from({ length: 50 }, (_, i) => row("busy", i))).length === 1);

/* ───────────── a page at a time ───────────── */
console.log("\na page at a time");
const mark = (a: number, id: string): Mark => ({ at: a, id });
check("a place is read back as it was written", same(readMark(written(mark(1797745461758, "d67f857393a3109db0629c56-2"))), mark(1797745461758, "d67f857393a3109db0629c56-2")) && readMark(null) === null);
check("nothing else is a place", ["", "abc", "12", "12:", ":a", "-5:a", "1e9:a", "12:A'--", "12:a b", "1234567890123456:a", `12:${"a".repeat(41)}`].every((raw) => readMark(raw) === undefined));

/** A table of its own rows, read the way the database is: the newest `take` of it, from `before` on. */
const table = (rows: readonly Mark[], take: number) => (before: Mark | null): Found<Mark> => {
  const got = rows.filter((r) => before === null || r.at <= before.at).sort((a, b) => b.at - a.at).slice(0, take);
  return { rows: got, cut: got.length < take ? null : got[got.length - 1].at };
};
function throughAll(tables: ((before: Mark | null) => Found<Mark>)[], size: number): { rows: Mark[]; pages: number; longest: number } {
  const rows: Mark[] = [];
  let before: Mark | null = null;
  let pages = 0;
  let longest = 0;
  do {
    const { page, next }: ReturnType<typeof pageOf<Mark>> = pageOf(tables.map((t) => t(before)), before, size);
    rows.push(...page);
    longest = Math.max(longest, page.length);
    pages += 1;
    before = next;
  } while (before && pages < 5_000);
  return { rows, pages, longest };
}
let seed = 7;
const random = () => ((seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647);
let wrong: unknown = null;
for (let run = 0; run < 300 && !wrong; run++) {
  // Few moments for many rows: most of them share theirs with others.
  const moments = 1 + Math.floor(random() * 60);
  const tables = Array.from({ length: 5 }, (_, t) => Array.from({ length: Math.floor(random() * 90) }, (_, i) => mark(1_000 + Math.floor(random() * moments), `${t}-${i}-${Math.floor(random() * 1e6)}`)));
  const fullest = Math.max(...tables.map((rows) => Math.max(0, ...[...new Set(rows.map((r) => r.at))].map((m) => rows.filter((r) => r.at === m).length))));
  // More than a moment holds is read at once: short of that no table can be read through.
  const take = fullest + 1 + Math.floor(random() * 30);
  const size = 1 + Math.floor(random() * PAGE);
  const got = throughAll(tables.map((rows) => table(rows, take)), size);
  const want = tables.flat().sort(inOrder);
  if (!same(got.rows, want) || got.longest > size) wrong = { run, take, size, got: got.rows.length, want: want.length, pages: got.pages };
}
check("page after page is the whole list, in order: nothing twice, nothing missed", wrong === null, wrong);
const pair = [mark(5, "a"), mark(5, "b"), mark(5, "c"), mark(4, "z")];
check("two trades of one moment, on two pages", same(pageOf([{ rows: pair, cut: null }], null, 2), { page: [mark(5, "c"), mark(5, "b")], next: mark(5, "b") }) && same(pageOf([{ rows: pair, cut: null }], mark(5, "b"), 2), { page: [mark(5, "a"), mark(4, "z")], next: null }));
check("what the others have of then and earlier waits where one table stopped short", same(pageOf([{ rows: [mark(9, "a"), mark(7, "b")], cut: 7 }, { rows: [mark(8, "c"), mark(6, "d")], cut: null }], null, 30), { page: [mark(9, "a"), mark(8, "c")], next: mark(7, "~") }));
const crowd = Array.from({ length: 50 }, (_, i) => mark(5, `c${i}`));
const past = throughAll([table([...crowd, mark(4, "z")], 10)], 30);
check("a moment with more than is read at once does not stop it", past.pages < 10 && past.rows.some((r) => r.id === "z"), past.pages);
check("past a place is older, or of that moment and after it by name", isPast(mark(4, "z"), mark(5, "a")) && !isPast(mark(5, "a"), mark(5, "a")) && !isPast(mark(5, "b"), mark(5, "a")) && isPast(mark(5, "b"), null));
check("a page has thirty rows", PAGE === 30 && pageOf([{ rows: Array.from({ length: 31 }, (_, i) => mark(i, "a")), cut: null }], null).page.length === 30);

console.log(`\n${good} ok, ${bad} failed`);
if (bad > 0) process.exit(1);
