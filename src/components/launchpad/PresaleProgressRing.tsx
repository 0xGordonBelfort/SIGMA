"use client";

// PresaleProgressRing — THE pre-sale fill wheel.
//
// WHY THIS FILE EXISTS.
// The same ring was written out twice, verbatim except for four numbers:
//   • LaunchDetailModal.tsx  — `PresaleProgressRing`, size 88
//   • SharedLaunchRightRail.tsx — `PresaleRingRail`, size 80
// Neither was exported, so the Docking Station's semi-expanded pre-sale
// view had no way to reuse the pattern — it would have been the THIRD
// copy. Rather than fork it again, the ring moved here and both original
// call sites now render this component.
//
// THIS IS A MOVE, NOT A REDESIGN. The defaults reproduce the modal's ring
// pixel-for-pixel, and the rail passes the four values it differed on
// (size / strokeWidth / glow blur / centre type + its shadow) explicitly,
// so both existing surfaces paint exactly what they painted before. The
// only mechanical change is that the centre percentage's font-size is now
// an inline `fontSize` rather than a `text-[22px]` class, because the size
// is a prop — same computed value at both original call sites. The props
// exist ONLY to let a third surface pick its own size; nothing here
// re-tunes the two that shipped.
//
// The colour story is the pre-sale BLUE — rgb(59,130,246) arc on an
// rgb(26,26,32) track, with the drop-shadow glow that makes the arc read
// as lit rather than drawn. The `stroke-dashoffset` transition is what
// gives the wheel its motion: the arc SWEEPS from 0 to its fill position
// (and re-sweeps whenever the raise moves) instead of snapping.

import { cn } from "@/lib/utils";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";

export function PresaleProgressRing({
  pct,
  target,
  size = 88,
  strokeWidth = 8,
  /** Blur radius of the arc's drop-shadow glow, px. */
  glowBlur = 8,
  /** Font size of the centred percentage, px. */
  valueSize = 22,
  /** Blur radius + alpha of the centred percentage's blue text-shadow. */
  valueGlowBlur = 12,
  valueGlowAlpha = 0.7,
  /** Caption under the ring. Defaults to the target readout; pass `null`
   *  when the surface already states the goal elsewhere. */
  caption,
  className,
}: {
  /** 0–100. Callers clamp; this component does not invent a range. */
  pct: number;
  /** Raise target in SOL — only used by the default caption, which
   *  states it in DOLLARS at the live rate (withheld while down). */
  target: number;
  size?: number;
  strokeWidth?: number;
  glowBlur?: number;
  valueSize?: number;
  valueGlowBlur?: number;
  valueGlowAlpha?: number;
  caption?: React.ReactNode | null;
  className?: string;
}) {
  // Live rate for the default USD caption; withheld ("—") while down.
  const { price: solUsd } = useSolUsd();
  const r = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * r;
  const dashOffset = circumference * (1 - pct / 100);
  return (
    <div
      className={cn("shrink-0 flex flex-col items-center gap-1", className)}
    >
      <div
        className="relative"
        style={{ width: size, height: size }}
        aria-label={`Presale curve ${pct.toFixed(0)}% filled`}
      >
        <svg
          viewBox={`0 0 ${size} ${size}`}
          className="absolute inset-0 -rotate-90"
        >
          {/* Track */}
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="rgb(26,26,32)"
            strokeWidth={strokeWidth}
          />
          {/* Progress arc */}
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="rgb(59,130,246)"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            style={{
              transition: "stroke-dashoffset 500ms ease-out",
              // 0 = NO glow at all (founder 2026-08-24, the audit
              // wheel) — a 0px drop-shadow can still paint a hard edge.
              filter:
                glowBlur > 0
                  ? `drop-shadow(0 0 ${glowBlur}px rgba(59,130,246,0.55))`
                  : undefined,
            }}
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          <span
            className="font-extrabold tabular-nums text-white leading-none"
            style={{
              fontSize: valueSize,
              textShadow:
                valueGlowBlur > 0
                  ? `0 0 ${valueGlowBlur}px rgba(59,130,246,${valueGlowAlpha})`
                  : undefined,
            }}
          >
            {pct.toFixed(0)}%
          </span>
        </div>
      </div>
      {caption !== null && (
        <span className="text-[9px] uppercase font-extrabold tracking-wider text-ink-500 tabular-nums">
          {caption ?? (
            <>of {solUsd != null ? `$${Math.round(target * solUsd).toLocaleString()}` : "—"}</>
          )}
        </span>
      )}
    </div>
  );
}
