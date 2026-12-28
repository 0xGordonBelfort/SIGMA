"use client";

// The middle of the top edge of whatever stands under a live room's video: the room's own
// panel (PhoneRoom) and a post's page (post/phone/PhonePostPage). It has the handle, or the
// dots of what is pinned beside the video, under the square as X has them ("You see the 3/4
// dots under this pinned post above the hosts", the founder, 2026-12-27): the first is the
// video, the white one is in view. Nothing anywhere else.
//
// Every post in the app has this file with it, so it carries nothing of the room.

import { cn } from "@/lib/utils";
import { usePageInView } from "./reel";
import { useDesk } from "./roomDesk";
import s from "./roomEdge.module.css";

/** Nothing while nothing is pinned. */
export function RoomDots() {
  const pins = useDesk()?.pins.length ?? 0;
  const at = usePageInView();
  if (pins === 0) return null;
  return (
    <span className={s.dots} aria-hidden="true">
      {Array.from({ length: pins + 1 }, (_, i) => (
        <span key={i} className={cn(s.dot, i === at && s.here)} />
      ))}
    </span>
  );
}

export function RoomEdge() {
  const pinned = (useDesk()?.pins.length ?? 0) > 0;
  return pinned ? <RoomDots /> : <span className={s.handle} aria-hidden="true" />;
}
