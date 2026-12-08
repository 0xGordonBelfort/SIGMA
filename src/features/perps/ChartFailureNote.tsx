"use client";
// WHY THE CHART DID NOT LOAD, in the chart panel's error card (founder,
// 2026-12-07: "Add a visible error state in the chart panel that logs the
// actual failure reason instead of the generic retry message, so we can see
// what's dying"). Two lines under the card's own sentence: what was being
// read and what happened, in plain words, then the facts in small type (the
// error's own words, how many tries have failed, when the last one did). The
// same failure is written to the console by the read itself (hooks.ts).
// The words come from readFailure.ts, which never names the venue. The read
// keeps trying by itself behind the card (hooks.ts), and the line says so.
import { readFailureFacts, readFailureSentence, type ReadFailure } from "./readFailure";

/** A time of day as the reader's own clock has it, to the second. */
const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour12: false });

/** The two lines a failed read prints, wherever it is printed: the chart's
 *  card (below) and the Book tab (OrderBook.tsx) draw the same ones. */
export function ReadFailureLines({ failure }: { failure: ReadFailure }) {
  return (
    <>
      <p className="text-[12px] font-medium leading-[17px] text-[#c9d1c9]">{readFailureSentence(failure)}</p>
      <p className="mt-1 break-words font-mono text-[10px] leading-[15px] tabular-nums text-[#8b938b]">
        {readFailureFacts(failure, clock)} · still trying
      </p>
    </>
  );
}

export function ChartFailureNote({ failure }: { failure: ReadFailure }) {
  return (
    <div data-chart-failure={failure.kind} data-chart-failure-status={failure.status ?? undefined} className="mt-1.5 max-w-[440px] px-4">
      <ReadFailureLines failure={failure} />
    </div>
  );
}
