"use client";

// What the phone's Go Live page and its drawers are made of: a line that opens something or is
// a switch, a choice of a few, and a box to write in. The looks are the dashboard's rows
// (rewards.module.css) and the live room's choices (roomDrawers.module.css).

import { useEffect, useRef, type ReactNode, type Ref } from "react";
import { ChevronRight, X } from "lucide-react";
import g from "@/components/liveroom/phone/roomDrawers.module.css";
import r from "@/components/rewards/phone/rewards.module.css";
import phone from "@/components/token/phone/phoneToken.module.css";
import x from "@/components/token/phone/tokenTabs.module.css";
import { cn } from "@/lib/utils";
import s from "./goLive.module.css";

const ON_PAGE = { row: r.row, mark: r.rowMark, words: r.rowWords, name: r.rowName, under: r.rowUnder };
const ON_GLASS = { row: r.sheetRow, mark: r.sheetMark, words: r.sheetWords, name: r.sheetName, under: r.sheetUnder };

export function Line({
  glass = false,
  mark,
  bare = false,
  name,
  under,
  on,
  drop,
  onClick,
}: {
  /** In a drawer, on its glass. */
  glass?: boolean;
  mark: ReactNode;
  /** A picture of its own, with no tile round it. */
  bare?: boolean;
  name: string;
  under?: string;
  /** A switch, and how it stands. */
  on?: boolean;
  /** It holds something: the way to take that off. */
  drop?: { label: string; go: () => void };
  onClick: () => void;
}) {
  const look = glass ? ON_GLASS : ON_PAGE;
  const inside = (
    <>
      <span className={cn(look.mark, bare && s.bare)} aria-hidden="true">
        {mark}
      </span>
      <span className={look.words}>
        <span className={cn(look.name, "block truncate")}>{name}</span>
        {under ? <span className={cn(look.under, "block truncate")}>{under}</span> : null}
      </span>
    </>
  );
  if (on !== undefined)
    return (
      <button type="button" role="switch" aria-checked={on} className={look.row} onClick={onClick}>
        {inside}
        <span className={cn(phone.switch, g.switch, on && x.switchOn)} aria-hidden="true">
          <span className={phone.knob} />
        </span>
      </button>
    );
  if (drop)
    return (
      <div className={look.row}>
        <button type="button" className={s.door} aria-haspopup="dialog" onClick={onClick}>
          {inside}
        </button>
        <button type="button" className={s.off} aria-label={drop.label} onClick={drop.go}>
          <X size={17} strokeWidth={2.4} aria-hidden="true" />
        </button>
      </div>
    );
  return (
    <button type="button" className={look.row} aria-haspopup="dialog" onClick={onClick}>
      {inside}
      <ChevronRight className={r.sheetChevron} size={18} aria-hidden="true" />
    </button>
  );
}

/** The recording sign, a full dot in a ring: lucide's has a speck. */
export const RecordMark = () => (
  <svg width={20} height={20} viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" strokeWidth="2" />
    <circle cx="12" cy="12" r="4.5" fill="currentColor" />
  </svg>
);

export function Choices<K extends string>({ label, of, value, onPick }: { label: string; of: readonly { key: K; name: string }[]; value: K; onPick: (key: K) => void }) {
  return (
    <div className={of.length === 3 ? s.three : g.two} role="radiogroup" aria-label={label}>
      {of.map((o) => (
        <button key={o.key} type="button" role="radio" aria-checked={o.key === value} className={cn(s.choice, g.choice, o.key === value && g.chosen)} onClick={() => onPick(o.key)}>
          {o.name}
        </button>
      ))}
    </div>
  );
}

/** One line to write in: an address, or a number. */
export function Field({ label, value, maxLength, number = false, onChange }: { /** Greyed out in it until something is written. */ label: string; value: string; maxLength: number; number?: boolean; onChange: (v: string) => void }) {
  return (
    <label className={s.field}>
      <input
        type="text"
        inputMode={number ? "decimal" : "text"}
        enterKeyHint="done"
        autoCapitalize="none"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        maxLength={maxLength}
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => onChange(number ? e.target.value.replace(/,/g, ".").replace(/[^\d.]/g, "") : e.target.value.trim())}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
    </label>
  );
}

/** Words on the page itself, where they will stand: it grows with them. */
export function Words({ label, placeholder = label, className, value, maxLength, rows, oneLine = false, box, onChange }: { label: string; placeholder?: string; className: string; value: string; maxLength: number; rows: number; /** A title: Enter puts the keyboard away. */ oneLine?: boolean; box?: Ref<HTMLTextAreaElement>; onChange: (v: string) => void }) {
  const own = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    const el = own.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={(el) => {
        own.current = el;
        if (typeof box === "function") box(el);
        else if (box) box.current = el;
      }}
      className={className}
      rows={rows}
      maxLength={maxLength}
      aria-label={label}
      placeholder={placeholder}
      enterKeyHint={oneLine ? "done" : undefined}
      value={value}
      onChange={(e) => onChange(oneLine ? e.target.value.replace(/\s*\n\s*/g, " ") : e.target.value)}
      onKeyDown={(e) => {
        if (oneLine && e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
    />
  );
}
