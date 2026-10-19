"use client";

// Is the beta feedback pad open? A module store rather than React state:
// the triggers live in three different bars (SigmaTopBar on desktop,
// MobileTopBar, FeedTabs' own row on /feed) and the pad lives at AppShell
// level beside LiveRoomHost, so no single component owns both. The desktop
// bar also unmounts on hidden-bar routes (TopBarContext's `hidden` slot),
// which would take any state held inside it along.
//
// The flag is mirrored to sessionStorage, outside the `sigma:` namespace
// that clearUserLocalState() sweeps, so the pad comes back open after the
// reloads that happen mid-session: flipping the demo switch and switching
// accounts both reload the page.

import { useSyncExternalStore } from "react";

const OPEN_KEY = "sigmabeta.feedback.open.v1";

let open: boolean | null = null;
const listeners = new Set<() => void>();

function read(): boolean {
  if (typeof window === "undefined") return false;
  if (open === null) {
    try {
      open = window.sessionStorage.getItem(OPEN_KEY) === "1";
    } catch {
      open = false;
    }
  }
  return open;
}

function setOpen(next: boolean): void {
  if (read() === next) return;
  open = next;
  try {
    if (next) window.sessionStorage.setItem(OPEN_KEY, "1");
    else window.sessionStorage.removeItem(OPEN_KEY);
  } catch {
    /* the in-memory flag still drives this page */
  }
  for (const l of listeners) l();
}

export function openFeedbackPad(): void {
  setOpen(true);
}

export function closeFeedbackPad(): void {
  setOpen(false);
}

export function toggleFeedbackPad(): void {
  setOpen(!read());
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** Closed on the server and during hydration; the stored flag applies on
 *  the client's next render. */
export function useFeedbackPadOpen(): boolean {
  return useSyncExternalStore(subscribe, read, () => false);
}
