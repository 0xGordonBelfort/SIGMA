"use client";

// The live bubble of the phone's top row: a room somebody you follow is live in.
//
// Founder, 2026-12-27, over a picture of X's own ("THE FINANCE SHOW", two pictures,
// three bars, "Shibo • +173 others"): "When users are live that you follow they will
// appear like this live bubble [exactly] between the MAXX AI orb and the Sigma symbol
// on the left. We need to add in a circle search icon to the right of the Sigma symbol
// and to the right of that search icon will be the live spaces bubble."
//
// X's shape, in ours: the bottom bar's glass, the thin red border a host's picture has
// everywhere (ui/LiveFace), and bars in the green of a live room. The two pictures are
// circles, here alone (circle-ok): "in that header live space [carousel] let's make the
// host and co host bubbles circle", the same day.
//
// Several at once: the bubble shows one and a green "+2" goes to the next, as the
// orders over a chart do. On the home page they stand side by side instead (LiveBubbles):
// "pull the banner [carousel] out and place the live spaces smaller bubble [carousel] that
// is in the header in its place" (founder, 2026-12-28).

import { useState, type ReactNode } from "react";
import { useMouseDragScroll } from "@/components/feed/home/useMouseDragScroll";
import { useOwnSwipes } from "@/components/feed/home/useOwnSwipes";
import { othersWords, type FollowedRoom, type RoomPerson } from "@/lib/streams/followedRooms";
import { cn } from "@/lib/utils";
import s from "./liveBubble.module.css";

function Face({ of, host = false }: { of: RoomPerson; host?: boolean }) {
  return (
    <span className={cn(s.face, host ? s.first : s.second)}>
      {of.avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={of.avatarUrl} alt="" />
      ) : (
        <span className={s.letter}>{(of.displayName ?? of.username).slice(0, 1).toUpperCase()}</span>
      )}
    </span>
  );
}

function Bubble({
  room,
  inside = false,
  className,
  onOpen,
  children,
}: {
  room: FollowedRoom;
  /** The reader is in it already. */
  inside?: boolean;
  className?: string;
  onOpen: (room: FollowedRoom) => void;
  /** What stands after it, in the same glass. */
  children?: ReactNode;
}) {
  const name = room.who.displayName ?? room.who.username;
  const others = othersWords(room.others);
  return (
    <div className={cn(s.bubble, className)}>
      <button type="button" className={cn(s.open, children && s.openBeside)} aria-label={`${inside ? "Back to" : "Join"} ${name}'s live room: ${room.title}`} onClick={() => onOpen(room)}>
        <span className={cn(s.faces, !room.beside && s.alone)} aria-hidden="true">
          {room.beside ? <Face of={room.beside} /> : null}
          <Face of={room.who} host />
        </span>
        <span className={s.words}>
          <span className={s.title}>{room.title}</span>
          <span className={s.under}>
            <span className={s.lead}>
              <span className={s.bars} aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span className={s.name}>{name}</span>
              {others ? <span className={s.count}>&nbsp;• {others.count}</span> : null}
            </span>
            {/* The word goes first where the line is short: see .under. */}
            {others ? <span>&nbsp;{others.word}</span> : null}
          </span>
        </span>
      </button>
      {children}
    </div>
  );
}

export function LiveBubble({ rooms, inside = false, onOpen }: { rooms: readonly FollowedRoom[]; /** The reader is in it already. */ inside?: boolean; onOpen: (room: FollowedRoom) => void }) {
  const [at, setAt] = useState(0);
  if (rooms.length === 0) return null;
  const more = rooms.length - 1;
  return (
    <Bubble room={rooms[at % rooms.length]} inside={inside} onOpen={onOpen}>
      {more > 0 ? (
        <button type="button" className={s.more} aria-label="Show the next live room" onClick={() => setAt((n) => (n + 1) % rooms.length)}>
          +{more}
        </button>
      ) : null}
    </Bubble>
  );
}

/** Every one of them, side by side, to be swiped as the banner is: the next one's two
 *  pictures are in sight. One alone has the width of the screen. */
export function LiveBubbles({ rooms, onOpen }: { rooms: readonly FollowedRoom[]; onOpen: (room: FollowedRoom) => void }) {
  const { ref, handlers } = useMouseDragScroll<HTMLDivElement>();
  // The page's own sideways swipe (it goes from tab to tab) never hears one along them.
  useOwnSwipes(ref);
  return (
    <div ref={ref} role="group" aria-label="Live now" className={s.track} {...handlers}>
      {rooms.map((room) => (
        <Bubble key={room.id} room={room} className={cn(s.beside, rooms.length === 1 && s.only)} onOpen={onOpen} />
      ))}
    </div>
  );
}
