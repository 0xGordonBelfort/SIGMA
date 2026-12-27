"use client";

// Founder, 2026-12-27: "If the screen/ live chat sits still for more than 3 seconds all top
// icons and bottom reply bar fade away, on tap or swipe they return."
//
// Still is the reader's hand. The chat goes on by itself, and that brings nothing back.

import { useEffect, useState, type RefObject } from "react";

const STILL_MS = 3_000;
/** The box to write in goes the same way: "Fade away after 4 seconds", and a message
 *  later "Make it 5 seconds". */
const UNUSED_MS = 5_000;
const FADE_MS = 400;
/** A finger that has gone further than this swipes. */
const SWIPE_PX = 10;

let held = 0;
/** Something is open that came out of them, a menu or a tray: they stay for as long. */
export function useHold(open: boolean) {
  useEffect(() => {
    if (!open) return;
    held += 1;
    return () => {
      held -= 1;
    };
  }, [open]);
}

/** Whether they are away, while `on`. The tap that brings them back does nothing else in
 *  `under`, the place they are over: nobody presses a button they cannot see. */
export function useStill(on: boolean, under: RefObject<HTMLElement | null>): boolean {
  const [still, setStill] = useState(false);
  useEffect(() => {
    if (!on) return;
    let away = false;
    let from: { x: number; y: number } | null = null;
    let timer = 0;
    const be = (to: boolean) => {
      away = to;
      setStill(to);
    };
    const wait = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => (held > 0 ? wait() : be(true)), STILL_MS);
    };
    const back = () => {
      if (away) be(false);
      wait();
    };
    const tapped = (e: Event) => {
      if (away && e.cancelable && under.current?.contains(e.target as Node)) {
        e.preventDefault();
        e.stopPropagation();
      }
      back();
    };
    const down = (e: TouchEvent) => {
      from = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      wait();
    };
    const moved = (e: TouchEvent) => {
      if (from && Math.hypot(e.touches[0].clientX - from.x, e.touches[0].clientY - from.y) > SWIPE_PX) back();
    };
    // On a phone the finger's own events: a tap on plain words makes no click there.
    const quietly = { capture: true, passive: true } as const;
    const first = { capture: true, passive: false } as const;
    wait();
    window.addEventListener("touchstart", down, quietly);
    window.addEventListener("touchmove", moved, quietly);
    window.addEventListener("touchend", tapped, first);
    window.addEventListener("click", tapped, first);
    window.addEventListener("wheel", back, quietly);
    window.addEventListener("keydown", back, quietly);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("touchstart", down, quietly);
      window.removeEventListener("touchmove", moved, quietly);
      window.removeEventListener("touchend", tapped, first);
      window.removeEventListener("click", tapped, first);
      window.removeEventListener("wheel", back, quietly);
      window.removeEventListener("keydown", back, quietly);
      setStill(false);
    };
  }, [on, under]);
  return on && still;
}

/** Whether the box the reader is in is fading, while `on`: nothing has been touched or
 *  written for as long, and there are no words in it. At the end of that they are taken
 *  out of it, and the phone puts its keyboard away. */
export function useUnused(on: boolean): boolean {
  const [going, setGoing] = useState(false);
  useEffect(() => {
    if (!on) return;
    let timer = 0;
    const wait = () => {
      window.clearTimeout(timer);
      setGoing(false);
      timer = window.setTimeout(() => {
        const box = document.activeElement;
        if (!(box instanceof HTMLTextAreaElement)) return;
        if (held > 0 || box.value.trim()) return wait();
        setGoing(true);
        timer = window.setTimeout(() => box.blur(), FADE_MS);
      }, UNUSED_MS);
    };
    const used = ["keydown", "input", "touchstart", "touchend", "click", "wheel"] as const;
    const quietly = { capture: true, passive: true } as const;
    wait();
    for (const what of used) window.addEventListener(what, wait, quietly);
    return () => {
      window.clearTimeout(timer);
      for (const what of used) window.removeEventListener(what, wait, quietly);
      setGoing(false);
    };
  }, [on]);
  return on && going;
}
