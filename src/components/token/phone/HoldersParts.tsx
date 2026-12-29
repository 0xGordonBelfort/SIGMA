"use client";

// What the Holders tab's two controls show (the founder's four references of
// 2026-12-24): "Following" narrows the list to people the reader follows, and
// Open / Closed picks between who holds it now and who has sold out of it.
// The rows of current holders stay the page's own (PhoneTokenPage HoldersTab).
//
// Between them, left of Open / Closed, stands the alarm clock of the chart's
// orders (OrderMenu has the founder's words for its place).

import type { ReactNode } from "react";
import { Avatar } from "@/components/ui/Avatar";
import type { ClosedHolder } from "@/lib/holders/types";
import { cn } from "@/lib/utils";
import { fillWhen } from "./holderPosition";
import { pctAbs } from "./phoneTokenMath";
import p from "./phoneToken.module.css";
import { closedFigures, signedFull } from "./tabMath";
import x from "./tokenTabs.module.css";

export type HolderBook = "open" | "closed";

export function HoldersControls({
  following,
  onFollowing,
  book,
  onBook,
  clock,
}: {
  following: boolean;
  onFollowing: (on: boolean) => void;
  book: HolderBook;
  onBook: (book: HolderBook) => void;
  /** The chart's OrderClock, where it takes orders. */
  clock?: ReactNode;
}) {
  return (
    <div className={p.controls}>
      <button type="button" role="switch" aria-checked={following} className={p.follow} onClick={() => onFollowing(!following)}>
        <span className={cn(p.switch, following && x.switchOn)} aria-hidden="true">
          <span className={p.knob} />
        </span>
        Following
      </button>
      {clock}
      <span className={p.seg} role="group" aria-label="Trades">
        <button type="button" aria-pressed={book === "open"} className={cn(p.segItem, book === "open" && p.segOn)} onClick={() => onBook("open")}>
          Open
          <span className={p.segDot} aria-hidden="true" />
        </button>
        <button type="button" aria-pressed={book === "closed"} className={cn(p.segItem, book === "closed" && x.segShut)} onClick={() => onBook("closed")}>
          Closed
        </button>
      </span>
    </div>
  );
}

/** Who sold out of it: what they made, biggest first. `chip` stands beside a
 *  name: a market's says which side it was (MarketPage). */
export function ClosedList({
  rows,
  priceAtRead,
  chip,
  onOpen,
}: {
  rows: readonly ClosedHolder[];
  priceAtRead: number | null;
  chip?: (row: ClosedHolder) => ReactNode;
  onOpen?: (row: ClosedHolder) => void;
}) {
  return (
    <div className={x.closedList}>
      {rows.map((r) => {
        const name = r.handle ? `@${r.handle.replace(/^@/, "")}` : (r.name ?? "—");
        const f = closedFigures(r, priceAtRead);
        const up = f.pct >= 0;
        return (
          <article
            key={r.key}
            className={cn(x.closedRow, onOpen && p.holderTap)}
            role={onOpen ? "button" : undefined}
            tabIndex={onOpen ? 0 : undefined}
            onClick={onOpen ? () => onOpen(r) : undefined}
          >
            <div className={p.holderHead}>
              <span className={p.holderPic}>
                <Avatar src={r.avatarUrl} alt={name.replace(/^@/, "")} size={32} profileHandle={r.key.startsWith("demo-") ? undefined : (r.handle ?? undefined)} />
              </span>
              <div className={p.holderNames}>
                {chip ? (
                  <div className={x.nameRow}>
                    <span className={p.holderName}>{name}</span>
                    {chip(r)}
                  </div>
                ) : (
                  <div className={p.holderName}>{name}</div>
                )}
                <div className={cn(p.holderSub, x.closedWhen)}>{fillWhen(r.closedAt)}</div>
              </div>
              <div className={p.holderRight}>
                <div className={cn(p.holderValue, up ? p.up : p.down)}>{f.gainUsd !== null ? signedFull(f.gainUsd) : "—"}</div>
                <div className={cn(p.holderMove, x.closedMove)}>
                  <span className={up ? p.up : p.down} aria-hidden="true">
                    {up ? "▲" : "▼"}{" "}
                  </span>
                  {pctAbs(f.pct)}
                </div>
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}
