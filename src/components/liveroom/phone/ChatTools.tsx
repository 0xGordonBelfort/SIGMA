"use client";

// The icons over the room's chat.
//
// Founder, 2026-12-27: "we can move the x button and the share arrow, the drop down drawer
// for hosts and the stage chat toggle button all inside the live chat". And, seeing them in
// its corner: "Bring that search icon [from the] top left down to the live chat drawer and
// place it to the right of the stage chat icon. Center those five icons. Listeners won't
// see the private stage chat icon. With those centered the chat starts below them. […] When
// someone does tap on the private stage chat button and it flips to that chat, all those
// icons can move right and make room for the maxx ai drop down options."
//
// "In place of the stage chat button a listener should see a diamond icon button and if
// they tap that can send a super chat through a pop up drawer" (SuperChatSheet).
//
// In the glass of the row at the foot, at the size of its small ones; both are away while
// the screen is still (still.ts). The search opens where it always has, in the top
// row (search/phone/SearchBubble): the phone's keyboard comes up over the chat.

import { flushSync } from "react-dom";
import { ChevronDown, MessagesSquare, Search, Share } from "lucide-react";
import nav from "@/components/nav/bottomNav.module.css";
import { shareLink } from "@/components/token/phone/shareLink";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import type { FollowedRoom } from "@/lib/streams/followedRooms";
import { cn } from "@/lib/utils";
import { LeaveCross } from "./LeaveCross";
import { searchRoom } from "./openRoom";
import s from "./phoneRoom.module.css";

export function ChatTools({
  room,
  stage,
  onSuperChat,
  onHost,
  ends,
}: {
  room: FollowedRoom;
  /** The chat of those on stage, to one of them. */
  stage: { open: boolean; /** Something was said there meanwhile. */ news: boolean; flip: () => void } | null;
  /** To whoever only listens. */
  onSuperChat?: () => void;
  /** The host's drawer, to them. */
  onHost?: () => void;
  /** The cross ends the room. */
  ends: boolean;
}) {
  return (
    <div className={cn(s.tools, stage?.open && s.toolsAside)}>
      {stage ? (
        <button type="button" className={cn(nav.glass, s.tool, stage.open && s.lit)} aria-label={stage.open ? "Back to the Live Chat" : stage.news ? "Stage Chat, something new" : "Stage Chat"} aria-pressed={stage.open} onClick={stage.flip}>
          <MessagesSquare size={17} strokeWidth={2.2} aria-hidden="true" />
          {stage.news ? <span className={s.news} aria-hidden="true" /> : null}
        </button>
      ) : null}
      {onSuperChat ? (
        <button type="button" className={cn(nav.glass, s.tool, s.gem)} aria-label="Super Chat" aria-haspopup="dialog" onClick={onSuperChat}>
          <DiamondGlyph size={18} glow={false} />
        </button>
      ) : null}
      {/* Inside the tap: a phone brings its keyboard up for nothing later. */}
      <button type="button" className={cn(nav.glass, s.tool)} aria-label="Search" onClick={() => flushSync(() => searchRoom(true))}>
        <Search size={17} strokeWidth={2.4} aria-hidden="true" />
      </button>
      {onHost ? (
        <button type="button" className={cn(nav.glass, s.tool)} aria-label="Host controls" aria-haspopup="dialog" onClick={onHost}>
          <ChevronDown size={20} strokeWidth={2.4} aria-hidden="true" />
        </button>
      ) : null}
      <button type="button" className={cn(nav.glass, s.tool)} aria-label="Share the live room" onClick={() => void shareLink(room.title, `/streams/${room.id}`)}>
        <Share size={16} strokeWidth={2.3} aria-hidden="true" />
      </button>
      <LeaveCross ends={ends} />
    </div>
  );
}
