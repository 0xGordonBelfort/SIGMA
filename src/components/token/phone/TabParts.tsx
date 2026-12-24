"use client";

// The small pieces every tab of the phone token page shares: the screen of a
// list with nothing in it, the line of a read that did not come back, the rows
// that stand in while a list is read, and the filter mark an open tab carries.

import { SigmaMark } from "@/components/ui/SigmaMark";
import x from "./tokenTabs.module.css";

/** A list with nothing in it: the greyed mark over one sentence (the founder's
 *  reference of 2026-12-24: "No one you follow is holding"). */
export function EmptyList({ words }: { words: string }) {
  return (
    <div className={x.none}>
      <span className={x.noneMark} aria-hidden="true">
        <SigmaMark size={62} title="" />
      </span>
      <p className={x.noneWords}>{words}</p>
    </div>
  );
}

/** A read that got no answer. A tap reads again. */
export function ReadAgain({ onAgain }: { onAgain: () => void }) {
  return (
    <button type="button" className={x.again} onClick={onAgain}>
      Couldn&rsquo;t load this. Tap to try again.
    </button>
  );
}

/** Rows standing in while a list is read. They say nothing. */
export function WaitingRows({ rows = 5 }: { rows?: number }) {
  return (
    <div className={x.waiting} role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={x.waitRow} style={{ opacity: 1 - i * 0.17 }}>
          <span className={x.waitPic} />
          <span className={x.waitLines}>
            <span className={x.waitLine} style={{ width: `${46 - (i % 3) * 8}%` }} />
            <span className={x.waitLine} style={{ width: `${64 - (i % 2) * 14}%` }} />
          </span>
        </div>
      ))}
    </div>
  );
}

/** The mark beside an open tab that can be filtered: three centred lines, each
 *  shorter than the last. In the page's cyan while the filter is set, as the
 *  limit order clock is while there is an order. */
export function FilterGlyph({ on = false }: { on?: boolean }) {
  return (
    <svg className={x.glyph} width="9" height="8" viewBox="0 0 9 8" fill={on ? "#4de6fb" : "currentColor"} aria-hidden="true">
      <rect x="0" y="0.2" width="9" height="1.4" rx="0.7" />
      <rect x="1.7" y="3.3" width="5.6" height="1.4" rx="0.7" />
      <rect x="3.4" y="6.4" width="2.2" height="1.4" rx="0.7" />
    </svg>
  );
}
