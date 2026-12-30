"use client";

import { useEffect, useState } from "react";

const WHOLE = { room: 0, top: 0 };

/** The part of the page that is seen: how much of its foot the phone's keyboard stands on, and
 *  how far the phone has moved it up to show a box that is written in. */
export function useSeen(): { room: number; top: number } {
  const [seen, setSeen] = useState(WHOLE);
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const read = () => {
      const room = Math.max(0, Math.round(window.innerHeight - view.height - view.offsetTop));
      const top = Math.max(0, Math.round(view.offsetTop));
      setSeen((was) => (was.room === room && was.top === top ? was : { room, top }));
    };
    read();
    view.addEventListener("resize", read);
    view.addEventListener("scroll", read);
    return () => {
      view.removeEventListener("resize", read);
      view.removeEventListener("scroll", read);
    };
  }, []);
  return seen;
}

/** How much of the screen's foot the phone's keyboard stands on. */
export const useKeyboardRoom = (): number => useSeen().room;
