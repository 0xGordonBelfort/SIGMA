"use client";

// FilterChip — one pressable chip: a protocol, a quote token, a socials
// toggle, a Display view. Built from the DEX View toggle
// (DexScreener.tsx:2788-2810), restyled per docs/sigma-filters-design-2026-11-04.md §3.8:
//   off      bg #161916, 1px #232723, text #c9d1c9
//   on       bg-green-500/20 text-green-300, inset ring rgba(74,222,128,.45)
//            (TradeSettingsPanel.tsx:281)
//   disabled 40% opacity, plus a micro-tag under it ("No data yet" / "Not
//            used on this tab") as real text, linked by aria-describedby.
// `aria-pressed` carries the state. A disabled chip keeps showing its real
// state — it is not reset to "off" — because the set still holds it.
//
// `tone` (protocol chips) replaces the green "on" with the protocol's own
// colour, as the Axiom reference wears it (founder 2026-11-04): text in the
// colour, its border at 45%, a 9% wash behind. Off stays the neutral chip.
//
// ProtocolTile — the 16×16 square tile a protocol chip leads with. Square,
// rounded-[4px], never rounded-full (scripts/verify-square-branding.ts).

import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { FOCUS_RING, MICRO_TAG } from "./styles";

export function FilterChip({
  label,
  pressed,
  onToggle,
  icon,
  disabled = false,
  reason,
  block = false,
  centered = false,
  filterKey,
  highlighted = false,
  title,
  ariaLabel,
  tone,
}: {
  label: ReactNode;
  pressed: boolean;
  onToggle: () => void;
  icon?: ReactNode;
  disabled?: boolean;
  /** Why it is disabled — rendered under the chip. */
  reason?: string | null;
  /** Fill the grid cell (socials toggles, Display chips). */
  block?: boolean;
  centered?: boolean;
  filterKey?: string;
  highlighted?: boolean;
  title?: string;
  ariaLabel?: string;
  /** A `#rrggbb` colour that wears the "on" state instead of green. */
  tone?: string;
}) {
  const reasonId = useId();
  const showReason = disabled && !!reason;
  const toned = pressed && !!tone;
  return (
    <div className={cn("flex min-w-0 flex-col items-start gap-0.5", block && "items-stretch")}>
      <button
        type="button"
        aria-pressed={pressed}
        aria-label={ariaLabel}
        aria-describedby={showReason ? reasonId : undefined}
        disabled={disabled}
        title={title}
        data-filter-key={filterKey}
        onClick={onToggle}
        style={toned ? { color: tone, borderColor: `${tone}73`, backgroundColor: `${tone}17` } : undefined}
        className={cn(
          "inline-flex h-8 min-w-0 max-w-full items-center gap-1.5 rounded-lg border px-3 text-[12px] font-bold transition",
          FOCUS_RING,
          block && "w-full",
          centered && "justify-center",
          toned
            ? ""
            : pressed
              ? "border-transparent bg-green-500/20 text-green-300 shadow-[inset_0_0_0_1px_rgba(74,222,128,0.45)]"
              : "border-[#232723] bg-[#161916] text-[#c9d1c9]",
          !disabled && !pressed && "hover:border-[#2c322c] hover:bg-[#1e221e] hover:text-white",
          !disabled && toned && "hover:brightness-125",
          !disabled && pressed && !toned && "hover:bg-green-500/25",
          disabled && "cursor-not-allowed opacity-40",
          highlighted && "ring-2 ring-green-400/70"
        )}
      >
        {icon && <span className="inline-flex shrink-0 items-center">{icon}</span>}
        <span className="truncate">{label}</span>
      </button>
      {showReason && (
        <span id={reasonId} className={cn(MICRO_TAG, "px-0.5", block && centered && "text-center")}>
          {reason}
        </span>
      )}
    </div>
  );
}

export function ProtocolTile({ color, label }: { color: string; label: string }) {
  return (
    <span
      aria-hidden
      className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] text-[9px] font-black leading-none text-[#0e100e]"
      style={{ backgroundColor: color }}
    >
      {label.charAt(0).toUpperCase()}
    </span>
  );
}
