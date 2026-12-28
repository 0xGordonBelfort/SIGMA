"use client";

// A live room on its picture, in the phone's timeline and over the comments on it.
//
// Founder, 2026-12-27, over a picture of X's own: "Arrange the timeline bubbles and metrics
// to look like these from X but with the graphic they upload in the create flow, and the
// logic remains if they don't put in a graphic the application will instantly use your
// profile picture."
//
//   ┌ [host] Name ✓ Host                  Live ┐
//   │ The title, large, in two lines,          │
//   │ or smaller in three                      │
//   │ [o][o][o] Leo speaking + 893 listening   │
//   └──────────────────────────────────────────┘
//
// Every size and place is X's, measured off that picture (liveRoom.module.css). X's purple
// says that the room is live. Ours has a picture there, so the red word does, as in the top
// row of an open room (liveroom/phone/RoomTop), and the thin red line around the picture of
// anybody who hosts one (ui/LiveFace).
//
// Whoever is on stage with the host is named, as in X, and the figure is never cut: a long
// name is.

import Link from "next/link";
import { inFull } from "@/components/liveroom/phone/inFull";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import type { LinkedStream } from "@/components/post/PostCard";
import { countCompact } from "@/components/token/phone/phoneTokenMath";
import { Avatar } from "@/components/ui/Avatar";
import { cn } from "@/lib/utils";
import s from "./liveRoom.module.css";

/** As many pictures as X has at the foot. */
const FACES = 3;
/** X's title is larger the shorter it is, so that a long one is there whole. */
const sizeOf = (title: string) => (title.length <= 32 ? s.short : title.length > 44 ? s.long : null);

const nameOf = (p: LinkedStream["hosts"][number]) => p.displayName || `@${p.username}`;

export function LiveRoom({
  stream,
  marks,
  href,
  onOpen,
}: {
  stream: LinkedStream;
  /** What the host wears beside their name. */
  marks: readonly UserBadge[];
  /** Its address, for a tab of its own. */
  href: string;
  /** Absent in the room itself. */
  onOpen?: () => void;
}) {
  const [host, ...beside] = stream.hosts;
  const listening = stream.listenerCount ?? 0;
  // With nobody beside them and nobody listening yet, it is the host who speaks.
  const speakers = beside.length > 0 || listening > 0 || !host ? beside : [host];
  const faces = [...speakers, ...(stream.audience ?? [])].slice(0, FACES);
  const graphic = stream.backgroundUrl;
  const picture = graphic ?? inFull(host?.avatarUrl ?? null);
  const card = (
    <>
      {picture ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={picture} alt="" className={cn(s.ground, !graphic && s.portrait)} loading="lazy" decoding="async" draggable={false} />
      ) : null}
      <div className={s.veil} aria-hidden="true" />
      <div className={s.in}>
        <div className={s.head}>
          {host ? (
            <>
              <span className={s.host}>
                <Avatar src={host.avatarUrl} alt={host.username} size={18} />
              </span>
              <span className={s.name}>{nameOf(host)}</span>
              {marks.length > 0 ? (
                <span className={s.marks}>
                  <BadgeRow badges={[...marks]} size={16} />
                </span>
              ) : null}
              <span className={s.role}>Host</span>
            </>
          ) : null}
          <span className={s.live}>Live</span>
        </div>
        <h3 className={cn(s.title, sizeOf(stream.title))}>{stream.title}</h3>
        <div className={s.foot}>
          {faces.length > 0 ? (
            <span className={s.faces} aria-hidden="true">
              {faces.map((p, i) => (
                <span key={p.id} className={s.face} style={{ zIndex: FACES - i }}>
                  <Avatar src={p.avatarUrl} alt="" size={27} />
                </span>
              ))}
            </span>
          ) : null}
          <span className={s.words}>
            {speakers.length > 0 ? (
              <>
                <span className={s.who}>{nameOf(speakers[0])}</span>
                <span className={s.rest}> speaking{listening > 0 ? ` + ${countCompact(listening)} listening` : ""}</span>
              </>
            ) : (
              <span className={s.rest}>{countCompact(listening)} listening</span>
            )}
          </span>
        </div>
      </div>
    </>
  );
  if (!onOpen) return <div className={s.card}>{card}</div>;
  return (
    <Link
      href={href}
      className={s.card}
      aria-label={`Join ${host ? `${nameOf(host)}'s` : "the"} live room: ${stream.title}`}
      onClick={(ev) => {
        if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
        ev.preventDefault();
        onOpen();
      }}
    >
      {card}
    </Link>
  );
}
