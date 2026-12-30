"use client";

// The search box over a drawer's list: people, or the reader's own positions.

import { Search, X } from "lucide-react";
import { PANE } from "@/components/token/phone/TargetField";
import { cn } from "@/lib/utils";
import p from "./people.module.css";

export function Find({ value, onChange, of = "people" }: { value: string; onChange: (typed: string) => void; of?: string }) {
  return (
    <div className={cn(p.find, PANE)}>
      <Search size={16} strokeWidth={2.4} aria-hidden="true" />
      <input
        type="text"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        placeholder="Search"
        aria-label={`Search ${of}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
      {value ? (
        <button type="button" aria-label="Clear the search" onClick={() => onChange("")}>
          <X size={16} strokeWidth={2.4} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
