"use client";

// usePhoneLayout — which of the homepage's two layouts is on screen.
//
// /feed has two trees since the 2026-12-22 mobile pass: the desktop one (the
// alternating rail and the centre docking station) and the phone one (balance
// header, banner carousel, one row of category tabs, flat rows). They hold
// their own data hooks and polls, so only ONE may stay mounted.
//
// The line between them is Tailwind's `lg` (min-width: 1024px): the same line
// the `lg:` / `max-lg:` classes switch on, never a second breakpoint. It is
// the pattern PerpsTab's useSingleColumn already uses.
//
// THREE answers, not two. The server cannot know the width, and the hydrating
// first paint must match the server's HTML, so both of those get `null`:
// the caller renders BOTH trees then, each behind its own CSS class
// (`max-lg:hidden` / `lg:hidden`), so the right one is on screen from the
// first paint with no flash and no hydration mismatch. Right after hydration
// the real answer arrives and the caller drops the other tree.

import { useSyncExternalStore } from "react";

const DESKTOP_QUERY = "(min-width: 1024px)";

const subscribe = (onChange: () => void) => {
  const mq = window.matchMedia(DESKTOP_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
};
/** The same answer once, inside a handler: no render waits on it. */
export const phoneLayoutNow = (): boolean => !window.matchMedia(DESKTOP_QUERY).matches;
const onServer = (): boolean | null => null;

/** `true` under `lg`, `false` from `lg` up, `null` on the server and during
 *  the hydrating first paint (render both trees behind their CSS classes). */
export function usePhoneLayout(): boolean | null {
  return useSyncExternalStore<boolean | null>(subscribe, phoneLayoutNow, onServer);
}
