"use client";
// Passed-weight wheel for the pre-trade card. The number is never shown bare:
// hover, keyboard focus or a tap opens its definition and the weight of every
// check. Reward-to-risk sits beside it as its own figure, so a high percentage
// cannot hide a poor R:R. The ring is green only on PASS.
import { useId, useState } from "react";
import { cn } from "../host";
import { COLOR } from "../tokens";
import { PASSED_WEIGHT_DEFINITION, type CheckResult } from "./riskCheck";

export function PassedWeightWheel({
  result,
  size = 52,
  className,
}: {
  result: CheckResult;
  size?: number;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const tipId = useId();
  const pass = result.verdict === "PASS";
  const color = pass ? COLOR.up : COLOR.rose;
  const stroke = 5;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const poorRatio = result.ratio != null && result.ratio < 2;

  return (
    <div className={cn("relative flex items-center gap-3", className)}>
      <button
        type="button"
        aria-describedby={tipId}
        aria-label={`Checks passed, weighted: ${result.passedWeight}%. ${PASSED_WEIGHT_DEFINITION}`}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen((o) => !o)}
        className="relative shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        style={{ width: size, height: size }}
      >
        <svg width={size} height={size} className="-rotate-90">
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={COLOR.border} strokeWidth={stroke} />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - result.passedWeight / 100)}
            className="transition-[stroke-dashoffset] duration-300 ease-out"
          />
        </svg>
        <span className="absolute inset-0 flex items-center justify-center text-[12px] font-extrabold tabular-nums text-white">
          {result.passedWeight}%
        </span>
      </button>

      <div className="min-w-0">
        <p className="text-[9px] font-bold uppercase tracking-wide text-[#8b938b]">
          Checks passed, weighted
        </p>
        <p className="mt-0.5 flex items-baseline gap-1.5">
          <span className="text-[9px] font-bold uppercase tracking-wide text-[#8b938b]">
            Reward to risk
          </span>
          <span
            className={cn(
              "text-[13px] font-extrabold tabular-nums",
              result.ratio == null ? "text-[#8b938b]" : poorRatio ? "text-[#fb7185]" : "text-white"
            )}
          >
            {result.ratio == null ? "—" : `${result.ratio.toFixed(1)}:1`}
          </span>
          {poorRatio && <span className="text-[10px] font-bold text-[#fb7185]">under 2:1</span>}
        </p>
      </div>

      <div
        id={tipId}
        role="tooltip"
        hidden={!open}
        className="absolute left-0 top-full z-30 mt-2 w-[250px] animate-sigma-overlay-in rounded-xl border border-[#232723] bg-[#151815] p-3 shadow-[0_10px_24px_-10px_rgba(0,0,0,0.7)]"
      >
        <p className="text-[11.5px] font-semibold text-white">{PASSED_WEIGHT_DEFINITION}</p>
        <ul className="mt-2 space-y-1">
          {result.items.map((i) => (
            <li key={i.key} className="flex items-center justify-between gap-3 text-[11px]">
              <span className={i.pass ? "text-[#c9d1c9]" : "text-[#8b938b]"}>{i.label}</span>
              <span className="tabular-nums text-[#8b938b]">
                {i.pass ? i.weight : 0} / {i.weight}
              </span>
            </li>
          ))}
        </ul>
        {result.checked < result.items.length && (
          <p className="mt-2 text-[10px] text-[#646c64]">
            {result.items.length - result.checked} not checked yet. Unchecked items earn nothing.
          </p>
        )}
      </div>
    </div>
  );
}
