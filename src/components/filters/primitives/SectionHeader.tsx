"use client";

// SectionHeader — a group heading inside a Sigma Filters section, with its
// count badge and group actions on the right ("Sigma only", "Select All",
// "Unselect All"). The heading itself IS TradeSettingsPanel's
// SettingsSectionHeader (TSP:56-62, exported for this): the mono uppercase
// 10px #8b938b label (docs/sigma-filters-design-2026-11-04.md §3.5).
//
// FieldLabel — the line above one field: its label on the left; on the
// right either its coverage tag for this tab ("DEX · Terminal", "Terminal
// only") or, for a disabled field, WHY it is disabled ("No data yet" / "Not
// used on this tab") as real text a screen reader announces (§3.9).

import type { ReactNode } from "react";
import { SettingsSectionHeader } from "@/components/chrome/TradeSettingsPanel";
import type { TabCoverage } from "@/lib/filters/fields";
import { NO_DATA_LABEL, NOT_ON_TAB_LABEL } from "@/lib/filters/fields";
import { cn } from "@/lib/utils";
import { MICRO_TAG } from "./styles";

export function SectionHeader({
  label,
  badge,
  actions,
  filterKey,
  highlighted = false,
}: {
  label: string;
  /** e.g. "3/17" — the group's selected / total. */
  badge?: string;
  actions?: ReactNode;
  /** The Find-a-filter key this heading answers to. */
  filterKey?: string;
  highlighted?: boolean;
}) {
  return (
    <div className="mb-1.5 flex items-center justify-between gap-2">
      <div
        data-filter-key={filterKey}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-md transition-colors",
          highlighted && "bg-green-500/15 ring-2 ring-green-400/50"
        )}
      >
        <SettingsSectionHeader label={label} />
        {badge && (
          <span className="rounded-full bg-[#1e221e] px-1.5 py-px font-mono text-[10px] font-bold tabular-nums text-[#c9d1c9]">
            {badge}
          </span>
        )}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
    </div>
  );
}

/** The reason text for a disabled field. */
export function reasonText(cov: TabCoverage): string | null {
  if (cov.enabled) return null;
  return cov.reason === "not-on-tab" ? NOT_ON_TAB_LABEL : NO_DATA_LABEL;
}

export function FieldLabel({
  label,
  htmlFor,
  coverage,
  extra,
  filterKey,
  highlighted = false,
  reasonId,
}: {
  label: string;
  htmlFor?: string;
  coverage: TabCoverage;
  /** Right-side extra, before the tag (e.g. a "3/10" counter). */
  extra?: ReactNode;
  filterKey?: string;
  highlighted?: boolean;
  /** id for the tag/reason, so inputs can aria-describedby it. */
  reasonId?: string;
}) {
  const reason = reasonText(coverage);
  const Tag = htmlFor ? "label" : "span";
  return (
    <div className="mb-1 flex min-h-[18px] items-baseline justify-between gap-2">
      <Tag
        htmlFor={htmlFor}
        data-filter-key={filterKey}
        className={cn(
          "rounded px-0.5 text-[12px] font-semibold transition-colors",
          coverage.enabled ? "text-[#c9d1c9]" : "text-[#8b938b]",
          highlighted && "bg-green-500/15 text-green-200 ring-2 ring-green-400/50"
        )}
      >
        {label}
      </Tag>
      <span className="flex shrink-0 items-baseline gap-2">
        {extra}
        <span id={reasonId} className={cn(MICRO_TAG, !coverage.enabled && "text-[#a3aba3]")}>
          {reason ?? coverage.tags.join(" · ")}
        </span>
      </span>
    </div>
  );
}
