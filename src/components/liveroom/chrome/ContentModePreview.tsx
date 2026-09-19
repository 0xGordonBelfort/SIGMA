"use client";

/* ── ContentModePreview ────────────────────────────────────────────────────
 * Hover/focus preview for the ⋮ → Advanced camera-layout rows.
 *
 * WHAT IT IS: a SCHEMATIC, not a screenshot. Each of the 13 content modes gets
 * its own little inline-SVG diagram drawn from the SAME proportions the mode
 * actually renders in ContentSlot — 25/50/25, 30/70, 50/50, a 2×2 grid, a
 * centred row of three or four ringed frames, a corner PiP, a bottom strip.
 * The vocabulary is fixed and shared (Cam / Share / Chart / SigmaApp /
 * Texture), so "cam" looks the same in every diagram and the only thing that
 * differs between rows is the ARRANGEMENT, which is the whole point.
 *
 * THREE THINGS IT DELIBERATELY DOES:
 *
 *  1. ZERO LAYOUT. It is portalled to <body> and position:fixed, and it is
 *     only MOUNTED while a row is hovered/focused. An always-mounted opacity-0
 *     tooltip still occupies layout — that is exactly what pushed the drawer
 *     30px wide and produced the horizontal scrollbar that had to be removed.
 *     Nothing here can widen the menu: the menu's scrollWidth is untouched.
 *
 *  2. Z-ORDER inside the window. z-[215]: above the room shell (the controller
 *     wraps a room at z-[119]/z-[120]) and above the ⋮ dropdown's own tier, but
 *     BELOW the reward-flyer portal (z-[300]) and the top modal tier (z-[320]),
 *     so a real overlay always wins. It also cannot fight a z-[200] modal in
 *     practice: it exists only while the host's ⋮ menu is open, and opening a
 *     modal closes that menu.
 *
 *  3. CLAMPING. The ⋮ menu hangs off the RIGHT edge of the room, so the card
 *     opens to the LEFT of the row by default, flips to the right only if the
 *     left side has no room, then clamps to the viewport on both axes — the
 *     same flip-then-clamp idiom ItemActionsMenu uses (measure after mount,
 *     Math.max(EDGE, Math.min(…))), not a new one.
 *
 * pointer-events-none throughout: the card can never intercept the pointer, so
 * it cannot steal the hover it depends on or block a click on the row.        */

import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ContentMode } from "../content/ContentSlot";

/** aria-describedby target — the hovered/focused row points at the card. */
export const CONTENT_MODE_PREVIEW_ID = "live-content-mode-preview";

// Same exact hexes ContentSlot paints the real panels with, so the schematic
// reads as the room and not as a second visual language.
const INK_900 = "#18181B";
const INK_800 = "#242429";
const INK_700 = "#34343C";
const MUTED = "#8B98A5";
const GREEN = "#4ADE80";
const CAM_FILL = "rgba(74,222,128,0.10)";
const CAM_GLYPH = "rgba(74,222,128,0.88)";
// The room's one on-stage green ring (STAGE_GREEN_RING), flattened to a stroke.
const RING = "rgba(34,197,94,0.75)";
// The thin white frame the streamer modes put around their cam boxes.
const WHITE_EDGE = "rgba(255,255,255,0.28)";

// The diagram canvas — 16:9, matching the room's video panel.
const W = 132;
const H = 74;

type Box = { x: number; y: number; w: number; h: number };

/* ── The shared schematic vocabulary ─────────────────────────────────────── */

/** A camera pane: tinted plate + a head-and-shoulders glyph. */
function Cam({
  x,
  y,
  w,
  h,
  rx = 0,
  edge,
}: Box & { rx?: number; edge?: "ring" | "white" }) {
  const cx = x + w / 2;
  const r = Math.max(1.6, Math.min(w, h) * 0.16);
  const cy = y + h * 0.4;
  const bw = Math.min(w * 0.56, h * 0.52, r * 3.2);
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={rx} fill={CAM_FILL} />
      <circle cx={cx} cy={cy} r={r} fill={CAM_GLYPH} />
      <path
        d={`M ${cx - bw / 2} ${cy + r * 2.1} a ${bw / 2} ${bw / 2} 0 0 1 ${bw} 0 Z`}
        fill={CAM_GLYPH}
      />
      {edge && (
        <rect
          x={x + 0.7}
          y={y + 0.7}
          width={w - 1.4}
          height={h - 1.4}
          rx={rx}
          fill="none"
          stroke={edge === "ring" ? RING : WHITE_EDGE}
          strokeWidth={edge === "ring" ? 1.3 : 1}
        />
      )}
    </g>
  );
}

/** A screen-share pane: ink plate + the monitor glyph ScreenShareMain draws. */
function Share({
  x,
  y,
  w,
  h,
  rx = 0,
  edge,
}: Box & { rx?: number; edge?: "ring" | "white" }) {
  const mw = Math.min(w * 0.46, h * 0.62);
  const mh = mw * 0.66;
  const mx = x + (w - mw) / 2;
  const my = y + (h - mh) / 2 - h * 0.05;
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={rx} fill={INK_800} />
      <rect
        x={mx}
        y={my}
        width={mw}
        height={mh}
        rx={1.2}
        fill="none"
        stroke={MUTED}
        strokeWidth={1.2}
      />
      <path
        d={`M ${mx + mw * 0.5} ${my + mh * 0.66} l 0 -${mh * 0.34} m -${mw * 0.14} ${mh * 0.14} l ${mw * 0.14} -${mh * 0.14} l ${mw * 0.14} ${mh * 0.14}`}
        fill="none"
        stroke={MUTED}
        strokeWidth={1.1}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <line
        x1={mx + mw * 0.28}
        y1={my + mh + 2.6}
        x2={mx + mw * 0.72}
        y2={my + mh + 2.6}
        stroke={MUTED}
        strokeWidth={1.2}
        strokeLinecap="round"
      />
      {edge && (
        <rect
          x={x + 0.7}
          y={y + 0.7}
          width={w - 1.4}
          height={h - 1.4}
          rx={rx}
          fill="none"
          stroke={edge === "ring" ? RING : WHITE_EDGE}
          strokeWidth={edge === "ring" ? 1.3 : 1}
        />
      )}
    </g>
  );
}

/** A candle chart pane — the room's Chart surface colour + a green trend. */
function Chart({ x, y, w, h, grid = true }: Box & { grid?: boolean }) {
  const pts = [0.78, 0.62, 0.68, 0.44, 0.5, 0.3, 0.36, 0.16];
  const line = pts
    .map((p, i) => `${x + (w * i) / (pts.length - 1)},${y + h * p}`)
    .join(" ");
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} fill="#1d1d22" />
      {grid &&
        [0.25, 0.5, 0.75].map((f) => (
          <line
            key={f}
            x1={x}
            y1={y + h * f}
            x2={x + w}
            y2={y + h * f}
            stroke="rgba(255,255,255,0.07)"
            strokeWidth={0.8}
          />
        ))}
      <polygon
        points={`${x},${y + h} ${line} ${x + w},${y + h}`}
        fill="rgba(74,222,128,0.16)"
      />
      <polyline
        points={line}
        fill="none"
        stroke={GREEN}
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </g>
  );
}

/** The Sigma app share — fake browser chrome over a left-nav + content body. */
function SigmaApp({ x, y, w, h }: Box) {
  const bar = 8;
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} fill={INK_900} />
      <rect x={x} y={y} width={w} height={bar} fill={INK_800} />
      <line
        x1={x}
        y1={y + bar}
        x2={x + w}
        y2={y + bar}
        stroke={INK_700}
        strokeWidth={0.8}
      />
      {["#ff5f57", "#febc2e", "#28c840"].map((c, i) => (
        <circle key={c} cx={x + 5 + i * 5} cy={y + bar / 2} r={1.5} fill={c} />
      ))}
      {/* left nav column */}
      <rect x={x} y={y + bar} width={w * 0.2} height={h - bar} fill={INK_800} />
      {[0, 1, 2, 3].map((i) => (
        <rect
          key={i}
          x={x + 4}
          y={y + bar + 6 + i * 7}
          width={w * 0.2 - 8}
          height={2.4}
          rx={1.2}
          fill="rgba(255,255,255,0.16)"
        />
      ))}
      {/* content blocks */}
      {[0, 1, 2].map((i) => (
        <rect
          key={i}
          x={x + w * 0.2 + 5}
          y={y + bar + 6 + i * 13}
          width={w * 0.8 - 12}
          height={9}
          rx={2}
          fill="rgba(255,255,255,0.07)"
        />
      ))}
      <text
        x={x + w * 0.2 + 5}
        y={y + h - 4}
        fontSize={7}
        fontWeight={800}
        fill="rgba(74,222,128,0.85)"
      >
        Σ
      </text>
    </g>
  );
}

/** A faint patterned underlay — stands in for the swirl / world map / ripple
 *  backdrops the three "framed" modes paint behind their cam boxes. */
function Texture({ kind }: { kind: "swirl" | "map" | "ripple" }) {
  const dots: { cx: number; cy: number; r: number; g: boolean }[] = [];
  if (kind === "swirl") {
    for (let i = 0; i < 44; i++) {
      const a = i * 0.42;
      const rad = 3 + i * 0.72;
      dots.push({
        cx: W / 2 + Math.cos(a) * rad,
        cy: H / 2 + Math.sin(a) * rad * 0.56,
        r: 1,
        g: i % 5 === 0,
      });
    }
  } else if (kind === "ripple") {
    for (let ring = 1; ring <= 4; ring++) {
      const n = ring * 7;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        dots.push({
          cx: W / 2 + Math.cos(a) * ring * 13,
          cy: H / 2 + Math.sin(a) * ring * 7.5,
          r: 0.9,
          g: ring === 2,
        });
      }
    }
  } else {
    for (let r = 0; r < 7; r++)
      for (let c = 0; c < 15; c++) {
        // sparse "continents" — deterministic, no randomness in render
        if ((r * 15 + c * 7) % 5 > 2) continue;
        dots.push({ cx: 6 + c * 8.5, cy: 8 + r * 9.5, r: 0.9, g: false });
      }
  }
  return (
    <g>
      {dots.map((d, i) => (
        <circle
          key={i}
          cx={d.cx}
          cy={d.cy}
          r={d.r}
          fill={d.g ? "rgba(74,222,128,0.34)" : "rgba(125,146,160,0.20)"}
        />
      ))}
    </g>
  );
}

/* ── The 13 diagrams ─────────────────────────────────────────────────────
 * One entry per ContentMode. Each is drawn from the proportions the mode
 * actually renders, and each carries the one-line "what it is" the card
 * prints under the picture.                                                */

const G = 0.8; // the grid's gap-0.5, at diagram scale
const PAD = 3; // the inset the framed (non-full-bleed) modes carry

const DIAGRAMS: Record<ContentMode, { note: string; art: React.ReactNode }> = {
  // Video — VideoStageGrid's count-based grid (1 full bleed, 2 split, 3 big +
  // two stacked, 4 → 2×2). The 2×2 is drawn as the representative case.
  video: {
    note: "Cameras only — auto 1–4 grid, no share",
    art: (
      <>
        <Cam x={0} y={0} w={W / 2 - G / 2} h={H / 2 - G / 2} />
        <Cam x={W / 2 + G / 2} y={0} w={W / 2 - G / 2} h={H / 2 - G / 2} />
        <Cam x={0} y={H / 2 + G / 2} w={W / 2 - G / 2} h={H / 2 - G / 2} />
        <Cam
          x={W / 2 + G / 2}
          y={H / 2 + G / 2}
          w={W / 2 - G / 2}
          h={H / 2 - G / 2}
        />
      </>
    ),
  },
  // Chart — the full panel is the candle chart. No camera panes at all.
  chart: {
    note: "Chart only — full panel, no cameras",
    art: <Chart x={0} y={0} w={W} h={H} />,
  },
  // Video + Chart — the SAME multi-cam grid underneath, a readability scrim,
  // and the chart painted over the whole panel.
  videochart: {
    note: "Chart over the live cameras, full panel",
    art: (
      <>
        <Cam x={0} y={0} w={W / 2 - G / 2} h={H} />
        <Cam x={W / 2 + G / 2} y={0} w={W / 2 - G / 2} h={H} />
        <rect x={0} y={0} width={W} height={H} fill="rgba(0,0,0,0.42)" />
        {[0.25, 0.5, 0.75].map((f) => (
          <line
            key={f}
            x1={0}
            y1={H * f}
            x2={W}
            y2={H * f}
            stroke="rgba(255,255,255,0.07)"
            strokeWidth={0.8}
          />
        ))}
        <polyline
          points={[0.78, 0.6, 0.66, 0.42, 0.48, 0.28, 0.34, 0.14]
            .map((p, i) => `${(W * i) / 7},${H * p}`)
            .join(" ")}
          fill="none"
          stroke={GREEN}
          strokeWidth={1.5}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </>
    ),
  },
  // Streamer Mode — share fills the panel, one small cam PiP bottom-right.
  streamer: {
    note: "Share fills the panel, cam PiP bottom-right",
    art: (
      <>
        <Share x={0} y={0} w={W} h={H} />
        <Cam x={W - 42} y={H - 28} w={39} h={25} rx={2.5} edge="white" />
      </>
    ),
  },
  // Streamer Mode 2 — share fills the panel, full-width cam strip along the
  // bottom (row orientation: cams split into equal side-by-side columns).
  streamer2: {
    note: "Share fills the panel, cam strip along the bottom",
    art: (
      <>
        <Share x={0} y={0} w={W} h={H} />
        <Cam x={4} y={H - 25} w={(W - 8) / 2} h={22} rx={2.5} edge="white" />
        <Cam
          x={4 + (W - 8) / 2}
          y={H - 25}
          w={(W - 8) / 2}
          h={22}
          rx={2.5}
          edge="white"
        />
      </>
    ),
  },
  // Streamer Mode 3 — a 50/50 split: cams left (portrait, stacked), share right.
  streamer3: {
    note: "50 / 50 split — cams left, share right",
    art: (
      <>
        <Cam x={0} y={0} w={W / 2 - G} h={H / 2 - G / 2} rx={2.5} edge="white" />
        <Cam
          x={0}
          y={H / 2 + G / 2}
          w={W / 2 - G}
          h={H / 2 - G / 2}
          rx={2.5}
          edge="white"
        />
        <Share x={W / 2 + G} y={0} w={W / 2 - G} h={H} rx={2.5} edge="white" />
      </>
    ),
  },
  // Streamer Mode 4 — three equal green-ringed mid-shot frames in one centred
  // row (56% tall) over the glowing world map. No share pane.
  streamer4: {
    note: "Three mid-shot cams in a centred row — no share",
    art: (
      <>
        <Texture kind="map" />
        {[0, 1, 2].map((i) => {
          const w = (W - 2 * PAD - 2 * 2.4) / 3;
          return (
            <Cam
              key={i}
              x={PAD + i * (w + 2.4)}
              y={H * 0.22}
              w={w}
              h={H * 0.56}
              rx={2.5}
              edge="ring"
            />
          );
        })}
      </>
    ),
  },
  // Camera + Screen Share — framed: a small 30% cam pane and the hero share,
  // BOTH at 72% height with the same green ring, swirl showing around them.
  camshare: {
    note: "Framed 30 / 70 — green rings, equal heights",
    art: (
      <>
        <Texture kind="swirl" />
        <Cam
          x={PAD}
          y={H * 0.14}
          w={(W - 2 * PAD) * 0.3 - 1.4}
          h={H * 0.72}
          rx={2.5}
          edge="ring"
        />
        <Share
          x={PAD + (W - 2 * PAD) * 0.3 + 1.4}
          y={H * 0.14}
          w={(W - 2 * PAD) * 0.7 - 1.4}
          h={H * 0.72}
          rx={2.5}
          edge="ring"
        />
      </>
    ),
  },
  // Full-Bleed Cam + Share (30/70) — edge to edge, one seam, no rings.
  camsharefull: {
    note: "Full-bleed 30 / 70 — edge to edge, no frames",
    art: (
      <>
        <Cam x={0} y={0} w={W * 0.3} h={H} />
        <Share x={W * 0.3} y={0} w={W * 0.7} h={H} />
        <line
          x1={W * 0.3}
          y1={0}
          x2={W * 0.3}
          y2={H}
          stroke="rgba(255,255,255,0.10)"
          strokeWidth={0.8}
        />
      </>
    ),
  },
  // Dual Host + Screen Share (25/50/25) — THE NEW MODE. Same full-bleed
  // contract, three ways: host · share · host, two seams, no rings.
  camsharedual: {
    note: "Full-bleed 25 / 50 / 25 — host · share · host",
    art: (
      <>
        <Cam x={0} y={0} w={W * 0.25} h={H} />
        <Share x={W * 0.25} y={0} w={W * 0.5} h={H} />
        <Cam x={W * 0.75} y={0} w={W * 0.25} h={H} />
        {[0.25, 0.75].map((f) => (
          <line
            key={f}
            x1={W * f}
            y1={0}
            x2={W * f}
            y2={H}
            stroke="rgba(255,255,255,0.10)"
            strokeWidth={0.8}
          />
        ))}
      </>
    ),
  },
  // Four Mid-Shot Grid — four equal green-ringed frames in ONE centred row
  // (not a 2×2) over the ripple. No share pane.
  quadcam: {
    note: "Four equal mid-shot cams in one row — no share",
    art: (
      <>
        <Texture kind="ripple" />
        {[0, 1, 2, 3].map((i) => {
          const w = (W - 2 * PAD - 3 * 2.2) / 4;
          return (
            <Cam
              key={i}
              x={PAD + i * (w + 2.2)}
              y={H * 0.22}
              w={w}
              h={H * 0.56}
              rx={2.5}
              edge="ring"
            />
          );
        })}
      </>
    ),
  },
  // Screen Share — the whole panel is the share. No cam panes at all.
  screenshare: {
    note: "Share only — full panel, no cameras",
    art: <Share x={0} y={0} w={W} h={H} />,
  },
  // Sigma — screen-share of the live Sigma app itself (browser chrome + the
  // desktop app with its left nav).
  sigma: {
    note: "Screen-share of the Sigma app itself",
    art: <SigmaApp x={0} y={0} w={W} h={H} />,
  },
};

/* ── The card ────────────────────────────────────────────────────────────── */

export function ContentModePreviewCard({
  mode,
  label,
  anchor,
}: {
  mode: ContentMode;
  label: string;
  /** Viewport rect of the hovered/focused row (position:fixed coordinates). */
  anchor: DOMRect;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // Measure-then-place, exactly like ItemActionsMenu: the card paints hidden on
  // the first frame, this effect corrects it before the user can perceive it.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const cw = el.offsetWidth;
    const ch = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const GAP = 10;
    const EDGE = 8;
    // PREFER THE LEFT. The ⋮ dropdown is right-aligned against the room's own
    // right edge, so a card that opened to the right would run off-screen for
    // every row. Flip right only when the left side genuinely has no room,
    // then clamp on both axes so neither end can escape the viewport.
    let left = anchor.left - cw - GAP;
    if (left < EDGE) left = anchor.right + GAP;
    left = Math.max(EDGE, Math.min(left, vw - cw - EDGE));
    let top = anchor.top + anchor.height / 2 - ch / 2;
    top = Math.max(EDGE, Math.min(top, vh - ch - EDGE));
    setPos((p) => (p && p.left === left && p.top === top ? p : { left, top }));
  }, [anchor, mode]);

  if (typeof document === "undefined") return null;
  const d = DIAGRAMS[mode];

  return createPortal(
    <div
      ref={ref}
      id={CONTENT_MODE_PREVIEW_ID}
      role="tooltip"
      data-content-mode-preview={mode}
      // position:fixed + portalled to <body> ⇒ ZERO contribution to the menu's
      // layout, so the Advanced page's scrollWidth cannot change.
      // pointer-events-none ⇒ it can never eat the hover or a click on the row.
      className="fixed z-[215] w-[188px] pointer-events-none rounded-xl border-2 border-white/25 bg-ink-800 backdrop-blur-md p-2"
      style={{
        left: pos?.left ?? 0,
        top: pos?.top ?? 0,
        visibility: pos ? "visible" : "hidden",
        // The menu's own shell recipe, unchanged — same border, same shadow.
        boxShadow:
          "0 12px 28px rgba(0, 0, 0, 0.55), inset 0 0 0 1px rgba(255, 255, 255, 0.05)",
      }}
    >
      <div
        className="w-full overflow-hidden rounded-lg"
        style={{ border: `1px solid ${INK_700}` }}
      >
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="block h-auto w-full"
          aria-hidden
        >
          <rect x={0} y={0} width={W} height={H} fill={INK_900} />
          {d.art}
        </svg>
      </div>
      <div className="mt-1.5 px-0.5 text-[11.5px] font-bold leading-tight text-ink-100">
        {label}
      </div>
      <div className="mt-0.5 px-0.5 text-[10.5px] font-semibold leading-snug text-ink-400">
        {d.note}
      </div>
    </div>,
    document.body
  );
}
