"use client";

// The way back out of a frat's room: to My Frats, where its rows are. When the reader came from
// there it is the page before this one, and stands as it was left.

import { useCallback, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

export const MY_FRATS = "/notifications?tab=frats";

let from: { id: string; pages: number } | null = null;

/** One of its rows is being opened. */
export const opening = (id: string) => void (from = { id, pages: window.history.length });

export function useBack(id: string): () => void {
  const router = useRouter();
  const near = useRef(false);
  useEffect(() => {
    // More pages than the one that was opened: something else lies between the two.
    near.current = from?.id === id && window.history.length <= from.pages + 1;
  }, [id]);
  return useCallback(() => (near.current ? router.back() : router.replace(MY_FRATS)), [router]);
}
