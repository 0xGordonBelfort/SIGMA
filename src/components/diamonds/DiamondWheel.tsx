"use client";

// DiamondWheel — the star of the Wheel tab: a big, flashy Wheel-of-Fortune spinner.
// Spend Green Diamonds to spin for a rare collectible (Gold / Silver / Bronze),
// double your stake back, or nothing.
//
// The wheel is an SVG of variable-angle wedges whose per-outcome arc equals that
// outcome's exact probability (see lib/diamonds/wheel.ts). On spin we pick a uniform
// landing angle → exact-odds outcome, then animate the wheel forward so that angle
// settles under the fixed top pointer. The parent is told the outcome on settle and
// runs the celebration. Honors prefers-reduced-motion (snappy spin, same result).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Gem } from "lucide-react";
import {
  WEDGES,
  WHEEL_PRIZES,
  spinResult,
  landingRotation,
  type WheelOutcome,
} from "@/lib/diamonds/wheel";

const VIEW = 400;
const C = VIEW / 2;
const RIM = 196;
const MARKER_R = 126;

function polar(deg: number, r: number): [number, number] {
  const a = ((deg - 90) * Math.PI) / 180; // 0° = top, clockwise
  return [C + r * Math.cos(a), C + r * Math.sin(a)];
}

function wedgePath(start: number, deg: number): string {
  const [x1, y1] = polar(start, RIM);
  const [x2, y2] = polar(start + deg, RIM);
  const large = deg > 180 ? 1 : 0;
  return `M ${C} ${C} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${RIM} ${RIM} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
}

const GRAD: Record<WheelOutcome, [string, string, string]> = {
  gold: ["rgb(253,224,120)", "rgb(217,160,30)", "rgb(120,80,10)"],
  silver: ["rgb(241,245,249)", "rgb(176,188,204)", "rgb(90,100,116)"],
  bronze: ["rgb(254,205,160)", "rgb(217,120,45)", "rgb(120,60,16)"],
  green2x: ["rgb(167,243,208)", "rgb(52,200,120)", "rgb(14,90,52)"],
  nothing: ["rgb(40,40,52)", "rgb(26,26,36)", "rgb(12,12,18)"],
};

// Prize wedges that get a gem marker, with marker size by prominence.
const MARKER_SIZE: Partial<Record<WheelOutcome, number>> = {
  gold: 30,
  silver: 24,
  bronze: 21,
  green2x: 22,
};

export function DiamondWheel({
  balance,
  cost,
  onSpinStart,
  onResult,
}: {
  balance: number;
  cost: number;
  onSpinStart: () => void;
  onResult: (outcome: WheelOutcome) => void;
}) {
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const pending = useRef<WheelOutcome | null>(null);
  const fallback = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Latest onResult, so an unmount/timeout flush always credits the right handler.
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;

  const canSpin = !spinning && balance >= cost;

  const reduced =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  // Resolve a spin exactly once — whichever of transitionend / fallback timer fires
  // first wins (the other no-ops once `pending` is cleared).
  const settle = useCallback(() => {
    if (fallback.current) {
      clearTimeout(fallback.current);
      fallback.current = null;
    }
    const o = pending.current;
    if (!o) return;
    pending.current = null;
    setSpinning(false);
    onResultRef.current(o);
  }, []);

  // If the wheel unmounts mid-spin (e.g. a tab switch), still deliver the outcome so
  // the already-debited spin is never silently lost.
  useEffect(
    () => () => {
      if (fallback.current) clearTimeout(fallback.current);
      const o = pending.current;
      if (o) {
        pending.current = null;
        onResultRef.current(o);
      }
    },
    []
  );

  const spin = () => {
    if (!canSpin) return;
    const { outcome, angle } = spinResult();
    const turns = 5 + Math.floor(Math.random() * 3);
    pending.current = outcome;
    onSpinStart();
    setSpinning(true);
    setRotation((r) => landingRotation(r, angle, turns));
    // Backstop in case transitionend is dropped (or the spin is interrupted).
    if (fallback.current) clearTimeout(fallback.current);
    fallback.current = setTimeout(settle, reduced ? 800 : 5200);
  };

  const onEnd = (e: React.TransitionEvent) => {
    if (e.propertyName !== "transform") return;
    settle();
  };

  // Static SVG wedges + rim lights (memoized — geometry never changes).
  const paths = useMemo(
    () => WEDGES.map((w) => ({ ...w, d: wedgePath(w.start, w.deg) })),
    []
  );
  const lights = useMemo(
    () => Array.from({ length: 24 }, (_, i) => polar((i * 360) / 24, RIM - 6)),
    []
  );
  const markers = useMemo(
    () =>
      WEDGES.filter((w) => MARKER_SIZE[w.outcome]).map((w, i) => ({
        key: `${w.outcome}-${i}`,
        outcome: w.outcome,
        mid: w.start + w.deg / 2,
      })),
    []
  );

  return (
    <div className="flex flex-col items-center">
      {/* ── Wheel stage ── */}
      <div className="relative aspect-square w-full max-w-[clamp(300px,72vmin,560px)]">
        {/* pointer */}
        <div className="absolute left-1/2 top-[-2px] z-30 -translate-x-1/2">
          <div className="h-0 w-0 border-x-[15px] border-t-[26px] border-x-transparent border-t-white drop-shadow-[0_3px_6px_rgba(0,0,0,0.6)]" />
        </div>

        {/* rotor */}
        <div
          className="absolute inset-0"
          style={{
            transform: `rotate(${rotation}deg)`,
            transition: spinning
              ? `transform ${reduced ? "0.5s" : "4.4s"} cubic-bezier(0.16, 0.84, 0.3, 1)`
              : "none",
            willChange: "transform",
          }}
          onTransitionEnd={onEnd}
        >
          <svg viewBox={`0 0 ${VIEW} ${VIEW}`} className="h-full w-full drop-shadow-[0_12px_40px_rgba(0,0,0,0.6)]">
            <defs>
              {Object.entries(GRAD).map(([k, [a, b, c]]) => (
                <radialGradient
                  key={k}
                  id={`wg-${k}`}
                  gradientUnits="userSpaceOnUse"
                  cx={C}
                  cy={C}
                  r={RIM}
                >
                  <stop offset="0%" stopColor={a} />
                  <stop offset="62%" stopColor={b} />
                  <stop offset="100%" stopColor={c} />
                </radialGradient>
              ))}
            </defs>

            {/* wedges */}
            {paths.map((w, i) => (
              <path
                key={i}
                d={w.d}
                fill={`url(#wg-${w.outcome})`}
                stroke="rgba(0,0,0,0.35)"
                strokeWidth={1.5}
              />
            ))}

            {/* rim ring + lights */}
            <circle cx={C} cy={C} r={RIM} fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth={3} />
            {lights.map(([x, y], i) => (
              <circle key={i} cx={x} cy={y} r={3} fill="rgba(255,255,255,0.9)" />
            ))}
          </svg>

          {/* prize gem markers — each a full-stage layer rotated to its wedge, with
              the gem pinned at radius MARKER_R from centre (stage-relative `top`, so
              the offset resolves against the wheel, not the gem's own box). */}
          {markers.map((m) => (
            <div
              key={m.key}
              className="pointer-events-none absolute inset-0"
              style={{ transform: `rotate(${m.mid}deg)` }}
            >
              <span
                className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2"
                style={{
                  top: `${((C - MARKER_R) / VIEW) * 100}%`,
                  color: `rgb(${WHEEL_PRIZES.find((p) => p.key === m.outcome)!.rgb})`,
                  filter: "drop-shadow(0 1px 3px rgba(0,0,0,0.55))",
                }}
              >
                <Gem size={MARKER_SIZE[m.outcome]} fill="currentColor" strokeWidth={1.25} />
              </span>
            </div>
          ))}
        </div>

        {/* center hub = spin button (fixed, above rotor) */}
        <button
          type="button"
          onClick={spin}
          disabled={!canSpin}
          aria-label={spinning ? "Spinning" : `Spin the wheel for ${cost} Green Diamonds`}
          className="absolute left-1/2 top-1/2 z-30 grid aspect-square w-[26%] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-[3px] border-white/70 bg-gradient-to-b from-ink-700 to-ink-900 text-center shadow-[0_8px_28px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.18)] transition enabled:hover:scale-[1.05] enabled:active:scale-95 disabled:cursor-not-allowed disabled:opacity-90"
        >
          {spinning ? (
            <span className="text-[clamp(11px,3.4vmin,18px)] font-black uppercase tracking-wide text-ink-300">
              …
            </span>
          ) : (
            <span className="flex flex-col items-center leading-none">
              <span className="text-[clamp(13px,4vmin,22px)] font-black uppercase tracking-wide text-white drop-shadow">
                Spin
              </span>
              <span className="mt-1 inline-flex items-center gap-0.5 text-[clamp(9px,2.6vmin,12px)] font-bold tabular-nums text-green-300">
                <Gem size={11} />
                {cost}
              </span>
            </span>
          )}
        </button>
      </div>

      {/* cost / insufficient note */}
      <p className="mt-5 text-center text-sm font-medium text-ink-400">
        {balance < cost ? (
          <span className="text-rose-300">
            You need {cost.toLocaleString()} Green Diamonds to spin.
          </span>
        ) : (
          <>
            Each spin costs{" "}
            <span className="inline-flex items-center gap-1 font-bold text-green-300">
              <Gem size={12} />
              {cost}
            </span>{" "}
            Green Diamonds.
          </>
        )}
      </p>

      {/* odds legend */}
      <div className="mt-5 flex w-full max-w-[560px] flex-wrap items-center justify-center gap-x-5 gap-y-2">
        {WHEEL_PRIZES.map((p) => (
          <div key={p.key} className="inline-flex items-center gap-1.5 text-[12px] font-semibold">
            <span
              className="h-2.5 w-2.5 rounded-full"
              style={{ background: `rgb(${p.rgb})`, boxShadow: `0 0 7px rgba(${p.rgb},0.7)` }}
            />
            <span className="text-ink-200">{p.label}</span>
            <span className="tabular-nums text-ink-500">
              {Number.isInteger(p.prob * 100) ? (p.prob * 100).toFixed(0) : (p.prob * 100).toFixed(1)}%
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
