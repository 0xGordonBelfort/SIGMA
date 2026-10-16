"use client";

// TokenArt — the real token logo where one exists, a neutral square where it
// does not.
//
// Founder, 2026-10-09: "Real token logos where they exist, neutral fallback
// where they don't." The thing being replaced is the coloured 3-letter
// initials block — a per-token hue with `ticker.slice(0, 3)` stamped on it.
// Two problems with it, and only the second is cosmetic:
//
//   1. IT READ AS A TRUNCATED TICKER. On the Big Red cap it printed "GOA"
//      directly above "$GOAT" and was reported as a clipping bug — because
//      that is exactly what it looks like. A fragment of a word is not a
//      graphic; it is a word that did not fit.
//   2. The colour was decorative, derived from a hash of the mint. It carried
//      no meaning, so five launches were five different colours for no reason
//      a reader could learn.
//
// Where a real logo exists it is now used. Where one does not, the fallback is
// NEUTRAL — the same charcoal as everything else, one letter, muted. It reads
// as "no logo yet", which is true, instead of as a brand that does not exist.
//
// ⚠️ SQUARE, NOT ROUND, AND NOT `rounded-avatar`. The app-wide helper is
// `.avatar-square` (globals.css:54 — 8px radius + overflow hidden). The
// holdings token avatar was already rendering real logos but with
// `rounded-avatar`, so a launch WITH a logo was round while the same launch's
// fallback was square. One helper for both now.
import { cn } from "@/lib/utils";

export function TokenArt({
  ticker,
  logoUrl,
  size = 28,
  className,
}: {
  ticker: string;
  /** TokenLaunch.imageUrl / TokenHoldingVM.logoUrl. null when the creator
   *  never uploaded one — which is most of them. */
  logoUrl?: string | null;
  size?: number;
  className?: string;
}) {
  if (logoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={logoUrl}
        alt=""
        aria-hidden
        width={size}
        height={size}
        // `avatar-square` already carries overflow:hidden, so object-cover
        // crops to the square rather than letterboxing a non-square upload.
        className={cn("avatar-square shrink-0 bg-[#1e221e] object-cover", className)}
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        // Neutral: the page's own charcoal and hairline, not a generated hue.
        "avatar-square grid shrink-0 place-items-center border border-[#232723] bg-[#1e221e] font-bold uppercase text-ink-400",
        className
      )}
      style={{
        width: size,
        height: size,
        // One letter, scaled to the box. Never a 3-character slice — see the
        // header: a fragment of a ticker reads as a truncation bug, and it did.
        fontSize: Math.max(9, Math.round(size * 0.4)),
      }}
    >
      {ticker.slice(0, 1)}
    </span>
  );
}
