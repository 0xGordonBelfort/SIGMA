"use client";

// A chart's two kinds of order, and the buttons that open them.
//
// In the page's top row they are ONE button, the alarm clock, over a drawer of
// two rows. Founder, 2026-12-26: "Problem is we are running out of space. So
// maybe we do this, alarm clock icon top row and hitting that [pulls] up a
// drawer with two options limit orders or TP/SL", and of one drawer for both or
// two: "2 option drawer then the user chooses". The rows are the Drawings
// sheet's; a row's icon turns the page's cyan while that one is set, and the
// clock does while either is.
//
// The expanded chart has room for both and opens each drawer straight away:
// the clock for a limit order and a bullseye for TP / SL ("Let's make [it] a
// bullseye Icon button and let's make them like this reference graphic", the
// top row's own buttons).

import { AlarmClock, Target } from "lucide-react";
import { cn } from "@/lib/utils";
import { ChartSheet } from "./ChartSheets";
import s from "./phoneToken.module.css";

export type OrderKind = "limit" | "tpsl";

/** Which of the two is set on this chart. */
export interface OrdersSet {
  limit: boolean;
  tpsl: boolean;
}

const KINDS = [
  { kind: "limit", name: "Limit order", Icon: AlarmClock },
  { kind: "tpsl", name: "TP/SL", Icon: Target },
] as const;

const said = (name: string, set: boolean) => (set ? `${name}, set` : name);

/** The top row's button for both. */
export function OrderClock({ set, onOpen, small = false }: { set: OrdersSet; onOpen: () => void; /** Beside a ticker: a chart linked to a live room. */ small?: boolean }) {
  const any = set.limit || set.tpsl;
  return (
    <button type="button" className={cn(s.headTool, small && s.headToolSmall, any && s.headToolOn)} aria-label={said("Limit order or TP/SL", any)} aria-haspopup="dialog" onClick={onOpen}>
      <AlarmClock size={small ? 16 : 20} strokeWidth={small ? 2.4 : 2.2} />
    </button>
  );
}

/** The drawer it opens. */
export function OrderMenu({ set, onPick, onClose }: { set: OrdersSet; onPick: (kind: OrderKind) => void; onClose: () => void }) {
  return (
    <ChartSheet title="Orders" onClose={onClose}>
      {KINDS.map(({ kind, name, Icon }) => (
        <button key={kind} type="button" className={cn(s.cardRow, s.cardRowTight)} aria-label={said(name, set[kind])} onClick={() => onPick(kind)}>
          <span className={cn(s.rowIcon, set[kind] && s.rowIconOn)}>
            <Icon size={20} strokeWidth={2} />
          </span>
          <span className={s.rowLabel}>{name}</span>
        </button>
      ))}
    </ChartSheet>
  );
}

/** The expanded chart's button for each. */
export function OrderButtons({ set, onPick }: { set: OrdersSet; onPick: (kind: OrderKind) => void }) {
  return KINDS.map(({ kind, name, Icon }) => (
    <button key={kind} type="button" className={cn(s.expTool, set[kind] && s.headToolOn)} aria-label={said(name, set[kind])} aria-haspopup="dialog" onClick={() => onPick(kind)}>
      <Icon size={22} strokeWidth={2.2} />
    </button>
  ));
}
