"use client";

// The message-row furniture the backend chats (ChatRoom's MessageRow) draw —
// the ⋯ menu panel, the emoji grid, the reaction chips, the reply quote and
// the drop-direction measurement — as shared primitives, so the DM thread
// (beta item 2, founder 2026-10-23: "matching backend chats in communities,
// frats, and pre-launches") renders the SAME grammar instead of a second
// drawing of it.
//
// ChatRoom.tsx keeps its own copies for now (its row is pinned by
// verify-room-moderation and verify-honest-actions); scripts/verify-dms.ts
// §E pins that the class strings here stay byte-identical to ChatRoom's, so
// the two cannot drift apart silently.

import { useEffect, useState } from "react";
import { REACTION_EMOJIS } from "@/lib/reactionEmojis";
import { cn } from "@/lib/utils";

export const MENU_PANEL_CLASS =
  "z-30 w-[150px] overflow-hidden rounded-xl border border-ink-600 bg-ink-800 py-1 shadow-[0_18px_50px_-20px_rgba(0,0,0,0.9)]";
export const MENU_ITEM_CLASS =
  "flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] font-semibold text-white transition hover:bg-white/[0.06]";
export const REACTION_GRID_CLASS =
  "absolute z-30 grid w-max grid-cols-6 gap-0.5 rounded-2xl border border-ink-600 bg-ink-800 p-1.5 shadow-[0_18px_50px_-20px_rgba(0,0,0,0.9)]";
export const REACTION_EMOJI_BUTTON_CLASS =
  "grid h-7 w-7 place-items-center rounded-full text-[15px] transition hover:scale-125 hover:bg-white/10";
export const REACTION_CHIP_CLASS =
  "inline-flex items-center gap-0.5 rounded-full bg-white/[0.06] px-1.5 py-0.5 text-[11px] ring-1 ring-inset ring-white/10";
export const REPLY_QUOTE_CLASS =
  "max-w-full truncate rounded-lg border-l-2 border-green-400/70 bg-white/[0.04] px-2 py-1 text-[11px] text-ink-300";

/** The grid the room chat offers: the feed's picker plus the diamond. */
export const CHAT_REACTION_EMOJIS: readonly string[] = [...REACTION_EMOJIS, "💎"];

export interface DropPos {
  down: boolean;
  right: boolean;
}

/** Where a popup should open so it stays inside the scroller: below the
 *  anchor when there is no headroom above it, hugging the right edge when
 *  there is no room to the right. The scroller is the nearest ancestor with
 *  `data-chat-scroll` — ChatRoom's rule, verbatim. */
export function useDropPosition() {
  const [pos, setPos] = useState<DropPos>({ down: false, right: false });
  const measure = (el: HTMLElement | null, needAbove: number) => {
    const scroller = el?.closest("[data-chat-scroll]");
    if (!el || !scroller) return;
    const er = el.getBoundingClientRect();
    const sr = scroller.getBoundingClientRect();
    setPos({ down: er.top - sr.top < needAbove, right: sr.right - er.left < 208 });
  };
  return { pos, measure };
}

/** The transparent full-screen catcher behind an open popup. */
export function PopupBackdrop({ label, onClose }: { label: string; onClose: () => void }) {
  // Escape closes, like a click outside (review 2026-10-23).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClose}
      className="fixed inset-0 z-20 cursor-default"
      tabIndex={-1}
    />
  );
}

export function ReactionPicker({
  pos,
  onPick,
  onClose,
  emojis = CHAT_REACTION_EMOJIS,
}: {
  pos: DropPos;
  onPick: (emoji: string) => void;
  onClose: () => void;
  emojis?: readonly string[];
}) {
  return (
    <>
      <PopupBackdrop label="Close reactions" onClose={onClose} />
      <div
        role="menu"
        aria-label="React with an emoji"
        className={cn(REACTION_GRID_CLASS, pos.down ? "top-8" : "bottom-8", pos.right ? "right-0" : "left-0")}
      >
        {emojis.map((emoji) => (
          <button
            key={emoji}
            type="button"
            role="menuitem"
            onClick={() => onPick(emoji)}
            aria-label={`React ${emoji}`}
            className={REACTION_EMOJI_BUTTON_CLASS}
          >
            {emoji}
          </button>
        ))}
      </div>
    </>
  );
}

export function ReactionChips({
  reactions,
  onToggle,
  alignEnd,
  max = 3,
}: {
  reactions: { emoji: string; count: number; mine?: boolean }[];
  onToggle?: (emoji: string) => void;
  alignEnd?: boolean;
  max?: number;
}) {
  if (reactions.length === 0) return null;
  const shown = reactions.slice(0, max);
  const rest = reactions.length - shown.length;
  return (
    <span className={cn("flex max-w-full flex-wrap gap-1", alignEnd && "justify-end")}>
      {shown.map((r) => (
        <button
          key={r.emoji}
          type="button"
          onClick={() => onToggle?.(r.emoji)}
          aria-pressed={!!r.mine}
          aria-label={`${r.emoji} ${r.count}${r.mine ? ", you reacted" : ""}`}
          className={cn(REACTION_CHIP_CLASS, r.mine && "ring-green-400/60 bg-green-500/15", onToggle && "transition hover:bg-white/10")}
        >
          {r.emoji}
          {r.count > 1 && <span className="text-[9px] font-bold tabular-nums text-ink-300">{r.count}</span>}
        </button>
      ))}
      {rest > 0 && (
        <span className="inline-flex items-center rounded-full bg-white/[0.06] px-1.5 py-0.5 text-[9px] font-bold tabular-nums text-ink-300 ring-1 ring-inset ring-white/10">
          +{rest}
        </span>
      )}
    </span>
  );
}

export function ReplyQuote({
  displayName,
  text,
  mine,
  unavailable,
  onClick,
}: {
  displayName: string;
  text: string;
  mine?: boolean;
  unavailable?: boolean;
  onClick?: () => void;
}) {
  const Tag = onClick ? "button" : "span";
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      className={cn(REPLY_QUOTE_CLASS, mine && "bg-black/10", onClick && "text-left hover:bg-white/[0.08]", unavailable && "italic")}
    >
      {!unavailable && <span className="font-bold text-green-300">{displayName}</span>}
      {!unavailable && " "}
      {text}
    </Tag>
  );
}
