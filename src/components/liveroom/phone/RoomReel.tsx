"use client";

// The square under the top row: the room's video, and beside it every post that somebody on
// stage has pinned.
//
// Founder, 2026-12-27, over X's Space with a pinned post and four dots: "If someone pins
// something, it should make the video square then [into] a [carousel] and if you swipe over
// you can see any pinned posts. And have the option to swipe back to the video."
//
// It is the front page's own carousel (home.module.css .track) with two differences: it never
// turns by itself, for somebody is watching the video, and whatever is pinned or taken down
// beside it, the page the reader is on stays under their eyes. With nothing pinned it is the
// video and does not scroll. The video is its first child whatever comes after it, so it is
// never drawn again.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMouseDragScroll } from "@/components/feed/home/useMouseDragScroll";
import { MakeTimelineSamples } from "@/components/feed/MakeTimelineSamples";
import type { TimelineSamples } from "@/components/feed/timelineSamples";
import { PostCard, type PostCardData } from "@/components/post/PostCard";
import { cn } from "@/lib/utils";
import { turnedTo } from "./reel";
import { marksIn } from "./roomCast";
import { unpinPost, type PinnedPost, type Sharer } from "./roomDesk";
import s from "./phoneRoom.module.css";

const SETTLE_MS = 500;

/** From one page's left edge to the next one's. */
function stepOf(reel: HTMLElement): number {
  const first = reel.firstElementChild as HTMLElement | null;
  return first ? first.offsetWidth + (Number.parseFloat(getComputedStyle(reel).columnGap) || 0) : 0;
}

export function RoomReel({
  pins,
  me,
  reader,
  viewer,
  children,
}: {
  pins: readonly PinnedPost[];
  /** Whoever reads, as the author of what they write under a sample, in a sample room. */
  me?: PostCardData["author"];
  /** Null until it is known who that is. */
  reader: Pick<Sharer, "username" | "avatarUrl"> | null;
  viewer: string | null;
  /** The video. */
  children: ReactNode;
}) {
  // Snapping would pull it back on every move of a mouse that drags it.
  const { ref, handlers } = useMouseDragScroll<HTMLDivElement>({
    onGrab: (el) => {
      el.style.scrollSnapType = "none";
    },
    onRelease: (el) => {
      const step = stepOf(el);
      if (step > 0) el.scrollTo({ left: Math.round(el.scrollLeft / step) * step, behavior: "smooth" });
      window.setTimeout(() => {
        el.style.scrollSnapType = "";
      }, SETTLE_MS);
    },
  });

  /** The post in view; null is the video. */
  const on = useRef<string | null>(null);
  const read = () => {
    const el = ref.current;
    const step = el ? stepOf(el) : 0;
    if (!el || step <= 0) return;
    const at = Math.max(0, Math.min(pins.length, Math.round(el.scrollLeft / step)));
    on.current = at === 0 ? null : pins[at - 1].post.id;
    turnedTo(at);
  };
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // One that is gone gives way to the video.
    const at = on.current === null ? 0 : pins.findIndex((p) => p.post.id === on.current) + 1;
    if (at === 0) on.current = null;
    el.scrollTo({ left: at * stepOf(el), behavior: "instant" });
    turnedTo(at);
  }, [pins, ref]);
  useEffect(() => () => turnedTo(0), []);

  const [samples, setSamples] = useState<TimelineSamples | null>(null);
  const waits = samples === null && pins.some((p) => !p.sample && p.post.id.startsWith("demo-"));
  const own = useMemo<Sharer | undefined>(() => (reader ? { username: reader.username, name: "you", avatarUrl: reader.avatarUrl } : undefined), [reader]);
  // Whoever wrote one has the room's marks here, as they would on its stage.
  const pages = useMemo(() => pins.map((p) => ({ ...p, post: { ...p.post, author: { ...p.post.author, badges: marksIn(p.post.author) } } })), [pins]);

  return (
    <div ref={ref} className={cn(s.reel, pins.length > 0 && s.reelOn)} onScroll={read} {...handlers}>
      {children}
      {pages.map((p) => (
        <PostCard
          key={p.post.id}
          post={p.post}
          sample={p.sample ?? samples?.under.get(p.post.id)}
          viewerUserId={viewer}
          me={me}
          sharedBy={p.by ?? own}
          onDeleted={unpinPost}
        />
      ))}
      {waits ? <MakeTimelineSamples onMade={setSamples} /> : null}
    </div>
  );
}
