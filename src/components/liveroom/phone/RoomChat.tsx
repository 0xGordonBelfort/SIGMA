"use client";

// What is being said in the room, by everybody: its Live Chat.

import { useEffect, useMemo, type RefObject } from "react";
import type { FollowedRoom } from "@/lib/streams/followedRooms";
import { resetLiveChatForRoom, useLiveChat } from "../chat/liveChatStore";
import { ChatPane, type Said } from "./ChatPane";
import type { Reader } from "./roomDesk";
import type { Paid } from "./SuperChatSheet";

const SAY = { label: "Your message", hint: "Send a message", act: "Send", most: 500 };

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
  /** The Super Chats among the lines. */
  paid: ReadonlyMap<string, Paid>;
  say: (words: string) => void;
  onOut: () => void;
}) {
  useEffect(() => resetLiveChatForRoom(room.id, true), [room.id]);
  const log = useLiveChat();
  const lines = useMemo(
    () =>
      log.map(
        (l): Said => ({
          id: l.id,
          who: l.username,
          picture: l.avatarUrl,
          words: l.body || (paid.has(l.id) ? "Super Chat" : ""),
          to: l.replyTo ? `${l.replyTo.username}: ${l.replyTo.bodySnippet}` : undefined,
          paid: paid.get(l.id),
        })
      ),
    [log, paid]
  );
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
