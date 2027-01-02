"use client";

// What others answered a message with, under it. A tap on one is the reader's own, on or off.

import { cn } from "@/lib/utils";
import s from "./chat.module.css";
import type { ChatReaction } from "./lines";

export function ReactionChips({ of, onTap }: { of: readonly ChatReaction[]; onTap?: (emoji: string) => void }) {
  if (of.length === 0) return null;
  return (
    <span className={s.chips}>
      {of.map(({ emoji, count, mine }) => (
        <button key={emoji} type="button" className={cn(s.chip, mine && s.chipMine)} aria-pressed={mine} aria-label={`${emoji} ${count}${mine ? ", yours is one" : ""}`} disabled={!onTap} onClick={() => onTap?.(emoji)}>
          {emoji}
          {count > 1 ? <b>{count}</b> : null}
        </button>
      ))}
    </span>
  );
}
