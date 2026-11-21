"use client";
// The order book at the top of the perps tab's right-hand column: the best
// levels on each side of the live test-network book, with the spread between
// them. Read-only — a row is not a button and it must never fill the ticket
// or send anything. With no book it shows a skeleton or a plain "no resting
// orders" line, never an invented level. Its surfaces are the house ones, the
// same as the rest of the tab (columnTheme.ts).
// THE CARD'S HEIGHT IS NEVER SET BY THE DATA. Each side always occupies the
// same number of rows — a level, a skeleton bar, or the blank that stands in
// for a level the book does not have — so no row can be pushed past the
// card's edge, the spread stays in the middle with as many rows above it as
// below, and nothing under the card moves when the book arrives or thins out.
// HOW MANY ROWS depends on `fill`:
//   – `fill` (the desktop column, founder 2026-11-21): the card is the ONE
//     flexible thing in a bottom-anchored column, so it is handed whatever
//     height the ticket and the Signals header leave, and shows as many rows a
//     side as fit in it whole, up to MAX_DEPTH. When the ticket grows (Limit,
//     the TP / SL fields) the book gives up rows; nothing below it moves. The
//     rows share the body's exact height, so the last one is never cut and
//     nothing scrolls. It shows MIN_DEPTH rows a side or more wherever
//     they fit; on a window too short for that, the one row a side that
//     does (SHORT_DEPTH). When not even that fits (a short window with a
//     Limit ticket) it reports a depth of ZERO and draws nothing, and its
//     caller hides the whole card (`data-book-depth="0"`): a card cut by
//     the column's edge reads as broken, an absent one does not. Its height
//     is still the column's, so it comes back by itself. The open Signals
//     card never takes room from it: that card's body is below the column's
//     baseline.
//   – not `fill` (the single column under the grid's breakpoint): DEPTH rows
//     a side at ROW_PX each, a fixed natural height, as it always was.
import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { cn } from "@/features/max-ai/host";
import { MICRO } from "@/features/max-ai/tokens";
import { SECTION_TITLE } from "./SidebarSection";
import { fmtPrice } from "@/features/max-ai/format";
import type { Book, BookLevel } from "./hl/client";

/** Rows a side where the card is not stretched. */
const DEPTH = 5;
/** The fewest rows a side a stretched card shows where the window allows
 *  it: a column of 683px or more beside a Market ticket, 744px beside a
 *  Limit one. */
const MIN_DEPTH = 2;
/** What a stretched card falls back to when MIN_DEPTH do not fit: on a
 *  720px-tall window one row a side is all there is room for beside a Market
 *  ticket, and the best bid and ask are worth more there than no book. With
 *  room for less than this the card is hidden. */
const SHORT_DEPTH = 1;
/** A cap on the rows a side, not the feed's limit (the feed's levels are
 *  kept as they come); a taller card shows no more than this. */
const MAX_DEPTH = 20;
/** One row's height, and its smallest height where rows share a stretched card. */
const ROW_PX = 18;
/** The hairline between two rows of a side (`gap-px`). */
const ROW_GAP_PX = 1;
/** The spread row with its margins (`my-0.5`). */
const SPREAD_PX = ROW_PX + 4;
/** The most rows a side that fit `height` whole: MIN_DEPTH or more, else
 *  SHORT_DEPTH when that fits, else 0. */
const rowsFor = (height: number) => {
  const n = Math.min(MAX_DEPTH, Math.floor((height - SPREAD_PX + 2 * ROW_GAP_PX) / (2 * (ROW_PX + ROW_GAP_PX))));
  return n >= MIN_DEPTH ? n : n >= SHORT_DEPTH ? SHORT_DEPTH : 0;
};

/** A fixed row, and a row that shares a stretched body: never under ROW_PX
 *  (rowsFor sees to that), and capped so a very tall card with a thin feed
 *  does not draw bars the height of buttons. */
const ROW_FIXED = "h-[18px]";
const ROW_FILL = "min-h-[18px] max-h-[26px] flex-1";

function Side({
  levels,
  side,
  max,
  depth,
  fill,
}: {
  levels: BookLevel[];
  side: "bid" | "ask";
  max: number;
  depth: number;
  fill: boolean;
}) {
  const row = fill ? ROW_FILL : ROW_FIXED;
  // A thin book has fewer than `depth` levels on a side. The rows it lacks
  // are kept as blanks on the far side from the spread (above the asks, below
  // the bids), so the best prices still sit against the spread.
  const blanks = Array.from({ length: Math.max(0, depth - levels.length) }, (_, i) => (
    <div key={`blank-${i}`} aria-hidden className={row} />
  ));
  return (
    <div className={cn("flex flex-col gap-px", fill && "min-h-0 flex-1")}>
      {side === "ask" && blanks}
      {levels.map((l) => (
        <div key={l.px} className={cn("relative flex items-center justify-between px-1.5 text-[11px] tabular-nums", row)}>
          <span
            className={cn("absolute inset-y-0 right-0", side === "bid" ? "bg-green-500/[0.12]" : "bg-[#fb7185]/[0.12]")}
            style={{ width: `${Math.min(100, (l.sz / max) * 100)}%` }}
          />
          <span className={cn("relative font-semibold", side === "bid" ? "text-[#4ade80]" : "text-[#fb7185]")}>
            <span className="sr-only">{side === "bid" ? "Bid " : "Ask "}</span>
            {fmtPrice(l.px).slice(1)}
          </span>
          <span className="relative text-[#c9d1c9]">{l.sz}</span>
        </div>
      ))}
      {side === "bid" && blanks}
    </div>
  );
}

function SkeletonSide({ depth, fill }: { depth: number; fill: boolean }) {
  return (
    <div className={cn("flex flex-col gap-px", fill && "min-h-0 flex-1")}>
      {Array.from({ length: depth }, (_, i) => (
        <div
          key={i}
          className={cn("animate-pulse rounded bg-[#1e221e] motion-reduce:animate-none", fill ? ROW_FILL : ROW_FIXED)}
        />
      ))}
    </div>
  );
}

export function OrderBook({
  book,
  coin,
  fill = false,
  className,
}: {
  book: Book | null;
  coin: string;
  /** True where the card is stretched by its column: the row count then
   *  follows the height it is given. The caller must give this component a
   *  height of its own (a flex child with `min-h-0 flex-1`) that may go to
   *  nothing, and hide the card while `data-book-depth` is "0". */
  fill?: boolean;
  className?: string;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [fitted, setFitted] = useState(DEPTH);
  // The body's height is the column's doing, never the rows' (it is a clipped
  // flex child with a zero basis), so measuring it and then drawing more or
  // fewer rows cannot change the measurement: there is no loop to settle.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!fill || !body) return;
    const fit = (height: number) => {
      const next = rowsFor(height);
      setFitted((cur) => (cur === next ? cur : next));
    };
    fit(body.clientHeight);
    const observer = new ResizeObserver((entries) => {
      const height = entries[entries.length - 1].contentRect.height;
      // Observer callbacks run after layout and before the paint. Committing
      // here, not in a later task, means the frame in which the ticket grew
      // is already drawn with the smaller row count: no frame shows a row cut
      // by the card's edge.
      flushSync(() => fit(height));
    });
    observer.observe(body);
    return () => observer.disconnect();
  }, [fill]);
  const depth = fill ? fitted : DEPTH;

  const asks = book ? book.asks.slice(0, depth).reverse() : [];
  const bids = book ? book.bids.slice(0, depth) : [];
  const max = Math.max(1e-12, ...asks.map((l) => l.sz), ...bids.map((l) => l.sz));
  const spread = book?.asks[0] && book?.bids[0] ? book.asks[0].px - book.bids[0].px : null;
  return (
    <div className={cn(fill && "flex flex-col", className)}>
      <div className="flex shrink-0 items-center justify-between gap-2">
        <h2 className={SECTION_TITLE}>Order book</h2>
        <span className={cn(MICRO, "truncate")}>Price · Size{coin ? ` (${coin})` : ""}</span>
      </div>
      {/* Stretched: a zero basis and no floor, clipped, so its height is
          what the column leaves and its content never sets it. The rows are
          centred in it, which only shows once a side is at MAX_DEPTH and
          the card is taller still. */}
      <div
        ref={bodyRef}
        data-book-body
        data-book-depth={depth}
        className={cn("mt-2", fill && "flex flex-[1_1_0px] flex-col justify-center overflow-hidden")}
      >
        {depth === 0 ? null : !book ? (
          // The loaded book's own structure, row for row, so nothing changes
          // size when the book arrives.
          <>
            <SkeletonSide depth={depth} fill={fill} />
            <div aria-hidden className={cn("my-0.5 shrink-0", ROW_FIXED)} />
            <SkeletonSide depth={depth} fill={fill} />
          </>
        ) : asks.length === 0 && bids.length === 0 ? (
          <p className="text-[12px] text-[#8b938b]">No resting orders on this market.</p>
        ) : (
          // Asks sit above the spread and bids below it, so the side is told
          // by position as well as by colour.
          <>
            <Side levels={asks} side="ask" max={max} depth={depth} fill={fill} />
            <div
              className={cn(
                "my-0.5 flex shrink-0 items-center justify-between px-1.5 text-[11px] text-[#8b938b]",
                ROW_FIXED
              )}
            >
              <span>Spread</span>
              <span className="tabular-nums">{spread != null ? fmtPrice(spread).slice(1) : "—"}</span>
            </div>
            <Side levels={bids} side="bid" max={max} depth={depth} fill={fill} />
          </>
        )}
      </div>
    </div>
  );
}
