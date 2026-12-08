"use client";
// The order book, in the perps page's LEFT column (the perps mockup's Round
// 9; built 2026-12-06 — from 2026-11-21 it was the top of the right-hand
// column): the levels on each side of the live test-network book, with the
// spread between them. Read-only — a row is not a button and it must never
// fill the ticket or send anything. With no book it shows a skeleton or a
// plain "no resting orders" line, never an invented level. Its surfaces are
// the house ones, the same as the rest of the tab (columnTheme.ts).
// THE CARD'S HEIGHT IS NEVER SET BY THE DATA. It is the column's one flexible
// card and is handed whatever height is spare, from under the Navigation
// button down to Create. Each side takes half of what the head and the
// spread row leave and shows AS MANY WHOLE LEVELS AS FIT, nearest the spread
// first: the rows are laid out in a wrapping column that is clipped, so a
// level that does not fit whole wraps out of sight instead of being cut, and
// the rows that do fit share the height evenly (never under ROW_PX). That is
// layout alone: nothing is measured, so nothing can lag a frame behind a
// resize (it used to be counted in script, with the row count published to
// the column).
// WHAT IT DRAWS (the mockup's Round 4, items 5 to 9, and Round 5, item 4):
//   • Tabs: Book, Trades, Liquidations. Book is the book. The other two have
//     nothing behind them yet — the mockup draws no panel for either — so
//     they are drawn as unavailable and do nothing.
//   • The expand button, at the right of the tabs: it opens the same book in
//     a centred modal (BookModal below), wider, with every level the feed
//     sends. The mockup draws a collapse toggle in that square; the book is
//     the column's flexible card, so a collapse would give its height to
//     nothing, and the square keeps the door that was the header's.
//   • The layout row: asks only, bids only, side by side, both sides (the
//     default). Each is the same live book, laid out another way.
//   • Three columns: price, size, and the running total from the spread
//     outward, in 13px figures.
//   • On hover a level lights up and a small card to the right of the book
//     gives its size and its total in dollars. The card is fixed to the
//     window and placed from the row, because the column clips what leaves it.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Maximize2, X } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { MICRO } from "@/features/max-ai/tokens";
import { COLUMN_CARD } from "./columnTheme";
import { FOCUS_RING, SECTION_TITLE, keepTabInside } from "./SidebarSection";
import { fmtPrice } from "@/features/max-ai/format";
import { ReadFailureLines } from "./ChartFailureNote";
import type { Book, BookLevel } from "./hl/client";
import { tickerOf } from "./marketNames";
import type { ReadFailure } from "./readFailure";
import { visualRect } from "./visualRect";

/** Skeleton rows a side, and the modal's while it has no book. */
const DEPTH = 5;
/** The grid every level row and the heading row share: the price column is
 *  narrower than the other two, so the two headings stay clear of each
 *  other in a 272px card. */
const COLS = "grid grid-cols-[minmax(0,0.75fr)_minmax(0,1fr)_minmax(0,1fr)] items-center";
/** A level row: it shares its side's height with the others and is never
 *  under 20px; one that does not fit whole wraps out of the clipped side. */
const ROW = "relative box-border w-full flex-[1_0_20px] px-1.5 text-[13px] leading-[18px] tabular-nums";

type Layout = "asks" | "bids" | "split" | "both";
const LAYOUTS: readonly { id: Layout; label: string }[] = [
  { id: "asks", label: "Asks only" },
  { id: "bids", label: "Bids only" },
  { id: "split", label: "Side by side" },
  { id: "both", label: "Both sides" },
];
const ASK = "#fb7185";
const BID = "#4ade80";
/** The layout buttons' glyphs: bars in the sides' own colours. */
function LayoutGlyph({ id }: { id: Layout }) {
  const bar = (x: number, y: number, w: number, fill: string) => <rect key={`${x}-${y}`} x={x} y={y} width={w} height="2" rx="0.5" fill={fill} />;
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 14 14" aria-hidden className="block shrink-0">
      {id === "asks" && [2, 6, 10].map((y) => bar(1, y, 12, ASK))}
      {id === "bids" && [2, 6, 10].map((y) => bar(1, y, 12, BID))}
      {id === "split" && [2, 6, 10].flatMap((y) => [bar(1, y, 5, BID), bar(8, y, 5, ASK)])}
      {id === "both" && [bar(1, 1.5, 12, ASK), bar(1, 4.5, 12, ASK), bar(1, 8.5, 12, BID), bar(1, 11.5, 12, BID)]}
    </svg>
  );
}

/** A size or a running total, without the float noise a sum picks up. */
const fmtSize = (n: number) => String(Number(n.toPrecision(10)));
const usd0 = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/** A level with its running total from the spread outward. */
interface Row {
  px: number;
  sz: number;
  total: number;
}
const withTotals = (levels: readonly BookLevel[]): Row[] => {
  let run = 0;
  return levels.map((l) => {
    run += l.sz;
    return { px: l.px, sz: l.sz, total: run };
  });
};

/** Which level the hover card is for, and where it is drawn: beside the row
 *  under the pointer. Only the level is kept, never its figures: the card
 *  reads them from the live book each time it is drawn, and is not drawn at
 *  all once that level has left the book (a level that goes away under a
 *  resting pointer sends no "left" event). */
interface Tip {
  side: "bid" | "ask";
  px: number;
  x: number;
  y: number;
}

/** One side's levels, best price first in `rows`. `reverse`: drawn from the
 *  bottom up (the asks above the spread), so the best price is against the
 *  spread and it is the far levels that wrap out of sight. */
function Side({
  rows,
  side,
  max,
  reverse,
  onTip,
}: {
  rows: Row[];
  side: "bid" | "ask";
  max: number;
  reverse: boolean;
  onTip: (tip: Tip | null) => void;
}) {
  return (
    <div
      role="group"
      aria-label={side === "ask" ? "Asks" : "Bids"}
      className={cn("flex min-h-0 flex-[1_1_0px] flex-wrap overflow-hidden", reverse ? "flex-col-reverse" : "flex-col")}
    >
      {rows.map((l) => (
        <div
          key={l.px}
          data-book-level={side}
          onMouseEnter={(e) => {
            // The row is inside the column's zoomed block and the card is
            // fixed to the window: the row as it is on screen (visualRect.ts).
            const r = visualRect(e.currentTarget);
            onTip({ side, px: l.px, x: r.right + 8, y: r.top + r.height / 2 });
          }}
          onMouseLeave={() => onTip(null)}
          className={cn(ROW, COLS, "hover:bg-white/[0.05]")}
        >
          <span
            aria-hidden
            className={cn("absolute inset-y-px right-0", side === "bid" ? "bg-green-500/[0.12]" : "bg-[#fb7185]/[0.12]")}
            style={{ width: `${Math.min(100, (l.sz / max) * 100)}%` }}
          />
          <span className={cn("relative font-semibold", side === "bid" ? "text-[#4ade80]" : "text-[#fb7185]")}>
            <span className="sr-only">{side === "bid" ? "Bid " : "Ask "}</span>
            {fmtPrice(l.px).slice(1)}
          </span>
          <span className="relative truncate text-right text-[#c9d1c9]">{fmtSize(l.sz)}</span>
          <span className="relative truncate text-right text-[#c9d1c9]">{fmtSize(l.total)}</span>
        </div>
      ))}
    </div>
  );
}

/** One half of the side-by-side layout: bids at the left (size, then price
 *  against the middle), asks at the right (price, then size). Best prices
 *  at the top on both. */
function HalfSide({ rows, side, max, onTip }: { rows: Row[]; side: "bid" | "ask"; max: number; onTip: (tip: Tip | null) => void }) {
  return (
    <div role="group" aria-label={side === "ask" ? "Asks" : "Bids"} className="flex min-h-0 min-w-0 flex-1 flex-col flex-wrap overflow-hidden">
      {rows.map((l) => (
        <div
          key={l.px}
          data-book-level={side}
          onMouseEnter={(e) => {
            const row = visualRect(e.currentTarget);
            const body = e.currentTarget.closest("[data-book-body]");
            const r = body ? visualRect(body) : row;
            onTip({ side, px: l.px, x: r.right + 8, y: row.top + row.height / 2 });
          }}
          onMouseLeave={() => onTip(null)}
          className={cn(ROW, "flex items-center justify-between gap-1 hover:bg-white/[0.05]", side === "ask" && "flex-row-reverse")}
        >
          <span
            aria-hidden
            className={cn("absolute inset-y-px", side === "bid" ? "right-0 bg-green-500/[0.12]" : "left-0 bg-[#fb7185]/[0.12]")}
            style={{ width: `${Math.min(100, (l.sz / max) * 100)}%` }}
          />
          <span className="relative min-w-0 truncate text-[12px] text-[#c9d1c9]">{fmtSize(l.sz)}</span>
          <span className={cn("relative shrink-0 font-semibold", side === "bid" ? "text-[#4ade80]" : "text-[#fb7185]")}>
            <span className="sr-only">{side === "bid" ? "Bid " : "Ask "}</span>
            {fmtPrice(l.px).slice(1)}
          </span>
        </div>
      ))}
    </div>
  );
}

function SkeletonSide() {
  return (
    <div className="flex min-h-0 flex-[1_1_0px] flex-col flex-wrap gap-px overflow-hidden">
      {Array.from({ length: DEPTH }, (_, i) => (
        <div key={i} className="w-full flex-[1_0_20px] animate-pulse rounded bg-[#1e221e] motion-reduce:animate-none" />
      ))}
    </div>
  );
}

/** WHY THERE IS NO BOOK (founder, 2026-12-08, of a laptop whose book stayed
 *  empty: "show the real error in the Book tab instead of a blank panel").
 *  The chart card's own two lines (ChartFailureNote): what was being read
 *  and what happened, then the facts in small type. It stands where the
 *  levels would, only while there is no current book and its reads keep
 *  failing (hooks.ts useBook); they carry on behind it, and the line says so. */
function BookFailureNote({ failure, className }: { failure: ReadFailure; className?: string }) {
  return (
    <div data-book-failure={failure.kind} data-book-failure-status={failure.status ?? undefined} className={className}>
      <ReadFailureLines failure={failure} />
    </div>
  );
}

export function OrderBook({
  book,
  failure = null,
  coin,
  className,
}: {
  book: Book | null;
  /** Why the book cannot be read, while it cannot (hooks.ts useBook). */
  failure?: ReadFailure | null;
  coin: string;
  /** The caller gives this component its height (a flex child with
   *  `min-h-0 flex-1` in a card that clips). */
  className?: string;
}) {
  const [layout, setLayout] = useState<Layout>("both");
  const [tip, setTip] = useState<Tip | null>(null);
  // The card goes when the market or the layout changes under a resting
  // pointer: it is placed once, from the row it was opened on.
  useEffect(() => setTip(null), [coin, layout]);

  const asks = book ? withTotals(book.asks) : [];
  const bids = book ? withTotals(book.bids) : [];
  const max = Math.max(1e-12, ...asks.map((l) => l.sz), ...bids.map((l) => l.sz));
  const bestAsk = book?.asks[0]?.px;
  const bestBid = book?.bids[0]?.px;
  const spread = bestAsk != null && bestBid != null ? bestAsk - bestBid : null;
  const spreadPct = spread != null && bestBid != null && bestBid > 0 ? (spread / bestBid) * 100 : null;
  const unit = coin ? tickerOf(coin) : "";
  // With a ticker of five letters or more there is no room for the unit
  // twice: it stays on Size.
  const totalHead = unit && unit.length < 5 ? `Total (${unit})` : "Total";
  const empty = book !== null && asks.length === 0 && bids.length === 0;
  // The hovered level as the book has it NOW (see Tip).
  const tipLevel = tip ? ((tip.side === "ask" ? asks : bids).find((l) => l.px === tip.px) ?? null) : null;

  return (
    <div data-order-book className={cn("flex min-w-0 flex-col", className)}>
      <div className="flex shrink-0 items-center gap-1.5">
        <div role="tablist" aria-label="Order book views" className="flex h-[30px] min-w-0 flex-1 items-center gap-4">
          <span
            role="tab"
            aria-selected="true"
            className="flex h-[30px] items-center border-b-2 border-white pt-0.5 text-[12px] font-bold leading-[18px] text-white"
          >
            Book
          </span>
          {/* Nothing is behind these two yet, so neither is a control. */}
          {["Trades", "Liquidations"].map((t) => (
            <span
              key={t}
              role="tab"
              aria-selected="false"
              aria-disabled="true"
              title={`${t}: not available yet`}
              className="flex h-[30px] cursor-default items-center border-b-2 border-transparent pt-0.5 text-[12px] font-bold leading-[18px] text-[#646c64]"
            >
              {t}
            </span>
          ))}
        </div>
        <ExpandBookButton book={book} failure={failure} coin={coin} />
      </div>
      <div role="group" aria-label="Book layout" className="mt-1.5 flex h-6 shrink-0 items-center gap-1">
        {LAYOUTS.map((l) => (
          <button
            key={l.id}
            type="button"
            aria-label={l.label}
            title={l.label}
            aria-pressed={layout === l.id}
            onClick={() => setLayout(l.id)}
            className={cn(
              "flex h-6 w-[26px] shrink-0 items-center justify-center rounded-lg transition-colors duration-150",
              FOCUS_RING,
              layout === l.id ? "bg-[#232723]" : "hover:bg-[#1e221e]"
            )}
          >
            <LayoutGlyph id={l.id} />
          </button>
        ))}
      </div>
      {layout === "split" ? (
        <div className={cn(MICRO, "mt-1.5 flex shrink-0 justify-between whitespace-nowrap px-1.5 leading-[15px] tracking-[0.5px]")}>
          <span>Size{unit ? ` (${unit})` : ""}</span>
          <span>Bid · Ask</span>
          <span>Size{unit ? ` (${unit})` : ""}</span>
        </div>
      ) : (
        <div className={cn(MICRO, COLS, "mt-1.5 shrink-0 whitespace-nowrap px-1.5 leading-[15px] tracking-[0.5px]")}>
          <span>Price</span>
          <span className="text-right">Size{unit ? ` (${unit})` : ""}</span>
          <span className="text-right">{totalHead}</span>
        </div>
      )}
      {/* The levels. A zero basis and no floor, clipped: its height is what
          the column leaves and its content never sets it. */}
      <div data-book-body onMouseLeave={() => setTip(null)} className="mt-0.5 flex min-h-0 flex-[1_1_0px] flex-col overflow-hidden">
        {!book && failure ? (
          <BookFailureNote failure={failure} className="px-1.5 py-1" />
        ) : !book ? (
          // The loaded book's own structure, so nothing changes size when
          // the book arrives.
          <>
            <SkeletonSide />
            <div aria-hidden className="h-[22px] shrink-0" />
            <SkeletonSide />
          </>
        ) : empty ? (
          <p className="px-1.5 py-1 text-[12px] text-[#8b938b]">No resting orders on this market.</p>
        ) : layout === "split" ? (
          <>
            <div className="flex min-h-0 flex-[1_1_0px] gap-1.5">
              <HalfSide rows={bids} side="bid" max={max} onTip={setTip} />
              <HalfSide rows={asks} side="ask" max={max} onTip={setTip} />
            </div>
            <SpreadRow spread={spread} spreadPct={spreadPct} />
          </>
        ) : (
          // Asks sit above the spread and bids below it, so the side is told
          // by position as well as by colour.
          <>
            {layout !== "bids" && <Side rows={asks} side="ask" max={max} reverse onTip={setTip} />}
            <SpreadRow spread={spread} spreadPct={spreadPct} />
            {layout !== "asks" && <Side rows={bids} side="bid" max={max} reverse={false} onTip={setTip} />}
          </>
        )}
      </div>
      {tip &&
        tipLevel &&
        createPortal(
          <div
            role="tooltip"
            data-book-tip
            style={{ left: tip.x, top: tip.y }}
            className="pointer-events-none fixed z-50 grid -translate-y-1/2 grid-cols-[auto_auto] gap-x-3 gap-y-0.5 whitespace-nowrap rounded-lg border border-[#2c322c] bg-[#1e221e] px-[9px] py-1.5 text-[12px] leading-[17px] text-[#8b938b] shadow-[0_8px_24px_rgba(0,0,0,0.5)]"
          >
            <span>Size</span>
            <b className="text-right font-bold tabular-nums text-white">{usd0(tipLevel.px * tipLevel.sz)}</b>
            <span>Total</span>
            <b className="text-right font-bold tabular-nums text-white">{usd0(tipLevel.px * tipLevel.total)}</b>
          </div>,
          document.body
        )}
    </div>
  );
}

/** The spread, between the two sides: the gap in price, and as a share of
 *  the best bid. */
function SpreadRow({ spread, spreadPct }: { spread: number | null; spreadPct: number | null }) {
  return (
    <div className={cn(COLS, "h-[22px] shrink-0 px-1.5 text-[13px] leading-[18px] text-[#8b938b]")}>
      <span>Spread</span>
      <span className="text-right tabular-nums">{spread != null ? fmtPrice(spread).slice(1) : "—"}</span>
      <span className="text-right tabular-nums">{spreadPct != null ? `${spreadPct.toFixed(3)}%` : ""}</span>
    </div>
  );
}

/** "Expand order book": the square button at the right of the book's tabs
 *  that opens BookModal, with the modal it owns, so focus goes back to it.
 *  30px, in the card's own frame. */
export function ExpandBookButton({
  book,
  failure = null,
  coin,
  className,
}: {
  book: Book | null;
  failure?: ReadFailure | null;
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
          "flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-xl border border-[#232723] bg-[#151815] text-[#8b938b] transition hover:border-white/20 hover:text-white",
          FOCUS_RING,
          className
        )}
      >
        <Maximize2 size={14} aria-hidden />
      </button>
      {expanded && <BookModal book={book} failure={failure} coin={coin} onClose={close} />}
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

/** The order book at full depth, centred over the page. The same `book` the
 *  card draws, so it is live without a subscription of its own. Read-only, as
 *  the card is: a level is not a button. Escape, the close button or a press
 *  on the scrim closes it — ON CLICK, never on pointerdown (QuickBuy's rule:
 *  the scrim covers what is behind it, and a touch's click must land
 *  on the scrim, not on what was under it). Tab stays inside it. */
function BookModal({
  book,
  failure,
  coin,
  onClose,
}: {
  book: Book | null;
  failure: ReadFailure | null;
  coin: string;
  onClose: () => void;
}) {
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
          {!book && failure ? (
            <BookFailureNote failure={failure} className="px-2 py-1" />
          ) : !book ? (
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
