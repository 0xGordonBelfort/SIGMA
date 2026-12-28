"use client";

// What is being said in the room, by everybody: its Live Chat, the Super Chats among it where
// they were sent.

import { useEffect, useMemo, type RefObject } from "react";
import { isDemoRoomId } from "@/lib/streams/demoRoomIds";
import type { FollowedRoom } from "@/lib/streams/followedRooms";
import { CAP, resetLiveChatForRoom, useLiveChat } from "../chat/liveChatStore";
import { ChatPane, type Said } from "./ChatPane";
import { YOU, useDesk, type PaidLine, type Reader } from "./roomDesk";
import type { Paid } from "./SuperChatSheet";
import { useMarks } from "./useMarks";

const SAY = { label: "Your message", hint: "Send a message", act: "Send", most: 500 };
const NOBODY: readonly string[] = [];
const NONE: readonly PaidLine[] = [];

export function RoomChat({
  room,
  me,
  box,
  writing,
  going,
  up,
  paid,
  say,
  onOut,
}: {
  room: FollowedRoom;
  me: Reader | null;
  box: RefObject<HTMLTextAreaElement | null>;
  writing: boolean;
  going: boolean;
  up: boolean;
  /** Which of a sample's lines are Super Chats. */
  paid: ReadonlyMap<string, Paid>;
  say: (words: string) => void;
  onOut: () => void;
}) {
  // A real room's engine keeps this list for as long as the reader is in the room.
  const sample = isDemoRoomId(room.id);
  useEffect(() => {
    if (sample) resetLiveChatForRoom(room.id, true);
  }, [sample, room.id]);
  const log = useLiveChat();
  const sent = useDesk()?.paid ?? NONE;
  const marksOf = useMarks(useMemo(() => (sample ? NOBODY : [...new Set([...log, ...sent].map((l) => l.username))]), [sample, log, sent]));
  const lines = useMemo(() => {
    const by = (username: string, picture: string | null | undefined) => ({ who: username === me?.username ? YOU : username, picture, badges: sample ? undefined : marksOf(username) });
    // The chat goes back no further than the lines that are kept of it.
    const from = log.length < CAP ? 0 : (log[0].at ?? 0);
    const waiting = sent.filter((p) => p.at >= from).map((p) => ({ at: p.at, line: { id: p.id, ...by(p.username, p.avatarUrl), words: p.words || "Super Chat", paid: { figure: `$${p.usd.toLocaleString("en-US")}`, points: false } } satisfies Said }));
    const until = (at: number) => waiting.splice(0, waiting.filter((p) => p.at <= at).length).map((p) => p.line);
    const said = log.flatMap((l): Said[] => [
      ...until(l.at ?? Infinity),
      {
        id: l.id,
        ...by(l.username, l.avatarUrl),
        words: l.body || (paid.has(l.id) ? "Super Chat" : ""),
        to: l.replyTo ? `${l.replyTo.username}: ${l.replyTo.bodySnippet}` : undefined,
        paid: paid.get(l.id),
      },
    ]);
    return [...said, ...until(Infinity)];
  }, [log, sent, paid, sample, marksOf, me?.username]);
  return (
    <ChatPane
      name="Live Chat"
      lines={lines}
      me={me}
      box={box}
      writing={writing}
      going={going}
      up={up}
      say={SAY}
      send={say}
      onOut={onOut}
    />
  );
}
