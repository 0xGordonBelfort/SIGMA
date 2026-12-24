"use client";

// The token page's own small pieces, for each page that is laid out as it is:
// the token page itself (PhoneTokenPage) and a thesis market's (MarketPage).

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

/** How far down the page its tab row comes to rest under the head. Measured to
 *  the end of what stands over the row (`hero`): that starts under the head by
 *  a margin of its own, so its height alone would stop short. */
export function restAt(root: HTMLElement, hero: HTMLElement | null): number {
  return hero ? hero.getBoundingClientRect().bottom - root.getBoundingClientRect().top + root.scrollTop - HEAD : 0;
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
