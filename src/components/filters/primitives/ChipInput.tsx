"use client";

// ChipInput — every place a value is TYPED into Sigma Filters: Search and
// Exclude Keywords, Include Twitter Handles, Sigma Handles
// (docs/sigma-filters-design-2026-11-04.md §3.8). The Enter-to-add pattern of
// src/components/bagwork/PostBountyModal.tsx:759-764, grown into chips:
//   • Enter or comma adds; a pasted "a, b, c" adds all three;
//   • Backspace on an empty input removes the last chip;
//   • each chip has an × labelled "Remove <value>";
//   • an optional mode switch at the left edge (Sigma Handles: Include /
//     Exclude), and an optional suggestions list (a combobox — focus stays in
//     the input; arrows move, Enter picks, Esc closes the list only).
//
// ONE chip style, two variants, used everywhere a chip is typed in — so an
// include Sigma Handle chip looks exactly like a Search Keywords chip, and an
// exclude one exactly like an Exclude Keywords chip (§3.5):
//   include  bg #161916, 1px green-400/55, text green-300
//   exclude  bg #161916, 1px rose-400/40, text rose-300/80, line-through
//
// The parent owns the list and the validation: `onAdd` returns an error
// message, or null once the value is in.

import { useId, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Popover } from "./Popover";
import { FOCUS_RING } from "./styles";

export type ChipVariant = "include" | "exclude";

export type ChipItem = {
  key: string;
  text: string;
  variant: ChipVariant;
  /** A leading mode glyph ("@" / "−@"); clicking it calls onFlip. */
  glyph?: string;
};

export type Suggestion = { value: string; label: string; sub?: string | null };

export function TypedChip({
  item,
  onRemove,
  onFlip,
  disabled = false,
}: {
  item: ChipItem;
  onRemove?: () => void;
  onFlip?: () => void;
  disabled?: boolean;
}) {
  const exclude = item.variant === "exclude";
  return (
    <span
      className={cn(
        "inline-flex h-6 max-w-full items-center gap-1 rounded-md border bg-[#161916] pl-1.5 text-[11.5px] font-bold",
        onRemove ? "pr-0.5" : "pr-1.5",
        exclude ? "border-rose-400/40 text-rose-300/80" : "border-green-400/55 text-green-300"
      )}
    >
      {item.glyph &&
        (onFlip && !disabled ? (
          <button
            type="button"
            onClick={onFlip}
            aria-label={exclude ? `Include @${item.text} instead` : `Exclude @${item.text} instead`}
            title={exclude ? "Excluded — click to include" : "Included — click to exclude"}
            className={cn("-ml-0.5 -mr-1 rounded px-0.5 font-mono transition hover:bg-[#1e221e]", FOCUS_RING)}
          >
            {item.glyph}
          </button>
        ) : (
          <span className="-mr-1 font-mono">{item.glyph}</span>
        ))}
      <span className={cn("truncate", exclude && "line-through decoration-rose-300/60")}>{item.text}</span>
      {onRemove && !disabled && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${item.glyph ? "@" : ""}${item.text}`}
          className={cn(
            "inline-flex h-5 w-5 items-center justify-center rounded text-current opacity-70 transition hover:bg-[#1e221e] hover:opacity-100",
            FOCUS_RING
          )}
        >
          <X size={11} aria-hidden />
        </button>
      )}
    </span>
  );
}

export function ChipInput({
  inputId,
  ariaLabel,
  describedBy,
  chips,
  onAdd,
  onRemove,
  onFlip,
  placeholder,
  disabled = false,
  cap,
  leading,
  suggestions,
  onQueryChange,
  onPickSuggestion,
  splitOnComma = true,
}: {
  inputId?: string;
  ariaLabel: string;
  describedBy?: string;
  chips: ChipItem[];
  /** Validate and add; return an error message, or null when added. */
  onAdd: (raw: string) => string | null;
  onRemove: (key: string) => void;
  onFlip?: (key: string) => void;
  placeholder: string;
  disabled?: boolean;
  cap?: number;
  /** Rendered at the input's left edge (Sigma Handles' Include / Exclude). */
  leading?: ReactNode;
  suggestions?: Suggestion[];
  onQueryChange?: (q: string) => void;
  onPickSuggestion?: (value: string) => string | null;
  splitOnComma?: boolean;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  /** Esc / an outside press closes the list until the text changes. */
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(-1);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const errId = useId();
  const atCap = cap !== undefined && chips.length >= cap;
  const items = suggestions ?? [];
  const listOpen = focused && !dismissed && !disabled && text.trim() !== "" && items.length > 0;
  const activeIdx = active < items.length ? active : -1;

  const setQuery = (q: string) => {
    setText(q);
    setActive(-1);
    setDismissed(false);
    onQueryChange?.(q);
  };

  /** `pending`: chips added earlier in this same handler (a pasted list),
   *  which `chips` from this render does not hold yet. */
  const add = (raw: string, pending = 0): boolean => {
    if (!raw.trim()) return false;
    if (cap !== undefined && chips.length + pending >= cap) {
      setError(`Up to ${cap}. Remove one to add another.`);
      return false;
    }
    const err = onAdd(raw);
    setError(err);
    return err === null;
  };

  const pick = (value: string) => {
    if (atCap) {
      setError(`Up to ${cap}. Remove one to add another.`);
      return;
    }
    const err = onPickSuggestion ? onPickSuggestion(value) : onAdd(value);
    setError(err);
    if (err === null) setQuery("");
  };

  /** Add each comma-separated part of `v`; the last one too when `complete`
   *  (Enter), else it stays in the input as the text being typed. Stops at
   *  the first part refused (the cap, a duplicate) and leaves it, and
   *  everything after it, in the input with its error showing. The parent
   *  checks duplicates against its latest draft, so a part repeated within
   *  the paste is refused too. */
  const addParts = (v: string, complete: boolean) => {
    setError(null);
    const parts = v.split(",");
    const n = complete ? parts.length : parts.length - 1;
    let added = 0;
    for (let i = 0; i < n; i++) {
      if (!parts[i].trim()) continue;
      if (!add(parts[i], added)) {
        setQuery(parts.slice(i).join(","));
        return;
      }
      added++;
    }
    setQuery(complete ? "" : parts[parts.length - 1]);
  };

  const onChange = (v: string) => {
    if (splitOnComma && v.includes(",")) {
      addParts(v, false);
      return;
    }
    setError(null);
    setQuery(v);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // An input method is composing (CJK names): its Enter confirms a
    // candidate, its Backspace edits the composition and its Esc cancels the
    // candidate — none is ours, and that Esc must not reach the dialog either.
    if (e.nativeEvent.isComposing || e.keyCode === 229) {
      if (e.key === "Escape") e.stopPropagation();
      return;
    }
    if (listOpen && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      const n = items.length;
      setActive((i) => {
        const cur = i < n ? i : -1;
        return e.key === "ArrowDown" ? (cur + 1) % n : cur <= 0 ? n - 1 : cur - 1;
      });
      return;
    }
    if (listOpen && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setDismissed(true);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (listOpen && activeIdx >= 0) {
        pick(items[activeIdx].value);
        return;
      }
      // A refused paste leaves "b, c," behind: still a list, never one value
      // (a keyword "b, c," would match no row and empty the board).
      if (splitOnComma && text.includes(",")) addParts(text, true);
      else if (add(text)) setQuery("");
      return;
    }
    if (e.key === "Backspace" && text === "" && chips.length > 0) {
      e.preventDefault();
      onRemove(chips[chips.length - 1].key);
      setError(null);
    }
  };

  return (
    <div className="min-w-0">
      <div
        ref={wrapRef}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) {
            e.preventDefault();
            inputRef.current?.focus();
          }
        }}
        className={cn(
          "flex min-h-8 w-full flex-wrap items-center gap-1 rounded-lg border bg-[#161916] px-1 py-[3px] transition",
          error ? "border-rose-400/70" : "border-[#232723] focus-within:border-green-400/50",
          disabled && "cursor-not-allowed opacity-40"
        )}
      >
        {leading}
        {chips.map((c) => (
          <TypedChip
            key={c.key}
            item={c}
            disabled={disabled}
            onRemove={() => {
              onRemove(c.key);
              setError(null);
              // The × unmounts with its chip; keep focus in the field
              // rather than letting it fall to <body>, outside the modal.
              inputRef.current?.focus();
            }}
            onFlip={
              onFlip
                ? () => {
                    onFlip(c.key);
                    setError(null);
                  }
                : undefined
            }
          />
        ))}
        <input
          ref={inputRef}
          id={inputId}
          value={text}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={atCap ? `Limit reached (${cap})` : placeholder}
          aria-label={ariaLabel}
          aria-describedby={[describedBy, error ? errId : null].filter(Boolean).join(" ") || undefined}
          aria-invalid={error ? true : undefined}
          autoComplete="off"
          spellCheck={false}
          {...(suggestions
            ? {
                role: "combobox",
                "aria-autocomplete": "list" as const,
                "aria-expanded": listOpen,
                "aria-controls": listOpen ? listId : undefined,
                "aria-activedescendant": listOpen && activeIdx >= 0 ? `${listId}-${activeIdx}` : undefined,
              }
            : {})}
          className="h-6 min-w-[120px] flex-1 bg-transparent px-1.5 text-[12px] text-white placeholder:text-[#6b736b] focus:outline-none disabled:cursor-not-allowed"
        />
      </div>
      {error && (
        <p id={errId} aria-live="polite" className="mt-1 text-[11px] font-semibold text-rose-300">
          {error}
        </p>
      )}
      {suggestions && (
        <Popover
          anchorRef={wrapRef}
          open={listOpen}
          onClose={() => setDismissed(true)}
          focusOnOpen={false}
          matchWidth
          role="listbox"
          id={listId}
          aria-label={`${ariaLabel} suggestions`}
          className="max-h-56 overflow-y-auto"
        >
          {items.map((s, i) => (
            <div
              key={s.value}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === activeIdx}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(s.value)}
              className={cn(
                "flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2.5 text-[12px]",
                i === activeIdx ? "bg-[#1e221e] text-white" : "text-[#c9d1c9]"
              )}
            >
              <span className="font-bold">{s.label}</span>
              {s.sub && <span className="truncate text-[#8b938b]">{s.sub}</span>}
            </div>
          ))}
        </Popover>
      )}
    </div>
  );
}
