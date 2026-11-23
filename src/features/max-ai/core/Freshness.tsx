// The one status line every metric block carries, at the right of its
// heading row: when the figures under it were last read, whether they are a
// kept copy after a failed read, and whether they are Sigma's own model
// rather than an outside source that answered.
//
// It must never print a time it was not handed (no clock is read here: the
// string is worked out from `asOf` alone, in UTC, so the server and the
// browser print the same thing and nothing changes between renders of the
// same data), never say more than these words — a time, "Stale", "No data",
// a source's name — and never be the only thing that marks a kept figure:
// the caller also mutes the figure itself. `estimated` is still read (a
// model's figures with no time never say "No data") but no word is printed
// for it: founder 2026-11-23 — no "Estimated"/"est." on liquidation views.
import { cn } from "../host";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n: number) => String(n).padStart(2, "0");

/** "12:04 UTC", or "21 Nov 12:04 UTC" with the day. UTC on purpose: the
 *  viewer's zone is not known on the server, and a local time there would
 *  not match the browser's first paint. Null for anything that is not a
 *  real instant. */
export function freshnessTime(asOf: number | null | undefined, withDate = false): string | null {
  if (asOf == null || !Number.isFinite(asOf) || asOf <= 0) return null;
  const d = new Date(asOf);
  const clock = `${two(d.getUTCHours())}:${two(d.getUTCMinutes())} UTC`;
  return withDate ? `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${clock}` : clock;
}

/** The same tag the liquidation card's header has always used. */
export const FRESHNESS_TAG =
  "rounded border border-[#232723] px-1.5 py-px text-[10px] font-bold uppercase leading-[14px] tracking-wide text-[#8b938b]";

export function Freshness({
  asOf,
  stale = false,
  estimated = false,
  source,
  loading = false,
  withDate = false,
  announce = true,
  name,
  className,
}: {
  /** When the figures were read (or stamped by their source), epoch ms. */
  asOf: number | null | undefined;
  /** The latest read failed and an older value is what is shown. */
  stale?: boolean;
  /** The figures are Sigma's model, not a responding outside source. */
  estimated?: boolean;
  /** The source's name, printed before the time. */
  source?: string;
  /** The first read is still running: nothing is said yet (the block shows
   *  its own skeleton), so "No data" never flashes before an answer. */
  loading?: boolean;
  /** For a source stamped once a day or less often, where a bare clock time
   *  would read as today's. */
  withDate?: boolean;
  /** False where the line sits inside a control (a dropdown row's button):
   *  a live region there would be read as part of the button's name. */
  announce?: boolean;
  /** The block this line belongs to, for the announcement only ("Prediction
   *  markets: stale"). One failed read flips several blocks at once, and the
   *  bare word would not say which. Never printed. */
  name?: string;
  className?: string;
}) {
  const time = freshnessTime(asOf, withDate);
  // What a screen reader is told, and only when it CHANGES: the state, not
  // the clock, so a minute ticking over announces nothing.
  const state = loading ? "" : stale ? "Stale" : time === null && !estimated ? "No data" : "";
  const said = state !== "" && name ? `${name}: ${state.toLowerCase()}` : state;
  return (
    <span className={cn("inline-flex min-w-0 shrink-0 items-center gap-1.5 whitespace-nowrap text-[10px] font-semibold tabular-nums", className)}>
      {announce && (
        <span className="sr-only" aria-live="polite">
          {said}
        </span>
      )}
      {loading ? null : (
        <>
          {/* Where a caller lets the line shrink (`className="shrink"`), the
              source's name is what gives way; the state and the time never do. */}
          {source && <span className="min-w-0 truncate text-[#8b938b]">{source}</span>}
          {stale ? (
            <span className="shrink-0 text-[#eab308]">{time === null ? "Stale" : `Stale · ${time}`}</span>
          ) : time !== null ? (
            <span className="shrink-0 text-[#646c64]">{time}</span>
          ) : estimated ? null : (
            <span className="shrink-0 text-[#646c64]">— No data</span>
          )}
        </>
      )}
    </span>
  );
}
