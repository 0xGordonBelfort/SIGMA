"use client";

// One message: the reader's own at the right in green, everybody else's at the left in charcoal
// (the two colours of the desktop's chats). The time stands in its last line.

import { memo, useState, type ReactNode } from "react";
import Link from "next/link";
import { Clock3, Pin } from "lucide-react";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { Avatar } from "@/components/ui/Avatar";
import { cn } from "@/lib/utils";
import s from "./chat.module.css";
import { timeWords, type ChatLine } from "./lines";
import { ReactionChips } from "./ReactionChips";
import { useLongPress } from "./useLongPress";

/** A message that was rested on, for MessageMenu: itself, and the bubble on the screen. */
export interface HeldLine<L extends ChatLine = ChatLine> {
  line: L;
  card?: ReactNode;
  first: boolean;
  named: boolean;
  on: HTMLElement;
}

function Picture({ src }: { src: string }) {
  const [is, setIs] = useState<"coming" | "here" | "lost">("coming");
  if (is === "lost") return <span className={s.lost}>Couldn&rsquo;t load the picture.</span>;
  return (
    // A chat's pictures come from wherever they were kept, a GIF among them: as the desktop's do.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="Picture" className={cn(s.picture, is === "coming" && s.pictureComing)} draggable={false} onLoad={() => setIs("here")} onError={() => setIs("lost")} />
  );
}

/** What is in the bubble. `card` stands in it as a picture does (a shared result). */
export function BubbleBody({ line, card, named = false, onJump }: { line: ChatLine; card?: ReactNode; /** With the name over it: the first of what somebody else wrote where several write. */ named?: boolean; onJump?: (id: string) => void }) {
  const stamp = (
    <>
      {line.pinned ? <Pin size={10} strokeWidth={2.6} aria-label="Pinned" /> : null}
      {line.edited ? "edited " : null}
      {line.state === "sending" ? <Clock3 size={11} strokeWidth={2.6} aria-label="Sending" /> : timeWords(line.at)}
    </>
  );
  // Once in the line, unseen, to keep the words clear of it, and once at the end of it.
  const time = (
    <>
      <span className={s.timeRoom} aria-hidden="true">
        {stamp}
      </span>
      <span className={s.time}>{stamp}</span>
    </>
  );
  if (line.gone) {
    return (
      <p className={cn(s.words, s.gone)}>
        {line.gone}
        {time}
      </p>
    );
  }
  const { quote } = line;
  const said = quote ? (
    <>
      {quote.gone ? null : <b>{quote.name}</b>}
      <span>{quote.words}</span>
    </>
  ) : null;
  const to = quote?.gone ? undefined : quote?.id;
  const text = line.text.trim();
  return (
    <>
      {named ? (
        <span className={s.name}>
          {line.username ? <Link href={`/profile/${line.username}`}>{line.name}</Link> : <span>{line.name}</span>}
          {line.badges?.length ? <BadgeRow badges={[...line.badges]} size={13} max={2} /> : null}
        </span>
      ) : null}
      {said && onJump && to ? (
        <button type="button" className={s.quote} onClick={() => onJump(to)}>
          {said}
        </button>
      ) : said ? (
        <span className={s.quote}>{said}</span>
      ) : null}
      {line.image ? <Picture src={line.image} /> : null}
      {card}
      {text ? (
        <p className={s.words}>
          {line.text}
          {time}
        </p>
      ) : (
        <span className={s.timeOver}>{stamp}</span>
      )}
    </>
  );
}

/** The bubble itself, without its place in the list: MessageMenu lifts it. */
export function bubbleClass(line: ChatLine, first: boolean, card: boolean): string {
  const bare = !line.gone && !line.text.trim() && (card || Boolean(line.image));
  return cn(s.bubble, line.mine && s.mine, first && s.first, line.gone && s.bubbleGone, (line.image || card) && !line.gone && s.withPicture, bare && s.bare, card && !line.gone && s.withCard);
}

function Bubble_<L extends ChatLine>({
  line,
  first,
  last,
  people = false,
  card,
  onHold,
  onReact,
  onJump,
  onAgain,
  onDrop,
}: {
  line: L;
  /** Of what one person wrote in one go (lines.ts chatRows). */
  first: boolean;
  last: boolean;
  /** Several people write here: everybody else has their picture and their name. */
  people?: boolean;
  /** A card of its own that came with the message. */
  card?: ReactNode;
  /** A finger has rested on it. Absent: nothing can be done with it. */
  onHold?: (held: HeldLine<L>) => void;
  onReact?: (line: L, emoji: string) => void;
  /** To the message it answers. */
  onJump?: (id: string) => void;
  /** It was not sent: once more, or away with it. */
  onAgain?: (line: L) => void;
  onDrop?: (line: L) => void;
}) {
  const named = people && first && !line.mine && !line.gone;
  const press = useLongPress(onHold && !line.gone ? (on) => onHold({ line, card, first, named, on }) : undefined);
  const unsent = line.state === "failed" || line.state === "unsure";
  return (
    <div className={cn(s.row, line.mine && s.rowMine, first && s.rowFirst, people && !line.mine && s.rowWho)} data-line={line.id}>
      <div className={s.said}>
        {people && !line.mine && last ? (
          <span className={s.who}>
            <Avatar src={line.picture} alt={line.name} size={32} className="!rounded-[9px]" profileHandle={line.username} />
          </span>
        ) : null}
        <div className={cn(bubbleClass(line, first, card != null), line.state && s.waits)} {...press}>
          <BubbleBody line={line} card={card} named={named} onJump={onJump} />
        </div>
      </div>
      <ReactionChips of={line.reactions ?? []} onTap={onReact ? (emoji) => onReact(line, emoji) : undefined} />
      {unsent ? (
        <span className={cn(s.unsent, line.state === "failed" && s.failed)} role={line.state === "failed" ? "alert" : "status"}>
          <span>{line.state === "failed" ? `Not sent.${line.note ? ` ${line.note}` : ""}` : "Not confirmed."}</span>
          {onAgain ? (
            <button type="button" onClick={() => onAgain(line)}>
              Try again
            </button>
          ) : null}
          {onDrop ? (
            <button type="button" className={s.drop} onClick={() => onDrop(line)}>
              Discard
            </button>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

/** Drawn again only when its own message changes: a long chat is many of them. */
export const Bubble = memo(Bubble_) as typeof Bubble_;

export function DayLine({ words }: { words: string }) {
  return (
    <div className={s.day}>
      <span>{words}</span>
    </div>
  );
}

/** The room's own line, in the middle: nobody wrote it. */
export function NoticeLine({ line }: { line: ChatLine }) {
  return (
    <div className={s.notice} data-line={line.id}>
      <span className={cn(line.notice === "warn" && s.noticeWarn, line.notice === "out" && s.noticeOut)}>{line.text}</span>
    </div>
  );
}
