// HOW THE ORDER BOOK KEEPS ITSELF CURRENT, as plain decisions (founder,
// 2026-12-08, of a laptop whose order book stayed empty while the chart
// drew: "Route the book through the same server-side proxy with retry and
// backoff, and show the real error in the Book tab instead of a blank
// panel").
//
// The book has two sources. The live feed (the venue's socket) sends every
// change, several a second, and is the one that counts while it speaks. A
// READ is one whole book asked for by itself: from the venue, and where this
// browser cannot reach the venue, from this app's own server (hl/client.ts
// fetchBook). Until 2026-12-08 the book was one read at the start and then
// the feed, and both failed without a word: a browser that could reach
// neither showed an empty panel for ever.
//
// THE RULES
//   • While the feed has spoken since it last opened, nothing is read: the
//     feed is the book, however quiet the market is.
//   • While it has not (not open yet, closed, or open and silent so far),
//     the book is READ every BOOK_POLL_MS, so it is on screen and keeps
//     moving without the feed.
//   • A read that fails is tried again further and further apart
//     (BOOK_RETRY_MS), and from the second failure in a row, with no current
//     book to show, the Book tab says why (OrderBook's note).
//   • A book that nothing has refreshed for BOOK_OLD_MS is not shown as the
//     book any more: an old book on a trading page is worse than none.
//
// Pure: the clock comes in with each event. bookFeed.check.ts runs it;
// hooks.ts useBook is the only caller.

/** How often the book is read while the live feed is not delivering. */
export const BOOK_POLL_MS = 1_500;
/** After the first, second, third… failed read in a row, how long until the
 *  next: it grows, and stays at the last step. */
export const BOOK_RETRY_MS: readonly number[] = [1_500, 3_000, 6_000, 12_000, 15_000];
/** Failed reads in a row, with no current book on screen, before the Book
 *  tab says so (one failed read is not an outage). */
export const BOOK_ERROR_AFTER = 2;
/** A book the feed is not keeping current is dropped once it is this old. */
export const BOOK_OLD_MS = 8_000;

export interface BookFeedState {
  /** The live feed has delivered a book since it last opened. */
  feedLive: boolean;
  /** A book is on screen, and when it arrived. */
  hasBook: boolean;
  bookAt: number | null;
  /** Failed reads in a row. */
  fails: number;
  /** No read starts before this (the back-off after a failure). */
  waitUntil: number;
}

export const BOOK_FEED_START: BookFeedState = { feedLive: false, hasBook: false, bookAt: null, fails: 0, waitUntil: 0 };

export type BookFeedEvent =
  /** The feed's socket closed (or was never open). */
  | { type: "feed-closed"; at: number }
  /** A whole book arrived, from the feed or from a read. */
  | { type: "book"; from: "feed" | "read"; at: number }
  /** A read failed (the venue and this app's server both). */
  | { type: "read-failed"; at: number }
  /** Time went by with nothing else to say. */
  | { type: "tick"; at: number };

/** How long after the `fails`-th failure in a row the next read may start. */
export function bookRetryIn(fails: number): number {
  if (fails <= 0) return 0;
  return BOOK_RETRY_MS[Math.min(fails, BOOK_RETRY_MS.length) - 1];
}

const tooOld = (s: BookFeedState, now: number) => !s.feedLive && s.hasBook && s.bookAt !== null && now - s.bookAt > BOOK_OLD_MS;
const dropOld = (s: BookFeedState, now: number): BookFeedState => (tooOld(s, now) ? { ...s, hasBook: false, bookAt: null } : s);

export function bookFeedStep(s: BookFeedState, e: BookFeedEvent): BookFeedState {
  switch (e.type) {
    case "feed-closed":
      // What it delivered stays on screen until a read replaces it or it
      // grows old; from here the book is read.
      return dropOld({ ...s, feedLive: false }, e.at);
    case "book":
      return { feedLive: e.from === "feed" ? true : s.feedLive, hasBook: true, bookAt: e.at, fails: 0, waitUntil: 0 };
    case "read-failed": {
      const fails = s.fails + 1;
      return dropOld({ ...s, fails, waitUntil: e.at + bookRetryIn(fails) }, e.at);
    }
    case "tick":
      return dropOld(s, e.at);
  }
}

/** Whether a read is due: only while the feed is not the book. */
export const bookNeedsRead = (s: BookFeedState): boolean => !s.feedLive;
/** How long a due read must still wait, in ms. */
export const bookReadWait = (s: BookFeedState, now: number): number => Math.max(0, s.waitUntil - now);
/** Whether the Book tab says the book could not be read. */
export const bookShowsFailure = (s: BookFeedState): boolean => !s.hasBook && s.fails >= BOOK_ERROR_AFTER;
