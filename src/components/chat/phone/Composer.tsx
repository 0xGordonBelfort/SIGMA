"use client";

// The box a message is written in, at the foot of a chat: the reply bar of a post's page
// (post/phone/phonePost.module.css .bar), with what is being answered over it. Sending is a tap,
// and the box is empty at once: what becomes of the message is said at the message.

import { useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { ArrowUp, ImagePlus, Loader2, Smile, X } from "lucide-react";
import { PICTURES, usePicture } from "@/components/create/phone/picture";
import { cn } from "@/lib/utils";
import s from "./chat.module.css";

export interface ComposerHandle {
  /** Inside a tap this brings the keyboard. */
  focus: () => void;
  /** Words back into the box, unless something else is in it by now. */
  put: (words: string) => void;
}

/** The phone's keyboard keeps its place while something beside the box is tapped. */
const stay = (e: { preventDefault: () => void }) => e.preventDefault();

const nothing = () => {};

export function Composer({
  ref,
  hint = "Message…",
  most = 2_000,
  reply,
  onReplyOff,
  over,
  filled = false,
  photos,
  emojis,
  said,
  onSend,
}: {
  ref?: Ref<ComposerHandle>;
  hint?: string;
  /** The longest message there is. */
  most?: number;
  /** What is being answered. */
  reply?: { name: string; words: string } | null;
  onReplyOff?: () => void;
  /** A card that goes with the next message, over the box. `filled`: it can go without words. */
  over?: ReactNode;
  filled?: boolean;
  /** Photos and GIFs go here too: where they are kept (/api/upload/…). A practice run keeps none. */
  photos?: { to: string; practice: boolean };
  /** Absent: no emoji button. */
  emojis?: readonly string[];
  /** Why nothing can go out, over the box. */
  said?: string | null;
  onSend: (words: string, image: string | null) => void;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [faces, setFaces] = useState(false);
  const [image, setImage] = useState<string | null>(null);
  const [staged, setStaged] = useState(false);
  const picture = usePicture(image, photos ? setImage : nothing, photos?.practice ?? true, photos?.to);
  const shown = staged && !picture.failed ? picture.shown : null;

  useImperativeHandle(ref, () => ({
    focus: () => box.current?.focus({ preventScroll: true }),
    put: (words) => setText((now) => now || words),
  }));

  // As high as what is in it.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "";
    if (el.scrollHeight > el.clientHeight) el.style.height = `${el.scrollHeight}px`;
  }, [text]);

  const ready = (text.trim().length > 0 || filled || shown !== null) && !(shown && picture.sending);
  const send = () => {
    if (!ready) return;
    onSend(text.trim(), shown ? image : null);
    setText("");
    setStaged(false);
    setFaces(false);
  };
  const key = (e: KeyboardEvent) => {
    // A phone's own Return starts a new line.
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || !window.matchMedia("(pointer: fine)").matches) return;
    e.preventDefault();
    send();
  };
  const face = (emoji: string) => {
    const el = box.current;
    if (!el || el.value.length + emoji.length > most) return;
    const at = el.selectionStart + emoji.length;
    setText(el.value.slice(0, el.selectionStart) + emoji + el.value.slice(el.selectionEnd));
    requestAnimationFrame(() => el.setSelectionRange(at, at));
  };

  const wrong = said ?? (staged && picture.failed ? "Couldn't add that picture. Try again." : null);
  return (
    <div className={s.composer}>
      {wrong ? (
        <p className={s.wrong} role="alert">
          {wrong}
        </p>
      ) : null}
      {reply ? (
        <div className={s.reply}>
          <span className={s.replyWords}>
            <b>Reply to {reply.name}</b>
            <span>{reply.words}</span>
          </span>
          <button type="button" className={s.replyOff} aria-label="Cancel the reply" onMouseDown={stay} onClick={onReplyOff}>
            <X size={18} strokeWidth={2.3} aria-hidden="true" />
          </button>
        </div>
      ) : null}
      {over}
      {shown ? (
        <StagedCard onOff={() => setStaged(false)} label="Remove the picture">
          {/* eslint-disable-next-line @next/next/no-img-element -- the phone's own copy of it */}
          <img src={shown} alt="Picture to send" className={cn(s.stagedPicture, picture.sending && s.stagedGoing)} />
          {picture.sending ? <Loader2 size={20} className={cn(s.stagedWait, "animate-spin")} aria-label="Adding the picture" /> : null}
        </StagedCard>
      ) : null}
      {faces && emojis ? (
        <div className={s.faces} role="group" aria-label="Emoji">
          {emojis.map((emoji) => (
            <button key={emoji} type="button" onMouseDown={stay} onClick={() => face(emoji)}>
              {emoji}
            </button>
          ))}
        </div>
      ) : null}
      <div className={s.composerRow}>
        {photos ? (
          <>
            <button type="button" className={s.photo} aria-label="Add a photo or GIF" onMouseDown={stay} onClick={() => file.current?.click()}>
              <ImagePlus size={21} strokeWidth={2} aria-hidden="true" />
            </button>
            <input
              ref={file}
              type="file"
              hidden
              accept={PICTURES}
              onChange={(e) => {
                const one = e.target.files?.[0];
                // The same one can be picked again.
                e.target.value = "";
                if (!one) return;
                setStaged(true);
                picture.take(one);
              }}
            />
          </>
        ) : null}
        <div className={s.box}>
          <textarea ref={box} rows={1} className={cn(s.field, emojis && s.fieldFaces)} value={text} maxLength={most} placeholder={hint} aria-label="Message" onChange={(e) => setText(e.target.value)} onKeyDown={key} />
          {emojis ? (
            <button type="button" className={cn(s.smile, faces && s.smileOn)} aria-label="Emoji" aria-expanded={faces} onMouseDown={stay} onClick={() => setFaces(!faces)}>
              <Smile size={21} strokeWidth={2} aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <button type="button" className={cn(s.send, ready && s.sendOn)} aria-label="Send" aria-disabled={!ready} onMouseDown={stay} onClick={send}>
          <ArrowUp size={22} strokeWidth={2.4} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/** What goes with the next message, over the box, with the way to leave it out. */
export function StagedCard({ label, onOff, children }: { label: string; onOff: () => void; children: ReactNode }) {
  return (
    <div className={s.staged}>
      {children}
      <button type="button" className={s.stagedOff} aria-label={label} onMouseDown={stay} onClick={onOff}>
        <X size={15} strokeWidth={2.6} aria-hidden="true" />
      </button>
    </div>
  );
}

/** In the box's place for somebody who cannot write here. */
export function ChatNote({ children }: { children: ReactNode }) {
  return <div className={cn(s.composer, s.note)}>{children}</div>;
}
