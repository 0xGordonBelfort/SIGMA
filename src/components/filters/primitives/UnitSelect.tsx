"use client";

// UnitSelect — the 36px unit picker inside the Age input's right edge,
// s / m / h / d on each side as Axiom shows (docs/sigma-filters-design-2026-11-04.md
// §3.5, §3.8). Its menu portals through PortalRootProvider (Popover), so it
// stays inside the modal's focus trap and above the plate.

import { useId, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { AGE_UNITS, type AgeUnit } from "@/lib/filters/parse";
import { cn } from "@/lib/utils";
import { Popover } from "./Popover";
import { FOCUS_RING } from "./styles";

const UNIT_NAME: Record<AgeUnit, string> = { s: "seconds", m: "minutes", h: "hours", d: "days" };

export function UnitSelect({
  value,
  onChange,
  ariaLabel,
  disabled = false,
}: {
  value: AgeUnit;
  onChange: (u: AgeUnit) => void;
  /** "Age minimum unit" (doc §3.9). */
  ariaLabel: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  return (
    <>
      <button
        ref={btnRef}
        type="button"
        disabled={disabled}
        aria-label={`${ariaLabel}: ${UNIT_NAME[value]}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className={cn(
          "absolute right-1 top-1/2 inline-flex h-6 w-9 -translate-y-1/2 items-center justify-center gap-0.5 rounded-md bg-[#1e221e] text-[11.5px] font-bold text-[#c9d1c9] transition hover:text-white disabled:cursor-not-allowed",
          FOCUS_RING
        )}
      >
        {value}
        <ChevronDown size={11} aria-hidden />
      </button>
      <Popover
        anchorRef={btnRef}
        open={open}
        onClose={() => setOpen(false)}
        align="end"
        role="listbox"
        id={listId}
        aria-label={ariaLabel}
        className="min-w-[112px]"
      >
        {AGE_UNITS.map((u) => {
          const on = u === value;
          return (
            <button
              key={u}
              type="button"
              role="option"
              aria-selected={on}
              onClick={() => {
                onChange(u);
                setOpen(false);
                btnRef.current?.focus();
              }}
              className={cn(
                "flex h-8 w-full items-center justify-between gap-3 rounded-lg px-2.5 text-left text-[12px] font-semibold transition focus:outline-none",
                on
                  ? "text-green-300 hover:bg-[#1e221e] focus:bg-[#1e221e]"
                  : "text-[#c9d1c9] hover:bg-[#1e221e] hover:text-white focus:bg-[#1e221e] focus:text-white"
              )}
            >
              <span>
                <span className="font-bold">{u}</span>
                <span className="ml-1.5 text-[#8b938b]">{UNIT_NAME[u]}</span>
              </span>
              {on && <Check size={13} aria-hidden />}
            </button>
          );
        })}
      </Popover>
    </>
  );
}
