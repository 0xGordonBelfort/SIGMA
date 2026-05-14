"use client";

// Lets a wrapper override the default `document.body` mount target
// for any descendant React Portal. Used by DesktopLiveRoomModal so
// MobileLiveLayout's chat drawer (and any other portaled overlay)
// stays inside the modal's transform / containment scope instead of
// escaping to the page.
//
// Default value `null` means "no override" — consumers fall back to
// document.body so the existing mobile / regular live-room behavior
// is unaffected.

import { createContext, useContext, type RefObject } from "react";

const Ctx = createContext<RefObject<HTMLElement | null> | null>(null);

export function PortalRootProvider({
  rootRef,
  children,
}: {
  rootRef: RefObject<HTMLElement | null>;
  children: React.ReactNode;
}) {
  return <Ctx.Provider value={rootRef}>{children}</Ctx.Provider>;
}

/** Returns the current overridden portal root, or null if no
 *  override was provided. Consumers should fall back to
 *  document.body when this returns null. */
export function usePortalRoot(): HTMLElement | null {
  const ref = useContext(Ctx);
  return ref?.current ?? null;
}
