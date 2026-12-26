"use client";

// The token chart's three sheets, each drawn to the founder's reference
// screenshot of it (2026-12-23): "Toggle displays", "Indicators" and
// "Drawings". A floating card over a dimmed page, with a handle, a centred
// title, and a column of rows (phoneToken.module.css has the measurements).
//
//   Toggle displays   six switches for what the chart draws
//   Indicators        the seven indicators, any number at once
//   Drawings          six tools; picking one closes the sheet and the chart
//                     then takes the finger
//
// The reference's Indicators sheet has "See all" in its corner, which opens
// FOMO's longer catalogue. These seven are every indicator this chart has, so
// there is nothing further to open and the link is not drawn.

import { useEffect, type ReactNode } from "react";
import { ChartColumn, ChartLine, Check, ChevronLeft, Equal, Flag, Minus, Pencil, RectangleHorizontal, Ruler, Slash } from "lucide-react";
import { cn } from "@/lib/utils";
import { DRAWING_TOOLS, type DrawingKind } from "./chartDrawings";
import { INDICATORS, type IndicatorKey } from "./chartIndicators";
import s from "./phoneToken.module.css";
import type { ChartShow } from "./TokenChart";

/** The card every chart sheet is: a handle, a centred title, a column of rows
 *  over a dimmed page. The chart's order drawers (OrderDrawers.tsx) are this
 *  card too. */
export function ChartSheet({
  title,
  onClose,
  children,
  wide,
  onBack,
  under,
  chip,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** A little wider inside: the order drawers' bars need the length. */
  wide?: boolean;
  /** A drawer of several steps: the arrow beside the title. */
  onBack?: () => void;
  /** The line under the title. */
  under?: ReactNode;
  /** Beside the title: what is being set (a perps order's leverage and side). */
  chip?: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return (
    <>
      <div className={s.cardScrim} onClick={onClose} aria-hidden="true" />
      <div className={cn(s.card, wide && s.cardOrders)} role="dialog" aria-modal="true" aria-label={title}>
        <div className={s.cardHandle} aria-hidden="true" />
        {onBack ? (
          <button type="button" className={s.cardBack} aria-label="Back" onClick={onBack}>
            <ChevronLeft size={21} strokeWidth={2.2} />
          </button>
        ) : null}
        <h2 className={cn(s.cardTitle, chip != null && s.cardTitleChip)}>
          {title}
          {chip}
        </h2>
        {under ? <p className={s.cardUnder}>{under}</p> : null}
        <div className={s.cardRows}>{children}</div>
      </div>
    </>
  );
}

function Box({ on }: { on: boolean }) {
  return (
    <span className={cn(s.box, on && s.boxOn)} aria-hidden="true">
      {on ? <Check size={14} strokeWidth={3} /> : null}
    </span>
  );
}

/** The reference's round plus and minus. */
function Round({ sign }: { sign: "+" | "-" }) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="10" r="10" fill={sign === "+" ? "#4ade80" : "#fb7185"} />
      <rect x="5.5" y="9" width="9" height="2" rx="1" fill="#0b0d0b" />
      {sign === "+" ? <rect x="9" y="5.5" width="2" height="9" rx="1" fill="#0b0d0b" /> : null}
    </svg>
  );
}

const DISPLAYS: { key: keyof ChartShow; label: string; icon: ReactNode }[] = [
  { key: "buys", label: "Buys", icon: <Round sign="+" /> },
  { key: "sells", label: "Sells", icon: <Round sign="-" /> },
  { key: "volume", label: "Volume", icon: <ChartColumn size={20} strokeWidth={2} /> },
  { key: "indicators", label: "Indicators", icon: <ChartLine size={20} strokeWidth={2} /> },
  { key: "drawings", label: "Drawings", icon: <Pencil size={18} strokeWidth={2} fill="currentColor" /> },
  { key: "avgEntry", label: "Avg. entry", icon: <Flag size={19} strokeWidth={2} /> },
];

export function DisplaysSheet({
  show,
  onToggle,
  onClose,
}: {
  show: ChartShow;
  onToggle: (key: keyof ChartShow) => void;
  onClose: () => void;
}) {
  return (
    <ChartSheet title="Toggle displays" onClose={onClose}>
      {DISPLAYS.map((row) => (
        <button
          key={row.key}
          type="button"
          role="checkbox"
          aria-checked={show[row.key]}
          className={s.cardRow}
          onClick={() => onToggle(row.key)}
        >
          <span className={s.rowIcon}>{row.icon}</span>
          <span className={s.rowLabel}>{row.label}</span>
          <Box on={show[row.key]} />
        </button>
      ))}
    </ChartSheet>
  );
}

export function IndicatorsSheet({
  picked,
  onToggle,
  onClose,
}: {
  picked: readonly IndicatorKey[];
  onToggle: (key: IndicatorKey) => void;
  onClose: () => void;
}) {
  return (
    <ChartSheet title="Indicators" onClose={onClose}>
      {INDICATORS.map((ind) => {
        const on = picked.includes(ind.key);
        return (
          <button
            key={ind.key}
            type="button"
            role="checkbox"
            aria-checked={on}
            className={cn(s.cardRow, s.cardRowTight)}
            onClick={() => onToggle(ind.key)}
          >
            <span className={s.rowDot} style={{ background: ind.color }} aria-hidden="true" />
            <span className={s.rowTwo}>
              <span className={s.rowName}>{ind.name}</span>
              <span className={s.rowDetail}>{ind.detail}</span>
            </span>
            <Box on={on} />
          </button>
        );
      })}
    </ChartSheet>
  );
}

const TOOL_ICON: Record<DrawingKind, ReactNode> = {
  custom: <Pencil size={20} strokeWidth={2} />,
  hline: <Minus size={20} strokeWidth={2} />,
  trend: <Slash size={20} strokeWidth={2} />,
  fib: <Ruler size={20} strokeWidth={2} />,
  rect: <RectangleHorizontal size={20} strokeWidth={2} />,
  channel: <Equal size={20} strokeWidth={2} />,
};

export function DrawingsSheet({ onPick, onClose }: { onPick: (kind: DrawingKind) => void; onClose: () => void }) {
  return (
    <ChartSheet title="Drawings" onClose={onClose}>
      {DRAWING_TOOLS.map((tool) => (
        <button key={tool.kind} type="button" className={cn(s.cardRow, s.cardRowTight)} onClick={() => onPick(tool.kind)}>
          <span className={s.rowIcon}>{TOOL_ICON[tool.kind]}</span>
          <span className={s.rowLabel}>{tool.label}</span>
        </button>
      ))}
    </ChartSheet>
  );
}
