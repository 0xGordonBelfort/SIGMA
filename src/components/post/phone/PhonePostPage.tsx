"use client";

// A post on a phone, on a page of its own: the post in full, its comments, and
// the bar to reply with over a black gradient at the foot.
//
// Founder, 2026-12-25: "if they tap out the text it could let them view post
// and comments. The black gradient reply bar hovering at the bottom. If the[y]
// click in comments it take[s] them the[re] to [the] comment section with
// reply bar ready to go."
//
//   at "post"       the top of the post
//   at "comments"   the comments at the top of the screen, and the reader in
//                   the reply box with the keyboard up
//
// It opens over the timeline and closes back onto it, where it was. On its own
// address (/posts/[id]) the same page stands in the page's place.
//
// While a live room is on the screen it leaves the room's video in sight, and stands
// under it as the room's own panel does. The room's own post opens there from the
// room's comments (liveroom/phone/PhoneRoom), under that name.
//
// Its foot there is X's (founder, 2026-12-27): "they can see the spaces navigation bar on
// the bottom center but more specifically there is a glass reply bar above it, and the
// circle next to the reply bar is a live view of whomever is speaking". The room's bar over
// this page is the room's own (PhoneRoom); the glass and the circle (RoomVoice) are here.
//
// The post is drawn by the card that opened it, so a heart given here is on the
// timeline's card too, and each comment is a card whose own page opens over
// this one. `reply` draws one: the card draws this page, and cannot be drawn
// from here.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ArrowUp, ChevronLeft, Loader2 } from "lucide-react";
import { RoomEdge } from "@/components/liveroom/phone/RoomEdge";
import { RoomVoice } from "@/components/liveroom/phone/RoomVoice";
import nav from "@/components/nav/bottomNav.module.css";
import type { PostCardData } from "@/components/post/PostCard";
import { REPLY_MAX, replyRestrictionNote } from "@/components/post/replies";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { EmptyList, ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { cn } from "@/lib/utils";
import { useOnTop } from "./onTop";
import s from "./phonePost.module.css";
import { useReplies, type FirstReplies } from "./useReplies";

/** Where the page is, and how many times it has been asked to be there. */
export interface PageAt {
  at: "post" | "comments";
  asked: number;
}

/** The part of the screen the phone's keyboard leaves, while it is up. */
export function useKeyboardLeaves(): { top: number; height: number } | null {
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const read = () => {
      // A page the reader has zoomed into is smaller too, and has no keyboard.
      const up = view.scale < 1.01 && window.innerHeight - view.height > 80;
      const top = Math.round(view.offsetTop);
      const height = Math.round(view.height);
      setBox((was) => (!up ? null : was?.top === top && was.height === height ? was : { top, height }));
    };
    read();
    view.addEventListener("resize", read);
    view.addEventListener("scroll", read);
    return () => {
      view.removeEventListener("resize", read);
      view.removeEventListener("scroll", read);
    };
  }, []);
  return box;
}

const REPLY = { label: "Your reply", hint: "Post your reply", act: "Reply", most: REPLY_MAX };

export function ReplyBar({
  box,
  up,
  say = REPLY,
  stay = false,
  aside,
  send,
  onSent,
}: {
  box: RefObject<HTMLTextAreaElement | null>;
  up: boolean;
  /** What it says: a reply's words, or a chat's. */
  say?: typeof REPLY;
  /** A chat goes on: the reader stays in the box. */
  stay?: boolean;
  /** Before the box, given what is written in it and a way to change that. */
  aside?: (words: string, setWords: (words: string) => void) => ReactNode;
  send: (words: string) => Promise<string | null>;
  onSent: () => void;
}) {
  const [words, setWords] = useState("");
  const [sending, setSending] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const ready = words.trim().length > 0 && !sending;

  // As tall as what is written in it, up to five lines.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "";
    if (el.scrollHeight > el.clientHeight) el.style.height = `${el.scrollHeight}px`;
  }, [box, words]);

  const submit = async () => {
    if (!ready) return;
    setSending(true);
    setSaid(null);
    const refusal = await send(words.trim());
    setSending(false);
    if (refusal !== null) {
      setSaid(refusal);
      return;
    }
    setWords("");
    if (!stay) box.current?.blur();
    onSent();
  };

  return (
    <form
      className={cn(s.bar, up && s.barUp)}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {said !== null ? (
        <p className={s.said} role="alert">
          {said}
        </p>
      ) : null}
      <div className={s.barRow}>
        {aside?.(words, setWords)}
        {/* No box at all but on a page under a live room's video, where it is glass. */}
        <span className={cn(nav.glass, s.pane)}>
          <textarea
            ref={box}
            className={s.field}
            aria-label={say.label}
            placeholder={say.hint}
            rows={1}
            maxLength={say.most}
            value={words}
            onChange={(e) => setWords(e.target.value)}
          />
        </span>
        <button
          type="submit"
          className={cn(s.send, ready && s.sendOn)}
          aria-label={say.act}
          disabled={!ready}
          // A tap on it leaves the reader in the box: on a phone the keyboard
          // would go down and the button move from under the thumb. (The mouse
          // press a tap makes is what moves the focus, not the pointer's.)
          onMouseDown={(e) => e.preventDefault()}
        >
          {sending ? <Loader2 size={20} className="animate-spin" aria-hidden="true" /> : <ArrowUp size={22} strokeWidth={2.4} aria-hidden="true" />}
        </button>
      </div>
    </form>
  );
}

export function PhonePostPage({
  post,
  page,
  replyBox,
  signedIn,
  sample,
  first,
  room = false,
  me,
  children,
  reply,
  onCount,
  onClose,
}: {
  post: PostCardData;
  page: PageAt;
  /** The reply box: whoever opens the page at its comments puts the reader in
   *  it, inside their tap (a phone brings its keyboard up for nothing later). */
  replyBox: RefObject<HTMLTextAreaElement | null>;
  /** Nobody signed out can reply: there is no bar. */
  signedIn: boolean;
  /** A post with no row behind it: its comments are samples. */
  sample: boolean;
  /** On the post's own address: what the server read, and no portal, so the
   *  page is there before anything runs. */
  first?: FirstReplies;
  /** The open live room's own post, opened as the room's comments. */
  room?: boolean;
  /** Whoever reads, as a comment of theirs on a sample has them. */
  me?: PostCardData["author"];
  /** The post in full. */
  children: ReactNode;
  reply: (post: PostCardData, onGone: (id: string) => void) => ReactNode;
  onCount: (by: 1 | -1) => void;
  onClose: () => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const full = useRef<HTMLDivElement>(null);
  const comments = useRef<HTMLElement>(null);
  const replies = useReplies({ post, sample, first, me, onCount });
  const left = useKeyboardLeaves();
  const onTop = useOnTop(onClose);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && onTop()) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onTop, onClose]);

  // At its comments they stay at the top while the post above them settles (a
  // picture arrives, a card is fitted), until the reader moves the page.
  const holding = useRef(false);
  const toComments = useCallback(() => {
    if (holding.current && scroller.current && comments.current) scroller.current.scrollTop = comments.current.offsetTop;
  }, []);
  useLayoutEffect(() => {
    holding.current = page.at === "comments";
    toComments();
  }, [page, toComments]);
  useEffect(() => {
    const el = full.current;
    if (!el) return;
    const ro = new ResizeObserver(toComments);
    ro.observe(el);
    return () => ro.disconnect();
  }, [toComments]);
  const letGo = () => {
    holding.current = false;
  };

  // To what the reader has just written, over the bar.
  const [sent, setSent] = useState(0);
  useEffect(() => {
    if (sent > 0) scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [sent]);

  const { list } = replies;
  const total = post.counts?.comments ?? 0;
  const drawn = (
    <div
      className={cn(nav.root, s.page, first && s.pageStill, left && s.pageUp)}
      role="dialog"
      aria-modal="true"
      aria-label={room ? "Comments" : `@${post.author.username}'s post`}
      data-post-page={post.id}
      // Over the keyboard, and still under a live room's video.
      style={left ? { top: `calc(${left.top}px + var(--room-floor, 12px) - 12px)`, bottom: "auto", height: `calc(${left.height}px - var(--room-floor, 12px) + 12px)` } : undefined}
    >
      <RoomEdge />
      <header className={s.top}>
        <button type="button" className={s.back} aria-label="Back" onClick={onClose}>
          <ChevronLeft size={22} strokeWidth={2.6} />
        </button>
        <h1 className={s.title}>{room ? "Comments" : "Post"}</h1>
      </header>
      <div className={s.under}>
        <div className={s.scroll} ref={scroller} onPointerDown={letGo} onWheel={letGo}>
          <div ref={full}>{children}</div>
          <section ref={comments} className={cn(s.comments, page.at === "comments" && s.commentsFirst)} aria-label="Comments">
            {room ? null : <h2 className={s.heading}>Comments</h2>}
            {list === null ? (
              replies.failed && replies.more ? (
                <ReadAgain onAgain={replies.more} />
              ) : (
                <WaitingRows rows={3} />
              )
            ) : list.length === 0 ? (
              // The count is the stored one and the list leaves out who this
              // reader has blocked: only a known 0 says nobody has replied.
              <EmptyList words={total === 0 ? "No replies yet. Be the first." : "No replies to show."} />
            ) : (
              <>
                {list.map((r) => reply(r, replies.drop))}
                {replies.more ? (
                  <button type="button" className={s.more} disabled={replies.reading} onClick={replies.more}>
                    {replies.reading ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : null}
                    {replies.failed ? "Couldn't load. Tap to try again" : "Load more replies"}
                  </button>
                ) : null}
              </>
            )}
          </section>
        </div>
        {!signedIn ? null : replies.restriction !== null ? (
          <div className={s.bar}>
            <div className={s.barRow}>
              <RoomVoice me={me} />
              <span className={cn(nav.glass, s.pane)}>
                <p className={s.note}>{replyRestrictionNote(replies.restriction, post.author.username)}</p>
              </span>
            </div>
          </div>
        ) : (
          <ReplyBar box={replyBox} up={left !== null} aside={left ? undefined : () => <RoomVoice me={me} />} send={replies.send} onSent={() => setSent((n) => n + 1)} />
        )}
      </div>
      <ScrollLock />
    </div>
  );
  return first ? drawn : createPortal(drawn, document.body);
}
