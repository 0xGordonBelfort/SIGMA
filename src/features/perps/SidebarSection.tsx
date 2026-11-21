"use client";
// The collapsible card used down the perps tab's right-hand column, plus the
// small hook that remembers an open/closed choice. It is layout only: it must
// never hide a safety control (a kill switch goes in `pinned`, which is always
// drawn) and it never reads storage during render, so the server and the
// first client paint agree.
import { useCallback, useId, useSyncExternalStore, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { CARD } from "@/features/max-ai/tokens";

/** One heading style for every card in the column, collapsible or not. */
export const SECTION_TITLE = "text-[12px] font-bold uppercase tracking-[0.08em] text-[#c9d1c9]";

/** The focus ring every control in the column shows for keyboard users. */
export const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";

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
    <section className={cn(CARD, "min-w-0 p-3", className)}>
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
