"use client";

// Shared "Create Clip" pill — the hollow Σ + label button used:
//   • Inside the immersive ClipViewerModal (bottom-center over a
//     full-bleed video) — `variant="blue"` + `compact`, upsized via
//     className to the locked 52×52 rounded-2xl icon-only Σ tile
//     (the label would fight the full-bleed video).
//   • Inside the inline ClipsFeed item (when present) — `variant="blue"`.
//   • On every ENDED + recorded space card — anywhere PostCard or
//     /streams renders one — wrapped by `<ClipButton>` —
//     `variant="green"` so it reads as a feed-native action,
//     consistent with the rest of the timeline's green accents.
//
// One source of truth for the chrome (size, border, glow, font,
// Σ + "Create Clip" label). Color swaps are the only legal
// variation; the rest is fixed so the button looks identical
// across surfaces.
//
// Mobile compact mode:
//   `compactOnMobile` swaps the layout to a 36×36 rounded-square
//   icon-only button below the `lg` breakpoint, matching the
//   feed's other inline action buttons in size and shape. The
//   "Create Clip" label is dropped on mobile because the Σ glyph
//   is recognizable on its own and the full pill was visually
//   dominating the timeline's space cards. On `lg+` viewports the
//   full pill renders unchanged.

import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export type CreateClipPillVariant = "blue" | "green";

interface CreateClipPillProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  /** Default `"blue"` to match the ClipViewerModal — the visual
   *  the design spec was built around. PostCard / /streams
   *  Replays / profile cards override to `"green"` because the
   *  blue reads off-brand against the timeline's accent system. */
  variant?: CreateClipPillVariant;
  /** When true, the button renders as a compact 36×36 Σ-only
   *  rounded square below `lg` and the full pill at `lg+`. Used
   *  by `<ClipButton>` on timeline / profile / /streams space
   *  cards so the green pill doesn't dominate mobile feed cards.
   *  The ClipViewerModal doesn't use this — it passes `compact`
   *  plus an h-[52px] w-[52px] rounded-2xl className override, so
   *  the viewer CTA is always an icon-only Σ tile. */
  compactOnMobile?: boolean;
  /** When true, the button is ALWAYS a compact Σ-only rounded square (no
   *  "Create Clip" label) at every viewport — for tight surfaces like the
   *  /streams replay-card thumbnail (36×36 default) or the ClipViewerModal
   *  CTA (upsized via className). Takes precedence over `compactOnMobile`. */
  compact?: boolean;
}

/** Tailwind-friendly recipes per variant. Kept in a map (not
 *  inline conditionals) so the diff between blue and green is one
 *  data table rather than a nested cn() ternary. */
const VARIANT_RECIPES: Record<
  CreateClipPillVariant,
  {
    border: string;
    text: string;
    hoverBg: string;
    boxShadow: string;
  }
> = {
  blue: {
    border: "border-blue-400/80 hover:border-blue-300",
    text: "text-blue-200 hover:text-white",
    hoverBg: "hover:bg-blue-500/20",
    boxShadow:
      "0 0 18px rgba(96, 165, 250, 0.35), inset 0 0 12px rgba(96, 165, 250, 0.10)",
  },
  green: {
    border: "border-green-400/80 hover:border-green-300",
    text: "text-green-200 hover:text-white",
    hoverBg: "hover:bg-green-500/20",
    boxShadow:
      "0 0 18px rgba(74, 222, 128, 0.35), inset 0 0 12px rgba(74, 222, 128, 0.10)",
  },
};

export function CreateClipPill({
  variant = "blue",
  compactOnMobile = false,
  compact = false,
  className,
  style,
  ...buttonProps
}: CreateClipPillProps) {
  const recipe = VARIANT_RECIPES[variant];
  return (
    <button
      type="button"
      aria-label={buttonProps["aria-label"] ?? "Create Clip"}
      {...buttonProps}
      className={cn(
        "inline-flex items-center justify-center transition border-2 bg-black/55 backdrop-blur-md font-extrabold tracking-wide",
        recipe.border,
        recipe.text,
        recipe.hoverBg,
        // Size + shape: `compact` = always a 36×36 Σ-only square; else
        // `compactOnMobile` = square below `lg` and full 44px pill at `lg+`;
        // else always the full pill. (Compact hides the label + collapses gap.)
        compact
          ? "h-8 w-8 rounded-lg gap-0 px-0 text-xs"
          : compactOnMobile
            ? "h-9 w-9 rounded-lg gap-0 px-0 text-xs lg:h-11 lg:w-auto lg:rounded-full lg:gap-2 lg:px-5 lg:text-sm"
            : "h-11 px-5 rounded-full gap-2 text-sm",
        className
      )}
      style={{
        boxShadow: recipe.boxShadow,
        ...style,
      }}
    >
      <span
        className="font-black leading-none"
        style={{
          fontSize: 18,
          fontFamily:
            "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
        }}
      >
        Σ
      </span>
      {/* Label: hidden always when `compact`; hidden on mobile (returns at `lg+`)
          when `compactOnMobile`; otherwise always shown. */}
      <span
        className={
          compact ? "hidden" : compactOnMobile ? "hidden lg:inline" : "inline"
        }
      >
        Create Clip
      </span>
    </button>
  );
}
