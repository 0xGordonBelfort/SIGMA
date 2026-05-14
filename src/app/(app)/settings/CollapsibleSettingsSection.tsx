// CollapsibleSettingsSection — accordion variant of SettingsSection.
//
// Used on the Settings page for sections whose content is long but
// rarely visited day-to-day (Notifications toggle list, Stream Setup
// RTMP keys + multi-streaming destinations). When closed the section
// renders as just the title row with a chevron on the right; when
// opened the body slides down with a smooth animation and the chevron
// rotates 180°.
//
// Animation technique: `grid-template-rows: 0fr → 1fr` on a wrapper
// with an `overflow-hidden` child. This is the modern way to animate
// to natural height without measuring DOM with JS — the grid track
// resolves to the child's intrinsic height when the row size is 1fr,
// and to zero when it's 0fr. The CSS transition between these two
// values produces a buttery height animation that works for any
// content size, including content that itself contains nested
// expanding regions (e.g. the per-followee reminders list inside
// NotificationsSettings).
//
// Padding-top on the inner card lives INSIDE the overflow-hidden
// wrapper so the gutter is part of the collapsing region — that way
// the closed state is flush against the heading with no orphaned
// margin, and the opened state has the same 12px breathing room
// every other SettingsSection has.
//
// Accessibility:
//   • The trigger is a real <button> with aria-expanded toggling
//   • aria-controls links the button to the panel's id
//   • The panel has role="region" + aria-labelledby to tie it back
//     to the heading for screen readers

"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

export function CollapsibleSettingsSection({
  title,
  subtitle,
  children,
  /** Whether the section is open on first render. Defaults to closed
   *  since the only callers (Notifications, Stream Setup) want a
   *  collapsed-by-default behavior to save vertical space. */
  defaultOpen = false,
  id,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
  id?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);

  // Stable IDs so aria-controls / aria-labelledby resolve correctly
  // even when the same title appears more than once on the page.
  const slug = (id ?? title.toLowerCase().replace(/\s+/g, "-")).trim();
  const headingId = `${slug}-heading`;
  const panelId = `${slug}-panel`;

  return (
    <section id={id} className={cn(id && "scroll-mt-6")}>
      {/* Trigger row — heading on the left, chevron on the right.
          We render this as a <button type="button"> so the entire
          row is one tap target (good for the +44px tap-size guideline
          on touch devices) and so keyboard users get focus + Enter
          / Space activation for free. */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={panelId}
        className="w-full flex items-start justify-between gap-3 text-left rounded-xl -mx-2 px-2 py-1 hover:bg-ink-900/40 transition"
      >
        <div className="min-w-0 flex-1">
          <h2
            id={headingId}
            className="text-lg font-extrabold tracking-tight text-white"
          >
            {title}
          </h2>
          {subtitle && (
            <p className="text-[13px] text-ink-400 leading-relaxed mt-0.5">
              {subtitle}
            </p>
          )}
        </div>
        <span
          className={cn(
            "shrink-0 mt-0.5 inline-flex h-8 w-8 items-center justify-center rounded-full border border-ink-700 bg-ink-900/60 text-ink-300 transition-transform duration-300 ease-out",
            open && "rotate-180"
          )}
          aria-hidden
        >
          <ChevronDown size={15} />
        </span>
      </button>

      {/* Collapsing panel — the grid-template-rows trick. Outer grid
          flips between `0fr` (collapsed) and `1fr` (expanded), and
          the inner child's intrinsic height tracks naturally with
          the CSS transition. `overflow-hidden` on the inner div clips
          the content during the animation so the next section
          doesn't visually overlap. */}
      <div
        id={panelId}
        role="region"
        aria-labelledby={headingId}
        className={cn(
          "grid transition-[grid-template-rows] duration-300 ease-out",
          open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
        )}
      >
        <div className="overflow-hidden">
          {/* `pt-3` is inside the hidden region so it disappears in
              the collapsed state — keeps the closed accordion flush
              against the heading with no orphaned 12px gutter. */}
          <div className="pt-3">
            <div className="rounded-2xl border border-ink-700 bg-ink-900/40 px-4 py-4">
              {children}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
