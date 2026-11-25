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
//     the column's edge reads as broken, an absent one does not. The
//     expand button then lives in the ticket's title row. Its height
//     is still the column's, so it comes back by itself. The open Signals
//     card never takes room from it: that card's body is below the column's
//     baseline.
//   – not `fill` (the single column under the grid's breakpoint): DEPTH rows
//     a side at ROW_PX each, a fixed natural height, as it always was.
// THE EXPAND BUTTON (founder, 2026-11-22) at the right of the header opens
// the same book in a centred modal (BookModal below): wider, every level the
// feed sends (its l2Book carries up to 20 a side; no second subscription,
// the modal is handed this card's own `book`, so it updates with it), with a
// running total beside each size. The header's "Price · Size" label sits on
// the left, after the title.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { Maximize2, X } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { MICRO } from "@/features/max-ai/tokens";
import { COLUMN_CARD } from "./columnTheme";
import { FOCUS_RING, SECTION_TITLE, keepTabInside } from "./SidebarSection";
import { fmtPrice } from "@/features/max-ai/format";
import type { Book, BookLevel } from "./hl/client";
import { tickerOf } from "./marketNames";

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
   *  nothing, and hide the card while `data-book-depth` is "0" (showing an
   *  ExpandBookButton of its own elsewhere meanwhile). */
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
      <div className="flex shrink-0 items-center gap-2">
        <h2 className={cn(SECTION_TITLE, "shrink-0 lg:[@media(max-height:860px)]:leading-4")}>Order book</h2>
        <span className={cn(MICRO, "min-w-0 truncate")}>Price · Size{coin ? ` (${tickerOf(coin)})` : ""}</span>
        <ExpandBookButton book={book} coin={coin} className="ml-auto" />
      </div>
      {/* Stretched: a zero basis and no floor, clipped, so its height is
          what the column leaves and its content never sets it. The rows are
          centred in it, which only shows once a side is at MAX_DEPTH and
          the card is taller still. */}
      <div
        ref={bodyRef}
        data-book-body
        data-book-depth={depth}
        className={cn("mt-2", fill && "flex flex-[1_1_0px] flex-col justify-center overflow-hidden lg:[@media(max-height:860px)]:mt-1")}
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

/** "Expand order book": the icon button that opens BookModal, with the modal
 *  it owns, so focus goes back to whichever button opened it. Rendered in the
 *  card's header and, while the card is hidden on a short window
 *  (`data-book-depth="0"`), in the ticket's title row (PerpsTab's
 *  `bookDoor`). Both are handed the same `book`. `-my-1`: the row it sits in
 *  keeps its title's height. */
export function ExpandBookButton({
  book,
  coin,
  className,
}: {
  book: Book | null;
  coin: string;
  className?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setExpanded(false);
    ref.current?.focus();
  }, []);
  return (
    <>
      <button
        ref={ref}
        type="button"
        aria-label="Expand order book"
        aria-haspopup="dialog"
        aria-expanded={expanded}
        onClick={() => setExpanded(true)}
        data-book-expand
        className={cn(
          "-my-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[#8b938b] transition hover:bg-[#1e221e] hover:text-white",
          FOCUS_RING,
          className
        )}
      >
        <Maximize2 size={13} aria-hidden />
      </button>
      {expanded && <BookModal book={book} coin={coin} onClose={close} />}
    </>
  );
}

/** A side in the modal: every level the feed sent, best price against the
 *  spread, with the running total from the spread outward. */
function ModalSide({ levels, side, max }: { levels: BookLevel[]; side: "bid" | "ask"; max: number }) {
  // Totals run outward from the best price, whichever way the side is drawn.
  const best = side === "ask" ? [...levels].reverse() : levels;
  const totals = new Map<number, number>();
  let run = 0;
  for (const l of best) {
    run += l.sz;
    totals.set(l.px, run);
  }
  return (
    <div className="flex flex-col gap-px">
      {levels.map((l) => (
        <div
          key={l.px}
          data-modal-level={side}
          className="relative grid h-[20px] grid-cols-3 items-center px-2 text-[12px] tabular-nums"
        >
          <span
            className={cn("absolute inset-y-0 right-0", side === "bid" ? "bg-green-500/[0.12]" : "bg-[#fb7185]/[0.12]")}
            style={{ width: `${Math.min(100, (l.sz / max) * 100)}%` }}
          />
          <span className={cn("relative font-semibold", side === "bid" ? "text-[#4ade80]" : "text-[#fb7185]")}>
            <span className="sr-only">{side === "bid" ? "Bid " : "Ask "}</span>
            {fmtPrice(l.px).slice(1)}
          </span>
          <span className="relative text-right text-[#c9d1c9]">{l.sz}</span>
          <span className="relative text-right text-[#8b938b]">{fmtSize(totals.get(l.px) ?? 0)}</span>
        </div>
      ))}
    </div>
  );
}

/** A running total, without the float noise a sum of sizes picks up. */
const fmtSize = (n: number) => String(Number(n.toPrecision(10)));

/** The order book at full depth, centred over the page. The same `book` the
 *  card draws, so it is live without a subscription of its own. Read-only, as
 *  the card is: a level is not a button. Escape, the close button or a press
 *  on the scrim closes it — ON CLICK, never on pointerdown (QuickBuy's rule:
 *  the scrim covers Place Order and the chips, and a touch's click must land
 *  on the scrim, not on what was under it). Tab stays inside it. */
function BookModal({ book, coin, onClose }: { book: Book | null; coin: string; onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const spreadRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const pressBeganOnScrim = useRef(false);
  // Focus onto the panel itself, not a control (a held Enter must not press
  // the close button the moment it opens).
  useEffect(() => {
    panelRef.current?.focus();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        return;
      }
      keepTabInside(e, panelRef.current);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  // Opened with the spread in the middle of the body, once the book is there.
  const hasBook = book !== null;
  useLayoutEffect(() => {
    const body = bodyRef.current;
    const spread = spreadRef.current;
    if (!body || !spread) return;
    body.scrollTop = spread.offsetTop - body.offsetTop - (body.clientHeight - spread.offsetHeight) / 2;
  }, [hasBook]);

  const asks = book ? book.asks.slice().reverse() : [];
  const bids = book ? book.bids : [];
  const max = Math.max(1e-12, ...asks.map((l) => l.sz), ...bids.map((l) => l.sz));
  const spread = book?.asks[0] && book?.bids[0] ? book.asks[0].px - book.bids[0].px : null;
  const spreadPct = spread != null && book?.bids[0] ? (spread / book.bids[0].px) * 100 : null;

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex animate-sigma-overlay-in items-center justify-center bg-black/60 p-3"
      onPointerDown={(e) => {
        pressBeganOnScrim.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        const began = pressBeganOnScrim.current;
        pressBeganOnScrim.current = false;
        if (began && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-book-modal
        tabIndex={-1}
        className={cn(
          COLUMN_CARD,
          "flex max-h-[80vh] w-[min(560px,100%)] flex-col overflow-hidden text-white shadow-[0_18px_40px_-12px_rgba(0,0,0,0.8)] outline-none"
        )}
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-[#232723] px-3 py-2.5">
          <h2 id={titleId} className={cn(SECTION_TITLE, "shrink-0")}>
            Order book
          </h2>
          <span className={cn(MICRO, "min-w-0 truncate")}>{tickerOf(coin)}</span>
          <button
            type="button"
            aria-label="Close order book"
            onClick={onClose}
            className={cn(
              "ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#8b938b] transition hover:text-white",
              FOCUS_RING
            )}
          >
            <X size={15} aria-hidden />
          </button>
        </div>
        <div className={cn(MICRO, "grid shrink-0 grid-cols-3 px-5 pb-1 pt-2")}>
          <span>Price</span>
          <span className="text-right">Size{coin ? ` (${tickerOf(coin)})` : ""}</span>
          <span className="text-right">Total</span>
        </div>
        <div ref={bodyRef} data-book-modal-body className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
          {!book ? (
            <div className="flex flex-col gap-px">
              {Array.from({ length: 2 * DEPTH + 1 }, (_, i) => (
                <div key={i} className="h-[20px] animate-pulse rounded bg-[#1e221e] motion-reduce:animate-none" />
              ))}
            </div>
          ) : asks.length === 0 && bids.length === 0 ? (
            <p className="px-2 py-1 text-[12px] text-[#8b938b]">No resting orders on this market.</p>
          ) : (
            <>
              <ModalSide levels={asks} side="ask" max={max} />
              <div
                ref={spreadRef}
                className="my-0.5 grid h-[22px] grid-cols-3 items-center px-2 text-[12px] text-[#8b938b]"
              >
                <span>Spread</span>
                <span className="text-right tabular-nums">{spread != null ? fmtPrice(spread).slice(1) : "—"}</span>
                <span className="text-right tabular-nums">{spreadPct != null ? `${spreadPct.toFixed(3)}%` : ""}</span>
              </div>
              <ModalSide levels={bids} side="bid" max={max} />
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
