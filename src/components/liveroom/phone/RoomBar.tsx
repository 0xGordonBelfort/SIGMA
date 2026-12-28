"use client";

// The live room's bottom row, where the reply bar was.
//
// Founder, 2026-12-27, over a picture of X's Space: "the bottom of the stage buttons that
// we want to replicate. 1/1". So: X's five in X's order, at X's sizes and gaps (measured
// off that picture; phoneRoom.module.css .bar has the figures):
//
//   the microphone   on the left, larger. A listener asks to speak with it; whoever is
//                    on stage turns their own on and off
//   the arrow        ours, not X's: "put a mail arrow icon between the speaker and
//                    [people] icon. Make it small like the ones on the right and if the
//                    user taps that the type message and send message bar appear", in the
//                    place of all of these until it fades (still.ts, useUnused)
//   people           everybody in the room (RoomGuests), to whoever is on stage: "the
//                    listeners will never see the [people] icon or the stage chat icon"
//   heart and plus   a reaction
//   scissors         a clip of the last half minute (ShareClip), in a room that can make one
//   the pill         the comments on the room's post and how many there are, as in X:
//                    PhoneRoom has the founder's words for what it opens. "These differ
//                    from the live chat texts"
//
// And, the same hour: "Make the icons match our DEX Home Screen icons glass look. The
// heart with a + symbol has our original emojis in it", "The speaker icon can be an
// actual icon not an emoji but [no] text below it". So the glass, the outlines and the
// greys are the home bar's (nav/bottomNav.module.css).
//
// The Chart tab has the token page's Buy bar in this one's place. The bolt is in that;
// share is over the chat, and so is a listener's Super Chat (ChatTools).

import { useEffect, useId, useState, type ReactNode } from "react";
import { Mic, MicOff, Scissors, Send } from "lucide-react";
import nav from "@/components/nav/bottomNav.module.css";
import { countCompact } from "@/components/token/phone/phoneTokenMath";
import { cn } from "@/lib/utils";
import { ACTION_REACTION_EMOJIS } from "../chrome/LiveActionBar";
import s from "./phoneRoom.module.css";
import { useHold } from "./still";

/** The desktop room's reactions with its heart in front. The raised hand is the
 *  microphone's here, as it is there for whoever listens. */
const REACTIONS = ["❤️", ...ACTION_REACTION_EMOJIS.filter((e) => e !== "✋")];

/** An outline in the home bar's weight: 1.75 thick at the size it stands. */
const Line = ({ children }: { children: ReactNode }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

const People = () => (
  <Line>
    <circle cx="7.4" cy="5.4" r="2" />
    <path d="M7.3 17.4H2.2C2.4 12.9 4.2 10.4 7.3 10.4C8.6 10.4 9.6 10.8 10.4 11.5" />
    <circle cx="15.8" cy="6.9" r="2.6" />
    <path d="M9.8 20.6C9.8 15.6 12.2 12.4 15.85 12.4C19.5 12.4 21.9 15.6 21.9 20.6Z" />
  </Line>
);

const HeartPlus = () => (
  <Line>
    <path d="M21.5 9.2C21.5 6 19.5 3.7 16.8 3.7C14.7 3.7 13 4.8 12 6.5C11 4.8 9.3 3.7 7.2 3.7C4.5 3.7 2.5 6 2.5 8.9C2.5 13.6 6.6 17.3 12 20.3" />
    <path d="M18 12.1V19.3M14.4 15.7H21.6" />
  </Line>
);

const Bubble = () => (
  <Line>
    <path d="M11 17.4H9.9C5.7 17.4 2.5 14.2 2.5 10.1C2.5 6.1 5.7 2.9 9.9 2.9H14.2C18.4 2.9 21.6 6.1 21.6 10.1C21.6 13 20 15.2 17.6 16.5L11 20.3Z" />
  </Line>
);

/** The reader's own microphone: a listener's request for one, or theirs on stage. */
export type MicState = "ask" | "asked" | "on" | "off";
const MIC_WORDS: Readonly<Record<MicState, string>> = {
  ask: "Ask to speak",
  asked: "Take back your request to speak",
  on: "Turn your microphone off",
  off: "Turn your microphone on",
};

export function RoomBar({
  mic,
  onMic,
  asking,
  onGuests,
  onReact,
  onClip,
  onWrite,
  comments,
  reading,
  onComments,
}: {
  mic: MicState;
  onMic: () => void;
  /** How many ask to speak, to whoever may let them. */
  asking: number;
  /** To whoever is on stage. */
  onGuests?: () => void;
  onReact: (emoji: string) => void;
  onClip?: () => void;
  onWrite: () => void;
  /** Null without a post of the room's to comment on. */
  comments: number | null;
  /** They are open: the pill closes them. */
  reading: boolean;
  onComments: () => void;
}) {
  const [tray, setTray] = useState(false);
  const trayId = useId();
  useHold(tray);
  useEffect(() => {
    if (!tray) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setTray(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tray]);

  return (
    <>
      {/* It stays up for as many as the reader has in them; a tap anywhere else
          puts it away. */}
      {tray ? <div className={s.trayScrim} onClick={() => setTray(false)} aria-hidden="true" /> : null}
      {tray ? (
        <div id={trayId} className={cn(nav.glass, s.tray)} role="group" aria-label="Reactions">
          {REACTIONS.map((emoji) => (
            <button key={emoji} type="button" className={s.reaction} aria-label={`React with ${emoji}`} onClick={() => onReact(emoji)}>
              {emoji}
            </button>
          ))}
        </div>
      ) : null}
      <div className={s.foot} aria-hidden="true" />
      <div className={s.bar} role="toolbar" aria-label="Live room">
        <button type="button" className={cn(nav.glass, s.tool, s.mic, (mic === "asked" || mic === "on") && s.lit)} aria-label={MIC_WORDS[mic]} onClick={onMic}>
          {mic === "off" ? <MicOff size={23} strokeWidth={1.8} aria-hidden="true" /> : <Mic size={23} strokeWidth={1.8} aria-hidden="true" />}
        </button>
        <button type="button" className={cn(nav.glass, s.tool)} aria-label="Write a message" onClick={onWrite}>
          <Send size={17} strokeWidth={2.3} aria-hidden="true" className="-translate-x-px translate-y-px" />
        </button>
        {onGuests ? (
          <button type="button" className={cn(nav.glass, s.tool)} aria-label={asking > 0 ? `Guests, ${asking} asking to speak` : "Guests"} aria-haspopup="dialog" onClick={onGuests}>
            <People />
            {asking > 0 ? (
              <span className={s.asking} aria-hidden="true">
                {asking}
              </span>
            ) : null}
          </button>
        ) : null}
        <button type="button" className={cn(nav.glass, s.tool, tray && s.lit)} aria-label="React" aria-expanded={tray} aria-controls={trayId} onClick={() => setTray(!tray)}>
          <HeartPlus />
        </button>
        {onClip ? (
          <button type="button" className={cn(nav.glass, s.tool)} aria-label="Share a clip" aria-haspopup="dialog" onClick={onClip}>
            <Scissors size={19} strokeWidth={2.2} aria-hidden="true" />
          </button>
        ) : null}
        {comments === null ? null : (
          <button
            type="button"
            className={cn(nav.glass, nav.trade, s.tool, s.talk, reading && s.lit)}
            aria-label={`Comments, ${comments}`}
            aria-haspopup="dialog"
            aria-expanded={reading}
            onClick={() => {
              setTray(false);
              onComments();
            }}
          >
            <Bubble />
            {countCompact(comments)}
          </button>
        )}
      </div>
    </>
  );
}
