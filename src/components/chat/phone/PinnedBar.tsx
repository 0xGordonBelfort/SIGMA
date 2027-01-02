"use client";

// What is pinned in a chat, under its head: one at a time, as the desktop's rooms have it. A tap
// leads to it, and the next one has its place then.

import { useState } from "react";
import { PinOff } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { cn } from "@/lib/utils";
import s from "./chat.module.css";

export interface PinnedItem {
  id: string;
  words: string;
  /** Its own picture: a token's. */
  picture?: string | null;
  /** A button of its own: the chart of a token. */
  act?: { label: string; onPress: () => void };
  /** Absent: it is not the reader's to take down. */
  onUnpin?: () => void;
}

export function PinnedBar({ items, onOpen }: { items: readonly PinnedItem[]; onOpen: (item: PinnedItem) => void }) {
  const [turn, setTurn] = useState(0);
  if (items.length === 0) return null;
  const at = turn % items.length;
  const item = items[at];
  return (
    <div className={s.pinned} role="region" aria-label="Pinned">
      <button
        type="button"
        className={s.pinnedOpen}
        onClick={() => {
          onOpen(item);
          setTurn((at + 1) % items.length);
        }}
      >
        <span className={s.pinnedSteps} aria-hidden="true">
          {items.slice(0, 6).map(({ id }, i) => (
            <i key={id} className={cn(i === Math.min(at, 5) && s.pinnedHere)} />
          ))}
        </span>
        {item.picture ? <Avatar src={item.picture} alt="" size={30} className="!rounded-[8px]" /> : null}
        <span className={s.pinnedWords}>
          <b>{items.length > 1 ? `Pinned ${at + 1}/${items.length}` : "Pinned"}</b>
          <span>{item.words}</span>
        </span>
      </button>
      {item.act ? (
        <button type="button" className={s.pinnedAct} onClick={item.act.onPress}>
          {item.act.label}
        </button>
      ) : null}
      {item.onUnpin ? (
        <button type="button" className={s.pinnedOff} aria-label="Unpin" onClick={item.onUnpin}>
          <PinOff size={17} strokeWidth={2.1} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
