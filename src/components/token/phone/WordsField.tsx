"use client";

// Where a drawer is written in: a thesis (Create Thesis), and a market's
// question (SeedMarket). The words stand bare on the glass, with no box round
// them, and what the drawer suggests is greyed out in their place until a tap.
//
// The founder, 2026-12-24: the text field reads better without a border, and a
// tap on it takes the greyed words away and leaves a cursor to type at.

import type { RefObject } from "react";
import { cn } from "@/lib/utils";

export function WordsField({
  label,
  suggestion,
  value,
  maxLength,
  rows,
  box,
  onChange,
}: {
  label: string;
  /** Greyed out while nothing is written; gone while the reader is in the box. */
  suggestion: string;
  value: string;
  maxLength: number;
  rows: 2 | 3;
  /** The box itself, for a drawer that sends the reader to it. */
  box?: RefObject<HTMLTextAreaElement | null>;
  onChange: (words: string) => void;
}) {
  return (
    <textarea
      ref={box}
      aria-label={label}
      placeholder={suggestion}
      rows={rows}
      maxLength={maxLength}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn(
        "box-border block w-full resize-none break-words border-0 bg-transparent p-0 text-[17px] font-medium leading-[25.5px] text-white outline-none placeholder:text-[#8b938b] focus:placeholder:text-transparent",
        rows === 3 ? "min-h-[76px]" : "min-h-[51px]"
      )}
    />
  );
}
