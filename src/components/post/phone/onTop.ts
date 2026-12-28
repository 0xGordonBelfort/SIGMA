"use client";

// The screens a post opens stand on one another: a post's page, a comment's
// page over it, a token's chart over that. Escape closes the last one only.

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

interface Screen {
  /** How a post's page closes. A chart has none here: it closes itself. */
  close?: () => void;
}

const open: Screen[] = [];
const readers = new Set<() => void>();
const say = () => {
  for (const read of readers) read();
};

/** While mounted, one of those screens. Answers whether it is the last. */
export function useOnTop(close?: () => void): () => boolean {
  const me = useRef<Screen>({});
  useEffect(() => {
    me.current.close = close;
  }, [close]);
  useEffect(() => {
    const screen = me.current;
    open.push(screen);
    say();
    return () => {
      open.splice(open.lastIndexOf(screen), 1);
      say();
    };
  }, []);
  return useCallback(() => open.at(-1) === me.current, []);
}

/** Back to whatever the first of them stands on. */
export function closePages() {
  for (const { close } of [...open].reverse()) close?.();
}

const listen = (read: () => void) => {
  readers.add(read);
  return () => {
    readers.delete(read);
  };
};

/** Whether the last of them is a post's page: a keyboard that is up is up for it, and a
 *  live room's video over it gives way (liveroom/phone/PhoneRoom). */
export const usePostPageOnTop = (): boolean =>
  useSyncExternalStore(
    listen,
    () => open.at(-1)?.close !== undefined,
    () => false
  );
