"use client";

// What was said: the person's words on the right, his on the left, and between them the actions he
// read back and what he brought up. Founder, 2026-12-30: the orb at the top, "a simple chat below".

import { useLayoutEffect, useRef } from "react";
import type { Held as ChartOf } from "@/components/profile/phone/book";
import { cn } from "@/lib/utils";
import { ActionView } from "./ActionView";
import m from "./max.module.css";
import { ShowView } from "./ShowView";
import type { Line } from "./turn";
import { again } from "./useMax";
import type { Talk } from "./useTalk";

/** What they are saying, while nobody has made it out yet. */
function Coming({ live, words }: { live: boolean; words: string }) {
  return (
    <div className={cn(m.said, m.theirs, m.coming)} role={live ? undefined : "status"} aria-label={live ? undefined : "One moment"}>
      {words ? <span>{words}</span> : null}
      {live ? null : [0, 1, 2].map((i) => <i key={i} className={m.dot} style={{ animationDelay: `${i * 0.16}s` }} aria-hidden="true" />)}
    </div>
  );
}

export function Conversation({ lines, talk, onChart, onCollection }: { lines: readonly Line[]; talk: Talk; onChart: (on: ChartOf) => void; onCollection: (slug: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  // A conversation is where it has got to: whatever comes is brought into sight.
  // While the mic is held its voice moves in the bar. Here stand the words, where the phone itself
  // makes them out.
  const coming = talk.state === "ending" || (talk.state === "live" && talk.words !== "");
  const said = lines.length + (coming ? 1 : 0);
  useLayoutEffect(() => {
    if (box.current) box.current.scrollTop = 0;
  }, [said]);
  const rows = lines.map((l) =>
    l.kind === "action" ? (
      <ActionView key={l.id} line={l} onChart={onChart} onCollection={onCollection} />
    ) : l.kind === "show" ? (
      <ShowView key={l.id} show={l.show} onChart={onChart} onCollection={onCollection} />
    ) : l.kind === "note" ? (
      l.again ? (
        <button key={l.id} type="button" className={cn(m.note, m.noteAgain)} onClick={again}>
          {l.text}
          <b>Try again</b>
        </button>
      ) : (
        <p key={l.id} className={m.note} role="alert">
          {l.text}
        </p>
      )
    ) : l.text === null ? (
      <Coming key="coming" live={false} words="" />
    ) : (
      <p key={l.id} className={cn(m.said, l.kind === "max" ? m.his : m.theirs)}>
        {l.text}
      </p>
    )
  );
  // The same bubble from the first word until somebody has made out what was said.
  if (coming && !lines.some((l) => l.kind === "you" && l.text === null)) rows.push(<Coming key="coming" live={talk.state === "live"} words={talk.words} />);
  return (
    <div ref={box} className={m.talk}>
      <div className={m.lines} role="log" aria-label="Conversation">
        {rows}
      </div>
    </div>
  );
}
