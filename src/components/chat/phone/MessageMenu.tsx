"use client";

// What can be done with one message. A finger rests on it (useLongPress), and it comes forward with
// a row of reactions over it and the rest under it. Founder, 2026-12-30, of the three small dots
// that stood beside each message before: "Use a long-press menu and tap targets of at least 44px."

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePortalRoot } from "@/components/profile/phone/layerRoot";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { useSeen } from "@/components/token/phone/useKeyboardRoom";
import { cn } from "@/lib/utils";
import { BubbleBody, bubbleClass, type HeldLine } from "./Bubble";
import s from "./chat.module.css";
import type { ChatLine } from "./lines";

export interface MenuRow {
  key: string;
  label: string;
  /** 20 px. */
  icon: ReactNode;
  red?: boolean;
  /** It takes something away or puts somebody out: a tap brings one slide with these words, and
   *  the slide does it. Without it the tap does. */
  slide?: string;
  onPick: () => void;
}

export function MessageMenu<L extends ChatLine>({
  held,
  emojis = [],
  onReact,
  rows,
  onClose,
}: {
  /** What Bubble's onHold gave. */
  held: HeldLine<L>;
  emojis?: readonly string[];
  /** Absent: nobody reacts here. */
  onReact?: (line: L, emoji: string) => void;
  rows: readonly MenuRow[];
  /** It goes before anything that was chosen is done. */
  onClose: () => void;
}) {
  const root = usePortalRoot();
  const { room, top } = useSeen();
  const { line, card, first, named, on } = held;
  const menu = useRef<HTMLDivElement>(null);
  const copy = useRef<HTMLDivElement>(null);
  const [from] = useState(() => on.getBoundingClientRect());
  const [sliding, setSliding] = useState<MenuRow | null>(null);
  // The finger that opened it is still on the screen, and lets go over it.
  const begun = useRef(false);

  // The message stays where it is, if what stands over and under it has the room for that.
  const [place, setPlace] = useState<{ want: number; tall: number; cut: boolean } | null>(null);
  useLayoutEffect(() => {
    const box = menu.current;
    const it = copy.current;
    if (box && it) setPlace({ want: from.top - it.offsetTop, tall: box.offsetHeight, cut: it.scrollHeight > it.clientHeight + 1 });
  }, [from, sliding, room, top]);

  // It is the message itself that comes forward: its place is empty meanwhile.
  useLayoutEffect(() => {
    on.style.visibility = "hidden";
    return () => {
      on.style.visibility = "";
    };
  }, [on]);
  const placed = place !== null;
  useLayoutEffect(() => {
    const it = copy.current;
    if (!placed || !it || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const at = it.getBoundingClientRect();
    it.animate([{ transform: `translate(${from.left - at.left}px, ${from.top - at.top}px)` }, { transform: "none" }], { duration: 210, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
  }, [placed, from]);

  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close.current();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);

  const ours = (line.reactions ?? []).filter((r) => r.mine).map((r) => r.emoji);
  const seen = { "--seen-top": `${top}px`, "--seen-foot": `${room}px`, "--want": `${place?.want ?? from.top}px`, "--tall": `${place?.tall ?? 0}px` } as CSSProperties;
  return createPortal(
    <div
      className={s.menuOver}
      style={seen}
      role="dialog"
      aria-modal="true"
      aria-label={line.mine ? "Your message" : `Message from ${line.name}`}
      onPointerDownCapture={() => (begun.current = true)}
      onClickCapture={(e: MouseEvent) => {
        // A screen reader's own tap has no finger to it.
        if (begun.current || e.detail === 0) return;
        e.preventDefault();
        e.stopPropagation();
      }}
      // A keyboard that is up stays up.
      onMouseDown={(e) => e.preventDefault()}
      onContextMenu={(e) => e.preventDefault()}
      onClick={onClose}
    >
      <div ref={menu} className={cn(s.menu, line.mine && s.menuMine, place === null && s.menuUnplaced)}>
        {onReact && emojis.length > 0 ? (
          <div className={cn(s.menuEmojis, sliding && s.menuHidden)} role="group" aria-label="React" onClick={(e) => e.stopPropagation()}>
            {emojis.map((emoji) => (
              <button
                key={emoji}
                type="button"
                className={cn(s.menuEmoji, ours.includes(emoji) && s.menuOurs)}
                aria-pressed={ours.includes(emoji)}
                onClick={() => {
                  onClose();
                  onReact(line, emoji);
                }}
              >
                {emoji}
              </button>
            ))}
          </div>
        ) : null}
        <div ref={copy} className={cn(s.menuCopy, place?.cut && s.menuCut)} inert>
          <div className={bubbleClass(line, first, card != null)} style={{ width: from.width }}>
            <BubbleBody line={line} card={card} named={named} />
          </div>
        </div>
        {sliding?.slide ? (
          <div className={s.menuSlide} onClick={(e) => e.stopPropagation()}>
            <SlideToConfirm
              label={sliding.slide}
              side="sell"
              ready
              busy={false}
              onConfirm={() => {
                onClose();
                sliding.onPick();
              }}
            />
          </div>
        ) : rows.length > 0 ? (
          <div className={s.menuRows} onClick={(e) => e.stopPropagation()}>
            {rows.map((row) => (
              <button
                key={row.key}
                type="button"
                className={cn(s.menuRow, row.red && s.menuRed)}
                onClick={() => {
                  if (row.slide) return setSliding(row);
                  onClose();
                  row.onPick();
                }}
              >
                {row.icon}
                {row.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </div>,
    root
  );
}
