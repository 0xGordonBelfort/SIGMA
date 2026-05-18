"use client";

// CryptoMicroLiveChart — animated "live" orange-glow line chart used
// in the right-rail crypto micro panel. Client-side random walk
// drives the visual because the real Pyth/Coinbase price feed
// worker hasn't shipped yet (slice 2F deferred). Once the feed is
// in, swap the `useSimulatedTick()` hook for one that reads from
// the worker's broadcast — the rest of this component stays.
//
// Visual (Polymarket-style):
//   - 30-point window scrolling right-to-left
//   - SVG path with orange glow filter (matches the Polymarket
//     crypto-micro reference; the earlier emerald palette read as
//     Christmas next to the rest of the dark chrome)
//   - Tiny pulsing dot at the rightmost point — same idiom as
//     the multi-line PredictionPriceChart's outcome dots
//   - Re-rendered on a 1.5s tick so the line feels alive without
//     burning the main thread
//
// Deterministic seed by asset so SOL and BTC have different but
// stable initial shapes when the user toggles between them.

import { useEffect, useMemo, useRef, useState } from "react";

const POINT_COUNT = 32;
const TICK_MS = 1500;
const VIEW_W = 240;
const VIEW_H = 56;

export interface CryptoMicroLiveChartProps {
  /** "SOL" or "BTC" — drives the seed + the simulated drift. */
  asset: "SOL" | "BTC";
  /** When true, the chart is paused (e.g. the panel is collapsed). */
  paused?: boolean;
}

export function CryptoMicroLiveChart({
  asset,
  paused = false,
}: CryptoMicroLiveChartProps) {
  // Seed the initial random walk from the asset name so SOL and
  // BTC look different across the toggle. Walk seed is fresh on
  // each asset switch so the line doesn't snap mid-render.
  const initial = useMemo(() => {
    let s = 0;
    for (let i = 0; i < asset.length; i++) {
      s = (s * 31 + asset.charCodeAt(i)) >>> 0;
    }
    const rand = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 0x100000000;
    };
    let y = VIEW_H * 0.55;
    const out: number[] = [];
    for (let i = 0; i < POINT_COUNT; i++) {
      y += (rand() - 0.48) * (VIEW_H * 0.08);
      y = Math.max(VIEW_H * 0.15, Math.min(VIEW_H * 0.85, y));
      out.push(y);
    }
    return out;
  }, [asset]);

  const [points, setPoints] = useState<number[]>(initial);
  // Reset on asset change so the freshly-toggled panel doesn't show
  // the previous asset's walk for one tick.
  useEffect(() => {
    setPoints(initial);
  }, [initial]);

  // Tick driver — scrolls the window one point left every TICK_MS.
  // We use a single setInterval per mounted instance; the ref guard
  // skips the next tick if the panel is paused (e.g. modal opened
  // above it) so we don't spin CPU off-screen.
  const pausedRef = useRef(paused);
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);
  useEffect(() => {
    let drift = 0;
    const id = setInterval(() => {
      if (pausedRef.current) return;
      setPoints((prev) => {
        const next = prev.slice(1);
        // Small drift accumulator so the line trends rather than
        // staying perfectly mean-reverting. Drift decays toward 0
        // so the chart doesn't run off the canvas.
        drift = drift * 0.92 + (Math.random() - 0.5) * 1.2;
        const last = prev[prev.length - 1];
        let y = last + drift + (Math.random() - 0.5) * 3;
        y = Math.max(VIEW_H * 0.12, Math.min(VIEW_H * 0.88, y));
        next.push(y);
        return next;
      });
    }, TICK_MS);
    return () => clearInterval(id);
  }, []);

  // Project each point's index in the window onto the X axis.
  const path = points
    .map((y, i) => {
      const x = (i / (POINT_COUNT - 1)) * VIEW_W;
      return `${i === 0 ? "M" : "L"} ${x.toFixed(2)} ${y.toFixed(2)}`;
    })
    .join(" ");

  const lastX = VIEW_W;
  const lastY = points[points.length - 1];

  // Area fill path: same line + close to bottom corners for the
  // soft green wash under the curve.
  const areaPath = `${path} L ${VIEW_W} ${VIEW_H} L 0 ${VIEW_H} Z`;

  return (
    <svg
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      className="w-full h-14"
      preserveAspectRatio="none"
      role="img"
      aria-label={`${asset} live price chart`}
    >
      <defs>
        <linearGradient
          id={`crypto-area-${asset}`}
          x1="0"
          x2="0"
          y1="0"
          y2="1"
        >
          <stop offset="0%" stopColor="#fb923c" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#fb923c" stopOpacity="0" />
        </linearGradient>
        {/* SVG glow filter — feGaussianBlur + feMerge layering for
            a Polymarket-style "the line is alive" feel. Heavier
            than a plain stroke + glow but small enough to be
            cheap at this canvas size. */}
        <filter id={`crypto-glow-${asset}`} x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="2" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {/* Soft green wash under the line */}
      <path d={areaPath} fill={`url(#crypto-area-${asset})`} />

      {/* The glowing line itself */}
      <path
        d={path}
        fill="none"
        stroke="#fb923c"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        filter={`url(#crypto-glow-${asset})`}
        vectorEffect="non-scaling-stroke"
      />

      {/* Pulsing rightmost dot */}
      <circle cx={lastX - 1} cy={lastY} r={2.4} fill="#fb923c">
        <animate
          attributeName="r"
          values="2.4;3.6;2.4"
          dur="1.4s"
          repeatCount="indefinite"
        />
      </circle>
    </svg>
  );
}
