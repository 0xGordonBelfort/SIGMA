// Self-check for the Positions tab of a phone's profile (book.ts).
// Run:
//   npx tsx src/components/profile/phone/book.check.ts
// Pure: fetches nothing, stores nothing.
import type { SampleToken } from "@/components/token/phone/tabSamples";
import { entryOf, heldUsd, inOrder, isPerp, listed, sampleBook, sampleTrades, type Position } from "./book";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${JSON.stringify(got)}`);
}

const NOW = Date.UTC(2026, 11, 26, 7, 0);
const token = (ticker: string, over: Partial<SampleToken> = {}): SampleToken => ({ mint: `mint-${ticker}`, name: `${ticker} coin`, ticker, imageUrl: null, chain: "solana", priceUsd: 2, ...over }) as SampleToken;
const spot = ["A", "B", "C", "D", "E"].map((t) => token(t));
const pairs = ["BTC", "ZEC", "HYPE"].map((t) => token(t, { perpMax: 10 }));

// ── The list ────────────────────────────────────────────────────────────────
const at = (key: string, over: Partial<Position>): Position => ({ key, on: { assetClass: "MEME", name: key, ticker: key, imageUrl: null, chain: "solana", marketMint: key }, amount: null, valueUsd: 1, gainUsd: 0, gainPct: 0, at: 0, ...over });
const rows = [at("GOAT", { at: 1, valueUsd: 50, gainUsd: -9 }), at("PNUT", { at: 3, valueUsd: null, gainUsd: null }), at("BTC", { at: 2, valueUsd: 90, gainUsd: 4, on: { assetClass: "PERP", name: "Bitcoin", ticker: "BTC", imageUrl: null, chain: null, marketMint: "perp:BTC" } })];
const keys = (o: Partial<Parameters<typeof listed>[1]>) => listed(rows, { kind: "all", order: "recent", query: "", ...o }).map((p) => p.key).join();
check("newest first", keys({}) === "PNUT,BTC,GOAT", keys({}));
check("the largest first, and one nobody can price last", keys({ order: "value" }) === "BTC,GOAT,PNUT", keys({ order: "value" }));
check("top gains and top losses are two ends, the unknown last in both", keys({ order: "gain" }) === "BTC,GOAT,PNUT" && keys({ order: "loss" }) === "GOAT,BTC,PNUT", [keys({ order: "gain" }), keys({ order: "loss" })]);
check("tokens and perps apart", keys({ kind: "perps" }) === "BTC" && keys({ kind: "tokens" }) === "PNUT,GOAT", [keys({ kind: "perps" }), keys({ kind: "tokens" })]);
check("found by ticker, by $ticker and by name", keys({ query: " $goat " }) === "GOAT" && keys({ query: "bitc" }) === "BTC" && keys({ query: "zzz" }) === "", [keys({ query: "$goat" }), keys({ query: "bitc" })]);
check(
  "what they hold: the tokens and no perp, and no figure while one has no price",
  heldUsd({ open: [rows[0], rows[2]], closed: [] }) === 50 && heldUsd({ open: rows, closed: [] }) === null && heldUsd({ open: [], closed: rows }) === 0,
  [heldUsd({ open: [rows[0], rows[2]], closed: [] }), heldUsd({ open: rows, closed: [] })]
);
const times = (...all: number[]) => all.map((at) => ({ at }));
const said = (all: { at: number }[]) => all.map((x) => x.at).join();
check(
  "trades and posts in the order they happened; while there are older posts, no trade from before the last one here",
  said(inOrder(times(1, 5, 9), times(7, 3))) === "9,7,5,3,1" && said(inOrder(times(1, 5, 9), times(7, 3), true)) === "9,7,5,3" && said(inOrder(times(2, 1), [])) === "2,1",
  [said(inOrder(times(1, 5, 9), times(7, 3))), said(inOrder(times(1, 5, 9), times(7, 3), true))]
);

// ── The sample book ─────────────────────────────────────────────────────────
const each = ["max", "tobimakes", "kirawave", "a", "b", "c"].map((h) => ({ h, book: sampleBook(h, 3334.66, spot, pairs, NOW) }));
const way = (p: Position) => (p.perp?.side === "short" ? -1 : 1);
// What a position is worth to them: a perp, the money put down and what it has made.
const worth = (p: Position) => (p.perp ? ((p.valueUsd ?? 0) - way(p) * (p.gainUsd ?? 0)) / (p.perp.leverage ?? 1) + (p.gainUsd ?? 0) : (p.valueUsd ?? 0));
const sum = (ps: readonly Position[]) => ps.reduce((s, p) => s + worth(p), 0);
check("what is open comes to what is not cash, to the cent", each.every((e) => Math.abs(sum(e.book.open) - 3334.66) < 0.02), each.map((e) => sum(e.book.open)));
check("a gain, its percent and what was paid agree", each.every((e) => e.book.open.every((p) => p.perp !== undefined || Math.abs((p.gainUsd ?? 0) - ((p.valueUsd ?? 0) - (p.valueUsd ?? 0) / (1 + (p.gainPct ?? 0) / 100))) < 0.006)), "every open token");
check("nobody's margin: an open perp has its size, its dollars, and no percent", each.every((e) => e.book.open.every((p) => !p.perp || (p.gainPct === null && p.gainUsd !== null && (p.valueUsd ?? 0) > worth(p)))), each.map((e) => e.book.open.filter(isPerp).map((p) => [p.valueUsd, p.gainUsd, p.gainPct])));
check("everyone has lost on something", each.every((e) => e.book.open.some((p) => (p.gainUsd ?? 0) < 0) && e.book.closed.some((p) => (p.gainUsd ?? 0) < 0)), "every account");
check("a perp has a side and no token amount, a token the other way round", each.every((e) => e.book.open.every((p) => (isPerp(p) ? p.perp !== undefined && p.amount === null : p.perp === undefined && p.amount !== null))), "every open row");
check("a perp's leverage is never over its market's", each.every((e) => e.book.open.every((p) => (p.perp?.leverage ?? 1) <= 10)), each.map((e) => e.book.open.map((p) => p.perp?.leverage).filter(Boolean)));
const entry = (side: "long" | "short", gainUsd: number) => Math.round(entryOf({ valueUsd: 1100, gainUsd, perp: { side, leverage: 10 } }, 110) * 1e6) / 1e6;
check("a long that made money was opened lower, a short higher", entry("long", 100) === 100 && entry("short", 100) === 120 && entry("long", 0) === 110, [entry("long", 100), entry("short", 100), entry("long", 0)]);
check("no tokens to draw it on is an empty book, not a broken one", sampleBook("max", 10, [], [], NOW).open.length === 0, 0);

// ── The trades behind it ────────────────────────────────────────────────────
const trades = sampleTrades("max", each[0].book);
check("every position was bought, every closed one sold again", trades.length === each[0].book.open.length + 2 * each[0].book.closed.length, [trades.length, each[0].book.open.length, each[0].book.closed.length]);
check("nothing was sold before it was bought", each[0].book.closed.every((p) => { const of = trades.filter((t) => t.key.startsWith(`${p.key}-`)); const [b, s] = [of.find((t) => t.side === "buy"), of.find((t) => t.side === "sell")]; return !!b && !!s && b.at < s.at; }), "every closed row");
const later = sampleTrades("max", each[0].book, NOW);
check("bought in two goes, it comes to the same", Math.abs(later.reduce((sum, t) => sum + (t.usd ?? 0), 0) - trades.reduce((sum, t) => sum + (t.usd ?? 0), 0)) < 0.01, [later.length, trades.length]);
check("the second go is after the first, and not ahead of the clock", later.some((t) => t.more) && later.filter((t) => t.more).every((m) => { const first = later.find((t) => `${t.key.replace(/-buy$/, "")}-more` === m.key); return !!first && first.at < m.at && m.at < NOW; }), later.filter((t) => t.more).map((t) => t.on.ticker));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
