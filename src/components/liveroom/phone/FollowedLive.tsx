"use client";

// The live rooms of the people the reader follows, on the home page in the banner's place and
// nowhere else: "Bubbles live on For You only, [the DEX] loses them" (founder, 2026-12-28).
// Nothing where none of them is live.

import { useEffect, useRef, useState } from "react";
import { useRead } from "@/components/token/phone/useRead";
import { FOLLOWED_ROOMS, inPlace, type FollowedRoom } from "@/lib/streams/followedRooms";
import { cn } from "@/lib/utils";
import { LiveBubbles } from "./LiveBubble";
import s from "./liveBubble.module.css";
import { roomPage } from "./roomLazy";
import { useEnterRoom } from "./useEnterRoom";

const AGAIN_MS = 30_000;
const NOBODY: readonly FollowedRoom[] = [];

/** A development build's way to see a room as its host sees it: `?host=1` on the front
 *  page's address (HomeBalanceHeader's `?maxOrb=` is the precedent). Once a visit. */
let hosted = false;
const hosting = () => process.env.NODE_ENV === "development" && !hosted && new URLSearchParams(window.location.search).get("host") === "1";

function useFollowed() {
  const { data } = useRead<{ rooms: FollowedRoom[] }>(FOLLOWED_ROOMS, AGAIN_MS);
  const enter = useEnterRoom();
  const read = data?.rooms ?? NOBODY;
  const [seen, setSeen] = useState({ read, rooms: read });
  if (seen.read !== read) setSeen({ read, rooms: inPlace(seen.rooms, read) });
  const { rooms } = seen;
  const first = rooms[0];
  useEffect(() => {
    if (!first) return;
    void roomPage.warm().then(() => {
      if (!hosting()) return;
      hosted = true;
      enter(first, true);
    });
  }, [first, enter]);
  return { rooms, enter };
}

/** On the DEX, which shows none of them: the home page has its row at once when it is turned to. */
export function FollowedAhead() {
  useFollowed();
  return null;
}

/** The home page's row of them. It opens as the first of them goes live and closes after the
 *  last, but only in sight: from further down the page would jump under the reader. */
export function FollowedRow() {
  const { rooms, enter } = useFollowed();
  const any = rooms.length > 0;
  const [open, setOpen] = useState(any);
  const [last, setLast] = useState(rooms);
  if (any && last !== rooms) setLast(rooms);
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = place.current;
    if (!row || open === any) return;
    const seen = new IntersectionObserver(([at]) => at.isIntersecting && setOpen(any));
    seen.observe(row);
    return () => seen.disconnect();
  }, [open, any]);
  return (
    <div ref={place} className={cn(s.row, open && s.rowOpen)}>
      <div className={s.clip} inert={!open}>
        {last.length > 0 ? <LiveBubbles rooms={last} onOpen={enter} /> : null}
      </div>
    </div>
  );
}
