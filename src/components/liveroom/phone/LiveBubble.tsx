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
// Several at once are swiped through: "if there is multiple spaces live the user can
// scroll through them left or right to see who is live" (founder, 2026-12-28). In the top
// row they go by inside the one glass, where a green "+2" goes to the next as well, as the
// orders over a chart do. On the home page they stand side by side (LiveBubbles): "pull
// the banner [carousel] out and place the live spaces smaller bubble [carousel] that is in
// the header in its place", the same day.

import { useLayoutEffect, useRef } from "react";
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

function Room({
  room,
  inside = false,
  beside = false,
  onOpen,
}: {
  room: FollowedRoom;
  /** The reader is in it already. */
  inside?: boolean;
  /** "+2" stands after it. */
  beside?: boolean;
  onOpen: (room: FollowedRoom) => void;
}) {
  const name = room.who.displayName ?? room.who.username;
  const others = othersWords(room.others);
  return (
    <button type="button" className={cn(s.open, beside && s.openBeside)} aria-label={`${inside ? "Back to" : "Join"} ${name}'s live room: ${room.title}`} onClick={() => onOpen(room)}>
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
  );
}

/** How far along the strip the room at `i` stands. */
const placeOf = (strip: HTMLElement, i: number) => (strip.children[i] as HTMLElement).offsetLeft - (strip.children[0] as HTMLElement).offsetLeft;

/** Which of several is in view. */
const inViewOf = (strip: HTMLElement) => Math.round(strip.scrollLeft / placeOf(strip, 1)) || 0;

/** A thumb's swipe along several of them is the browser's own scrolling, and the page never
 *  hears it (a sideways swipe goes from tab to tab there). A mouse drags them: snapping
 *  would pull them back on its every move. */
function useSwipes(rooms: readonly FollowedRoom[]) {
  const { ref, handlers } = useMouseDragScroll<HTMLDivElement>({
    onGrab: (el) => {
      el.style.scrollSnapType = "none";
    },
    onRelease: (el) => {
      el.style.scrollSnapType = "";
    },
  });
  const several = rooms.length > 1;
  useOwnSwipes(ref, several);
  // The one in view stays in view when one before it ends. Safari would go on to the next.
  const inView = useRef<string | null>(null);
  const look = () => {
    const strip = ref.current;
    if (strip && several) inView.current = rooms[inViewOf(strip)]?.id ?? null;
  };
  useLayoutEffect(() => {
    const strip = ref.current;
    if (!strip || rooms.length < 2) return;
    const at = rooms.findIndex((room) => room.id === inView.current);
    if (at >= 0 && at !== inViewOf(strip)) strip.scrollTo({ left: placeOf(strip, at), behavior: "instant" });
    inView.current = rooms[inViewOf(strip)]?.id ?? null;
  }, [rooms, ref]);
  return { ref, handlers: { ...handlers, onScroll: look } };
}

/** How long a tap on "+2" is on its way to the next one. */
const ON_ITS_WAY_MS = 400;

export function LiveBubble({ rooms, inside = false, onOpen }: { rooms: readonly FollowedRoom[]; /** The reader is in it already. */ inside?: boolean; onOpen: (room: FollowedRoom) => void }) {
  const { ref, handlers } = useSwipes(rooms);
  const going = useRef({ to: 0, until: 0 });
  if (rooms.length === 0) return null;
  const more = rooms.length - 1;
  // After the last comes the first. Tapped again on the way, it goes on from where it was going.
  const next = () => {
    const strip = ref.current;
    if (!strip) return;
    const now = Date.now();
    const to = ((now < going.current.until ? going.current.to : inViewOf(strip)) + 1) % rooms.length;
    going.current = { to, until: now + ON_ITS_WAY_MS };
    strip.scrollTo({ left: placeOf(strip, to), behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  };
  return (
    <div className={s.bubble}>
      <div ref={ref} role="group" aria-label="Live now" className={s.strip} {...handlers}>
        {rooms.map((room) => (
          <Room key={room.id} room={room} inside={inside} beside={more > 0} onOpen={onOpen} />
        ))}
      </div>
      {more > 0 ? (
        <button type="button" className={s.more} aria-label="Show the next live room" onClick={next}>
          +{more}
        </button>
      ) : null}
    </div>
  );
}

/** Every one of them, side by side, to be swiped as the banner is: the next one's two
 *  pictures are in sight. One alone has the width of the screen. */
export function LiveBubbles({ rooms, onOpen }: { rooms: readonly FollowedRoom[]; onOpen: (room: FollowedRoom) => void }) {
  const { ref, handlers } = useSwipes(rooms);
  return (
    <div ref={ref} role="group" aria-label="Live now" className={s.track} {...handlers}>
      {rooms.map((room) => (
        <div key={room.id} className={cn(s.bubble, s.beside, rooms.length === 1 && s.only)}>
          <Room room={room} onOpen={onOpen} />
        </div>
      ))}
    </div>
  );
}
