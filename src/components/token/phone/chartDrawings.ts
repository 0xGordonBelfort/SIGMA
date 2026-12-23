// What a reader can draw on the phone token chart, and the geometry of it.
// Pure: no React, no storage. chartDrawings.check.ts runs it.
//
// The six tools are the founder's reference "Drawings" sheet (2026-12-23),
// in its order and its words: Custom drawing, Horizontal line, Trend line,
// Fibonacci retracement, Rectangle, Trend channel.
//
// A DRAWING LIVES IN THE CHART'S OWN TERMS, not in pixels: each of its points
// is a moment and a value (`t` in milliseconds, `v` in the chart's dollars).
// So a line drawn on the 1H chart is the same line on 4H and ALL, on a phone
// held either way, and after the page is closed and opened again.

export type DrawingKind = "custom" | "hline" | "trend" | "fib" | "rect" | "channel";

export interface DrawPoint {
  t: number;
  v: number;
}

export interface Drawing {
  id: string;
  kind: DrawingKind;
  pts: DrawPoint[];
}

/** The sheet's rows. `taps` is how many places on the chart a tool takes;
 *  a custom drawing is drawn with the finger down, not tapped. */
export const DRAWING_TOOLS: readonly { kind: DrawingKind; label: string; taps: number | null }[] = [
  { kind: "custom", label: "Custom drawing", taps: null },
  { kind: "hline", label: "Horizontal line", taps: 1 },
  { kind: "trend", label: "Trend line", taps: 2 },
  { kind: "fib", label: "Fibonacci retracement", taps: 2 },
  { kind: "rect", label: "Rectangle", taps: 2 },
  { kind: "channel", label: "Trend channel", taps: 3 },
];

export const toolOf = (kind: DrawingKind) => DRAWING_TOOLS.find((t) => t.kind === kind) ?? DRAWING_TOOLS[0];

/** The retracement's levels, as fractions of the move from its first point
 *  to its second. */
export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;

/** A level's value: 0 is the second point, 1 the first (a retracement is
 *  measured back from where the move ended). */
export function fibValue(a: DrawPoint, b: DrawPoint, level: number): number {
  return b.v + (a.v - b.v) * level;
}

export interface Pt {
  x: number;
  y: number;
}

/** Distance from `p` to the segment a–b, in the same units. */
export function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const u = len === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len));
  return Math.hypot(p.x - (a.x + u * dx), p.y - (a.y + u * dy));
}

/** The line segments a drawing is made of on screen, given how the chart
 *  places a point (`at`) and how wide it is. What is drawn and what a tap is
 *  measured against are the same list. */
export function drawingSegments(d: Drawing, at: (p: DrawPoint) => Pt, width: number): [Pt, Pt][] {
  const p = d.pts.map(at);
  if (p.length === 0) return [];
  switch (d.kind) {
    case "hline":
      return [[{ x: 0, y: p[0].y }, { x: width, y: p[0].y }]];
    case "trend":
      return p.length >= 2 ? [[p[0], p[1]]] : [];
    case "rect": {
      if (p.length < 2) return [];
      const [a, b] = p;
      const c1 = { x: b.x, y: a.y };
      const c2 = { x: a.x, y: b.y };
      return [
        [a, c1],
        [c1, b],
        [b, c2],
        [c2, a],
      ];
    }
    case "channel": {
      if (p.length < 2) return [];
      const base: [Pt, Pt][] = [[p[0], p[1]]];
      if (p.length < 3) return base;
      // The second rail runs through the third point, parallel to the first.
      const dx = p[1].x - p[0].x;
      const dy = p[1].y - p[0].y;
      const slope = dx === 0 ? 0 : dy / dx;
      const offset = p[2].y - (p[0].y + slope * (p[2].x - p[0].x));
      return [...base, [{ x: p[0].x, y: p[0].y + offset }, { x: p[1].x, y: p[1].y + offset }]];
    }
    case "fib": {
      if (d.pts.length < 2) return [];
      const left = Math.min(p[0].x, p[1].x);
      return FIB_LEVELS.map((level) => {
        const y = at({ t: d.pts[0].t, v: fibValue(d.pts[0], d.pts[1], level) }).y;
        return [{ x: left, y }, { x: width, y }] as [Pt, Pt];
      });
    }
    case "custom": {
      const out: [Pt, Pt][] = [];
      for (let i = 1; i < p.length; i += 1) out.push([p[i - 1], p[i]]);
      return out;
    }
  }
}

/** The drawing nearest a tap, if one is within reach. The last drawn wins a
 *  tie, being the one on top. */
export function drawingAt(
  drawings: readonly Drawing[],
  tap: Pt,
  at: (p: DrawPoint) => Pt,
  width: number,
  reach = 14
): string | null {
  let best: { id: string; d: number } | null = null;
  for (const d of drawings) {
    for (const [a, b] of drawingSegments(d, at, width)) {
      const dist = distToSegment(tap, a, b);
      if (dist <= reach && (best == null || dist <= best.d)) best = { id: d.id, d: dist };
    }
  }
  return best?.id ?? null;
}

/** Keep what is well-formed out of something read back from storage. */
export function parseDrawings(raw: unknown): Drawing[] {
  if (!Array.isArray(raw)) return [];
  const kinds = new Set<string>(DRAWING_TOOLS.map((t) => t.kind));
  const out: Drawing[] = [];
  for (const item of raw) {
    const d = item as Partial<Drawing> | null;
    if (!d || typeof d.id !== "string" || typeof d.kind !== "string" || !kinds.has(d.kind) || !Array.isArray(d.pts)) continue;
    const pts = d.pts.filter(
      (p): p is DrawPoint => !!p && Number.isFinite((p as DrawPoint).t) && Number.isFinite((p as DrawPoint).v)
    );
    const need = toolOf(d.kind as DrawingKind).taps ?? 2;
    if (pts.length < need) continue;
    out.push({ id: d.id, kind: d.kind as DrawingKind, pts: pts.slice(0, 400) });
  }
  return out.slice(-60);
}
