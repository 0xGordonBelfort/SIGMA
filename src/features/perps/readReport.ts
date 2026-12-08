// TELLS SIGMA'S OWN SERVER THAT A READ OF THE VENUE FAILED IN THIS BROWSER,
// and whether the page got the data another way (founder, 2026-12-07, of a
// laptop whose chart would not load: "Add a visible error state in the chart
// panel that logs the actual failure reason ... so we can see what's dying").
// The chart's card says the reason to whoever is looking at it, and the
// browser's console keeps it; neither reaches anyone who is not at that
// machine. This does: one line in the server's log (the route is
// api/perps/read-failure).
//
// What is sent: which read, the market and timeframe, what kind of failure it
// was with its status and its own words (the venue's name already taken out:
// readFailure.ts), whether the fallback got the data, and the window's size.
// No address, no account, no cookie is read to build it.
//
// It must never break or slow a read: nothing here throws, nothing is
// awaited, and it says little (a few lines a page at most).
import { classifyReadError } from "./readFailure";

/** At most this many reports from one page load. */
const MAX_REPORTS = 12;
/** The same read's failure is not reported again sooner than this. */
const SAME_AGAIN_MS = 30_000;

let sent = 0;
const lastAt = new Map<string, number>();

/** For checks only: forget what this page has reported so far (a check
 *  makes more failures than one page load's worth). */
export function resetReadReportsForCheck() {
  sent = 0;
  lastAt.clear();
}

/** `via` is how the fallback went: "ok", or its error's own words. */
export function reportReadFailure(
  what: "markets" | "candles" | "book" | "tiers" | "account" | "orders",
  market: string | null,
  err: unknown,
  recovered: boolean,
  via: string
): void {
  try {
    if (typeof window === "undefined" || typeof fetch !== "function") return;
    const key = `${what}|${market ?? ""}|${recovered ? 1 : 0}`;
    const now = Date.now();
    if (sent >= MAX_REPORTS || now - (lastAt.get(key) ?? -SAME_AGAIN_MS) < SAME_AGAIN_MS) return;
    lastAt.set(key, now);
    sent += 1;
    const f = classifyReadError(err);
    const body = JSON.stringify({
      what,
      market,
      kind: f.kind,
      status: f.status,
      // Never an account's address: an error's own words can quote the
      // request that failed (the server takes it out as well).
      raw: f.raw.replace(/0x[0-9a-fA-F]{40}/g, "0x[address]").slice(0, 200),
      recovered,
      via: via.slice(0, 60),
      vw: window.innerWidth,
      vh: window.innerHeight,
    });
    void fetch("/api/perps/read-failure", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      keepalive: true,
      cache: "no-store",
    }).catch(() => {});
  } catch {
    // Reporting is never a reason for a read to fail.
  }
}
