"use client";
// Max AI — the widget / embed size of the core. Drop it inside any
// `position: relative` chart box and hand it bars + a ChartAdapter:
//
//   <div className="relative"> <YourChart/> <MaxAiWidget bars={bars} adapter={adapter}/> </div>
//
// It mounts the SAME provider, overlay layer, signals rail and toggle as the
// standalone view, just smaller. Toggle off and only the small pill remains.
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "../host";
import type { Bar, ChartAdapter, Detection, MaxAiStatus } from "../types";
import { MaxAiProvider, useMaxAi } from "../core/MaxAiProvider";
import { MaxAiMark, MaxAiToggle } from "../core/MaxAiToggle";
import { OverlayLayer } from "../core/OverlayLayer";
import { SignalsRail } from "../core/SignalsRail";
import { detect } from "../core/detect";

export interface MaxAiWidgetProps {
  bars: Bar[];
  adapter: ChartAdapter | null;
  /** Supply detections from a real source; defaults to the mock detector. */
  detections?: Detection[];
  status?: MaxAiStatus;
  defaultEnabled?: boolean;
  persist?: boolean;
  /** Where the control pill sits, and how far from that corner. */
  corner?: "top-right" | "top-left";
  inset?: { x: number; y: number };
  defaultRailOpen?: boolean;
  /** Tells the host chart when Max AI turns on or off, so it can quiet its own
   *  on-chart furniture (Sigma hides callout / thesis bubbles by default). */
  onEnabledChange?: (enabled: boolean) => void;
}

export function MaxAiWidget({
  bars,
  adapter,
  detections,
  status,
  defaultEnabled = true,
  persist = true,
  corner = "top-right",
  inset = { x: 64, y: 8 },
  defaultRailOpen = false,
  onEnabledChange,
}: MaxAiWidgetProps) {
  const found = useMemo(() => detections ?? detect(bars), [detections, bars]);
  return (
    <MaxAiProvider
      detections={found}
      status={status ?? (bars.length ? "ready" : "empty")}
      defaultEnabled={defaultEnabled}
      persist={persist}
    >
      {onEnabledChange && <EnabledReporter onChange={onEnabledChange} />}
      <OverlayLayer adapter={adapter} compact />
      <WidgetPill corner={corner} inset={inset} defaultRailOpen={defaultRailOpen} />
    </MaxAiProvider>
  );
}

function EnabledReporter({ onChange }: { onChange: (enabled: boolean) => void }) {
  const { enabled } = useMaxAi();
  const ref = useRef(onChange);
  ref.current = onChange;
  useEffect(() => ref.current(enabled), [enabled]);
  return null;
}

function WidgetPill({
  corner,
  inset,
  defaultRailOpen,
}: {
  corner: NonNullable<MaxAiWidgetProps["corner"]>;
  inset: NonNullable<MaxAiWidgetProps["inset"]>;
  defaultRailOpen: boolean;
}) {
  const { enabled, detections, status } = useMaxAi();
  const [open, setOpen] = useState(defaultRailOpen);
  const right = corner === "top-right";
  return (
    <div
      className={cn("absolute z-20 flex w-[248px] max-w-[calc(100%-16px)] flex-col", right ? "items-end" : "items-start")}
      style={{ top: inset.y, [right ? "right" : "left"]: inset.x }}
    >
      <div className="flex h-7 items-center gap-2 rounded-lg border border-[#232723] bg-[#151815]/95 pl-2 pr-1.5 backdrop-blur-md">
        <MaxAiMark className="text-[10.5px]" />
        <MaxAiToggle size="sm" showState={false} />
        {enabled && (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-label={open ? "Hide signals" : "Show signals"}
            className="flex items-center gap-1 rounded px-1 text-[10px] font-extrabold tabular-nums text-[#c9d1c9] transition hover:text-white"
          >
            {status === "ready" ? detections.length : "–"}
            <ChevronDown
              size={12}
              className={cn("transition-transform duration-150", open && "rotate-180")}
            />
          </button>
        )}
      </div>
      {enabled && open && (
        <div className="mt-1.5 w-full animate-sigma-overlay-in rounded-xl border border-[#232723] bg-[#151815]/95 p-2.5 backdrop-blur-md">
          <SignalsRail compact />
        </div>
      )}
    </div>
  );
}
