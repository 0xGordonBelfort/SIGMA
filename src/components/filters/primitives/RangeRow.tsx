"use client";

// RangeRow — one min / max field (docs/sigma-filters-design-2026-11-04.md §3.8).
// FilterRangeRow (DexScreener.tsx:2618-2662) lifted and restyled: the label
// with this tab's coverage tag, then Min and Max inputs (h-8, #161916 on
// #232723, focus green-400/50, inputMode decimal), a `$` or `%` adornment, and
// for Age a UnitSelect inside each input's right edge.
//
// Bounds stay RAW TEXT ("1.5m", "500k") — exactly what was typed is what a
// preset, an export and a share link carry (src/lib/filters/parse.ts). The
// row parses only to judge validity: min above max turns it red with "Min is
// above max", unreadable text says "Enter a number", and either blocks Apply
// (rangeError). A disabled field (no data, or no reader on this tab) shows
// why and accepts no input.
//
// `field` is any range control's shape, not only a registry FieldDef: the
// Sigma Contracts controls (Buyback share %, Holders share %) render through
// the same row, keyed by their `contracts.*` id (doc §6.2).

import { useId } from "react";
import type { FieldDef, TabCoverage } from "@/lib/filters/fields";
import type { AgeUnit } from "@/lib/filters/parse";
import { rangeError } from "@/lib/filters/predicate";
import type { AgeRange, Range } from "@/lib/filters/sigmaFilters";
import { cn } from "@/lib/utils";
import { FieldLabel } from "./SectionHeader";
import { INPUT, INPUT_INVALID } from "./styles";
import { UnitSelect } from "./UnitSelect";

export function RangeRow({
  field,
  value,
  coverage,
  onChange,
  highlighted = false,
}: {
  /** The label, the aria name ("Liquidity minimum"), the unit, and the key
   *  Find a filter and the Apply gate spot it by. */
  field: Pick<FieldDef, "label" | "name" | "unit"> & { key: string };
  value: Range | AgeRange;
  coverage: TabCoverage;
  onChange: (patch: Partial<AgeRange>) => void;
  highlighted?: boolean;
}) {
  const uid = useId();
  const disabled = !coverage.enabled;
  const error = disabled ? null : rangeError(value, field.unit);
  const errorId = `${uid}-err`;
  const reasonId = `${uid}-why`;
  const isAge = field.unit === "age" && "minUnit" in value;
  const describedBy = [reasonId, error ? errorId : null].filter(Boolean).join(" ");

  const input = (side: "min" | "max") => {
    const name = side === "min" ? "minimum" : "maximum";
    return (
      <div className="relative min-w-0 flex-1">
        {field.unit === "$" && (
          <span
            aria-hidden
            className={cn(
              "pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[12px] font-semibold text-[#8b938b]",
              disabled && "opacity-40"
            )}
          >
            $
          </span>
        )}
        <input
          id={side === "min" ? `${uid}-min` : undefined}
          value={value[side]}
          onChange={(e) => onChange({ [side]: e.target.value })}
          placeholder={side === "min" ? "Min" : "Max"}
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          aria-label={`${field.name} ${name}`}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
          className={cn(
            INPUT,
            field.unit === "$" && "pl-6",
            field.unit === "%" && "pr-7",
            isAge && "pr-11",
            error && INPUT_INVALID
          )}
        />
        {field.unit === "%" && (
          <span
            aria-hidden
            className={cn(
              "pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[12px] font-semibold text-[#8b938b]",
              disabled && "opacity-40"
            )}
          >
            %
          </span>
        )}
        {isAge && (
          <UnitSelect
            value={(side === "min" ? (value as AgeRange).minUnit : (value as AgeRange).maxUnit) as AgeUnit}
            onChange={(u) => onChange(side === "min" ? { minUnit: u } : { maxUnit: u })}
            ariaLabel={`${field.name} ${name} unit`}
            disabled={disabled}
          />
        )}
      </div>
    );
  };

  return (
    <div className="min-w-0">
      <FieldLabel
        label={field.label}
        htmlFor={`${uid}-min`}
        coverage={coverage}
        filterKey={field.key}
        highlighted={highlighted}
        reasonId={reasonId}
      />
      <div className="flex items-center gap-2">
        {input("min")}
        {input("max")}
      </div>
      {error && (
        <p id={errorId} role="alert" className="mt-1 text-[11px] font-semibold text-rose-300">
          {error}
        </p>
      )}
    </div>
  );
}
