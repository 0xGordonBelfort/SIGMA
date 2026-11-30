// Self-check for the perps chart's thesis bubbles (thesisBubbles.ts): which
// candle a thesis sits on, the stacking, and what is left out. Pure, offline.
// Run: npx tsx src/features/perps/thesisBubbles.check.ts
import type { Bar } from "@/features/max-ai/types";
import { BUBBLE_MAX_STACK, barIndexAt, placeTheses, postedAgo, type PerpThesis } from "./thesisBubbles";

let failed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${JSON.stringify(got)}`);
}

// Hourly candles from T0; candle i is at x = 10·i, its high at y = 300 − high.
const T0 = 1_800_000_000;
const H = 3600;
const bars: Bar[] = Array.from({ length: 10 }, (_, i) => ({ time: T0 + i * H, open: 100, high: 110 + i, low: 90, close: 100, volume: 1 }));
const timeToX = (t: number) => {
  const i = bars.findIndex((b) => b.time === t);
  return i < 0 ? null : 10 * i;
};
const priceToY = (p: number) => 300 - p;
const iso = (t: number) => new Date(t * 1000).toISOString();
const thesis = (id: string, t: number, kind: PerpThesis["kind"] = "callout"): PerpThesis => ({
  id,
  kind,
  at: iso(t),
  handle: id,
  name: id,
  avatarUrl: null,
  side: kind === "callout" ? "YES" : null,
  priceCents: kind === "callout" ? 60 : null,
  quote: null,
  market: { slug: `m-${id}`, question: "Will BTC be above $60,000?", status: "OPEN" },
});

check("a thesis sits on the candle it was posted in", barIndexAt(bars, T0 + 3 * H + 1800) === 3, barIndexAt(bars, T0 + 3 * H + 1800));
check("one posted before the chart's first candle is not on the chart", barIndexAt(bars, T0 - 1) === -1, barIndexAt(bars, T0 - 1));
check("one posted after the last candle opened sits on the last (forming) candle", barIndexAt(bars, T0 + 50 * H) === 9, barIndexAt(bars, T0 + 50 * H));

const placed = placeTheses([thesis("a", T0 + 2 * H + 60), thesis("b", T0 + 2 * H + 120, "market"), thesis("c", T0 + 5 * H)], bars, timeToX, priceToY);
const a = placed.find((p) => p.item.id === "a");
const b = placed.find((p) => p.item.id === "b");
check("above its candle: at the candle's centre and its high", a?.x === 20 && a.y === 300 - 112, a);
check("same candle: the newest sits on the candle, the older a step higher", b?.stack === 0 && a?.stack === 1, { a: a?.stack, b: b?.stack });

const crowd = Array.from({ length: BUBBLE_MAX_STACK + 3 }, (_, k) => thesis(`n${k}`, T0 + 4 * H + k * 60));
const kept = placeTheses(crowd, bars, timeToX, priceToY);
check(
  `at most ${BUBBLE_MAX_STACK} bubbles stack on one candle, the newest kept`,
  kept.length === BUBBLE_MAX_STACK && kept.every((p) => Number(p.item.id.slice(1)) >= 3),
  kept.map((p) => p.item.id)
);
check("a thesis the chart cannot place is left out", placeTheses([thesis("z", T0 - 10)], bars, timeToX, priceToY).length === 0, null);
check("no candles: nothing placed", placeTheses([thesis("a", T0)], [], timeToX, priceToY).length === 0, null);
check("'posted ago' reads in minutes, hours and days", postedAgo(iso(T0), (T0 + 300) * 1000) === "5m ago" && postedAgo(iso(T0), (T0 + 3 * H) * 1000) === "3h ago" && postedAgo(iso(T0), (T0 + 49 * H) * 1000) === "2d ago", null);

console.log(failed === 0 ? "\nAll thesis-bubble checks passed." : `\n${failed} check(s) FAILED.`);
if (failed > 0) process.exit(1);
