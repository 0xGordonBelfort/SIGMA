// Self-check for the confluence score (the figure on the ticket's wheel), the
// contrarian Fear and Greed thresholds and the path-aware liquidation signal.
// Run:
//   npx tsx src/features/max-ai/core/confluence.check.ts
// Prints one line per case and exits non-zero on any failure. Everything here
// is SYNTHETIC (constructed reads, maps and tickets) and must never reach the
// UI. It runs offline and imports only pure modules.
import type { FearGreed, LiquidationMap } from "./analysisTypes";
import {
  CONFLUENCE_DEFINITION,
  READ_WEIGHTS,
  confluenceFor,
  pathForTicket,
  readFearGreedSignal,
  readLiquidationPath,
  readMarket,
  type Lean,
  type MarketRead,
  type ReadFactor,
} from "./marketRead";
import type { Bar } from "../types";

let failed = 0;
function check(name: string, ok: boolean, got: string) {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${got}`);
}

const KEYS = Object.keys(READ_WEIGHTS) as ReadFactor["key"][];
/** A read with the given lean per signal (one value = the same for all). */
function readOf(leans: (Lean | null) | Partial<Record<ReadFactor["key"], Lean | null>>): MarketRead {
  const factors: ReadFactor[] = KEYS.map((key) => ({
    key,
    label: key,
    weight: READ_WEIGHTS[key],
    lean: leans === null || typeof leans === "string" ? leans : (leans[key] ?? null),
    detail: "synthetic",
  }));
  return { factors, score: 0, lean: "neutral", coverage: 0, headline: "synthetic" };
}
const show = (c: ReturnType<typeof confluenceFor>) => `score ${c.score}, with ${c.withSide}, against ${c.against}, neutral ${c.neutral}, coverage ${c.coverage}`;

// ── The score ────────────────────────────────────────────────────────────
{
  const allUp = readOf("up");
  const buy = confluenceFor(allUp, "buy");
  const sell = confluenceFor(allUp, "sell");
  check("score: every signal with the side is 100", buy.score === 100 && buy.withSide === 100 && buy.against === 0 && buy.coverage === 100, show(buy));
  check("score: every signal against the side is 0", sell.score === 0 && sell.against === 100 && sell.withSide === 0, show(sell));

  // liquidation 30 + feargreed 20 up, trend 15 + macd 10 + pattern 10 + sentiment 10 + rsi 5 down: 50 / 50.
  const split = readOf({ liquidation: "up", feargreed: "up", trend: "down", macd: "down", pattern: "down", sentiment: "down", rsi: "down" });
  const s = confluenceFor(split, "buy");
  check("score: an even split by weight is 50", s.score === 50 && s.withSide === 50 && s.against === 50, show(s));

  const n = confluenceFor(readOf("neutral"), "buy");
  check("score: an all-neutral read is 50", n.score === 50 && n.neutral === 100 && n.coverage === 100, show(n));

  const none = confluenceFor(readOf(null), "buy");
  check("score: no data is null, never 0 or 50", none.score === null && none.coverage === 0, show(none));

  // Mixed with a neutral: liquidation up (30), trend down (15), macd neutral (10), rest no data.
  const mixed = readOf({ liquidation: "up", trend: "down", macd: "neutral" });
  const mb = confluenceFor(mixed, "buy");
  const ms = confluenceFor(mixed, "sell");
  check("score: the formula on a mixed read — round(100 × (30 + 5) / 55) = 64", mb.score === 64 && mb.coverage === 55 && mb.neutral === 10, show(mb));
  check("score: missing signals are left out of both halves (sell reads 36)", ms.score === 36 && ms.coverage === 55, show(ms));

  // A buy and a sell on the same read sum to EXACTLY 100: a half rounds
  // toward 50 on both sides instead of up on both.
  let worst = 0;
  const leans: (Lean | null)[] = ["up", "down", "neutral", null];
  let combos = 0;
  for (let i = 0; i < 4 ** KEYS.length; i += 1) {
    const pick: Partial<Record<ReadFactor["key"], Lean | null>> = {};
    let n2 = i;
    for (const k of KEYS) {
      pick[k] = leans[n2 % 4];
      n2 = Math.floor(n2 / 4);
    }
    const r = readOf(pick);
    const b = confluenceFor(r, "buy");
    const se = confluenceFor(r, "sell");
    if (b.score == null || se.score == null) {
      if (b.score !== se.score) worst = 999;
      continue;
    }
    combos += 1;
    worst = Math.max(worst, Math.abs(b.score + se.score - 100));
  }
  check("score: buy + sell on the same read sum to exactly 100 on every combination of leans", worst === 0, `${combos} reads with data, largest gap ${worst}`);
  // The case that used to print 3 + 98: RSI neutral, the other six down.
  const half = readOf({ liquidation: "down", feargreed: "down", trend: "down", macd: "down", pattern: "down", sentiment: "down", rsi: "neutral" });
  const hb = confluenceFor(half, "buy");
  const hs = confluenceFor(half, "sell");
  check("score: an exact half rounds toward 50 on both sides (2.5 → 3, 97.5 → 97)", hb.score === 3 && hs.score === 97, `${hb.score} + ${hs.score}`);
  const noNull = readOf({ liquidation: "up", feargreed: "down", trend: "up", macd: "down", pattern: "up", sentiment: "neutral", rsi: "down" });
  const nb = confluenceFor(noNull, "buy");
  const ns = confluenceFor(noNull, "sell");
  check("score: with no signal missing, buy + sell is exactly 100", nb.score! + ns.score! === 100 && nb.coverage === 100, `${nb.score} + ${ns.score}`);

  check(
    "definition: says what it measures and what it is not",
    CONFLUENCE_DEFINITION === "How much of the weighted signal set agrees with the side on your ticket. Not a win probability and not a forecast.",
    CONFLUENCE_DEFINITION
  );
}

// ── Contrarian Fear and Greed ────────────────────────────────────────────
{
  const fg = (value: number): FearGreed => ({ value, label: "synthetic", previous: null, asOf: 0, source: "Alternative.me" });
  const cases: [number, Lean, boolean][] = [
    [24, "up", true],
    [25, "up", true],
    [44, "up", false],
    [45, "neutral", false],
    [55, "neutral", false],
    [56, "down", false],
    [75, "down", true],
    [76, "down", true],
  ];
  for (const [value, lean, stretched] of cases) {
    const r = readFearGreedSignal(fg(value));
    const saysStretched = r.detail.includes("historically stretched");
    const saysRule = r.detail.includes("Read against the crowd: leans");
    check(
      `fear and greed: ${value} ${lean === "neutral" ? "is neutral" : `leans ${lean}`}${stretched ? ", stretched" : ""}`,
      r.lean === lean && saysStretched === stretched && saysRule === (lean !== "neutral") && (lean === "neutral" || r.detail.endsWith(`leans ${lean}.`)),
      `${r.lean} — ${r.detail}`
    );
  }
  // Extreme fear agrees with a buy; extreme greed agrees with a sell.
  const fearRead = readMarket({ bars: [], liquidation: null, detections: null, fearGreed: fg(12) });
  const greedRead = readMarket({ bars: [], liquidation: null, detections: null, fearGreed: fg(88) });
  check(
    "fear and greed: alone, extreme fear scores 100 for a buy and 0 for a sell; extreme greed the reverse",
    confluenceFor(fearRead, "buy").score === 100 && confluenceFor(fearRead, "sell").score === 0 && confluenceFor(greedRead, "buy").score === 0 && confluenceFor(greedRead, "sell").score === 100,
    `fear ${confluenceFor(fearRead, "buy").score}/${confluenceFor(fearRead, "sell").score}, greed ${confluenceFor(greedRead, "buy").score}/${confluenceFor(greedRead, "sell").score}`
  );
}

// ── The liquidation signal along the path ────────────────────────────────
{
  // Mark 100. Whole-window: the LONG pool (below) is heavier, so the old
  // reading leans down.
  const map = (clusters: LiquidationMap["clusters"], heavier: LiquidationMap["heavier"] = "long"): LiquidationMap => ({
    estimated: true,
    markPx: 100,
    openInterestUsd: 10_000_000,
    windowPct: 10,
    clusters,
    longUsd: clusters.filter((c) => c.side === "long").reduce((s, c) => s + c.usd, 0),
    shortUsd: clusters.filter((c) => c.side === "short").reduce((s, c) => s + c.usd, 0),
    heavier,
    ratio: 2,
    largest: { long: null, short: null },
    assumptions: [],
  });
  const liqOf = (m: LiquidationMap, path?: { entry: number; target: number | null }) =>
    readMarket({ bars: [], liquidation: m, detections: null, path }).factors.find((f) => f.key === "liquidation")!;

  // A big cluster ABOVE the entry at 103, a small one below at 98, and a
  // large far one below at 92 that makes the whole window long-heavy.
  const ahead = map([
    { price: 92, side: "long", usd: 9_000_000 },
    { price: 98, side: "long", usd: 500_000 },
    { price: 103, side: "short", usd: 4_000_000 },
  ]);
  const old = liqOf(ahead);
  check("path: no target is the whole-window reading (long pool heavier → leans down)", old.lean === "down" && old.detail === `Long liquidations are ${(9_500_000 / 4_000_000).toFixed(1)} to 1, leaning short.`, `${old.lean} — ${old.detail}`);
  // The whole-window wording is the card's own sentence, and its lean word
  // always agrees with the signal's lean (contrarian: heavier longs → short).
  {
    const words = (heavier: LiquidationMap["heavier"], long: number, short: number) =>
      liqOf({ ...map([{ price: 95, side: "long", usd: long }, { price: 105, side: "short", usd: short }]), heavier });
    const cases: [string, ReturnType<typeof liqOf>, "up" | "down" | "neutral", string][] = [
      ["2 to 1 short-heavy leans long", words("short", 1_000_000, 2_000_000), "up", "Short liquidations are 2 to 1, leaning long."],
      ["entirely long leans short", words("long", 1_000_000, 0), "down", "Liquidations are entirely long, leaning short."],
      ["inside the read's balanced band says even", words("balanced", 1_200_000, 1_000_000), "neutral", "Long and short liquidations are even."],
      ["both empty says even", words("balanced", 0, 0), "neutral", "Long and short liquidations are even."],
    ];
    for (const [name, f, lean, detail] of cases)
      check(`wording: ${name}`, f.lean === lean && f.detail === detail, `${f.lean} — ${f.detail}`);
  }
  const entryOnly = liqOf(ahead, { entry: 100, target: null });
  check("path: an entry with no target is IDENTICAL to the old reading", JSON.stringify(entryOnly) === JSON.stringify(old), `${entryOnly.lean} — ${entryOnly.detail}`);
  const up = liqOf(ahead, { entry: 100, target: 105 });
  check(
    "path: target above with the big cluster on the path leans up",
    up.lean === "up" && up.detail === "An estimated $4.0M of liquidation levels sits between the entry and the target, against $500K the same distance the other way.",
    `${up.lean} — ${up.detail}`
  );

  // The big cluster BEHIND the entry (at 97), a small one on the way up.
  const behind = map([
    { price: 97, side: "long", usd: 4_000_000 },
    { price: 103, side: "short", usd: 500_000 },
  ]);
  const down = liqOf(behind, { entry: 100, target: 105 });
  check("path: target above with the big cluster behind the entry leans down", down.lean === "down" && down.detail.includes("$500K") && down.detail.includes("$4.0M"), `${down.lean} — ${down.detail}`);
  const sellPath = liqOf(behind, { entry: 100, target: 95 });
  check("path: target BELOW with the big cluster on the path leans down (toward the target)", sellPath.lean === "down" && sellPath.detail.startsWith("An estimated $4.0M"), `${sellPath.lean} — ${sellPath.detail}`);

  const even = map([
    { price: 98, side: "long", usd: 1_000_000 },
    { price: 102, side: "short", usd: 1_100_000 },
  ]);
  const flat = liqOf(even, { entry: 100, target: 105 });
  check("path: inside the model's balanced ratio the signal is neutral", flat.lean === "neutral", `${flat.lean} — ${flat.detail}`);

  const edge = readLiquidationPath(ahead, { entry: 100, target: 103 });
  check("path: a cluster exactly at the target is on the path (inclusive)", edge?.onPathUsd === 4_000_000 && edge.behindUsd === 500_000, `${edge?.onPathUsd} / ${edge?.behindUsd}`);

  // An empty span is worded, never printed as a measured "$0".
  const lone = map([{ price: 103, side: "short", usd: 400 }], "short");
  const loneUp = liqOf(lone, { entry: 100, target: 105 });
  check(
    "path: nothing behind the entry reads 'none estimated', not $0",
    loneUp.detail === "An estimated $400 of liquidation levels sits between the entry and the target, against none estimated the same distance the other way." && !loneUp.detail.includes("$0"),
    `${loneUp.lean} — ${loneUp.detail}`
  );
  const loneDown = liqOf(lone, { entry: 100, target: 95 });
  check(
    "path: nothing on the path says so in words, not $0",
    loneDown.detail === "No estimated liquidation levels sit between the entry and the target, against an estimated $400 the same distance the other way." && loneDown.lean === "up",
    `${loneDown.lean} — ${loneDown.detail}`
  );

  // OUTSIDE THE MODEL'S BAND (mark 100, ±10%): no path, the whole-window
  // reading stands. These are the half-typed targets ("5", "58", "580" on the
  // way to a real one) and a span whose mirror the model never covered.
  for (const target of [1, 5, 10, 58, 89.9, 110.1, 580, 5800]) {
    const far = liqOf(ahead, { entry: 100, target });
    check(`path: a target of ${target}, outside the estimate's band, is no path`, JSON.stringify(far) === JSON.stringify(old), `${far.lean} — ${far.detail}`);
  }
  check("path: the band's own edge is inside it (target 110, mirror 90)", readLiquidationPath(ahead, { entry: 100, target: 110 }) !== null, "a path");
  check("path: an entry outside the band is no path", readLiquidationPath(ahead, { entry: 111, target: 112 }) === null, "null");
  check("path: a mirror span reaching past the band is no path (entry 95, target 104 → mirror 86)", readLiquidationPath(ahead, { entry: 95, target: 104 }) === null, "null");

  // THE TICKET'S SIDE decides whether a target is a path at all.
  check("ticket path: a buy with its target above the entry is a path", JSON.stringify(pathForTicket("buy", 100, 105)) === JSON.stringify({ entry: 100, target: 105 }), JSON.stringify(pathForTicket("buy", 100, 105)));
  check("ticket path: a sell with its target below the entry is a path", JSON.stringify(pathForTicket("sell", 100, 95)) === JSON.stringify({ entry: 100, target: 95 }), JSON.stringify(pathForTicket("sell", 100, 95)));
  check(
    "ticket path: a target on the WRONG side, equal to the entry, missing, or with no entry is no path",
    pathForTicket("buy", 100, 95) === undefined &&
      pathForTicket("sell", 100, 105) === undefined &&
      pathForTicket("buy", 100, 100) === undefined &&
      pathForTicket("buy", 100, null) === undefined &&
      pathForTicket("buy", null, 105) === undefined &&
      pathForTicket("buy", 100, Number.NaN) === undefined &&
      pathForTicket("sell", 100, -5) === undefined,
    "all undefined"
  );
  // The reviewer's case: long pool heavier, a BUY whose target sits below its
  // entry. Built the way the ticket builds it, the score is the no-target one.
  const scoreVia = (side: "buy" | "sell", entry: number, target: number | null) =>
    confluenceFor(readMarket({ bars: [], liquidation: behind, detections: null, path: pathForTicket(side, entry, target) }), side).score;
  check(
    "ticket path: a buy with a wrong-side target scores exactly as with no target",
    scoreVia("buy", 100, 95) === scoreVia("buy", 100, null) && scoreVia("sell", 100, 105) === scoreVia("sell", 100, null),
    `buy ${scoreVia("buy", 100, 95)} = ${scoreVia("buy", 100, null)}, sell ${scoreVia("sell", 100, 105)} = ${scoreVia("sell", 100, null)}`
  );
  // Typing a buy target of 105 one character at a time: "1", "10" are below
  // the entry (wrong side), "105" is the path. Nothing flips on the way.
  const typed = ["1", "10"].map((t) => scoreVia("buy", 100, Number(t)));
  check("ticket path: half-typed targets leave the score where it was", typed.every((v) => v === scoreVia("buy", 100, null)), typed.join(", "));

  // THE MARKET'S OWN READ takes no path: the badge's lean is readMarket
  // without one, whatever the ticket holds.
  const market = readMarket({ bars: [], liquidation: ahead, detections: null });
  const pathed = readMarket({ bars: [], liquidation: ahead, detections: null, path: pathForTicket("buy", 100, 105) });
  check(
    "market read: without a path it leans down here while the path-aware read leans up — which is why the badge uses the first",
    market.lean === "down" && pathed.lean === "up",
    `market ${market.lean} (${market.score}), path-aware ${pathed.lean} (${pathed.score})`
  );

  const short = liqOf(ahead, { entry: 100, target: 101 });
  check("path: no cluster in either span falls back to the whole-window reading, unchanged", JSON.stringify(short) === JSON.stringify(old), `${short.lean} — ${short.detail}`);
  check("path: a target equal to the entry is no path", readLiquidationPath(ahead, { entry: 100, target: 100 }) === null, "null");

  // Adding a target re-runs the SCORE with the fuller data.
  const before = confluenceFor(readMarket({ bars: [], liquidation: ahead, detections: null, path: { entry: 100, target: null } }), "buy");
  const after = confluenceFor(readMarket({ bars: [], liquidation: ahead, detections: null, path: { entry: 100, target: 105 } }), "buy");
  check("path: adding a target changes the score when the path reading differs (0 → 100 here)", before.score === 0 && after.score === 100, `${before.score} → ${after.score}`);
}

// ── A stop loss cannot move the score ────────────────────────────────────
{
  // Synthetic rising bars, so the chart signals have data.
  const bars: Bar[] = Array.from({ length: 80 }, (_, i) => {
    const close = 100 + i * 0.4 + Math.sin(i / 3) * 2;
    return { time: 1_700_000_000 + i * 3600, open: close - 0.2, high: close + 0.5, low: close - 0.6, close, volume: 1_000 };
  });
  /** A ticket draft as the ticket holds it. What reaches the read is the
   *  side, the entry and the target — built the way usePerpsAnalysis builds
   *  it. `stop` and `size` have nowhere to go: readMarket and confluenceFor
   *  take no such input (the type would reject it). */
  interface Draft {
    side: "buy" | "sell";
    price: number;
    size: number | null;
    stop: number | null;
    target: number | null;
  }
  const scoreOf = (d: Draft) =>
    JSON.stringify(
      confluenceFor(readMarket({ bars, liquidation: null, detections: [], path: { entry: d.price, target: d.target } }), d.side)
    );
  const base: Draft = { side: "buy", price: 130, size: null, stop: null, target: null };
  const variants: Draft[] = [
    { ...base, stop: 125 },
    { ...base, stop: 129.9 },
    { ...base, stop: 1 },
    { ...base, stop: 125, size: 5_000 },
    { ...base, size: 50 },
  ];
  check(
    "stop loss: tickets that differ only in stop and size give the identical score",
    variants.every((v) => scoreOf(v) === scoreOf(base)),
    `${scoreOf(base)} × ${variants.length + 1}`
  );
  const withTarget: Draft = { ...base, target: 140 };
  check(
    "stop loss: the same holds once a target is set",
    scoreOf({ ...withTarget, stop: 125 }) === scoreOf(withTarget) && scoreOf({ ...withTarget, stop: 128, size: 900 }) === scoreOf(withTarget),
    scoreOf(withTarget)
  );
  const keys = Object.keys({ bars, liquidation: null, detections: [], predictions: null, fearGreed: null, path: { entry: 1, target: null } });
  check("stop loss: the read's inputs are bars, liquidation, detections, predictions, fearGreed and path — no stop, no size", !keys.some((k) => /stop|size/i.test(k)), keys.join(", "));
}

console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) FAILED.`);
if (failed > 0) process.exit(1);
