"use client";

import { useEffect } from "react";

/** The page under a drawer or a screen does not scroll with it. LAST in the
 *  tree, whatever is above it: a token's page has such a lock of its own, and
 *  when both go at once React undoes them in the order they stand. */
export function ScrollLock() {
  useEffect(() => {
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = before;
    };
  }, []);
  return null;
}
