"use client";

// The foot of Max's drawer. Founder, 2027-01-01: "At the bottom you see the type bar and send icon
// and a mic icon on the bottom left." The bar is the chats' (chat/phone/Composer), and the mic stands
// where their pictures do: held, it listens, and what it hears moves in the bar.

import { useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from "react";
import { ArrowUp, Mic } from "lucide-react";
import { MOST_TEXT } from "@/lib/max/agent/types";
import { cn } from "@/lib/utils";
import m from "./max.module.css";
import type { Talk } from "./useTalk";

/** The phone's keyboard keeps its place while something beside the box is tapped. */
const stay = (e: { preventDefault: () => void }) => e.preventDefault();

/** How high each bar of the voice goes, from one end to the other. */
const WAVE = Array.from({ length: 31 }, (_, i) => 0.3 + 0.7 * Math.abs(Math.sin(i * 1.9) * Math.cos(i * 0.63)) * Math.sin(((i + 1) / 32) * Math.PI) ** 0.5);

export function TalkBar({
  talk,
  busy,
  waits,
  onSay,
}: {
  talk: Talk;
  /** A turn is under way: the next one waits for it. */
  busy: boolean;
  /** Something waits for their "confirm". */
  waits: boolean;
  onSay: (words: string) => void;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  // As high as what is in it.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "";
    if (el.scrollHeight > el.clientHeight) el.style.height = `${el.scrollHeight + 2}px`;
  }, [text]);

  const live = talk.state === "live";
  const ready = text.trim().length > 0 && !busy;
  const send = (e?: FormEvent) => {
    e?.preventDefault();
    if (!ready) return;
    onSay(text.trim());
    setText("");
  };
  const key = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    send();
  };

  return (
    <form className={m.bar} onSubmit={send}>
      <button type="button" className={cn(m.side, m.mic, live ? m.micOn : busy ? m.micBusy : waits && m.micWaits)} aria-label="Hold to talk" aria-pressed={live} {...talk.button}>
        <Mic size={22} strokeWidth={2.1} aria-hidden="true" />
      </button>
      <div className={m.box}>
        <textarea ref={box} className={m.field} rows={1} maxLength={MOST_TEXT} enterKeyHint="send" placeholder="Message Maxx…" aria-label="Message to Maxx" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={key} />
        {live ? (
          <div className={m.wave} role="status" aria-label="Listening">
            {WAVE.map((part, i) => (
              <i key={i} style={{ "--part": part.toFixed(2) } as CSSProperties} />
            ))}
          </div>
        ) : null}
      </div>
      <button type="submit" className={cn(m.side, m.send, ready && m.sendOn)} aria-label="Send" aria-disabled={!ready} onMouseDown={stay}>
        <ArrowUp size={22} strokeWidth={2.4} aria-hidden="true" />
      </button>
    </form>
  );
}
