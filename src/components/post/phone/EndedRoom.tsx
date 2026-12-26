"use client";

// A live room that is over, on its picture, in the phone's timeline.
//
// Founder, 2026-12-25, of these cards: "the 'ended' badge should [be] in bottom
// right some how and it should show how long ago the space was from when it went
// live. Example 7hrs ago. And then the title should come across the top. And
// a[n end]ed space should show how many ppl participated sorta like X does".
//
//   ┌ the title, across the top ───────────────────┐
//   │                                              │
//   │ [host]  Name  HOST              12 tuned in  │
//   │         @handle            • ENDED  7hrs ago │
//   └──────────────────────────────────────────────┘
//
// "Tuned in" is what X calls it, and what the Live page has beside the same
// room. It is the most who listened at once, which is what is kept of a room;
// one nobody joined says nothing, as there.

import type { ReactNode } from "react";
import { Headphones } from "lucide-react";
import type { LinkedStream } from "@/components/post/PostCard";
import { agoShort, countShort } from "@/components/token/phone/tabMath";
import { Avatar } from "@/components/ui/Avatar";
import { RelativeTime } from "@/components/ui/RelativeTime";
import { cn } from "@/lib/utils";
import s from "./phonePost.module.css";

const ago = (at: Date) => agoShort(at.getTime(), Date.now());

export function EndedRoom({
  title,
  pictured,
  host,
  startedAt,
  tunedIn,
  clip,
}: {
  title: string;
  /** It has a picture of its own to stand on. */
  pictured: boolean;
  host: LinkedStream["hosts"][number] | undefined;
  startedAt: string | null;
  tunedIn: number | null;
  /** Makes a clip of a recorded one. */
  clip: ReactNode;
}) {
  return (
    <div className={cn(s.room, !pictured && s.roomPlain)}>
      <div className={s.roomIn}>
        <div className={s.roomTop}>
          <h3 className={s.roomTitle}>{title}</h3>
          {clip}
        </div>
        <div className={s.roomFoot}>
          {host ? (
            <div className={s.roomHost}>
              <span className={s.roomPic}>
                <Avatar src={host.avatarUrl} alt={host.username} size={44} />
              </span>
              <span className={s.roomNames}>
                <span className={s.roomLine}>
                  <span className={s.roomName}>{host.displayName || `@${host.username}`}</span>
                  <span className={s.roomRole}>Host</span>
                </span>
                {host.displayName ? <span className={s.roomHandle}>@{host.username}</span> : null}
              </span>
            </div>
          ) : (
            <span />
          )}
          <div className={s.roomEnd}>
            {tunedIn ? (
              <span className={s.roomCount}>
                <Headphones aria-hidden="true" />
                {countShort(tunedIn)} tuned in
              </span>
            ) : null}
            <span className={s.roomBadge}>
              <span className={s.roomDot} aria-hidden="true" />
              Ended
              {startedAt ? <RelativeTime date={startedAt} format={ago} className={s.roomAgo} /> : null}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
