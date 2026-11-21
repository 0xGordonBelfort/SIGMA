"use client";
// What the cards down the perps tab's right-hand column share: the few class
// recipes and the focus helper, so the column's surfaces are written once,
// and the small hook that remembers an open/closed choice. The hook never
// reads storage during render, so the server and the first client paint
// agree.
// The collapsible card that gave this file its name is gone (founder,
// 2026-11-21): the Signals card is the column's one dropdown and draws its
// own header, because the Max AI switch sits in it beside the show/hide
// button and a button cannot hold another.
// The surfaces are the house two-tone ones (#0e100e / #151815 / #232723 /
// #1e221e), the same as the rest of the tab: a warm charcoal was tried and
// reverted (columnTheme.ts).
import { useCallback, useMemo, useSyncExternalStore } from "react";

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

// Used only when storage is blocked, as `memory` is for the single choices.
const flagMemory = new Map<string, string>();

function readFlags(key: string): string {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw !== null) return raw;
  } catch {
    // Storage blocked: fall through to this view's own memory.
  }
  return flagMemory.get(key) ?? "";
}

function parseFlags(raw: string): Record<string, boolean> {
  if (raw === "") return {};
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
    const out: Record<string, boolean> = {};
    for (const [k, on] of Object.entries(v)) if (typeof on === "boolean") out[k] = on;
    return out;
  } catch {
    // Not ours, or damaged: every flag is at its default.
    return {};
  }
}

/** Several open/closed choices kept together under ONE localStorage key (the
 *  Signals card's dropdown rows). A name that was never set is closed. The
 *  store's snapshot is the raw string, which is stable between writes as the
 *  hook requires; the server and the hydrating render get none, so nothing
 *  reads storage during render and every row starts closed. */
export function usePersistedFlags(key: string): [Record<string, boolean>, (name: string, open: boolean) => void] {
  const raw = useSyncExternalStore(
    subscribe,
    () => readFlags(key),
    () => ""
  );
  const flags = useMemo(() => parseFlags(raw), [raw]);
  const setFlag = useCallback(
    (name: string, open: boolean) => {
      // Built on what is stored NOW, not on the last render: two presses can
      // land before React renders between them.
      const next = JSON.stringify({ ...parseFlags(readFlags(key)), [name]: open });
      flagMemory.set(key, next);
      try {
        window.localStorage.setItem(key, next);
      } catch {
        // Storage blocked: the in-memory value above carries this view.
      }
      listeners.forEach((l) => l());
    },
    [key]
  );
  return [flags, setFlag];
}
