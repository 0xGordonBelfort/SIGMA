"use client";
// The loader shown in the CENTRE of the Confidence wheel, where the number
// goes, while the score is being worked out: a cube drawn as dots (3×3 on
// every face), seen from above one corner and turning about its vertical axis.
// It is a status mark and nothing else: it holds no data and must never show
// a number. It takes exactly `box` × `box` pixels and draws nothing outside
// them; the wheel centres it over the ring, which stays drawn around it, so
// `box` must fit the ring's inner circle corner to corner.
// No global CSS and no dependency: the dots are SVG circles moved by a
// requestAnimationFrame loop that writes their attributes directly (React is
// not re-rendered per frame). The loop stops when the component unmounts and
// while the tab is hidden, and never starts for a reader who asked for
// reduced motion — the cube is then drawn still.
import { useEffect, useRef } from "react";
import { COLOR } from "@/features/max-ai/tokens";

/** One turn of the cube, in ms. Slow enough to read as "working", not urgent. */
const TURN_MS = 3200;
/** The fixed downward tilt that makes it read as a cube rather than a square:
 *  the isometric angle, atan(1/√2). */
const TILT = Math.atan(Math.SQRT1_2);
/** Where the still (and the server-rendered) cube is turned to: 45°, the
 *  classic isometric view. */
const REST_ANGLE = Math.PI / 4;

/** The dots: every point of a 3×3×3 grid except the hidden centre one, so
 *  each face shows 3×3 (corners, edge midpoints and a face centre). */
const POINTS: [number, number, number][] = [];
for (const x of [-1, 0, 1])
  for (const y of [-1, 0, 1])
    for (const z of [-1, 0, 1]) if (x !== 0 || y !== 0 || z !== 0) POINTS.push([x, y, z]);

const SIN_T = Math.sin(TILT);
const COS_T = Math.cos(TILT);
/** A cube's corner reaches √3 from the centre whichever way it is turned. */
const REACH = Math.sqrt(3);

interface Dot {
  cx: number;
  cy: number;
  r: number;
  opacity: number;
}

/** Turn about the vertical axis, tilt toward the viewer, project flat. Dots
 *  nearer the viewer are larger and brighter, which is what carries depth. */
function project(p: [number, number, number], angle: number, size: number): Dot {
  const [x, y, z] = p;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const rx = x * cos + z * sin;
  const rz = -x * sin + z * cos;
  const py = y * COS_T - rz * SIN_T;
  const depth = (y * SIN_T + rz * COS_T) / REACH; // −1 far … +1 near
  const half = size / 2;
  // The dots' own radius is kept inside the box at full reach.
  const scale = (half - 2.5) / REACH;
  return {
    cx: half + rx * scale,
    cy: half - py * scale,
    r: 1.15 + 0.55 * depth,
    opacity: 0.6 + 0.4 * depth,
  };
}

// Fixed decimals: the server and the browser must print the same string.
const n2 = (n: number) => n.toFixed(2);

export function CubeLoader({
  box,
  size = box,
  label = "Working out the Confidence score",
  className,
}: {
  /** The square it occupies. */
  box: number;
  /** The cube's drawn size inside that square. Left out: all of it. */
  size?: number;
  label?: string;
  className?: string;
}) {
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    // Reduced motion: the still cube from the first render stays as it is.
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const dots = Array.from(svg.querySelectorAll("circle"));
    let frame: number | null = null;
    let start: number | null = null;

    const draw = (angle: number) => {
      for (let i = 0; i < dots.length; i += 1) {
        const d = project(POINTS[i], angle, size);
        const el = dots[i];
        el.setAttribute("cx", n2(d.cx));
        el.setAttribute("cy", n2(d.cy));
        el.setAttribute("r", n2(d.r));
        el.setAttribute("opacity", n2(d.opacity));
      }
    };
    const tick = (t: number) => {
      if (start === null) start = t;
      draw(REST_ANGLE + ((t - start) / TURN_MS) * 2 * Math.PI);
      frame = requestAnimationFrame(tick);
    };
    const stop = () => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
    };
    // Runs only while the page is visible and motion is allowed.
    const sync = () => {
      stop();
      if (reduce.matches) {
        draw(REST_ANGLE);
        return;
      }
      if (document.visibilityState === "visible") frame = requestAnimationFrame(tick);
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    reduce.addEventListener("change", sync);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", sync);
      reduce.removeEventListener("change", sync);
    };
  }, [size]);

  return (
    <span
      role="status"
      aria-label={label}
      data-cube-loader
      className={className}
      style={{ width: box, height: box, display: "flex", alignItems: "center", justifyContent: "center" }}
    >
      <svg ref={svgRef} width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden fill={COLOR.muted}>
        {POINTS.map((p, i) => {
          const d = project(p, REST_ANGLE, size);
          return <circle key={i} cx={n2(d.cx)} cy={n2(d.cy)} r={n2(d.r)} opacity={n2(d.opacity)} />;
        })}
      </svg>
    </span>
  );
}
