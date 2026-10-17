// StockPairChip — the ONE generic "STOCK" chip (docs/TOKEN_CONTRACTS_SPEC.md
// §6.1, D6): shown when the launch's paired asset resolves to the quote
// registry's `equity` class. A candlestick glyph beside the word STOCK — not
// 190 ticker symbols, because the badge says WHAT KIND of pair this is; the
// symbol itself belongs to the pairing step and the trade panel.
//
// Rendered only when `resolveTokenBadges(...).stockPair` is true; the caller
// decides, this draws. Inline SVG via lucide, square corners (rounded-[5px]
// matches the DEX grid's badge tiles; never rounded-full).

import { STOCK_GLYPH } from "@/lib/launchpad/badges";
import { cn } from "@/lib/utils";

export function StockPairChip({
  size = 11,
  /** "chip" (default): STOCK word + glyph in a bordered tile. "glyph": the
   *  bare candlestick only, for the 18px DEX grid squares where a word does
   *  not fit — the tile's popover carries the word there. */
  variant = "chip",
  className,
}: {
  size?: number;
  variant?: "chip" | "glyph";
  className?: string;
}) {
  const Icon = STOCK_GLYPH.icon;
  if (variant === "glyph") {
    return (
      <span
        data-testid="stock-pair-chip"
        aria-label={STOCK_GLYPH.label}
        title={STOCK_GLYPH.label}
        className={cn("inline-flex", STOCK_GLYPH.cls, className)}
      >
        <Icon size={size} />
      </span>
    );
  }
  return (
    <span
      data-testid="stock-pair-chip"
      aria-label={STOCK_GLYPH.label}
      title={STOCK_GLYPH.label}
      className={cn(
        "inline-flex items-center gap-[3px] rounded-[5px] bg-white/[0.06] px-1 py-px text-[9px] font-extrabold uppercase tracking-[0.08em] ring-1 ring-inset ring-white/15",
        STOCK_GLYPH.cls,
        className
      )}
    >
      <Icon size={size} />
      STOCK
    </span>
  );
}
