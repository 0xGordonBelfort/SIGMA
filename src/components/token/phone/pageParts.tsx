"use client";

// The token page's own small pieces, for each page that is laid out as it is:
// the token page itself (PhoneTokenPage), a perp's (perps/phone/PhonePerpPage) and
// a thesis market's (MarketPage).

import { useState } from "react";
import { ChevronsUpDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { pctAbs, usdCompact3, usdPrice } from "./phoneTokenMath";
import s from "./phoneToken.module.css";

/** The triangle before a move: up, down, or none when there is no move. */
export function Tri({ n }: { n: number | null }) {
  if (n == null || !Number.isFinite(n)) return null;
  return <span aria-hidden="true">{n >= 0 ? "▲" : "▼"} </span>;
}

/** The colour of a move. */
export const tone = (n: number | null) => (n == null || !Number.isFinite(n) ? s.flat : n >= 0 ? s.up : s.down);

/** The head's height (phoneToken.module.css .top). */
const HEAD = 111;
/** And in a live room, where the token row is all of it. */
export const ROOM_HEAD = 63;

/** What a chart linked to a live room says at the end of its token row, in place of
 *  the price row under it: the market cap, and on a tap the price (founder,
 *  2026-12-27: "some tiny up and down arrow to the left of the price to toggle
 *  between price and market cap. It should be default market cap"). */
export function LinkedFigure({ cap, price, move, moveWindow }: { cap: number | null; price: number | null; move: number | null; /** What the move is over: "24h". */ moveWindow: string }) {
  const [asked, setAsked] = useState<"cap" | "price">("cap");
  const unit = cap === null ? "price" : asked;
  return (
    <button type="button" className={s.linkedFigure} disabled={cap === null} aria-label={unit === "cap" ? "Show the price" : "Show the market cap"} onClick={() => setAsked(unit === "cap" ? "price" : "cap")}>
      <span className={s.statValue}>
        {cap === null ? null : <ChevronsUpDown size={14} strokeWidth={2.4} aria-hidden="true" />}
        <span>
          {unit === "cap" ? usdCompact3(cap) : usdPrice(price)}
          {unit === "cap" ? <small className={s.linkedUnit}>MC</small> : null}
        </span>
      </span>
      <span className={cn(s.linkedMove, tone(move))}>
        <Tri n={move} />
        {pctAbs(move)}
        {move !== null ? <span className={s.moveWindow}>{moveWindow}</span> : null}
      </span>
    </button>
  );
}

/** How far down the page its tab row comes to rest under the head. Measured to
 *  the end of what stands over the row (`hero`): that starts under the head by
 *  a margin of its own, so its height alone would stop short. */
export function restAt(root: HTMLElement, hero: HTMLElement | null, head = HEAD): number {
  return hero ? hero.getBoundingClientRect().bottom - root.getBoundingClientRect().top + root.scrollTop - head : 0;
}

/** The reference's candle glyph: four bars, two rising and two falling. */
export function CandlesIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <rect x="1" y="5" width="2.6" height="10" rx="1.3" fill="#4ade80" />
      <rect x="5.6" y="9" width="2.6" height="8" rx="1.3" fill="#fb7185" />
      <rect x="10.2" y="1" width="2.6" height="12" rx="1.3" fill="#4ade80" />
      <rect x="14.8" y="7" width="2.6" height="8" rx="1.3" fill="#fb7185" />
    </svg>
  );
}

/** The reference's marks glyph: two dots, each with a dash. */
export function MarksIcon() {
  return (
    <svg width="17" height="14" viewBox="0 0 17 14" fill="currentColor" aria-hidden="true">
      <circle cx="3" cy="3" r="2.6" />
      <rect x="9" y="2" width="6" height="2" rx="1" />
      <rect x="1" y="10" width="6" height="2" rx="1" />
      <circle cx="13" cy="11" r="2.6" />
    </svg>
  );
}
