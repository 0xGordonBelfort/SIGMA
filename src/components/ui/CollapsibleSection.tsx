"use client";

// Reusable collapsible section. Header row (label + optional badge)
// is always visible; chevron rotates 180° when expanded; children
// render below when open. Used by the Points Parlor's Playbook +
// Store cards on both the modal and the /parlor page.
//
// State is local — each instance manages its own open/closed flag.
// Controlled-component support could be added later via an optional
// `open` prop; for now the only requirement is per-section local
// expand/collapse, so we keep the API minimal.

import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

interface CollapsibleSectionProps {
  /** Header content rendered to the left of the chevron — typically
   *  a small icon + uppercase tracking label, optionally with a
   *  "Coming Soon" badge. */
  header: ReactNode;
  /** Body content shown when the section is open. */
  children: ReactNode;
  /** Initial open state. Defaults to true so the user sees content
   *  on first render (the section reads as "openable" rather than
   *  "hidden by default"). */
  defaultOpen?: boolean;
  /** Optional extra className applied to the outer wrapper. */
  className?: string;
}

export function CollapsibleSection({
  header,
  children,
  defaultOpen = true,
  className,
}: CollapsibleSectionProps) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={className}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-2 py-1 text-left group"
      >
        <div className="min-w-0 flex-1">{header}</div>
        <ChevronDown
          size={14}
          className={
            "text-ink-300 group-hover:text-white transition-transform duration-200 shrink-0 " +
            (open ? "rotate-180" : "")
          }
          aria-hidden
        />
      </button>
      {/* Inline content — collapses by removing from the DOM rather
          than hiding via CSS so closed sections truly take zero
          vertical space inside the modal's narrow phone frame. */}
      {open && <div className="mt-2">{children}</div>}
    </section>
  );
}
