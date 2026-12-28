"use client";

// The Stage Chat's drop-down: MAXX AI's controls.
//
// Founder, 2026-12-27: "There is a drop down menu option inside the stage chat that is where
// you can toggle maxx ai controls and make the chat private from ai help which makes it
// blue text format". The desktop has the second beside its stage chat's box (Public or
// Private, chat/ChatDrawer) and the first in the host's menu (chrome/LiveTopBar, Max AI);
// here they are one. The two of those that lay Super Chats over the video stay there.
//
// It stands at the top of the chat, and beside the box while the reader is in it: a tap
// here never takes them out of it, which would put the phone's keyboard away.

import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { ChevronDown, ChevronRight, LockKeyhole, NotebookPen, Volume2 } from "lucide-react";
import nav from "@/components/nav/bottomNav.module.css";
import phone from "@/components/token/phone/phoneToken.module.css";
import x from "@/components/token/phone/tokenTabs.module.css";
import { cn } from "@/lib/utils";
import { MaxxOrb } from "./maxx";
import m from "./maxxMenu.module.css";
import { setPilot, type Pilot, type SeatRole } from "./roomDesk";
import { useHold } from "./still";

const keep = (e: MouseEvent) => e.preventDefault();

/** A line of it: a switch, or a way on. */
function Item({ mark, name, on, blue = false, onClick }: { mark: ReactNode; name: string; on?: boolean; blue?: boolean; onClick: () => void }) {
  const isSwitch = on !== undefined;
  return (
    <button type="button" role={isSwitch ? "menuitemcheckbox" : "menuitem"} aria-checked={on} className={cn(m.item, blue && m.itemBlue)} onClick={onClick}>
      <span className={m.mark} aria-hidden="true">
        {mark}
      </span>
      <span className={m.name}>{name}</span>
      {isSwitch ? (
        <span className={cn(phone.switch, m.switch, on && x.switchOn)} aria-hidden="true">
          <span className={phone.knob} />
        </span>
      ) : (
        <ChevronRight size={18} className={m.on} aria-hidden="true" />
      )}
    </button>
  );
}

export function MaxxMenu({
  at,
  quiet,
  onQuiet,
  part,
  pilot,
  onPilot,
  onKnows,
}: {
  at: "top" | "box";
  /** What the reader says here is kept from MAXX AI. */
  quiet: boolean;
  onQuiet: (quiet: boolean) => void;
  /** Whose they are: the co-pilot is the host's and the co-hosts' (as the server has it,
   *  api/streams/[id]/copilot), the rest of it the host's alone. */
  part: SeatRole;
  pilot: Pilot;
  onPilot: () => void;
  onKnows: () => void;
}) {
  const [open, setOpen] = useState(false);
  useHold(open);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);
  const host = part === "host";
  const mark = (size: number) => (quiet ? <LockKeyhole size={size * 0.72} strokeWidth={2.4} aria-hidden="true" /> : <MaxxOrb size={size} />);

  return (
    <div className={at === "top" ? m.top : m.beside} onMouseDown={keep}>
      <button
        type="button"
        className={cn(at === "top" ? cn(nav.glass, m.pill) : m.square, quiet && m.private)}
        aria-label={quiet ? "MAXX AI, kept out of what you say" : "MAXX AI"}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {at === "top" ? (
          <>
            <span className={m.pillMark}>{mark(22)}</span>
            {quiet ? "Private" : "MAXX AI"}
            <ChevronDown size={16} strokeWidth={2.6} aria-hidden="true" />
          </>
        ) : (
          mark(28)
        )}
      </button>
      {open ? (
        <>
          <div className={m.scrim} onClick={() => setOpen(false)} aria-hidden="true" />
          <div role="menu" aria-label="MAXX AI" className={cn(m.menu, at === "box" && m.menuUp)}>
            <Item mark={<LockKeyhole size={18} strokeWidth={2.2} />} name="Private from MAXX AI" on={quiet} blue={quiet} onClick={() => onQuiet(!quiet)} />
            {part === "speaker" ? null : (
              <>
                <span className={m.rule} aria-hidden="true" />
                <Item mark={<MaxxOrb size={24} />} name="Co-pilot" on={pilot.on} onClick={onPilot} />
              </>
            )}
            {host ? <Item mark={<Volume2 size={19} strokeWidth={2.1} />} name="Read Super Chats aloud" on={pilot.aloud} onClick={() => setPilot({ aloud: !pilot.aloud })} /> : null}
            {host && pilot.on ? (
              <Item
                mark={<NotebookPen size={18} strokeWidth={2.1} />}
                name="What it should know"
                onClick={() => {
                  setOpen(false);
                  onKnows();
                }}
              />
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
