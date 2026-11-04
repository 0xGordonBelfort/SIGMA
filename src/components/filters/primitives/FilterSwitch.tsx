"use client";

// FilterSwitch — SettingsSwitch (src/components/chrome/TradeSettingsPanel.tsx:64-87)
// lifted, with the two sizes Sigma Filters needs and a disabled state
// (docs/sigma-filters-design-2026-11-04.md §3.8):
//   • nav     — h-5 w-9 track (the DEX nav, where `box` makes the whole h-10
//               square the hit box; and the modal's own toggle rows);
//   • toolbar — h-4 w-7 track (the Terminal column toolbar's h-7 chip row).
// Track off #2a2e2a, on green-500, white knob. `role="switch"` +
// `aria-checked`, which today's DEX "Sigma launches only" switch never had
// (DexScreener.tsx:2836-2858).

import { cn } from "@/lib/utils";
import { FOCUS_RING } from "./styles";

export function FilterSwitch({
  checked,
  onChange,
  ariaLabel,
  size = "nav",
  disabled = false,
  id,
  title,
  describedBy,
  className,
  box,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
  size?: "nav" | "toolbar";
  disabled?: boolean;
  id?: string;
  title?: string;
  describedBy?: string;
  className?: string;
  /** Classes for a hit box around the track (the DEX nav's h-10 w-10
   *  square). The whole box is the switch; the track is drawn inside it. */
  box?: string;
}) {
  const nav = size === "nav";
  const track = cn(
    "relative shrink-0 rounded-full transition-colors",
    nav ? "h-5 w-9" : "h-4 w-7",
    checked ? "bg-green-500" : "bg-[#2a2e2a]"
  );
  const knob = (
    <span
      aria-hidden
      className={cn(
        "absolute top-0.5 rounded-full bg-white transition-all",
        nav ? "h-4 w-4" : "h-3 w-3",
        checked ? (nav ? "left-[18px]" : "left-3.5") : "left-0.5"
      )}
    />
  );
  return (
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={checked}
      aria-label={ariaLabel}
      aria-describedby={describedBy}
      title={title}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        box ? cn("inline-flex shrink-0 items-center justify-center", box) : track,
        "disabled:cursor-not-allowed disabled:opacity-40",
        FOCUS_RING,
        className
      )}
    >
      {box ? (
        <span aria-hidden className={track}>
          {knob}
        </span>
      ) : (
        knob
      )}
    </button>
  );
}
