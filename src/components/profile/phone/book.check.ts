// Self-check for the Positions tab of a phone's profile (book.ts).
// Run:
//   npx tsx src/components/profile/phone/book.check.ts
// Pure: fetches nothing, stores nothing.
import type { SampleToken } from "@/components/token/phone/tabSamples";
import { isPerp, listed, perpSize, sampleBook, sampleTrades, type Position } from "./book";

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

// ── The sample book ─────────────────────────────────────────────────────────
const each = ["max", "tobimakes", "kirawave", "a", "b", "c"].map((h) => ({ h, book: sampleBook(h, 3334.66, spot, pairs, NOW) }));
const sum = (ps: readonly Position[]) => Math.round(ps.reduce((s, p) => s + (p.valueUsd ?? 0), 0) * 100) / 100;
check("what is open comes to exactly what is not cash", each.every((e) => sum(e.book.open) === 3334.66), each.map((e) => sum(e.book.open)));
check("a gain, its percent and what was paid agree", each.every((e) => e.book.open.every((p) => Math.abs((p.gainUsd ?? 0) - ((p.valueUsd ?? 0) - (p.valueUsd ?? 0) / (1 + (p.gainPct ?? 0) / 100))) < 0.006)), "every open row");
check("everyone has lost on something", each.every((e) => e.book.open.some((p) => (p.gainUsd ?? 0) < 0) && e.book.closed.some((p) => (p.gainUsd ?? 0) < 0)), "every account");
check("a perp has a side and no token amount, a token the other way round", each.every((e) => e.book.open.every((p) => (isPerp(p) ? p.perp !== undefined && p.amount === null : p.perp === undefined && p.amount !== null))), "every open row");
check("a perp's leverage is never over its market's", each.every((e) => e.book.open.every((p) => (p.perp?.leverage ?? 1) <= 10)), each.map((e) => e.book.open.map((p) => p.perp?.leverage).filter(Boolean)));
check("what a perp trades is its own money times its leverage", perpSize({ valueUsd: 120, gainUsd: 20, perp: { side: "long", leverage: 10 } }) === 1000, perpSize({ valueUsd: 120, gainUsd: 20, perp: { side: "long", leverage: 10 } }));
check("no tokens to draw it on is an empty book, not a broken one", sampleBook("max", 10, [], [], NOW).open.length === 0, 0);

// ── The trades behind it ────────────────────────────────────────────────────
const trades = sampleTrades("max", each[0].book);
check("every position was bought, every closed one sold again", trades.length === each[0].book.open.length + 2 * each[0].book.closed.length, [trades.length, each[0].book.open.length, each[0].book.closed.length]);
check("nothing was sold before it was bought", each[0].book.closed.every((p) => { const of = trades.filter((t) => t.key.startsWith(`${p.key}-`)); const [b, s] = [of.find((t) => t.side === "buy"), of.find((t) => t.side === "sell")]; return !!b && !!s && b.at < s.at; }), "every closed row");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
