"use client";
// The order book at the top of the perps tab's right-hand column: the best
// few levels on each side of the live test-network book, with the
// spread between them. Read-only — a row is not a button and it must never
// fill the ticket or send anything. With no book it shows a skeleton or a
// plain "no resting orders" line, never an invented level. Its surfaces are the
// house ones, the same as the rest of the tab (columnTheme.ts).
// THE CARD'S HEIGHT IS FIXED BY ITS ROW COUNT, never by the data: every row —
// a level, the spread, a skeleton bar, the blank that stands in for a level
// the book does not have — is ROW tall, and each side always occupies DEPTH
// rows. So no row can be pushed past the card's edge, the spread stays in the
// middle with the same number of rows above and below it, and the ticket
// under the card does not move when the book arrives or thins out.
import { cn } from "@/features/max-ai/host";
import { MICRO } from "@/features/max-ai/tokens";
import { SECTION_TITLE } from "./SidebarSection";
import { fmtPrice } from "@/features/max-ai/format";
import type { Book, BookLevel } from "./hl/client";

// Three a side: with the account lines above this card, the ticket's Place
// Order and size chips stay on screen without scrolling the column on a
// 900px-tall window — on a Limit ticket too, which is two field rows taller
// than a Market one (four a side cut the chips off there). The liquidity
// check reads the full book anyway.
const DEPTH = 3;
/** One row of the card, whatever it holds. */
const ROW = "h-[18px]";

function Side({ levels, side, max }: { levels: BookLevel[]; side: "bid" | "ask"; max: number }) {
  // A thin book has fewer than DEPTH levels on a side. The rows it lacks are
  // kept as blanks on the far side from the spread (above the asks, below the
  // bids), so the best prices still sit against the spread.
  const blanks = Array.from({ length: Math.max(0, DEPTH - levels.length) }, (_, i) => (
    <div key={`blank-${i}`} aria-hidden className={ROW} />
  ));
  return (
    <div className="space-y-px">
      {side === "ask" && blanks}
      {levels.map((l) => (
        <div key={l.px} className={cn("relative flex items-center justify-between px-1.5 text-[11px] tabular-nums", ROW)}>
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

function SkeletonSide() {
  return (
    <div className="space-y-px">
      {Array.from({ length: DEPTH }, (_, i) => (
        <div key={i} className={cn("animate-pulse rounded bg-[#1e221e] motion-reduce:animate-none", ROW)} />
      ))}
    </div>
  );
}

export function OrderBook({ book, coin, className }: { book: Book | null; coin: string; className?: string }) {
  const asks = book ? book.asks.slice(0, DEPTH).reverse() : [];
  const bids = book ? book.bids.slice(0, DEPTH) : [];
  const max = Math.max(1e-12, ...asks.map((l) => l.sz), ...bids.map((l) => l.sz));
  const spread = book?.asks[0] && book?.bids[0] ? book.asks[0].px - book.bids[0].px : null;
  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-2">
        <h2 className={SECTION_TITLE}>Order book</h2>
        <span className={cn(MICRO, "truncate")}>Price · Size{coin ? ` (${coin})` : ""}</span>
      </div>
      {!book ? (
        // The loaded book's own structure, row for row, so it is exactly as
        // tall and the ticket below does not jump when the book arrives.
        <div className="mt-2">
          <SkeletonSide />
          <div aria-hidden className={cn("my-0.5", ROW)} />
          <SkeletonSide />
        </div>
      ) : asks.length === 0 && bids.length === 0 ? (
        <p className="mt-2 text-[12px] text-[#8b938b]">No resting orders on this market.</p>
      ) : (
        // Asks sit above the spread and bids below it, so the side is told by
        // position as well as by colour.
        <div className="mt-2">
          <Side levels={asks} side="ask" max={max} />
          <div className={cn("my-0.5 flex items-center justify-between px-1.5 text-[11px] text-[#8b938b]", ROW)}>
            <span>Spread</span>
            <span className="tabular-nums">{spread != null ? fmtPrice(spread).slice(1) : "—"}</span>
          </div>
          <Side levels={bids} side="bid" max={max} />
        </div>
      )}
    </div>
  );
}
