// Self-check for the profile's money history (history.ts).
// Run:
//   npx tsx src/components/profile/phone/history.check.ts
// Pure: fetches nothing, stores nothing.
import { byDay, cashOf, lowest, sampleMoves, type Move } from "./history";
import { sampleBook, sampleTrades } from "./book";
import type { SampleToken } from "@/components/token/phone/tabSamples";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${JSON.stringify(got)}`);
}

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 26, 7, 0);
const EST = 300;
const token = (ticker: string, over: Partial<SampleToken> = {}): SampleToken => ({ mint: `mint-${ticker}`, name: ticker, ticker, imageUrl: null, chain: "solana", priceUsd: 2, ...over }) as SampleToken;
const spot = ["A", "B", "C", "D", "E"].map((t) => token(t));
const pairs = ["BTC", "ZEC", "HYPE"].map((t) => token(t, { perpMax: 10 }));

// ── The days ────────────────────────────────────────────────────────────────
const cash = (key: string, at: number, usd = 10, kind: "in" | "out" = "in"): Move => ({ kind, key, at, usd, who: "Solana" });
const some = [cash("late", NOW - 1), cash("old", NOW - 400 * DAY), cash("before midnight", Date.UTC(2026, 11, 26, 4, 59)), cash("after midnight", Date.UTC(2026, 11, 26, 5, 1))];
const days = byDay(some, "all", NOW, EST);
check("newest first, by the reader's own calendar", days.map((d) => d.words).join() === "Today,Yesterday,Nov 21, 2025", days.map((d) => [d.words, d.moves.map((m) => m.key)]));
check("a day's moves stand under one heading", days[0].moves.length === 2 && days[1].moves[0].key === "before midnight", days[0].moves.map((m) => m.key));

// ── What a move did to the cash ─────────────────────────────────────────────
const book = sampleBook("max", 3334.66, spot, pairs, NOW);
const trades = sampleTrades("max", book);
const buy = trades.find((t) => t.side === "buy") as (typeof trades)[number];
const sell = trades.find((t) => t.side === "sell") as (typeof trades)[number];
check("a buy takes cash, a sell brings it back", cashOf({ kind: "trade", key: "b", at: 0, trade: buy }) === -buy.usd && cashOf({ kind: "trade", key: "s", at: 0, trade: sell }) === sell.usd && cashOf(cash("o", 0, 7, "out")) === -7, [buy.usd, sell.usd]);
check("Cash has no trades, Trades have no cash", byDay(sampleMoves("max", trades, 750.47, NOW), "cash", NOW, EST).every((d) => d.moves.every((m) => m.kind !== "trade")) && byDay(sampleMoves("max", trades, 750.47, NOW), "trades", NOW, EST).every((d) => d.moves.every((m) => m.kind === "trade")), "both");

// ── The sample adds up ──────────────────────────────────────────────────────
const each = ["max", "tobimakes", "kirawave", "ariascout", "a", "b", "c"].map((h) => {
  const t = sampleTrades(h, sampleBook(h, 2095.5, spot, pairs, NOW));
  const moves = sampleMoves(h, t, 444.46, NOW);
  return { h, left: Math.round(moves.reduce((s, m) => s + cashOf(m), 0) * 100) / 100, low: lowest(moves), future: moves.some((m) => m.at > NOW) };
});
check("everything in and out comes to exactly the cash on the card", each.every((e) => e.left === 444.46), each.map((e) => e.left));
check("and nobody ever spent what they did not have", each.every((e) => e.low >= 0), each.map((e) => e.low));
check("nothing is dated after now", each.every((e) => !e.future), each.map((e) => e.future));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
