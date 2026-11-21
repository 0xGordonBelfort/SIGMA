"use client";
// The collapsible card used down the perps tab's right-hand column, plus the
// small hook that remembers an open/closed choice. It is layout only: it must
// never hide a safety control (a kill switch goes in `pinned`, which is always
// drawn) and it never reads storage during render, so the server and the
// first client paint agree.
// It also holds the few class recipes and the focus helper that every file in
// the column shares, so the column's surfaces are written once. They are the
// house two-tone ones (#0e100e / #151815 / #232723 / #1e221e), the same as
// the rest of the tab: a warm charcoal was tried and reverted (columnTheme.ts).
import { useCallback, useId, useSyncExternalStore, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { COLUMN_CARD } from "./columnTheme";

/** One heading style for every card in the column, collapsible or not. */
export const SECTION_TITLE = "text-[12px] font-bold uppercase tracking-[0.08em] text-[#c9d1c9]";

/** The focus ring every control in the column shows for keyboard users. */
export const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";

/** The house INPUT (max-ai/tokens.ts) for the column: same shape and text,
 *  COLUMN.tile behind it and COLUMN.border around it. */
export const COLUMN_INPUT =
  "h-9 w-full rounded-lg border border-[#232723] bg-[#1e221e] px-2.5 text-[13px] tabular-nums text-white placeholder:text-[#8b938b] focus:border-green-400/50 focus:outline-none";
/** The house PILL_TRACK / PILL_ON for the column. */
export const COLUMN_PILL_TRACK =
  "inline-flex items-center gap-1 rounded-xl border border-[#232723] bg-[#0e100e] p-1";
export const COLUMN_PILL_ON = "bg-[#232723] text-white";
/** A quiet secondary button on a column card. */
export const COLUMN_BUTTON =
  "border border-[#232723] bg-[#1e221e] text-[#c9d1c9] transition hover:border-white/20 hover:text-white";

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Keeps Tab inside `container` (a modal or an open menu): Tab on the last
 *  control goes to the first and Shift+Tab on the first goes to the last. Call
 *  it from a keydown handler; it does nothing for any other key. */
export function keepTabInside(e: { key: string; shiftKey: boolean; preventDefault: () => void }, container: HTMLElement | null) {
  if (e.key !== "Tab" || !container) return;
  const items = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.getClientRects().length > 0
  );
  if (items.length === 0) {
    e.preventDefault();
    container.focus();
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  // Focus on the container itself (where a menu's focus lands when it opens)
  // counts as "before the first control".
  const outside = active === container || !container.contains(active);
  if (e.shiftKey && (active === first || outside)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (active === last || outside)) {
    e.preventDefault();
    first.focus();
  }
}

// Same-tab subscribers. The browser's `storage` event only fires in OTHER
// tabs, so a toggle here has to tell its own listeners.
const listeners = new Set<() => void>();
// Used only when storage is blocked, so the toggle still works for the view.
const memory = new Map<string, boolean>();

function subscribe(cb: () => void) {
  listeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}

function readOpen(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === "1") return true;
    if (raw === "0") return false;
  } catch {
    // Storage blocked: fall through to this view's own memory.
  }
  return memory.get(key) ?? fallback;
}

/** An open/closed choice kept in localStorage under `key`. The server and the
 *  hydrating render both get `fallback`; the stored value arrives right after,
 *  through useSyncExternalStore, so nothing reads storage during render. */
export function usePersistedOpen(key: string, fallback: boolean): [boolean, (open: boolean) => void] {
  const open = useSyncExternalStore(
    subscribe,
    () => readOpen(key, fallback),
    () => fallback
  );
  const setOpen = useCallback(
    (next: boolean) => {
      memory.set(key, next);
      try {
        window.localStorage.setItem(key, next ? "1" : "0");
      } catch {
        // Storage blocked: the in-memory value above carries this view.
      }
      listeners.forEach((l) => l());
    },
    [key]
  );
  return [open, setOpen];
}

export function SidebarSection({
  title,
  lead,
  badge,
  summary,
  open,
  onToggle,
  pinned,
  keepMounted = false,
  children,
  className,
}: {
  title: string;
  /** Drawn before the title, e.g. a small logo. */
  lead?: ReactNode;
  /** Drawn right after the title, e.g. a "Dry run" tag. */
  badge?: ReactNode;
  /** One short phrase at the right of the header. Truncates; never wraps. */
  summary?: ReactNode;
  open: boolean;
  onToggle: () => void;
  /** Always drawn, open or closed. Where a kill switch lives. */
  pinned?: ReactNode;
  /** Keep the body mounted while closed (hidden), for a child whose effects
   *  must keep running. Leave false when a closed body must not be in the DOM. */
  keepMounted?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const bodyId = useId();
  return (
    <section className={cn(COLUMN_CARD, "min-w-0 p-3", className)}>
      <h2>
        <button
          type="button"
          aria-expanded={open}
          // Only while the body exists: with a closed, unmounted body the id
          // would point at nothing, which assistive technology reads as broken.
          aria-controls={open || keepMounted ? bodyId : undefined}
          onClick={onToggle}
          className={cn("flex w-full min-w-0 items-center gap-2 rounded-md text-left", FOCUS_RING)}
        >
          {/* The parts sit apart by flex gap only, which is not text: without
              these separators the button's name reads as one run-on word. */}
          {lead}
          {lead != null && <span className="sr-only">, </span>}
          <span className={cn(SECTION_TITLE, "shrink-0")}>{title}</span>
          {badge}
          {summary != null && <span className="sr-only">, </span>}
          <span className="min-w-0 flex-1 truncate text-right text-[11px] font-semibold text-[#8b938b]">
            {summary}
          </span>
          <ChevronDown
            size={14}
            aria-hidden
            className={cn("shrink-0 text-[#8b938b] transition-transform duration-150", open && "rotate-180")}
          />
        </button>
      </h2>
      {pinned}
      {open ? (
        <div id={bodyId} className="mt-2.5 animate-sigma-overlay-in">
          {children}
        </div>
      ) : keepMounted ? (
        <div id={bodyId} hidden>
          {children}
        </div>
      ) : null}
    </section>
  );
}
