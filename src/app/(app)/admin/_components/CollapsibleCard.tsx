"use client";

// CollapsibleCard — same cue-card chrome as the dashboard's
// `Card` helper, but with a click-to-expand header. Used for
// surfaces that are useful but heavy (the Points Playbook's 13
// editable rows) so they don't dominate the dashboard's vertical
// space by default. Premium press/hover treatment matches the
// rest of the redesigned admin chrome.
//
// State is local — each instance owns its own open/closed flag,
// initialized from `defaultOpen` (defaults to false).

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

interface CollapsibleCardProps {
  title: string;
  subtitle?: string;
  /** Optional badge/text shown to the right of the chevron in
   *  the collapsed header — e.g. a count of items inside. */
  summary?: React.ReactNode;
  accent?: "brand";
  defaultOpen?: boolean;
  children: React.ReactNode;
}

export function CollapsibleCard({
  title,
  subtitle,
  summary,
  accent,
  defaultOpen = false,
  children,
}: CollapsibleCardProps) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <section
      className={cn(
        "rounded-2xl border bg-ink-900/30 overflow-hidden",
        "transition-colors duration-150",
        accent === "brand"
          ? "border-green-500/25 hover:border-green-500/40"
          : "border-ink-700/80 hover:border-ink-600"
      )}
      style={
        accent === "brand" && open
          ? {
              boxShadow:
                "0 0 32px -16px rgba(74, 222, 128, 0.25), inset 0 0 0 1px rgba(74, 222, 128, 0.03)",
            }
          : undefined
      }
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={cn(
          "w-full flex items-center gap-3 px-5 py-4 text-left group",
          "transition-colors duration-150 active:scale-[0.997]",
          "hover:bg-ink-900/40"
        )}
      >
        <div className="min-w-0 flex-1">
          <h2 className="text-[14px] font-extrabold text-white tracking-tight">
            {title}
          </h2>
          {subtitle && (
            <p className="text-[11.5px] text-ink-400 leading-snug mt-0.5">
              {subtitle}
            </p>
          )}
        </div>
        {summary && (
          // Chip-style summary — reads at a glance even when the
          // card is collapsed. Brand-green tint when the card has
          // accent="brand"; neutral ink otherwise. The group-hover
          // brightens the chip in sync with the header lift.
          <div
            className={cn(
              "shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11.5px] font-bold transition-colors duration-150",
              accent === "brand"
                ? "border-green-500/40 bg-green-500/10 text-green-300 group-hover:border-green-500/55 group-hover:bg-green-500/15"
                : "border-ink-700/70 bg-ink-900/50 text-ink-200 group-hover:border-ink-600 group-hover:text-white"
            )}
          >
            {summary}
          </div>
        )}
        <ChevronDown
          size={16}
          className={cn(
            "shrink-0 text-ink-400 group-hover:text-white transition-transform duration-200 ease-out",
            open && "rotate-180"
          )}
        />
      </button>
      {open && (
        <div className="px-5 pb-5 pt-2 border-t border-ink-800/60">
          {children}
        </div>
      )}
    </section>
  );
}
