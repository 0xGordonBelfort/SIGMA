"use client";

/* ── Top-rail category dropdown ──────────────────────────────────
 * The "Trending ▾" button in the top bar. Opening it lists every
 * TRENDING_CATEGORIES signal — including "Trending Now" (blue world /
 * multi-DEX, blue label) and "Trending Sigma" (clean Σ badge) — alongside
 * Top Gainers, Top Volume, Golden Hour, etc. Picking one re-themes +
 * re-ranks the host page's carousel. Closes on outside-click or Escape.
 *
 * Round 32 (item 7): extracted from LaunchpadPageLayout into its own
 * module so the SHELL (TopBarContext's default trending slot) can import
 * it without pulling the whole Terminal into every page's bundle.
 * LaunchpadPageLayout re-exports it, so existing imports keep working. */

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { SigmaBadge } from "@/components/ui/SigmaBadge";
import {
  TRENDING_CATEGORIES,
  type TrendingCategory,
} from "./TrendingCueRail";

export function TopRailCategoryDropdown({
  value,
  onChange,
}: {
  value: TrendingCategory;
  onChange: (c: TrendingCategory) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const current =
    TRENDING_CATEGORIES.find((c) => c.id === value) ?? TRENDING_CATEGORIES[0];

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const CurrentIcon = current.icon;
  // The two "Trending" signals carry a colored label (blue / green); the rest
  // keep the neutral label + accent icon tile, exactly as before.
  const tintCurrent = current.id === "trending" || current.id === "sigma";

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={current.label}
        title={current.label}
        className={cn(
          // Icon-only closed state (round 16, in its top-header home): just
          // the selected category's glyph tile + the ▼ — no text label. The
          // open list keeps icon + name per row. h-10 matches the kit bar's
          // control height.
          "flex items-center gap-1.5 px-2.5 h-10 rounded-lg bg-ink-800 border transition-all duration-200 ease-out",
          open
            ? cn(current.accent.border, current.accent.text)
            : cn(
                "border-ink-700 hover:border-ink-600",
                tintCurrent ? current.accent.text : "text-ink-200 hover:text-white"
              )
        )}
      >
        {current.id === "sigma" ? (
          <SigmaBadge size={20} title={current.label} />
        ) : (
          <span
            className={cn(
              "inline-flex h-5 w-5 items-center justify-center rounded-md border",
              current.accent.border,
              current.accent.bg,
              current.accent.text
            )}
          >
            <CurrentIcon size={12} />
          </span>
        )}
        <ChevronDown
          size={14}
          className={cn(
            "text-ink-400 transition-transform duration-200",
            open && "rotate-180"
          )}
        />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-[calc(100%+6px)] z-50 w-56 overflow-hidden rounded-xl border border-ink-700 bg-ink-800 p-1 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85)]"
        >
          {TRENDING_CATEGORIES.map((c) => {
            const Icon = c.icon;
            const selected = c.id === value;
            const tint = c.id === "trending" || c.id === "sigma";
            return (
              <button
                key={c.id}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                onClick={() => {
                  onChange(c.id);
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-[12.5px] font-semibold transition-colors",
                  selected ? "bg-white/[0.06]" : "hover:bg-white/[0.04]"
                )}
              >
                {c.id === "sigma" ? (
                  <SigmaBadge size={22} title={c.label} />
                ) : (
                  <span
                    className={cn(
                      "inline-flex h-6 w-6 items-center justify-center rounded-md border",
                      c.accent.border,
                      c.accent.bg,
                      c.accent.text
                    )}
                  >
                    <Icon size={13} />
                  </span>
                )}
                <span
                  className={cn(
                    "flex-1",
                    tint ? c.accent.text : selected ? "text-white" : "text-ink-200"
                  )}
                >
                  {c.label}
                </span>
                {selected && <Check size={14} className={c.accent.text} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
