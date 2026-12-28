"use client";

// One of the room's two chats (RoomChat, StageChat): what is being said, the newest at the
// foot, and the box to say something, which stands in the room bar's place while the
// reader is in it.

import { useCallback, useEffect, useLayoutEffect, useRef, type ComponentProps, type RefObject } from "react";
import { LockKeyhole } from "lucide-react";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { ReplyBar } from "@/components/post/phone/PhonePostPage";
import { Avatar } from "@/components/ui/Avatar";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { EmptyList } from "@/components/ui/EmptyList";
import { cn } from "@/lib/utils";
import { MaxxName, MaxxOrb } from "./maxx";
import s from "./phoneRoom.module.css";
import { marksFor } from "./roomCast";
import { MAXX_AI, YOU, type Reader } from "./roomDesk";
import type { Paid } from "./SuperChatSheet";

export interface Said {
  id: string;
  /** A handle, YOU, or MAXX_AI. */
  who: string;
  picture?: string | null;
  /** What they wear beside their name, in a real room. */
  badges?: readonly UserBadge[];
  words: string;
  /** What it answers. */
  to?: string;
  /** What was sent with it: a Super Chat. */
  paid?: Paid;
  /** Kept from MAXX AI: it is blue. */
  quiet?: boolean;
}

function Line({ of, me }: { of: Said; me: Reader | null }) {
  const mine = of.who === YOU;
  const name = mine ? (me?.username ?? "You") : of.who;
  const marks = mine ? (me?.badges ?? []) : (of.badges ?? marksFor(of.who));
  return (
    <div className={cn(s.line, of.paid && s.paid)}>
      {of.who === MAXX_AI ? (
        <MaxxOrb size={24} className={s.linePicture} />
      ) : (
        <Avatar src={(mine ? me?.avatarUrl : of.picture) ?? null} alt={name} size={24} className={s.linePicture} profileHandle={mine ? me?.username : of.who} />
      )}
      <div className={s.lineWords}>
        <p className={s.lineWho}>
          {of.who === MAXX_AI ? (
            <MaxxName check={14} />
          ) : (
            <>
              <span className="truncate">{name}</span>
              {marks.length > 0 ? <BadgeRow badges={[...marks]} size={13} /> : null}
            </>
          )}
          {of.quiet ? <LockKeyhole size={11} strokeWidth={2.6} className={s.lineLock} aria-label="Private" /> : null}
        </p>
        {of.to ? <p className={s.lineTo}>{of.to}</p> : null}
        <p className={cn(s.lineText, of.quiet && s.quiet)}>{of.words}</p>
      </div>
      {of.paid ? (
        <span className={s.paidSum}>
          {of.paid.points ? <DiamondGlyph size={16} glow={false} className={s.paidGem} /> : null}
          {of.paid.figure}
          {of.paid.under ? <small>{of.paid.under}</small> : null}
        </span>
      ) : null}
    </div>
  );
}

type Box = ComponentProps<typeof ReplyBar>;

export function ChatPane({
  name,
  lines,
  me,
  answering = false,
  empty,
  box,
  writing,
  going,
  up,
  say,
  aside,
  blue = false,
  send,
  onOut,
}: {
  name: string;
  lines: readonly Said[];
  /** Null until it is known who reads. */
  me: Reader | null;
  /** MAXX AI is about to say something. */
  answering?: boolean;
  /** What stands there while nothing has been said. */
  empty?: string;
  box: RefObject<HTMLTextAreaElement | null>;
  /** The reader is in the box, and it is fading for want of words (still.ts). */
  writing: boolean;
  going: boolean;
  /** The keyboard is up under it. */
  up: boolean;
  say: NonNullable<Box["say"]>;
  aside?: Box["aside"];
  /** What is written now is private. */
  blue?: boolean;
  send: (words: string) => void;
  onOut: () => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const said = useRef<HTMLDivElement>(null);

  // The newest stays in sight, unless the reader has gone up to read: when
  // something is said, and when the list's own place grows or shrinks (the
  // keyboard, another tab and back, the box with what is written in it, the
  // room's bar on its way out and in).
  const atEnd = useRef(true);
  const toEnd = useCallback(() => {
    const el = scroller.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, []);
  useLayoutEffect(toEnd, [lines, answering, writing, toEnd]);
  useEffect(() => {
    const el = scroller.current;
    const field = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (field && field.offsetHeight > 0) el.style.setProperty("--box", `${field.offsetHeight}px`);
      toEnd();
    });
    ro.observe(el);
    // With the room under the last line: that is what changes when the bar goes.
    if (said.current) ro.observe(said.current, { box: "border-box" });
    if (field) ro.observe(field);
    return () => ro.disconnect();
  }, [box, toEnd]);

  return (
    <>
      <div
        ref={scroller}
        className={cn(s.scroll, s.chat, writing && s.chatWriting)}
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        <div ref={said} className={cn(s.said, writing && s.saidWriting)} role="log" aria-label={name}>
          {lines.map((l) => (
            <Line key={l.id} of={l} me={me} />
          ))}
          {answering ? (
            <div className={s.line}>
              <MaxxOrb size={24} className={s.linePicture} />
              <div className={s.lineWords}>
                <p className={s.lineWho}>
                  <MaxxName check={14} />
                </p>
                <p className={s.dots} role="img" aria-label="is answering">
                  <i />
                  <i />
                  <i />
                </p>
              </div>
            </div>
          ) : null}
        </div>
      </div>
      {empty && lines.length === 0 && !writing ? (
        <div className={s.nothing}>
          <EmptyList words={empty} />
        </div>
      ) : null}
      <div className={cn(s.box, !writing && s.away, going && s.going, blue && s.blue)} onBlur={onOut}>
        <ReplyBar
          box={box}
          up={up}
          say={say}
          stay
          aside={aside}
          send={async (words) => {
            send(words);
            return null;
          }}
          onSent={() => {
            atEnd.current = true;
            toEnd();
          }}
        />
      </div>
    </>
  );
}
