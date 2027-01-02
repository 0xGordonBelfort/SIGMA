// npx tsx --tsconfig tsconfig.json src/components/leaderboard/phone/board.check.ts

import type { Held, Position } from "@/components/profile/phone/book";
import { BOARD_TABS, WINDOW_MS, bestPositions, entryWords, medalOf, ranked, spentOf, tabOf, type PositionRow, type Somebody } from "./board";

let passed = 0;
let failed = 0;
const check = (what: string, ok: boolean, said?: unknown) => {
  if (ok) passed++;
  else {
    failed++;
    console.log("FAIL", what, said === undefined ? "" : JSON.stringify(said));
  }
};
const same = (what: string, got: unknown, want: unknown) => check(what, JSON.stringify(got) === JSON.stringify(want), { got, want });

// ── the tabs ──
same("the three of them", BOARD_TABS.map(([key]) => key), ["leaderboard", "positions", "frats"]);
for (const [key] of BOARD_TABS) same(`?tab=${key}`, tabOf(key), key);
for (const asked of [null, "", "traders", "FRATS"]) same(`?tab=${asked} opens the first`, tabOf(asked), "leaderboard");

// ── places ──
same("the first three have a medal", [1, 2, 3, 4, 0].map(medalOf), [1, 2, 3, null, null]);
const names = [["cat", 5], ["amy", 5], ["bob", 9], ["dan", -1]] as const;
same("best first, two alike by name", ranked(names, (r) => r[1], (r) => r[0]).map((r) => r[0]), ["bob", "amy", "cat", "dan"]);
check("the list that came in is left alone", names[0][0] === "cat");

// ── positions ──
const NOW = Date.parse("2027-01-01T12:00:00Z");
const HOUR = 3_600_000;
const on = (assetClass: Held["assetClass"]): Held => ({ assetClass, name: "Orbital", ticker: "ORB", imageUrl: null, chain: null, marketMint: null });
const position = (key: string, over: Partial<Position>, assetClass: Held["assetClass"] = "MEME"): Position => ({
  key,
  on: on(assetClass),
  amount: null,
  valueUsd: 150,
  gainUsd: 50,
  gainPct: 50,
  at: NOW - HOUR,
  ...over,
});
const coin = position("coin", {});
const stock = position("stock", {}, "STOCK");
const long = position("long", { perp: { side: "long", leverage: 10 }, valueUsd: 1_000, gainUsd: 100, gainPct: null }, "PERP");
const short = position("short", { perp: { side: "short", leverage: 4 }, valueUsd: 1_000, gainUsd: 100, gainPct: null }, "PERP");

same("a coin was entered at a market cap", entryWords(coin, { priceUsd: 3, capUsd: 3_000_000 }), "$2M MC");
same("one whose cap nobody knows, at a price", entryWords(coin, { priceUsd: 3, capUsd: null }), "$2.00");
same("a stock at a price", entryWords(stock, { priceUsd: 300, capUsd: 3_000_000 }), "$200.00");
same("a perp at a price: up from there", entryWords(long, { priceUsd: 100, capUsd: null }), "$90.00");
same("and down to here", entryWords(short, { priceUsd: 100, capUsd: null }), "$110.00");
same("without a price there is none", entryWords(coin, null), null);
same("without a gain there is none", entryWords(position("x", { gainPct: null }), { priceUsd: 3, capUsd: 3 }), null);

same("what went into a coin", spentOf(coin), 100);
same("a perp says its size", spentOf(long), 1_000);
same("a worth nobody knows", spentOf(position("x", { valueUsd: null })), null);

const who: Somebody = { id: "a", username: "kira", displayName: null, avatarUrl: null, badges: [], place: null, frat: null, follows: null, sample: false };
const row = (p: Position, open = true): PositionRow => ({ key: p.key, who, followers: 0, position: p, open, entry: null, spentUsd: null });
const rows = [
  row(coin),
  row(stock),
  row(long),
  row(position("lost", { gainUsd: -20 })),
  row(position("even", { gainUsd: 0 })),
  row(position("unknown", { gainUsd: null })),
  row(position("old", { gainUsd: 900, at: NOW - 3 * 24 * HOUR }), false),
];
const best = (o: Partial<Parameters<typeof bestPositions>[1]>) => bestPositions(rows, { window: "all", sort: "all", now: NOW, most: 10, ...o }).map((r) => r.key);
same("the best first, and none that made nothing", best({}), ["old", "long", "coin", "stock"]);
same("of the last day", best({ window: "24h" }), ["long", "coin", "stock"]);
same("of the last week", best({ window: "7d" }), ["old", "long", "coin", "stock"]);
same("coins", best({ sort: "coins" }), ["old", "coin"]);
same("stocks", best({ sort: "stocks" }), ["stock"]);
same("perps", best({ sort: "perps" }), ["long"]);
same("no more than asked for", best({ most: 2 }), ["old", "long"]);
same("the windows", [WINDOW_MS["24h"], WINDOW_MS["7d"], WINDOW_MS["30d"], WINDOW_MS.all === Infinity], [24 * HOUR, 7 * 24 * HOUR, 30 * 24 * HOUR, true]);

console.log(`\n${passed} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
