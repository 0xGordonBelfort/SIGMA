"use client";

// The hearts the reader gives a real room, counted as the desktop counts them
// (NewLiveRoomPreview): sent together once they stop tapping, and for every 25 a diamond to them
// and one to its host. Its server counts none of a host's own.

import { useCallback, useEffect, useRef } from "react";

const STOPPED_MS = 700;
/** As many as it takes at once. */
const MOST = 50;
const FOR_A_DIAMOND = 25;

const count = (id: string, what: "hearts" | "diamonds", many: number) =>
  fetch(`/api/streams/${id}/${what}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ count: many }), keepalive: true }).catch(() => null);

export function useHearts(id: string): () => void {
  const held = useRef(0);
  const given = useRef(0);
  const timer = useRef(0);
  const go = useCallback(() => {
    window.clearTimeout(timer.current);
    const many = held.current;
    if (many === 0) return;
    held.current = 0;
    const before = given.current;
    given.current += many;
    void count(id, "hearts", many);
    if (Math.floor(given.current / FOR_A_DIAMOND) > Math.floor(before / FOR_A_DIAMOND)) void count(id, "diamonds", 1);
  }, [id]);
  useEffect(() => go, [go]);
  return useCallback(() => {
    held.current += 1;
    window.clearTimeout(timer.current);
    if (held.current >= MOST) go();
    else timer.current = window.setTimeout(go, STOPPED_MS);
  }, [go]);
}
