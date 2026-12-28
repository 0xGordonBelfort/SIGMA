"use client";

// The room's Stage: everybody in it, four a row.
//
// Founder, 2026-12-27: "change comments to Stage and just like the [desktop] it will
// be square rounded corner host + 3 co host and speakers and listeners." The desktop's
// own is stage/SpeakerGrid + SpeakerTile, and its signs are these: a green frame and
// glow on whoever can be heard, nothing at all on whoever is muted (2026-08-05), the
// hand and its amber on whoever asks to speak, the @handle with its badges, and the
// part they have in the room under it.
//
// The same day: "the stage names should truncate after 5 letters and then display delta
// badge [and] any other checkmarks" (shortName; the marks are marks.ts).
//
// While the co-pilot is on, MAXX AI has the place after the host, as on the desktop
// (max/MaxCoHostTile). To whoever is on stage it opens the chat they have with it.

import { Fragment } from "react";
import Link from "next/link";
import { MaxOrb } from "@/components/max/MaxOrb";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { countCompact } from "@/components/token/phone/phoneTokenMath";
import { cn } from "@/lib/utils";
import { CamAvatar } from "../stage/CamAvatar";
import { MaxxName } from "./maxx";
import s from "./phoneRoom.module.css";
import { shortName, type Seat, type SeatRole } from "./roomDesk";

/** As many as are drawn, those on stage among them. The rest is a number. */
const DRAWN = 80;

const PART: Readonly<Record<SeatRole, string>> = { host: "Host", cohost: "Co-host", speaker: "Speaker", listener: "Listener" };

/** A reaction over somebody's picture; another tap, another `key`. */
export interface Pop {
  who: string;
  emoji: string;
  key: number;
}

function SeatTile({ seat, pop }: { seat: Seat; pop: Pop | null }) {
  const on = seat.role !== "listener";
  return (
    <li className={s.seat}>
      <Link
        href={`/profile/${seat.username}`}
        className={s.seatDoor}
        aria-label={`@${seat.username}, ${PART[seat.role]}${seat.hand ? ", asks to speak" : seat.live ? ", speaking" : ""}`}
      >
        <span className={cn(s.face, seat.hand ? s.faceHand : seat.live && s.faceLive)}>
          <span className={s.facePicture}>
            <CamAvatar src={seat.avatarUrl} name={seat.username} fallbackClassName="bg-[#1d1f23]" initialClassName="text-[26px]" />
          </span>
          {seat.hand ? (
            <span className={s.hand} aria-hidden="true">
              ✋
            </span>
          ) : null}
          {pop ? (
            <span key={pop.key} className={s.pop} aria-hidden="true">
              {pop.emoji}
            </span>
          ) : null}
        </span>
        <span className={s.seatName}>
          <span>@{shortName(seat.username)}</span>
          {seat.badges.length > 0 ? <BadgeRow badges={[...seat.badges]} size={13} max={2} /> : null}
        </span>
        <span className={cn(s.seatPart, on && s.seatOn)}>{PART[seat.role]}</span>
      </Link>
    </li>
  );
}

function MaxxTile({ onOpen }: { onOpen?: () => void }) {
  const tile = (
    <>
      <span className={cn(s.face, s.faceLive)}>
        <span className={cn(s.facePicture, s.faceMaxx)}>
          <MaxOrb size={64} glow breathing />
        </span>
      </span>
      <span className={cn(s.seatName, s.seatMaxx)}>
        <MaxxName check={13} />
      </span>
      <span className={cn(s.seatPart, s.seatOn)}>Co-pilot</span>
    </>
  );
  return (
    <li className={s.seat}>
      {onOpen ? (
        <button type="button" className={cn(s.seatDoor, "w-full")} aria-label="MAXX AI, Co-pilot: open the Stage Chat" onClick={onOpen}>
          {tile}
        </button>
      ) : (
        tile
      )}
    </li>
  );
}

export function RoomStage({ seats: all, more: others, pop, copilot, onCopilot }: { seats: readonly Seat[]; more: number; pop: Pop | null; /** MAXX AI is on stage. */ copilot: boolean; onCopilot?: () => void }) {
  const seats = all.slice(0, DRAWN);
  const more = others + all.length - seats.length;
  return (
    <div className={s.scroll}>
      <ul className={s.seats}>
        {seats.map((seat) => (
          <Fragment key={seat.id}>
            <SeatTile seat={seat} pop={pop?.who === seat.id ? pop : null} />
            {copilot && seat.role === "host" ? <MaxxTile onOpen={onCopilot} /> : null}
          </Fragment>
        ))}
        {more > 0 ? (
          <li className={s.seat}>
            <span className={cn(s.face, s.faceMore)}>+{countCompact(more)}</span>
            <span className={s.seatName}>more</span>
            <span className={s.seatPart}>Listening</span>
          </li>
        ) : null}
      </ul>
    </div>
  );
}
