// SettingsModalCard — the unified "card → full-screen modal" pattern
// for the redesigned /settings page.
//
// Why this exists
// ───────────────
// The old settings page ran every section's content inline, which
// made the lower half of the page feel cluttered and overwhelming.
// The redesign collapses every secondary section into a clean card:
//   • A small left-icon badge
//   • Title + one-line description
//   • Right chevron affordance
// Tap the card and the full section content pops up in a modal that
// goes full-screen on mobile and renders as a centered sheet on
// desktop. Same pattern across all sections so the rhythm of the
// page is just rows-of-cards down to the bottom.
//
// Contrast with SettingsSection / SettingsLinkRow
// ───────────────────────────────────────────────
// • SettingsSection renders content INLINE — kept for "always-on" hero
//   surfaces (Sigma Wallet, Membership, Founder Badge) where the user
//   wants the data visible without an extra tap.
// • SettingsLinkRow drills into a separate /settings/<sub> page —
//   we still re-export it from SettingsSection.tsx for any lingering
//   callers, but the new design replaces all SettingsLinkRow usages
//   on the main settings page with SettingsModalCard so everything
//   reads as one coherent card list.
//
// Behavioural notes
// ─────────────────
// • Auto-open via hash: pass an `id`, and if the URL hash matches
//   on mount the modal pops open. Lets the LeftSidebar's "Stream
//   Setup" deep-link (`/settings#stream-setup`) keep working with
//   the new modal pattern.
// • Body scroll is locked while open so background scroll doesn't
//   leak through on iOS Safari.
// • Escape closes; backdrop click closes; X button in the sticky
//   header closes.
// • Sticky header so the title stays visible as the user scrolls
//   long content (Notifications has many toggles + the per-followee
//   reminders list).
// • The modal max-width on desktop is 640px (max-w-2xl) which
//   matches the page's `max-w-2xl` outer container — content lays
//   out the same width whether it's inline or in a modal.

"use client";

import { useEffect, useState } from "react";
import { ChevronRight, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { phoneLayoutNow } from "@/components/feed/home/usePhoneLayout";

export function SettingsModalCard({
  title,
  subtitle,
  icon,
  children,
  /** Optional id for hash-anchor navigation. When the URL hash
   *  matches `#${id}` on mount, the modal auto-opens. The id is
   *  applied to the trigger button so anchor scrolling lands on
   *  the card itself before the modal animates in. */
  id,
  deskOnly = false,
}: {
  title: string;
  subtitle: string;
  /** Icon as a pre-rendered JSX node (e.g. `<Shield size={16} />`).
   *  Must be a React node rather than a component reference because
   *  this file is a Client Component, and Next.js 15's RSC boundary
   *  can't serialize raw component functions across the boundary —
   *  but JSX nodes (already-constructed React elements) serialize
   *  fine via the same flight pipeline that handles `children`. */
  icon: React.ReactNode;
  children: React.ReactNode;
  id?: string;
  /** Nothing in it works yet: a phone does not show the card at all. */
  deskOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);

  // ── Auto-open from URL hash ───────────────────────────────────
  // Sidebar links like /settings#stream-setup land on the Stream
  // Setup card and pop the modal open immediately so the user
  // doesn't have to tap twice. Runs once on mount.
  useEffect(() => {
    if (!id) return;
    if (typeof window === "undefined") return;
    if (deskOnly && phoneLayoutNow()) return;
    if (window.location.hash === `#${id}`) {
      setOpen(true);
    }
  }, [id, deskOnly]);

  // ── Body scroll lock while open ───────────────────────────────
  // iOS Safari leaks rubber-band scroll behind fixed-position
  // overlays unless we pin overflow on the body. We restore the
  // previous value on cleanup so we never clobber any other locks
  // (e.g. nested modal stacks).
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  // ── Escape closes ─────────────────────────────────────────────
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open]);

  return (
    <>
      {/* ── Trigger card ───────────────────────────────────────
          Visually identical rhythm to SettingsLinkRow so cards and
          link rows can sit next to each other without the eye
          noticing a discontinuity. The whole card is the tap
          target; on hover we lift the border + brighten the
          background to telegraph "this opens something". */}
      <button
        type="button"
        id={id}
        onClick={() => setOpen(true)}
        className={cn(
          "w-full flex items-center gap-3 px-4 py-4 rounded-2xl border border-ink-700 bg-ink-900/40 hover:bg-ink-800/60 hover:border-ink-600 transition text-left",
          id && "scroll-mt-6",
          deskOnly && "max-lg:hidden"
        )}
      >
        <span className="h-10 w-10 shrink-0 rounded-full border border-ink-600 bg-ink-800 inline-flex items-center justify-center text-white">
          {icon}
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
      </button>

      {/* ── Modal ─────────────────────────────────────────────
          Full-screen on mobile (`items-stretch` + no horizontal
          padding < md), centered card on desktop (`md:max-w-2xl
          md:rounded-3xl`). Sticky header keeps title visible as
          the user scrolls long content. Body is the only thing
          that scrolls — header and any future footer stay pinned. */}
      {open && (
        <div
          // z-[200]: below the z-[100] mobile BottomMobileNav this overlay —
          // which hosts the whole /settings modal layer — was painted over,
          // and the nav stayed tappable mid-flow at 375px.
          className="fixed inset-0 z-[200] bg-black/85 backdrop-blur-md flex items-stretch md:items-center justify-center md:px-4 md:py-6"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div
            // max-h-[100dvh] (was max-h-screen/100vh): on mobile 100vh is the
            // LARGE viewport, so with the browser chrome showing the card was
            // taller than what's visible and its bottom band was unreachable.
            className="w-full md:max-w-2xl bg-ink-800 md:rounded-3xl md:border md:border-ink-700 md:shadow-[0_24px_70px_-20px_rgba(0,0,0,0.8)] overflow-hidden flex flex-col max-h-[100dvh] md:max-h-[85vh]"
            role="dialog"
            aria-modal="true"
            aria-labelledby={`${title}-modal-title`}
          >
            {/* Sticky header — clean and quiet, same approach as the
                Fund Wallet modal: title + one-line subtitle on the
                left, X close on the right. No duplicated icon (the
                trigger card already established the visual identity). */}
            <div className="shrink-0 flex items-center gap-3 px-5 py-4 border-b border-ink-800 bg-black/95 backdrop-blur-sm">
              <div className="min-w-0 flex-1">
                <h3
                  id={`${title}-modal-title`}
                  className="text-[17px] font-extrabold tracking-tight text-white truncate"
                >
                  {title}
                </h3>
                <p className="text-[12px] text-ink-400 truncate">
                  {subtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close"
                className="h-9 w-9 shrink-0 rounded-full hover:bg-ink-800 inline-flex items-center justify-center text-ink-200"
              >
                <X size={18} />
              </button>
            </div>

            {/* Scrollable body. Roomy padding so the content has
                space to breathe inside the modal. */}
            <div className="flex-1 overflow-y-auto px-5 py-5">
              {children}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
