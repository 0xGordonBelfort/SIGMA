"use client";

// A real room is heard on every page of the app ("The live space must stay running and not be
// terminated", founder), and only the front page has its video. On any other, and on the timeline,
// it has this over the bottom bar: the bubble the home page has of it (LiveBubble), which leads
// back to it, and the way out beside that.

import { useEffect } from "react";
import { createPortal } from "react-dom";
import nav from "@/components/nav/bottomNav.module.css";
import { cn } from "@/lib/utils";
import { LeaveCross } from "../LeaveCross";
import { LiveBubble } from "../LiveBubble";
import { usePhoneRoom, useRoomShown } from "../openRoom";
import { useDesk } from "../roomDesk";
import s from "./roomAway.module.css";

/** It has the place over the bar's plus: the search there stands higher for it
 *  (nav/bottomNav.module.css .search). */
function Here() {
  useEffect(() => {
    const { dataset } = document.documentElement;
    dataset.roomAway = "";
    return () => void delete dataset.roomAway;
  }, []);
  return null;
}

export function RoomAway({ onBack }: { onBack: () => void }) {
  const open = usePhoneRoom();
  const shown = useRoomShown();
  const desk = useDesk();
  if (!open || !desk || shown) return null;
  return createPortal(
    <section className={cn(nav.root, s.away)} aria-label="The live room you're in">
      <div className={cn(nav.glass, s.bubble)}>
        <LiveBubble room={{ ...open.room, others: desk.seats.length + desk.more }} onOpen={onBack} />
      </div>
      <LeaveCross ends={open.mine} className={s.cross} />
      <Here />
    </section>,
    document.body
  );
}
