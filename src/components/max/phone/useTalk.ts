"use client";

// Hold to talk. Founder, 2026-12-30: "walkie-talkie style: hold to speak, release to mute."
//
// The microphone opens with the press, so that the first word is not lost to it, and shows once the
// finger has been down for LEAST_HOLD_MS. The phone's own question about it takes the finger off the
// button: what opens after that is closed again at once, and the next hold talks.

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject, type SyntheticEvent } from "react";
import { practiceOn } from "@/components/token/phone/practice";
import { MOST_TALK_MS } from "@/lib/max/agent/types";
import { noEar, ownEar, recorder, type Ear, type Heard } from "./ears";
import { LEAST_HOLD_MS, PRACTICE_HOLD_MS, isSaid, micWords } from "./talkRules";

export interface Talk {
  /** "live": the button is held and he listens. "ending": it was let go, and the last of it is still
   *  being put together. */
  state: "off" | "live" | "ending";
  /** What the phone itself makes out so far. Empty while the server does it. */
  words: string;
  /** What the button takes. */
  button: {
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => void;
    onPointerUp: (e: PointerEvent<HTMLButtonElement>) => void;
    onPointerCancel: () => void;
    onLostPointerCapture: () => void;
    onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => void;
    onKeyUp: (e: KeyboardEvent<HTMLButtonElement>) => void;
    onBlur: () => void;
    onContextMenu: (e: SyntheticEvent) => void;
  };
}

interface Press {
  at: number;
  ear: Ear | null;
  timers: number[];
}

export function useTalk({
  hears,
  stage,
  busy,
  onPress,
  onRelease,
  onHeard,
  onRefused,
}: {
  /** The server makes out recordings: asked at each press. */
  hears: () => boolean;
  /** What shows how loud it is: `--level` on it goes from 0 to 1. */
  stage: RefObject<HTMLElement | null>;
  /** A turn is under way: the button waits. */
  busy: boolean;
  onPress: () => void;
  onRelease: () => void;
  /** Null: it was held, and nothing was heard. */
  onHeard: (heard: Heard | null) => void;
  /** The microphone stayed shut: why, in a line. */
  onRefused: (line: string) => void;
}): Talk {
  const [state, setState] = useState<Talk["state"]>("off");
  const [words, setWords] = useState("");
  const press = useRef<Press | null>(null);
  const gone = useRef(false);

  const latest = useRef({ onPress, onRelease, onHeard, onRefused, hears });
  useEffect(() => {
    latest.current = { onPress, onRelease, onHeard, onRefused, hears };
  });

  // Both are told when the finger came and went, not when this page got round to it: on a busy
  // phone a tap would pass for something said.
  const end = useCallback((taken: boolean, at = performance.now()) => {
    const me = press.current;
    if (!me) return;
    press.current = null;
    me.timers.forEach((t) => window.clearTimeout(t));
    const keep = isSaid(at - me.at, taken, practiceOn() ? PRACTICE_HOLD_MS : LEAST_HOLD_MS);
    if (!gone.current) setState(keep && me.ear ? "ending" : "off");
    latest.current.onRelease();
    if (!me.ear) return;
    void me.ear.stop(keep).then(
      (heard) => {
        if (gone.current) return;
        setWords("");
        setState((now) => (now === "ending" ? "off" : now));
        if (keep) latest.current.onHeard(heard);
      },
      () => {
        // What was held could not be put together: nothing was heard.
        if (gone.current) return;
        setState("off");
        if (keep) latest.current.onHeard(null);
      }
    );
  }, []);

  const begin = useCallback((at: number) => {
    if (press.current) return;
    const me: Press = { at, ear: null, timers: [] };
    press.current = me;
    latest.current.onPress();
    setWords("");
    const show = () => {
      if (press.current === me && me.ear && performance.now() - me.at >= LEAST_HOLD_MS - 5) setState("live");
    };
    me.timers.push(window.setTimeout(show, LEAST_HOLD_MS), window.setTimeout(() => end(false), MOST_TALK_MS));
    const refused = (name: string) => {
      if (press.current === me) end(true);
      const line = micWords(name);
      if (line && !gone.current) latest.current.onRefused(line);
    };
    const on = {
      level: (level: number) => stage.current?.style.setProperty("--level", level.toFixed(3)),
      words: (said: string) => press.current === me && setWords(said),
      broke: refused,
    };
    const open = practiceOn() ? noEar : latest.current.hears() && typeof MediaRecorder !== "undefined" ? recorder : ownEar;
    open(on).then(
      (ear) => {
        // Let go while it was still opening: nobody is listened to.
        if (press.current !== me) return void ear.stop(false);
        me.ear = ear;
        show();
      },
      (e: unknown) => refused(e instanceof Error ? e.name : "")
    );
  }, [end, stage]);

  // The drawer closes, or the person leaves the app with the button held: the microphone goes too.
  useEffect(() => {
    gone.current = false;
    const away = () => document.visibilityState === "hidden" && end(true);
    document.addEventListener("visibilitychange", away);
    return () => {
      document.removeEventListener("visibilitychange", away);
      // First let go, so that nothing is left looking as if it listened.
      end(true);
      gone.current = true;
    };
  }, [end]);

  return {
    state,
    words,
    button: {
      onPointerDown: (e) => {
        if (busy || state === "ending" || e.button !== 0) return;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Not captured: it still ends when the finger is lifted over it.
        }
        begin(e.timeStamp);
      },
      onPointerUp: (e) => end(false, e.timeStamp),
      onPointerCancel: () => end(true),
      onLostPointerCapture: () => end(true),
      // The same hold with a key.
      onKeyDown: (e) => {
        if (e.key !== " " && e.key !== "Enter") return;
        e.preventDefault();
        if (!e.repeat && !busy && state !== "ending") begin(e.timeStamp);
      },
      onKeyUp: (e) => {
        if (e.key === " " || e.key === "Enter") end(false, e.timeStamp);
      },
      onBlur: () => end(true),
      // A long press brings no menu.
      onContextMenu: (e) => e.preventDefault(),
    },
  };
}
