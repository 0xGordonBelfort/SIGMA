// Sample branded overlays for the bench's Overlay Presets editor.
//
// These are SELF-CONTAINED SVG data URIs — no network, no upload endpoint, no
// S3 — so the bench can fill the room's ⋯ → Overlays preset slots on a machine
// with nothing configured. They are shaped like the real thing —
// OVERLAY_RECOMMENDED's 2160×1280 (27:16), the exact aspect of the room's video
// panel — mostly transparent, with the busy area kept out of the middle so the
// camera feed stays readable underneath. Authoring them at the recommended
// canvas is the point: the bench is where overlay framing gets checked, so a
// fixture in the wrong aspect would validate the wrong thing.
//
// They go into the SAME localStorage store the create-a-space form writes
// (`sigma:custom-overlays`, via useCustomOverlays) — the bench does not invent a
// second overlay channel. Seeding the store is exactly what uploading would do;
// it grants nobody anything, because APPLYING an overlay is still the host-only
// ⋯ → Overlays menu inside the room.

import { OVERLAY_RECOMMENDED } from "@/lib/liveroom/useCustomOverlays";

function svgDataUri(svg: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg.replace(/\s+/g, " ").trim())}`;
}

// Single source of truth — if the recommended canvas moves, these move with it.
const W = OVERLAY_RECOMMENDED.width;
const H = OVERLAY_RECOMMENDED.height;

/** Full-bleed broadcast frame — corner brackets + a LIVE lockup top-left. */
const FRAME = svgDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <rect x="14" y="14" width="${W - 28}" height="${H - 28}" rx="28"
        fill="none" stroke="#4ade80" stroke-opacity="0.85" stroke-width="8"/>
  <g fill="#4ade80">
    <rect x="46" y="46" width="150" height="10" rx="5"/>
    <rect x="46" y="46" width="10" height="150" rx="5"/>
    <rect x="${W - 196}" y="46" width="150" height="10" rx="5"/>
    <rect x="${W - 56}" y="46" width="10" height="150" rx="5"/>
    <rect x="46" y="${H - 56}" width="150" height="10" rx="5"/>
    <rect x="46" y="${H - 196}" width="10" height="150" rx="5"/>
    <rect x="${W - 196}" y="${H - 56}" width="150" height="10" rx="5"/>
    <rect x="${W - 56}" y="${H - 196}" width="10" height="150" rx="5"/>
  </g>
  <g transform="translate(78,86)">
    <rect width="196" height="64" rx="32" fill="#0b0b0b" fill-opacity="0.78"/>
    <circle cx="36" cy="32" r="11" fill="#f43f5e"/>
    <text x="62" y="42" font-family="Helvetica,Arial,sans-serif" font-size="27"
          font-weight="800" letter-spacing="4" fill="#ffffff">LIVE</text>
  </g>
</svg>`);

/** Lower third — the name/title bar most streams run. */
const LOWER_THIRD = svgDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <g transform="translate(96,${H - 300})">
    <rect width="1020" height="132" rx="18" fill="#0b0b0b" fill-opacity="0.82"/>
    <rect width="12" height="132" rx="6" fill="#4ade80"/>
    <text x="48" y="60" font-family="Helvetica,Arial,sans-serif" font-size="46"
          font-weight="800" fill="#ffffff">SIGMA LIVE</text>
    <text x="48" y="104" font-family="Helvetica,Arial,sans-serif" font-size="30"
          font-weight="600" fill="#4ade80">The Social &#931;xchange</text>
  </g>
</svg>`);

/** Corner badge + soft vignette — the lightest of the three. */
const CORNER_BADGE = svgDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <defs>
    <radialGradient id="v" cx="50%" cy="50%" r="72%">
      <stop offset="55%" stop-color="#000000" stop-opacity="0"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0.55"/>
    </radialGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#v)"/>
  <g transform="translate(${W - 232},76)">
    <rect width="156" height="156" rx="34" fill="#0b0b0b" fill-opacity="0.8"
          stroke="#4ade80" stroke-opacity="0.9" stroke-width="5"/>
    <text x="78" y="112" text-anchor="middle" font-family="Helvetica,Arial,sans-serif"
          font-size="92" font-weight="800" fill="#4ade80">&#931;</text>
  </g>
</svg>`);

export const SAMPLE_OVERLAYS: { name: string; url: string }[] = [
  { name: "Broadcast frame", url: FRAME },
  { name: "Lower third", url: LOWER_THIRD },
  { name: "Corner badge", url: CORNER_BADGE },
];
