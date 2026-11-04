"use client";

// ChipGrid — a chip group: heading with its count badge and actions, a WELL
// holding the chip grid, and an optional "Show more N" that reveals the
// group's extra chips (docs/sigma-filters-design-2026-11-04.md §3.5, §3.8).
// The well paints no fill — one-tone rule (src/lib/ui/surface.ts:84-88) —
// and nothing in it is a hairline divider (NO_LINES).

import { useId, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { WELL } from "@/lib/ui/surface";
import { cn } from "@/lib/utils";
import { SectionHeader } from "./SectionHeader";
import { COUNT_BADGE, FOCUS_RING } from "./styles";

export function ChipGrid({
  label,
  badge,
  actions,
  filterKey,
  highlighted,
  gridClassName = "grid-cols-2 sm:grid-cols-3",
  children,
  more,
  moreCount = 0,
  moreSelected = 0,
  showMore = false,
  onShowMore,
}: {
  label: string;
  badge?: string;
  actions?: ReactNode;
  filterKey?: string;
  highlighted?: boolean;
  gridClassName?: string;
  children: ReactNode;
  /** The chips behind "Show more". */
  more?: ReactNode;
  moreCount?: number;
  /** How many of the hidden chips are selected — shown on the toggle so a
   *  selection is never invisible behind a collapsed group. */
  moreSelected?: number;
  showMore?: boolean;
  onShowMore?: (open: boolean) => void;
}) {
  const moreId = useId();
  return (
    <section aria-label={label}>
      <SectionHeader label={label} badge={badge} actions={actions} filterKey={filterKey} highlighted={highlighted} />
      <div className={cn(WELL, "p-3")}>
        <div className={cn("grid gap-x-2 gap-y-2", gridClassName)}>{children}</div>
        {more && showMore && (
          <div id={moreId} className={cn("mt-2 grid gap-x-2 gap-y-2", gridClassName)}>
            {more}
          </div>
        )}
        {more && moreCount > 0 && onShowMore && (
          <button
            type="button"
            aria-expanded={showMore}
            aria-controls={showMore ? moreId : undefined}
            onClick={() => onShowMore(!showMore)}
            className={cn(
              "mt-2.5 inline-flex h-7 items-center gap-1.5 rounded-lg px-2 text-[12px] font-bold text-[#c9d1c9] transition hover:bg-[#1e221e] hover:text-white",
              FOCUS_RING
            )}
          >
            {showMore ? "Show less" : `Show more ${moreCount}`}
            <ChevronDown size={13} className={cn("transition-transform", showMore && "rotate-180")} aria-hidden />
            {moreSelected > 0 && (
              <span className={COUNT_BADGE} aria-label={`${moreSelected} selected`}>
                {moreSelected}
              </span>
            )}
          </button>
        )}
      </div>
    </section>
  );
}
