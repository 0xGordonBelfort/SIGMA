"use client";

// A post that hangs beside a live room's video: a page of the room's square
// (liveroom/phone/RoomReel).
//
// Founder, 2026-12-27, with X's Space and the post on top of it. So it is X's card, in the
// video's own square: whose post it is, its picture with the words beside it, and under the
// card whoever pinned it. Where X has its mark, ours has the post's three dots, which take it
// down again.
//
// A tap goes where one on the timeline does (PhonePost): the token and its market to their
// chart, the picture and the name to whose post it is, all the rest to the post and its
// comments, which open under the video.

import Image from "next/image";
import Link from "next/link";
import type { ReactNode, Ref } from "react";
import { Eye, Lock, Play } from "lucide-react";
import type { Sharer } from "@/components/liveroom/phone/roomDesk";
import { BadgeRow } from "@/components/org/BadgeIcon";
import type { PostCardData } from "@/components/post/PostCard";
import { Avatar } from "@/components/ui/Avatar";
import { RelativeTime } from "@/components/ui/RelativeTime";
import { cn } from "@/lib/utils";
import { onThePost } from "./PhonePost";
import s from "./pinnedPost.module.css";

/** One picture stands for it: its first, a clip's still, the cover of a room it shares. What
 *  its author marked as not for everybody is shown on its page, where it is asked about. */
function Art({ post }: { post: PostCardData }) {
  const [first] = post.media;
  const cover = post.stream?.backgroundUrl ?? null;
  if (!first && !cover) return null;
  const covered = !!first && (post.contentDisclosure === "SENSITIVE" || post.contentDisclosure === "GRAPHIC");
  const clip = first?.kind === "video";
  const still = clip ? first.thumbnailUrl : (first?.url ?? cover);
  return (
    <span className={s.art}>
      {covered ? (
        <Eye size={22} aria-hidden="true" />
      ) : (
        <>
          {still ? <Image src={still} alt="" fill sizes="160px" className="object-cover" draggable={false} /> : clip ? <video src={first.url} preload="metadata" muted playsInline /> : null}
          {clip ? (
            <span className={s.play}>
              <Play size={18} fill="currentColor" strokeWidth={0} aria-hidden="true" />
            </span>
          ) : null}
        </>
      )}
    </span>
  );
}

export function PinnedPost({
  post,
  by,
  at,
  card,
  menu,
  onOpen,
}: {
  post: PostCardData;
  by: Sharer;
  /** The post, wherever it is drawn (usePostThesis). */
  at?: Ref<HTMLElement>;
  /** Its token, or its thesis with the market on it. */
  card: ReactNode;
  /** The three dots. */
  menu: ReactNode;
  onOpen: () => void;
}) {
  const { id, username, displayName, avatarUrl, badges } = post.author;
  const page = id === "you" ? null : `/profile/${username}`;
  const name = displayName || `@${username}`;
  const words = post.body || post.stream?.title || post.quotedMarket?.question || post.quotedPost?.body || "";
  const art = post.gated || card ? null : <Art post={post} />;
  const drawn = art !== null && (post.media.length > 0 || !!post.stream?.backgroundUrl);
  return (
    <div className={s.page}>
      <div className={s.in}>
        <article ref={at} className={cn(s.card, card ? s.withCard : null)} aria-label={`Pinned: @${username}'s post`} onClick={(e) => onThePost(e) && onOpen()}>
          <header className={s.head}>
            <Avatar src={avatarUrl} alt={displayName ?? username} size={22} profileHandle={page ? username : undefined} />
            {page ? (
              <Link href={page} className={s.name} draggable={false}>
                {name}
              </Link>
            ) : (
              <span className={s.name}>{name}</span>
            )}
            {badges && badges.length > 0 ? (
              <span className={s.badges}>
                <BadgeRow badges={badges} size={14} />
              </span>
            ) : null}
            <span className={s.handle}>{displayName ? `@${username}` : ""}</span>
            <span className={s.when}>
              {" · "}
              <RelativeTime date={post.createdAt} />
            </span>
            <span className={s.menu}>{menu}</span>
          </header>
          {post.gated ? (
            <p className={s.alone}>
              <Lock size={17} strokeWidth={2.2} aria-hidden="true" /> Subscribers only
            </p>
          ) : card ? (
            <>
              {words ? <p className={s.line}>{words}</p> : null}
              <div className={s.under}>{card}</div>
            </>
          ) : drawn ? (
            <div className={s.row}>
              {art}
              <p className={s.words}>{words}</p>
            </div>
          ) : (
            <p className={s.alone}>{words}</p>
          )}
        </article>
        <div className={s.by}>
          <Avatar src={by.avatarUrl} alt={by.name ?? by.username} size={18} />
          <span>Shared by {by.name ?? `@${by.username}`}</span>
        </div>
      </div>
    </div>
  );
}
