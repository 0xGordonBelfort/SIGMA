"use client";
// The detection overlay — one SVG laid over any chart. It knows nothing about
// the chart library: every coordinate comes from the ChartAdapter. Renders
// nothing when Max AI is off.
import { useEffect, useId, useReducer } from "react";
import type { ChartAdapter, Detection } from "../types";
import { COPY, KIND_LABEL } from "../copy";
import { COLOR, biasColor } from "../tokens";
import { fmtConfidence } from "../format";
import { useMaxAi } from "./MaxAiProvider";

export function OverlayLayer({
  adapter,
  compact = false,
}: {
  adapter: ChartAdapter | null;
  /** Widget size: smaller labels, zone captions dropped. */
  compact?: boolean;
}) {
  const { enabled, status, detections, selectedId, select } = useMaxAi();
  const [, bump] = useReducer((x: number) => x + 1, 0);
  const clipId = useId();

  useEffect(() => {
    if (!adapter) return;
    bump();
    // Charts lay out on the next frame (a fit-to-content right after new data
    // has no coordinates yet), so read again once they have.
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      bump();
      raf2 = requestAnimationFrame(bump);
    });
    const off = adapter.subscribe(bump);
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      off();
    };
  }, [adapter, detections]);

  if (!enabled || !adapter || status !== "ready") return null;
  const plotW = adapter.plotWidth?.() ?? null;
  const fs = compact ? 9 : 10;
  const labels = placeLabels(detections, adapter, fs, plotW);

  return (
    <svg
      className="pointer-events-none absolute inset-0 z-[5] h-full w-full animate-sigma-overlay-in"
      aria-hidden={false}
      role="group"
      aria-label="Maxx AI detections"
    >
      <defs>
        <clipPath id={clipId}>
          <rect x={0} y={0} width={plotW ?? "100%"} height="100%" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        {detections.map((d) =>
          !labels[d.id] ? null : (
          <DetectionShape
            key={d.id}
            d={d}
            adapter={adapter}
            active={d.id === selectedId}
            fs={fs}
            compact={compact}
            label={labels[d.id]}
            onSelect={() => select(d.id)}
          />
          )
        )}
      </g>
    </svg>
  );
}

interface LabelBox {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One label per detection, above its outline (or under the host chart's
 *  legend row for a sentiment span), kept inside the plot and nudged down
 *  until it clears the labels already placed. */
function placeLabels(
  detections: Detection[],
  adapter: ChartAdapter,
  fs: number,
  plotW: number | null
): Record<string, LabelBox> {
  const out: Record<string, LabelBox> = {};
  const placed: LabelBox[] = [];
  const TOP = 30;
  for (const d of detections) {
    const x0 = adapter.timeToX(d.fromTime);
    if (x0 == null) continue;
    let top = Infinity;
    for (const line of d.outline)
      for (const p of line) {
        const y = adapter.priceToY(p.price);
        if (y != null) top = Math.min(top, y);
      }
    // "fit" names the figure: how closely the candles match the rules, not
    // a probability.
    const text = `${KIND_LABEL[d.kind]} · fit ${fmtConfidence(d.confidence)}`;
    const w = text.length * fs * 0.62 + 22;
    const h = fs + 10;
    const x = Math.max(4, Math.min(x0, (plotW ?? Infinity) - w - 4));
    let y = Number.isFinite(top) ? Math.max(TOP, top - h - 6) : TOP;
    for (let guard = 0; guard < 6; guard++) {
      const hit = placed.find(
        (b) => x < b.x + b.w + 4 && b.x < x + w + 4 && y < b.y + b.h + 3 && b.y < y + h + 3
      );
      if (!hit) break;
      y = hit.y + hit.h + 4;
    }
    const box = { text, x, y, w, h };
    placed.push(box);
    out[d.id] = box;
  }
  return out;
}

function DetectionShape({
  d,
  adapter,
  active,
  fs,
  compact,
  label,
  onSelect,
}: {
  label: LabelBox;
  d: Detection;
  adapter: ChartAdapter;
  active: boolean;
  fs: number;
  compact: boolean;
  onSelect: () => void;
}) {
  const color = biasColor(d.bias);
  const x0 = adapter.timeToX(d.fromTime);
  const x1 = adapter.timeToX(d.toTime);
  if (x0 == null || x1 == null) return null;

  const lines = d.outline
    .map((line) =>
      line
        .map((p) => {
          const x = adapter.timeToX(p.time);
          const y = adapter.priceToY(p.price);
          return x == null || y == null ? null : `${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .filter(Boolean)
        .join(" ")
    )
    .filter((s) => s.includes(" "));

  const isSpan = d.outline.length === 0;
  const { text, x: lx, y: ly, w: labelW, h: labelH } = label;

  return (
    <g opacity={active ? 1 : 0.55}>
      {isSpan && (
        <rect
          x={x0}
          y={0}
          width={Math.max(0, x1 - x0)}
          height="100%"
          fill={color}
          opacity={active ? 0.07 : 0.04}
        />
      )}
      {active &&
        d.zones.map((z) => {
          const zx0 = adapter.timeToX(z.fromTime);
          const zx1 = adapter.timeToX(z.toTime);
          const yHi = adapter.priceToY(z.high);
          const yLo = adapter.priceToY(z.low);
          if (zx0 == null || zx1 == null || yHi == null || yLo == null) return null;
          // A zone the host chart's price axis does not reach is left out
          // rather than drawn as a clipped sliver at the edge.
          if (yHi < 0) return null;
          const zc = z.role === "entry" ? color : COLOR.soft;
          const h = Math.max(2, yLo - yHi);
          return (
            <g key={z.role}>
              <rect
                x={zx0}
                y={yHi}
                width={Math.max(0, zx1 - zx0)}
                height={h}
                fill={zc}
                opacity={0.12}
              />
              <rect
                x={zx0}
                y={yHi}
                width={Math.max(0, zx1 - zx0)}
                height={h}
                fill="none"
                stroke={zc}
                strokeOpacity={0.55}
                strokeDasharray="4 3"
                strokeWidth={1}
              />
              {!compact && (
                <text
                  x={zx0 + 6}
                  y={yHi + Math.min(h - 3, 11)}
                  fontSize={9}
                  fontWeight={700}
                  fill={zc}
                  style={{ textTransform: "uppercase", letterSpacing: "0.06em" }}
                >
                  {z.role === "entry" ? COPY.entryZone : COPY.exitZone}
                </text>
              )}
            </g>
          );
        })}
      {lines.map((pts, i) => (
        <polyline
          key={i}
          points={pts}
          fill="none"
          stroke={color}
          strokeWidth={active ? 1.75 : 1.25}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      ))}
      <g
        transform={`translate(${lx},${ly})`}
        className="pointer-events-auto cursor-pointer"
        onClick={onSelect}
        role="button"
        aria-label={`${text}. ${COPY.disclaimer}`}
      >
        <rect
          width={labelW}
          height={labelH}
          rx={4}
          fill={COLOR.card}
          stroke={active ? color : COLOR.border}
          strokeOpacity={active ? 0.7 : 1}
        />
        <circle cx={9} cy={labelH / 2} r={3} fill={color} />
        <text
          x={17}
          y={labelH / 2 + fs * 0.36}
          fontSize={fs}
          fontWeight={800}
          fill="#fff"
          style={{ textTransform: "uppercase", letterSpacing: "0.05em" }}
        >
          {text}
        </text>
      </g>
    </g>
  );
}
