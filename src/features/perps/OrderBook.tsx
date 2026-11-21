"use client";
// The order book at the top of the perps tab's right-hand column: the best
// few levels on each side of the live test-network book, with the
// spread between them. Read-only — a row is not a button and it must never
// fill the ticket or send anything. With no book it shows a skeleton or a
// plain "no resting orders" line, never an invented level. Its surfaces are the
// right column's warm charcoal (columnTheme.ts), never the house green-black.
import { cn } from "@/features/max-ai/host";
import { MICRO } from "@/features/max-ai/tokens";
import { SECTION_TITLE } from "./SidebarSection";
import { fmtPrice } from "@/features/max-ai/format";
import type { Book, BookLevel } from "./hl/client";

// Five a side keeps the touch and the near depth readable while the ticket
// below stays above the fold; the liquidity check reads the full book anyway.
const DEPTH = 5;

function Side({ levels, side, max }: { levels: BookLevel[]; side: "bid" | "ask"; max: number }) {
  return (
    <div className="space-y-px">
      {levels.map((l) => (
        <div key={l.px} className="relative flex h-[18px] items-center justify-between px-1.5 text-[11px] tabular-nums">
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
        <div className="mt-2 space-y-1">
          {/* As tall as the loaded book, so the ticket below does not jump. */}
          {Array.from({ length: DEPTH * 2 + 1 }, (_, i) => (
            <div key={i} className="h-[18px] animate-pulse rounded bg-[#2b2927]" />
          ))}
        </div>
      ) : asks.length === 0 && bids.length === 0 ? (
        <p className="mt-2 text-[12px] text-[#8b938b]">No resting orders on this market.</p>
      ) : (
        // Asks sit above the spread and bids below it, so the side is told by
        // position as well as by colour.
        <div className="mt-2">
          <Side levels={asks} side="ask" max={max} />
          <div className="my-0.5 flex items-center justify-between px-1.5 text-[11px] text-[#8b938b]">
            <span>Spread</span>
            <span className="tabular-nums">{spread != null ? fmtPrice(spread).slice(1) : "—"}</span>
          </div>
          <Side levels={bids} side="bid" max={max} />
        </div>
      )}
    </div>
  );
}
