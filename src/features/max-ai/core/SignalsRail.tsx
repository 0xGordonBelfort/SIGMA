"use client";
// The signals rail — every detection on the chart, with its timestamp and
// confidence, and the "why" explainer for the selected one. `compact` is the
// widget size; the markup and state are the same.
import { AlertTriangle, ChevronDown, ScanLine } from "lucide-react";
import { cn, formatRelative } from "../host";
import { COPY, KIND_LABEL } from "../copy";
import { MICRO, ROW_HOVER, WELL, biasColor } from "../tokens";
import { fmtConfidence, fmtPrice } from "../format";
import type { Detection, Zone } from "../types";
import { Disclaimer } from "./MaxAiToggle";
import { useMaxAi } from "./MaxAiProvider";

export function SignalsRail({
  compact = false,
  onPrefill,
  className,
}: {
  compact?: boolean;
  /** Standalone only: copy a detection's entry zone into the order ticket.
   *  The ticket still needs the user's review and confirm. */
  onPrefill?: (d: Detection) => void;
  className?: string;
}) {
  const { enabled, status, detections, demo, selectedId, select, onRetry } = useMaxAi();
  if (!enabled) return null;

  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={MICRO}>{COPY.signals}</span>
          {status === "ready" && detections.length > 0 && (
            <span className="rounded bg-[#1e221e] px-1.5 text-[10px] font-bold tabular-nums text-[#c9d1c9]">
              {detections.length}
            </span>
          )}
          {demo && status === "ready" && detections.length > 0 && (
            <span
              title="Placed by a placeholder pattern matcher on mock data, to show the design. Not the Maxx AI model."
              className="rounded border border-[#2c322c] px-1.5 py-px text-[9px] font-bold uppercase tracking-wide text-[#8b938b]"
            >
              Demo
            </span>
          )}
        </div>
        <Disclaimer />
      </div>

      <div className={cn("mt-2 space-y-1", compact && "max-h-[260px] overflow-y-auto")}>
        {status === "loading" && (
          <>
            <p className="px-1 pb-1 text-[12px] text-[#8b938b]">{COPY.signalsLoading}</p>
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-11 animate-pulse rounded-lg bg-[#1e221e]" />
            ))}
          </>
        )}

        {status === "error" && (
          <div className={cn(WELL, "flex items-start gap-2 p-3")}>
            <AlertTriangle size={14} className="mt-0.5 shrink-0 text-[#fb7185]" />
            <div>
              <p className="text-[12px] font-semibold text-white">{COPY.signalsError}</p>
              {onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="mt-1.5 text-[11px] font-bold text-green-300 hover:text-green-200"
                >
                  {COPY.retry}
                </button>
              )}
            </div>
          </div>
        )}

        {(status === "empty" || (status === "ready" && detections.length === 0)) && (
          <div className={cn(WELL, "flex flex-col items-center px-3 py-6 text-center")}>
            <ScanLine size={18} className="text-[#646c64]" />
            <p className="mt-2 text-[12px] font-semibold text-white">{COPY.signalsEmpty}</p>
            <p className="mt-0.5 text-[11px] text-[#8b938b]">{COPY.signalsEmptyHint}</p>
          </div>
        )}

        {status === "ready" &&
          detections.map((d) => {
            const open = d.id === selectedId;
            const color = biasColor(d.bias);
            return (
              <div
                key={d.id}
                className={cn("rounded-lg", open && "border border-[#232723] bg-[#131613]")}
              >
                <button
                  type="button"
                  onClick={() => select(d.id)}
                  aria-expanded={open}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-lg px-2.5 text-left",
                    compact ? "py-1.5" : "py-2",
                    !open && ROW_HOVER
                  )}
                >
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />
                  <span className="min-w-0 flex-1">
                    <span
                      className={cn(
                        "block truncate font-bold text-white",
                        compact ? "text-[11.5px]" : "text-[13px]"
                      )}
                    >
                      {KIND_LABEL[d.kind]}
                    </span>
                    <span className="block text-[10px] text-[#8b938b]">
                      Detected {formatRelative(new Date(d.detectedAt * 1000))}
                    </span>
                  </span>
                  <span
                    className="flex w-[74px] shrink-0 flex-col items-end gap-1"
                    title={`Rule fit ${fmtConfidence(d.confidence)}. How closely the candles match the pattern's rules. Not a win probability.`}
                  >
                    <span className="text-[11px] font-bold tabular-nums text-[#c9d1c9]">
                      <span className="mr-1 text-[9px] font-bold uppercase tracking-wide text-[#8b938b]">
                        Fit
                      </span>
                      {fmtConfidence(d.confidence)}
                    </span>
                    <span className="h-1 w-full overflow-hidden rounded-full bg-[#232723]">
                      <span
                        className="block h-full rounded-full"
                        style={{ width: `${d.confidence * 100}%`, background: color }}
                      />
                    </span>
                  </span>
                  <ChevronDown
                    size={14}
                    className={cn(
                      "shrink-0 text-[#646c64] transition-transform duration-150",
                      open && "rotate-180"
                    )}
                  />
                </button>
                {open && <WhyExplainer d={d} compact={compact} onPrefill={onPrefill} />}
              </div>
            );
          })}
      </div>
    </div>
  );
}

function zoneText(z: Zone) {
  return `${fmtPrice(z.low)} – ${fmtPrice(z.high)}`;
}

export function WhyExplainer({
  d,
  compact,
  onPrefill,
}: {
  d: Detection;
  compact?: boolean;
  onPrefill?: (d: Detection) => void;
}) {
  const entry = d.zones.find((z) => z.role === "entry");
  const exit = d.zones.find((z) => z.role === "exit");
  return (
    <div className="animate-sigma-overlay-in px-2.5 pb-2.5">
      <p className={cn(MICRO, "text-[9px]")}>{COPY.why}</p>
      <ul className="mt-1.5 space-y-1">
        {d.why.map((w) => (
          <li
            key={w}
            className={cn("flex gap-1.5 text-[#c9d1c9]", compact ? "text-[11px]" : "text-[12px]")}
          >
            <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-[#646c64]" />
            <span>{w}</span>
          </li>
        ))}
      </ul>
      {(entry || exit) && (
        <div className="mt-2 grid grid-cols-2 gap-2">
          {entry && (
            <div className={cn(WELL, "px-2 py-1.5")}>
              <p className="text-[9px] font-bold uppercase tracking-wide text-[#8b938b]">
                {COPY.entryZone}
              </p>
              <p className="text-[11px] font-bold tabular-nums text-white">{zoneText(entry)}</p>
            </div>
          )}
          {exit && (
            <div className={cn(WELL, "px-2 py-1.5")}>
              <p className="text-[9px] font-bold uppercase tracking-wide text-[#8b938b]">
                {COPY.exitZone}
              </p>
              <p className="text-[11px] font-bold tabular-nums text-white">{zoneText(exit)}</p>
            </div>
          )}
        </div>
      )}
      <div className="mt-2 flex items-center justify-between gap-2">
        <Disclaimer />
        {onPrefill && entry && (
          <button
            type="button"
            onClick={() => onPrefill(d)}
            className="h-7 rounded-lg border border-[#232723] bg-[#161916] px-2.5 text-[11px] font-bold text-[#c9d1c9] transition hover:border-white/20 hover:text-white"
          >
            {COPY.prefill}
          </button>
        )}
      </div>
    </div>
  );
}
