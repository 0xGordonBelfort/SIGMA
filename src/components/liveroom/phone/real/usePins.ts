"use client";

// The posts that hang beside a real room's video (GET, POST and DELETE /api/streams/[id]/pins).
// The room itself says which and in what order; what they are is read whenever that changes. One
// that the reader pins or takes down is so with the tap, and as the server has it once it has
// answered.

import { useCallback, useEffect, useMemo, useState } from "react";
import type { PostCardData } from "@/components/post/PostCard";
import type { RoomPerson } from "@/lib/streams/followedRooms";
import { toast } from "@/lib/ui/toast";
import type { PinnedPost } from "../roomDesk";
import { ask } from "./ask";
import type { ServerRoom } from "./room";

/** A read that got nothing is tried again after these. */
const AGAIN_MS = [2_000, 6_000, 15_000, 30_000];
const NOTHING: readonly string[] = [];

export function usePins({ id, me, room, read, stale }: { id: string; me: string | null; room: ServerRoom | null; read: () => Promise<void>; stale: () => void }): {
  pins: readonly PinnedPost[];
  /** What hung there when the reader came in is here. */
  ready: boolean;
  pin: (pin: PinnedPost) => void;
  unpin: (postId: string) => void;
} {
  /** Every one there has been, by its id. */
  const [seen, setSeen] = useState<ReadonlyMap<string, PinnedPost>>(() => new Map());
  const [ready, setReady] = useState(false);
  /** On their way up, and on their way down. */
  const [up, setUp] = useState<readonly string[]>(NOTHING);
  const [down, setDown] = useState<readonly string[]>(NOTHING);
  const pinned = room?.pinned ?? NOTHING;
  const which = room ? pinned.join(" ") : null;

  useEffect(() => {
    if (which === null) return;
    if (!which) return setReady(true);
    let on = true;
    let tries = 0;
    let timer = 0;
    const get = async () => {
      try {
        const res = await fetch(`/api/streams/${id}/pins`, { cache: "no-store" });
        if (res.status === 429 || res.status >= 500) throw new Error(String(res.status));
        const { pins = [] } = (await res.json()) as { pins?: { post: PostCardData; by: RoomPerson }[] };
        if (!on) return;
        setSeen((was) => new Map([...was, ...pins.map(({ post, by }) => [post.id, { post, by: by.id === me ? null : { username: by.username, name: by.displayName, avatarUrl: by.avatarUrl } }] as const)]));
      } catch {
        if (on) timer = window.setTimeout(get, AGAIN_MS[Math.min(tries++, AGAIN_MS.length - 1)]);
      }
      if (on) setReady(true);
    };
    void get();
    return () => {
      on = false;
      window.clearTimeout(timer);
    };
  }, [id, me, which]);

  const pins = useMemo(() => [...up.filter((p) => !pinned.includes(p)), ...pinned].filter((p) => !down.includes(p)).flatMap((p) => seen.get(p) ?? []), [up, pinned, down, seen]);

  const change = useCallback(
    async (postId: string, set: typeof setUp, method: "POST" | "DELETE", words: string, otherwise: string) => {
      set((was) => [postId, ...was]);
      stale();
      const path = `/api/streams/${id}/pins`;
      const said = await (method === "POST" ? ask(method, path, { postId }, otherwise) : ask(method, `${path}?postId=${encodeURIComponent(postId)}`, null, otherwise));
      if (said) toast(words);
      stale();
      await read();
      set((was) => was.filter((p) => p !== postId));
    },
    [id, read, stale]
  );
  const pin = (hung: PinnedPost) => {
    setSeen((was) => new Map(was).set(hung.post.id, hung));
    void change(hung.post.id, setUp, "POST", "Pinned to the live room", "That didn't get pinned. Try again");
  };
  const unpin = (postId: string) => void change(postId, setDown, "DELETE", "Unpinned from the live room", "That is still pinned. Try again");
  return { pins, ready, pin, unpin };
}
