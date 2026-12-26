"use client";

import { useEffect, useState } from "react";

/** How much of the screen's foot the phone's keyboard stands on. */
export function useKeyboardRoom(): number {
  const [room, setRoom] = useState(0);
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const read = () => setRoom(Math.max(0, Math.round(window.innerHeight - view.height - view.offsetTop)));
    read();
    view.addEventListener("resize", read);
    view.addEventListener("scroll", read);
    return () => {
      view.removeEventListener("resize", read);
      view.removeEventListener("scroll", read);
    };
  }, []);
  return room;
}
