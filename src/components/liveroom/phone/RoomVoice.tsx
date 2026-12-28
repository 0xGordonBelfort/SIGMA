"use client";

// Whoever speaks in the live room, beside the box to reply in on a post's page under the
// room's video (post/phone/PhonePostPage).
//
// Founder, 2026-12-27, over a picture of X's: "there is a glass reply bar above it, and the
// circle next to the reply bar is a live view of whomever is speaking at the times profile
// graphic." So it is another person as soon as another person speaks, and green while they
// do. In a silence it is still whoever spoke last, and the host before anybody has.
//
// A tap goes back to the room, as X's does.
//
// Every post in the app has this file with it, so it carries nothing of the room.

import nav from "@/components/nav/bottomNav.module.css";
import { closePages } from "@/components/post/phone/onTop";
import { cn } from "@/lib/utils";
import { useIsSpeakingVideo, useLastSpeakerId } from "../stage/speakingVideoStore";
import { YOU, useDesk } from "./roomDesk";
import s from "./roomVoice.module.css";

/** Whoever reads, who may be the one speaking. A real room's desk knows them. */
interface Me {
  username: string;
  avatarUrl: string | null;
}

export function RoomVoice({ me: reader }: { me?: Me }) {
  const desk = useDesk();
  const me = reader ?? desk?.reader;
  const last = useLastSpeakerId();
  const talks = useIsSpeakingVideo(last ?? "");
  if (!desk) return null;
  const spoke = last === YOU ? me : desk.seats.find((p) => p.id === last);
  const who = spoke ?? desk.seats.find((p) => p.role === "host") ?? me;
  if (!who) return null;
  const speaking = talks && who === spoke;
  return (
    <button
      type="button"
      className={cn(nav.glass, s.voice, speaking && s.speaking)}
      aria-label={speaking ? `@${who.username} is speaking. Back to the live room` : "Back to the live room"}
      onClick={closePages}
    >
      <span key={who.username} className={s.face}>
        {who.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={who.avatarUrl} alt="" />
        ) : (
          who.username.slice(0, 1).toUpperCase()
        )}
      </span>
    </button>
  );
}
