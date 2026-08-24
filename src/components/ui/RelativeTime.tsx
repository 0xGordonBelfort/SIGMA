"use client";

import { useEffect, useState } from "react";
import { formatRelative } from "@/lib/utils";

/** Mount-gated relative timestamp ("2m" / "3h" / "5d").
 *
 *  A relative time is not a pure function of its props — it is a function of
 *  its props AND the wall clock, and the server and the browser never read
 *  that clock at the same moment. Rendering `formatRelative(createdAt)`
 *  directly therefore produces two different strings for the same node and
 *  React reports a hydration mismatch, discarding and re-rendering the
 *  subtree.
 *
 *  On this app there are TWO independent clock gaps, and only a mount gate
 *  closes both:
 *
 *   1. Render instant. SSR happens at request time, hydration a moment
 *      later, so a post sitting on a bucket edge renders "59m" on the server
 *      and "1h" on the client. Rare, but real, and it applies to genuine
 *      DB-backed posts.
 *
 *   2. Fixture module load — the loud one. The demo fixtures mint their
 *      `createdAt` from a module-scope clock (`isoMinutesAgo`,
 *      src/lib/mock-content.ts; `DEMO_CLOCK`, src/components/feed/FeedTabs.tsx).
 *      That clock freezes when the module is first evaluated: ONCE per server
 *      process (the module stays in Node's require cache for the process
 *      lifetime) but on EVERY client page load. So `createdAt` itself differs
 *      between the two sides — the server's is older by however long the
 *      process has been up — and the server renders "19m" where the client
 *      renders "2m".
 *
 *  Because (2) corrupts the INPUT and not just the formatting moment, the
 *  usual "render an absolute date during SSR, upgrade after mount" trick does
 *  not work here: any string derived from `createdAt` — an ISO stamp, a
 *  `dateTime` attribute, a formatted calendar date — diverges too. The server
 *  pass must emit something that does not touch `createdAt` at all, which is
 *  what this component does: nothing on the server and on the first client
 *  render, the real value once mounted.
 *
 *  Deliberately NOT `suppressHydrationWarning` (the older CueAgeStamp
 *  approach): suppression tells React to leave the server's markup in place
 *  and skip the patch, so the stale server string ("19m") stays in the DOM
 *  and React's own tree believes it says "2m". Nothing re-writes it until an
 *  unrelated re-render happens to change the value, so suppression hides the
 *  warning by keeping the WRONG text on screen.
 */
export function RelativeTime({
  date,
  className,
  format = formatRelative,
}: {
  date: Date | string;
  className?: string;
  /** Override for surfaces with their own wording — Bag Work renders
   *  "just now" / "2m ago" rather than the bare "2m" used on posts. Expected
   *  to be a stable module-level function; it is intentionally not an effect
   *  dependency (see the `ms` note below). */
  format?: (date: Date) => string;
}) {
  const [label, setLabel] = useState<string | null>(null);

  // Keyed on the numeric timestamp, not the `date` prop: call sites that pass
  // `new Date(...)` hand in a fresh object every render, which would re-fire
  // this effect on each pass. NaN (unparseable input) stays NaN and flows on
  // to the formatter, which renders it exactly as it did before.
  const ms = typeof date === "string" ? Date.parse(date) : date.getTime();

  useEffect(() => {
    setLabel(format(new Date(ms)));
  }, [ms]);

  return <span className={className}>{label}</span>;
}
