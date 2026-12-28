"use client";

// The front page's top row while a live room is on, in the live bubble's place.
//
// Founder, 2026-12-27, over X's live video: "when the user has clicked into a live room
// they will not see the live [bubble] in the header either. They will see the red live
// pill combined with the number of watchers". It stands in the middle of the screen, as
// X has it: the host's arrow, share, the cross and the search are over the chat
// (ChatTools), "that would make our header look cleaner". Over the front page's own half,
// where that chat is not, the search is after the mark as on the front page.
//
// Whoever has a square on the video, and nobody else, has the button of their own camera at
// the end of the row, where MAXX AI's orb is for everybody: "They will never need to access
// Max AI when they're on video ... they could access it through the stage chat. So that the
// orb can disappear, the video icon can move to the top right of the screen, and then their
// mute and unmute capabilities can stay in the bottom left microphone button, just like
// everybody else, every speaker alike." (RoomBar has that one.) "Orb only goes for [people]
// that come on as video": whoever only speaks has it as whoever listens does, until the
// host unlocks their video (RoomGuests).

import type { ReactNode } from "react";
import { Video, VideoOff } from "lucide-react";
import { countCompact } from "@/components/token/phone/phoneTokenMath";
import { cn } from "@/lib/utils";
import type { OpenRoom } from "./openRoom";
import { useDesk, you } from "./roomDesk";
import s from "./roomTop.module.css";

export function RoomTop({ open }: { open: OpenRoom }) {
  // Everybody in it with the reader, as its guests count them (RoomGuests).
  const desk = useDesk();
  const inside = desk ? desk.seats.length + 1 + desk.more : open.room.others + 1;
  return (
    <div className={s.row}>
      <span className={s.pill} role="img" aria-label={`Live, ${inside} in the room`}>
        <span className={s.on}>Live</span>
        <span className={s.count}>{countCompact(inside)}</span>
      </span>
    </div>
  );
}

/** The end of the row: the reader's own camera while they are on the video, else the orb. */
export function CameraOrOrb({ orb }: { orb: ReactNode }) {
  const video = useDesk()?.you.video ?? "none";
  if (video === "none") return orb;
  const on = video === "on";
  return (
    <button type="button" className={cn(s.camera, on && s.cameraOn)} aria-label={on ? "Turn your camera off" : "Turn your camera on"} onClick={() => you({ video: on ? "off" : "on" })}>
      {on ? <Video size={19} strokeWidth={2.1} aria-hidden="true" /> : <VideoOff size={19} strokeWidth={2.1} aria-hidden="true" />}
    </button>
  );
}
