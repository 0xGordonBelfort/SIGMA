"use client";

// 4-button segmented selector for the live-space view mode. Replaces
// the old hamburger dropdown. Each cell is equal width with an icon +
// label; the active cell flips to a white pill with black text. On
// narrow viewports the labels hide and we lean on the icons.

import { Mic, Users, Video, CandlestickChart } from "lucide-react";
import { cn } from "@/lib/utils";

export type ViewMode = "AUDIO" | "STAGE" | "PODCAST" | "TRADE";

const OPTIONS: { mode: ViewMode; label: string; Icon: typeof Mic }[] = [
  { mode: "AUDIO", label: "Audio", Icon: Mic },
  { mode: "STAGE", label: "Stage", Icon: Users },
  { mode: "PODCAST", label: "Podcast", Icon: Video },
  { mode: "TRADE", label: "Trade", Icon: CandlestickChart },
];

interface Props {
  value: ViewMode;
  onChange: (next: ViewMode) => void;
  /** Compact: hide labels on every breakpoint (icons only). Useful for
   *  the cramped podcast/audio top bars. Default false. */
  compact?: boolean;
}

export function ViewModeSelector({ value, onChange, compact }: Props) {
  return (
    <div
      role="radiogroup"
      aria-label="View mode"
      className="
        inline-flex p-1 rounded-2xl
        border border-ink-600 bg-ink-900/80 backdrop-blur-sm
      "
    >
      {OPTIONS.map(({ mode, label, Icon }) => {
        const active = value === mode;
        return (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(mode)}
            className={cn(
              "h-8 px-2.5 rounded-xl inline-flex items-center gap-1.5 text-xs font-bold transition",
              active
                ? "bg-white text-black shadow-[0_0_10px_rgba(255,255,255,0.18)]"
                : "text-ink-300 hover:text-white"
            )}
            title={label}
          >
            <Icon size={13} />
            <span className={compact ? "hidden" : "hidden md:inline"}>
              {label}
            </span>
          </button>
        );
      })}
    </div>
  );
}
