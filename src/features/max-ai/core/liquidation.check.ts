// Self-check for the liquidation model. Run:
//   npx tsx src/features/max-ai/core/liquidation.check.ts
// Prints one line per case and exits non-zero on any failure. Synthetic
// candles only — it must never fetch, and its numbers must never reach the UI.
import type { Bar } from "../types";
import {
  buildLiquidationMap,
  describeLiquidation,
  formatLiquidationUsd,
  liquidationPrice,
  modelLiquidationLevels,
  readPositioning,
  type LiquidationInput,
} from "./liquidation";

let failed = 0;
function check(name: string, ok: boolean, got: string) {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${got}`);
}

const TIERS = [
  { lowerBound: 0, maxLeverage: 40 },
  { lowerBound: 10_000, maxLeverage: 25 },
  { lowerBound: 50_000, maxLeverage: 10 },
];
const T0 = 1_795_000_000; // unix seconds

/** 15m candles walking linearly from `from` to `to`, with a small range. */
function walk(from: number, to: number, n = 672): Bar[] {
  return Array.from({ length: n }, (_, i) => {
    const mid = from + ((to - from) * i) / (n - 1);
    return {
      time: T0 + i * 900,
      open: mid,
      high: mid * 1.002,
      low: mid * 0.998,
      close: mid,
      volume: 1 + (i % 7),
    };
  });
}

const base = (bars: Bar[], markPx: number): LiquidationInput => ({
  bars,
  markPx,
  openInterest: 55.3,
  maxLeverage: 40,
  marginTiers: TIERS,
});

// 1. Algebra, against the docs formula with l = 1/80.
{
  const a = liquidationPrice(1, 40, "long", 40);
  check("40x long, tier-0 40x, liquidates at entry × 0.98734", a.toFixed(5) === "0.98734", a.toFixed(5));
  const b = liquidationPrice(1, 10, "long", 40);
  check("10x long, tier-0 40x, liquidates at entry × 0.9114", b.toFixed(4) === "0.9114", b.toFixed(4));
  const c = liquidationPrice(1, 40, "short", 40);
  // (1 + 1/40) / (1 + 1/80) = 1.025 / 1.0125
  check("40x short, tier-0 40x, liquidates at entry × 1.0123", c.toFixed(4) === "1.0123", c.toFixed(4));
}

// 2. Conservation: each side, before anything is dropped, is the whole open interest.
{
  const input = base(walk(57_000, 61_000), 59_000);
  const levels = modelLiquidationLevels(input) ?? [];
  const oiUsd = 55.3 * 59_000;
  for (const side of ["long", "short"] as const) {
    const total = levels.filter((l) => l.side === side).reduce((s, l) => s + l.usd, 0);
    const err = Math.abs(total - oiUsd) / oiUsd;
    check(
      `${side} side before dropping equals open interest × mark within 0.1%`,
      err < 0.001,
      `${total.toFixed(2)} vs ${oiUsd.toFixed(2)} (${(err * 100).toFixed(6)}% off)`
    );
  }
}

// 3. A market that only ever traded AT mark drops nothing: the binned map conserves too.
{
  const map = buildLiquidationMap({ ...base(walk(59_000, 59_000), 59_000), windowPct: 100 });
  const oiUsd = 55.3 * 59_000;
  const sum = (side: "long" | "short") =>
    (map?.clusters ?? []).filter((c) => c.side === side).reduce((s, c) => s + c.usd, 0);
  const ok =
    !!map &&
    Math.abs(sum("long") - oiUsd) / oiUsd < 0.001 &&
    Math.abs(sum("short") - oiUsd) / oiUsd < 0.001 &&
    Math.abs(map.openInterestUsd - oiUsd) < 1e-6;
  check("flat market: binned clusters conserve open interest on both sides", ok, `long ${sum("long").toFixed(0)}, short ${sum("short").toFixed(0)}, oi ${oiUsd.toFixed(0)}`);
}

// 4. No long cluster at or above mark, no short at or below; sorted ascending.
{
  const map = buildLiquidationMap(base(walk(54_000, 64_000), 59_000));
  const clusters = map?.clusters ?? [];
  const badLong = clusters.filter((c) => c.side === "long" && c.price >= 59_000).length;
  const badShort = clusters.filter((c) => c.side === "short" && c.price <= 59_000).length;
  const sorted = clusters.every((c, i) => i === 0 || clusters[i - 1].price <= c.price);
  check(
    "no long cluster at or above mark, no short at or below, sorted by price",
    !!map && clusters.length > 0 && badLong === 0 && badShort === 0 && sorted,
    `${clusters.length} clusters, ${badLong} bad long, ${badShort} bad short, sorted ${sorted}`
  );
  const within = (side: "long" | "short", lo: number, hi: number) =>
    clusters.filter((c) => c.side === side && c.price >= lo && c.price <= hi).reduce((s, c) => s + c.usd, 0);
  // Bin centres sit up to half a bin from the level, so allow one bin of slack.
  const slack = 59_000 * 0.0025;
  const lo = within("long", 59_000 * 0.9 - slack, 59_000);
  check(
    "longUsd is the long mass within the window (cross-checked from the bins)",
    !!map && Math.abs(lo - map.longUsd) / Math.max(map.longUsd, 1) < 0.05,
    `bins ${lo.toFixed(0)} vs longUsd ${map?.longUsd.toFixed(0)}`
  );
}

// 5. Traded only ABOVE the current price: longs entered higher are the pool
//    still ahead of price, shorts' levels sit far above. heavier === "long".
{
  const map = buildLiquidationMap(base(walk(61_500, 60_500), 59_000));
  check(
    'market that only traded above price reads heavier === "long"',
    map?.heavier === "long" && map.longUsd > map.shortUsd,
    `heavier ${map?.heavier}, long ${map?.longUsd.toFixed(0)}, short ${map?.shortUsd.toFixed(0)}, ratio ${map?.ratio?.toFixed(2) ?? "null"}`
  );
  const d = map ? describeLiquidation(map) : null;
  const banned = /\b(buy|sell|should|will|wait|expect)\b/i;
  check(
    "the read is worded as detection (no instruction, no 'will')",
    !!d && d.headline === "Larger liquidation pool is below price" && !banned.test(d.headline + d.detail) && !/estimat|\best\./i.test(d.headline + d.detail),
    d ? `${d.headline} | ${d.detail}` : "null"
  );
}

// 6. Mirror: traded only BELOW the current price reads "short".
{
  const map = buildLiquidationMap(base(walk(56_500, 57_500), 59_000));
  check(
    'market that only traded below price reads heavier === "short"',
    map?.heavier === "short",
    `heavier ${map?.heavier}, long ${map?.longUsd.toFixed(0)}, short ${map?.shortUsd.toFixed(0)}`
  );
}

// 7. Largest cluster per side is on the correct side of price.
{
  const map = buildLiquidationMap(base(walk(57_000, 61_000), 59_000));
  const ok =
    !!map &&
    map.largest.long !== null &&
    map.largest.long < 59_000 &&
    map.largest.short !== null &&
    map.largest.short > 59_000;
  check("largest long cluster below mark, largest short above", ok, `long ${map?.largest.long}, short ${map?.largest.short}`);
}

// 8. Degenerate inputs return null, never a made-up map.
{
  const good = base(walk(57_000, 61_000), 59_000);
  const cases: [string, LiquidationInput][] = [
    ["no bars", { ...good, bars: [] }],
    ["zero mark", { ...good, markPx: 0 }],
    ["negative mark", { ...good, markPx: -1 }],
    ["NaN mark", { ...good, markPx: Number.NaN }],
    ["zero open interest", { ...good, openInterest: 0 }],
    ["negative open interest", { ...good, openInterest: -5 }],
    ["no margin tiers", { ...good, marginTiers: [] }],
    ["bars with no volume", { ...good, bars: good.bars.map((b) => ({ ...b, volume: 0 })) }],
    ["volume that overflows the weight total", { ...good, bars: good.bars.map((b) => ({ ...b, volume: 1e308 })) }],
  ];
  for (const [name, input] of cases) {
    const map = buildLiquidationMap(input);
    check(`degenerate: ${name} returns null`, map === null, String(map === null ? "null" : "a map"));
  }
}

// 9. Positioning read.
{
  const a = readPositioning({ premium: 0.0005, fundingHourly: 0.000013 });
  check("premium +0.05% leans long", a.lean === "long", `${a.lean} | ${a.detail}`);
  const b = readPositioning({ premium: -0.0069, fundingHourly: -0.00075 });
  check("premium −0.69% leans short", b.lean === "short", `${b.lean} | ${b.detail}`);
  const c = readPositioning({ premium: 0.0001, fundingHourly: 0.0000125 });
  check("premium inside the clamp is neutral", c.lean === "neutral", `${c.lean} | ${c.detail}`);
  const d = readPositioning({ premium: null, fundingHourly: null });
  check("no premium and no funding is neutral and says so", d.lean === "neutral" && /not connected/.test(d.detail), `${d.lean} | ${d.detail}`);
  // Premium is instantaneous, funding averaged: opposite signs must not
  // produce a lean that contradicts who the sentence says is paying.
  const e = readPositioning({ premium: 0.001, fundingHourly: -0.0001 });
  check("premium above, shorts paying: lean is neutral", e.lean === "neutral" && /Shorts are paying/.test(e.detail), `${e.lean} | ${e.detail}`);
  const f = readPositioning({ premium: -0.001, fundingHourly: 0.0001 });
  check("premium below, longs paying: lean is neutral", f.lean === "neutral" && /Longs are paying/.test(f.detail), `${f.lean} | ${f.detail}`);
  const g = readPositioning({ premium: null, fundingHourly: -1e-9 });
  check("funding that prints as 0.0000% is flat and does not lean", g.lean === "neutral" && g.detail === "Funding is flat." && !/0\.0000%/.test(g.detail), `${g.lean} | ${g.detail}`);
  const h = readPositioning({ premium: 0, fundingHourly: 0.0000125 });
  check("premium 0 is not worded as mark equal to oracle", !/in line with/.test(h.detail) && /impact bid and ask/.test(h.detail), `${h.lean} | ${h.detail}`);
}

// 10. The "already crossed" share counts only crossed mass.
{
  const flat = (v: number): Bar[] => walk(100, 100, 8).map((b) => ({ ...b, volume: v }));
  // A 1x-max market: an unlevered long has no liquidation price. Nothing was crossed.
  const oneX = buildLiquidationMap({ bars: flat(5), markPx: 100, openInterest: 10, maxLeverage: 1, marginTiers: [{ lowerBound: 0, maxLeverage: 1 }] });
  const crossedLine = oneX?.assumptions.find((a) => /already crossed/.test(a)) ?? "";
  const noLevelLine = oneX?.assumptions.find((a) => /no liquidation price/.test(a)) ?? "";
  check(
    "1x market: unlevered longs are reported as having no level, not as crossed",
    !!oneX && /0% of modelled longs and 0% of modelled shorts/.test(crossedLine) && /100% of modelled longs/.test(noLevelLine),
    `${crossedLine} | ${noLevelLine}`
  );
  // Traded only above price: every short level is far above, none crossed; longs partly crossed.
  const above = buildLiquidationMap(base(walk(61_500, 60_500), 59_000));
  const line = above?.assumptions.find((a) => /already crossed/.test(a)) ?? "";
  const kept = (side: "long" | "short") =>
    (above?.clusters ?? []).filter((c) => c.side === side).reduce((s, c) => s + c.usd, 0);
  const oi = above?.openInterestUsd ?? 1;
  const expected = `${Math.round((1 - kept("long") / oi) * 100)}% of modelled longs and ${Math.round((1 - kept("short") / oi) * 100)}% of modelled shorts`;
  check("crossed share matches the mass missing from the clusters", !!above && line.includes(expected), `${line} (expected ${expected})`);
}

// 11. One formatter, no "$1000K".
{
  const got = [999_938, 1_630_000, 99_960, 999.7, 626_000, 0].map(formatLiquidationUsd).join(" ");
  check("compact USD never prints $1000K / $1000", got === "$1.0M $1.6M $100K $1.0K $626K $0", got);
}

console.log(failed === 0 ? "\nAll liquidation checks passed." : `\n${failed} liquidation check(s) FAILED.`);
process.exit(failed === 0 ? 0 : 1);
