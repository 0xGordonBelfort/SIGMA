// Reusable building blocks for the redesigned /settings layout.
//
// SettingsSection — title + optional subtitle, then a card body with
//   the section's interactive UI. Used for content-heavy sections
//   like Membership, Affiliate, Founder Badge, Security.
//
// CollapsibleSettingsSection — same heading/card chrome but the body
//   is hidden by default and reveals on click with a smooth chevron-
//   rotate accordion animation. Used for sections where the content
//   is long but rarely visited (Notifications toggle list, Stream
//   Setup with RTMP keys + multi-streaming destinations).
//
// SettingsLinkRow — a clickable row that drills into a sub-page.
//   Used for nav-style sections (Privacy & Safety, Accessibility,
//   Additional Resources). Reads as a single-line "Title · subtitle"
//   affordance with a chevron on the right.
//
// All three keep the visual rhythm consistent: same border color,
// same rounded-2xl frame, same heading scale. The redesign asked
// for "generous spacing, clear section headers, and a premium dark
// design" — these wrappers are how we hold that consistency without
// duplicating chrome inside every section in page.tsx.

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { CollapsibleSettingsSection } from "./CollapsibleSettingsSection";

export { CollapsibleSettingsSection };

export function SettingsSection({
  title,
  subtitle,
  children,
  /** Optional id for hash-anchor navigation (e.g.
   *  /settings#stream-setup from the LeftSidebar's Stream Setup row). */
  id,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  id?: string;
}) {
  return (
    <section
      id={id}
      className={"space-y-3 " + (id ? "scroll-mt-6" : "")}
      aria-labelledby={
        id ? `${id}-heading` : `section-${title.toLowerCase().replace(/\s+/g, "-")}-heading`
      }
    >
      <header>
        <h2
          id={
            id
              ? `${id}-heading`
              : `section-${title.toLowerCase().replace(/\s+/g, "-")}-heading`
          }
          className="text-lg font-extrabold tracking-tight text-white"
        >
          {title}
        </h2>
        {subtitle && (
          <p className="text-[13px] text-ink-400 leading-relaxed mt-0.5">
            {subtitle}
          </p>
        )}
      </header>
      <div className="rounded-2xl border border-ink-700 bg-ink-900/40 px-4 py-4">
        {children}
      </div>
    </section>
  );
}

export function SettingsLinkRow({
  href,
  title,
  subtitle,
  Icon,
}: {
  href: string;
  title: string;
  subtitle: string;
  Icon: React.ComponentType<{ size?: number; className?: string }>;
}) {
  return (
    <Link
      href={href}
      className="flex items-center gap-3 px-4 py-4 rounded-2xl border border-ink-700 bg-ink-900/40 hover:bg-ink-800/60 transition"
    >
      <span className="h-10 w-10 shrink-0 rounded-full border border-ink-600 bg-ink-800 inline-flex items-center justify-center">
        <Icon size={16} className="text-white" />
      </span>
      <span className="flex-1 min-w-0">
        <span className="block text-[15px] font-bold text-white">
          {title}
        </span>
        <span className="block text-[12px] text-ink-400 truncate">
          {subtitle}
        </span>
      </span>
      <ChevronRight size={16} className="text-ink-400 shrink-0" aria-hidden />
    </Link>
  );
}
