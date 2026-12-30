// "$TICKER" in somebody's words, as on X. Founder, 2026-12-30: "tag a chart like X cash tags work."
//
// It is a dollar sign with a ticker right behind it, standing on its own: "$50" and "$1.2M" are
// money, and the "$B" of "A$B" is part of another word. Pure; cashtag.check.ts runs it.

/** A letter, then letters and digits; and the one letter of a share's class ("BRK.B"). */
const TICKER = "\\p{L}[\\p{L}\\p{N}]{0,19}(?:\\.\\p{Lu}(?![\\p{L}\\p{N}_]))?";
/** What may not stand before the sign: the end of another word. */
const BEFORE = "(^|[^\\p{L}\\p{N}_$])";
const TAG = new RegExp(`${BEFORE}\\$(${TICKER})(?![\\p{L}\\p{N}_])`, "gu");
const BEING = new RegExp(`${BEFORE}\\$((?:${TICKER})?)$`, "u");

export interface Cashtag {
  /** Where its dollar sign is. */
  at: number;
  /** As it was written, without the sign. */
  ticker: string;
}

export function cashtags(text: string): Cashtag[] {
  return [...text.matchAll(TAG)].map((m) => ({ at: (m.index ?? 0) + m[1].length, ticker: m[2] }));
}

/** Whether these letters can be a tag at all: "HOUSE OF X" cannot. */
export const isTicker = (s: string): boolean => cashtags(`$${s}`)[0]?.ticker === s;

/** The tag that is being written, up to the caret. The sign alone is the start of one. */
export function tagBeing(text: string, caret: number): { at: number; typed: string } | null {
  if (/^[\p{L}\p{N}_]/u.test(text.slice(caret))) return null;
  const m = BEING.exec(text.slice(0, caret));
  return m ? { at: m.index + m[1].length, typed: m[2] } : null;
}

export interface Written {
  text: string;
  caret: number;
}

/** The tag begun at `at` written out, with a space after it to go on from. */
export function withTag(text: string, at: number, caret: number, ticker: string): Written {
  const rest = text.slice(caret);
  const spaced = /^\s/.test(rest);
  const put = `$${ticker}${spaced ? "" : " "}`;
  return { text: text.slice(0, at) + put + rest, caret: at + put.length + (spaced ? 1 : 0) };
}

/** A tag begun at the caret, apart from the word before it. */
export function withSign(text: string, caret: number): Written {
  const before = text.slice(0, caret);
  if (tagBeing(text, caret)?.typed === "") return { text, caret };
  const put = /[^\s(]$/.test(before) ? " $" : "$";
  return { text: before + put + text.slice(caret), caret: caret + put.length };
}
