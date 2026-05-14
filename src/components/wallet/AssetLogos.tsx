// High-quality SVG asset logos sized for the Sigma Wallet section
// on /settings (and anywhere else we need clean SOL / USDC marks).
//
// These render as standalone <svg>s with their own gradient/fill,
// so they're crisp at any size — unlike the previous tiny inline
// glyphs that lived inside a small ring-bordered pill and read as
// blurry pixel mush at desktop sizes.
//
// Brand colors:
//   • SOL — official Solana gradient #9945FF (purple) → #14F195
//     (brand teal-green). The mark is three angled white parallel
//     bars stacked vertically inside a circle. We embed the gradient
//     in the SVG `<defs>` so it scales without referencing any
//     outside <linearGradient>.
//   • USDC — green circle with bold white "USDC" wordmark, per the
//     request. The canonical USDC logo is technically blue, but the
//     Sigma palette + the user's spec call for green; if we ever
//     want to flip back to brand-blue, change `USDC_GREEN` to
//     `#2775CA`.
//
// `useId()` keeps each instance's gradient ID unique. Without it,
// a second instance of <SolLogo /> on the same page collides with
// the first and the gradient fails to paint.

"use client";

import { useId } from "react";

const SOL_GRADIENT_FROM = "#9945FF";
const SOL_GRADIENT_TO = "#14F195";
const USDC_GREEN = "#22C55E";

interface LogoProps {
  /** Pixel size — the SVG is square so width = height. Defaults to
   *  48 for the Sigma Wallet card; bump up or down per call site. */
  size?: number;
  className?: string;
}

/**
 * Solana mark — purple→green gradient circle with three white angled
 * parallelograms. `viewBox="0 0 100 100"` so callers can pass any
 * pixel size and the artwork scales cleanly.
 */
export function SolLogo({ size = 48, className }: LogoProps) {
  const id = useId();
  const gradientId = `sol-grad-${id.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      shapeRendering="geometricPrecision"
      aria-label="Solana"
      role="img"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={SOL_GRADIENT_FROM} />
          <stop offset="100%" stopColor={SOL_GRADIENT_TO} />
        </linearGradient>
      </defs>

      {/* Filled gradient circle background. */}
      <circle cx="50" cy="50" r="50" fill={`url(#${gradientId})`} />

      {/* Three angled white parallelograms — the canonical Solana
          mark. All three slope the same direction; the top + bottom
          have their right edge cut, the middle has its left edge
          cut, so together they read as overlapping ribbons. Tuned
          to sit centered inside the 100×100 viewBox with comfortable
          inset on every side. */}
      <g fill="#FFFFFF">
        {/* Top bar — right edge slopes down-and-right */}
        <path d="M28,32 L72,32 L66,40 L22,40 Z" />
        {/* Middle bar — left edge slopes down-and-left */}
        <path d="M28,46 L72,46 L66,54 L22,54 Z" transform="translate(6 0)" />
        {/* Bottom bar — right edge slopes down-and-right */}
        <path d="M28,60 L72,60 L66,68 L22,68 Z" />
      </g>
    </svg>
  );
}

/**
 * USDC mark — green circle with bold white "USDC" wordmark centered
 * inside. Renders crisply at any size because the wordmark is real
 * SVG text rather than a bitmap, and we use SVG's own
 * `text-anchor`/`dominant-baseline` for centering (no font-metric
 * guessing).
 */
export function UsdcLogo({ size = 48, className }: LogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      shapeRendering="geometricPrecision"
      aria-label="USDC"
      role="img"
    >
      {/* Green filled circle. */}
      <circle cx="50" cy="50" r="50" fill={USDC_GREEN} />

      {/* "USDC" wordmark, centered. We render it as a single SVG
          <text> element with `dominant-baseline="central"` so the
          glyph sits exactly mid-circle on every browser. The font
          size is tuned so the wordmark fills the circle without
          touching the edge. */}
      <text
        x="50"
        y="52"
        textAnchor="middle"
        dominantBaseline="central"
        fill="#FFFFFF"
        fontSize="28"
        fontWeight="900"
        fontFamily="Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
        letterSpacing="-0.5"
      >
        USDC
      </text>
    </svg>
  );
}
