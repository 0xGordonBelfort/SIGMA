// What the chart draws once the Confidence score has run (founder,
// 2026-11-28): liquidity sweep order blocks as rectangles, head and
// shoulders (and cup and handle) as connected lines, double tops and bottoms
// as horizontal markers, and the Fibonacci levels as horizontal lines; and
// (2026-11-29, the overlays menu's "Levels") the higher-timeframe support
// and resistance the score reads, as two horizontal lines. Pure:
// the detectors' results in, chart-agnostic shapes out (types.ts
// ConfidenceOverlay); the chart's overlay layer maps them to pixels.
import type { Detection } from "../types";
import { KIND_LABEL } from "../copy";
import { HTF_LABEL } from "./timeframes";
import type { ConfidenceOverlay, FibRead, LevelsRead, LsobZone } from "./types";

export function buildOverlays(input: {
  detections: Detection[] | null;
  lsobs: LsobZone[];
  fib: FibRead | null;
  /** The score's higher-timeframe support and resistance. */
  levels?: LevelsRead | null;
}): ConfidenceOverlay[] {
  const out: ConfidenceOverlay[] = [];
  const lv = input.levels;
  if (lv && (lv.support || lv.resistance)) {
    out.push({
      kind: "levels",
      id: `levels-${lv.tf}`,
      tf: HTF_LABEL[lv.tf],
      support: lv.support?.price ?? null,
      resistance: lv.resistance?.price ?? null,
    });
  }
  for (const z of input.lsobs) {
    out.push({
      kind: "lsob",
      id: z.id,
      bias: z.bias,
      fromTime: z.time,
      low: z.low,
      high: z.high,
      stop: z.stop,
      state: z.state,
      label: `LSOB ${z.bias === "bullish" ? "bull" : "bear"}${z.state === "triggered" ? " · retest" : ""}`,
    });
  }
  for (const d of input.detections ?? []) {
    if (d.outline.length === 0) continue;
    const forming = (d as { state?: string }).state === "forming";
    const label = `${KIND_LABEL[d.kind]}${forming ? " · forming" : ""}`;
    if (d.kind === "double-top" || d.kind === "double-bottom") {
      // outline[0] = [first peak, valley, second peak]; outline[1] = the
      // neckline from the valley to the pattern's end.
      const [shape, neck] = d.outline;
      const p1 = shape?.[0];
      const p2 = shape?.[2];
      const n0 = neck?.[0];
      const n1 = neck?.[neck.length - 1];
      if (!p1 || !p2 || !n0 || !n1) continue;
      out.push({
        kind: "markers",
        id: d.id,
        bias: d.bias,
        label,
        marks: [
          { price: (p1.price + p2.price) / 2, fromTime: p1.time, toTime: Math.max(p2.time, d.toTime), label: d.kind === "double-top" ? "Tops" : "Bottoms" },
          { price: n0.price, fromTime: n0.time, toTime: n1.time, label: "Neckline" },
        ],
      });
      continue;
    }
    out.push({ kind: "lines", id: d.id, bias: d.bias, label, lines: d.outline });
  }
  if (input.fib) {
    const f = input.fib;
    out.push({
      kind: "fib",
      id: `fib-${f.from.time}-${f.to.time}`,
      direction: f.direction,
      fromTime: f.from.time,
      levels: f.levels.map((l) => ({ ratio: l.ratio, price: l.price, inZone: f.zone.ratios.includes(l.ratio) })),
      zoneLabel: f.zone.ratios.length === 1 ? `Entry ${f.zone.ratios[0]}` : `Entry ${f.zone.ratios[0]}–${f.zone.ratios[f.zone.ratios.length - 1]}`,
    });
  }
  return out;
}
