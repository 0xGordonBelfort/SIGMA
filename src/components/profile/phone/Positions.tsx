"use client";

// What they hold, and what they have been in: the first tab of the profile, on
// the founder's reference of 2026-12-25. An open position has what it is worth
// and how it has done; a closed one what it made and when it ended. A perp's is
// the size of the trade, and never what was put down for it (lib/profile/bookMath
// has the founder's words).

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRightLeft, Search, X } from "lucide-react";
import { SideChip } from "@/features/perps/phone/PerpParts";
import { fillWhen } from "@/components/token/phone/holderPosition";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { signedFull } from "@/components/token/phone/tabMath";
import { EmptyList, ReadAgain } from "@/components/token/phone/TabParts";
import { PickSheet } from "@/components/token/phone/TabSheets";
import { cn } from "@/lib/utils";
import { listed, type Book, type Held, type Position, type PositionKind, type PositionOrder } from "./book";
import t from "./lists.module.css";
import { Moved, Row, WaitRows } from "./Row";

const KINDS: readonly { key: PositionKind; label: string }[] = [
  { key: "all", label: "All" },
  { key: "tokens", label: "Tokens" },
  { key: "perps", label: "Perps" },
];
const ORDERS: Record<"open" | "closed", readonly { key: PositionOrder; label: string }[]> = {
  open: [
    { key: "recent", label: "Recent" },
    { key: "value", label: "Largest" },
    { key: "gain", label: "Top gains" },
    { key: "loss", label: "Top losses" },
  ],
  closed: [
    { key: "recent", label: "Recent" },
    { key: "gain", label: "Top gains" },
    { key: "loss", label: "Top losses" },
  ],
};

const tone = (n: number | null) => (n === null ? undefined : n >= 0 ? ("up" as const) : ("down" as const));

export function Positions({
  book,
  failed,
  onAgain,
  onOpen,
}: {
  /** Null while it is read. */
  book: Book | null;
  failed?: boolean;
  onAgain: () => void;
  onOpen: (on: Held) => void;
}) {
  const [kind, setKind] = useState<PositionKind>("all");
  const [which, setWhich] = useState<"open" | "closed">("open");
  const [order, setOrder] = useState<PositionOrder>("recent");
  const [picking, setPicking] = useState(false);
  const [looking, setLooking] = useState(false);
  const [query, setQuery] = useState("");
  const words = useRef<HTMLInputElement>(null);

  const by = ORDERS[which].find((o) => o.key === order) ?? ORDERS[which][0];
  const rows = book ? listed(book[which], { kind, order: by.key, query: looking ? query : "" }) : null;
  const row = (p: Position) => {
    const chip = p.perp ? <SideChip side={p.perp.side} leverage={p.perp.leverage} /> : undefined;
    // An open perp has the dollars it has made in the place of the percent, as in
    // the Perps page's list of holders: the percent would be on their margin.
    const move =
      p.gainPct !== null ? <Moved pct={p.gainPct} /> : p.perp && p.gainUsd !== null && which === "open" ? <span className={p.gainUsd >= 0 ? t.up : t.down}>{signedFull(p.gainUsd)}</span> : undefined;
    return which === "open" ? (
      <Row key={p.key} on={p.on} name={p.on.ticker} beside={chip} under={p.amount ?? p.on.name} value={p.valueUsd !== null ? usdFull(p.valueUsd) : "—"} move={move} onOpen={() => onOpen(p.on)} />
    ) : (
      <Row key={p.key} on={p.on} name={p.on.ticker} beside={chip} under={fillWhen(p.at)} value={p.gainUsd !== null ? signedFull(p.gainUsd) : "—"} tone={tone(p.gainUsd)} move={move} onOpen={() => onOpen(p.on)} />
    );
  };

  return (
    <div className={t.narrow}>
      <div className={t.kinds}>
        {KINDS.map((k) => (
          <button key={k.key} type="button" aria-pressed={kind === k.key} className={cn(t.kind, kind === k.key && t.kindOn)} onClick={() => setKind(k.key)}>
            {k.label}
          </button>
        ))}
        <span className={t.books} role="group" aria-label="Positions">
          <button type="button" aria-pressed={which === "open"} className={cn(t.book, which === "open" && t.bookOn)} onClick={() => setWhich("open")}>
            Open
            <span className={t.bookDot} aria-hidden="true" />
          </button>
          <button type="button" aria-pressed={which === "closed"} className={cn(t.book, which === "closed" && t.bookOn)} onClick={() => setWhich("closed")}>
            Closed
          </button>
        </span>
      </div>
      <div className={t.order}>
        {/* Always there: a phone opens its keyboard only for a box that is
            focused in the tap itself. */}
        <input
          ref={words}
          className={t.words}
          style={looking ? undefined : { opacity: 0, pointerEvents: "none" }}
          aria-hidden={!looking}
          tabIndex={looking ? 0 : -1}
          aria-label="Search positions"
          placeholder="Search"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="button" className={t.orderBy} aria-haspopup="dialog" aria-label={`Sorted by ${by.label}`} onClick={() => setPicking(true)}>
          {by.label}
          <ArrowRightLeft size={14} strokeWidth={2} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={t.look}
          aria-label={looking ? "Close search" : "Search"}
          onClick={() => {
            if (!looking) words.current?.focus();
            else words.current?.blur();
            setQuery("");
            setLooking(!looking);
          }}
        >
          {looking ? <X size={17} strokeWidth={2.2} /> : <Search size={16} strokeWidth={2.2} />}
        </button>
      </div>
      <div className={t.rows}>
        {rows === null ? (
          failed ? (
            <ReadAgain onAgain={onAgain} />
          ) : (
            <WaitRows />
          )
        ) : rows.length === 0 ? (
          <EmptyList words={looking && query.trim() ? "Nothing here by that name." : which === "open" ? "No open positions" : "No closed positions"} />
        ) : (
          rows.map(row)
        )}
      </div>
      {/* Out of this box: its width is measured, and a drawer inside it would
          stand on it instead of on the screen. */}
      {picking
        ? createPortal(
            <>
              <PickSheet title="Sort by" options={ORDERS[which]} value={by.key} onPick={setOrder} onClose={() => setPicking(false)} />
              <ScrollLock />
            </>,
            document.body
          )
        : null}
    </div>
  );
}
