"use client";

// The room's own post on the timeline, whose comments are the room's (PhoneRoom), and how many
// there are. A sample room's is made here (roomPost.ts). A real one's is the post its host went
// live with (api/posts/behind), read again every minute for what everybody else has written.

import { useCallback, useMemo, useState } from "react";
import type { PostCardData } from "@/components/post/PostCard";
import { ownReplies } from "@/components/post/phone/sampleReplies";
import { useAtRead, useRead } from "@/components/token/phone/useRead";
import { isDemoRoomId } from "@/lib/streams/demoRoomIds";
import type { FollowedRoom } from "@/lib/streams/followedRooms";
import type { Reader } from "./roomDesk";
import { asAuthor, samplePost } from "./roomPost";

const AGAIN_MS = 60_000;

export function useRoomPost(room: FollowedRoom, mine: boolean, me: Reader | null, /** How many are in the room. */ inside: number) {
  const sample = isDemoRoomId(room.id);
  const [now] = useState(() => Date.now());
  const made = useMemo(() => (sample ? samplePost(room, mine, me, inside, now) : null), [sample, room, mine, me, inside, now]);
  const { data } = useRead<{ post?: PostCardData | null }>(sample ? null : `/api/posts/behind?room=${encodeURIComponent(room.id)}`, AGAIN_MS);

  // What the reader writes counts with their tap, and once: the next read has it among the others.
  const [written, setWritten] = useState(() => (made ? ownReplies(made.id).length : 0));
  const had = useAtRead(data, written) ?? 0;
  const [gone, setGone] = useState(false);
  const read = gone ? null : (data?.post ?? null);
  const post = useMemo(() => made ?? (read?.counts && had !== 0 ? { ...read, counts: { ...read.counts, comments: read.counts.comments - had } } : read), [made, read, had]);

  return {
    /** None while it is read, and none once its host has deleted it. */
    post,
    comments: post ? Math.max(0, (post.counts?.comments ?? 0) + written) : null,
    /** Whoever reads, as the author of what they write under a sample. */
    author: useMemo(() => (sample ? asAuthor(me) : undefined), [sample, me]),
    onCount: useCallback((by: 1 | -1) => setWritten((n) => n + by), []),
    onDeleted: useCallback(() => setGone(true), []),
  };
}
