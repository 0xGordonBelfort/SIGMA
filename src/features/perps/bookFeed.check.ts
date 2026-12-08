// Self-check for how the order book keeps itself current (bookFeed.ts). Pure.
//   npx tsx src/features/perps/bookFeed.check.ts
import {
  BOOK_ERROR_AFTER,
  BOOK_FEED_START,
  BOOK_OLD_MS,
  BOOK_POLL_MS,
  BOOK_RETRY_MS,
  bookFeedStep,
  bookNeedsRead,
  bookReadWait,
  bookRetryIn,
  bookShowsFailure,
  type BookFeedEvent,
  type BookFeedState,
} from "./bookFeed";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};
const run = (events: BookFeedEvent[], from: BookFeedState = BOOK_FEED_START) => events.reduce(bookFeedStep, from);

// ── A browser that reaches the venue: one read, then the feed. ──────────────
eq("before anything arrives the book is read", bookNeedsRead(BOOK_FEED_START), true);
const firstRead = run([{ type: "book", from: "read", at: 1_000 }]);
eq("a read's book is on screen", [firstRead.hasBook, firstRead.bookAt], [true, 1_000]);
eq("and the book is still read until the feed speaks", bookNeedsRead(firstRead), true);
const live = run([{ type: "book", from: "feed", at: 1_400 }], firstRead);
eq("once the feed has spoken nothing is read", bookNeedsRead(live), false);
// A quiet market: the feed sends nothing for a minute. Its book stands.
const quiet = run([{ type: "tick", at: 61_400 }], live);
eq("a quiet feed's book is not called old", [quiet.hasBook, bookNeedsRead(quiet)], [true, false]);

// ── The feed goes away. ─────────────────────────────────────────────────────
const closed = run([{ type: "feed-closed", at: 2_000 }], live);
eq("when the feed closes the book is read again", bookNeedsRead(closed), true);
eq("and what the feed last sent stays on screen meanwhile", closed.hasBook, true);
eq("a read keeps it current", run([{ type: "book", from: "read", at: 3_500 }], closed).bookAt, 3_500);
eq("a book nothing refreshed goes once it is old", run([{ type: "tick", at: 1_400 + BOOK_OLD_MS + 1 }], closed).hasBook, false);
eq("and not a moment before", run([{ type: "tick", at: 1_400 + BOOK_OLD_MS }], closed).hasBook, true);
eq("the feed closing long after it last spoke drops its book at once", run([{ type: "feed-closed", at: 1_400 + BOOK_OLD_MS + 1 }], live).hasBook, false);

// ── A browser that reaches neither the venue nor this app's server. ─────────
eq("the back-off steps", [0, 1, 2, 3, 4, 5, 6, 50].map(bookRetryIn), [0, 1_500, 3_000, 6_000, 12_000, 15_000, 15_000, 15_000]);
eq("the first step is the poll's own pace", BOOK_RETRY_MS[0], BOOK_POLL_MS);
const failedOnce = run([{ type: "read-failed", at: 10_000 }]);
eq("one failed read is not yet an outage", [failedOnce.fails, bookShowsFailure(failedOnce)], [1, false]);
eq("the next read waits its step", [bookReadWait(failedOnce, 10_000), bookReadWait(failedOnce, 11_000), bookReadWait(failedOnce, 11_500), bookReadWait(failedOnce, 20_000)], [1_500, 500, 0, 0]);
const failedTwice = run([{ type: "read-failed", at: 11_500 }], failedOnce);
eq("the second in a row, with no book, is said", [failedTwice.fails, bookShowsFailure(failedTwice), BOOK_ERROR_AFTER], [2, true, 2]);
eq("and the wait has grown", bookReadWait(failedTwice, 11_500), 3_000);
const longOutage = run(
  Array.from({ length: 10 }, (_, i) => ({ type: "read-failed" as const, at: 20_000 + i * 15_000 })),
  failedTwice
);
eq("a long outage stays at the last step", [longOutage.fails, bookReadWait(longOutage, 20_000 + 9 * 15_000)], [12, 15_000]);

// ── Failing reads behind a book that is still current. ──────────────────────
const shown = run([{ type: "book", from: "read", at: 100_000 }]);
const twoFailsBehindABook = run(
  [
    { type: "read-failed", at: 101_500 },
    { type: "read-failed", at: 103_000 },
  ],
  shown
);
eq("failures behind a current book say nothing", [twoFailsBehindABook.hasBook, bookShowsFailure(twoFailsBehindABook)], [true, false]);
const grownOld = run([{ type: "read-failed", at: 100_000 + BOOK_OLD_MS + 1 }], twoFailsBehindABook);
eq("once that book is old it goes, and the failure is said", [grownOld.hasBook, bookShowsFailure(grownOld)], [false, true]);

// ── It recovers by itself. ──────────────────────────────────────────────────
const back = run([{ type: "book", from: "read", at: 200_000 }], longOutage);
eq("a read that lands clears the failure and the back-off", [back.hasBook, back.fails, bookShowsFailure(back), bookReadWait(back, 200_000)], [true, 0, false, 0]);
const feedBack = run([{ type: "book", from: "feed", at: 201_000 }], back);
eq("and when the feed speaks again the reads stop", bookNeedsRead(feedBack), false);
// A read that lands after the feed has spoken does not make the feed quiet.
eq("a late read does not take the feed's place", bookNeedsRead(run([{ type: "book", from: "read", at: 201_200 }], feedBack)), false);

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
