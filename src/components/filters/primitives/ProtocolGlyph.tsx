"use client";

// ProtocolGlyph — the mark a protocol chip leads with, drawn to match the
// Axiom reference the founder sent (images 8.webp, founder 2026-11-04: "same
// glyph, same color for each protocol"). Each is a hand-drawn 16×16 SVG traced
// from that screenshot, glyph colours sampled from its pixels:
//
//   Pump      green + white capsule        Mayhem    crimson + white capsule, orange cap
//   Bags      green money bag              Bonk      orange Shiba face, red sparks
//   Bonkers   flaming red-orange Shiba     Rise Rich grey looped R
//   Stonkfun  steel-blue disc, two slashes Printr    grey face in black shades, mauve lenses
//   Liquid    cyan droplet                 Surge     green linked S
//   Soar      blue italic S                Moonshot  magenta disc, white crescent
//
// Bare glyphs, no plate: these are venue marks inside a chip, not token logos
// or profile pictures, so the square-tile rule (scripts/verify-square-branding.ts)
// does not apply and no CSS circle is drawn. A protocol with no glyph here
// (the Show-more venues) keeps its ProtocolTile.

import { useId, type ReactElement } from "react";
import type { ProtocolKey } from "@/lib/filters/fields";

type Glyph = (uid: string) => ReactElement;

/** The diagonal two-tone capsule Pump and Mayhem share: `lower` is the
 *  bottom-left half, white the top-right. `tip`, when given, paints the last
 *  stretch of the white end (Mayhem's orange-red cap; Pump's end stays white). */
function capsule(lower: string, tip?: string): ReactElement {
  return (
    <g transform="rotate(-45 8 8)">
      <path d="M8 4.6H5.1a3.4 3.4 0 0 0 0 6.8H8Z" fill={lower} />
      <path d="M8 4.6h2.9a3.4 3.4 0 0 1 0 6.8H8Z" fill="#f4f5f4" />
      {tip && <path d="M11.9 4.75a3.4 3.4 0 0 1 0 6.5Z" fill={tip} />}
    </g>
  );
}

/** The Shiba face Bonk and Bonkers share; `crown` draws the ears or flames. */
function shiba(fur: string, crown: string): ReactElement {
  return (
    <>
      <path d={crown} fill={fur} />
      <path d="M2.9 8.6c0-2.7 2.3-4.4 5.1-4.4s5.1 1.7 5.1 4.4c0 3-2.2 5-5.1 5s-5.1-2-5.1-5Z" fill={fur} />
      <ellipse cx="8" cy="11.2" rx="3.4" ry="2.2" fill="#fbf6ee" />
      <circle cx="6.1" cy="8.5" r="0.75" fill="#2a1a10" />
      <circle cx="9.9" cy="8.5" r="0.75" fill="#2a1a10" />
      <ellipse cx="8" cy="10.3" rx="0.9" ry="0.6" fill="#2a1a10" />
    </>
  );
}

const GLYPHS: Partial<Record<ProtocolKey, Glyph>> = {
  pump: () => capsule("#4cc98a"),
  mayhem: () => capsule("#d93a5c", "#d0603f"),
  bags: () => (
    <>
      <path d="M6.2 2.2h3.6l-1 2.3H7.2Z" fill="#1fc244" />
      <path d="M6.6 4.9h2.8c3 1.4 4.6 4 4.1 6.2-.4 1.8-2.3 2.7-5.5 2.7s-5.1-.9-5.5-2.7c-.5-2.2 1.1-4.8 4.1-6.2Z" fill="#1fc244" />
      <path d="M9.4 7.6c-.4-.4-.9-.5-1.4-.5-.8 0-1.3.4-1.3.9 0 1.2 2.7.7 2.7 2 0 .6-.6 1-1.4 1-.6 0-1.1-.2-1.5-.6M8 6.4v.7m0 3.9v.7" fill="none" stroke="#0b2a12" strokeWidth="1" strokeLinecap="round" />
    </>
  ),
  bonk: () => (
    <>
      {shiba("#eea235", "M3.4 6.4 4.3 2.6l2.6 2.3Zm9.2 0-.9-3.8-2.6 2.3Z")}
      <path d="M11.6 1.2l.5 1.6M13.9 1.9l-.9 1.3M14.6 3.9l-1.4.2" stroke="#e0412f" strokeWidth="0.9" strokeLinecap="round" />
    </>
  ),
  bonkers: () =>
    shiba("#ec5a2a", "M3.2 7 3.5 2.4l1.9 2 1.3-2.8L8 3.9l1.3-2.3 1.3 2.8 1.9-2 .3 4.6Z"),
  riseRich: () => (
    <path
      d="M7 7.6A2.9 2.9 0 1 1 9.6 7.7M7 7.6 5.3 9.6l7.1 3.8"
      fill="none"
      stroke="#bbb3b0"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  stonkfun: () => (
    <>
      <circle cx="8" cy="8" r="6.3" fill="#4f879c" />
      <path d="M7.5 6.5 11.2 5M4.8 11l3.7-1.5" stroke="#e3eef2" strokeWidth="1.6" strokeLinecap="round" />
    </>
  ),
  printr: (uid) => (
    <>
      <defs>
        <linearGradient id={`${uid}-lens`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#9a7470" />
          <stop offset="1" stopColor="#6c4d68" />
        </linearGradient>
      </defs>
      {/* Grey face: full width behind the shades, narrowing to a chin. */}
      <path d="M1 4.4H15V8.9C15 9.5 13.6 9.6 13 10.1L11.4 12C11.1 12.35 10.8 12.4 10.4 12.4H5.6C5.2 12.4 4.9 12.35 4.6 12L3 10.1C2.4 9.6 1 9.5 1 8.9Z" fill="#646568" />
      {/* Black frames: two trapezoids joined by a top bar, the grey bridge between. */}
      <path d="M1 4.4H15V5.2H1Z" fill="#0c0a0d" />
      <path d="M1 4.4H7.4L7 7.5C6.9 8.1 6.5 8.4 5.9 8.4H2.9C2.1 8.4 1.6 8 1.5 7.4Z" fill="#0c0a0d" />
      <path d="M15 4.4H8.6L9 7.5C9.1 8.1 9.5 8.4 10.1 8.4H13.1C13.9 8.4 14.4 8 14.5 7.4Z" fill="#0c0a0d" />
      <path d="M2 5.2H6.6L6.3 7.1C6.2 7.5 6 7.6 5.6 7.6H3.2C2.8 7.6 2.5 7.4 2.4 7Z" fill={`url(#${uid}-lens)`} />
      <path d="M14 5.2H9.4L9.7 7.1C9.8 7.5 10 7.6 10.4 7.6H12.8C13.2 7.6 13.5 7.4 13.6 7Z" fill={`url(#${uid}-lens)`} />
      <ellipse cx="8" cy="10.1" rx="1" ry="0.55" fill="#101114" />
    </>
  ),
  liquid: (uid) => (
    <>
      <defs>
        <linearGradient id={`${uid}-drop`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#6edcff" />
          <stop offset="1" stopColor="#1f88d8" />
        </linearGradient>
      </defs>
      <path d="M8 1.6s-4.9 5.6-4.9 8.8a4.9 4.9 0 0 0 9.8 0C12.9 7.2 8 1.6 8 1.6Z" fill={`url(#${uid}-drop)`} />
      <ellipse cx="6.3" cy="10.6" rx="0.9" ry="1.5" fill="#ffffff" opacity="0.55" />
    </>
  ),
  surge: () => (
    <>
      <path d="M10.9 3.6H6.6A1.6 1.6 0 0 0 5 5.2v1.2A1.6 1.6 0 0 0 6.6 8h2.8A1.6 1.6 0 0 1 11 9.6v1.2a1.6 1.6 0 0 1-1.6 1.6H5.1" fill="none" stroke="#33c264" strokeWidth="2.9" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M10.9 3.6H6.6A1.6 1.6 0 0 0 5 5.2v1.2A1.6 1.6 0 0 0 6.6 8h2.8A1.6 1.6 0 0 1 11 9.6v1.2a1.6 1.6 0 0 1-1.6 1.6H5.1" fill="none" stroke="#10241a" strokeWidth="0.8" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  soar: () => (
    <g transform="translate(1.6 0) skewX(-14)">
      <path d="M10.9 3.7H7.5a2.15 2.15 0 0 0 0 4.3h1.2a2.15 2.15 0 0 1 0 4.3H5.3" fill="none" stroke="#3aa6f2" strokeWidth="3.1" strokeLinecap="round" strokeLinejoin="round" />
    </g>
  ),
  moonshot: (uid) => (
    <>
      {/* A separate white crescent at the lower right, cut by a mask so a dark
          gap runs between it and the smaller magenta disc, as in the reference. */}
      <defs>
        <mask id={`${uid}-moon`} maskUnits="userSpaceOnUse" x="0" y="0" width="16" height="16">
          <rect width="16" height="16" fill="#ffffff" />
          <circle cx="6.7" cy="6.7" r="6.1" fill="#000000" />
        </mask>
      </defs>
      <circle cx="8.1" cy="8.1" r="6.5" fill="#f6eef7" mask={`url(#${uid}-moon)`} />
      <circle cx="6.7" cy="6.7" r="5" fill="#e872e8" />
    </>
  ),
};

/** True when the protocol has a drawn glyph (the rest keep a letter tile). */
export function hasProtocolGlyph(protocol: ProtocolKey): boolean {
  return GLYPHS[protocol] !== undefined;
}

export function ProtocolGlyph({ protocol, size = 16 }: { protocol: ProtocolKey; size?: number }) {
  const uid = useId().replace(/:/g, "");
  const glyph = GLYPHS[protocol];
  if (!glyph) return null;
  return (
    <svg aria-hidden viewBox="0 0 16 16" width={size} height={size} className="shrink-0">
      {glyph(uid)}
    </svg>
  );
}
