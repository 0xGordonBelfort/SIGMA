// Self-check for what a perps fill earns (fillDiamonds.ts). Pure, reads
// nothing, sends nothing. Run:
//   npx tsx src/features/perps/fillDiamonds.check.ts
import { SELL_DIAMONDS_PER_USD, TRADE_DIAMONDS_PER_USD } from "@/lib/points";
import { PERPS_FILL_DIAMONDS_PER_USD, perpsFillDiamonds, perpsFillDiamondsRaw } from "./fillDiamonds";
import { NO_FILL_WATCH, watchFills, type AccountFill, type FillWatch } from "./fillEvents";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

// ── The rate ────────────────────────────────────────────────────────────────
eq("the perps rate IS the meme buy rate (the constant itself)", PERPS_FILL_DIAMONDS_PER_USD, TRADE_DIAMONDS_PER_USD);
eq("…one diamond per $5 today", PERPS_FILL_DIAMONDS_PER_USD, 0.2);
eq("…and not the meme sell rate, which is a quarter of it", [SELL_DIAMONDS_PER_USD, PERPS_FILL_DIAMONDS_PER_USD > SELL_DIAMONDS_PER_USD], [0.05, true]);

// ── The four directions, through the page's own fill events ────────────────
// An account that has been read once (the baseline), then one new venue row.
const USER = "0xabc";
const seenNothing = (): FillWatch => watchFills(NO_FILL_WATCH, USER, []).watch;
let tid = 1;
const row = (side: "buy" | "sell", startPosition: number, price: number, size: number): AccountFill => ({
  coin: "BTC",
  side,
  price,
  size,
  at: 1_700_000_000_000 + tid,
  tid: tid++,
  oid: 1000 + tid,
  startPosition,
});
const earn = (f: AccountFill) => {
  const { events } = watchFills(seenNothing(), USER, [f]);
  return { effect: events[0]?.effect, position: events[0]?.position, diamonds: events.map(perpsFillDiamonds) };
};
const PX = 43_885;
const SZ = 0.0123; // $539.7855 of notional
const openLong = earn(row("buy", 0, PX, SZ));
const closeLong = earn(row("sell", SZ, PX, SZ));
const openShort = earn(row("sell", 0, PX, SZ));
const closeShort = earn(row("buy", -SZ, PX, SZ));
eq("opening a long earns floor($539.79 × 0.2) = 107", openLong, { effect: "open", position: "long", diamonds: [107] });
eq("closing that long earns the same", closeLong, { effect: "close", position: "long", diamonds: [107] });
eq("opening a short earns the same", openShort, { effect: "open", position: "short", diamonds: [107] });
eq("closing that short earns the same", closeShort, { effect: "close", position: "short", diamonds: [107] });
eq(
  "so: buy = sell, open = close, long = short",
  new Set([openLong, closeLong, openShort, closeShort].map((r) => r.diamonds[0])).size,
  1
);
eq("adding to a long earns as an open does", earn(row("buy", 0.5, PX, SZ)).diamonds, [107]);
eq("a partial close earns on what it closed", earn(row("sell", 1, PX, SZ)), { effect: "close", position: "long", diamonds: [107] });
eq(
  "a fill that takes a long through flat into a short is one fill at its whole notional",
  earn(row("sell", SZ / 2, PX, SZ)),
  { effect: "flip", position: "short", diamonds: [107] }
);

// ── Against the meme formula, dollar for dollar ─────────────────────────────
const memeBuy = (usd: number) => Math.floor(usd * TRADE_DIAMONDS_PER_USD);
const memeSell = (usd: number) => Math.floor(usd * SELL_DIAMONDS_PER_USD);
const LADDER = [0.01, 1, 4.99, 5, 5.01, 9.99, 10, 19.99, 20, 25, 99.99, 100, 539.7855, 1_000, 4_000, 250_000, 12_345_678.9];
eq("every dollar size earns what a meme BUY of it earns", LADDER.map((usd) => perpsFillDiamonds({ notionalUsd: usd })), LADDER.map(memeBuy));
eq(
  "no penalty for selling: from $5 up a fill earns more than a meme SELL of it does",
  LADDER.filter((usd) => usd >= 5).every((usd) => perpsFillDiamonds({ notionalUsd: usd }) > memeSell(usd)),
  true
);
eq("a meme sell of $100 earns 5; a perps fill of $100 earns 20, whichever way it went", [memeSell(100), perpsFillDiamonds({ notionalUsd: 100 })], [5, 20]);

// ── It scales with the dollars, and only with them ──────────────────────────
eq("under $5 earns nothing", [4.99, 1, 0.01].map((usd) => perpsFillDiamonds({ notionalUsd: usd })), [0, 0, 0]);
eq("$5 → 1, $10 → 2, $100 → 20, $4,000 → 800", [5, 10, 100, 4_000].map((usd) => perpsFillDiamonds({ notionalUsd: usd })), [1, 2, 20, 800]);
eq(
  "twice the dollars, twice the amount (before flooring)",
  [37, 539.7855, 4_000].map((usd) => perpsFillDiamondsRaw({ notionalUsd: 2 * usd }) === 2 * perpsFillDiamondsRaw({ notionalUsd: usd })),
  [true, true, true]
);
eq(
  "the same dollars at another price and size earn the same",
  [perpsFillDiamonds({ notionalUsd: 100 * 2 }), perpsFillDiamonds({ notionalUsd: 0.004 * 50_000 })],
  [40, 40]
);
eq(
  "notional, not margin: $100 of margin at 40× is a $4,000 fill",
  perpsFillDiamonds({ notionalUsd: 100 * 40 }),
  800
);
eq(
  "no dollars, or a figure that is not one, earns nothing",
  [0, -25, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY].map((usd) => perpsFillDiamonds({ notionalUsd: usd })),
  [0, 0, 0, 0, 0]
);

// ── Several fills: add, then floor once ─────────────────────────────────────
{
  // Three $4 fills are $12: two diamonds, as one $12 fill is. Floored one by
  // one they would be three zeros.
  const fills = [4, 4, 4].map((usd) => ({ notionalUsd: usd }));
  const once = Math.floor(fills.reduce((s, f) => s + perpsFillDiamondsRaw(f), 0));
  const each = fills.reduce((s, f) => s + perpsFillDiamonds(f), 0);
  eq("three $4 fills: 2 added then floored, 0 floored one by one", [once, each, perpsFillDiamonds({ notionalUsd: 12 })], [2, 0, 2]);
}
{
  // One order filled in three pieces is ONE event at the pieces' total.
  const base = { coin: "ETH", side: "buy" as const, at: 1_700_000_100_000, oid: 77 };
  const pieces: AccountFill[] = [
    { ...base, price: 2_000, size: 0.001, tid: 901, startPosition: 0 },
    { ...base, price: 2_001, size: 0.001, tid: 902, startPosition: 0.001 },
    { ...base, price: 2_002, size: 0.0005, tid: 903, startPosition: 0.002 },
  ];
  const { events } = watchFills(seenNothing(), USER, pieces);
  eq(
    "an order filled in three pieces of $2, $2 and $1 earns once, on its $5",
    [events.length, events[0]?.rows, events.map(perpsFillDiamonds), pieces.map((p) => perpsFillDiamonds({ notionalUsd: p.price * p.size }))],
    [1, 3, [1], [0, 0, 0]]
  );
}

console.log(failed === 0 ? "\nAll fill-diamond checks passed." : `\n${failed} check(s) FAILED.`);
process.exit(failed === 0 ? 0 : 1);
