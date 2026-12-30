"use client";

// A post in the phone's timeline: the row the Thesis tab has
// (token/phone/ThesisTab), with whatever the post holds under its words.
//
// Founder, 2026-12-25, of the picture of a thesis on the timeline: "the timeline
// thesis and token look via posts look like number 3 (all of them look this
// way)". And where a tap goes, the same day:
//
//   the token, or a market   its chart, ready to trade (the card's own buttons)
//   the words                the post and its comments
//   the comments             the comments, in the reply box
//   the picture, the name    whose post it is
//
// Everything in the row that has a job of its own keeps it. A tap on any other
// part of the row is a tap on its words.

import Link from "next/link";
import type { MouseEvent, ReactNode, Ref } from "react";
import { Pin, Repeat2 } from "lucide-react";
import { BadgeRow } from "@/components/org/BadgeIcon";
import type { PostCardData } from "@/components/post/PostCard";
import { Words } from "@/components/token/phone/ThesisTab";
import x from "@/components/token/phone/tokenTabs.module.css";
import { Avatar } from "@/components/ui/Avatar";
import { LiveFace } from "@/components/ui/LiveFace";
import { RelativeTime } from "@/components/ui/RelativeTime";
import { useLiveAt } from "@/lib/streams/useLiveAt";
import { cn } from "@/lib/utils";
import s from "./phonePost.module.css";

const OWN = "a, button, input, textarea, select, label, video, audio, [role=button], [role=link], [role=slider]";

export function onThePost(e: MouseEvent<HTMLElement>): boolean {
  const row = e.currentTarget;
  const at = e.target as Element;
  // A menu it opened is drawn elsewhere on the page, and tells React of its
  // taps all the same.
  if (e.defaultPrevented || !row.contains(at)) return false;
  const own = at.closest(OWN);
  if (own && row.contains(own)) return false;
  // The end of a selection is not a tap.
  return !window.getSelection()?.toString();
}

export function PhonePost({
  post,
  pinned = false,
  rowRef,
  handleRef,
  pills,
  children,
  acts,
  onOpen,
}: {
  post: PostCardData;
  pinned?: boolean;
  rowRef?: Ref<HTMLElement>;
  /** Where the author's one diamond flies to. */
  handleRef?: Ref<HTMLSpanElement>;
  /** What the author has disclosed about it. */
  pills?: ReactNode;
  /** Under the words. */
  children?: ReactNode;
  acts: ReactNode;
  /** Opens its page; absent on that page. */
  onOpen?: () => void;
}) {
  const { username, displayName, avatarUrl, badges } = post.author;
  const again = post.repostedBy ?? null;
  // The reader's own reply to a sample is by "you" (sampleReplies).
  const page = post.author.id === "you" ? null : `/profile/${username}`;
  const name = displayName || `@${username}`;
  const live = useLiveAt(post.author.id);
  return (
    <article ref={rowRef} className={cn(x.post, s.row)} data-post={post.id} onClick={onOpen ? (e) => onThePost(e) && onOpen() : undefined}>
      <span className={x.postPic} data-author="" style={again || pinned ? { marginTop: 22 } : undefined}>
        <LiveFace at={live}>
          <Avatar src={avatarUrl} alt={displayName ?? username} size={28} profileHandle={page ? username : undefined} />
        </LiveFace>
      </span>
      <div className={x.postBody}>
        {again ? (
          <p className={x.again2}>
            <Repeat2 size={13} strokeWidth={2.2} aria-hidden="true" />
            <Link href={`/profile/${again.username}`}>@{again.username} reposted</Link>
          </p>
        ) : pinned ? (
          <p className={x.again2}>
            <Pin size={13} strokeWidth={2.2} aria-hidden="true" />
            Pinned
          </p>
        ) : null}
        <p className={x.postHead}>
          {page ? (
            <Link href={page} className={x.postName}>
              {name}
            </Link>
          ) : (
            <span className={x.postName}>{name}</span>
          )}
          {badges && badges.length > 0 ? (
            <span className={s.badges}>
              <BadgeRow badges={badges} size={14} />
            </span>
          ) : null}
          <span ref={handleRef} className={s.handle}>
            {displayName ? `@${username}` : ""}
          </span>
          <span className={s.when}>
            {" · "}
            <RelativeTime date={post.createdAt} />
            {post.editedAt ? " · edited" : ""}
          </span>
        </p>
        {pills}
        {post.body ? <Words text={post.body} /> : null}
        {children}
        {acts}
      </div>
    </article>
  );
}
